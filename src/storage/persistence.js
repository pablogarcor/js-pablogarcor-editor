// @ts-check
/**
 * Asks the browser not to delete the drafts when it runs out of space.
 * Chrome decides on its own; Firefox asks the user. Either may say no, and
 * the editor works the same: it only tells the user to keep copies.
 */

/**
 * @param {Pick<StorageManager, 'persist' | 'persisted'> | undefined} [storage]
 * @returns {Promise<boolean>} whether the drafts are safe from that. Never throws.
 */
export async function keepStorage(storage = globalThis.navigator?.storage) {
  try {
    if (!storage) return false;
    return (await storage.persisted()) || (await storage.persist());
  } catch {
    return false;
  }
}
