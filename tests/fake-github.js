import { createHash } from 'node:crypto';
import { createGitHubClient } from '../src/github/client.js';

const hash = (type, bytes) => createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * An in-memory GitHub: the parts of the Git Data and Pulls API the editor
 * uses. It keeps the content of every tree, so a test can look at what a
 * branch really has. Like GitHub, it refuses to delete a file that is not in
 * the tree and to move a branch to a commit that does not follow its tip.
 * @param {{ files?: Record<string, string> }} [opts] files: what main has
 */
export function fakeGitHub({ files = {} } = {}) {
  const calls = [];
  const blobs = {};
  const trees = {};
  const commits = {};
  const branches = {};
  const pulls = [];

  const addBlob = (content) => {
    const bytes = Buffer.from(content);
    const sha = hash('blob', bytes);
    blobs[sha] = bytes;
    return sha;
  };
  const addTree = (entries) => {
    const sorted = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1)));
    const sha = hash('tree', Buffer.from(JSON.stringify(sorted)));
    trees[sha] = sorted;
    return sha;
  };
  const addCommit = (tree, parents) => {
    const sha = hash('commit', Buffer.from(`${tree} ${parents} ${Object.keys(commits).length}`));
    commits[sha] = { sha, tree: { sha: tree }, parents };
    return sha;
  };
  const treeOf = (branch) => trees[commits[branches[branch]].tree.sha];
  /** Someone else commits to a branch: content by path, null deletes. */
  const commitByHand = (branch, changes) => {
    const entries = { ...treeOf(branch) };
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) delete entries[path];
      else entries[path] = addBlob(content);
    }
    branches[branch] = addCommit(addTree(entries), [branches[branch]]);
  };
  branches.main = addCommit(addTree({}), []);
  commitByHand('main', files);

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    const path = decodeURIComponent(pathname.replace('/repos/pablogarcor/js-pablogarcor-web', ''));
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, path, body, auth: init.headers.Authorization });
    const route = `${init.method} ${path}`;
    let m;
    if ((m = /^GET \/git\/ref\/heads\/(.+)$/.exec(route))) {
      return branches[m[1]] ? json(200, { object: { sha: branches[m[1]] } }) : json(404, { message: 'Not Found' });
    }
    if ((m = /^GET \/git\/matching-refs\/heads\/(.+)$/.exec(route))) {
      return json(200, Object.keys(branches).filter((b) => b.startsWith(m[1])).sort().map((b) => ({ ref: `refs/heads/${b}`, object: { sha: branches[b] } })));
    }
    if ((m = /^GET \/git\/commits\/(.+)$/.exec(route))) return json(200, commits[m[1]]);
    if ((m = /^GET \/git\/trees\/(.+)$/.exec(route))) {
      return json(200, { truncated: false, tree: Object.entries(trees[m[1]]).map(([p, sha]) => ({ path: p, type: 'blob', sha })) });
    }
    if ((m = /^GET \/contents\/(.+)$/.exec(route))) {
      const sha = trees[commits[searchParams.get('ref')].tree.sha][m[1]];
      return new Response(blobs[sha], { status: 200, headers: { 'content-type': 'application/vnd.github.raw+json; charset=utf-8' } });
    }
    if (route === 'POST /git/blobs') return json(201, { sha: addBlob(Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8')) });
    if (route === 'POST /git/trees') {
      const entries = { ...trees[body.base_tree] };
      for (const e of body.tree) {
        if (e.sha !== null) entries[e.path] = e.sha;
        else if (e.path in entries) delete entries[e.path];
        else return json(422, { message: 'GitRPC::BadObjectState' });
      }
      return json(201, { sha: addTree(entries) });
    }
    if (route === 'POST /git/commits') return json(201, { sha: addCommit(body.tree, body.parents) });
    if (route === 'POST /git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (branches[name]) return json(422, { message: 'Reference already exists' });
      branches[name] = body.sha;
      return json(201, {});
    }
    if ((m = /^PATCH \/git\/refs\/heads\/(.+)$/.exec(route))) {
      if (!body.force && !commits[body.sha].parents.includes(branches[m[1]])) return json(422, { message: 'Update is not a fast forward' });
      branches[m[1]] = body.sha;
      return json(200, {});
    }
    if (route === 'GET /pulls') {
      const head = searchParams.get('head').split(':')[1];
      return json(200, pulls.filter((p) => p.head === head && p.state === searchParams.get('state')));
    }
    if ((m = /^GET \/pulls\/(\d+)$/.exec(route))) return pulls[m[1] - 1] ? json(200, pulls[m[1] - 1]) : json(404, { message: 'Not Found' });
    if (route === 'POST /pulls') {
      const number = pulls.length + 1;
      pulls.push({ number, html_url: `https://github.com/pr/${number}`, head: body.head, state: 'open', merged: false });
      return json(201, pulls[number - 1]);
    }
    return json(500, { message: `unexpected ${route}` });
  };

  return {
    fetch,
    calls,
    commits,
    branches,
    pulls,
    commitByHand,
    /** The files of a branch: path -> text. */
    show: (branch) => Object.fromEntries(Object.entries(treeOf(branch)).map(([p, sha]) => [p, blobs[sha].toString()])),
    client: createGitHubClient({ token: 'github_pat_x', owner: 'pablogarcor', repo: 'js-pablogarcor-web', fetch }),
  };
}
