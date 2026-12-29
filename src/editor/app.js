// @ts-check
/**
 * Entry point of the editor page.
 *
 * Start a new post, open one from a local copy of the blog or pick up a
 * draft, and edit it with the keyboard and the toolbar. The Markdown panel
 * shows, live, what would be written.
 *
 * Every change is saved as a draft in this browser (IndexedDB) a moment
 * later, images included (storage/draft-saver.js). Switching posts saves
 * first, and asks if that is not possible. Closing the tab with something
 * unsaved starts a save and makes the browser ask before leaving.
 * "Publicar…" sends the post to a branch of the blog repository and opens a
 * pull request (publish-panel.js).
 *
 * To open a post, the user picks its .md file and, optionally, its images in
 * the same dialog. Images are shown through blob: URLs.
 */

import { parseMarkdown } from '../markdown/parse.js';
import { serializeMarkdown } from '../markdown/serialize.js';
import { imageFile, metaEdit, metaOf, newPost, referencedImages, takenImageNames, updateMeta, validatePost } from '../hugo/post.js';
import { imageName, toWebp } from '../media/webp.js';
import { adoptMerged, canForget, describeWhen, fromDraft, publishState, toDraft, worthSaving } from '../storage/draft.js';
import { draftFileName, draftFromFile, draftToFile } from '../storage/draft-file.js';
import { createDraftSaver } from '../storage/draft-saver.js';
import { client, isConnected } from '../github/connection.js';
import { deleteDraft, getDraft, listDrafts, saveDraft, updateDraft } from '../storage/drafts.js';
import { createOpenDrafts } from '../storage/open-drafts.js';
import { keepStorage } from '../storage/persistence.js';
import { createEditor } from './editor.js';
import { createMetaForm } from './meta-form.js';
import { findMerged } from './publish-flow.js';
import { createPublishPanel } from './publish-panel.js';
import { createToolbar } from './toolbar.js';

/**
 * @typedef {import('../model/document.js').Doc} Doc
 * @typedef {import('../storage/draft.js').Draft} Draft
 * @typedef {import('../storage/draft.js').Session} Session
 * @typedef {{ blob: Blob, isNew: boolean, url: string }} PostImage
 *   isNew: added in the editor, to upload with the post
 */

/** @param {string} id */
const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
/** @param {unknown} err */
const message = (err) => (err instanceof Error ? err.message : String(err));

const openInput = /** @type {HTMLInputElement} */ (byId('open'));
const status = byId('status');
const saveError = byId('save-error');
const empty = byId('empty');
const surface = byId('editor');
const sourcePanel = byId('source-panel');
const sourceView = byId('source');
const draftsButton = byId('drafts');
const draftsPanel = byId('drafts-panel');
const draftsList = byId('drafts-list');
const draftsAtRisk = byId('drafts-at-risk');

/** The images of the post being edited, by file name. */
let images = /** @type {Map<string, PostImage>} */ (new Map());
/** What the open post looked like on disk, or null for a new post. */
let opened = /** @type {{ name: string, source: string } | null} */ (null);
let dirty = false;
/** Language of a new post (an opened one keeps the folder it came from). */
let lang = 'es';
/** The slug of an opened post, or of one whose pull request is merged: published, so it must not change. */
let publishedSlug = /** @type {string | null} */ (null);
/** Whether slug and translationKey still follow the title (new posts only). */
let follow = { slugFollowsTitle: true, keyFollowsSlug: true };
/** The pull request this post was last published to. */
let published = /** @type {import('../storage/draft.js').Published | null} */ (null);

/** Saves the open post to its draft. */
const saver = createDraftSaver({
  store: { save: saveDraft, remove: deleteDraft },
  read: currentSession,
  onState: onSaveState,
});
/** Which drafts are open in other tabs. */
const openDrafts = createOpenDrafts();
/** Grows every time a post is opened, to know if it is still the same one after waiting for something. */
let postTurn = 0;

/** Something to read (what a paste could not keep, a draft open in two tabs...): stays in the status line until the next change. */
let notice = /** @type {string | null} */ (null);

const toolbar = createToolbar(document, () => editor, setStatus);
const editor = createEditor(surface, {
  imageUrl: (src) => images.get(imageFile(src))?.url,
  onChange: (doc) => {
    notice = null;
    dirty = opened ? serializeMarkdown(doc) !== opened.source : true;
    saver.changed();
    refresh();
  },
  onSelectionChange: (state) => toolbar.update(state),
  onLinkRequest: () => toolbar.openLink(),
  onImages: (files, at) => {
    addImages(files, at).catch((err) => setStatus(`No se ha podido añadir la imagen: ${message(err)}`, 'error'));
  },
  onNotice: showNotice,
});

const metaForm = createMetaForm(document, {
  onEdit(field, value) {
    // Typing a slug or key by hand stops it following; emptying it resumes.
    if (field === 'slug') follow.slugFollowsTitle = value === '';
    if (field === 'translationKey') follow.keyFollowsSlug = value === '';
    const changes = metaEdit(field, value, follow);
    if (publishedSlug !== null) {
      delete changes.slug;
      delete changes.translationKey;
    }
    editor.transform((doc) => updateMeta(doc, changes), `meta:${field}`);
  },
  onLang(value) {
    lang = value;
    saver.changed();
    refresh();
  },
});

/** @param {string} text @param {'info' | 'error'} [kind] */
function setStatus(text, kind = 'info') {
  status.textContent = text;
  status.dataset.kind = kind;
}

/** @param {string} text */
function showNotice(text) {
  notice = text;
  setStatus(text, 'error');
}

let pendingSource = 0;
function refresh() {
  const doc = editor.getDocument();
  const parts = [opened ? opened.name : 'Post nuevo', `${doc.blocks.length} ${doc.blocks.length === 1 ? 'bloque' : 'bloques'}`];
  const raw = doc.blocks.filter((b) => b.type === 'raw').length;
  if (raw) parts.push(`${raw} sin editar`);
  if (opened) parts.push(dirty ? 'con cambios' : 'sin cambios');
  const missing = referencedImages(doc).filter((img) => !images.has(imageFile(img.src))).length;
  if (missing) parts.push(`${missing} ${missing === 1 ? 'imagen sin cargar' : 'imágenes sin cargar'}`);
  const save = saver.state();
  if (save.error !== null) parts.push('borrador sin guardar');
  else if (save.pending) parts.push('guardando borrador…');
  else if (save.savedAt) parts.push(`borrador guardado ${describeWhen(save.savedAt)}`);
  if (save.copy) parts.push('guardado aparte: el borrador ha cambiado en otra pestaña');
  // On its own line, so that no other message hides it.
  saveError.hidden = save.error === null;
  saveError.textContent = save.error === null ? '' : `No se ha podido guardar el borrador: ${message(save.error)} (se reintentará con el próximo cambio)`;
  if (notice) setStatus(notice, 'error');
  else setStatus(parts.join(' · '));
  metaForm.sync(metaOf(doc), validatePost(doc, { images: [...images.keys()], publishedSlug: publishedSlug ?? undefined, newPostLang: opened ? undefined : lang }), lang);

  // Serializing the whole post on every key is cheap, but not needed more
  // than a few times per second.
  clearTimeout(pendingSource);
  pendingSource = window.setTimeout(() => {
    sourceView.textContent = serializeMarkdown(editor.getDocument());
  }, 150);
}

// Drafts

/** @param {string} id @returns {Session} */
function currentSession(id) {
  return {
    id,
    doc: editor.getDocument(),
    lang,
    opened,
    publishedSlug,
    follow: { ...follow },
    images: [...images].map(([name, img]) => ({ name, blob: img.blob, isNew: img.isNew })),
    published,
  };
}

/** A save ended, well or badly. */
function onSaveState() {
  // Saved apart from another tab: this tab now has another draft open.
  const { id, stored } = saver.state();
  if (id) openDrafts.hold(id);
  if (stored) protectDrafts();
  refresh();
  if (!draftsPanel.hidden) void showDrafts({ cleanup: false });
}

let protecting = false;
/**
 * Once there is a draft to lose, asks the browser to keep it. Nothing waits
 * for the answer: Firefox asks the user, who may take a while.
 */
function protectDrafts() {
  if (protecting) return;
  protecting = true;
  void keepStorage().then((kept) => {
    draftsAtRisk.hidden = kept;
  });
}

/**
 * Switches to another post. The current one is saved first; if that fails,
 * the user decides.
 * @param {Session} session
 * @param {string | null} updatedAt of the session's stored draft, null if it has none
 * @returns {Promise<boolean>} false if the user stays in the current post
 */
async function startSession(session, updatedAt) {
  const elsewhere = updatedAt !== null && (await openDrafts.elsewhere(session.id));
  // Nothing may wait between this and the switch: what is typed meanwhile would be lost.
  if (!(await saver.flush())) {
    const reason = message(saver.state().error);
    if (!window.confirm(`No se ha podido guardar el borrador del post abierto (${reason}).\n\nSi cambias de post, se pierde lo que no se ha guardado. ¿Cambiar de todas formas?`)) return false;
  }
  postTurn++;
  for (const img of images.values()) URL.revokeObjectURL(img.url);
  images = new Map(session.images.map((img) => [img.name, { blob: img.blob, isNew: img.isNew, url: URL.createObjectURL(img.blob) }]));
  opened = session.opened;
  lang = session.lang;
  publishedSlug = session.publishedSlug;
  follow = { ...session.follow };
  published = session.published ?? null;
  saver.open(session.id, updatedAt);
  openDrafts.hold(session.id);
  notice = elsewhere ? 'Este borrador también está abierto en otra pestaña. Si lo cambias en las dos, se guardará en dos borradores.' : null;
  editor.setDocument(session.doc);
  const doc = editor.getDocument();
  dirty = opened ? serializeMarkdown(doc) !== opened.source : worthSaving({ ...session, doc });
  empty.hidden = true;
  draftsPanel.hidden = true;
  publishPanel.hide();
  publishButton.hidden = false;
  metaForm.show(opened || publishedSlug !== null ? 'published' : 'new');
  surface.hidden = false;
  sourcePanel.hidden = false;
  toolbar.show(true);
  refresh();
  return true;
}

/**
 * @param {{ cleanup?: boolean }} [opts] cleanup: with GitHub connected, drop
 *   the drafts whose pull request is merged (canForget)
 */
async function showDrafts({ cleanup = true } = {}) {
  let drafts;
  try {
    drafts = await listDrafts();
  } catch (err) {
    setStatus(`No se pueden leer los borradores: ${message(err)}`, 'error');
    return;
  }
  if (cleanup && isConnected()) void forgetMerged(drafts);
  draftsList.replaceChildren(...drafts.map(draftItem));
  if (!drafts.length) {
    const li = document.createElement('li');
    li.className = 'hint';
    li.textContent = 'No hay borradores.';
    draftsList.append(li);
  }
  draftsPanel.hidden = false;
}

/**
 * Deletes the drafts whose pull request was merged and that have not changed
 * since. The open post is left alone.
 * @param {Draft[]} drafts
 */
async function forgetMerged(drafts) {
  let forgotten = 0;
  for (const draft of drafts) {
    if (saver.owns(draft.id) || publishState(draft) !== 'published' || !draft.published) continue;
    try {
      const pr = await client().getPullRequest(draft.published.number);
      if (pr && canForget(draft, pr) && !(await openDrafts.elsewhere(draft.id)) && !saver.owns(draft.id)) {
        if (await deleteDraft(draft.id, draft.updatedAt)) forgotten++;
      }
    } catch {
      // Offline or no access: try again next time.
    }
  }
  if (!forgotten) return;
  setStatus(`${forgotten === 1 ? 'Se ha borrado 1 borrador' : `Se han borrado ${forgotten} borradores`} de posts ya publicados (PR mergeado).`);
  if (!draftsPanel.hidden) await showDrafts({ cleanup: false });
}

/** @param {Draft} draft */
function draftItem(draft) {
  const isOpen = draft.id === saver.state().id;
  const li = document.createElement('li');
  const info = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = draft.title.trim() || '(sin título)';
  const detail = document.createElement('span');
  detail.className = 'hint';
  const kind = draft.opened ? `cambios en ${draft.publishedSlug ?? draft.opened.name}` : 'post nuevo';
  const state = publishState(draft);
  const pr = draft.published ? ` · ${state === 'changed' ? `cambios sin publicar después del PR #${draft.published.number}` : `publicado en el PR #${draft.published.number}`}` : '';
  const count = draft.images.filter((i) => i.isNew).length;
  detail.textContent = ` · ${kind} · ${describeWhen(draft.updatedAt)}${count ? ` · ${count} ${count === 1 ? 'imagen nueva' : 'imágenes nuevas'}` : ''}${pr}${isOpen ? ' · abierto' : ''}`;
  info.append(title, detail);

  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.className = 'button';
  openButton.textContent = 'Abrir';
  openButton.disabled = isOpen;
  openButton.addEventListener('click', () => {
    openDraft(draft.id).catch((err) => setStatus(`No se ha podido abrir el borrador: ${message(err)}`, 'error'));
  });

  const downloadButton = document.createElement('button');
  downloadButton.type = 'button';
  downloadButton.className = 'button';
  downloadButton.textContent = 'Descargar';
  downloadButton.addEventListener('click', () => {
    downloadDraft(draft.id).catch((err) => setStatus(`No se ha podido descargar el borrador: ${message(err)}`, 'error'));
  });

  const removeButton = document.createElement('button');
  removeButton.type = 'button';
  removeButton.className = 'button';
  removeButton.textContent = 'Borrar';
  // Two clicks instead of a confirm() dialog.
  removeButton.addEventListener('click', async () => {
    if (removeButton.dataset.armed !== 'true') {
      removeButton.dataset.armed = 'true';
      removeButton.textContent = '¿Seguro? Pulsa otra vez';
      return;
    }
    try {
      if (await openDrafts.elsewhere(draft.id)) {
        showNotice('Este borrador está abierto en otra pestaña: ciérrala antes de borrarlo.');
        return;
      }
      const removed = await (draft.id === saver.state().id ? saver.discard() : deleteDraft(draft.id, draft.updatedAt));
      refresh();
      await showDrafts({ cleanup: false });
      if (!removed) showNotice('No se ha borrado: el borrador ha cambiado en otra pestaña. La lista ya está al día.');
    } catch (err) {
      setStatus(`No se ha podido borrar el borrador: ${message(err)}`, 'error');
    }
  });

  li.append(info, openButton, downloadButton, removeButton);
  return li;
}

/**
 * Opens a draft as it is stored now: the list may be older than the last
 * change made in another tab.
 * @param {string} id
 */
async function openDraft(id) {
  const draft = await getDraft(id);
  if (draft) {
    if (await startSession(fromDraft(draft), draft.updatedAt)) void followMerged();
    return;
  }
  await draftIsGone();
}

/** The list showed a draft that another tab has deleted. */
async function draftIsGone() {
  await showDrafts({ cleanup: false });
  showNotice('Ese borrador ya no existe: se ha borrado en otra pestaña.');
}

/**
 * Downloads a copy of a draft. The open one is taken from the page, not from
 * the browser's storage: it is up to date even if it cannot be saved.
 * @param {string} id
 */
async function downloadDraft(id) {
  const open = saver.state();
  // Its date is the one of its last change, not the one of the download.
  const changedAt = open.savedAt && !open.pending ? new Date(open.savedAt) : new Date();
  const draft = id === open.id ? toDraft(currentSession(id), changedAt) : await getDraft(id);
  if (!draft) {
    await draftIsGone();
    return;
  }
  const url = URL.createObjectURL(await draftToFile(draft));
  const link = document.createElement('a');
  link.href = url;
  link.download = draftFileName(draft);
  link.click();
  // The download reads the URL after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  setStatus(`Copia descargada: ${link.download}`);
}

/**
 * Adds downloaded drafts to the list. Each one is a new draft: loading a copy
 * never changes the drafts that are already here, nor the open post.
 * @param {File[]} files
 */
async function loadDrafts(files) {
  const failed = [];
  for (const file of files) {
    try {
      const draft = await draftFromFile(file, crypto.randomUUID());
      await saveDraft(draft, null);
      protectDrafts();
    } catch (err) {
      failed.push(`${file.name}: ${message(err)}`);
    }
  }
  await showDrafts({ cleanup: false });
  if (failed.length) showNotice(`No se ha podido cargar ${failed.join(' · ')}`);
  else setStatus(files.length === 1 ? 'Copia cargada: está en Borradores.' : `${files.length} copias cargadas: están en Borradores.`);
}

const draftFileInput = /** @type {HTMLInputElement} */ (byId('draft-file'));
draftFileInput.addEventListener('change', () => {
  const files = [...(draftFileInput.files ?? [])];
  draftFileInput.value = '';
  if (files.length) void loadDrafts(files);
});

/**
 * The pull request of the open post is merged: from here on it is a
 * published post, with the version in main as its original.
 * @param {import('../storage/draft.js').Merged} merged
 */
function onMerged(merged) {
  const now = { doc: editor.getDocument(), lang, opened, publishedSlug, images: [...images].map(([name, img]) => ({ name, blob: img.blob, isNew: img.isNew })) };
  const next = adoptMerged(now, merged);
  if (!next) return;
  opened = next.opened;
  lang = next.lang;
  publishedSlug = next.publishedSlug;
  follow = { slugFollowsTitle: false, keyFollowsSlug: false };
  for (const { name, isNew } of next.images) {
    const img = images.get(name);
    if (img) img.isNew = isNew;
  }
  metaForm.show('published');
  const kept = notice;
  editor.fixMeta(next.fix); // onChange: saves the draft and refreshes the page
  if (kept) showNotice(kept);
  if (next.restored) showNotice(`El PR #${merged.number} de este post está mergeado: su slug (${merged.slug}), su translationKey y su idioma ya no se pueden cambiar, y vuelven a ser los publicados.`);
}

/** With GitHub connected, finds out if the draft just opened is already published. */
async function followMerged() {
  if (!isConnected() || !published) return;
  const turn = postTurn;
  const sent = published;
  try {
    const merged = await findMerged(client(), sent);
    if (merged && turn === postTurn && published === sent) onMerged(merged);
  } catch {
    // Offline or no access: it is looked at again when checking.
  }
}

const publishButton = byId('publish');
const publishPanel = createPublishPanel(document, {
  current: () => ({
    draftId: saver.state().id,
    published,
    doc: editor.getDocument(),
    lang,
    original: opened ? opened.source : null,
    images: [...images].filter(([, img]) => img.isNew).map(([name, img]) => ({ name, blob: img.blob })),
  }),
  beforeCheck: async () => {
    await saver.flush();
  },
  onMerged,
  setStatus,
  onPublished(id, sent) {
    // The draft remembers what was sent: the next time, that is what may be
    // replaced or deleted in the pull request; once merged, the draft can go
    // unless the post changes again (see canForget).
    if (saver.owns(id)) {
      published = sent;
      saver.changed();
      void saver.flush();
    } else if (id) {
      void recordInDraft(id, sent);
    }
  },
});

/**
 * Notes a pull request in the draft of a post that is no longer open: another
 * one was opened while it was being published.
 * @param {string} id
 * @param {import('../storage/draft.js').Published} sent
 */
async function recordInDraft(id, sent) {
  try {
    await updateDraft(id, (draft) => ({ ...draft, published: sent }));
    // It may have been opened again meanwhile, from a list without this.
    if (saver.owns(id)) {
      published = sent;
      saver.changed();
    }
    if (!draftsPanel.hidden) await showDrafts({ cleanup: false });
  } catch (err) {
    setStatus(`El PR #${sent.number} está abierto, pero no se ha podido anotar en su borrador: ${message(err)}`, 'error');
  }
}
publishButton.addEventListener('click', () => publishPanel.toggle());

draftsButton.addEventListener('click', () => {
  if (draftsPanel.hidden) void showDrafts();
  else draftsPanel.hidden = true;
});

// Images

/**
 * Converts images to WebP, names them after the post's slug (as the blog
 * does: hazme-casio.webp, wireguard-openwrt-2.webp) and inserts them.
 * @param {File[]} files
 * @param {import('../model/editing.js').Selection | null} at
 */
async function addImages(files, at) {
  const picked = files.filter((f) => f.type.startsWith('image/'));
  if (!picked.length) return;
  const turn = postTurn;
  /** @type {{ file: File, blob: Blob }[]} */
  const converted = [];
  for (const [i, file] of picked.entries()) {
    setStatus(`Convirtiendo ${file.name} a WebP${picked.length > 1 ? ` (${i + 1} de ${picked.length})` : ''}…`);
    const { bytes, width, height } = await toWebp(file);
    if (turn !== postTurn) {
      const names = picked.map((f) => f.name).join(', ');
      showNotice(`Has cambiado de post antes de terminar de convertir ${names}: no se ha añadido nada. Vuelve a ese post y repítelo.`);
      return;
    }
    converted.push({ file, blob: new Blob([bytes], { type: 'image/webp' }) });
    console.info(`${file.name}: ${width}x${height}, ${Math.round(bytes.length / 1024)} KB`);
  }
  // From here on nothing waits: the names cannot clash with images added meanwhile.
  const doc = editor.getDocument();
  const slug = String(metaOf(doc).slug ?? '');
  const taken = takenImageNames(doc, { loaded: [...images.keys()], original: opened?.source });
  const added = converted.map(({ file, blob }) => {
    const name = imageName(slug || file.name, taken);
    taken.push(name);
    images.set(name, { blob, isNew: true, url: URL.createObjectURL(blob) });
    return { src: name, alt: '' };
  });
  editor.insertImages(added, at);
  setStatus(`${added.length === 1 ? 'Imagen añadida' : `${added.length} imágenes añadidas`}: ${added.map((a) => a.src).join(', ')}. Escribe el texto alternativo.`);
}

const imageInput = /** @type {HTMLInputElement} */ (byId('image-input'));
imageInput.addEventListener('change', () => {
  const files = [...(imageInput.files ?? [])];
  imageInput.value = '';
  addImages(files, null).catch((err) => setStatus(`No se ha podido añadir la imagen: ${message(err)}`, 'error'));
});

// New and open

/** @param {File[]} files */
async function open(files) {
  const markdown = files.filter((f) => /\.(md|markdown)$/i.test(f.name));
  if (markdown.length !== 1) {
    setStatus('Elige un solo fichero .md y, si quieres verlas, sus imágenes.', 'error');
    return;
  }
  const [file] = markdown;
  const source = await file.text();
  const doc = parseMarkdown(source);
  const slug = String(metaOf(doc).slug ?? '') || null;
  const started = await startSession(
    {
      id: crypto.randomUUID(),
      doc,
      lang,
      opened: { name: file.name, source },
      publishedSlug: slug,
      follow: { slugFollowsTitle: false, keyFollowsSlug: false },
      images: files.filter((f) => f.type.startsWith('image/')).map((f) => ({ name: f.name, blob: f, isNew: false })),
    },
    null,
  );
  if (!started) return;
  if (dirty) {
    setStatus(`${file.name}: ATENCIÓN, este post no se guardaría idéntico aunque no lo toques.`, 'error');
  } else {
    // A draft of this same post (same original file) would be lost from sight otherwise.
    const earlier = (await listDrafts()).find((d) => d.opened?.source === source && !saver.owns(d.id));
    if (earlier) setStatus(`Tienes un borrador de este post de ${describeWhen(earlier.updatedAt)}: está en Borradores.`);
  }
  editor.focus();
}

openInput.addEventListener('change', () => {
  const files = [...(openInput.files ?? [])];
  openInput.value = '';
  open(files).catch((err) => setStatus(`No se ha podido abrir el post: ${message(err)}`, 'error'));
});

byId('new').addEventListener('click', () => {
  const session = {
    id: crypto.randomUUID(),
    doc: newPost({ lang, title: '' }),
    lang,
    opened: null,
    publishedSlug: null,
    follow: { slugFollowsTitle: true, keyFollowsSlug: true },
    images: [],
  };
  startSession(session, null)
    .then((started) => {
      if (started) byId('meta-title').focus();
    })
    .catch((err) => setStatus(message(err), 'error'));
});

window.addEventListener('beforeunload', (event) => {
  if (!saver.state().pending) return;
  void saver.flush();
  event.preventDefault();
});

// The start page lists the drafts, if there are any.
listDrafts()
  .then((drafts) => {
    if (!drafts.length) return;
    void showDrafts();
    protectDrafts();
  })
  .catch(() => {
    // Without IndexedDB (a private window in some browsers) the editor still works, without drafts.
  });
