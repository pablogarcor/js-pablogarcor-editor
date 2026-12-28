// @ts-check
/**
 * When the open post is saved to its draft, and what the page can say about
 * it. No DOM and no IndexedDB: the store is passed in, so the Node tests cover
 * failures and slow saves.
 *
 * What it guarantees:
 *  - "saved" means every change is stored, including the ones made while a
 *    save was running;
 *  - a failed save stays known until one works, and nothing is given up;
 *  - a draft that another tab has changed is never overwritten or deleted:
 *    this tab's version goes to a draft of its own.
 */

import { toDraft, worthSaving } from './draft.js';

/**
 * @typedef {import('./draft.js').Draft} Draft
 * @typedef {import('./draft.js').Session} Session
 * @typedef {{
 *   save: (draft: Draft, base: string | null) => Promise<boolean>,
 *   remove: (id: string, base: string | null) => Promise<boolean>,
 * }} DraftStore
 *   base: the `updatedAt` of the stored draft this tab knows, null if none.
 *   Both do nothing and return false when the stored one is another.
 * @typedef {{
 *   id: string | null,
 *   stored: boolean,
 *   savedAt: string | null,
 *   pending: boolean,
 *   error: unknown,
 *   copy: boolean,
 * }} SaveState
 *   pending: there are changes that are not stored; error: why the last save
 *   failed, null if it did not; copy: the draft was changed in another tab
 *   and this post is now saved apart
 */

/**
 * @param {{
 *   store: DraftStore,
 *   read: (id: string) => Session,
 *   onState?: () => void,
 *   delay?: number,
 *   newId?: () => string,
 *   now?: () => Date,
 * }} options
 *   read: the open post as it is now, as the draft `id`;
 *   onState: a save ended, well or badly
 */
export function createDraftSaver({ store, read, onState = () => {}, delay = 800, newId = () => crypto.randomUUID(), now = () => new Date() }) {
  let id = /** @type {string | null} */ (null);
  /** Every id this post has had: more than one if it was saved apart. */
  let ids = /** @type {Set<string>} */ (new Set());
  let base = /** @type {string | null} */ (null);
  let error = /** @type {unknown} */ (null);
  let copy = false;
  /** Changes made, and how many of them are stored. */
  let changes = 0;
  let saved = 0;
  let timer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
  let running = /** @type {Promise<boolean> | null} */ (null);

  const pending = () => changes !== saved;

  function saveApart() {
    id = newId();
    ids.add(id);
    base = null;
  }

  /** @param {string} current */
  async function write(current) {
    const session = read(current);
    if (worthSaving(session)) {
      const draft = toDraft(session, now());
      if (!(await store.save(draft, base))) {
        saveApart();
        copy = true;
        await store.save({ ...draft, id: /** @type {string} */ (id) }, null);
      }
      base = draft.updatedAt;
    } else if (base !== null) {
      // Back to the original: the draft goes, unless it is no longer ours.
      if (!(await store.remove(current, base))) saveApart();
      base = null;
    }
  }

  /** Saves until nothing is left, one save at a time. */
  async function run() {
    while (id !== null && pending()) {
      const upTo = changes;
      try {
        await write(id);
        saved = upTo;
        error = null;
      } catch (err) {
        error = err ?? new Error('error desconocido');
      }
      onState();
      if (error !== null) return false;
    }
    return true;
  }

  /**
   * Saves now. Keeps nothing for an empty new post, and removes the draft of
   * a post that is back to its original.
   * @returns {Promise<boolean>} whether everything is saved
   */
  async function flush() {
    clearTimeout(timer);
    while (pending()) {
      running ??= run().finally(() => {
        running = null;
      });
      if (!(await running)) return false;
    }
    return true;
  }

  return {
    /**
     * Another post is open. Whatever the previous one had pending is dropped:
     * call flush() first.
     * @param {string} draftId
     * @param {string | null} updatedAt of its stored draft, null if it has none
     */
    open(draftId, updatedAt) {
      clearTimeout(timer);
      id = draftId;
      ids = new Set([draftId]);
      base = updatedAt;
      error = null;
      copy = false;
      changes = saved = 0;
    },
    /** The post has changed: save it in a moment. */
    changed() {
      if (id === null) return;
      changes++;
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), delay);
    },
    flush,
    /**
     * Deletes the stored draft of the open post, which stays open: its next
     * change creates the draft again.
     * @returns {Promise<boolean>} false if another tab has changed it
     */
    async discard() {
      clearTimeout(timer);
      if (running) await running;
      if (id === null) return true;
      const upTo = changes;
      if (!(await store.remove(id, base))) return false;
      base = null;
      error = null;
      saved = upTo;
      return true;
    },
    /** Whether `draftId` is, or was before being saved apart, the open post. @param {string | null} draftId */
    owns: (draftId) => draftId !== null && ids.has(draftId),
    /** @returns {SaveState} */
    state: () => ({ id, stored: base !== null, savedAt: base, pending: pending(), error, copy }),
  };
}
