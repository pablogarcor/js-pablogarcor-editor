import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, disconnect } from '../src/github/connection.js';
import { draftFileName, draftFromFile, draftToFile } from '../src/storage/draft-file.js';
import { fromDraft, toDraft } from '../src/storage/draft.js';
import { keepStorage } from '../src/storage/persistence.js';
import { crc32, readZip, writeZip } from '../src/storage/zip.js';

const bytes = (text) => new TextEncoder().encode(text);
const text = (data) => new TextDecoder().decode(data);

const source = '\uFEFF---\ntitle: "Año nuevo"\nslug: "ano-nuevo"\n---\nUno  \n\n\nDos 👍🏽\n';
const full = () => ({
  id: 'old',
  updatedAt: '2026-12-28T17:05:00.000Z',
  title: 'Año nuevo, editado',
  markdown: '---\ntitle: "Año nuevo, editado"\nslug: "ano-nuevo"\n---\nUno  \n\n\nDos 👍🏽!\n\n![ñ](foto-ñ.webp#narrow)\n',
  lang: 'en',
  opened: { name: 'index.md', source },
  publishedSlug: 'ano-nuevo',
  follow: { slugFollowsTitle: false, keyFollowsSlug: true },
  images: [
    { name: 'foto-ñ.webp', blob: new Blob([Uint8Array.from({ length: 1000 }, (_, i) => i % 256)], { type: 'image/webp' }), isNew: true },
    { name: 'vieja.png', blob: new Blob([], { type: 'image/png' }), isNew: false },
  ],
  published: {
    number: 7,
    url: 'https://github.com/pablogarcor/js-pablogarcor-web/pull/7',
    branch: 'post/en/ano-nuevo',
    files: [{ path: 'content/en/blog/2026/12/28/index.md', sha: 'abc' }],
    markdown: 'lo enviado\n',
    at: '2026-12-28T16:00:00.000Z',
    earlier: [{ number: 5, url: 'https://github.com/pablogarcor/js-pablogarcor-web/pull/5', branch: 'post/en/otro' }],
  },
});

/** Images as plain bytes, to compare them. */
async function plain(draft) {
  const images = await Promise.all(draft.images.map(async ({ name, blob, isNew }) => ({ name, isNew, type: blob.type, bytes: [...new Uint8Array(await blob.arrayBuffer())] })));
  return { ...draft, images };
}

/** The copy of a draft with its borrador.json changed. */
async function tampered(change) {
  const files = readZip(new Uint8Array(await (await draftToFile(full())).arrayBuffer()));
  const data = JSON.parse(text(files[1].bytes));
  change(data);
  files[1].bytes = bytes(JSON.stringify(data));
  return new Blob([writeZip(files)]);
}

test('a downloaded draft comes back with everything, as a new draft', async () => {
  const back = await draftFromFile(await draftToFile(full()), 'new');
  assert.deepEqual(await plain(back), { ...(await plain(full())), id: 'new' });
});

test('a new post without images or pull request comes back the same', async () => {
  const draft = { ...full(), title: '', markdown: 'Solo texto\n', opened: null, publishedSlug: null, images: [], published: null };
  assert.deepEqual(await draftFromFile(await draftToFile(draft), 'old'), draft);
  // And through the session the page works with.
  const again = toDraft(fromDraft(await draftFromFile(await draftToFile(draft), 'old')), new Date(draft.updatedAt));
  assert.deepEqual(again, draft);
});

test('the copy has the Markdown and the images as plain files', async () => {
  const files = readZip(new Uint8Array(await (await draftToFile(full())).arrayBuffer()));
  assert.deepEqual(files.map((f) => f.name), ['index.md', 'borrador.json', 'foto-ñ.webp', 'vieja.png']);
  assert.equal(text(files[0].bytes), full().markdown);
});

test('the copy never has the token, nor any field it does not know', async () => {
  const token = 'token-de-prueba';
  const ok = async () => new Response(JSON.stringify({ object: { sha: 'x' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  await connect(token, { remember: false, fetch: ok });
  try {
    const draft = full();
    draft.token = token;
    draft.opened.token = token;
    draft.published.token = token;
    draft.published.files[0].token = token;
    draft.published.earlier[0].token = token;
    draft.images[0].token = token;
    const copy = await (await draftToFile(draft)).text();
    assert.ok(copy.includes('borrador.json'));
    assert.ok(!copy.includes('token'));
  } finally {
    disconnect();
  }
});

test('a file that is not a complete copy is refused, with the reason', async () => {
  const load = (blob) => draftFromFile(blob, 'x');
  await assert.rejects(load(new Blob(['hola'])), /no es un \.zip/);
  await assert.rejects(load(new Blob([])), /no es un \.zip/);
  await assert.rejects(load(new Blob([writeZip([{ name: 'a.txt', bytes: bytes('a') }])])), /no es la copia/);
  await assert.rejects(load(await tampered((d) => { d.format = 'otro'; })), /no es la copia/);
  await assert.rejects(load(await tampered((d) => { d.version = 2; })), /otra versión/);
  await assert.rejects(load(await tampered((d) => { d.images[0].name = 'no-esta.webp'; })), /falta la imagen no-esta\.webp/);
  const wrong = {
    updatedAt: (d) => { d.updatedAt = 'ayer'; },
    lang: (d) => { d.lang = 'fr'; },
    opened: (d) => { d.opened.source = 3; },
    publishedSlug: (d) => { delete d.publishedSlug; },
    follow: (d) => { d.follow = null; },
    images: (d) => { d.images[0].type = 'text/html'; },
    published: (d) => { d.published.url = 'javascript:alert(1)'; },
  };
  for (const [field, change] of Object.entries(wrong)) {
    await assert.rejects(load(await tampered(change)), new RegExp(`«${field}»`));
  }
  await assert.rejects(load(await tampered((d) => { d.images[1].name = d.images[0].name; })), /«images»/);
  await assert.rejects(load(await tampered((d) => { d.images[0].name = '../a.webp'; })), /«images»/);
});

test('a .zip: known checksum, and damage is noticed', () => {
  assert.equal(crc32(bytes('123456789')), 0xcbf43926);
  const zip = writeZip([{ name: 'a.md', bytes: bytes('contenido') }]);
  const at = text(zip).indexOf('contenido');
  const changed = zip.slice();
  changed[at] ^= 1;
  assert.throws(() => readZip(changed), /dañado \(a\.md\)/);
  assert.throws(() => readZip(zip.slice(5)), /dañado/);
  assert.throws(() => readZip(zip.slice(0, -5)), /incompleto/);
  const compressed = zip.slice();
  compressed[text(zip).lastIndexOf('PK\x01\x02') + 10] = 8;
  assert.throws(() => readZip(compressed), /vuelto a comprimir/);
});

test('the name of the file says which draft it is', () => {
  const updatedAt = new Date(2026, 11, 28, 9, 5).toISOString();
  assert.equal(draftFileName({ title: '¿Qué es Hugo?', updatedAt }), 'borrador-que-es-hugo-2026-12-28-0905.zip');
  assert.equal(draftFileName({ title: ' ', updatedAt }), 'borrador-sin-titulo-2026-12-28-0905.zip');
});

test('persistent storage: asked for once, and a refusal or a failure is only a no', async () => {
  const storage = (persisted, answer) => ({ asked: 0, async persisted() { return persisted; }, async persist() { this.asked++; return answer(); } });
  const granted = storage(false, () => true);
  assert.equal(await keepStorage(granted), true);
  assert.equal(granted.asked, 1);
  const already = storage(true, () => false);
  assert.equal(await keepStorage(already), true);
  assert.equal(already.asked, 0);
  assert.equal(await keepStorage(storage(false, () => false)), false);
  assert.equal(await keepStorage(storage(false, () => { throw new Error('no'); })), false);
  assert.equal(await keepStorage(/** @type {any} */ ({})), false);
});
