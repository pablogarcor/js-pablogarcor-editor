// @ts-check
/**
 * What copying or cutting inside the editor puts in the clipboard, and how
 * it comes back.
 *
 * Three formats: the blocks as JSON under a type of our own (nothing is
 * lost), and HTML and plain text for other programs.
 *
 * Any web page can write our type to the clipboard, so what is read is not
 * trusted: every block is checked and built again, and links go through the
 * same filter as any other pasted link. Two random keys say where a copy was
 * made: `page` changes on every load of the editor and `post` every time a
 * post is opened.
 *  - Unedited Markdown and inline HTML are published as they are, so they
 *    are only accepted from this same page; otherwise they become a code
 *    block and plain text.
 *  - Images are files of a post, so they are only accepted in the post they
 *    were copied from; otherwise they are dropped and reported.
 */

import { blocks as make } from './document.js';
import { noSkipped } from './from-html.js';
import { normalizeHref } from './formatting.js';

/**
 * @typedef {import('./document.js').Block} Block
 * @typedef {import('./inline.js').Run} Run
 * @typedef {import('./inline.js').Marks} Marks
 * @typedef {import('./from-html.js').HtmlResult} PasteResult
 * @typedef {{ page: string, post: string }} Origin
 */

export const CLIPBOARD_TYPE = 'application/x-pablogarcor-blocks+json';

/**
 * A link target that is safe to keep as it is. Unlike normalizeHref, it does
 * not touch relative links ("other-post/"): in a copy they come from a post.
 * @param {string} href
 */
function safeHref(href) {
  if (!href || /[\x00-\x20]/.test(href) || /^[a-z][a-z0-9+.-]*:/i.test(href)) return normalizeHref(href);
  return href;
}

// Writing

/**
 * @param {Block[]} blocks
 * @param {Origin} origin
 * @returns {{ json: string, html: string, text: string }}
 */
export function toClipboard(blocks, origin) {
  const data = blocks.map(({ id, raw, sep, ...rest }) => rest);
  const [only] = blocks;
  return {
    json: JSON.stringify({ ...origin, blocks: data }),
    // A few words of a line must not bring their own paragraph with them.
    html: blocks.length === 1 && only.type === 'paragraph' ? runsHtml(only.runs) : blocks.map(blockHtml).join('\n'),
    text: blocks.map(blockText).filter((t) => t !== '').join('\n\n'),
  };
}

/** @param {string} s */
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** @param {string} alt @param {string} src */
const imageText = (alt, src) => `[Imagen: ${alt || src}]`;

/** @param {Run[]} runs */
function runsHtml(runs) {
  return runs
    .map((run) => {
      if (run.type === 'break') return '<br>';
      let out = escape(run.type === 'text' ? run.text : run.type === 'html' ? run.html : imageText(run.alt, run.src));
      const m = run.marks;
      if (m.code) out = `<code>${out}</code>`;
      if (m.em) out = `<em>${out}</em>`;
      if (m.strong) out = `<strong>${out}</strong>`;
      const href = m.link && safeHref(m.link.href);
      if (href) out = `<a href="${escape(href)}">${out}</a>`;
      return out;
    })
    .join('');
}

/** @param {Block} block @returns {string} */
function blockHtml(block) {
  switch (block.type) {
    case 'paragraph':
      return `<p>${runsHtml(block.runs)}</p>`;
    case 'heading':
      return `<h${block.level}>${runsHtml(block.runs)}</h${block.level}>`;
    case 'quote':
      return `<blockquote><p>${runsHtml(block.runs)}</p></blockquote>`;
    case 'list': {
      const items = block.items.map((it) => `<li>${runsHtml(it.runs)}</li>`).join('');
      return block.ordered ? `<ol start="${block.start}">${items}</ol>` : `<ul>${items}</ul>`;
    }
    case 'code': {
      const lang = block.info.split(/\s/)[0];
      return `<pre><code${lang ? ` class="language-${escape(lang)}"` : ''}>${escape(block.text)}</code></pre>`;
    }
    case 'image':
      return `<p>${escape(imageText(block.alt, block.src))}</p>`;
    case 'hr':
      return '<hr>';
    case 'raw':
      return `<pre>${escape(block.source)}</pre>`;
  }
}

/** @param {Run[]} runs */
function runsText(runs) {
  return runs
    .map((r) => (r.type === 'text' ? r.text.replace(/\n/g, ' ') : r.type === 'break' ? '\n' : r.type === 'html' ? r.html : imageText(r.alt, r.src)))
    .join('');
}

/** @param {Block} block @returns {string} */
function blockText(block) {
  switch (block.type) {
    case 'list':
      return block.items.map((it, i) => `${block.ordered ? `${block.start + i}.` : '*'} ${runsText(it.runs)}`).join('\n');
    case 'code':
      return block.text;
    case 'image':
      return imageText(block.alt, block.src);
    case 'hr':
      return '---';
    case 'raw':
      return block.source;
    default:
      return runsText(block.runs);
  }
}

// Reading

/** @param {unknown} v @returns {Record<string, unknown>} */
const record = (v) => (v && typeof v === 'object' ? /** @type {Record<string, unknown>} */ (v) : {});
/** @param {unknown} v @returns {unknown[]} */
const array = (v) => (Array.isArray(v) ? v : []);
/** @param {unknown} v */
const string = (v) => (typeof v === 'string' ? v : '');
/** @param {unknown} v @param {number} min @param {number} max @param {number} def */
const integer = (v, min, max, def) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def);

/**
 * @param {string} json what the clipboard has under CLIPBOARD_TYPE
 * @param {Origin} here where it is being pasted
 * @returns {PasteResult | null} null when it is not something the editor wrote
 */
export function fromClipboard(json, here) {
  /** @type {Record<string, unknown>} */
  let data;
  try {
    data = record(JSON.parse(json));
  } catch {
    return null;
  }
  if (!Array.isArray(data.blocks)) return null;
  const samePage = data.page === here.page;
  const samePost = samePage && data.post === here.post;
  const skipped = noSkipped();

  /** @param {unknown} value @returns {Marks} */
  function readMarks(value) {
    const m = record(value);
    /** @type {Marks} */
    const marks = { strong: m.strong === true, em: m.em === true, code: m.code === true };
    if (m.link) {
      const link = record(m.link);
      const href = safeHref(string(link.href));
      if (href) marks.link = { href, title: string(link.title) || undefined };
      else skipped.links++;
    }
    return marks;
  }

  /** @param {unknown} value @returns {Run[]} */
  function readRuns(value) {
    return array(value).flatMap((v) => {
      const r = record(v);
      const marks = readMarks(r.marks);
      /** @type {Run[]} */
      const none = [];
      switch (r.type) {
        case 'text':
          return [{ type: 'text', text: string(r.text), marks }];
        case 'break':
          return [{ type: 'break', marks: {} }];
        case 'html':
          if (samePage) return [{ type: 'html', html: string(r.html), marks }];
          skipped.raw++;
          return [{ type: 'text', text: string(r.html), marks }];
        case 'image':
          if (samePost) return [{ type: 'image', src: string(r.src), alt: string(r.alt), ...(r.title ? { title: string(r.title) } : {}), marks }];
          skipped.images++;
          return none;
        default:
          return none;
      }
    });
  }

  /** @param {unknown} value @returns {Block[]} */
  function readBlock(value) {
    const b = record(value);
    switch (b.type) {
      case 'paragraph':
        return [make.paragraph(readRuns(b.runs))];
      case 'heading':
        return [make.heading(integer(b.level, 1, 6, 2), readRuns(b.runs))];
      case 'quote':
        return [make.quote(readRuns(b.runs))];
      case 'list': {
        const items = array(b.items).map((it) => readRuns(record(it).runs));
        if (!items.length) return [];
        const ordered = b.ordered === true;
        const marker = string(b.marker);
        return [
          make.list({
            ordered,
            start: integer(b.start, 0, 999999999, 1),
            marker: (ordered ? ['.', ')'] : ['*', '-', '+']).includes(marker) ? marker : undefined,
            loose: b.loose === true,
            items,
          }),
        ];
      }
      case 'code':
        return [make.code(string(b.info).replace(/[\r\n]/g, ' '), string(b.text))];
      case 'hr':
        return [make.hr()];
      case 'image':
        if (samePost) return [make.image({ src: string(b.src), alt: string(b.alt), title: string(b.title) || undefined })];
        skipped.images++;
        return [];
      case 'raw':
        if (samePage) return [make.raw(string(b.source))];
        skipped.raw++;
        return [make.code('', string(b.source))];
      default:
        return [];
    }
  }

  return { blocks: data.blocks.flatMap(readBlock), skipped };
}
