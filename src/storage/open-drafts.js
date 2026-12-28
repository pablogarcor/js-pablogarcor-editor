// @ts-check
/**
 * Which drafts are open in other tabs. Each tab holds a shared Web Lock with
 * the name of its draft; the browser releases it when the tab closes, even
 * if it crashes.
 *
 * It is only used to warn. What keeps two tabs from overwriting each other is
 * the check in drafts.js, so without Web Locks nothing is lost.
 */

const PREFIX = 'draft:';

/** @param {Pick<LockManager, 'request' | 'query'> | undefined} [locks] */
export function createOpenDrafts(locks = globalThis.navigator?.locks) {
  let mine = /** @type {string | null} */ (null);
  let release = () => {};

  return {
    /** This tab has this draft open, and no longer the previous one. @param {string} id */
    hold(id) {
      if (id === mine) return;
      release();
      mine = id;
      const released = new Promise((resolve) => {
        release = () => resolve(undefined);
      });
      locks?.request(PREFIX + id, { mode: 'shared' }, () => released).catch(() => {});
    },
    /** @param {string} id @returns {Promise<boolean>} */
    async elsewhere(id) {
      try {
        const held = (await locks?.query())?.held ?? [];
        return held.filter((lock) => lock.name === PREFIX + id).length > (id === mine ? 1 : 0);
      } catch {
        return false;
      }
    },
  };
}
