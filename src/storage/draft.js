// @ts-check
/**
 * What a draft holds, and how it becomes an editor session again. Pure: no
 * IndexedDB here (that is drafts.js), so the Node tests cover it.
 *
 * The document is stored as the Markdown it would publish. Markdown is what
 * the editor round-trips without loss, it survives changes to the model's
 * internals between versions of the editor, and a draft can be read by eye.
 * The undo history is not kept.
 */

import { metaOf, updateMeta } from '../hugo/post.js';
import { parseMarkdown } from '../markdown/parse.js';
import { serializeMarkdown } from '../markdown/serialize.js';

/**
 * @typedef {import('../model/document.js').Doc} Doc
 * @typedef {{ name: string, blob: Blob, isNew: boolean }} DraftImage
 *   isNew: added in the editor (to upload); otherwise opened with the post
 * @typedef {{
 *   id: string,
 *   updatedAt: string,
 *   title: string,
 *   markdown: string,
 *   lang: string,
 *   opened: { name: string, source: string } | null,
 *   publishedSlug: string | null,
 *   follow: { slugFollowsTitle: boolean, keyFollowsSlug: boolean },
 *   images: DraftImage[],
 *   published?: Published | null,
 * }} Draft
 * @typedef {{ number: number, url: string, branch: string, files?: { path: string, sha: string }[] }} SentTo
 *   a pull request the post was sent to; files: what it was sent there last
 *   time (missing in drafts saved by older versions)
 * @typedef {SentTo & { markdown: string, at: string, earlier?: SentTo[] }} Published
 *   the pull request the post was last published to, and the Markdown sent;
 *   earlier: other pull requests of this post that were still open then
 *   (its slug or language changed)
 * @typedef {Omit<Draft, 'updatedAt' | 'title' | 'markdown'> & { doc: Doc }} Session
 * @typedef {{
 *   number: number,
 *   path: string,
 *   lang: string,
 *   slug: string,
 *   translationKey: string,
 *   source: string | null,
 *   images: string[],
 * }} Merged
 *   the post of a draft whose pull request is merged, as it was sent;
 *   source: the file in main, null if it is not the one that was sent;
 *   images: the names of the images sent that main has, unchanged
 */

/**
 * @param {Session} session
 * @param {Date} [now]
 * @returns {Draft}
 */
export function toDraft({ doc, ...rest }, now = new Date()) {
  return { ...rest, updatedAt: now.toISOString(), title: String(metaOf(doc).title ?? ''), markdown: serializeMarkdown(doc) };
}

/**
 * @param {Draft} draft
 * @returns {Session}
 */
export function fromDraft({ updatedAt, title, markdown, ...rest }) {
  return { ...rest, doc: parseMarkdown(markdown) };
}

/**
 * Whether a session has anything worth keeping: an opened post with changes,
 * or a new post with a title, text or images.
 * @param {Session} session
 */
export function worthSaving(session) {
  const markdown = serializeMarkdown(session.doc);
  if (session.opened) return markdown !== session.opened.source;
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
  return Boolean(String(metaOf(session.doc).title ?? '').trim() || body || session.images.length);
}

/**
 * Where a draft stands with its pull request: never published, published
 * as it is now, or edited after publishing.
 * @param {Pick<Draft, 'markdown' | 'published'>} draft
 * @returns {'draft' | 'published' | 'changed'}
 */
export function publishState(draft) {
  if (!draft.published) return 'draft';
  return draft.published.markdown === draft.markdown ? 'published' : 'changed';
}

/**
 * A draft can go once its pull request is merged, unless it was edited
 * after publishing: those edits are only in the draft.
 * @param {Pick<Draft, 'markdown' | 'published'>} draft
 * @param {{ merged: boolean }} pullRequest
 */
export function canForget(draft, pullRequest) {
  return pullRequest.merged && publishState(draft) === 'published';
}

/**
 * What changes in a session once its pull request is merged: the post is
 * public, so its slug, translationKey and language are the ones sent, and
 * stay. If main has what was sent, that file is the new original: what is
 * published next is only what was written after sending it. If main has
 * something else, the original does not change and checkPublish explains it.
 * @param {Pick<Session, 'doc' | 'lang' | 'opened' | 'publishedSlug' | 'images'>} session
 * @param {Merged} merged
 * @returns {{
 *   lang: string,
 *   opened: Session['opened'],
 *   publishedSlug: string,
 *   images: DraftImage[],
 *   fix: (doc: Doc) => Doc,
 *   restored: boolean,
 * } | null} null if the session already knows.
 *   fix: puts the published values in a version of the document (every one of
 *   the undo history needs it); restored: the slug, translationKey or
 *   language had been changed after sending it
 */
export function adoptMerged({ doc, lang, opened, publishedSlug, images }, merged) {
  const { source, slug, translationKey } = merged;
  const meta = metaOf(doc);
  const restored = meta.slug !== slug || meta.translationKey !== translationKey || lang !== merged.lang;
  if (!restored && publishedSlug === slug && (source === null || opened?.source === source)) return null;

  /** @type {Record<string, any>} */
  const values = { slug, translationKey };
  // The editor used to add lastmod to the file it sent, not to the draft: if
  // main has one, the draft takes it, or the next edit would delete it.
  const lastmod = source === null ? undefined : metaOf(parseMarkdown(source)).lastmod;
  if (lastmod !== undefined) values.lastmod = lastmod;
  const inMain = new Set(source === null ? [] : merged.images);
  return {
    lang: merged.lang,
    opened: source === null ? opened : { name: merged.path.replace(/^.*\//, ''), source },
    publishedSlug: slug,
    images: images.map((img) => (img.isNew && inMain.has(img.name) ? { ...img, isNew: false } : img)),
    fix: (version) => updateMeta(version, values),
    restored,
  };
}

/**
 * Whether a tab may overwrite or delete a stored draft: it is the one the tab
 * loaded or saved last. If another tab has saved it since, it is not. One
 * that is gone may be written again.
 * @param {Pick<Draft, 'updatedAt'> | undefined} stored
 * @param {string | null} base the `updatedAt` the tab knows, null if it has not stored any
 */
export function canReplace(stored, base) {
  return !stored || stored.updatedAt === base;
}

/**
 * "hace 5 min", "ayer, 18:02"... for the drafts list.
 * @param {string} iso
 * @param {Date} [now]
 */
export function describeWhen(iso, now = new Date()) {
  const then = new Date(iso);
  const minutes = Math.round((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return 'ahora mismo';
  if (minutes < 60) return `hace ${minutes} min`;
  const time = then.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const day = (/** @type {Date} */ d) => d.toLocaleDateString('es-ES');
  if (day(then) === day(now)) return `hoy, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(then) === day(yesterday)) return `ayer, ${time}`;
  return `${then.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`;
}
