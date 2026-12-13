// Docs & Privacy modal: per-sermon versions, PDF upload, Owner consent to index, and revoke.
// Extracted PDF text stays private until an Owner consents, and revoke deletes it for good.
import { h, field, mount, filePicker, openDialog, FOCUSABLE } from '../dom.js';
import { ApiError, describeError } from '../api.js';
import { SOURCE_LABELS, indexingStatus } from '../format.js';
import { canEdit, isOwner } from '../permissions.js';
import { confirmDialog, dialogFooter, formErrorBox } from './dialogs.js';
import { notice } from './panel.js';

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const HAS_FILE = ['awaiting_consent', 'queued', 'indexed', 'failed'];
const REVOCABLE = ['awaiting_consent', 'queued', 'indexed', 'failed'];

const STATE_NOTES = {
  not_indexed: 'Not searchable.',
  awaiting_consent: 'The text was read from the PDF and is held privately. It is not searchable until an Owner consents.',
  queued: 'Consent was given and indexing is in progress.',
  indexed: 'Searchable by everyone in this workspace.',
  failed: 'The file is stored, but its text could not be read or indexed, so it cannot be searched.',
  revoked: 'Access was revoked. The text has been removed from search and cannot be indexed again.'
};
const FAILURE_TEXT = {
  unreadable: 'That PDF could not be read.',
  no_text: 'That PDF has no text to read. A scan or an image-only file cannot be searched.',
  text_too_large: 'That PDF has too much text to index.',
  storage: 'The text could not be stored. Try a new version.'
};

/** Local checks for a quick, friendly message. The server remains the authority on type and size. */
export function pdfProblem(file) {
  if (!file) return 'Choose a PDF file first.';
  const named = /\.pdf$/i.test(file.name || '');
  if (file.type ? file.type !== 'application/pdf' : !named) return 'That file is not a PDF.';
  if (file.size > MAX_PDF_BYTES) return 'That PDF is over 10 MB.';
  if (file.size === 0) return 'That file is empty.';
  return null;
}

function uploadResultText(result) {
  if (result?.indexing_state === 'failed') return `Stored, but not searchable. ${FAILURE_TEXT[result.reason] || 'Its text could not be read.'}`;
  return 'PDF uploaded. Its text is held privately until an Owner consents.';
}

/**
 * Check the chosen file locally, then run `work(file)` with the button disabled. A failure is shown
 * under the button. Nothing is sent when the local check fails.
 */
async function guardedUpload({ input, button, message, work }) {
  const file = input.files?.[0];
  const problem = pdfProblem(file);
  mount(message, problem && notice(problem));
  if (problem) return;
  const hadFocus = document.activeElement === button;
  button.setAttribute('disabled', '');
  try { await work(file, { hadFocus }); } finally {
    button.removeAttribute('disabled');
    if (hadFocus && button.isConnected !== false && (!document.activeElement || document.activeElement === document.body)) button.focus();
  }
}

/** File picker + button. `send(file)` performs the upload and returns the API result. */
export function uploader({ label, buttonLabel, send, onDone, toast }) {
  const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', 'aria-label': label });
  const message = h('div', { class: 'upload-message' });
  const button = h('button', { type: 'button', class: 'btn', 'data-action': 'upload' }, buttonLabel);
  button.addEventListener('click', () => guardedUpload({
    input, button, message,
    work: async (file, info) => {
      try { toast(uploadResultText(await send(file))); await onDone(info); }
      catch (error) { mount(message, notice(describeError(error))); }
    }
  }));
  return h('div', { class: 'uploader' }, filePicker(input, { prompt: 'Choose a PDF' }).node, button, message);
}

export function consentDialog({ client, sermon, version, onDone }) {
  return confirmDialog({
    title: 'Let this PDF be searched?',
    body: [
      `Everyone in this workspace will be able to find text from “${version.label}” in search. Only you, as an Owner, can allow this.`,
      'You can revoke it later. Revoking deletes the extracted text and cannot be undone.'
    ],
    confirmLabel: 'Allow search', onDone, save: () => client.consentToIndex(sermon.id, version.id)
  });
}

export function revokeDialog({ client, sermon, version, onDone }) {
  return confirmDialog({
    title: 'Revoke access and delete the text?',
    body: [
      `Search and download of “${version.label}” stop immediately, and its extracted text is deleted.`,
      'This is final: this version can never be searched again. To use the file again, add it as a new version.'
    ],
    confirmLabel: 'Revoke and delete text', danger: true, onDone, save: () => client.revokeIndexing(sermon.id, version.id)
  });
}

export function versionCard(version, { client, role, toast }, sermon, reload) {
  const status = indexingStatus(version.indexing_state);
  const isPdf = version.source_type === 'pdf';
  const refresh = message => async () => { toast(message); await reload(); };
  const owner = isOwner(role);
  const rowButtons = [
    isPdf && HAS_FILE.includes(version.indexing_state)
      ? h('a', { class: 'btn', href: client.pdfHref(sermon.id, version.id), download: '', 'data-action': 'download' }, 'Download PDF') : null,
    version.indexing_state === 'awaiting_consent' && owner
      ? h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'consent', onclick: () => consentDialog({ client, sermon, version, onDone: refresh('Search allowed for this version.') }) }, 'Allow search…') : null,
    REVOCABLE.includes(version.indexing_state) && owner
      ? h('button', { type: 'button', class: 'btn', 'data-action': 'revoke', onclick: () => revokeDialog({ client, sermon, version, onDone: refresh('Access revoked and text deleted.') }) }, 'Revoke…') : null
  ].filter(Boolean);

  return h('li', { class: 'version-card', 'data-state': version.indexing_state, 'data-version-id': version.id },
    h('div', { class: 'version-head' },
      h('strong', { class: 'version-name' }, version.label),
      h('span', { class: `pill pill-${status.tone}` }, status.label)),
    h('p', { class: 'version-meta muted' }, SOURCE_LABELS[version.source_type] || 'Source'),
    h('p', { class: version.indexing_state === 'failed' ? 'version-note bad' : 'version-note' }, STATE_NOTES[version.indexing_state] || ''),
    rowButtons.length ? h('div', { class: 'row-actions version-actions' }, ...rowButtons) : null,
    version.indexing_state === 'awaiting_consent' && !owner ? h('p', { class: 'hint' }, 'Waiting for an Owner to decide.') : null,
    isPdf && version.indexing_state === 'not_indexed' && canEdit(role)
      ? uploader({
        label: `PDF file for ${version.label}`, buttonLabel: 'Upload PDF', toast,
        onDone: ({ hadFocus } = {}) => reload(hadFocus ? { focusTarget: { versionId: version.id, action: 'download' } } : undefined),
        send: file => client.uploadPdf(sermon.id, version.id, file)
      }) : null);
}

export function addPdfForm({ client, sermon, toast, onCancel, onAdded }) {
  const pdf = field({
    label: 'PDF file', name: 'pdf', type: 'file', required: true, prompt: 'Choose a PDF',
    hint: 'PDF only, up to 10 MB.'
  });
  pdf.control.setAttribute('accept', 'application/pdf,.pdf');
  const label = field({
    label: 'Version name', name: 'label', required: true, maxlength: 120,
    value: 'Printed notes', hint: 'For example Printed notes or Final script.'
  });
  // Choosing a file clears any earlier submit error (or reports a bad file right away) so filePicker reveals the chip.
  pdf.control.addEventListener('change', () => {
    const chosen = pdf.control.files?.[0] || null;
    pdf.setError(chosen ? (pdfProblem(chosen) || '') : '');
  });
  label.control.addEventListener('input', () => label.setError(''));
  const formError = formErrorBox();
  const status = h('span', { class: 'form-status', role: 'status', 'data-form-status': '' });
  const cancel = h('button', { type: 'button', class: 'btn btn-quiet', 'data-action': 'cancel-add-pdf', onclick: () => onCancel() }, 'Cancel');
  const submit = h('button', { type: 'submit', class: 'btn btn-primary', 'data-action': 'add-pdf' }, 'Add version');
  const form = h('form', { class: 'docs-add-form', novalidate: true },
    h('p', { class: 'dialog-intro' }, 'The new version stays out of search until its owner agrees.'),
    pdf.wrapper,
    label.wrapper,
    dialogFooter(formError, h('div', { class: 'dialog-actions' }, status, cancel, submit)));

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.getAttribute('aria-busy') === 'true') return;
    pdf.setError('');
    label.setError('');
    formError.textContent = '';
    formError.setAttribute('hidden', '');

    const file = pdf.control.files?.[0] || null;
    const problem = pdfProblem(file);
    if (problem) { pdf.setError(problem); pdf.control.focus(); return; }
    if (!label.control.value.trim()) { label.setError('Enter a version name.'); label.control.focus(); return; }

    form.setAttribute('aria-busy', 'true');
    submit.setAttribute('disabled', '');
    cancel.setAttribute('disabled', '');
    status.textContent = 'Saving…';

    let created = null;
    try {
      created = await client.createVersion(sermon.id, { label: label.control.value, source_type: 'pdf' });
      const uploaded = await client.uploadPdf(sermon.id, created.id, file);
      form.removeAttribute('aria-busy');
      toast(uploadResultText(uploaded));
      await onAdded({ partialNotice: '' });
    } catch (error) {
      if (created) {
        await onAdded({
          partialNotice: `The version was created, but the file did not upload. ${describeError(error)} Use Upload PDF on it to try again.`
        });
        return;
      }
      status.textContent = '';
      form.removeAttribute('aria-busy');
      submit.removeAttribute('disabled');
      cancel.removeAttribute('disabled');
      if (error instanceof ApiError && (error.field === 'label' || error.code === 'label_in_use')) {
        label.setError(describeError(error));
        label.control.focus();
      } else {
        formError.textContent = describeError(error);
        formError.removeAttribute('hidden');
        formError.focus?.();
      }
    }
  });

  return { form, focusTarget: pdf.control };
}

const isInside = (container, node) => {
  if (typeof container.contains === 'function') return container.contains(node);
  for (let cur = node; cur; cur = cur.parent || cur.parentNode) if (cur === container) return true;
  return false;
};

/** Remember which control inside the modal holds focus before replacing the modal body. */
function captureModalFocus(dialog) {
  const active = document.activeElement;
  if (!active || !isInside(dialog, active)) return null;
  const card = active.closest?.('[data-version-id]');
  return {
    versionId: card?.getAttribute('data-version-id') || null,
    action: active.getAttribute('data-action') || null
  };
}

function restoreModalFocus(dialog, saved, fallbackSelector) {
  if (!dialog.open) return;
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected !== false && isInside(dialog, active)) return;
  const shown = el => (el && !el.closest?.('[hidden]') ? el : null);
  let target = null;
  const card = saved?.versionId ? dialog.querySelector(`[data-version-id="${saved.versionId}"]`) : null;
  if (card && saved?.action) target = shown(card.querySelector(`[data-action="${saved.action}"]`));
  if (!target && card) target = [...card.querySelectorAll('.btn')].find(shown) || null;
  if (!target && !saved?.versionId && saved?.action) target = shown(dialog.querySelector(`[data-action="${saved.action}"]`));
  if (!target && fallbackSelector) target = shown(dialog.querySelector(fallbackSelector));
  (target || dialog.querySelector(FOCUSABLE))?.focus();
}

/**
 * Open the Documents and privacy modal for `sermon`. Refreshes both the modal and the sermon detail behind it
 * after any upload, consent, or revoke.
 */
export function docsPrivacyDialog({ client, sermon: initialSermon, role, toast, onChanged }) {
  let sermon = initialSermon;
  let refreshError = '';
  let partialNotice = '';
  let mode = 'list';
  let generation = 0;

  const body = h('div', { class: 'docs-modal' });
  const opened = openDialog({ title: 'Documents and privacy', body, name: 'docs-privacy' });
  const titleNode = opened.dialog.querySelector('.dialog-head')?.querySelector('h2');
  const setTitle = text => { if (titleNode) titleNode.textContent = text; };

  function renderList({ focusSelector = null, focusTarget = null } = {}) {
    mode = 'list';
    setTitle('Documents and privacy');
    const saved = focusTarget || (focusSelector ? null : captureModalFocus(opened.dialog));
    const versions = sermon.versions || [];
    const editable = canEdit(role);
    const addBtn = editable
      ? h('button', {
        type: 'button', class: 'btn btn-sm', 'data-action': 'open-add-pdf',
        onclick: () => renderAdd()
      }, 'Add PDF version')
      : null;

    const nodes = [
      h('p', { class: 'dialog-intro' }, `${sermon.title} · files stay in this workspace. A version is searchable only after its owner agrees.`),
      refreshError ? h('div', { class: 'inline-error', role: 'alert' },
        h('p', null, refreshError),
        h('button', { type: 'button', class: 'btn', 'data-action': 'retry-docs', onclick: () => reload() }, 'Try again')) : null,
      partialNotice ? notice(partialNotice) : null,
      h('div', { class: 'section-row' },
        h('h3', { class: 'sub-heading' }, 'Versions ', h('span', { class: 'count' }, `(${versions.length})`)),
        addBtn),
      versions.length
        ? h('ul', { class: 'versions' }, ...versions.map(version => versionCard(version, { client, role, toast }, sermon, reload)))
        : h('p', { class: 'muted' }, 'This sermon has no versions yet.'),
      !editable ? h('p', { class: 'hint' }, 'You have view-only access, so you can see these documents but not change them.') : null,
      h('div', { class: 'dialog-footer' },
        h('div', { class: 'dialog-actions' },
          h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'done', onclick: () => opened.close() }, 'Done')))
    ];

    mount(body, ...nodes);
    restoreModalFocus(opened.dialog, saved, focusSelector || '[data-action="done"]');
  }

  function renderAdd() {
    mode = 'add';
    partialNotice = '';
    setTitle('Add PDF version');
    const add = addPdfForm({
      client, sermon, toast,
      onCancel: () => renderList({ focusSelector: '[data-action="open-add-pdf"]' }),
      onAdded: async ({ partialNotice: msg }) => {
        partialNotice = msg || '';
        await reload({ forceList: true, keepNotice: true, focusSelector: '[data-action="open-add-pdf"]' });
      }
    });
    mount(body, add.form);
    add.focusTarget?.focus();
  }

  async function reload({ forceList = false, keepNotice = false, focusSelector = null, focusTarget = null } = {}) {
    const mine = ++generation;
    refreshError = '';
    if (!keepNotice) partialNotice = '';
    try {
      const fresh = await client.getSermon(sermon.id);
      if (mine !== generation) return;
      sermon = fresh;
      await onChanged?.(fresh);
      if (opened.dialog.open && (forceList || mode === 'list')) {
        renderList({ focusSelector, focusTarget });
      }
    } catch (error) {
      if (mine !== generation) return;
      refreshError = `Versions could not be reloaded. ${describeError(error)}`;
      if (opened.dialog.open && (forceList || mode === 'list')) renderList({ focusSelector, focusTarget });
    }
  }

  renderList({ focusSelector: '[data-action="close-dialog"]' });
  return opened;
}
