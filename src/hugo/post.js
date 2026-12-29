// @ts-check
/**
 * Everything that knows how pablogarcor.com stores its posts. If the blog
 * changes its conventions, this is the only module to touch.
 *
 * Conventions (from the blog repo, Hugo with permalinks blog = "/:slug/"):
 *  - posts live in content/{en,es}/blog/yyyy/mm/dd/
 *  - a post with images is a leaf bundle: dd/<slug>/index.md + its .webp
 *    (older ones: dd/index.md)
 *  - a post without images may be a single file: dd/<slug>.md
 *  - "#narrow" at the end of an image path (photo.webp#narrow) shows it
 *    centred and narrower: portrait photos, phone screenshots. It is not part
 *    of the file name (layouts/_markup/render-image.html in the blog)
 *  - front matter, in this order: title, date, lastmod, slug, translationKey,
 *    aliases, author, tags, description
 *  - the modification date comes from git: lastmod is never written, and one
 *    that a post already has stays as it is
 *  - slug is the public URL and must never change once published
 *  - translationKey pairs translations across languages; independent posts
 *    use different keys
 */

import { createDocument } from '../model/document.js';
import { fieldsOf, parseFrontMatter, setField, splitFrontMatter } from '../markdown/frontmatter.js';
import { checkBlock, findUnreadable, serializeMarkdown } from '../markdown/serialize.js';

/**
 * @typedef {import('../model/document.js').Doc} Doc
 * @typedef {import('../model/document.js').Block} Block
 * @typedef {{ path: string, lang: string, slug: string, translationKey: string, title: string, date: string }} PostRef
 * @typedef {{ errors: string[], warnings: string[] }} Report
 */

export const LANGS = /** @type {const} */ (['en', 'es']);
export const AUTHOR = 'Pablo García Ortega';
export const FIELD_ORDER = ['title', 'date', 'lastmod', 'slug', 'translationKey', 'aliases', 'author', 'tags', 'description'];
export const TIME_ZONE = 'Europe/Madrid';
/** Longest title of a new English post: with the site's suffix, the <title> stays within 70. */
export const EN_TITLE_LIMIT = 48;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const POST_PATH = /^content\/(en|es)\/blog\/(\d{4})\/(\d{2})(?:\/(\d{2}))?\/(?:.+\/)?[^/]+\.md$/;

/**
 * Suggested slug for a title. Only a suggestion: published slugs are often
 * shorter than the title, and the author picks the final one.
 * @param {string} text
 */
export function slugify(text) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Today's date as YYYY-MM-DD in the blog's time zone.
 * @param {Date} [now]
 * @param {string} [timeZone]
 */
export function todayISO(now = new Date(), timeZone = TIME_ZONE) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * A new, empty post with its front matter in the blog's field order.
 * @param {{ lang: string, title: string, slug?: string, date?: string, translationKey?: string, author?: string, tags?: string[], description?: string }} meta
 * @returns {Doc}
 */
export function newPost({ lang, title, slug = slugify(title), date = todayISO(), translationKey = slug, author = AUTHOR, tags = [], description = '' }) {
  if (!LANGS.includes(/** @type {any} */ (lang))) throw new Error(`Idioma desconocido: ${lang}`);
  const fields = { title, date, slug, translationKey, author, tags, description };
  /** @type {import('../markdown/frontmatter.js').FrontMatter | null} */
  let fm = null;
  for (const [key, value] of Object.entries(fields)) fm = setField(fm, key, value, { order: FIELD_ORDER });
  return createDocument({ frontMatter: fm, blocks: [] });
}

/**
 * Tags typed as text: comma separated, trimmed, without empties or repeats
 * (repeats compared ignoring case and accents; the first spelling wins).
 * @param {string} text
 * @returns {string[]}
 */
export function parseTags(text) {
  const seen = new Set();
  /** @type {string[]} */
  const out = [];
  for (const raw of text.split(',')) {
    const tag = raw.trim().replace(/\s+/g, ' ');
    const key = slugify(tag);
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/**
 * Front matter changes for one edit in the metadata form. While the author
 * has not typed a slug of their own, it follows the title; translationKey
 * follows the slug until it is typed by hand. Published posts never change
 * slug or translationKey here.
 * @param {string} field title, date, slug, translationKey, tags (as text) or description
 * @param {string} value as typed
 * @param {{ slugFollowsTitle: boolean, keyFollowsSlug: boolean }} follow
 * @returns {Record<string, any>}
 */
export function metaEdit(field, value, follow) {
  if (field === 'tags') return { tags: parseTags(value) };
  if (field === 'title') {
    if (!follow.slugFollowsTitle) return { title: value };
    const slug = slugify(value);
    return follow.keyFollowsSlug ? { title: value, slug, translationKey: slug } : { title: value, slug };
  }
  if (field === 'slug') return follow.keyFollowsSlug ? { slug: value, translationKey: value } : { slug: value };
  return { [field]: value };
}

/**
 * Updates front matter fields, keeping the original lines of the others.
 * @param {Doc} doc
 * @param {Record<string, any>} changes
 * @returns {Doc}
 */
export function updateMeta(doc, changes) {
  let fm = doc.frontMatter;
  for (const [key, value] of Object.entries(changes)) fm = setField(fm, key, value, { order: FIELD_ORDER });
  return { ...doc, frontMatter: fm };
}

/**
 * @param {Doc} doc
 * @returns {Record<string, any>}
 */
export function metaOf(doc) {
  return fieldsOf(doc.frontMatter);
}

/**
 * Reads the identity of an existing post from its path and front matter.
 * @param {string} path
 * @param {string} source
 * @returns {PostRef | null}
 */
export function postRef(path, source) {
  const m = POST_PATH.exec(path);
  if (!m) return null;
  const { frontMatter } = splitFrontMatter(source);
  const meta = frontMatter ? fieldsOf(parseFrontMatter(frontMatter)) : {};
  return {
    path,
    lang: m[1],
    slug: String(meta.slug ?? ''),
    translationKey: String(meta.translationKey ?? ''),
    title: String(meta.title ?? ''),
    date: String(meta.date ?? ''),
  };
}

/** @param {string} path */
export function isPostPath(path) {
  return POST_PATH.test(path) && !/\/_index\.md$/.test(path);
}

/**
 * Where a new post goes. Hugo turns a folder with index.md into a leaf
 * bundle and treats any other .md inside it as a resource (it would never
 * be published), and the other way round: an index.md added next to a
 * single-file post would swallow it. So a post with images always gets its
 * own folder (dd/<slug>/index.md), even on an empty day: another post of that
 * day may be waiting in a pull request, which main does not show. The URL
 * comes from the slug, so the extra folder is invisible.
 * @param {{ lang: string, date: string, slug: string, bundle: boolean, existingPaths: string[] }} opts
 * @returns {{ path: string, dir: string, bundle: boolean }}
 */
export function postLocation({ lang, date, slug, bundle, existingPaths }) {
  if (!DATE.test(date)) throw new Error(`Fecha no válida: ${date}`);
  const [y, mo, d] = date.split('-');
  const day = `content/${lang}/blog/${y}/${mo}/${d}`;
  const inDay = existingPaths.filter((p) => p.startsWith(`${day}/`)).map((p) => p.slice(day.length + 1));
  const dayIsBundle = inDay.includes('index.md');
  const nestedDir = `${day}/${slug}`;
  if (bundle || dayIsBundle) {
    if (existingPaths.some((p) => p.startsWith(`${nestedDir}/`))) throw new Error(`Ya existe ${nestedDir}/`);
    return { path: `${nestedDir}/index.md`, dir: nestedDir, bundle: true };
  }
  const single = `${day}/${slug}.md`;
  if (existingPaths.includes(single)) throw new Error(`Ya existe ${single}`);
  return { path: single, dir: day, bundle: false };
}

/**
 * Slug and translation conflicts against the posts already in the repo.
 * @param {PostRef[]} posts
 * @param {{ path?: string, lang: string, slug: string, translationKey: string }} post
 * @returns {Report & { translationOf: PostRef | null }}
 */
export function checkIdentity(posts, post) {
  const others = posts.filter((p) => p.path !== post.path);
  const errors = [];
  const warnings = [];
  const sameSlug = others.find((p) => p.lang === post.lang && p.slug === post.slug);
  if (sameSlug) errors.push(`El slug "${post.slug}" ya lo usa ${sameSlug.path}: los dos posts tendrían la misma URL.`);
  const sameKey = others.filter((p) => p.translationKey === post.translationKey);
  const sameLang = sameKey.find((p) => p.lang === post.lang);
  if (sameLang) errors.push(`El translationKey "${post.translationKey}" ya lo usa ${sameLang.path} en el mismo idioma.`);
  const translationOf = sameKey.find((p) => p.lang !== post.lang) ?? null;
  if (translationOf) warnings.push(`Se enlazará como traducción de "${translationOf.title}" (${translationOf.lang}).`);
  return { errors, warnings, translationOf };
}

/**
 * The file an image path points to: without "./" and without the fragment
 * ("./photo.webp#narrow" is the file photo.webp). Always compare images with
 * files through this function.
 * @param {string} src
 */
export function imageFile(src) {
  return src.replace(/#.*$/, '').replace(/^\.\//, '');
}

/** @param {string} src */
export function isNarrow(src) {
  return src.endsWith('#narrow');
}

/**
 * The same image path, shown narrow or at its normal size.
 * @param {string} src
 * @param {boolean} narrow
 */
export function setNarrow(src, narrow) {
  if (narrow === isNarrow(src)) return src;
  return src.replace(/#.*$/, '') + (narrow ? '#narrow' : '');
}

/**
 * File names a new image must not get: the ones already loaded and every
 * .webp the post mentions, now or in the file it was opened from. It searches
 * the Markdown and not only the images of the model, because blocks kept as
 * source (<img src="photo.webp">) mention files too.
 * @param {Doc} doc
 * @param {{ loaded?: string[], original?: string | null }} [opts]
 * @returns {string[]}
 */
export function takenImageNames(doc, { loaded = [], original = null } = {}) {
  const mentioned = `${serializeMarkdown(doc)}\n${original ?? ''}`.match(/[a-z0-9-]+\.webp/gi) ?? [];
  return [...new Set([...loaded, ...mentioned].map((name) => name.toLowerCase()))];
}

/**
 * Relative image paths a post points to (block images and inline images).
 * @param {Doc} doc
 */
export function referencedImages(doc) {
  /** @type {{ src: string, alt: string }[]} */
  const found = [];
  /** @param {import('../model/inline.js').Run[]} runs */
  const fromRuns = (runs) => {
    for (const r of runs) if (r.type === 'image') found.push({ src: r.src, alt: r.alt });
  };
  for (const b of doc.blocks) {
    if (b.type === 'image') found.push({ src: b.src, alt: b.alt });
    else if (b.type === 'list') b.items.forEach((i) => fromRuns(i.runs));
    else if ('runs' in b) fromRuns(b.runs);
  }
  return found.filter((i) => !/^[a-z][a-z0-9+.-]*:|^\/|^#/i.test(i.src));
}

/**
 * Shortcodes written as text or code. Hugo runs them wherever they are, also
 * inside a code block, and the build fails if they do not exist or are not
 * closed. Written as a comment (a slash and an asterisk inside the braces),
 * Hugo shows them as they are. Blocks kept as source are not checked: a
 * shortcode is meant to run there.
 * @param {Doc} doc
 * @returns {string[]} as they will be written, cut if they are long
 */
export function liveShortcodes(doc) {
  const found = doc.blocks.flatMap((b) => {
    if (b.type === 'raw') return [];
    const md = (b.raw ?? checkBlock(b).markdown).replace(/\{\{([<%])\/\*[\s\S]*?\*\/[>%]\}\}/g, '');
    return md.match(/\{\{[<%](?:[^\n]*?[>%]\}\}|[^\n]{0,40})/g) ?? [];
  });
  return [...new Set(found)];
}

/**
 * Checks a post before publishing.
 * @param {Doc} doc
 * @param {{ images?: string[], publishedSlug?: string, newPostLang?: string }} [opts]
 *   images: file names that will be in the bundle (already there or new);
 *   publishedSlug: the slug the post had when it was opened, if it was
 *   already published;
 *   newPostLang: the language of a new post; leave it out for a published one
 * @returns {Report}
 */
export function validatePost(doc, { images = [], publishedSlug, newPostLang } = {}) {
  const meta = metaOf(doc);
  const errors = [];
  const warnings = [];
  if (!meta.title || !String(meta.title).trim()) errors.push('Falta el título.');
  const titleLength = [...String(meta.title ?? '').trim()].length;
  if (newPostLang === 'en' && titleLength > EN_TITLE_LIMIT) warnings.push(`El título tiene ${titleLength} caracteres; en los posts en inglés, como mucho ${EN_TITLE_LIMIT}.`);
  if (!DATE.test(String(meta.date ?? ''))) errors.push('La fecha debe tener el formato AAAA-MM-DD.');
  if (meta.lastmod !== undefined && !DATE.test(String(meta.lastmod))) errors.push('lastmod debe tener el formato AAAA-MM-DD.');
  if (!SLUG.test(String(meta.slug ?? ''))) errors.push('El slug solo admite minúsculas, números y guiones.');
  if (publishedSlug && meta.slug !== publishedSlug) errors.push(`No se puede cambiar el slug de un post publicado (era "${publishedSlug}"): es su URL.`);
  if (!meta.translationKey) errors.push('Falta el translationKey.');
  if (!Array.isArray(meta.tags) || meta.tags.length === 0) warnings.push('El post no tiene etiquetas.');
  const description = String(meta.description ?? '');
  if (!description) warnings.push('Falta la descripción (se usa en buscadores y al compartir).');
  else if (description.length > 160) warnings.push(`La descripción tiene ${description.length} caracteres; los buscadores suelen cortar hacia los 160.`);
  // The editor always keeps one paragraph to type in: empty paragraphs are not content.
  if (doc.blocks.every((b) => b.type === 'paragraph' && b.runs.length === 0)) errors.push('El post está vacío.');

  for (const code of liveShortcodes(doc)) {
    const closed = /^\{\{([<%])\s*(.*?)\s*[>%]\}\}$/.exec(code);
    const fix = closed
      ? `Para que se lea tal cual, escríbelo así: {{${closed[1]}/* ${closed[2]} */${closed[1] === '<' ? '>' : '%'}}}`
      : `Para que se lea tal cual, separa las llaves: {{ ${code[2]}`;
    warnings.push(`Hugo tratará "${code}" como un shortcode, aunque sea texto o código: lo ejecutará o, si no existe o no está cerrado, no podrá construir la web. ${fix}`);
  }

  const available = new Set(images);
  for (const img of referencedImages(doc)) {
    const name = imageFile(img.src);
    if (!available.has(name)) errors.push(`La imagen "${img.src}" no está en el post.`);
    if (!/\.webp$/i.test(name)) warnings.push(`"${img.src}" no es WebP; el resto del blog usa WebP.`);
    if (!img.alt.trim()) warnings.push(`La imagen "${img.src}" no tiene texto alternativo.`);
  }
  return { errors, warnings };
}

/**
 * The files a publish has to write, with the branch and commit message.
 * @param {{
 *   doc: Doc,
 *   lang: string,
 *   existingPaths: string[],
 *   path?: string,
 *   images?: { name: string, bytes: Uint8Array }[],
 * }} opts
 *   path: set when editing a post that already exists;
 *   images: new image files to add to the bundle; one that already exists in
 *   the repository is an error, never an overwrite
 */
export function planPublish({ doc, lang, existingPaths, path, images = [] }) {
  const isUpdate = path !== undefined;
  const meta = metaOf(doc);
  const needsBundle = images.length > 0 || referencedImages(doc).length > 0;
  const location = isUpdate
    ? { path, dir: path.replace(/\/[^/]+$/, ''), bundle: /\/index\.md$/.test(path) }
    : postLocation({ lang, date: meta.date, slug: meta.slug, bundle: needsBundle, existingPaths });
  if (needsBundle && !location.bundle) {
    throw new Error(`${location.path} es un post de un solo fichero: para añadirle imágenes hay que convertirlo en bundle (carpeta con index.md).`);
  }
  const overwritten = images.filter((img) => existingPaths.includes(`${location.dir}/${img.name}`)).map((img) => `"${img.name}"`);
  if (overwritten.length) {
    throw new Error(
      overwritten.length === 1
        ? `La imagen nueva ${overwritten[0]} se llama igual que un fichero que ya está en main (${location.dir}/) y lo sobrescribiría. Quítala del post y vuelve a añadirla: recibirá otro nombre.`
        : `Las imágenes nuevas ${overwritten.join(', ')} se llaman igual que ficheros que ya están en main (${location.dir}/) y los sobrescribirían. Quítalas del post y vuelve a añadirlas: recibirán otros nombres.`,
    );
  }
  const markdown = serializeMarkdown(doc);
  /** @type {{ path: string, content: string | Uint8Array }[]} */
  const files = [{ path: location.path, content: markdown }];
  for (const img of images) files.push({ path: `${location.dir}/${img.name}`, content: img.bytes });
  return {
    doc,
    path: location.path,
    markdown,
    files,
    branch: `post/${lang}/${meta.slug}`,
    message: `content: ${isUpdate ? 'update' : 'add'} post "${meta.title}"`,
    pullRequest: {
      title: `${isUpdate ? 'Update' : 'New'} post (${lang}): ${meta.title}`,
      body: [`Post: \`${location.path}\``, `URL: /${lang === 'en' ? '' : `${lang}/`}${meta.slug}/`].join('\n'),
    },
  };
}

/** @param {Block} block the first one that is not read back as the editor shows it */
function unreadableWarning(block) {
  const line = (block.type === 'raw' ? block.source : (block.raw ?? checkBlock(block).markdown)).trim().split('\n')[0];
  const start = line.length > 60 ? `${line.slice(0, 60)}…` : line;
  return block.type === 'raw'
    ? `El bloque de Markdown sin editar que empieza por "${start}" parece mal cerrado (por ejemplo, un comentario sin "-->"): la web no mostrará lo que viene detrás como lo muestra el editor.`
    : `El bloque que empieza por "${start}" no se leerá en la web como lo muestra el editor. Revísalo, junto con el anterior y el siguiente, en el panel Markdown.`;
}

/**
 * Everything the publish screen needs, before anything is sent: the checks
 * (validatePost, checkIdentity and a few about the repository) and, when
 * nothing blocks it, the plan (files, branch, commit, pull request).
 *
 * An edited post is found in the repository by its original file, which
 * also gives its path and language. Only new images the post still uses are
 * uploaded.
 * @param {{
 *   doc: Doc,
 *   lang: string,
 *   original: string | null,
 *   images: { name: string, bytes: Uint8Array }[],
 *   repo: { paths: string[], posts: (PostRef & { source: string })[] },
 * }} input
 *   lang: for a new post; original: the file an edited post was opened from
 *   (null for a new post); images: the images added in the editor;
 *   repo: what loadPosts read from main
 * @returns {Report & { lang: string, path: string | null, plan: ReturnType<typeof planPublish> | null, translationOf: PostRef | null }}
 */
export function preparePublish({ doc, lang, original, images, repo }) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  const fail = () => ({ errors, warnings, lang, path: null, plan: null, translationOf: null });

  /** @type {string | undefined} */
  let path;
  let postLang = lang;
  /** @type {string | undefined} */
  let publishedSlug;
  if (original !== null) {
    const match = repo.posts.find((p) => p.source === original);
    if (!match) {
      errors.push('Este post no está en main tal como lo abriste: actualiza tu copia del blog (git pull) y vuelve a abrirlo.');
      return fail();
    }
    path = match.path;
    postLang = match.lang;
    publishedSlug = match.slug;
    if (serializeMarkdown(doc) === original) errors.push('No hay cambios que publicar.');
  }

  const used = new Set(referencedImages(doc).map((i) => imageFile(i.src)));
  const upload = images.filter((i) => used.has(i.name));
  const unused = images.length - upload.length;
  if (unused) warnings.push(`${unused === 1 ? 'Una imagen añadida ya no se usa' : `${unused} imágenes añadidas ya no se usan`} y no se subirá${unused === 1 ? '' : 'n'}.`);

  const dir = path ? path.replace(/\/[^/]+$/, '') : null;
  const inRepo = dir ? repo.paths.filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)) : [];
  const checks = validatePost(doc, { images: [...inRepo, ...upload.map((i) => i.name)], publishedSlug, newPostLang: original === null ? postLang : undefined });
  errors.push(...checks.errors);
  warnings.push(...checks.warnings);

  const meta = metaOf(doc);
  const identity = checkIdentity(repo.posts, { path, lang: postLang, slug: String(meta.slug ?? ''), translationKey: String(meta.translationKey ?? '') });
  errors.push(...identity.errors);
  warnings.push(...identity.warnings);

  if (errors.length) return { ...fail(), lang: postLang, path: path ?? null, translationOf: identity.translationOf };
  try {
    const plan = planPublish({ doc, lang: postLang, existingPaths: repo.paths, path, images: upload });
    const changed = findUnreadable(plan.doc, plan.markdown);
    if (changed) warnings.push(unreadableWarning(changed));
    return { errors, warnings, lang: postLang, path: plan.path, plan, translationOf: identity.translationOf };
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { ...fail(), lang: postLang, path: path ?? null, translationOf: identity.translationOf };
  }
}
