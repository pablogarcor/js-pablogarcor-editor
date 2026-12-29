// @ts-check
/**
 * What the publish panel does, without the page: check a post against main
 * and against its open pull request, and send exactly what was checked. No
 * DOM, so the Node tests cover it with a fake GitHub.
 */

import { isPostPath, postRef, preparePublish } from '../hugo/post.js';
import { serializeMarkdown } from '../markdown/serialize.js';
import { blobSha, findTarget, listFiles, loadPosts, planUpdate, publishFiles } from '../github/publish.js';

/**
 * @typedef {import('../model/document.js').Doc} Doc
 * @typedef {import('../github/client.js').GitHubClient} GitHubClient
 * @typedef {import('../storage/draft.js').Published} Published
 * @typedef {import('../storage/draft.js').SentTo} SentTo
 * @typedef {import('../storage/draft.js').Merged} Merged
 * @typedef {{
 *   draftId: string | null,
 *   doc: Doc,
 *   lang: string,
 *   original: string | null,
 *   images: { name: string, blob: Blob }[],
 *   published: Published | null,
 * }} PublishInput
 *   images: the images added in the editor (the ones to upload);
 *   published: where this post was sent before
 * @typedef {{
 *   input: PublishInput,
 *   plan: NonNullable<ReturnType<typeof preparePublish>['plan']>,
 *   target: import('../github/publish.js').Target,
 *   files: import('../github/publish.js').SentFile[],
 *   deletes: string[],
 *   earlier: SentTo[],
 * }} Checked
 *   files: the hashes of the plan's files; deletes: the files sent before that
 *   the new version no longer has; earlier: other pull requests of this post
 *   that are still open
 */

/**
 * Whether two inputs would publish the same: same post, language and images,
 * and nothing sent in between.
 * @param {PublishInput} a
 * @param {PublishInput} b
 */
export function sameInput(a, b) {
  return (
    a.draftId === b.draftId &&
    a.doc === b.doc &&
    a.lang === b.lang &&
    a.original === b.original &&
    a.published === b.published &&
    a.images.length === b.images.length &&
    a.images.every((img, i) => img.name === b.images[i].name && img.blob === b.images[i].blob)
  );
}

/**
 * Whether the pull request a post was last sent to is merged, and whether
 * main still has the post as it was sent. The session has to adopt the answer
 * (adoptMerged in storage/draft.js) before the post is checked. Writes nothing.
 * @param {GitHubClient} client
 * @param {Published | null} published
 * @returns {Promise<Merged | null>} null if it is not merged, or if the draft
 *   is from an older version, which did not note what it sent
 */
export async function findMerged(client, published) {
  const sent = published?.files?.find((f) => isPostPath(f.path));
  const ref = published && sent ? postRef(sent.path, published.markdown) : null;
  if (!published?.files || !sent || !ref) return null;
  const pr = await client.getPullRequest(published.number);
  if (!pr?.merged) return null;
  const head = await client.getBranchRef('main');
  if (!head) throw new Error('Branch main not found');
  const main = new Map(Object.entries(await listFiles(client, head.object.sha)));
  const dir = sent.path.replace(/[^/]+$/, '');
  return {
    number: published.number,
    path: sent.path,
    lang: ref.lang,
    slug: ref.slug,
    translationKey: ref.translationKey,
    source: main.get(sent.path) === sent.sha ? await client.getFileText(sent.path, head.object.sha) : null,
    images: published.files.filter((f) => f !== sent && main.get(f.path) === f.sha).map((f) => f.path.slice(dir.length)),
  };
}

/**
 * Checks a post. Writes nothing.
 * @param {GitHubClient} client
 * @param {PublishInput} input
 * @param {Merged | null} [merged] what findMerged said, already adopted in input
 * @returns {Promise<{ errors: string[], warnings: string[], checked: Checked | null }>}
 */
export async function checkPublish(client, input, merged = null) {
  const repo = await loadPosts(client);
  if (merged && merged.source === null && !repo.posts.some((p) => p.source === input.original)) {
    const what = repo.paths.includes(merged.path)
      ? `${merged.path} ha cambiado en main y ya no es lo que envió este borrador. No se sobrescribe: actualiza tu copia del blog (git pull), abre ese fichero con «Abrir post…» y pasa a él los cambios que te falten.`
      : `${merged.path} ya no está en main: se ha movido o borrado. Si se ha movido, actualiza tu copia del blog (git pull), ábrelo con «Abrir post…» y pasa a él los cambios que te falten. Si se ha borrado, crea un post nuevo.`;
    return { errors: [`El PR #${merged.number} de este post está mergeado, pero ${what} Este borrador se conserva.`], warnings: [], checked: null };
  }
  const images = await Promise.all(input.images.map(async (i) => ({ name: i.name, bytes: new Uint8Array(await i.blob.arrayBuffer()) })));
  const { errors, warnings, plan } = preparePublish({ doc: input.doc, lang: input.lang, original: input.original, images, repo });
  if (!plan) return { errors, warnings, checked: null };

  /** @type {SentTo[]} */
  const records = input.published ? [input.published, ...(input.published.earlier ?? [])] : [];
  const target = await findTarget(client, { branch: plan.branch, main: repo.sha, previous: records.map((r) => r.branch) });
  const files = await Promise.all(plan.files.map(async (f) => ({ path: f.path, sha: await blobSha(f.content) })));
  const sent = records.find((r) => r.number === target.pullRequest?.number)?.files ?? null;
  const update = planUpdate({ target, files, sent, main: repo.files });
  warnings.push(...update.warnings);

  /** @type {SentTo[]} */
  const earlier = [];
  for (const { number, url, branch, files: sentFiles } of records) {
    if (number === target.pullRequest?.number) continue;
    const pr = await client.getPullRequest(number);
    if (pr?.state !== 'open') continue;
    earlier.push({ number, url, branch, files: sentFiles });
    warnings.push(`El PR #${number} de este post (rama ${branch}) sigue abierto, con el slug o el idioma de antes. Este envío va a otra rama y no lo cambia: ciérralo en GitHub sin hacer merge, o el post se publicará dos veces.`);
  }
  return { errors, warnings, checked: { input, plan, target, files, deletes: update.deletes, earlier } };
}

/**
 * Sends what was checked.
 * @param {GitHubClient} client
 * @param {Checked} checked
 * @returns {Promise<{ changed: boolean, branch: string, published: Published | null }>}
 *   published: what the draft has to remember
 */
export async function sendPublish(client, { input, plan, target, files, deletes, earlier }) {
  const { changed, branch, pullRequest } = await publishFiles(client, { target, files: plan.files, deletes, message: plan.message, pullRequest: plan.pullRequest });
  if (!pullRequest) return { changed, branch, published: null };
  return { changed, branch, published: { ...pullRequest, branch, files, earlier, markdown: serializeMarkdown(input.doc), at: new Date().toISOString() } };
}
