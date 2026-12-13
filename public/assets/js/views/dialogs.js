// Dialogs for every write: unified Add preaching, Edit preaching, Edit sermon,
// Create/Edit location (with cover swatches and thumbnail upload), Merge location,
// New workspace, and Archive/Restore confirmation.
// Each shows server errors inline (plain language only) and disables its button while saving.
import { h, field, openDialog, uid } from '../dom.js';
import { describeError, ApiError } from '../api.js';
import { PRECISION_OPTIONS, plural } from '../format.js';
import { COVER_PALETTES, NO_LOCATION_ID, locationCover, validateThumbnailFile } from '../locations-model.js';
import {
  defaultPreachingDate, findNearExactMatch, formatNoteEntrySummary, newIdempotencyKey, parseGoogleDocInput,
  resolveInitialPlaceId, resolveNotesFeatures, validateDocxFile, validatePdfFile
} from '../add-preaching-model.js';
import { lineIcon, thumbnailSrc } from './covers.js';
import { placeCombobox, NEW_PLACE } from './place-combobox.js';
import { aliasTool, disclosure } from './place-tools.js';
import { createSermonPicker } from './sermon-picker.js';

export { validatePdfFile };

/** Thrown by a save() that has already shown its own inline message. */
export class Handled extends Error {}

export function setHidden(el, hidden) {
  if (hidden) el.setAttribute('hidden', ''); else el.removeAttribute('hidden');
}

export function actions(dialogApi, submitLabel, { danger = false, cancelFirst = false } = {}) {
  const submit = h('button', { type: 'submit', class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), 'data-action': 'submit' }, submitLabel);
  // For destructive confirmations the safe choice gets focus, so Enter cannot archive by accident.
  const cancel = h('button', { type: 'button', class: 'btn', 'data-autofocus': cancelFirst, 'data-action': 'cancel', onclick: () => dialogApi.close() }, 'Cancel');
  // The live region is in place before a save starts, so its "Saving…" text is announced when it appears.
  const status = h('span', { class: 'form-status', role: 'status', 'data-form-status': '' });
  return { submit, cancel, node: h('div', { class: 'dialog-actions' }, status, cancel, submit) };
}

/**
 * Keep a dialog's submit button off while its file field holds a file that cannot be sent (wrong type or too large),
 * so Save never looks available for a file the server would refuse. `check` returns a message, or '' for a usable file.
 * Returns { invalid(), set(message) }: set('') after something else clears the field.
 */
export function guardFile({ submit, control, setError, check, onInvalid, busy = () => false }) {
  let message = '';
  const apply = next => {
    message = next || '';
    setError(message);
    // While a save is running its button stays off whatever the field says.
    if (message || busy()) submit.setAttribute('disabled', ''); else submit.removeAttribute('disabled');
  };
  control.addEventListener('change', () => {
    apply(check(control.files?.[0] || null));
    if (message) onInvalid?.();
  });
  return { invalid: () => Boolean(message), set: apply };
}

/**
 * Wire a form: run `save`, map failures to inline messages, close on success. A dialog closed while the save
 * was running (only a route change can do that) gets `onClosedMidSave` once the save settles, never `onDone`.
 */
export function wireForm({ form, submit, formError, fields, save, dialog, onDone, onClosedMidSave, onError, blocked = () => false }) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.getAttribute('aria-busy') === 'true' || blocked()) return; // a save is already running: Enter must not send it twice
    formError.textContent = '';
    formError.setAttribute('hidden', '');
    Object.values(fields).forEach(f => f.setError(''));
    submit.setAttribute('disabled', '');
    form.setAttribute('aria-busy', 'true');
    // A short visible status beside the disabled button while the save is pending, also read out by a screen reader.
    const status = form.querySelector('[data-form-status]');
    if (status) status.textContent = 'Saving…';
    const closedMidSave = () => dialog.dialog?.open === false;
    try {
      await save();
      form.removeAttribute('aria-busy');
      if (closedMidSave()) { await onClosedMidSave?.(); return; }
      dialog.close();
      await onDone?.();
    } catch (error) {
      if (status) status.textContent = '';
      if (!blocked()) submit.removeAttribute('disabled');
      form.removeAttribute('aria-busy');
      if (closedMidSave()) { await onClosedMidSave?.(); return; }
      onError?.(error);
      if (error instanceof Handled) return;
      const named = error instanceof ApiError && error.field && fields[error.field];
      if (named) { named.setError(describeError(error)); named.control.focus(); }
      else { formError.textContent = describeError(error); formError.removeAttribute('hidden'); formError.focus?.(); }
      if (error instanceof ApiError && error.status === 401) formError.append(' ', h('a', { href: '/' }, 'Sign in'));
    }
  });
}

export const formErrorBox = () => h('p', { class: 'form-error', role: 'alert', tabindex: '-1', hidden: true });

/** The form-level message and the action row as one block, so on a phone they stay in view together (sticky footer). */
export const dialogFooter = (formError, actionsNode) => h('div', { class: 'dialog-footer' }, formError, actionsNode);

export function newDraftDialog({ client, onCreated }) {
  const title = field({ label: 'Title', name: 'title', required: true, maxlength: 200, autofocus: true, hint: 'Just a title is enough. You can add the rest later.' });
  const formError = formErrorBox();
  let created = null;
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Create draft');
  const form = h('form', { novalidate: true }, title.wrapper, dialogFooter(formError, node));
  const opened = openDialog({ title: 'New sermon draft', body: form, name: 'new-sermon' });
  dialogApi.close = opened.close;
  wireForm({
    form, submit, formError, fields: { title }, dialog: opened,
    save: async () => { created = await client.createSermon(title.control.value); },
    onDone: () => onCreated(created)
  });
  return opened;
}

/** Same limits as the server (POST /api/workspaces): 3 to 120 characters once trimmed. Returns a message, or '' when valid. */
export function workspaceNameError(value) {
  const length = String(value ?? '').trim().length;
  return length >= 3 && length <= 120 ? '' : 'The name must be 3 to 120 characters.';
}

/** Name field shared by the New workspace dialog and the empty-state form. */
export const workspaceNameField = ({ value = '', autofocus = false } = {}) =>
  field({ label: 'Workspace name', name: 'name', required: true, maxlength: 120, value, autofocus, hint: 'Between 3 and 120 characters.' });

/** `create(name)` POSTs the workspace and resolves the created one; `onCreated` runs after the dialog closes. */
export function newWorkspaceDialog({ create, onCreated }) {
  const name = workspaceNameField({ autofocus: true });
  const formError = formErrorBox();
  let created = null;
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Create workspace');
  const form = h('form', { novalidate: true }, name.wrapper, dialogFooter(formError, node));
  const opened = openDialog({ title: 'New workspace', body: form, name: 'new-workspace' });
  dialogApi.close = opened.close;
  wireForm({
    form, submit, formError, fields: { name }, dialog: opened,
    save: async () => {
      const message = workspaceNameError(name.control.value);
      if (message) { name.setError(message); name.control.focus(); throw new Handled(); }
      created = await create(name.control.value.trim());
    },
    onDone: () => onCreated(created)
  });
  return opened;
}

const splitLines = text => text.split(/\r?\n|;/).map(item => item.trim()).filter(Boolean);
const splitTags = text => text.split(',').map(item => item.trim()).filter(Boolean);

/**
 * The Delete group of the Edit sermon window (a collapsed disclosure, like the place tools): one red button reveals an
 * inline confirmation that names the sermon, with Cancel focused so Enter cannot delete by accident. Delete is a soft
 * delete: the sermon moves to Trash and can be restored from Settings. `getForm` returns the window's form, which is
 * marked busy while the delete runs so Escape and a second submit wait.
 */
function deleteTool({ client, sermon, getForm, close, isClosed, onDeleted, onBusy }) {
  const error = h('p', { class: 'form-error', role: 'alert', tabindex: '-1', hidden: true, 'data-delete-error': '' });
  const ask = h('button', { type: 'button', class: 'btn btn-danger btn-touch', 'data-action': 'delete-sermon', onclick: () => reveal(true) }, 'Delete sermon');
  const cancel = h('button', { type: 'button', class: 'btn btn-touch', 'data-action': 'cancel-delete', onclick: () => reveal(false) }, 'Keep sermon');
  const confirm = h('button', { type: 'button', class: 'btn btn-danger btn-touch', 'data-action': 'confirm-delete', onclick: () => run() }, 'Delete sermon');
  const status = h('span', { class: 'form-status', role: 'status' });
  const confirmBox = h('div', { class: 'delete-confirm', role: 'group', 'aria-label': 'Confirm delete', hidden: true, 'data-delete-confirm': '' },
    h('p', null, `Delete “${sermon.title}”? It moves to Trash. Its preachings, versions and tags are kept.`),
    error,
    h('div', { class: 'dialog-actions' }, status, cancel, confirm));
  function reveal(open) {
    error.setAttribute('hidden', '');
    if (open) { confirmBox.removeAttribute('hidden'); ask.setAttribute('hidden', ''); cancel.focus(); }
    else { confirmBox.setAttribute('hidden', ''); ask.removeAttribute('hidden'); ask.focus(); }
  }
  async function run() {
    const form = getForm();
    if (form.getAttribute('aria-busy') === 'true') return; // a save or a delete is already running
    form.setAttribute('aria-busy', 'true');
    onBusy(true);
    [cancel, confirm].forEach(button => button.setAttribute('disabled', ''));
    error.setAttribute('hidden', '');
    status.textContent = 'Deleting…';
    try {
      await client.deleteSermon(sermon.id);
    } catch (failure) {
      status.textContent = '';
      form.removeAttribute('aria-busy');
      onBusy(false);
      [cancel, confirm].forEach(button => button.removeAttribute('disabled'));
      error.textContent = describeError(failure);
      error.removeAttribute('hidden');
      error.focus();
      return;
    }
    form.removeAttribute('aria-busy');
    // A route change can close the window while the request runs. The sermon is deleted either way, but the page the
    // person went to must not be replaced, so the handler is told.
    const closed = isClosed();
    if (!closed) close();
    await onDeleted({ closed });
  }
  return [
    h('p', { class: 'hint' }, 'You can restore this sermon from Settings, Trash.'),
    ask, confirmBox
  ];
}

export function editSermonDialog({ client, sermon, onSaved, onDeleted = null }) {
  const fields = {
    title: field({ label: 'Title', name: 'title', value: sermon.title, required: true, maxlength: 200, autofocus: true }),
    series_name: field({ label: 'Series', name: 'series_name', value: sermon.series_name || '', maxlength: 200 }),
    scripture_references: field({ label: 'Scripture references', name: 'scripture_references', multiline: true, rows: 3, value: (sermon.scripture_references || []).join('\n'), hint: 'One per line, for example John 3:16–21.' }),
    tags: field({ label: 'Tags', name: 'tags', value: (sermon.tags || []).join(', '), hint: 'Separate with commas.' }),
    description: field({ label: 'Description', name: 'description', multiline: true, rows: 5, value: sermon.description || '' })
  };
  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Save changes');
  let deleting = false;
  const form = h('form', { novalidate: true },
    h('p', { class: 'hint' }, 'Changes apply to this sermon across all locations.'),
    ...Object.values(fields).map(f => f.wrapper),
    onDeleted ? disclosure({
      name: 'delete', title: 'Delete this sermon',
      children: deleteTool({
        client, sermon, onDeleted, close: () => dialogApi.close(), isClosed: () => opened.dialog?.open === false, getForm: () => form,
        onBusy: on => { deleting = on; if (on) submit.setAttribute('disabled', ''); else submit.removeAttribute('disabled'); }
      })
    }) : null,
    dialogFooter(formError, node));
  const opened = openDialog({ title: 'Edit sermon', body: form, name: 'edit-sermon' });
  dialogApi.close = opened.close;
  wireForm({
    form, submit, formError, fields, dialog: opened, blocked: () => deleting,
    save: () => client.updateSermon(sermon.id, {
      title: fields.title.control.value,
      series_name: fields.series_name.control.value,
      scripture_references: splitLines(fields.scripture_references.control.value),
      tags: splitTags(fields.tags.control.value),
      description: fields.description.control.value
    }),
    onDone: onSaved
  });
  return opened;
}

/** Owners correct the Scripture detected for a sermon: one reference per line. Nothing else about the sermon is sent. */
export function editScriptureDialog({ client, sermon, onSaved }) {
  const scripture = field({
    label: 'Scripture references', name: 'scripture_references', multiline: true, rows: 4, autofocus: true,
    value: (sermon.scripture_references || []).join('\n'), hint: 'One per line, for example John 3:16–21. Leave empty to remove them all.'
  });
  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Save Scripture');
  const form = h('form', { novalidate: true }, scripture.wrapper, dialogFooter(formError, node));
  const opened = openDialog({ title: 'Edit Scripture', body: form, name: 'edit-scripture' });
  dialogApi.close = opened.close;
  wireForm({
    form, submit, formError, fields: { scripture_references: scripture }, dialog: opened,
    save: () => client.updateSermon(sermon.id, { scripture_references: splitLines(scripture.control.value) }),
    onDone: onSaved
  });
  return opened;
}

/** Build preached_on from the precision the person picked. `null` means the date is unknown. */
export function preachedOnFor(precision, { day, month, year }) {
  if (precision === 'unknown') return null;
  const value = precision === 'exact' ? day : precision === 'month' ? month : year;
  return value || undefined;
}

/**
 * Easy Add preaching dialog:
 * - Renders title (with shared sermon picker + near-exact auto-link) and multi-entry notes first.
 * - Prefills the person's last-used location (read from the server) and the most recent Sunday in Asia/Manila.
 * - Sermons to link or pick come from the workspace's sermon-choices endpoint; notes upload through the notes API after the preaching exists.
 * - Hides occasion and date precision under a collapsed "More details" disclosure.
 * - Omits Scripture and "Create a new sermon".
 */
export function addPreachingDialog({
  client,
  places = [],
  sermons = [],
  defaultPlaceId = null,
  defaultSermonId = null,
  defaultDate = null,
  features = null,
  initialNotes = [],
  moreDetailsOpen = false,
  onSaved,
  onPartial
}) {
  const effectiveDate = defaultDate || defaultPreachingDate();
  const initialPlace = defaultPlaceId === NO_LOCATION_ID
    ? ''
    : resolveInitialPlaceId({
      defaultPlaceId,
      places
    });
  let knownPlaces = [...places];

  let knownSermons = [...sermons];
  const prelinkedSermon = defaultSermonId ? (knownSermons.find(s => s.id === defaultSermonId) || null) : null;
  let linkedSermon = prelinkedSermon;
  let createdSermonId = null;
  // Set once the preaching exists. A retry after a failed note upload must never log it a second time.
  let loggedEvent = null;
  let savedSermonId = null;
  let savedPlaceId = null;
  let notesAdded = 0;
  const dismissedIds = new Set();

  // 1. Title + shared sermon picker + "Adding to: <sermon>" auto-link banner
  const linkedTitle = h('strong', { 'data-linked-title': '' }, '');
  const differentSermonBtn = h('button', {
    type: 'button',
    class: 'btn btn-quiet btn-sm',
    'data-action': 'clear-sermon-link',
    onclick: () => {
      if (linkedSermon) dismissedIds.add(linkedSermon.id);
      linkedSermon = null;
      titlePicker.setValue('', titlePicker.control.value);
      syncLinkBanner();
      titlePicker.control.focus();
    }
  }, 'Different sermon');
  const linkBanner = h('div', { class: 'sermon-link-banner', role: 'status', 'data-adding-to': '', hidden: true },
    h('span', { class: 'sermon-link-copy' }, 'Adding to: ', linkedTitle),
    differentSermonBtn);

  const choicesNotice = h('p', { class: 'hint', 'data-choices-notice': '', hidden: true },
    'Existing sermons could not be loaded, so this title is not matched. Saving adds a new sermon.');
  const savedNotesHint = h('p', { class: 'hint saved-notes-hint', 'data-saved-notes-hint': '', hidden: true });

  const syncLinkBanner = () => {
    if (linkedSermon) {
      linkedTitle.textContent = linkedSermon.title;
      setHidden(linkBanner, false);
      const count = linkedSermon.version_count ?? linkedSermon.versions?.length ?? 0;
      if (count > 0) {
        savedNotesHint.textContent = `${plural(count, 'saved version')} already on this sermon (kept and never replaced).`;
        setHidden(savedNotesHint, false);
      } else {
        setHidden(savedNotesHint, true);
      }
    } else {
      setHidden(linkBanner, true);
      setHidden(savedNotesHint, true);
    }
  };

  const titlePicker = createSermonPicker({
    id: uid('add-sermon-title'),
    name: 'title',
    label: 'Sermon title',
    placeholder: 'Type a sermon title…',
    required: true,
    autofocus: !prelinkedSermon,
    sermons: knownSermons,
    places,
    includeArchived: false,
    initialSermon: prelinkedSermon,
    mode: 'title',
    onSelect: sermon => {
      dismissedIds.delete(sermon.id);
      linkedSermon = sermon;
      syncLinkBanner();
    },
    onInput: value => {
      if (createdSermonId) return;
      const match = findNearExactMatch(value, knownSermons, { dismissedIds });
      linkedSermon = match;
      syncLinkBanner();
    }
  });
  if (prelinkedSermon) titlePicker.control.value = prelinkedSermon.title;
  syncLinkBanner();

  // 2. Notes area: five kinds (PDF, .docx, pasted text, Google Docs link, Drive picker)
  const noteFeatures = resolveNotesFeatures(features);
  const pendingNotes = [...initialNotes];
  const addedFiles = new WeakSet();
  let pasteOpen = false;

  const pdfInput = h('input', {
    id: uid('notes-pdf'),
    type: 'file',
    name: 'pdf',
    accept: 'application/pdf,.pdf',
    class: 'sr-only'
  });
  const docxInput = h('input', {
    id: uid('notes-docx'),
    type: 'file',
    name: 'docx',
    accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    class: 'sr-only'
  });

  const notesErrorId = uid('notes-error');
  const notesError = h('p', { class: 'field-error', id: notesErrorId, role: 'alert', hidden: true });
  const pendingList = h('ul', { class: 'notes-pending-list', 'data-notes-list': '', 'aria-label': 'Notes to attach' });
  const pasteDraft = h('textarea', {
    id: uid('notes-paste-text'),
    name: 'pasted_notes_draft',
    rows: 4,
    'aria-describedby': notesErrorId,
    placeholder: 'Paste sermon notes, outline, or transcript…',
    oninput: () => {
      pasteDraft.removeAttribute('aria-invalid');
      setNotesError(pdfInvalidMessage);
    }
  });
  const pastePanelId = uid('notes-paste-panel');
  let pasteToggleBtn;
  const setPasteOpen = next => {
    pasteOpen = next;
    setHidden(pastePanel, !pasteOpen);
    pasteToggleBtn?.setAttribute?.('aria-expanded', String(pasteOpen));
  };
  const pastePanel = h('div', { id: pastePanelId, class: 'notes-paste-panel', 'data-paste-panel': '', hidden: true },
    h('label', { class: 'sr-only', for: pasteDraft.getAttribute('id') }, 'Pasted sermon notes'),
    pasteDraft,
    h('div', { class: 'notes-paste-actions' },
      h('button', {
        type: 'button',
        class: 'btn btn-primary btn-sm',
        'data-action': 'commit-paste-note',
        onclick: () => {
          const text = pasteDraft.value.trim();
          if (!text) {
            pasteDraft.setAttribute('aria-invalid', 'true');
            setNotesError('Paste some note text first.');
            pasteDraft.focus();
            return;
          }
          pasteDraft.removeAttribute('aria-invalid');
          setNotesError(pdfInvalidMessage);
          pendingNotes.push({ id: uid('note'), kind: 'text', label: 'Pasted notes', text });
          pasteDraft.value = '';
          setPasteOpen(false);
          renderPendingNotes();
          syncSubmitLabel();
          pasteToggleBtn?.focus?.();
        }
      }, 'Add pasted notes'),
      h('button', {
        type: 'button',
        class: 'btn btn-quiet btn-sm',
        'aria-label': 'Close pasted notes editor',
        onclick: () => {
          pasteDraft.removeAttribute('aria-invalid');
          setPasteOpen(false);
          setNotesError(pdfInvalidMessage);
          pasteToggleBtn?.focus?.();
        }
      }, 'Close')));

  let gdocInput;
  const addGoogleDocLink = () => {
    if (!noteFeatures.googleDocs) return;
    const parsed = parseGoogleDocInput(gdocInput.value);
    if (parsed.error) {
      gdocInput.setAttribute('aria-invalid', 'true');
      setNotesError(parsed.error);
      gdocInput.focus();
      return;
    }
    gdocInput.removeAttribute('aria-invalid');
    setNotesError(pdfInvalidMessage);
    pendingNotes.push({
      id: uid('note'),
      kind: 'google_doc',
      label: 'Google Doc',
      documentId: parsed.documentId,
      url: parsed.url
    });
    gdocInput.value = '';
    renderPendingNotes();
    syncSubmitLabel();
  };

  gdocInput = h('input', {
    id: uid('notes-gdoc-url'),
    type: 'url',
    name: 'google_doc_url',
    class: 'notes-gdoc-input',
    'aria-describedby': notesErrorId,
    placeholder: 'Paste a Google Docs link…',
    disabled: !noteFeatures.googleDocs,
    'aria-disabled': !noteFeatures.googleDocs ? 'true' : null,
    oninput: () => {
      gdocInput.removeAttribute('aria-invalid');
      setNotesError(pdfInvalidMessage);
    },
    onkeydown: event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        addGoogleDocLink();
      }
    }
  });
  const gdocAddBtn = h('button', {
    type: 'button',
    class: 'btn notes-btn',
    'data-action': 'add-gdoc-note',
    disabled: !noteFeatures.googleDocs,
    'aria-disabled': !noteFeatures.googleDocs ? 'true' : null,
    onclick: addGoogleDocLink
  }, lineIcon('link', 15), 'Add link');

  let pickingDrive = false;
  const driveBtn = h('button', {
    type: 'button',
    class: 'btn notes-btn',
    'data-action': 'pick-drive-note',
    'aria-label': 'Choose from Google Drive',
    disabled: !noteFeatures.googleDrive,
    'aria-disabled': !noteFeatures.googleDrive ? 'true' : null,
    onclick: async () => {
      if (!noteFeatures.googleDrive || pickingDrive) return;
      pickingDrive = true;
      driveBtn.setAttribute('disabled', '');
      setNotesError(pdfInvalidMessage);
      try {
        const picked = await features.pickDriveFile();
        if (!picked) return;
        const parsed = picked.documentId ? { documentId: picked.documentId, url: picked.url || null } : parseGoogleDocInput(picked.url);
        if (parsed.error && !picked.documentId) {
          setNotesError(parsed.error);
          return;
        }
        pendingNotes.push({
          id: uid('note'),
          kind: 'drive',
          label: picked.label || 'Google Drive file',
          documentId: parsed.documentId || picked.documentId || null,
          url: parsed.url || picked.url || null
        });
        renderPendingNotes();
        syncSubmitLabel();
      } catch (error) {
        setNotesError(error?.message || 'Could not pick from Google Drive.');
      } finally {
        pickingDrive = false;
        if (noteFeatures.googleDrive) driveBtn.removeAttribute('disabled');
      }
    }
  }, lineIcon('drive', 15), 'Drive picker');

  pasteToggleBtn = h('button', {
    type: 'button',
    class: 'btn notes-btn',
    'data-action': 'toggle-paste-note',
    'aria-expanded': 'false',
    'aria-controls': pastePanelId,
    onclick: () => {
      setPasteOpen(!pasteOpen);
      if (pasteOpen) pasteDraft.focus();
    }
  }, lineIcon('file', 15), 'Paste text');

  const pdfLabelBtn = h('label', { class: 'btn notes-btn', 'data-action': 'add-pdf-note' },
    pdfInput, lineIcon('upload', 15), 'Add PDF');
  const docxLabelBtn = h('label', { class: 'btn notes-btn', 'data-action': 'add-docx-note' },
    docxInput, lineIcon('file', 15), 'Add .docx');

  const setNotesError = message => {
    notesError.textContent = message || '';
    setHidden(notesError, !message);
  };

  function renderPendingNotes() {
    if (!pendingNotes.length) {
      pendingList.replaceChildren();
      setHidden(pendingList, true);
      return;
    }
    setHidden(pendingList, false);
    pendingList.replaceChildren(...pendingNotes.map(entry => {
      const summary = formatNoteEntrySummary(entry);
      const status = entry.status || 'pending';
      const badge = status === 'failed'
        ? h('span', { class: 'pill pill-bad', 'data-note-badge': '' }, 'Upload failed')
        : status === 'uploading'
          ? h('span', { class: 'pill pill-neutral', 'data-note-badge': '' }, 'Retrying…')
          : status === 'uploaded'
            ? h('span', { class: 'pill pill-good', 'data-note-badge': '' }, 'Attached')
            : null;
      return h('li', { class: 'notes-pending-item', 'data-note-kind': entry.kind, 'data-note-status': status },
        h('div', { class: 'notes-pending-copy' },
          h('span', { class: 'notes-pending-title' }, entry.label),
          h('span', { class: 'notes-pending-meta' }, `${summary.kindLabel} · ${summary.detail}`),
          entry.error ? h('span', { class: 'notes-pending-error', 'data-note-error': '' }, `Not uploaded: ${entry.error}`) : null),
        h('button', {
          type: 'button',
          class: 'btn btn-quiet btn-sm notes-remove-btn',
          'data-action': 'remove-note',
          'aria-label': `Remove ${entry.label}`,
          onclick: () => {
            if (form.getAttribute('aria-busy') === 'true') return; // an upload is running over this list
            pendingNotes.splice(pendingNotes.indexOf(entry), 1);
            renderPendingNotes();
            syncSubmitLabel();
          }
        }, 'Remove'));
    }));
  }

  /** Once the preaching is saved, Save becomes Retry (notes left) or Finish (none left): saving again never logs it twice. */
  function syncSubmitLabel() {
    if (loggedEvent) submit.textContent = pendingNotes.length ? 'Retry failed notes' : 'Finish';
  }

  let pdfInvalidMessage = '';
  const syncSubmitBlocked = () => {
    if (pdfInvalidMessage || form.getAttribute('aria-busy') === 'true') submit.setAttribute('disabled', '');
    else submit.removeAttribute('disabled');
  };

  const clearPdfValidation = () => {
    pdfInvalidMessage = '';
    pdfInput.removeAttribute('aria-invalid');
    syncSubmitBlocked();
  };

  const resetFileInput = input => {
    try { input.value = ''; } catch { /* FakeElement file input */ }
    if (input.files && typeof input.files === 'object' && Array.isArray(input.files)) input.files = [];
  };

  const handleFilePicked = (file, kind, { fromDrop = false } = {}) => {
    if (!file) {
      if (kind === 'pdf') {
        clearPdfValidation();
        setNotesError('');
      }
      return;
    }
    const err = kind === 'pdf' ? validatePdfFile(file) : validateDocxFile(file);
    if (err) {
      if (kind === 'pdf' && !fromDrop) {
        pdfInvalidMessage = err;
        pdfInput.setAttribute('aria-invalid', 'true');
        syncSubmitBlocked();
      }
      setNotesError(err);
      notesWrapper.scrollIntoView?.({ block: 'center' });
      return;
    }
    if (kind === 'pdf') clearPdfValidation();
    setNotesError(pdfInvalidMessage);
    addedFiles.add(file);
    pendingNotes.push({
      id: uid('note'),
      kind,
      label: file.name || (kind === 'pdf' ? 'Notes.pdf' : 'Notes.docx'),
      file,
      sizeBytes: file.size || 0
    });
    renderPendingNotes();
    syncSubmitLabel();
  };

  pdfInput.addEventListener('change', () => {
    const file = pdfInput.files?.[0] || null;
    handleFilePicked(file, 'pdf');
    if (file && !pdfInvalidMessage) resetFileInput(pdfInput);
  });
  docxInput.addEventListener('change', () => {
    const file = docxInput.files?.[0] || null;
    handleFilePicked(file, 'docx');
    if (file) resetFileInput(docxInput);
  });

  const dropzone = h('div', {
    class: 'notes-dropzone',
    'data-notes-dropzone': '',
    ondragover: event => { event.preventDefault(); dropzone.setAttribute('data-dragover', 'true'); },
    ondragleave: event => {
      if (!event.relatedTarget || !dropzone.contains?.(event.relatedTarget)) dropzone.removeAttribute('data-dragover');
    },
    ondrop: event => {
      event.preventDefault();
      dropzone.removeAttribute('data-dragover');
      let batchError = '';
      for (const file of [...(event.dataTransfer?.files || [])]) {
        const isDocx = /\.docx$/i.test(file.name || '') || file.type?.includes('wordprocessingml');
        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
        if (isDocx) {
          handleFilePicked(file, 'docx', { fromDrop: true });
          const err = validateDocxFile(file);
          if (err) batchError ||= err;
        } else if (isPdf) {
          handleFilePicked(file, 'pdf', { fromDrop: true });
          const err = validatePdfFile(file);
          if (err) batchError ||= err;
          else resetFileInput(pdfInput);
        } else {
          batchError ||= 'Drop a PDF or .docx file.';
          notesWrapper.scrollIntoView?.({ block: 'center' });
        }
      }
      if (batchError) setNotesError(batchError);
      else setNotesError(pdfInvalidMessage);
    }
  },
  h('p', { class: 'notes-drop-label' }, 'Drop PDF or .docx files here, or choose a note source'),
  h('div', { class: 'notes-actions' }, pdfLabelBtn, docxLabelBtn, pasteToggleBtn, driveBtn),
  h('div', { class: 'notes-gdoc-row' },
    h('label', { class: 'sr-only', for: gdocInput.getAttribute('id') }, 'Google Docs link'),
    gdocInput,
    gdocAddBtn),
  (!noteFeatures.googleDocs || !noteFeatures.googleDrive)
    ? h('p', { class: 'notes-disabled-reason', 'data-notes-disabled-reason': '' }, noteFeatures.disabledReason)
    : null);

  const notesWrapper = h('div', { class: 'field notes-area', 'data-notes-area': '' },
    h('span', { class: 'field-label' }, 'Notes (optional)'),
    h('p', { class: 'hint' }, 'Notes attach to this preaching. Saved notes are never replaced.'),
    savedNotesHint,
    dropzone,
    pastePanel,
    pendingList,
    notesError);
  renderPendingNotes();

  // 3. Location (searchable picker with church icon) + Date (prefilled)
  const newPlace = field({ label: 'New location name', name: 'display_name', maxlength: 120 });
  newPlace.wrapper.setAttribute('hidden', '');
  // The last-used place is filled in only while the person has not chosen a location themselves.
  let locationEdited = false;
  const locationPicker = placeCombobox({
    label: 'Location', name: 'place_id',
    hint: 'Use No location if unknown.', places: knownPlaces, value: initialPlace
  });
  // Opening the box counts as the person taking over, even if they then pick the value already showing (No location).
  for (const type of ['focus', 'click', 'input']) locationPicker.input.addEventListener(type, () => { locationEdited = true; });
  locationPicker.control.addEventListener('change', () => {
    locationEdited = true;
    const adding = locationPicker.control.value === NEW_PLACE;
    setHidden(newPlace.wrapper, !adding);
    if (adding) {
      // What was typed in the search becomes the start of the new name.
      if (locationPicker.typed && !newPlace.control.value) newPlace.control.value = locationPicker.typed;
      newPlace.control.focus();
    }
  });

  const precision = field({
    label: 'How precisely do you know the date?',
    name: 'date_precision',
    required: true,
    children: PRECISION_OPTIONS.map(([value, label]) => h('option', { value, selected: value === 'exact' }, label))
  });
  const day = field({ label: 'Date', name: 'preached_on', type: 'date', value: effectiveDate, required: true });
  const month = field({ label: 'Month', name: 'preached_on_month', type: 'month', value: effectiveDate ? effectiveDate.slice(0, 7) : '', required: true });
  const year = field({ label: 'Year', name: 'preached_on_year', type: 'number', value: effectiveDate ? effectiveDate.slice(0, 4) : '', required: true });
  year.control.setAttribute('min', '1900'); year.control.setAttribute('max', '2100');
  const groups = { exact: day, month, year };
  const syncPrecision = () => {
    for (const [key, f] of Object.entries(groups)) setHidden(f.wrapper, key !== precision.control.value);
  };
  precision.control.addEventListener('change', syncPrecision);
  syncPrecision();

  const visibleDate = () => groups[precision.control.value] || day;
  const occasion = field({ label: 'Occasion', name: 'occasion', maxlength: 200, hint: 'Optional, for example Sunday gathering.' });
  const moreSummary = h('summary', {
    class: 'more-details-toggle',
    onkeydown: event => {
      if (event.key === 'Tab' && event.shiftKey) {
        const target = (!newPlace.wrapper.hasAttribute('hidden') && !newPlace.control.hasAttribute('disabled'))
          ? newPlace.control
          : (precision.control.value === 'exact' && !day.control.hasAttribute('disabled'))
            ? day.control
            : !locationPicker.input.hasAttribute('disabled')
              ? locationPicker.input
              : null;
        if (target) {
          event.preventDefault?.();
          event.stopPropagation?.();
          target.focus();
        }
      }
    }
  }, 'More details');
  const moreDetails = h('details', {
    class: 'more-details',
    'data-more-details': '',
    open: moreDetailsOpen ? true : null,
    ontoggle: () => { if (moreDetails.open) moreDetails.scrollIntoView?.({ block: 'nearest' }); }
  },
    moreSummary,
    h('div', { class: 'more-details-body' },
      precision.wrapper,
      occasion.wrapper));

  const revealInDetails = f => ({
    control: { focus: () => { moreDetails.setAttribute('open', ''); f.control.focus(); } },
    setError: message => { if (message) moreDetails.setAttribute('open', ''); f.setError(message); }
  });
  const dateField = {
    control: {
      focus: () => {
        if (precision.control.value === 'unknown') {
          moreDetails.setAttribute('open', '');
          precision.control.focus();
        } else {
          if (precision.control.value !== 'exact') moreDetails.setAttribute('open', '');
          visibleDate().control.focus();
        }
      }
    },
    setError: message => {
      for (const f of Object.values(groups)) f.setError('');
      if (!message) return;
      if (precision.control.value === 'unknown') {
        moreDetails.setAttribute('open', '');
        precision.setError(message);
      } else {
        if (precision.control.value !== 'exact') moreDetails.setAttribute('open', '');
        visibleDate().setError(message);
      }
    }
  };
  const precisionField = revealInDetails(precision);
  const occasionField = revealInDetails(occasion);

  const contextRow = h('div', { class: 'add-context-row' },
    locationPicker.wrapper,
    day.wrapper,
    month.wrapper,
    year.wrapper);

  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Save preaching');
  const form = h('form', { novalidate: true },
    titlePicker.wrapper,
    choicesNotice,
    linkBanner,
    notesWrapper,
    contextRow,
    newPlace.wrapper,
    moreDetails,
    dialogFooter(formError, node));
  const opened = openDialog({ title: 'Add preaching', body: form, name: 'add-preaching' });
  dialogApi.close = opened.close;

  // Refresh places if none were preloaded.
  if (!knownPlaces.length && client?.listPlaces) {
    client.listPlaces().then(list => {
      knownPlaces = [...list, ...knownPlaces.filter(k => !list.some(p => p.id === k.id))];
      locationPicker.setPlaces(knownPlaces);
      titlePicker.updatePlaces?.(knownPlaces);
      applyLastUsedPlace();
    }).catch(error => locationPicker.setError(describeError(error))); // a short location list must not pass for the whole one
  }

  let savedResult = null;
  const partialInfo = () => ({ sermonId: savedSermonId, notesFailed: loggedEvent ? pendingNotes.length : 0 });
  let wrote = false;
  let completed = false;
  opened.dialog.addEventListener('close', () => {
    titlePicker.closeList?.();
    if (wrote && !completed && form.getAttribute('aria-busy') !== 'true') onPartial?.(partialInfo());
  });

  // Real data for the pickers and the location prefill arrives after the dialog is open. Saving waits for the sermon
  // list, so a title that matches an existing sermon is never saved as a second one.
  const choicesReady = client?.loadSermonChoices
    ? client.loadSermonChoices().then(list => {
      const loaded = new Set(list.map(s => s.id));
      knownSermons = prelinkedSermon && !loaded.has(prelinkedSermon.id) ? [...list, prelinkedSermon] : list;
      titlePicker.updateSermons(knownSermons);
      if (linkedSermon) linkedSermon = knownSermons.find(s => s.id === linkedSermon.id) || linkedSermon;
      else if (!createdSermonId && titlePicker.control.value.trim()) linkedSermon = findNearExactMatch(titlePicker.control.value, knownSermons, { dismissedIds });
      syncLinkBanner();
    }, () => setHidden(choicesNotice, false))
    : Promise.resolve();

  let lastUsedPlaceId = null;
  const applyLastUsedPlace = () => {
    if (!lastUsedPlaceId || locationEdited || loggedEvent || !knownPlaces.some(p => p.id === lastUsedPlaceId)) return;
    locationPicker.select(lastUsedPlaceId);
  };
  if (!defaultPlaceId && client?.lastUsedPlaceId) {
    client.lastUsedPlaceId().then(placeId => { lastUsedPlaceId = placeId; applyLastUsedPlace(); }, () => {});
  }

  /** After the preaching is logged only notes can still change, so the preaching's own fields are locked. */
  function lockPreaching() {
    titlePicker.setDisabled(true);
    locationPicker.input.setAttribute('disabled', '');
    differentSermonBtn.setAttribute('disabled', '');
    for (const f of [day, month, year, precision, occasion, newPlace]) f.control.setAttribute('disabled', '');
  }

  async function createPreaching() {
    await choicesReady;
    const kind = precision.control.value;
    const preachedOn = preachedOnFor(kind, { day: day.control.value, month: month.control.value, year: year.control.value.trim() });
    if (preachedOn === undefined) {
      const missing = groups[kind];
      if (kind !== 'exact') moreDetails.setAttribute('open', '');
      missing.setError('Enter a date, or choose “Date unknown”.');
      missing.control.focus();
      throw new Handled();
    }
    const typedTitle = titlePicker.control.value.trim();
    if (!linkedSermon && !createdSermonId && !typedTitle) {
      titlePicker.setError('Enter a sermon title.');
      titlePicker.control.focus();
      throw new Handled();
    }
    const rawPdfFile = pdfInput.files?.[0] || null;
    if (rawPdfFile && !addedFiles.has(rawPdfFile)) {
      const pdfErr = validatePdfFile(rawPdfFile);
      if (pdfErr) {
        setNotesError(pdfErr);
        notesWrapper.scrollIntoView?.({ block: 'center' });
        throw new Handled();
      }
      addedFiles.add(rawPdfFile);
      pendingNotes.push({ id: uid('note'), kind: 'pdf', label: rawPdfFile.name || 'Notes.pdf', file: rawPdfFile, sizeBytes: rawPdfFile.size || 0 });
    }
    let placeId = locationPicker.control.value || null;
    if (placeId === NEW_PLACE) {
      const created = await client.createPlace(newPlace.control.value);
      wrote = true;
      knownPlaces = [...knownPlaces, created];
      locationPicker.setPlaces(knownPlaces);
      locationPicker.select(placeId = created.id);
      setHidden(newPlace.wrapper, true);
    }
    let sermonId = linkedSermon?.id || createdSermonId;
    if (!sermonId) {
      const created = await client.createSermon({ title: typedTitle });
      sermonId = createdSermonId = created.id;
      wrote = true;
      // Keep the created draft fixed so a retry cannot silently create a second sermon.
      titlePicker.setDisabled(true);
      differentSermonBtn.setAttribute('disabled', '');
    }
    // A 409 duplicate_occasion rejects here, before any note is uploaded.
    const logged = await client.logPreaching(sermonId, {
      preached_on: preachedOn,
      date_precision: kind,
      place_id: placeId,
      occasion: occasion.control.value
    });
    wrote = true;
    loggedEvent = logged;
    savedSermonId = sermonId;
    savedPlaceId = placeId;
    lockPreaching();
  }

  /** Upload the queued notes one at a time, in order. A note that fails stays queued with its message; the rest still go. */
  async function uploadPendingNotes() {
    const failed = [];
    for (const entry of [...pendingNotes]) {
      entry.error = '';
      entry.idempotencyKey ??= newIdempotencyKey();
      try {
        await client.addNote(loggedEvent.id, entry);
        pendingNotes.splice(pendingNotes.indexOf(entry), 1);
        notesAdded++;
      } catch (error) {
        entry.error = describeError(error);
        failed.push(entry);
      }
    }
    renderPendingNotes();
    return failed;
  }

  wireForm({
    form, submit, formError, dialog: opened, blocked: () => Boolean(pdfInvalidMessage),
    fields: {
      place_id: locationPicker, display_name: newPlace,
      title: titlePicker,
      preached_on: dateField, date_precision: precisionField, occasion: occasionField,
      pdf: { control: pdfInput, setError: msg => setNotesError(msg) }
    },
    save: async () => {
      if (!loggedEvent) await createPreaching();
      const failed = await uploadPendingNotes();
      if (failed.length) {
        formError.textContent = `Preaching saved. ${plural(failed.length, 'note')} could not be uploaded: ${failed.map(entry => `${entry.label} (${entry.error})`).join('; ')}. Choose Retry to try again, or Remove a note you do not need.`;
        setHidden(formError, false);
        formError.focus?.();
        syncSubmitLabel();
        throw new Handled();
      }
      savedResult = { sermonId: savedSermonId, placeId: savedPlaceId || NO_LOCATION_ID, event: loggedEvent, notesAdded };
      completed = true;
    },
    onDone: () => onSaved?.(savedResult),
    onClosedMidSave: () => { if (wrote) onPartial?.(partialInfo()); }
  });
  return opened;
}

/** Backwards-compatible alias for Sermon detail's Log preaching call. */
export function logPreachingDialog({ client, sermon, places = [], defaultPlaceId = null, defaultDate = null, features = null, onSaved }) {
  return addPreachingDialog({
    client,
    places,
    sermons: [sermon],
    defaultSermonId: sermon.id,
    defaultPlaceId,
    defaultDate,
    features,
    onSaved
  });
}

/** Edit a single preaching occasion. Only this occasion is modified; sermon metadata stays untouched. */
export function editEventDialog({ client, event, places = [], versions = [], onSaved }) {
  const initialPlace = event.place_id || '';
  // The event's own location may be missing from a stale list; keep it selectable so a save never moves it to No location.
  const knownPlaces = initialPlace && !places.some(p => p.id === initialPlace)
    ? [...places, { id: initialPlace, display_name: event.place_name || 'Current location' }]
    : places;
  const place = field({
    label: 'Location', name: 'place_id', autofocus: true,
    children: [
      h('option', { value: '', selected: !initialPlace }, 'No location'),
      ...knownPlaces.map(p => h('option', { value: p.id, selected: p.id === initialPlace }, p.display_name))
    ]
  });
  place.control.value = initialPlace;

  const precisionOptions = event.date_precision === 'needs_review'
    ? [...PRECISION_OPTIONS, ['needs_review', 'Date needs review']]
    : PRECISION_OPTIONS;
  const precision = field({
    label: 'Date precision', name: 'date_precision', required: true,
    children: precisionOptions.map(([value, label]) => h('option', { value, selected: value === event.date_precision }, label))
  });
  precision.control.value = event.date_precision || 'exact';

  const currentDay = event.preached_on || '';
  const day = field({ label: 'Date', name: 'preached_on', type: 'date', value: currentDay });
  const month = field({ label: 'Month', name: 'preached_on_month', type: 'month', value: currentDay ? currentDay.slice(0, 7) : '' });
  const year = field({ label: 'Year', name: 'preached_on_year', type: 'number', value: currentDay ? currentDay.slice(0, 4) : '' });
  year.control.setAttribute('min', '1900'); year.control.setAttribute('max', '2100');
  const groups = { exact: day, needs_review: day, month, year };
  const syncPrecision = () => {
    const kind = precision.control.value;
    setHidden(day.wrapper, kind !== 'exact' && kind !== 'needs_review');
    setHidden(month.wrapper, kind !== 'month');
    setHidden(year.wrapper, kind !== 'year');
  };
  precision.control.addEventListener('change', syncPrecision);
  syncPrecision();

  const visibleDate = () => groups[precision.control.value] || day;
  const dateField = {
    control: { focus: () => visibleDate().control.focus() },
    setError: message => { for (const f of [day, month, year]) f.setError(''); if (message) visibleDate().setError(message); }
  };

  const occasion = field({ label: 'Occasion', name: 'occasion', value: event.occasion || '', maxlength: 200 });
  const version = versions.length
    ? field({
      label: 'Version used', name: 'version_id',
      children: [
        h('option', { value: '', selected: !event.version_id }, 'Not specified'),
        ...versions.map(v => h('option', { value: v.id, selected: v.id === event.version_id }, v.label))
      ]
    })
    : null;
  if (version) version.control.value = event.version_id || '';

  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Save changes');
  const form = h('form', { novalidate: true },
    h('p', { class: 'hint' }, 'Only this preaching occasion will be changed.'),
    place.wrapper, precision.wrapper, day.wrapper, month.wrapper, year.wrapper, occasion.wrapper,
    version ? version.wrapper : null,
    dialogFooter(formError, node));
  const opened = openDialog({ title: 'Edit preaching', body: form, name: 'edit-preaching' });
  dialogApi.close = opened.close;

  wireForm({
    form, submit, formError, dialog: opened,
    fields: { place_id: place, date_precision: precision, preached_on: dateField, occasion, ...(version ? { version_id: version } : {}) },
    save: async () => {
      const kind = precision.control.value;
      const preachedOn = kind === 'needs_review'
        ? (day.control.value || null)
        : preachedOnFor(kind, { day: day.control.value, month: month.control.value, year: year.control.value.trim() });
      if (preachedOn === undefined) {
        const missing = visibleDate();
        missing.setError('Enter a date, or choose “Date unknown”.');
        missing.control.focus();
        throw new Handled();
      }
      await client.updateEvent(event.id, {
        place_id: place.control.value || null,
        preached_on: preachedOn,
        date_precision: kind,
        occasion: occasion.control.value,
        ...(version ? { version_id: version.control.value || null } : {})
      });
    },
    onDone: onSaved
  });
  return opened;
}

/** Create or edit a location: name, city, country, illustrated cover swatch, and optional thumbnail upload/remove. */
/**
 * Create or edit a location. Editing can carry the place tools (`tools`, for Owner, Admin and Editor): the modal's
 * groups are collapsible sections, with the details (name, city, country, thumbnail) open and the aliases and the merge
 * closed. `tools` is { others, addAlias, removeAlias, onMerged }.
 */
export function locationDialog({ client, place = null, onSaved, onPartial, tools = null }) {
  const editing = Boolean(place);
  const name = field({ label: 'Location name', name: 'display_name', value: place?.display_name || '', required: true, maxlength: 120, autofocus: true });
  const city = field({ label: 'City', name: 'city', value: place?.city || '', maxlength: 120 });
  const country = field({ label: 'Country', name: 'country', value: place?.country || '', maxlength: 120 });

  let selectedCover = locationCover(place || { id: 'new', cover: 0 }).index;
  let coverPicked = false; // an unset cover shows a derived default; it is only saved once someone picks one
  let pendingFile = null;
  let previewDataUrl = null;
  let previewToken = 0; // a read that finishes after the choice changed must not repaint the preview
  let removeExisting = false;
  const existingSrc = editing ? thumbnailSrc(place, client) : null;

  const preview = h('div', { class: 'thumb-preview', 'data-thumb-preview': '' });
  // Every way the file choice changes ends here, so the preview, the error and the Save button agree.
  const clearChoice = () => {
    previewToken++;
    pendingFile = null;
    previewDataUrl = null;
    thumbInput.control.value = '';
    thumbGuard.set(''); // clears the field error, which also redraws the file picker
    thumbInput.refresh();
  };
  const swatches = COVER_PALETTES.map((palette, index) => h('button', {
    type: 'button',
    class: `cover-swatch cover-${palette}`,
    'data-cover-swatch': String(index),
    'aria-label': `Cover style ${index + 1}`,
    'aria-pressed': 'false',
    onclick: () => {
      selectedCover = index;
      coverPicked = true;
      clearChoice();
      syncPreview();
    }
  }));

  const thumbInput = field({
    label: 'Upload thumbnail (optional)', name: 'thumbnail', type: 'file', prompt: 'Choose an image',
    hint: 'PNG, JPEG or WebP up to 2 MB. The server verifies the image.'
  });
  thumbInput.control.setAttribute('accept', 'image/png,image/jpeg,image/webp');

  const removeButton = h('button', {
    type: 'button', class: 'btn btn-quiet', 'data-action': 'remove-thumbnail', hidden: true,
    onclick: () => {
      clearChoice();
      if (existingSrc) removeExisting = true;
      syncPreview();
    }
  }, 'Remove thumbnail');

  // The preview shows what the card will show: the chosen file, else the saved photo, else the cover style. A photo
  // sits under the same dark scrim the cards use, so the preview matches the saved cover.
  const syncPreview = () => {
    const activeImg = previewDataUrl || (!removeExisting ? existingSrc : null);
    swatches.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === selectedCover && !activeImg)));
    setHidden(removeButton, !activeImg);
    preview.setAttribute('class', activeImg ? 'thumb-preview has-photo' : `thumb-preview cover-${COVER_PALETTES[selectedCover]}`);
    if (activeImg) preview.replaceChildren(h('img', { class: 'thumb-preview-img', src: activeImg, alt: '' }), h('span', { class: 'location-cover-scrim' }));
    else preview.replaceChildren(lineIcon('church', 24));
  };

  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, editing ? 'Save location' : 'Create location');
  const thumbGuard = guardFile({
    submit, control: thumbInput.control, setError: thumbInput.setError, check: validateThumbnailFile, busy: () => form.getAttribute('aria-busy') === 'true',
    // On a phone the sticky action row can cover the field; centre it so the message is read with the field.
    onInvalid: () => thumbInput.wrapper.scrollIntoView?.({ block: 'center' })
  });
  thumbInput.control.addEventListener('change', () => {
    const file = thumbInput.control.files?.[0] || null;
    const token = ++previewToken;
    pendingFile = null;
    previewDataUrl = null;
    if (file && !thumbGuard.invalid()) {
      pendingFile = file;
      removeExisting = false;
      if (typeof FileReader === 'function') {
        const reader = new FileReader();
        reader.onload = () => {
          if (token !== previewToken) return;
          previewDataUrl = typeof reader.result === 'string' ? reader.result : null;
          syncPreview();
        };
        reader.readAsDataURL(file);
      }
    }
    syncPreview();
  });
  syncPreview();

  const coverGroup = h('div', { class: 'field' },
    h('span', { class: 'field-label' }, 'Cover thumbnail'),
    preview,
    h('div', { class: 'cover-swatches', role: 'group', 'aria-label': 'Illustrated cover styles' }, ...swatches),
    removeButton);

  const detailFields = [
    h('p', { class: 'hint' }, editing ? 'Existing preaching history will be preserved.' : 'Create a location even if it has no sermons yet.'),
    name.wrapper, city.wrapper, country.wrapper, coverGroup, thumbInput.wrapper
  ];
  const withTools = editing && Boolean(tools);
  const detailsGroup = withTools ? disclosure({ name: 'details', title: 'Name and thumbnail', open: true, children: detailFields }) : null;
  let merging = false; // a merge is running: Save must not write to the place it is deleting
  const form = h('form', { novalidate: true },
    ...(withTools
      ? [
        detailsGroup,
        disclosure({ name: 'aliases', title: 'Also known as', children: aliasTool({ place, addAlias: tools.addAlias, removeAlias: tools.removeAlias }) }),
        disclosure({
          name: 'merge', title: 'Merge into another location',
          children: mergeTool({
            client, place, others: tools.others || [],
            isSaving: () => form.getAttribute('aria-busy') === 'true',
            onBusy: on => { merging = on; if (on) submit.setAttribute('disabled', ''); else if (!thumbGuard.invalid()) submit.removeAttribute('disabled'); },
            onMerged: async targetId => { opened.close(); await tools.onMerged?.({ target_place_id: targetId }); }
          })
        })
      ]
      : detailFields),
    dialogFooter(formError, node));
  const opened = openDialog({ title: editing ? 'Edit location' : 'New location', body: form, name: editing ? 'edit-location' : 'new-location' });
  if (withTools) opened.dialog.setAttribute('data-place-tools', '');
  dialogApi.close = opened.close;
  // Save shows any field message, so a collapsed details group opens first (the message would be hidden in it).
  form.addEventListener('submit', () => detailsGroup?.expand());

  let savedPlace = place;
  let wrote = false;
  let completed = false;
  // A saved location whose thumbnail failed still shows up after the dialog is closed.
  opened.dialog.addEventListener('close', () => { if (wrote && !completed && form.getAttribute('aria-busy') !== 'true') onPartial?.(savedPlace); });

  wireForm({
    form, submit, formError, dialog: opened, blocked: () => merging || thumbGuard.invalid(),
    fields: { display_name: name, city, country, thumbnail: thumbInput },
    save: async () => {
      if (!name.control.value.trim()) {
        name.setError('Enter a location name.');
        name.control.focus();
        throw new Handled();
      }
      if (pendingFile) {
        const err = validateThumbnailFile(pendingFile);
        if (err) { thumbInput.setError(err); thumbInput.control.focus(); throw new Handled(); }
      }
      const payload = {
        display_name: name.control.value.trim(),
        city: city.control.value.trim() || null,
        country: country.control.value.trim() || null,
        ...(coverPicked || savedPlace?.id ? { cover: selectedCover } : {})
      };
      try {
        if (savedPlace?.id) {
          // Send only what changed, so a plain rename stays a rename on the server.
          const changed = Object.fromEntries(Object.entries(payload).filter(([key, value]) => (key === 'cover' ? coverPicked : true) && (savedPlace[key] ?? null) !== value));
          if (Object.keys(changed).length) savedPlace = await client.updatePlace(savedPlace.id, changed);
        } else {
          savedPlace = await client.createPlace(payload);
        }
        wrote = true;
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          name.setError(describeError(error));
          name.control.focus();
          throw new Handled();
        }
        throw error;
      }
      if (pendingFile) {
        try {
          await client.uploadPlaceThumbnail(savedPlace.id, pendingFile, pendingFile.type);
        } catch (error) {
          const msg = error instanceof ApiError && error.status === 415
            ? 'Choose a PNG, JPEG or WebP image.'
            : error instanceof ApiError && error.status === 413
              ? 'Image must be 2 MB or smaller.'
              : describeError(error);
          thumbInput.setError(msg);
          thumbInput.control.focus();
          throw new Handled();
        }
      } else if (removeExisting && existingSrc) {
        await client.deletePlaceThumbnail(savedPlace.id);
      }
      completed = true;
    },
    onDone: () => onSaved?.(savedPlace),
    onClosedMidSave: () => { if (wrote) onPartial?.(savedPlace); }
  });
  return opened;
}

/**
 * The preview API counts every event, archived sermons included, while location rows count only
 * active ones by default. Phrase the moved and resulting counts as the rows show them and name the
 * archived remainder, so the preview never disagrees with the visible row.
 */
export function mergeImpactCounts(impact, place, targetPlace) {
  const moved = impact.events_to_move || 0;
  const total = impact.resulting_event_count || 0;
  if (!targetPlace) return { moved, movedArchived: 0, total, totalArchived: 0 };
  const shownMoved = Math.min(moved, place?.event_count || 0);
  const shownTotal = Math.min(total, shownMoved + (targetPlace.event_count || 0));
  return { moved: shownMoved, movedArchived: moved - shownMoved, total: shownTotal, totalArchived: total - shownTotal };
}

function impactBox(impact, place, targetPlace) {
  const aliases = impact.aliases_to_move || [];
  const counts = mergeImpactCounts(impact, place, targetPlace);
  const plusArchived = n => n > 0 ? `, plus ${n} archived` : '';
  return h('div', { class: 'impact', role: 'status', 'data-impact': '' },
    h('p', null, h('strong', null, `Merging “${impact.source.display_name}” into “${impact.target.display_name}” will:`)),
    h('ul', { class: 'bullets' },
      h('li', null, `move ${plural(counts.moved, 'preaching')}${counts.movedArchived > 0 ? ` (plus ${counts.movedArchived} archived)` : ''} to “${impact.target.display_name}” (${counts.total} in total afterwards${plusArchived(counts.totalArchived)})`),
      h('li', null, aliases.length ? `move ${plural(aliases.length, 'alias', 'aliases')}: ${aliases.join(', ')}` : 'move no existing aliases'),
      h('li', null, `keep “${impact.new_alias}” as an alias, so imports using that name still match`),
      h('li', null, `delete the location “${impact.source.display_name}”`)),
    h('p', { class: 'hint' }, 'The history of the merge is kept, but the merge cannot be undone here.'));
}

/**
 * The merge group of the Edit location modal: pick the place to keep, show the impact preview, then confirm. The merge
 * needs a preview for the chosen target first, and changing the choice drops it. `onMerged` gets the surviving place's id.
 */
function mergeTool({ client, place, others, onMerged, isSaving = () => false, onBusy = () => {} }) {
  if (!others.length) return [h('p', { class: 'hint' }, 'There is no other location to merge into yet.')];
  const target = field({
    label: 'Merge into', name: 'target_place_id',
    hint: 'Choose the location to keep. The one you are merging away is deleted.',
    children: [h('option', { value: '' }, 'Choose a location…'), ...others.map(p => h('option', { value: p.id }, p.display_name))]
  });
  const preview = h('div', { class: 'impact-slot' });
  const error = h('p', { class: 'form-error', id: 'merge-error', role: 'alert', hidden: true });
  const confirm = h('button', { type: 'button', class: 'btn btn-danger btn-touch', 'data-action': 'merge-location', 'data-location-id': place.id, disabled: true }, lineIcon('merge', 16), 'Merge locations');
  const previewButton = h('button', { type: 'button', class: 'btn btn-touch', 'data-action': 'preview' }, 'Show what will change');
  let previewed = null;
  let busy = false;
  const fail = message => { error.textContent = message; setHidden(error, !message); };
  const reset = () => { previewed = null; preview.replaceChildren(); confirm.setAttribute('disabled', ''); fail(''); };
  target.control.addEventListener('change', reset);
  previewButton.addEventListener('click', async () => {
    const chosen = target.control.value;
    target.setError('');
    fail('');
    if (!chosen) { target.setError('Choose the location to merge into.'); target.control.focus(); return; }
    previewButton.setAttribute('disabled', '');
    try {
      const impact = await client.previewMerge(place.id, chosen);
      if (target.control.value !== chosen) return;
      previewed = chosen;
      preview.replaceChildren(impactBox(impact, place, others.find(p => p.id === chosen)));
      confirm.removeAttribute('disabled');
      // On a phone the preview and the confirm button sit below the sticky footer, so bring them into view.
      confirm.scrollIntoView?.({ block: 'nearest' });
    } catch (failure) {
      fail(describeError(failure));
    } finally { previewButton.removeAttribute('disabled'); }
  });
  confirm.addEventListener('click', async () => {
    if (busy || isSaving()) return;
    if (!previewed || previewed !== target.control.value) { target.setError('Show what will change first.'); return; }
    busy = true;
    onBusy(true);
    confirm.setAttribute('disabled', '');
    previewButton.setAttribute('disabled', '');
    const chosen = previewed;
    try {
      await client.mergePlaces(place.id, chosen);
      await onMerged(chosen);
    } catch (failure) {
      busy = false;
      onBusy(false);
      previewButton.removeAttribute('disabled');
      if (previewed === target.control.value) confirm.removeAttribute('disabled');
      fail(describeError(failure));
    }
  });
  return [
    h('p', { class: 'hint' }, `Merge “${place.display_name}” (${plural(place.event_count, 'preaching')}) into another location. Merging closes this window and drops unsaved changes to the name and thumbnail.`),
    target.wrapper, h('div', null, previewButton), preview, error, h('div', null, confirm)
  ];
}

function sermonImpactBox(impact, source, target, places) {
  const events = impact.events_to_move || [];
  const versions = impact.versions_to_move || [];
  const references = impact.references_to_move || [];
  const kept = impact.references_kept_on_source || [];
  const placeNames = [...new Set(events.map(e => e.place_id ? (places.find(p => p.id === e.place_id)?.display_name || 'Unknown location') : 'No location'))];
  const renamed = versions.filter(v => v.renamed);
  // The summary comes first so it is on screen without scrolling inside a short phone dialog; the detailed list follows.
  return h('div', { class: 'impact', role: 'status', 'data-impact': '' },
    h('p', null, h('strong', null, `Merging “${source.title}” into “${target.title}” will hide “${source.title}”.`),
      ` Its old address keeps working and opens “${target.title}”.`),
    h('p', { class: 'hint' }, 'Nothing is deleted, and the merge is recorded so it can be put back.'),
    h('p', null, h('strong', null, 'What changes:')),
    h('ul', { class: 'bullets' },
      h('li', null, events.length
        ? `move ${plural(events.length, 'preaching')} (${placeNames.join(', ')}) to “${target.title}”`
        : 'move no preachings'),
      h('li', null, versions.length ? `move ${plural(versions.length, 'version')}: ${versions.map(v => v.label).join(', ')}` : 'move no versions'),
      ...renamed.map(v => h('li', { 'data-renamed': '' }, `rename the version “${v.label}” to “${v.new_label}”, because “${target.title}” already has one with that name`)),
      h('li', null, references.length
        ? `add ${plural(references.length, 'Scripture reference')}: ${references.map(r => r.text).join('; ')}`
        : 'add no Scripture references'),
      kept.length ? h('li', null, `not add ${kept.join('; ')}, which “${target.title}” already has`) : null));
}

/** Fold this sermon into another using the shared sermon picker, requiring a dry-run preview first. */
export function mergeSermonDialog({ client, sermon, others = [], places = [], onDone }) {
  let candidates = [...others];
  const preview = h('div', { class: 'impact-slot' });
  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Merge sermons', { danger: true });
  submit.setAttribute('disabled', '');
  const previewButton = h('button', { type: 'button', class: 'btn', 'data-action': 'preview' }, 'Show what will change');
  // Merge sermons stays off until the dry run of the chosen target is on screen: say so, so a disabled button is explained.
  const gate = h('p', { class: 'hint', 'data-merge-gate': '' }, 'Merge sermons turns on after you choose a sermon and show what will change.');
  let previewed = null;
  let merged = null;
  const clearPreview = ({ keepError = false } = {}) => {
    previewed = null;
    preview.replaceChildren();
    submit.setAttribute('disabled', '');
    setHidden(gate, false);
    if (!keepError) formError.setAttribute('hidden', '');
  };
  const target = createSermonPicker({
    id: uid('merge-target'),
    name: 'target_sermon_id',
    label: 'Merge into',
    placeholder: 'Search sermons by title…',
    required: true,
    autofocus: true,
    hint: 'Choose the sermon to keep. This one is merged into it and hidden.',
    sermons: candidates,
    places,
    excludeIds: [sermon.id],
    includeArchived: false,
    onChange: () => clearPreview()
  });
  previewButton.addEventListener('click', async () => {
    const chosen = target.getValue();
    target.setError('');
    formError.setAttribute('hidden', '');
    if (!chosen) { target.setError('Choose the sermon to merge into.'); target.control.focus(); return; }
    previewButton.setAttribute('disabled', '');
    try {
      const impact = await client.previewSermonMerge(sermon.id, chosen);
      if (target.getValue() !== chosen) return;
      previewed = chosen;
      const targetSermon = candidates.find(s => s.id === chosen) || { id: chosen, title: target.control.value || 'Target sermon' };
      preview.replaceChildren(sermonImpactBox(impact, sermon, targetSermon, places));
      submit.removeAttribute('disabled');
      setHidden(gate, true);
    } catch (error) {
      if (target.getValue() !== chosen) return;
      clearPreview({ keepError: true });
      formError.textContent = describeError(error);
      setHidden(formError, false);
    } finally { previewButton.removeAttribute('disabled'); }
  });
  const form = h('form', { novalidate: true },
    h('p', null, `Merge “${sermon.title}” (${plural(sermon.preaching_events?.length || 0, 'preaching')}) into another sermon.`),
    target.wrapper, h('div', null, previewButton), gate, preview, dialogFooter(formError, node));
  const opened = openDialog({ title: 'Merge into another sermon', body: form, name: 'merge-sermon' });
  dialogApi.close = opened.close;
  // The candidates come from the workspace's sermon-choices endpoint once the dialog is open.
  client?.loadSermonChoices?.().then(list => {
    candidates = list;
    target.updateSermons(list);
  }, error => { formError.textContent = describeError(error); setHidden(formError, false); });
  wireForm({
    form, submit, formError, dialog: opened, onDone: () => onDone?.(merged), fields: { target_sermon_id: target },
    save: async () => {
      if (!previewed || previewed !== target.getValue()) { target.setError('Show what will change first.'); throw new Handled(); }
      target.setDisabled(true);
      previewButton.setAttribute('disabled', '');
      try {
        merged = await client.mergeSermon(sermon.id, previewed);
      } finally {
        target.setDisabled(false);
        previewButton.removeAttribute('disabled');
      }
    },
    onError: error => {
      // Only a transient failure keeps the preview ready for one-click retry; a changed target or stale state requires a fresh dry run.
      const stale = error instanceof ApiError && ['sermon_changed', 'target_archived', 'sermon_merged'].includes(error.code);
      if (stale || !previewed || previewed !== target.getValue()) clearPreview({ keepError: true });
    }
  });
  return opened;
}

export function confirmArchiveDialog({ client, sermon, restore, onDone }) {
  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const verb = restore ? 'Restore' : 'Archive';
  const { submit, node } = actions(dialogApi, verb + ' sermon', { danger: !restore, cancelFirst: true });
  const times = plural(sermon.preaching_events?.length || 0, 'preaching');
  const form = h('form', { novalidate: true },
    h('p', null, restore
      ? `Restore “${sermon.title}” to the active library?`
      : `Archive “${sermon.title}”? It leaves the active library, but its ${times} and versions are kept and you can restore it at any time.`),
    dialogFooter(formError, node));
  const opened = openDialog({ title: `${verb} this sermon?`, body: form, name: 'archive-sermon' });
  dialogApi.close = opened.close;
  wireForm({
    form, submit, formError, fields: {}, dialog: opened, onDone,
    save: () => restore ? client.restoreSermon(sermon.id) : client.archiveSermon(sermon.id)
  });
  return opened;
}

/**
 * Generic confirmation for a consequential action. Cancel has focus, so Enter cannot confirm by
 * accident. `body` is a string or nodes; `save` runs the write and may throw an ApiError.
 */
export function confirmDialog({ title, body, confirmLabel, danger = false, save, onDone }) {
  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, confirmLabel, { danger, cancelFirst: true });
  const form = h('form', { novalidate: true }, ...[body].flat().map(item => typeof item === 'string' ? h('p', null, item) : item), dialogFooter(formError, node));
  const opened = openDialog({ title, body: form, name: 'confirm' });
  dialogApi.close = opened.close;
  wireForm({ form, submit, formError, fields: {}, dialog: opened, onDone, save });
  return opened;
}
