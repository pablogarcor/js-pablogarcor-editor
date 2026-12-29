// @ts-check
/**
 * The publish panel: connect with a token, check the post against what is in
 * main, show what would be sent, and send it (a branch with one commit and a
 * pull request; never main).
 *
 * Publishing always goes through "Comprobar" first, and the plan it shows is
 * exactly what is sent. If the post, its language or its images change after
 * the check, it has to be checked again. What is checked and sent is decided in
 * publish-flow.js; this file only shows it.
 */

import { connect, client, disconnect, explain, isConnected, OWNER, REPO } from '../github/connection.js';
import { checkPublish, findMerged, sameInput, sendPublish } from './publish-flow.js';

/**
 * @typedef {import('./publish-flow.js').PublishInput} PublishInput
 * @typedef {import('./publish-flow.js').Checked} Checked
 */

/**
 * @param {ParentNode} scope
 * @param {{
 *   current: () => PublishInput,
 *   beforeCheck: () => Promise<void>,
 *   onMerged: (merged: import('../storage/draft.js').Merged) => void,
 *   setStatus: (text: string, kind?: 'info' | 'error') => void,
 *   onPublished: (draftId: string | null, published: import('../storage/draft.js').Published) => void,
 * }} hooks
 *   onMerged: the pull request of the open post is merged; `current` must
 *   follow it from here on;
 *   onPublished: the post of that draft was sent; the open one may be another by now
 */
export function createPublishPanel(scope, { current, beforeCheck, onMerged, setStatus, onPublished }) {
  /** @param {string} selector */
  const q = (selector) => /** @type {HTMLElement} */ (scope.querySelector(selector));
  const panel = q('#publish-panel');
  const connectForm = q('#connect-form');
  const connected = q('#publish-connected');
  const tokenInput = /** @type {HTMLInputElement} */ (q('#token'));
  const connectButton = /** @type {HTMLButtonElement} */ (q('#connect'));
  const connectError = q('#connect-error');
  const tokenWarning = q('#token-warning');
  const checkButton = /** @type {HTMLButtonElement} */ (q('#check'));
  const report = q('#publish-report');
  const planBox = q('#publish-plan');
  const summary = q('#plan-summary');
  const fileList = q('#plan-files');
  const goButton = /** @type {HTMLButtonElement} */ (q('#publish-go'));
  const result = q('#publish-result');

  /** The last check that can be sent. */
  let checked = /** @type {Checked | null} */ (null);
  /** Grows on every reset: a check or a publish that ends later no longer owns the panel. */
  let turn = 0;

  function render() {
    connectForm.hidden = isConnected();
    connected.hidden = !isConnected();
  }

  function reset() {
    turn++;
    checked = null;
    report.replaceChildren();
    planBox.hidden = true;
    result.replaceChildren();
  }

  /** @param {string} text @param {'error' | 'warning' | 'info'} kind */
  function item(text, kind) {
    const li = document.createElement('li');
    li.dataset.kind = kind;
    li.textContent = text;
    return li;
  }

  async function doConnect() {
    connectButton.disabled = true;
    connectError.textContent = 'Comprobando el token…';
    try {
      const { warning } = await connect(tokenInput.value);
      tokenWarning.textContent = warning ?? '';
      tokenWarning.hidden = !warning;
      connectError.textContent = '';
      render();
      void check();
    } catch (err) {
      connectError.textContent = explain(err);
    } finally {
      // The token is not left in the page, connected or not.
      tokenInput.value = '';
      connectButton.disabled = false;
    }
  }

  /** @param {Checked} ready */
  function showPlan({ plan, target, deletes }) {
    const pr = target.pullRequest;
    summary.textContent = pr
      ? `Se añadirá un commit («${plan.message}») a la rama ${target.branch} y se actualizará el PR #${pr.number}.`
      : `Se creará la rama ${target.branch} a partir de main con un commit («${plan.message}») y se abrirá un PR contra main: «${plan.pullRequest.title}».`;
    fileList.replaceChildren(
      ...plan.files.map((f) => {
        const size = typeof f.content === 'string' ? new TextEncoder().encode(f.content).length : f.content.length;
        return item(`${f.path} (${size < 1024 ? `${size} B` : `${Math.round(size / 1024)} KB`})`, 'info');
      }),
      ...deletes.map((path) => item(`Se borrará del PR: ${path}`, 'warning')),
    );
    goButton.textContent = pr ? `Actualizar el PR #${pr.number}` : 'Crear la rama y abrir el PR';
    planBox.hidden = false;
  }

  async function check() {
    reset();
    const mine = turn;
    checkButton.disabled = true;
    try {
      await beforeCheck();
      if (mine !== turn) return;
      report.append(item('Leyendo los posts de main…', 'info'));
      const merged = await findMerged(client(), current().published);
      if (mine !== turn) return;
      if (merged) onMerged(merged);
      const r = await checkPublish(client(), current(), merged);
      if (mine !== turn) return;
      report.replaceChildren(...r.errors.map((e) => item(e, 'error')), ...r.warnings.map((w) => item(w, 'warning')));
      if (!r.checked) return;
      if (!r.warnings.length) report.append(item('Todo en orden.', 'info'));
      checked = r.checked;
      showPlan(r.checked);
    } catch (err) {
      if (mine === turn) report.replaceChildren(item(explain(err), 'error'));
    } finally {
      checkButton.disabled = false;
    }
  }

  async function publish() {
    if (!checked) return;
    if (!sameInput(current(), checked.input)) {
      reset();
      report.append(item('El post, su idioma o sus imágenes han cambiado desde la comprobación: vuelve a comprobarlo.', 'error'));
      return;
    }
    const sending = checked;
    const mine = turn;
    goButton.disabled = true;
    checkButton.disabled = true;
    result.textContent = 'Publicando…';
    try {
      const { changed, branch, published } = await sendPublish(client(), sending);
      if (published) onPublished(sending.input.draftId, published);
      setStatus(published ? `Publicado en el PR #${published.number}.` : `No hay nada que publicar: main ya tiene este contenido.`);
      if (mine !== turn) return;
      result.replaceChildren(changed ? `Subido a la rama ${branch}. ` : published ? `La rama ${branch} ya tenía este contenido. ` : 'main ya tiene este contenido.');
      if (published) {
        const link = document.createElement('a');
        link.href = published.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = `PR #${published.number}`;
        result.append(link, ': revisa la vista previa de Azure y haz merge para publicarlo. Si sigues editando, vuelve a publicar: se actualizará el mismo PR o, si ya está mergeado, se abrirá otro.');
      }
      planBox.hidden = true;
      checked = null;
    } catch (err) {
      const text = `No se ha podido publicar: ${explain(err)}`;
      if (mine === turn) result.textContent = text;
      else setStatus(text, 'error');
    } finally {
      goButton.disabled = false;
      checkButton.disabled = false;
    }
  }

  connectButton.addEventListener('click', () => void doConnect());
  tokenInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void doConnect();
    }
  });
  q('#disconnect').addEventListener('click', () => {
    disconnect();
    reset();
    render();
  });
  checkButton.addEventListener('click', () => void check());
  goButton.addEventListener('click', () => void publish());
  q('#repo-name').textContent = `${OWNER}/${REPO}`;

  return {
    toggle() {
      panel.hidden = !panel.hidden;
      if (panel.hidden) return;
      render();
      reset();
      if (isConnected()) void check();
      else tokenInput.focus();
    },
    hide() {
      panel.hidden = true;
      reset();
    },
  };
}
