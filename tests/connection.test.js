import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, connect, disconnect, explain, isConnected } from '../src/github/connection.js';
import { GitHubError } from '../src/github/client.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A GitHub that lets the token read main and answers `status` to a write. */
const github = (status, body = {}) => {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push(`${init.method} ${url.replace('https://api.github.com/repos/pablogarcor/js-pablogarcor-web', '')} ${init.headers.Authorization}`);
    return init.method === 'GET' ? json(200, { object: { sha: 'abc' } }) : json(status, body);
  };
  return { seen, fetch };
};

beforeEach(disconnect);

test('connect checks that the token can write before keeping it', async () => {
  const { seen, fetch } = github(201, { sha: 'def' });
  assert.deepEqual(await connect(' github_pat_good ', { fetch }), { warning: null });
  // Only a loose blob is written: no commit, no branch, no pull request.
  assert.deepEqual(seen, ['GET /git/ref/heads/main Bearer github_pat_good', 'POST /git/blobs Bearer github_pat_good']);
  assert.equal(isConnected(), true);
  assert.equal(client().repo, 'js-pablogarcor-web');
  disconnect();
  assert.equal(isConnected(), false);
  assert.throws(() => client(), /No estás conectado/);
});

test('a token GitHub does not accept is refused', async () => {
  await assert.rejects(connect('github_pat_bad', { fetch: async () => json(401, { message: 'Bad credentials' }) }), /no acepta el token/);
  assert.equal(isConnected(), false);
});

test('a token that reads the repository but cannot write is refused', async () => {
  for (const status of [403, 404]) {
    const { fetch } = github(status, { message: 'Resource not accessible by personal access token' });
    await assert.rejects(connect('github_pat_readonly', { fetch }), /no puede escribir en pablogarcor\/js-pablogarcor-web/);
    assert.equal(isConnected(), false);
  }
});

test('a token that is not fine-grained connects with a warning', async () => {
  const { warning } = await connect('ghp_classic', { fetch: github(201, { sha: 'def' }).fetch });
  assert.match(warning, /no es fine-grained/);
  assert.ok(!warning.includes('ghp_classic'));
  assert.equal(isConnected(), true);
});

test('the token never reaches the storage of the browser nor the console', async (t) => {
  const used = [];
  const names = ['localStorage', 'sessionStorage', 'indexedDB'];
  const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  names.forEach((name) => Object.defineProperty(globalThis, name, { configurable: true, get: () => used.push(name) }));
  t.after(() => names.forEach((name, i) => (before[i] ? Object.defineProperty(globalThis, name, before[i]) : delete globalThis[name])));
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, method, () => used.push(`console.${method}`));

  // A fresh copy of the module: what it does when it loads counts too.
  const fresh = await import('../src/github/connection.js?storage');
  await fresh.connect('ghp_x', { fetch: github(201, { sha: 'def' }).fetch });
  fresh.disconnect();
  await assert.rejects(fresh.connect('ghp_x', { fetch: github(403).fetch }));
  assert.deepEqual(used, []);
});

test('an empty token is refused without asking GitHub', async () => {
  await assert.rejects(connect('   ', { fetch: async () => assert.fail('no request') }), /Pega el token/);
});

test('GitHub errors in words', () => {
  assert.match(explain(new GitHubError('x', 404, null)), /no tiene acceso/);
  assert.match(explain(new GitHubError('x', 403, null)), /Read and write/);
  assert.match(explain(new TypeError('Failed to fetch')), /conexión a internet/);
});
