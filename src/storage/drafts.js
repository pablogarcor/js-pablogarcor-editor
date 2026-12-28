// @ts-check
/**
 * Drafts in IndexedDB. Browser only.
 *
 * They live in this browser, for this origin: http://localhost:8000 and
 * http://localhost:9000 are different origins and do not see each other's
 * drafts. Nothing here leaves the machine.
 */

import { canReplace } from './draft.js';

/**
 * @typedef {import('./draft.js').Draft} Draft
 */

const DB_NAME = 'js-pablogarcor-editor';
const STORE = 'drafts';

/** @type {Promise<IDBDatabase> | null} */
let opening = null;

function db() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => {
      // Closed by the browser (site data cleared...): open it again next time.
      request.result.onclose = () => {
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  // A failure is not kept: the next save tries again.
  opening.catch(() => {
    opening = null;
  });
  return opening;
}

/**
 * @template T
 * @param {IDBTransactionMode} mode
 * @param {(store: IDBObjectStore) => IDBRequest<T>} run
 * @returns {Promise<T>}
 */
async function withStore(mode, run) {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE, mode);
    const request = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error ?? request.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transacción cancelada'));
  });
}

/**
 * Changes a stored draft unless another tab has saved it since `base`. The
 * check and the change are one transaction, so no other tab gets in between.
 * @param {string} id
 * @param {string | null} base
 * @param {(store: IDBObjectStore) => void} change
 * @returns {Promise<boolean>} whether it was changed
 */
async function changeIfMine(id, base, change) {
  let mine = false;
  let failure = /** @type {unknown} */ (null);
  try {
    await withStore('readwrite', (store) => {
      const request = /** @type {IDBRequest<Draft | undefined>} */ (store.get(id));
      request.onsuccess = () => {
        mine = canReplace(request.result, base);
        try {
          if (mine) change(store);
        } catch (err) {
          // The transaction would only say that a handler failed.
          failure = err;
          store.transaction.abort();
        }
      };
      return request;
    });
  } catch (err) {
    throw failure ?? err;
  }
  return mine;
}

/**
 * @param {Draft} draft
 * @param {string | null} base the `updatedAt` of the stored one, null if it is new
 */
export function saveDraft(draft, base) {
  return changeIfMine(draft.id, base, (store) => store.put(draft));
}

/** @param {string} id @returns {Promise<Draft | undefined>} */
export function getDraft(id) {
  return withStore('readonly', (store) => /** @type {IDBRequest<Draft | undefined>} */ (store.get(id)));
}

/**
 * Every draft, most recent first.
 * @returns {Promise<Draft[]>}
 */
export async function listDrafts() {
  const all = /** @type {Draft[]} */ (await withStore('readonly', (store) => store.getAll()));
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** @param {string} id @param {string | null} base as in saveDraft */
export function deleteDraft(id, base) {
  return changeIfMine(id, base, (store) => store.delete(id));
}

/**
 * Changes a stored draft in a single transaction. Does nothing if it is gone.
 * @param {string} id
 * @param {(draft: Draft) => Draft} change
 */
export async function updateDraft(id, change) {
  await withStore('readwrite', (store) => {
    const request = /** @type {IDBRequest<Draft | undefined>} */ (store.get(id));
    request.onsuccess = () => {
      if (request.result) store.put(change(request.result));
    };
    return request;
  });
}
