// @ts-check
/**
 * Pasted HTML -> blocks.
 *
 * Works on a parsed tree through a small part of the DOM API (nodeType,
 * nodeName, childNodes, data, getAttribute), so it runs on what DOMParser
 * gives in the browser and on a fake tree in the Node tests. Nothing from the
 * paste reaches the page as HTML: it only becomes model runs and blocks.
 *
 * What it keeps: paragraphs, headings (h1 becomes h2: the post title is the
 * page's h1), quotes, lists (nested items are flattened), code blocks,
 * separators, bold, italic, inline code, links (only safe addresses, see
 * normalizeHref) and line breaks. It drops images (a pasted image must go
 * through the image flow and become a file of the post), embedded content,
 * forms, scripts, styles and the editor's own controls; tables and
 * strikethrough only keep their text. What the reader would miss is counted
 * in `skipped`, and `pasteNotice` puts it into words.
 *
 * Google Docs' quirks are handled: its whole-document
 * <b style="font-weight:normal"> wrapper is not bold, and its styled <span>s
 * are. Browsers write the computed style of what is copied, so a heading says
 * it is bold: only what stands out from the rest of the heading counts.
 */

import { blocks as make } from './document.js';
import { normalizeRuns, text as textRun } from './inline.js';
import { normalizeHref } from './formatting.js';

/**
 * @typedef {import('./document.js').Block} Block
 * @typedef {import('./inline.js').Run} Run
 * @typedef {import('./inline.js').Marks} Marks
 * @typedef {{
 *   nodeType: number,
 *   nodeName: string,
 *   childNodes: ArrayLike<HtmlNode>,
 *   data?: string,
 *   getAttribute?: (name: string) => string | null,
 * }} HtmlNode
 * @typedef {{ images: number, tables: number, strike: number, embeds: number, forms: number, links: number, raw: number }} Skipped
 *   what a paste could not keep. raw: unedited Markdown or HTML copied from
 *   an editor in another tab (see clipboard.js)
 * @typedef {{ blocks: Block[], skipped: Skipped }} HtmlResult
 */

const EMBEDS = new Set(['IFRAME', 'OBJECT', 'EMBED', 'VIDEO', 'AUDIO', 'CANVAS', 'SVG']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE', 'META', 'LINK', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'FORM', ...EMBEDS]);
const HEADING = /^H[1-6]$/;
const BLOCKS = new Set([
  'P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'FIGURE', 'FIGCAPTION', 'ADDRESS',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'PRE', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH',
  'DL', 'DT', 'DD', 'BODY', 'HTML',
]);

/** @param {HtmlNode} node @param {string} name */
const attr = (node, name) => node.getAttribute?.(name) ?? null;
/** SVG elements have lower case names. @param {HtmlNode} node */
const nameOf = (node) => node.nodeName.toUpperCase();

/** @returns {Skipped} */
export const noSkipped = () => ({ images: 0, tables: 0, strike: 0, embeds: 0, forms: 0, links: 0, raw: 0 });

/**
 * What the status line says about a paste, or null when nothing was lost.
 * @param {Skipped} skipped
 * @returns {string | null}
 */
export function pasteNotice(skipped) {
  /** @param {number} n @param {string} one @param {string} many @param {string} [then] */
  const count = (n, one, many, then) => (n ? [`${n} ${n === 1 ? one : many}${then ? ` (${then})` : ''}`] : []);
  const parts = [
    ...count(skipped.images, 'imagen', 'imágenes', 'añádelas como imágenes del post'),
    ...count(skipped.tables, 'tabla', 'tablas', 'queda su texto'),
    ...(skipped.strike ? ['el tachado (queda el texto sin tachar)'] : []),
    ...count(skipped.embeds, 'contenido incrustado', 'contenidos incrustados'),
    ...count(skipped.forms, 'formulario', 'formularios'),
    ...count(skipped.links, 'enlace no admitido', 'enlaces no admitidos', 'queda su texto'),
    ...count(skipped.raw, 'trozo de Markdown sin editar', 'trozos de Markdown sin editar', 'queda como código o texto'),
  ];
  return parts.length ? `Al pegar no se ha conservado: ${parts.join(', ')}.` : null;
}

/** @param {HtmlNode} node @returns {number} 0 when the node does not say */
function weightOf(node) {
  const value = /font-weight\s*:\s*([a-z0-9]+)/.exec((attr(node, 'style') ?? '').toLowerCase())?.[1];
  if (value === 'normal') return 400;
  if (value === 'bold' || value === 'bolder') return 700;
  return Number(value) || 0;
}

/**
 * Icons are everywhere in web pages and nobody misses them.
 * @param {HtmlNode} svg
 */
function isIcon(svg) {
  const width = Number.parseFloat(attr(svg, 'width') ?? attr(svg, 'viewBox')?.trim().split(/[\s,]+/)[2] ?? '');
  return attr(svg, 'aria-hidden') === 'true' || width <= 64;
}

/**
 * @param {HtmlNode} node
 * @param {Marks} marks the marks of the parent
 * @param {number} [base] the weight of the heading it is in: only a heavier style is bold
 * @returns {Marks}
 */
function marksOf(node, marks, base = 0) {
  const next = { ...marks };
  const name = node.nodeName;
  const style = (attr(node, 'style') ?? '').toLowerCase();
  const weight = weightOf(node);
  const notBold = weight > 0 && weight < 600;
  if ((name === 'B' || name === 'STRONG') && !notBold) next.strong = true;
  if (weight >= 600 && weight > base && !HEADING.test(name)) next.strong = true;
  if (notBold && name !== 'B' && name !== 'STRONG') delete next.strong;
  if (name === 'EM' || name === 'I' || /font-style\s*:\s*italic/.test(style)) next.em = true;
  if (/font-style\s*:\s*normal/.test(style)) delete next.em;
  if (name === 'CODE' || name === 'KBD' || name === 'SAMP' || name === 'TT') next.code = true;
  if (name === 'A') {
    const href = normalizeHref(attr(node, 'href') ?? '');
    if (href) next.link = { href };
  }
  return next;
}

/** @param {HtmlNode} node */
function textOf(node) {
  if (node.nodeType === 3) return node.data ?? '';
  let out = '';
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeName === 'BR') out += '\n';
    else out += textOf(child);
  }
  return out;
}

/**
 * Collapses whitespace like a browser would, and trims the ends of a field.
 * @param {Run[]} runs
 * @returns {Run[]}
 */
function tidyRuns(runs) {
  /** @type {Run[]} */
  const out = [];
  for (const run of runs) {
    if (run.type !== 'text') {
      out.push(run);
      continue;
    }
    let text = run.marks.code ? run.text.replace(/\s+/g, ' ') : run.text.replace(/[ \t\n\r\f]+/g, ' ');
    const prev = out[out.length - 1];
    if ((!prev || prev.type === 'break' || (prev.type === 'text' && prev.text.endsWith(' '))) && text.startsWith(' ')) text = text.slice(1);
    if (text) out.push({ ...run, text });
  }
  // Trailing spaces and breaks are invisible at the end of a block.
  while (out.length) {
    const last = out[out.length - 1];
    if (last.type === 'break') out.pop();
    else if (last.type === 'text' && last.text.endsWith(' ')) {
      const trimmed = last.text.replace(/ +$/, '');
      if (trimmed) {
        out[out.length - 1] = { ...last, text: trimmed };
        break;
      }
      out.pop();
    } else break;
  }
  // Spaces right before a break are not shown either.
  return normalizeRuns(out.map((r, i) => (r.type === 'text' && out[i + 1]?.type === 'break' ? { ...r, text: r.text.replace(/ +$/, '') } : r)));
}

/**
 * @param {HtmlNode} root a parsed document or fragment (its body, ideally)
 * @returns {HtmlResult}
 */
export function htmlToBlocks(root) {
  /** @type {Block[]} */
  const out = [];
  const skipped = noSkipped();
  /** @type {Run[]} */
  let inline = [];

  function flush() {
    const runs = tidyRuns(inline);
    inline = [];
    if (runs.length) out.push(make.paragraph(runs));
  }

  /**
   * Counts what will not be kept of an element. Called once per element.
   * @param {HtmlNode} node
   */
  function note(node) {
    const name = nameOf(node);
    const hasText = () => textOf(node).trim() !== '';
    if (name === 'IMG') skipped.images++;
    else if (name === 'TABLE') skipped.tables++;
    else if (name === 'FORM') skipped.forms++;
    else if (EMBEDS.has(name)) {
      if (name !== 'SVG' || !isIcon(node)) skipped.embeds++;
    } else if (name === 'A') {
      const href = attr(node, 'href');
      if (href && !normalizeHref(href) && hasText()) skipped.links++;
    }
    const struck = name === 'S' || name === 'STRIKE' || name === 'DEL' || /text-decoration(-line)?\s*:[^;]*line-through/i.test(attr(node, 'style') ?? '');
    if (struck && hasText()) skipped.strike++;
  }

  /**
   * Inline content of a node, as runs.
   * @param {HtmlNode} node
   * @param {Marks} marks
   * @param {Run[]} into
   * @param {number} [base] see marksOf
   */
  function collect(node, marks, into, base) {
    if (node.nodeType === 3) {
      if (node.data) into.push(textRun(node.data, marks));
      return;
    }
    if (node.nodeType !== 1 || attr(node, 'data-atom') !== null || attr(node, 'data-control') !== null) return;
    note(node);
    if (SKIP.has(nameOf(node)) || node.nodeName === 'IMG') return;
    if (node.nodeName === 'BR') {
      into.push({ type: 'break', marks: {} });
      return;
    }
    const next = marksOf(node, marks, base);
    for (const child of Array.from(node.childNodes)) {
      // A block inside inline content (a <p> inside an <a>...) still ends the line.
      if (child.nodeType === 1 && BLOCKS.has(child.nodeName) && child.nodeName !== 'BODY') {
        if (into.length) into.push({ type: 'break', marks: {} });
        collect(child, next, into, base);
      } else collect(child, next, into, base);
    }
  }

  /** @param {HtmlNode} list @param {Run[][]} items @param {Marks} marks */
  function listItems(list, items, marks) {
    for (const li of Array.from(list.childNodes)) {
      if (li.nodeType !== 1) continue;
      if (li.nodeName === 'UL' || li.nodeName === 'OL') {
        listItems(li, items, marks);
        continue;
      }
      note(li);
      /** @type {Run[]} */
      const runs = [];
      /** @type {HtmlNode[]} */
      const nested = [];
      for (const child of Array.from(li.childNodes)) {
        if (child.nodeName === 'UL' || child.nodeName === 'OL') nested.push(child);
        else collect(child, marks, runs);
      }
      const tidy = tidyRuns(runs);
      if (tidy.length) items.push(tidy);
      for (const n of nested) listItems(n, items, marks);
    }
  }

  /**
   * @param {HtmlNode} node
   * @param {Marks} marks only a link around whole blocks (a card) gets here
   */
  function walk(node, marks) {
    if (node.nodeType === 3) {
      collect(node, marks, inline);
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    const name = node.nodeName;
    if (attr(node, 'data-control') !== null) return;
    if (SKIP.has(nameOf(node))) {
      note(node);
      return;
    }
    if (!BLOCKS.has(name) && node.nodeType === 1) {
      // Inline element: Google Docs wraps the whole document in a <b>, so an
      // inline element that contains blocks is walked as a container.
      if (Array.from(node.childNodes).some((c) => c.nodeType === 1 && BLOCKS.has(c.nodeName))) {
        note(node);
        const { link } = marksOf(node, marks);
        for (const child of Array.from(node.childNodes)) walk(child, link ? { link } : {});
      } else collect(node, marks, inline);
      return;
    }
    if (HEADING.test(name)) {
      flush();
      /** @type {Run[]} */
      const runs = [];
      collect(node, marks, runs, weightOf(node));
      let tidy = tidyRuns(runs).map((r) => (r.type === 'break' ? textRun(' ') : r));
      // All of it in bold says nothing: headings already are.
      if (tidy.every((r) => r.marks.strong || (r.type === 'text' && !r.text.trim()))) tidy = tidy.map((r) => ({ ...r, marks: { ...r.marks, strong: false } }));
      if (tidy.length) out.push(make.heading(Math.min(Math.max(Number(name[1]), 2), 4), normalizeRuns(tidy)));
      return;
    }
    if (name === 'BLOCKQUOTE') {
      flush();
      /** @type {Run[]} */
      const runs = [];
      collect(node, marks, runs);
      const tidy = tidyRuns(runs);
      if (tidy.length) out.push(make.quote(tidy));
      return;
    }
    if (name === 'UL' || name === 'OL') {
      flush();
      note(node);
      /** @type {Run[][]} */
      const items = [];
      listItems(node, items, marks);
      const start = Number(attr(node, 'start') ?? '1');
      if (items.length) out.push(make.list({ ordered: name === 'OL', start: Number.isInteger(start) && start >= 0 ? start : 1, items }));
      return;
    }
    if (name === 'PRE') {
      flush();
      const code = Array.from(node.childNodes).find((c) => c.nodeName === 'CODE');
      const lang = /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(attr(code ?? node, 'class') ?? '')?.[1] ?? '';
      const text = textOf(node).replace(/\n$/, '');
      if (text.trim()) out.push(make.code(lang, text));
      return;
    }
    if (name === 'HR') {
      flush();
      out.push(make.hr());
      return;
    }
    // Any other block container: its own paragraphs, one per inline run.
    flush();
    if (node.nodeType === 1) note(node);
    for (const child of Array.from(node.childNodes)) walk(child, marks);
    flush();
  }

  walk(root, {});
  flush();
  return { blocks: out, skipped };
}
