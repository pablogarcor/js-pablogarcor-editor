import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../src/markdown/parse.js';
import { canReplace } from '../src/storage/draft.js';
import { createDraftSaver } from '../src/storage/draft-saver.js';
import { createOpenDrafts } from '../src/storage/open-drafts.js';

/** Lets every settled promise run its handlers. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** The drafts of a browser, with the same check as drafts.js. */
function fakeStore() {
  const drafts = new Map();
  const store = {
    drafts,
    /** Set to an error to make every operation fail. */
    failure: null,
    /** Set to a promise to make every operation wait for it. */
    gate: null,
    running: 0,
    most: 0,
    async change(id, base, change) {
      store.running++;
      store.most = Math.max(store.most, store.running);
      try {
        await store.gate;
        if (store.failure) throw store.failure;
        if (!canReplace(drafts.get(id), base)) return false;
        change();
        return true;
      } finally {
        store.running--;
      }
    },
    save: (draft, base) => store.change(draft.id, base, () => drafts.set(draft.id, draft)),
    remove: (id, base) => store.change(id, base, () => drafts.delete(id)),
  };
  return store;
}

let clock = Date.parse('2026-12-28T10:00:00Z');
let copies = 0;

/** A tab with a post open: `type` changes it, like the editor would. */
function tab(store, { opened = null, delay = 60_000 } = {}) {
  let text = opened ?? '';
  const states = [];
  const saver = createDraftSaver({
    store,
    read: (id) => ({
      id,
      doc: parseMarkdown(text),
      lang: 'es',
      opened: opened === null ? null : { name: 'a.md', source: opened },
      publishedSlug: null,
      follow: { slugFollowsTitle: true, keyFollowsSlug: true },
      images: [],
    }),
    onState: () => states.push(saver.state()),
    delay,
    newId: () => `copy-${++copies}`,
    now: () => new Date((clock += 1000)),
  });
  return {
    saver,
    states,
    type(value) {
      text = value;
      saver.changed();
    },
  };
}

const body = (draft) => draft?.markdown.trim();

test('a change is saved after the delay, and only then is it "saved"', async () => {
  const store = fakeStore();
  const { saver, type } = tab(store, { delay: 5 });
  saver.open('d1', null);
  assert.equal(saver.state().pending, false);
  type('A');
  assert.equal(saver.state().pending, true);
  assert.equal(saver.state().stored, false);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(body(store.drafts.get('d1')), 'A');
  assert.deepEqual(saver.state(), { id: 'd1', stored: true, savedAt: store.drafts.get('d1').updatedAt, pending: false, error: null, copy: false });
});

test('what is typed during a save is saved after it, one save at a time', async () => {
  const store = fakeStore();
  const { saver, type, states } = tab(store);
  saver.open('d1', null);
  let open;
  store.gate = new Promise((resolve) => (open = resolve));
  type('A');
  const first = saver.flush();
  await settle();
  type('ABCD');
  const second = saver.flush();
  await settle();
  assert.equal(saver.state().pending, true);
  open();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(states[0].pending, true, 'the first save ended, but there is more to save');
  assert.equal(states.at(-1).pending, false);
  assert.equal(body(store.drafts.get('d1')), 'ABCD');
  assert.equal(store.most, 1);
});

test('a failed save says so until one works, and loses nothing', async () => {
  const store = fakeStore();
  const { saver, type } = tab(store);
  saver.open('d1', null);
  store.failure = new Error('disco lleno');
  type('A');
  assert.equal(await saver.flush(), false);
  assert.equal(saver.state().error, store.failure);
  type('AB');
  assert.equal(saver.state().error, store.failure, 'typing does not hide it');
  assert.equal(await saver.flush(), false, 'switching posts would try again, and must ask');
  assert.equal(saver.state().pending, true);
  store.failure = null;
  assert.equal(await saver.flush(), true);
  assert.equal(saver.state().error, null);
  assert.equal(body(store.drafts.get('d1')), 'AB');
});

test('a save that fails after more was typed keeps everything pending', async () => {
  const store = fakeStore();
  const { saver, type } = tab(store);
  saver.open('d1', null);
  let open;
  store.gate = new Promise((resolve) => (open = resolve));
  store.failure = new Error('no');
  type('A');
  const saving = saver.flush();
  await settle();
  type('AB');
  open();
  assert.equal(await saving, false);
  store.failure = null;
  assert.equal(await saver.flush(), true);
  assert.equal(body(store.drafts.get('d1')), 'AB');
});

test('without a working store, an empty new post can still be left', async () => {
  const store = fakeStore();
  store.failure = new Error('sin IndexedDB');
  const { saver, type } = tab(store);
  saver.open('d1', null);
  type('');
  assert.equal(await saver.flush(), true);
});

test('opening another post starts clean', async () => {
  const store = fakeStore();
  const { saver, type } = tab(store);
  saver.open('d1', null);
  store.failure = new Error('no');
  type('A');
  await saver.flush();
  saver.open('d2', null);
  assert.deepEqual(saver.state(), { id: 'd2', stored: false, savedAt: null, pending: false, error: null, copy: false });
  assert.equal(saver.owns('d1'), false);
});

test('a post back to its original has no draft', async () => {
  const store = fakeStore();
  const { saver, type } = tab(store, { opened: 'Text\n' });
  saver.open('d1', null);
  type('Text!\n');
  await saver.flush();
  assert.equal(store.drafts.size, 1);
  type('Text\n');
  await saver.flush();
  assert.equal(store.drafts.size, 0);
  assert.equal(saver.state().stored, false);
});

test('the same draft in two tabs: each one keeps its own', async () => {
  const store = fakeStore();
  const a = tab(store);
  const b = tab(store);
  a.saver.open('d1', null);
  a.type('start');
  await a.saver.flush();
  b.saver.open('d1', store.drafts.get('d1').updatedAt);
  a.type('start, from A');
  await a.saver.flush();
  b.type('start, from B');
  assert.equal(await b.saver.flush(), true);

  const copy = b.saver.state();
  assert.notEqual(copy.id, 'd1');
  assert.equal(copy.copy, true, 'the page can say it');
  assert.equal(a.saver.state().copy, false);
  assert.equal(body(store.drafts.get('d1')), 'start, from A');
  assert.equal(body(store.drafts.get(copy.id)), 'start, from B');
  assert.ok(b.saver.owns('d1') && b.saver.owns(copy.id), 'a pull request sent as d1 is still from this post');

  // From here on they are two drafts.
  b.type('B again');
  await b.saver.flush();
  a.type('A again');
  await a.saver.flush();
  assert.equal(store.drafts.size, 2);
  assert.equal(body(store.drafts.get('d1')), 'A again');
  assert.equal(body(store.drafts.get(copy.id)), 'B again');
});

test('if saving apart fails, the next save does it', async () => {
  const store = fakeStore();
  store.drafts.set('d1', { id: 'd1', updatedAt: 'theirs', markdown: 'theirs' });
  const { saver, type } = tab({
    ...store,
    save: async (draft, base) => {
      const ok = await store.save(draft, base);
      if (!ok) store.failure = new Error('no');
      return ok;
    },
  });
  saver.open('d1', 'mine');
  type('mine');
  assert.equal(await saver.flush(), false);
  store.failure = null;
  assert.equal(await saver.flush(), true);
  assert.equal(store.drafts.get('d1').markdown, 'theirs');
  assert.equal(body(store.drafts.get(saver.state().id)), 'mine');
});

test('neither undoing everything nor deleting removes what another tab saved', async () => {
  const store = fakeStore();
  const { saver, type } = tab(store, { opened: 'Text\n' });
  store.drafts.set('d1', { id: 'd1', updatedAt: 'theirs', markdown: 'theirs' });
  saver.open('d1', 'mine');
  assert.equal(await saver.discard(), false);
  type('Text\n');
  assert.equal(await saver.flush(), true);
  assert.equal(store.drafts.get('d1').markdown, 'theirs');
});

test('deleting the draft of the open post: its next change creates it again', async () => {
  const store = fakeStore();
  const { saver, type } = tab(store);
  saver.open('d1', null);
  type('A');
  await saver.flush();
  type('AB');
  assert.equal(await saver.discard(), true);
  assert.equal(store.drafts.size, 0);
  assert.equal(saver.state().pending, false);
  type('ABC');
  await saver.flush();
  assert.equal(body(store.drafts.get('d1')), 'ABC');
});

test('which drafts are open in other tabs', async () => {
  const held = [];
  const locks = {
    async request(name, options, run) {
      const lock = { name };
      held.push(lock);
      await run(lock);
      held.splice(held.indexOf(lock), 1);
    },
    query: async () => ({ held: [...held] }),
  };
  const a = createOpenDrafts(locks);
  const b = createOpenDrafts(locks);
  a.hold('d1');
  assert.equal(await a.elsewhere('d1'), false, 'its own does not count');
  assert.equal(await b.elsewhere('d1'), true);
  b.hold('d1');
  assert.equal(await a.elsewhere('d1'), true);
  a.hold('d2');
  await settle();
  assert.equal(await b.elsewhere('d1'), false);
  assert.equal(await createOpenDrafts(undefined).elsewhere('d1'), false);
});
