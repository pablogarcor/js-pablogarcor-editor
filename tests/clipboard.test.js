import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../src/markdown/parse.js';
import { serializeMarkdown } from '../src/markdown/serialize.js';
import { caret, deleteSelection, ensureEditable, insertFragment, insertLineBreak, insertText, isCollapsed, selectAll, sliceSelection } from '../src/model/editing.js';
import { fromClipboard, toClipboard } from '../src/model/clipboard.js';
import { noSkipped } from '../src/model/from-html.js';
import { setBlockType, toggleMark } from '../src/model/formatting.js';
import { createDocument } from '../src/model/document.js';

const HERE = { page: 'page', post: 'post' };
const at = (doc, b, offset, item = 0) => ({ block: doc.blocks[b].id, item, offset });
const select = (doc, from, to) => ({ anchor: at(doc, ...from), focus: at(doc, ...to) });
const md = (doc) => serializeMarkdown(doc);

/** Through the clipboard, as the editor does it. */
const copy = (doc, selection, from = HERE, to = HERE) => fromClipboard(toClipboard(sliceSelection(doc, selection), from).json, to);

/** Cuts [block, offset, item] .. [block, offset, item] and pastes it at `where` of what is left. */
function move(source, from, to, where) {
  const doc = parseMarkdown(source);
  const selection = select(doc, from, to);
  const { blocks, skipped } = copy(doc, selection);
  assert.deepEqual(skipped, noSkipped());
  const cut = deleteSelection(doc, selection);
  const pos = where ? caret(at(cut.doc, ...where)) : cut.selection;
  const r = insertFragment(cut.doc, pos, blocks);
  return { cut: md(cut.doc), out: md(r.doc), r };
}

const RICH = 'A [link](/x "t"), **bold**, *it*, `code` and [**both**](https://x.y).';

test('a paragraph moves with its links and marks', () => {
  const { cut, out } = move(`${RICH}\n\nEnd\n`, [0, 0], [1, 0], [0, 3]);
  assert.equal(cut, 'End\n');
  assert.equal(out, `End${RICH}\n`);
});

test('whole lines leave the next block as it is, and go before the one they are pasted on', () => {
  const { cut, out } = move('one\n\ntwo\n\n## Title\n', [1, 0], [2, 0]);
  assert.equal(cut, 'one\n\n## Title\n');
  assert.equal(out, 'one\n\ntwo\n\n## Title\n');
  assert.equal(move('* a\n* b\n\n## Title\n', [0, 0, 1], [1, 0]).cut, '* a\n\n## Title\n');
});

test('part of a line goes back into the line, spaces included', () => {
  const { cut, out } = move('one **two** three\n', [0, 4], [0, 8]);
  assert.equal(cut, 'one three\n');
  assert.equal(out, 'one **two** three\n');
});

test('images, code, separators and raw blocks in the middle are kept, in place', () => {
  const source = `Start here\n\n![Alt](a.webp "T")\n\n\`\`\`js\nlet a = '<b>';\n\n  x\n\`\`\`\n\n---\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n## Title\n\n${RICH}\n`;
  const { cut, out } = move(source, [0, 5], [6, 6]);
  assert.ok(!cut.includes('a.webp'));
  assert.equal(out, source);
});

test('a heading selected from the middle joins back', () => {
  assert.equal(move('## A title\n\ntext more\n', [0, 3], [1, 4]).out, '## A title\n\ntext more\n');
});

test('a whole heading keeps its type in an empty line and goes into the text elsewhere', () => {
  assert.equal(move('## Title\n\ntext\n', [0, 0], [0, 5]).out, '## Title\n\ntext\n');
  const doc = parseMarkdown('## Title\n\ntext\n');
  const { blocks } = copy(doc, select(doc, [0, 0], [0, 5]));
  assert.equal(md(insertFragment(doc, caret(at(doc, 1, 4)), blocks).doc), '## Title\n\ntextTitle\n');
});

test('list items move inside a list and keep the list elsewhere', () => {
  const { out, r } = move('* a\n* **b**\n* c\n* d\n', [0, 0, 1], [0, 0, 3], [0, 0, 0]);
  assert.equal(out, '* **b**\n* c\n* a\n* d\n');
  assert.deepEqual([r.selection.focus.item, r.selection.focus.offset], [2, 0]);
  assert.equal(move('1. a\n2. b\n3. c\n\nend\n', [0, 0, 1], [1, 0], [0, 0, 0]).out, '1. b\n2. c\n3. a\n\nend\n');
  assert.equal(move('* a\n* b\n* c\n\nend\n', [0, 0, 0], [0, 0, 2], [1, 3]).out, '* c\n\nend\n\n* a\n* b\n');
});

test('pasted blocks do not share ids, and nothing selected copies nothing', () => {
  const doc = parseMarkdown('a\n\n---\n\nb\n');
  const { blocks } = copy(doc, select(doc, [0, 0], [2, 1]));
  const r = insertFragment(doc, caret(at(doc, 2, 1)), blocks);
  assert.equal(new Set(r.doc.blocks.map((b) => b.id)).size, r.doc.blocks.length);
  assert.deepEqual(sliceSelection(doc, caret(at(doc, 0, 1))), []);
});

const FIXED = { image: '![Alt](a.webp "T")', code: '```js\nlet a;\n```', separator: '---', raw: '| a | b |\n| - | - |\n| 1 | 2 |' };

for (const [name, first] of Object.entries(FIXED)) {
  test(`select all in a post that starts with a block that is not text (${name})`, () => {
    for (const rest of [`\n\n## Title\n\n${RICH}\n\n* a\n* b\n`, `\n\ntext\n\n${first}\n`, '\n']) {
      const source = `---\ntitle: T\n---\n\n${first}${rest}`;
      const doc = ensureEditable(parseMarkdown(source));
      const all = selectAll(doc);
      assert.equal(isCollapsed(all), false);
      const { blocks, skipped } = copy(doc, all);
      assert.deepEqual(skipped, noSkipped());
      const cut = deleteSelection(doc, all);
      assert.deepEqual(cut.doc.blocks.map((b) => [b.type, b.runs]), [['paragraph', []]]);
      assert.equal(md(insertFragment(cut.doc, cut.selection, blocks).doc), source);
      // Pasting over the selection, without cutting first.
      assert.equal(md(insertFragment(doc, all, blocks).doc), source);
    }
  });
}

test('select all: typing replaces everything, formatting keeps it selected', () => {
  const doc = parseMarkdown(`${FIXED.image}\n\n## Title\n\ntext\n`);
  const all = selectAll(doc);
  assert.equal(md(insertText(doc, all, 'new').doc), 'new\n');
  assert.equal(insertLineBreak(doc, all).doc.blocks.length, 1);
  const list = setBlockType(doc, all, { type: 'list', ordered: false });
  assert.equal(md(list.doc), `${FIXED.image}\n\n* Title\n* text\n`);
  assert.deepEqual(list.selection, selectAll(list.doc));
  assert.equal(toggleMark(doc, all, 'strong').selection.all, true);
});

test('select all is left to the browser when the post starts with text', () => {
  assert.equal(selectAll(parseMarkdown(`text\n\n${FIXED.image}\n`)), null);
  assert.equal(selectAll(createDocument()), null);
});

test('other programs get readable text and plain HTML', () => {
  const doc = parseMarkdown('Hi [link](https://x.y/?a=1&b=2) **bold**\n\n## T <i>\n\n* one\n* two\n\n![Alt](a.webp)\n\n```js\na < b\n```\n\n---\n\nend\n');
  const { text, html } = toClipboard(sliceSelection(doc, select(doc, [0, 0], [6, 3])), HERE);
  assert.equal(text, 'Hi link bold\n\nT <i>\n\n* one\n* two\n\n[Imagen: Alt]\n\na < b\n\n---\n\nend');
  assert.ok(html.startsWith('<p>Hi <a href="https://x.y/?a=1&amp;b=2">link</a> <strong>bold</strong></p>\n<h2>T &lt;i&gt;</h2>'));
  assert.ok(html.includes('<pre><code class="language-js">a &lt; b</code></pre>'));
  assert.equal(toClipboard(sliceSelection(doc, select(doc, [0, 0], [0, 2])), HERE).html, 'Hi', 'no paragraph of its own');
});

test('unsafe links are dropped and reported, relative ones are kept', () => {
  const clip = (href) =>
    fromClipboard(JSON.stringify({ ...HERE, blocks: [{ type: 'paragraph', runs: [{ type: 'text', text: 'x', marks: { link: { href } } }] }] }), HERE);
  for (const href of ['javascript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,x', '']) {
    const { blocks, skipped } = clip(href);
    assert.equal(blocks[0].runs[0].marks.link, undefined, JSON.stringify(href));
    assert.equal(skipped.links, 1);
  }
  for (const href of ['https://x.y', '/a/', '#b', 'other-post/', 'page.html']) assert.equal(clip(href).blocks[0].runs[0].marks.link.href, href);
});

test('raw Markdown is only accepted from this page, and images from this post', () => {
  const doc = parseMarkdown('a <kbd>K</kbd>\n\n<div>x</div>\n\n![Alt](a.webp)\n\nb\n');
  const all = select(doc, [0, 0], [3, 1]);
  const otherPost = copy(doc, all, { page: 'page', post: 'other' });
  assert.deepEqual(otherPost.blocks.map((b) => b.type), ['paragraph', 'raw', 'paragraph']);
  assert.deepEqual(otherPost.skipped, { ...noSkipped(), images: 1 });
  const otherPage = copy(doc, all, { page: 'other', post: 'post' });
  assert.deepEqual(otherPage.blocks.map((b) => b.type), ['paragraph', 'code', 'paragraph']);
  assert.ok(otherPage.blocks[0].runs.every((r) => r.type === 'text'));
  assert.deepEqual(otherPage.skipped, { ...noSkipped(), images: 1, raw: 3 });
});

test('anything else under our type does not break the editor', () => {
  for (const json of ['', 'x', 'null', '[]', '{}', '{"blocks":1}']) assert.equal(fromClipboard(json, HERE), null);
  const odd = [null, 1, {}, { type: 'list' }, { type: 'x' }, { type: 'paragraph', runs: [null, { type: 'text' }, { type: 'text', text: 5 }] }, { type: 'heading', level: 99 }, { type: 'list', marker: '<', items: [null] }];
  const { blocks } = fromClipboard(JSON.stringify({ blocks: odd }), HERE);
  assert.deepEqual(blocks.map((b) => b.type), ['paragraph', 'heading', 'list']);
  assert.equal(blocks[1].level, 2);
  assert.equal(blocks[2].marker, '*');
  serializeMarkdown(createDocument({ blocks }));
});
