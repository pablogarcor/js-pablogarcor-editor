// @ts-check
/**
 * Publishing = one commit with the post and its images on a post branch,
 * plus a pull request against main. Azure Static Web Apps builds a preview
 * for the PR; merging it publishes the post.
 *
 * The commit is built with the Git Data API (blobs -> tree -> commit -> ref)
 * so the Markdown and every image land in a single commit. The Contents API
 * would make one commit per file.
 *
 * Nothing here pushes to main or merges. A rule on main that requires a pull
 * request stops direct pushes, but it does not limit the token to branches:
 * without required approvals, its permissions should be enough to merge a pull
 * request through the API, that is, to publish on the web.
 */

import { isPostPath, postRef } from '../hugo/post.js';

/**
 * @typedef {import('./client.js').GitHubClient} GitHubClient
 * @typedef {{ path: string, content: string | Uint8Array }} FileChange
 * @typedef {{ path: string, sha: string }} SentFile a file and its git blob hash
 * @typedef {{ number: number, url: string }} PullRequest
 * @typedef {{
 *   branch: string,
 *   parent: string,
 *   pullRequest: PullRequest | null,
 *   files: Record<string, string>,
 * }} Target
 *   where the next commit goes: on top of parent, in branch.
 *   pullRequest: the open one of that branch; null means the branch does not
 *   exist yet and starts from main;
 *   files: what the branch has now, path -> blob hash (empty for a new branch)
 */

/**
 * Finds where to publish. Only a branch with an open pull request is
 * continued. Otherwise the post starts again from main, in a branch name that
 * is free: `post/es/x`, or `post/es/x.2` when the old branch is still there
 * (a slug has no dots, so it cannot be the branch of another post). Old
 * branches are never moved or deleted.
 * @param {GitHubClient} client
 * @param {{ branch: string, main: string, base?: string, previous?: string[] }} opts
 *   main: the commit of main the post was checked against;
 *   previous: branches this post was sent to, preferred if several are open
 * @returns {Promise<Target>}
 */
export async function findTarget(client, { branch, main, base = 'main', previous = [] }) {
  const suffix = /^(\.\d+)?$/;
  const family = (await client.listBranches(branch)).filter((b) => b.name.startsWith(branch) && suffix.test(b.name.slice(branch.length)));
  family.sort((a, b) => Number(previous.includes(b.name)) - Number(previous.includes(a.name)));
  for (const { name, sha } of family) {
    const pr = await client.findOpenPullRequest(name, base);
    if (pr) return { branch: name, parent: sha, pullRequest: { number: pr.number, url: pr.html_url }, files: await listFiles(client, sha) };
  }
  const taken = new Set(family.map((b) => b.name));
  let free = branch;
  for (let n = 2; taken.has(free); n++) free = `${branch}.${n}`;
  return { branch: free, parent: main, pullRequest: null, files: {} };
}

/**
 * What continuing a pull request does to the files it already has, compared
 * with what the editor sent to it before. Pure.
 *
 * A file is deleted only if the editor sent it to this same pull request, the
 * new version does not have it and it is not in main.
 * @param {{
 *   target: Target,
 *   files: SentFile[],
 *   sent: SentFile[] | null,
 *   main: Record<string, string>,
 * }} input
 *   files: the new version of the post; sent: what the draft remembers having
 *   sent to this pull request, null if nothing; main: path -> blob hash
 * @returns {{ deletes: string[], warnings: string[] }}
 */
export function planUpdate({ target, files, sent, main }) {
  /** @type {string[]} */
  const warnings = [];
  if (!target.pullRequest) return { deletes: [], warnings };
  const pr = `PR #${target.pullRequest.number}`;
  const now = new Map(Object.entries(target.files));
  const before = new Map((sent ?? []).map((f) => [f.path, f.sha]));
  const next = new Set(files.map((f) => f.path));
  const inMain = new Map(Object.entries(main));

  const deletes = [...before.keys()].filter((path) => !next.has(path) && now.has(path) && !inMain.has(path));

  if (!sent) warnings.push(`El ${pr} ya está abierto en la rama ${target.branch}, y este borrador no recuerda qué ficheros envió: no se borrará ninguno.`);
  for (const { path, sha } of files) {
    const current = now.get(path);
    if (current === sha) continue;
    if (current === undefined) {
      if (before.has(path)) warnings.push(`${path} se borró a mano en la rama del ${pr}: este envío lo vuelve a añadir.`);
    } else if (current !== (before.get(path) ?? inMain.get(path))) {
      warnings.push(`${path} tiene en la rama del ${pr} cambios que no ha enviado este borrador: este envío los sobrescribe. Si quieres conservarlos, cópialos antes al editor.`);
    }
  }
  for (const path of deletes) {
    if (now.get(path) !== before.get(path)) warnings.push(`${path} tiene en la rama del ${pr} cambios que no ha enviado este borrador, y se va a borrar.`);
  }
  const left = [...now.keys()].filter((path) => !inMain.has(path) && !next.has(path) && !deletes.includes(path));
  if (left.length) warnings.push(`El ${pr} tiene ficheros que este borrador no ha enviado y que se quedan como están: ${left.join(', ')}. Si sobran, bórralos en GitHub.`);
  return { deletes, warnings };
}

/**
 * Sends one commit to the target and opens its pull request if it has none.
 * Stops, without writing, if the branch is not as findTarget saw it.
 * @param {GitHubClient} client
 * @param {{
 *   target: Target,
 *   base?: string,
 *   files: FileChange[],
 *   deletes?: string[],
 *   message: string,
 *   pullRequest: { title: string, body: string },
 * }} opts
 */
export async function publishFiles(client, { target, base = 'main', files, deletes = [], message, pullRequest }) {
  const { branch, parent: parentSha } = target;
  if (branch === base) throw new Error(`Refusing to commit straight to ${base}: use a post branch.`);
  const tip = (await client.listBranches(branch)).find((b) => b.name === branch)?.sha;
  const open = target.pullRequest ? await client.findOpenPullRequest(branch, base) : null;
  if (tip !== (target.pullRequest ? parentSha : undefined) || open?.number !== target.pullRequest?.number) {
    throw new Error(`la rama ${branch} o su PR han cambiado en GitHub desde la comprobación. Vuelve a comprobar.`);
  }
  const parent = await client.getCommit(parentSha);

  const blobs = await Promise.all(
    files.map((f) =>
      typeof f.content === 'string'
        ? client.createBlob({ content: f.content, encoding: 'utf-8' })
        : client.createBlob({ content: toBase64(f.content), encoding: 'base64' }),
    ),
  );
  const tree = await client.createTree({
    base_tree: parent.tree.sha,
    tree: [
      ...files.map((f, i) => ({ path: f.path, mode: '100644', type: 'blob', sha: /** @type {string | null} */ (blobs[i].sha) })),
      ...deletes.map((path) => ({ path, mode: '100644', type: 'blob', sha: null })),
    ],
  });

  let commitSha = parentSha;
  const changed = tree.sha !== parent.tree.sha;
  if (changed) {
    const commit = await client.createCommit({ message, tree: tree.sha, parents: [parentSha] });
    commitSha = commit.sha;
    if (target.pullRequest) await client.updateBranch(branch, commitSha);
    else await client.createBranch(branch, commitSha);
  }

  let pr = target.pullRequest;
  if (!pr && changed) {
    const created = await client.createPullRequest({ title: pullRequest.title, body: pullRequest.body, head: branch, base });
    pr = { number: created.number, url: created.html_url };
  }
  return { changed, branch, commitSha, pullRequest: pr };
}

/**
 * Path -> blob hash of every file in a commit.
 * @param {GitHubClient} client
 * @param {string} commitSha
 * @returns {Promise<Record<string, string>>}
 */
export async function listFiles(client, commitSha) {
  const commit = await client.getCommit(commitSha);
  const tree = await client.getTree(commit.tree.sha);
  if (tree.truncated) throw new Error('The repository tree is too large to list in one request.');
  return Object.fromEntries(tree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
}

/**
 * The hash git gives to a file, to compare it with the ones in a tree.
 * @param {string | Uint8Array} content
 */
export async function blobSha(content) {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(header.length + bytes.length);
  all.set(header);
  all.set(bytes, header.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', all));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Lists the posts on a branch: paths of every file, plus the identity of
 * each post (slug, translationKey...) read from its front matter. `files` maps
 * each path to its blob hash.
 * @param {GitHubClient} client
 * @param {{ ref?: string }} [opts]
 */
export async function loadPosts(client, { ref = 'main' } = {}) {
  const head = await client.getBranchRef(ref);
  if (!head) throw new Error(`Branch ${ref} not found`);
  const files = await listFiles(client, head.object.sha);
  const paths = Object.keys(files);
  const postPaths = paths.filter(isPostPath);
  const posts = await Promise.all(
    postPaths.map(async (path) => {
      const source = await client.getFileText(path, head.object.sha);
      return { ref: postRef(path, source), source };
    }),
  );
  return {
    sha: head.object.sha,
    files,
    paths,
    posts: posts.flatMap((p) => (p.ref ? [{ ...p.ref, source: p.source }] : [])),
  };
}

/**
 * Base64 without Buffer, so it also runs in the browser.
 * @param {Uint8Array} bytes
 */
export function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
