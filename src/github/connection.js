// @ts-check
/**
 * The connection to the blog repository, and the only place that keeps the
 * token.
 *
 * The token lives only in this variable: reloading or closing the tab loses it
 * and it has to be pasted again. Never in localStorage, sessionStorage or
 * IndexedDB: the browser writes them to disk, unencrypted (Chrome does it with
 * sessionStorage too, and the token was still there after closing it).
 *
 * Whoever gets the token can do more than open pull requests, merging one
 * included (see publish.js), so it should expire soon: README, «Token».
 */

import { createGitHubClient, GitHubError } from './client.js';

export const OWNER = 'pablogarcor';
export const REPO = 'js-pablogarcor-web';

/**
 * What connect() writes to find out if the token can write. Always the same
 * text, so GitHub always answers with the same blob.
 */
const PROBE = 'Comprobación de permisos del editor de posts.\n';

/** @type {string | null} */
let token = null;

export function isConnected() {
  return token !== null;
}

/**
 * Checks the token against the repository and keeps it.
 *
 * Reading proves nothing, because the repository is public, and the
 * `permissions` GitHub gives with it are those of the user, not of the token.
 * So it writes a loose blob: no commit, no branch, nothing anyone sees. It
 * cannot check "Pull requests: write" without opening one.
 * @param {string} value
 * @param {{ fetch?: typeof globalThis.fetch }} [opts] fetch: only for tests
 * @returns {Promise<{ warning: string | null }>} warning: the token works, but
 *   it is not the kind it should be
 */
export async function connect(value, { fetch: doFetch } = {}) {
  const candidate = value.trim();
  if (!candidate) throw new Error('Pega el token.');
  const client = createGitHubClient({ token: candidate, owner: OWNER, repo: REPO, ...(doFetch ? { fetch: doFetch } : {}) });
  try {
    if (!(await client.getBranchRef('main'))) throw new Error(`${OWNER}/${REPO} no tiene rama main.`);
  } catch (err) {
    throw new Error(explain(err));
  }
  try {
    await client.createBlob({ content: PROBE, encoding: 'utf-8' });
  } catch (err) {
    if (err instanceof GitHubError && (err.status === 403 || err.status === 404)) {
      throw new Error(`El token es válido, pero no puede escribir en ${OWNER}/${REPO}: revisa que tenga acceso a ese repo y los permisos Contents y Pull requests: Read and write.`);
    }
    throw new Error(explain(err));
  }
  token = candidate;
  return {
    warning: candidate.startsWith('github_pat_')
      ? null
      : `Este token no es fine-grained (no empieza por «github_pat_»): puede dar acceso a todos tus repos. Mejor desconecta y usa uno limitado a ${OWNER}/${REPO}.`,
  };
}

export function disconnect() {
  token = null;
}

/** A client for the blog repository. Throws when not connected. */
export function client() {
  if (token === null) throw new Error('No estás conectado a GitHub.');
  return createGitHubClient({ token, owner: OWNER, repo: REPO });
}

/**
 * A GitHub error in words the user can act on.
 * @param {unknown} err
 */
export function explain(err) {
  if (err instanceof GitHubError) {
    if (err.status === 401) return 'GitHub no acepta el token: puede que haya caducado o esté mal copiado.';
    if (err.status === 403 || err.status === 404) {
      return `El token no tiene acceso a ${OWNER}/${REPO}, o le falta un permiso (Contents y Pull requests: Read and write).`;
    }
    if (err.status === 409 || err.status === 422) return `GitHub ha rechazado el cambio: ${err.message}`;
    return err.message;
  }
  if (err instanceof TypeError) return 'No se puede conectar con GitHub: ¿hay conexión a internet?';
  return err instanceof Error ? err.message : String(err);
}
