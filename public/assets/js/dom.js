// Tiny element builder. All text goes through text nodes, so nothing from the API is ever
// parsed as HTML. Styles are set through the CSSOM (allowed by the CSP), never as attributes.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'style') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, String(v));
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
}

export const mount = (root, ...nodes) => root.replaceChildren(...nodes.flat(Infinity).filter(Boolean));

let counter = 0;
export const uid = prefix => `${prefix}-${++counter}`;

export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Where Tab should land to keep focus inside a dialog, or null to let the browser move it normally. */
export function wrapFocus(index, count, shift) {
  if (count === 0) return 0;
  if (shift && index <= 0) return count - 1;
  if (!shift && index === count - 1) return 0;
  return null;
}

/**
 * Modal dialog on the native <dialog> element: the page behind it is inert, Escape closes it
 * and focus returns to whatever opened it. Tab is also wrapped explicitly so focus cannot
 * leave the dialog in browsers that let it reach the address bar.
 */
const openDialogs = new Set();

/** Close every open dialog: a modal belongs to the page it was opened on. */
export function closeOpenDialogs() {
  for (const dialog of [...openDialogs]) if (dialog.open) dialog.close();
}

/**
 * Focus an element and mark it so the focus ring shows whichever way the dialog was closed.
 * A browser only draws :focus-visible after keyboard use, so a close by mouse (Cancel, Close) would
 * return focus to the opener with no visible sign. The mark goes when focus leaves.
 */
export function focusWithRing(el) {
  el.focus();
  // A control that could not take focus (hidden by now, or <body>) is left unmarked, or the ring would show later.
  if (typeof el.setAttribute !== 'function' || document.activeElement !== el || el === document.body) return;
  el.setAttribute('data-focus-return', '');
  el.addEventListener?.('blur', () => el.removeAttribute('data-focus-return'), { once: true });
}

export function openDialog({ title, body, name }) {
  const opener = document.activeElement;
  const saved = rememberFocus();
  const titleId = uid('dialog-title');
  let dialog;
  // While its form is saving, the dialog stays open: Escape, Close and Cancel wait for the save to settle.
  const saving = () => Boolean(dialog.querySelector('form[aria-busy="true"]'));
  const close = () => { if (dialog.open && !saving()) dialog.close(); };
  dialog = h('dialog', { class: 'dialog', 'aria-labelledby': titleId, 'data-dialog': name },
    h('div', { class: 'dialog-head' },
      h('h2', { id: titleId }, title),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close dialog', 'data-action': 'close-dialog', onclick: close }, '×')),
    body);
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const items = [...dialog.querySelectorAll(FOCUSABLE)].filter(item => !item.closest('[hidden]'));
    const target = wrapFocus(items.indexOf(document.activeElement), items.length, event.shiftKey);
    if (target !== null) { event.preventDefault(); items[target]?.focus(); }
  });
  dialog.addEventListener('cancel', event => { if (saving()) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    openDialogs.delete(dialog);
    dialog.remove();
    if (opener && typeof opener.focus === 'function' && opener.isConnected !== false) focusWithRing(opener);
    // The page behind the dialog was re-rendered while it was open, so the opener is gone: focus its replacement.
    else if (saved) restoreFocus(document.body.querySelector('main') || document.body, saved, focusWithRing);
  });
  document.body.append(dialog);
  openDialogs.add(dialog);
  dialog.showModal();
  // A visual capture can wait for the dialog's opening animation, including reduced-motion mode.
  if (typeof requestAnimationFrame === 'function' && typeof dialog.getAnimations === 'function') {
    dialog.setAttribute('data-animation-pending', '');
    requestAnimationFrame(() => {
      Promise.allSettled(dialog.getAnimations().map(animation => animation.finished))
        .then(() => dialog.removeAttribute('data-animation-pending'));
    });
  }
  const first = dialog.querySelector('[data-autofocus]') || dialog.querySelector(FOCUSABLE);
  first?.focus();
  return { close, dialog };
}

const tagOf = el => (el.tagName ? el.tagName.toLowerCase() : el.tag);
const nameOf = el => (el.getAttribute('aria-label') || el.textContent || '').trim();

const sameControl = (el, saved) => (saved.name && el.getAttribute('name') === saved.name) || (saved.text && nameOf(el) === saved.text);

/**
 * What has keyboard focus inside the page (<main>), or null. Taken before a re-render replaces that element.
 * `nth` is its position among the controls that look the same (the third "Rename" button), so a list of
 * identical buttons gives focus back to the same row, not the first.
 */
export function rememberFocus() {
  const el = document.activeElement;
  if (!el || el === document.body || !el.closest) return null;
  const main = el.closest('main');
  if (!main) return null;
  const saved = { id: el.getAttribute('id'), tag: tagOf(el), name: el.getAttribute('name'), text: nameOf(el), ring: el.hasAttribute('data-focus-return') };
  saved.nth = Math.max(0, [...main.querySelectorAll(saved.tag)].filter(item => sameControl(item, saved)).indexOf(el));
  return saved;
}

/**
 * After a re-render replaced the focused element, put focus on its replacement: same id, else the same
 * tag with the same name or label (the same position among identical ones, or the last one left if the
 * list got shorter). Failing that, the page heading, so focus is never dropped on <body>.
 */
export function restoreFocus(root, saved, focus = el => el.focus()) {
  const active = document.activeElement;
  if (!saved || (active && active !== document.body && active.isConnected)) return false;
  const byId = saved.id ? root.querySelector(`[id="${saved.id.replace(/(["\\])/g, '\\$1')}"]`) : null;
  const same = byId ? [] : [...root.querySelectorAll(saved.tag)].filter(el => sameControl(el, saved));
  const target = byId || same[Math.min(saved.nth ?? 0, same.length - 1)]
    || root.querySelector('#sermon-title') || root.querySelector('#page-title');
  if (!target) return false;
  // A replacement for a control that showed a returned-focus ring keeps showing it.
  (saved.ring ? focusWithRing : focus)(target);
  return true;
}

const fileSize = bytes => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Wraps a native file input in the app's own picker: a drop zone that opens the chooser (or takes a dropped file) and, once a
 * file is chosen, a chip with its name and size plus Replace and Remove. The input stays the control (visually hidden but
 * focusable, so Tab, Enter and Space and a screen reader still use it); the zone is for pointer, touch and drag. `refresh()`
 * redraws after the file or the field's error changes.
 */
export function filePicker(input, { prompt = 'Choose a file', drop = 'or drop it here' } = {}) {
  if (!input.getAttribute('id')) input.setAttribute('id', uid('file'));
  input.setAttribute('class', [input.getAttribute('class'), 'file-native'].filter(Boolean).join(' '));
  const open = () => input.click();
  const zone = h('div', { class: 'file-drop', 'aria-hidden': 'true', 'data-file-drop': '', onclick: open },
    h('span', { class: 'file-drop-prompt' }, prompt),
    h('span', { class: 'file-drop-sub' }, drop));
  const name = h('span', { class: 'file-chip-name' });
  const size = h('span', { class: 'file-chip-size' });
  const chip = h('div', { class: 'file-chip', 'data-file-chip': '', role: 'group', 'aria-live': 'polite', hidden: true },
    h('span', { class: 'file-chip-file' }, name, size),
    h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'data-action': 'replace-file', onclick: open }, 'Replace'),
    h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'data-action': 'remove-file', onclick: () => {
      input.value = '';
      refresh();
      input.dispatchEvent?.(new Event('change', { bubbles: true }));
    } }, 'Remove'));
  const setHidden = (el, hide) => { if (hide) el.setAttribute('hidden', ''); else el.removeAttribute('hidden'); };
  function refresh() {
    const file = input.files?.[0] || null;
    // A file the form refused is not shown as chosen: the zone comes back beside the error.
    const shown = Boolean(file) && input.getAttribute('aria-invalid') !== 'true';
    name.textContent = shown ? String(file.name || '') : '';
    size.textContent = shown && Number.isFinite(file.size) ? ` · ${fileSize(file.size)}` : '';
    setHidden(chip, !shown);
    setHidden(zone, shown);
  }
  input.addEventListener('change', refresh);
  const over = on => { if (on) zone.setAttribute('data-dragover', ''); else zone.removeAttribute('data-dragover'); };
  zone.addEventListener('dragover', event => { event.preventDefault(); over(true); });
  zone.addEventListener('dragleave', () => over(false));
  zone.addEventListener('drop', event => {
    event.preventDefault();
    over(false);
    const dropped = event.dataTransfer?.files;
    if (!dropped?.length) return;
    try { const transfer = new DataTransfer(); transfer.items.add(dropped[0]); input.files = transfer.files; } catch { input.files = dropped; }
    refresh();
    input.dispatchEvent?.(new Event('change', { bubbles: true }));
  });
  const node = h('div', { class: 'file-picker', 'data-file-picker': '' }, input, zone, chip);
  refresh();
  return { node, refresh };
}

/** Labelled form control with a hint and an error slot wired up through aria-describedby. */
export function field({ label, name, type = 'text', value = '', hint = '', required = false, maxlength, multiline = false, rows = 4, children = null, autofocus = false, prompt = undefined }) {
  const id = uid('f-' + name);
  const hintId = hint ? id + '-hint' : null;
  const errorId = id + '-error';
  const props = {
    id, name, required, maxlength, 'aria-describedby': [hintId, errorId].filter(Boolean).join(' '),
    'data-autofocus': autofocus
  };
  const control = children
    ? h('select', props, children)
    : multiline
      ? h('textarea', { ...props, rows }, value)
      : h('input', { ...props, type, value });
  const picker = type === 'file' && !children && !multiline ? filePicker(control, prompt ? { prompt } : undefined) : null;
  const error = h('p', { class: 'field-error', id: errorId, hidden: true });
  const wrapper = h('div', { class: 'field' },
    h('label', { for: id }, label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
    picker ? picker.node : control,
    hint ? h('p', { class: 'hint', id: hintId }, hint) : null,
    error);
  return {
    wrapper, control,
    refresh: () => picker?.refresh(),
    setError(message) {
      error.textContent = message || '';
      if (message) { error.removeAttribute('hidden'); control.setAttribute('aria-invalid', 'true'); }
      else { error.setAttribute('hidden', ''); control.removeAttribute('aria-invalid'); }
      picker?.refresh();
    }
  };
}
