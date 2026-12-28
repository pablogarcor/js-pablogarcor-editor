import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../src/markdown/parse.js';
import { checkPublish, sameInput, sendPublish } from '../src/editor/publish-flow.js';
import { fromDraft, toDraft } from '../src/storage/draft.js';
import { fakeGitHub } from './fake-github.js';

const DAY = 'content/es/blog/2026/11';
const inMain = `---\ntitle: "Viejo"\ndate: 2026-01-02\nslug: "viejo"\ntranslationKey: "viejo"\ntags: ["a"]\ndescription: "d"\n---\n\nTexto.\n`;
const MAIN = { 'config.toml': 'x', 'content/es/blog/2026/01/02/viejo.md': inMain };

/** A new post as the panel gets it. images: file name -> content. */
function post({ day = '28', slug = 'n', body = 'Hola.', images = {}, published = null, lang = 'es' } = {}) {
  const cited = Object.keys(images).map((name) => `\n\n![Foto](${name})`).join('');
  return {
    draftId: 'd1',
    doc: parseMarkdown(`---\ntitle: "N"\ndate: 2026-11-${day}\nslug: "${slug}"\ntranslationKey: "n"\ntags: ["x"]\ndescription: "d"\n---\n\n${body}${cited}\n`),
    lang,
    original: null,
    images: Object.entries(images).map(([name, content]) => ({ name, blob: new Blob([content]) })),
    published,
  };
}

async function publish(gh, input) {
  const { errors, warnings, checked } = await checkPublish(gh.client, input);
  assert.deepEqual(errors, []);
  const { published } = await sendPublish(gh.client, checked);
  return { warnings, checked, published };
}

/** What the branch has that main does not. */
const added = (gh, branch = 'post/es/n') => Object.keys(gh.show(branch)).filter((p) => !(p in MAIN));

test('publishing again leaves only the files of the last version', async () => {
  const gh = fakeGitHub({ files: MAIN });
  let { published } = await publish(gh, post());
  assert.deepEqual(added(gh), [`${DAY}/28/n.md`]);

  // Every step: what changes, what must be deleted, what must be left.
  const steps = [
    ['first image', { images: { 'n.webp': 'A' } }, [`${DAY}/28/n.md`], [`${DAY}/28/n/index.md`, `${DAY}/28/n/n.webp`]],
    ['another image', { images: { 'n-2.webp': 'B' } }, [`${DAY}/28/n/n.webp`], [`${DAY}/28/n/index.md`, `${DAY}/28/n/n-2.webp`]],
    ['another date', { day: '30', images: { 'n-2.webp': 'B' } }, [`${DAY}/28/n/index.md`, `${DAY}/28/n/n-2.webp`], [`${DAY}/30/n/index.md`, `${DAY}/30/n/n-2.webp`]],
    ['no images', { day: '30' }, [`${DAY}/30/n/index.md`, `${DAY}/30/n/n-2.webp`], [`${DAY}/30/n.md`]],
  ];
  for (const [name, change, deletes, left] of steps) {
    const r = await publish(gh, post({ ...change, published }));
    assert.deepEqual(r.checked.deletes, deletes, `${name}: the plan says what is deleted`);
    assert.deepEqual(r.warnings, [], name);
    assert.deepEqual(added(gh), left, name);
    published = r.published;
  }
  assert.equal(gh.pulls.length, 1);
  assert.equal(gh.show('post/es/n')['config.toml'], 'x', 'the rest of the repository stays');
});

test('two posts of the same day in two open pull requests are both published', async () => {
  for (const [first, second] of [[{ 'a.webp': 'A' }, {}], [{}, { 'b.webp': 'B' }], [{ 'a.webp': 'A' }, { 'b.webp': 'B' }], [{}, {}]]) {
    const gh = fakeGitHub({ files: MAIN });
    await publish(gh, post({ slug: 'a', images: first }));
    await publish(gh, post({ slug: 'b', images: second })); // main does not have the first one yet
    const merged = [...added(gh, 'post/es/a'), ...added(gh, 'post/es/b')];
    assert.equal(new Set(merged).size, merged.length, 'no file in both');
    const bundles = merged.filter((p) => p.endsWith('/index.md')).map((p) => p.replace('index.md', ''));
    // Hugo does not publish a loose .md in the folder of an index.md.
    for (const path of merged.filter((p) => p.endsWith('.md') && !p.endsWith('/index.md'))) {
      assert.ok(!bundles.some((dir) => path.startsWith(dir)), `${path} is hidden by ${bundles}`);
    }
  }
});

test('checking writes nothing', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post());
  const before = gh.calls.length;
  await checkPublish(gh.client, post({ day: '30', published }));
  assert.ok(gh.calls.slice(before).every((c) => c.method === 'GET'));
});

test('what was sent survives in the draft', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post());
  const { doc, lang } = post();
  const draft = toDraft({ id: 'd1', doc, lang, opened: null, publishedSlug: null, follow: {}, images: [], published });
  const back = fromDraft(structuredClone(draft));
  const r = await publish(gh, post({ day: '30', published: back.published }));
  assert.deepEqual(r.checked.deletes, [`${DAY}/28/n.md`]);
});

test('a file the editor did not send to that PR is never deleted', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post({ images: { 'n.webp': 'A' } }));
  gh.commitByHand('post/es/n', { [`${DAY}/28/extra.webp`]: 'E' });

  const r = await publish(gh, post({ day: '30', published }));
  assert.deepEqual(added(gh), [`${DAY}/28/extra.webp`, `${DAY}/30/n.md`]);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /no ha enviado y que se quedan como están: \S+28\/extra\.webp\./);
});

test('a draft that does not know what it sent deletes nothing, and says so', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post());
  const { files, ...old } = published; // saved by an older version
  for (const record of [old, null]) {
    const { checked, warnings } = await checkPublish(gh.client, post({ day: '30', published: record }));
    assert.deepEqual(checked.deletes, []);
    assert.match(warnings.join('\n'), /no recuerda qué ficheros envió[\s\S]*se quedan como están: \S+28\/n\.md/);
  }
});

test('what was sent to another PR does not count', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post());
  const { checked } = await checkPublish(gh.client, post({ day: '30', published: { ...published, number: 99 } }));
  assert.deepEqual(checked.deletes, []);
});

test('a file that reached main by another way is not deleted', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post({ images: { 'n.webp': 'A' } }));
  gh.commitByHand('main', { [`${DAY}/28/n/n.webp`]: 'A' });
  const { checked } = await checkPublish(gh.client, post({ day: '30', published }));
  assert.deepEqual(checked.deletes, [`${DAY}/28/n/index.md`]);
});

test('changes made by hand in the branch: a warning before overwriting them', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post());
  const path = `${DAY}/28/n.md`;
  const fixed = gh.show('post/es/n')[path].replace('Hola.', 'Hola, arreglado.');
  gh.commitByHand('post/es/n', { [path]: fixed });

  const overwritten = await checkPublish(gh.client, post({ body: 'Otro.', published }));
  assert.equal(overwritten.warnings.length, 1);
  assert.match(overwritten.warnings[0], /28\/n\.md tiene en la rama del PR #1 cambios que no ha enviado este borrador: este envío los sobrescribe/);
  const deleted = await checkPublish(gh.client, post({ day: '30', published }));
  assert.match(deleted.warnings.join('\n'), /28\/n\.md tiene .* y se va a borrar/);
  assert.equal(gh.show('post/es/n')[path], fixed, 'only checked: still there');

  // Once the same change is in the editor there is nothing to lose.
  assert.deepEqual((await checkPublish(gh.client, post({ body: 'Hola, arreglado.', published }))).warnings, []);

  gh.commitByHand('post/es/n', { [path]: null });
  const restored = await publish(gh, post({ body: 'Otro.', published }));
  assert.match(restored.warnings.join('\n'), /28\/n\.md se borró a mano/);
  assert.deepEqual(added(gh), [path]);
});

test('a hand change elsewhere in the branch is kept, without warnings', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const { published } = await publish(gh, post());
  gh.commitByHand('post/es/n', { 'config.toml': 'y' });
  const r = await publish(gh, post({ body: 'Otro.', published }));
  assert.deepEqual(r.warnings, []);
  assert.equal(gh.show('post/es/n')['config.toml'], 'y');
});

for (const merged of [false, true]) {
  test(`with the previous PR ${merged ? 'merged' : 'closed'}, publishing starts again from main`, async () => {
    const gh = fakeGitHub({ files: MAIN });
    const path = 'content/es/blog/2026/01/02/viejo.md';
    const edit = (original, text, published = null) => ({ ...post({ published }), doc: parseMarkdown(original.replace(/Texto\.|Uno\./, text)), original });
    const { published } = await publish(gh, edit(inMain, 'Uno.'));
    const old = gh.branches['post/es/viejo'];
    Object.assign(gh.pulls[0], { state: 'closed', merged });
    gh.commitByHand('main', { 'config.toml': 'newer', ...(merged ? { [path]: gh.show('post/es/viejo')[path] } : {}) });

    const r = await publish(gh, edit(gh.show('main')[path], merged ? 'Uno. Dos.' : 'Dos.', published));
    assert.deepEqual(r.warnings, []);
    assert.equal(r.published.number, 2);
    assert.equal(r.published.branch, 'post/es/viejo.2');
    assert.deepEqual(gh.commits[gh.branches['post/es/viejo.2']].parents, [gh.branches.main]);
    assert.equal(gh.show('post/es/viejo.2')['config.toml'], 'newer');
    assert.equal(gh.branches['post/es/viejo'], old, 'the old branch is not touched');
  });
}

test('another slug or language: a warning while the previous PR is open', async () => {
  const gh = fakeGitHub({ files: MAIN });
  const first = await publish(gh, post());
  const second = await publish(gh, post({ slug: 'otro', published: first.published }));
  assert.match(second.warnings.join('\n'), /El PR #1 de este post \(rama post\/es\/n\) sigue abierto/);
  assert.equal(second.published.number, 2);
  assert.deepEqual(added(gh), [`${DAY}/28/n.md`], 'the previous PR is not touched');

  // Still said the next time, and in another language.
  const third = await publish(gh, post({ slug: 'otro', body: 'Más.', published: second.published }));
  assert.match(third.warnings.join('\n'), /El PR #1 /);
  assert.doesNotMatch(third.warnings.join('\n'), /El PR #2 /);
  const english = await checkPublish(gh.client, post({ slug: 'otro', lang: 'en', published: third.published }));
  assert.match(english.warnings.join('\n'), /El PR #2 [\s\S]*El PR #1 /);

  // Back to the first slug: its PR goes on, and its files are remembered.
  const back = await checkPublish(gh.client, post({ day: '30', published: third.published }));
  assert.equal(back.checked.target.pullRequest.number, 1);
  assert.deepEqual(back.checked.deletes, [`${DAY}/28/n.md`]);

  gh.pulls[0].state = 'closed';
  assert.deepEqual((await checkPublish(gh.client, post({ slug: 'otro', published: third.published }))).warnings, []);
});

test('changing the language, the images or the post asks for another check', () => {
  const input = post({ images: { 'n.webp': 'A' } });
  const same = () => ({ ...input, images: input.images.map((i) => ({ ...i })) });
  assert.equal(sameInput(input, same()), true);
  assert.equal(sameInput(input, { ...same(), lang: 'en' }), false);
  assert.equal(sameInput(input, { ...same(), images: [] }), false);
  assert.equal(sameInput(input, { ...same(), images: [...input.images, { name: 'n-2.webp', blob: new Blob(['B']) }] }), false);
  assert.equal(sameInput(input, { ...same(), images: [{ name: 'n.webp', blob: new Blob(['B']) }] }), false, 'same name, another picture');
  assert.equal(sameInput(input, { ...same(), doc: post().doc }), false);
  assert.equal(sameInput(input, { ...same(), draftId: 'd2' }), false);
  assert.equal(sameInput(input, { ...same(), published: { number: 1 } }), false);
});
