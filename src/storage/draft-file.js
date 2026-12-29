// @ts-check
/**
 * A draft as a file the user can keep: a .zip with the post (index.md), its
 * images, and what else the draft holds (borrador.json). Loading it in
 * another browser or port gives the same draft. Pure: the Node tests cover it.
 *
 * Fields are copied one by one, in both directions. Writing, so that nothing
 * is included by accident (a draft never holds the token); reading, because
 * the file may come from anywhere: every value is checked.
 */

import { LANGS, metaOf, slugify } from '../hugo/post.js';
import { parseMarkdown } from '../markdown/parse.js';
import { readZip, writeZip } from './zip.js';

/**
 * @typedef {import('./draft.js').Draft} Draft
 * @typedef {import('./draft.js').SentTo} SentTo
 * @typedef {import('./draft.js').Published} Published
 */

const FORMAT = 'js-pablogarcor-editor/borrador';
/** Change it when an older editor could not read the file without losing something. */
const VERSION = 1;
const POST = 'index.md';
const DATA = 'borrador.json';

/** @param {SentTo} sent @returns {SentTo} */
const copySent = ({ number, url, branch, files }) => ({
  number,
  url,
  branch,
  ...(files ? { files: files.map(({ path, sha }) => ({ path, sha })) } : {}),
});

/** @param {Published} published @returns {Published} */
const copyPublished = (published) => ({
  ...copySent(published),
  markdown: published.markdown,
  at: published.at,
  ...(published.earlier ? { earlier: published.earlier.map(copySent) } : {}),
});

/**
 * @param {Draft} draft
 * @returns {Promise<Blob>}
 */
export async function draftToFile(draft) {
  const data = {
    format: FORMAT,
    version: VERSION,
    updatedAt: draft.updatedAt,
    lang: draft.lang,
    opened: draft.opened && { name: draft.opened.name, source: draft.opened.source },
    publishedSlug: draft.publishedSlug,
    follow: { slugFollowsTitle: draft.follow.slugFollowsTitle, keyFollowsSlug: draft.follow.keyFollowsSlug },
    images: draft.images.map(({ name, blob, isNew }) => ({ name, type: blob.type, isNew })),
    published: draft.published ? copyPublished(draft.published) : null,
  };
  const encoder = new TextEncoder();
  const images = await Promise.all(draft.images.map(async ({ name, blob }) => ({ name, bytes: new Uint8Array(await blob.arrayBuffer()) })));
  const zip = writeZip([
    { name: POST, bytes: encoder.encode(draft.markdown) },
    { name: DATA, bytes: encoder.encode(`${JSON.stringify(data, null, 2)}\n`) },
    ...images,
  ]);
  return new Blob([zip], { type: 'application/zip' });
}

/**
 * "borrador-mi-post-2026-12-28-1805.zip", with the local time of the last change.
 * @param {Pick<Draft, 'title' | 'updatedAt'>} draft
 */
export function draftFileName({ title, updatedAt }) {
  const d = new Date(updatedAt);
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
  return `borrador-${slugify(title).slice(0, 60).replace(/-$/, '') || 'sin-titulo'}-${when}.zip`;
}

/**
 * The draft in a file, ready to be stored as a new one. Throws, with the
 * reason, if the file is not a complete copy.
 * @param {Blob} file
 * @param {string} id of the new draft: never the one it had, which may still
 *   be in this browser with later changes
 * @returns {Promise<Draft>}
 */
export async function draftFromFile(file, id) {
  const files = new Map(readZip(new Uint8Array(await file.arrayBuffer())).map((f) => [f.name, f.bytes]));
  const post = files.get(POST);
  const json = files.get(DATA);
  if (!post || !json) throw new Error('no es la copia de un borrador.');
  // ignoreBOM: keep it if there is one, the text must come back as it was.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const markdown = decoder.decode(post);

  /** @type {any} */
  let data;
  try {
    data = JSON.parse(decoder.decode(json));
  } catch {
    throw new Error(`${DATA} no se puede leer.`);
  }
  if (data?.format !== FORMAT) throw new Error('no es la copia de un borrador.');
  if (data.version !== VERSION) throw new Error('la copia es de otra versión del editor: actualízalo y vuelve a probar.');

  const { updatedAt, lang, opened, publishedSlug, follow, images, published } = data;
  check(isDate(updatedAt), 'updatedAt');
  check(LANGS.includes(lang), 'lang');
  check(opened === null || (isText(opened?.name) && isText(opened.source)), 'opened');
  check(publishedSlug === null || isText(publishedSlug), 'publishedSlug');
  check(typeof follow?.slugFollowsTitle === 'boolean' && typeof follow.keyFollowsSlug === 'boolean', 'follow');
  check(published === null || isPublished(published), 'published');
  check(Array.isArray(images) && images.every(isImage) && new Set(images.map((i) => i.name)).size === images.length, 'images');

  return {
    id,
    updatedAt: new Date(updatedAt).toISOString(),
    title: String(metaOf(parseMarkdown(markdown)).title ?? ''),
    markdown,
    lang,
    opened: opened && { name: opened.name, source: opened.source },
    publishedSlug,
    follow: { slugFollowsTitle: follow.slugFollowsTitle, keyFollowsSlug: follow.keyFollowsSlug },
    images: images.map((/** @type {{ name: string, type: string, isNew: boolean }} */ { name, type, isNew }) => {
      const bytes = files.get(name);
      if (!bytes) throw new Error(`falta la imagen ${name}.`);
      return { name, blob: new Blob([bytes], { type }), isNew };
    }),
    published: published && copyPublished(published),
  };
}

/** @param {boolean} ok @param {string} field */
function check(ok, field) {
  if (!ok) throw new Error(`${DATA} tiene un valor no válido en «${field}».`);
}

/** @param {unknown} value */
const isText = (value) => typeof value === 'string';

/** @param {unknown} value */
const isDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

/** @param {any} image */
const isImage = (image) =>
  isText(image?.name) && image.name !== '' && image.name !== POST && image.name !== DATA && !/[\\/]/.test(image.name) &&
  isText(image.type) && image.type.startsWith('image/') && typeof image.isNew === 'boolean';

/** The page links to `url`. @param {any} sent */
const isSent = (sent) =>
  Number.isInteger(sent?.number) && isText(sent.url) && sent.url.startsWith('https://github.com/') && isText(sent.branch) &&
  (sent.files === undefined || (Array.isArray(sent.files) && sent.files.every((/** @type {any} */ f) => isText(f?.path) && isText(f.sha))));

/** @param {any} published */
const isPublished = (published) =>
  isSent(published) && isText(published.markdown) && isDate(published.at) &&
  (published.earlier === undefined || (Array.isArray(published.earlier) && published.earlier.every(isSent)));
