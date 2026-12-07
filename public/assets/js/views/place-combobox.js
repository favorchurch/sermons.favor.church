// A search-as-you-type location picker (ARIA 1.2 editable combobox with a listbox popup). The text box filters
// the workspace's locations as you type; the chosen value lives in a hidden input named like the old <select>, so
// the form reads it the same way: '' is No location, '__new__' is "Add a new location…", anything else is a place id.
import { h, uid } from '../dom.js';
import { lineIcon } from './covers.js';

export const NO_PLACE = '';
export const NEW_PLACE = '__new__';
const MAX_ROWS = 100;
const NONE_LABEL = 'No location';
const NEW_LABEL = 'Add a new location\u2026';

export function placeCombobox({ label, name, hint = '', places = [], value = NO_PLACE, autofocus = false }) {
  const id = uid('f-' + name);
  const listId = id + '-list';
  const hintId = hint ? id + '-hint' : null;
  const errorId = id + '-error';
  let known = [...places];
  let listed = places.length > 0; // false until the workspace's locations have arrived
  let selected = value;
  let active = -1;
  let dirty = false; // the text is a search, not just the chosen name
  let entries = [];
  let nodes = [];
  let typedText = '';

  const hidden = h('input', { type: 'hidden', name });
  hidden.value = selected;
  const input = h('input', {
    id, type: 'text', class: 'input combo-input', role: 'combobox', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    placeholder: 'Search locations', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId,
    'aria-describedby': [hintId, errorId].filter(Boolean).join(' '), 'data-autofocus': autofocus
  });
  const list = h('ul', { id: listId, class: 'combo-list', role: 'listbox', 'aria-label': label, hidden: true, onmousedown: event => event.preventDefault() });
  const status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const error = h('p', { class: 'field-error', id: errorId, hidden: true });
  // The form focuses a field by its control: that is the visible box, not the hidden input.
  hidden.focus = () => input.focus();

  const labelFor = v => v === NO_PLACE ? NONE_LABEL : v === NEW_PLACE ? NEW_LABEL : (known.find(p => p.id === v)?.display_name || (listed ? 'Unknown location' : 'Loading locations\u2026'));
  const isOpen = () => !list.hasAttribute('hidden');

  function build() {
    const needle = dirty ? input.value.trim().toLowerCase() : '';
    const matches = known.filter(p => !needle || [p.display_name, p.city, p.country].some(s => String(s || '').toLowerCase().includes(needle)));
    const shown = matches.slice(0, MAX_ROWS);
    entries = [
      { value: NO_PLACE, label: NONE_LABEL, icon: 'pin' },
      ...shown.map(p => ({ value: p.id, label: p.display_name, detail: [p.city, p.country].filter(Boolean).join(', '), icon: 'church' })),
      { value: NEW_PLACE, label: NEW_LABEL, icon: 'plus' }
    ];
    nodes = entries.map((entry, index) => h('li', {
      id: `${id}-opt-${index}`, role: 'option', class: 'combo-option', 'data-value': entry.value, 'aria-selected': String(entry.value === selected),
      onmousedown: event => event.preventDefault(),
      onclick: () => choose(entry)
    }, lineIcon(entry.icon, 16), h('span', { class: 'combo-option-name' }, entry.label),
    entry.detail ? h('span', { class: 'combo-option-detail' }, entry.detail) : null));
    list.replaceChildren(...nodes);
    const extra = matches.length - shown.length;
    if (extra > 0) list.append(h('li', { class: 'combo-more', role: 'presentation' }, `${extra} more. Keep typing to narrow the list.`));
    status.textContent = needle ? (matches.length ? `${matches.length} ${matches.length === 1 ? 'location' : 'locations'} found.` : 'No locations found.') : '';
    setActive(Math.min(active, entries.length - 1));
  }
  function setActive(index) {
    active = index;
    nodes.forEach((node, i) => node.setAttribute('data-active', i === active ? 'true' : 'false'));
    if (active >= 0) {
      input.setAttribute('aria-activedescendant', `${id}-opt-${active}`);
      nodes[active]?.scrollIntoView?.({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function open() {
    build();
    list.removeAttribute('hidden');
    input.setAttribute('aria-expanded', 'true');
    // The typed search lands on its first real match; with nothing typed, on the current choice.
    const at = dirty ? (entries.length > 2 ? 1 : -1) : entries.findIndex(e => e.value === selected);
    setActive(at);
  }
  function close() {
    list.setAttribute('hidden', '');
    input.setAttribute('aria-expanded', 'false');
    setActive(-1);
  }
  function settle() { dirty = false; input.value = labelFor(selected); }
  function choose(entry) {
    typedText = dirty ? input.value.trim() : '';
    const changed = entry.value !== selected;
    selected = entry.value;
    hidden.value = selected;
    settle();
    close();
    if (changed || selected === NEW_PLACE) hidden.dispatchEvent(new Event('change', { bubbles: true }));
  }

  input.value = labelFor(selected);
  input.addEventListener('focus', () => input.select?.());
  input.addEventListener('click', () => { if (!isOpen()) open(); });
  input.addEventListener('input', () => { dirty = true; open(); });
  input.addEventListener('blur', () => {
    if (dirty) {
      const text = input.value.trim().toLowerCase();
      const exact = text ? known.find(p => String(p.display_name).toLowerCase() === text) : null;
      if (exact && exact.id !== selected) { choose({ value: exact.id }); return; }
    }
    settle();
    close();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen()) { open(); return; }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + entries.length) % entries.length);
    } else if (event.key === 'Enter' && isOpen()) {
      event.preventDefault(); // choosing a row must not also submit the form
      if (active >= 0) choose(entries[active]); else close();
    } else if (event.key === 'Escape' && isOpen()) {
      event.preventDefault();
      event.stopPropagation(); // closes the list, not the dialog
      settle();
      close();
    } else if (event.key === 'Tab') {
      // Tab leaves; blur settles the text.
    }
  });

  const wrapper = h('div', { class: 'field combo-field' },
    h('label', { for: id }, label),
    h('div', { class: 'combo' }, input, hidden, list),
    status,
    hint ? h('p', { class: 'hint', id: hintId }, hint) : null,
    error);
  return {
    wrapper, control: hidden, input, list,
    /** What was typed before the last row was chosen: "Add a new location…" starts from it. */
    get typed() { return typedText; },
    setPlaces(next) { known = [...next]; listed = true; if (isOpen()) build(); settle(); },
    /** Choose a value from code (a place just created): no change event. */
    select(next) { selected = next; hidden.value = next; settle(); if (isOpen()) build(); },
    setError(message) {
      error.textContent = message || '';
      if (message) { error.removeAttribute('hidden'); input.setAttribute('aria-invalid', 'true'); }
      else { error.setAttribute('hidden', ''); input.removeAttribute('aria-invalid'); }
    }
  };
}
