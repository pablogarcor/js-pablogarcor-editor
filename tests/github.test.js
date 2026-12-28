import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitHubClient } from '../src/github/client.js';
import { blobSha, findTarget, loadPosts, publishFiles, toBase64 } from '../src/github/publish.js';
import { fakeGitHub } from './fake-github.js';

const FILE = 'content/es/blog/2026/11/03/x.md';
const opts = (target, content, extra = {}) => ({ target, files: [{ path: FILE, content }], message: 'm', pullRequest: { title: 't', body: '' }, ...extra });
const find = (gh, branch = 'post/es/x') => findTarget(gh.client, { branch, main: gh.branches.main });

test('first publish: one commit with every file, a new branch and a PR', async () => {
  const gh = fakeGitHub({ files: { 'config.toml': 'x' } });
  const main = gh.branches.main;
  const target = await find(gh, 'post/en/fixing-things');
  assert.deepEqual(target, { branch: 'post/en/fixing-things', parent: main, pullRequest: null, files: {} });
  const result = await publishFiles(gh.client, {
    target,
    files: [
      { path: 'content/en/blog/2026/11/03/index.md', content: '# hi\n' },
      { path: 'content/en/blog/2026/11/03/part.webp', content: new Uint8Array([82, 73, 70, 70]) },
    ],
    message: 'content: add post "Fixing things"',
    pullRequest: { title: 'New post', body: '' },
  });
  assert.deepEqual(gh.calls.filter((c) => c.path === '/git/blobs').map((c) => c.body.encoding), ['utf-8', 'base64']);
  assert.deepEqual(gh.show('post/en/fixing-things'), {
    'config.toml': 'x',
    'content/en/blog/2026/11/03/index.md': '# hi\n',
    'content/en/blog/2026/11/03/part.webp': 'RIFF',
  });
  assert.deepEqual(gh.commits[result.commitSha].parents, [main]);
  assert.equal(gh.branches['post/en/fixing-things'], result.commitSha);
  assert.equal(gh.branches.main, main, 'main is never touched');
  assert.equal(result.pullRequest.number, 1);
  assert.ok(gh.calls.every((c) => c.auth === 'Bearer github_pat_x'));
});

test('publishing again updates the same branch and reuses the PR', async () => {
  const gh = fakeGitHub();
  const first = await publishFiles(gh.client, opts(await find(gh), 'v1\n'));
  const target = await find(gh);
  assert.equal(target.parent, first.commitSha);
  const second = await publishFiles(gh.client, opts(target, 'v2\n'));
  assert.deepEqual(gh.commits[second.commitSha].parents, [first.commitSha]);
  assert.equal(second.pullRequest.number, 1);
  assert.equal(gh.pulls.length, 1);
  assert.ok(gh.calls.filter((c) => c.method === 'PATCH').every((c) => c.body.force === false));
});

test('nothing is written if the branch or its PR changed after the check', async () => {
  const gh = fakeGitHub();
  const fresh = await find(gh);
  await publishFiles(gh.client, opts(fresh, 'v1\n'));
  const writes = () => gh.calls.filter((c) => c.method !== 'GET').length;

  let before = writes();
  await assert.rejects(publishFiles(gh.client, opts(fresh, 'v2\n')), /Vuelve a comprobar/, 'the branch did not exist');

  const target = await find(gh);
  gh.commitByHand('post/es/x', { [FILE]: 'by hand\n' });
  await assert.rejects(publishFiles(gh.client, opts(target, 'v2\n')), /Vuelve a comprobar/, 'the branch moved');

  const again = await find(gh);
  gh.pulls[0].state = 'closed';
  await assert.rejects(publishFiles(gh.client, opts(again, 'v2\n')), /Vuelve a comprobar/, 'the PR was closed');
  assert.equal(writes(), before);
  assert.equal(gh.show('post/es/x')[FILE], 'by hand\n');
});

test('without an open PR, an old branch is left alone and a free name is used', async () => {
  const gh = fakeGitHub();
  await publishFiles(gh.client, opts(await find(gh), 'v1\n'));
  const old = gh.branches['post/es/x'];
  gh.pulls[0].state = 'closed';
  gh.branches['post/es/x-2'] = old; // another post
  const target = await find(gh);
  assert.deepEqual([target.branch, target.parent, target.pullRequest], ['post/es/x.2', gh.branches.main, null]);
  await publishFiles(gh.client, opts(target, 'v2\n'));
  assert.equal(gh.branches['post/es/x'], old);
  assert.equal((await find(gh)).branch, 'post/es/x.2', 'its PR is open: continued');
  delete gh.branches['post/es/x'];
  assert.equal((await find(gh)).branch, 'post/es/x.2', 'also when the first branch is gone');
});

test('refuses to commit to main', async () => {
  const gh = fakeGitHub();
  const target = { branch: 'main', parent: gh.branches.main, pullRequest: null, files: {} };
  await assert.rejects(publishFiles(gh.client, opts(target, 'x')), /post branch/);
});

test('blobSha is the hash git uses', async () => {
  assert.equal(await blobSha('hello\n'), 'ce013625030ba8dba906f756967f9e9ca394464a');
  assert.equal(await blobSha(new Uint8Array()), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
});

test('loadPosts reads paths and post identities from the repo', async () => {
  const gh = fakeGitHub({
    files: {
      'config.toml': 'x',
      'content/en/blog/_index.md': '---\ntitle: "Blog"\n---\n',
      'content/en/blog/2026/06/02/index.md': '---\ntitle: "A"\nslug: "a"\ntranslationKey: "a"\n---\n\nText\n',
      'content/en/blog/2026/06/02/pic.webp': 'bin',
    },
  });
  const { paths, posts } = await loadPosts(gh.client);
  assert.equal(paths.length, 4);
  assert.deepEqual(posts.map((p) => [p.path, p.lang, p.slug]), [['content/en/blog/2026/06/02/index.md', 'en', 'a']]);
  assert.equal(posts[0].source.endsWith('Text\n'), true);
});

test('toBase64 handles large binaries', () => {
  const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
  assert.equal(Buffer.from(toBase64(bytes), 'base64').equals(Buffer.from(bytes)), true);
});

test('getPullRequest reads the state of a pull request, or null when it does not exist', async () => {
  const fetch = async (url) =>
    url.endsWith('/pulls/7')
      ? new Response(JSON.stringify({ number: 7, html_url: 'h', state: 'closed', merged: true }), { status: 200, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  const client = createGitHubClient({ token: 't', owner: 'pablogarcor', repo: 'js-pablogarcor-web', fetch });
  assert.deepEqual(await client.getPullRequest(7), { number: 7, html_url: 'h', state: 'closed', merged: true });
  assert.equal(await client.getPullRequest(8), null);
});
