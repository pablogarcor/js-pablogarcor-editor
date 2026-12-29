import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageFile, isNarrow, postRef, preparePublish, setNarrow, takenImageNames } from '../src/hugo/post.js';
import { parseMarkdown } from '../src/markdown/parse.js';
import { caret, insertText } from '../src/model/editing.js';
import { blocks, insertBlock, updateBlock } from '../src/model/document.js';
import { text } from '../src/model/inline.js';
import { serializeMarkdown } from '../src/markdown/serialize.js';
import { imageName } from '../src/media/webp.js';

const fm = (fields) => `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${Array.isArray(v) ? JSON.stringify(v) : `"${v}"`}`).join('\n')}\n---\n`;
const published = fm({ title: 'Hazme CASIO', slug: 'hazme-casio', translationKey: 'hazme-casio', tags: ['a'], description: 'd' }).replace('---\n', '---\ndate: 2026-06-18\n') + '\nTexto.\n\n![Reloj](hazme-casio.webp)\n';
const files = {
  'content/es/blog/2026/06/18/index.md': published,
  'content/es/blog/2026/06/18/hazme-casio.webp': '',
  'content/en/blog/2026/06/18/index.md': fm({ title: 'Make me CASIO', slug: 'make-me-casio', translationKey: 'hazme-casio' }),
};
const repo = {
  paths: Object.keys(files),
  posts: Object.entries(files)
    .filter(([p]) => p.endsWith('.md'))
    .map(([p, source]) => ({ ...postRef(p, source), source })),
};
const image = (name) => ({ name, bytes: new Uint8Array([1, 2, 3]) });

const newDoc = (fields, body = 'Hola.') => {
  const doc = parseMarkdown(`${fm(fields).replace('---\n', '---\ndate: 2026-11-05\n')}\n${body}\n`);
  return doc;
};

test('a new post: checks pass and the plan puts it on its own branch', () => {
  const doc = newDoc({ title: 'Nuevo', slug: 'nuevo', translationKey: 'nuevo', tags: ['x'], description: 'd' }, 'Hola.\n\n![Foto](nuevo.webp)');
  const r = preparePublish({ doc, lang: 'es', original: null, images: [image('nuevo.webp'), image('sobra.webp')], repo });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, ['Una imagen añadida ya no se usa y no se subirá.']);
  assert.equal(r.plan.branch, 'post/es/nuevo');
  assert.deepEqual(r.plan.files.map((f) => f.path), ['content/es/blog/2026/11/05/nuevo/index.md', 'content/es/blog/2026/11/05/nuevo/nuevo.webp']);
});

test('a new post with a slug that already exists is blocked', () => {
  const doc = newDoc({ title: 'Otro', slug: 'hazme-casio', translationKey: 'otro', tags: ['x'], description: 'd' });
  const r = preparePublish({ doc, lang: 'es', original: null, images: [], repo });
  assert.equal(r.plan, null);
  assert.match(r.errors.join(' '), /El slug "hazme-casio" ya lo usa/);
});

test('a translation is recognised', () => {
  const doc = newDoc({ title: 'Make me CASIO again', slug: 'make-me-casio-2', translationKey: 'hazme-casio', tags: ['x'], description: 'd' });
  assert.match(preparePublish({ doc, lang: 'es', original: null, images: [], repo }).errors.join(' '), /translationKey "hazme-casio" ya lo usa/);
  const r = preparePublish({ doc, lang: 'en', original: null, images: [], repo: { ...repo, posts: repo.posts.filter((p) => p.lang === 'es') } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.translationOf.slug, 'hazme-casio');
});

test('an edited post is found by its original file, and gets no lastmod', () => {
  const doc = parseMarkdown(published);
  const edited = insertText(doc, caret({ block: doc.blocks[0].id, item: 0, offset: 6 }), ' Más.').doc;
  const r = preparePublish({ doc: edited, lang: 'en', original: published, images: [], repo });
  assert.deepEqual(r.errors, []);
  assert.equal(r.lang, 'es', 'the language comes from the path, not the form');
  assert.equal(r.path, 'content/es/blog/2026/06/18/index.md');
  assert.equal(r.plan.branch, 'post/es/hazme-casio');
  assert.equal(r.plan.files[0].content, published.replace('Texto.', 'Texto. Más.'), 'only the edited line changes');
  assert.equal(r.plan.files.length, 1, 'the existing image is not uploaded again');
});

test('publishing an edit keeps the lastmod and the author the post already has', () => {
  const source = published.replace('date: 2026-06-18\n', 'date: 2026-06-18\nlastmod: 2026-06-19\n').replace('tags:', 'author: "Pablo Garcia Ortega"\ntags:');
  const doc = parseMarkdown(source);
  const edited = insertText(doc, caret({ block: doc.blocks[0].id, item: 0, offset: 6 }), ' Más.').doc;
  const posts = repo.posts.map((p) => (p.source === published ? { ...p, source } : p));
  const r = preparePublish({ doc: edited, lang: 'es', original: source, images: [], repo: { ...repo, posts } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.plan.files[0].content, source.replace('Texto.', 'Texto. Más.'));
});

test('an edited post that is not in main as opened, or has no changes, is blocked', () => {
  const doc = parseMarkdown(published);
  assert.match(preparePublish({ doc, lang: 'es', original: published, images: [], repo }).errors.join(' '), /No hay cambios/);
  const stale = published.replace('Texto.', 'Texto viejo.');
  assert.match(preparePublish({ doc: parseMarkdown(stale), lang: 'es', original: stale, images: [], repo }).errors.join(' '), /git pull/);
});

test('a long English title warns without blocking the plan', () => {
  const doc = newDoc({ title: 'a'.repeat(49), slug: 'largo', translationKey: 'largo', tags: ['x'], description: 'd' });
  const en = preparePublish({ doc, lang: 'en', original: null, images: [], repo });
  assert.deepEqual(en.errors, []);
  assert.match(en.warnings.join(' '), /El título tiene 49 caracteres/);
  assert.ok(en.plan);
  assert.deepEqual(preparePublish({ doc, lang: 'es', original: null, images: [], repo }).warnings, []);
});

test('a long title in a published English post does not warn', () => {
  const source = fm({ title: 'a'.repeat(60), slug: 'long', translationKey: 'long', tags: ['x'], description: 'd' }).replace('---\n', '---\ndate: 2026-06-19\n') + '\nText.\n';
  const path = 'content/en/blog/2026/06/19/index.md';
  const doc = parseMarkdown(source);
  const edited = insertText(doc, caret({ block: doc.blocks[0].id, item: 0, offset: 5 }), ' More.').doc;
  const r = preparePublish({ doc: edited, lang: 'en', original: source, images: [], repo: { paths: [path], posts: [{ ...postRef(path, source), source }] } });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.ok(r.plan);
});

test('validatePost errors block the plan', () => {
  const doc = insertBlock(newDoc({ title: '', slug: 'x', translationKey: 'x' }, ''), 0, blocks.paragraph());
  const r = preparePublish({ doc, lang: 'es', original: null, images: [], repo });
  assert.equal(r.plan, null);
  assert.ok(r.errors.includes('Falta el título.'));
  assert.ok(r.errors.includes('El post está vacío.'));
});

test('#narrow is not part of the file name', () => {
  assert.equal(imageFile('./foto.webp#narrow'), 'foto.webp');
  assert.equal(imageFile('foto.webp'), 'foto.webp');
  assert.equal(setNarrow('foto.webp', true), 'foto.webp#narrow');
  assert.equal(setNarrow('foto.webp#narrow', true), 'foto.webp#narrow');
  assert.equal(setNarrow('./foto.webp#narrow', false), './foto.webp');
  assert.equal(isNarrow('foto.webp#narrow'), true);
  assert.equal(isNarrow('narrow.webp'), false);
});

test('a new image cited with #narrow is uploaded under its file name', () => {
  const doc = newDoc({ title: 'Nuevo', slug: 'nuevo', translationKey: 'nuevo', tags: ['x'], description: 'd' }, '![Foto](nuevo.webp#narrow)');
  const r = preparePublish({ doc, lang: 'es', original: null, images: [image('nuevo.webp')], repo });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.plan.files.map((f) => f.path), ['content/es/blog/2026/11/05/nuevo/index.md', 'content/es/blog/2026/11/05/nuevo/nuevo.webp']);
  assert.match(r.plan.files[0].content, /!\[Foto\]\(nuevo\.webp#narrow\)/);
});

test('marking an image as narrow and back only changes its path', () => {
  const doc = parseMarkdown(published);
  const img = doc.blocks.find((b) => b.type === 'image');
  const narrow = updateBlock(doc, img.id, { src: setNarrow(img.src, true) });
  assert.equal(serializeMarkdown(narrow), published.replace('hazme-casio.webp', 'hazme-casio.webp#narrow'));
  assert.equal(serializeMarkdown(updateBlock(narrow, img.id, { src: setNarrow('hazme-casio.webp#narrow', false) })), published);
});

test('a new image never gets a name the post already mentions', () => {
  const named = (body, opts) => imageName('n', takenImageNames(parseMarkdown(body), opts));
  assert.equal(named('Hola.\n'), 'n.webp');
  assert.equal(named('![a](n.webp)\n'), 'n-2.webp');
  assert.equal(named('![a](./n.webp#narrow)\n'), 'n-2.webp');
  assert.equal(named('Texto ![a](n.webp#narrow) y ![b](n-2.webp).\n'), 'n-3.webp');
  assert.equal(named('<img src="n.webp">\n'), 'n-2.webp', 'HTML block');
  assert.equal(named('Texto <img src="n.webp"> seguido.\n'), 'n-2.webp', 'inline HTML');
  assert.equal(named('Hola.\n', { loaded: ['n.webp'] }), 'n-2.webp');
  assert.equal(named('Hola.\n', { original: '![a](n.webp#narrow)\n' }), 'n-2.webp', 'cited when it was opened, removed since');
});

test('a new image that would overwrite a file in main is blocked', () => {
  const doc = parseMarkdown(published);
  const edited = insertText(doc, caret({ block: doc.blocks[0].id, item: 0, offset: 6 }), ' Más.').doc;
  const r = preparePublish({ doc: edited, lang: 'es', original: published, images: [image('hazme-casio.webp')], repo });
  assert.equal(r.plan, null);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /"hazme-casio\.webp" se llama igual que un fichero que ya está en main/);

  // Also in a new post, when its folder already exists.
  const fresh = newDoc({ title: 'Nuevo', slug: 'nuevo', translationKey: 'nuevo', tags: ['x'], description: 'd' }, '![Foto](nuevo.webp#narrow)');
  const paths = [...repo.paths, 'content/es/blog/2026/11/05/nuevo/nuevo.webp'];
  const n = preparePublish({ doc: fresh, lang: 'es', original: null, images: [image('nuevo.webp')], repo: { ...repo, paths } });
  assert.equal(n.plan, null);
  assert.match(n.errors.join(' '), /Ya existe content\/es\/blog\/2026\/11\/05\/nuevo\//);
});

test('the check says when the Markdown is not read back as the editor shows it', () => {
  const meta = { title: 'Nuevo', slug: 'nuevo', translationKey: 'nuevo', tags: ['x'], description: 'd' };
  const warnings = (...list) => {
    const doc = { ...newDoc(meta), blocks: list };
    const r = preparePublish({ doc, lang: 'es', original: null, images: [], repo });
    assert.deepEqual(r.errors, []);
    return r.warnings;
  };
  const p = (t) => blocks.paragraph([text(t)]);
  const unclosed = /sin editar que empieza por "<!-- nota" parece mal cerrado/;
  assert.match(warnings(p('Uno.'), blocks.raw('<!-- nota'), p('Dos.'), p('Tres.')).join(), unclosed);
  assert.match(warnings(p('Uno.'), blocks.raw('<!-- nota')).join(), unclosed, 'also at the end: it would swallow the rest of the page');
  assert.match(warnings(blocks.raw('```sh\nls'), p('Dos.')).join(), /"```sh" parece mal cerrado/);

  assert.deepEqual(warnings(p('Uno.'), blocks.raw('<!-- nota -->'), p('Dos.')), []);
  assert.deepEqual(warnings(blocks.raw('| a |\n|---|\n| 1 |\n\nY un párrafo.'), blocks.raw(''), p(''), p('Dos.')), [], 'several blocks in one, and empty ones');
  assert.deepEqual(warnings(blocks.list({ items: [[text('a')]] }), blocks.list({ items: [[text('b')]] })), [], 'another marker is not a change');
});
