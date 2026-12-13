// Place tools inside the Edit location modal (Owner, Admin and Editor only): the modal's groups are collapsible
// disclosure sections (details, aliases, merge), and this file holds the disclosure and the alias group. There is no
// separate place admin screen, and the place page itself carries no tools. The server still decides every write.
import { h } from '../dom.js';
import { ApiError, describeError } from '../api.js';
import { lineIcon } from './covers.js';

const MAX_ALIAS = 120;

/** An alias as the server reads it: one line, whitespace collapsed, at most 120 characters. Returns { alias } or { error }. */
export function cleanAlias(value) {
  const alias = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!alias) return { error: 'Enter another name for this location.' };
  if (alias.length > MAX_ALIAS) return { error: `Keep it to ${MAX_ALIAS} characters or fewer.` };
  return { alias };
}

/** One collapsible group: a heading button (aria-expanded, aria-controls, Enter and Space) that shows or hides its body. Opening one leaves the others as they are. */
export function disclosure({ name, title, open = false, children }) {
  const bodyId = `place-tool-${name}`;
  const setOpen = expand => {
    toggle.setAttribute('aria-expanded', String(expand));
    if (expand) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', '');
  };
  const toggle = h('button', {
    type: 'button', class: 'tool-toggle', id: `${bodyId}-toggle`, 'data-tool-toggle': name, 'aria-expanded': String(open), 'aria-controls': bodyId,
    onclick: () => setOpen(toggle.getAttribute('aria-expanded') !== 'true')
  }, h('span', { class: 'tool-chev', 'aria-hidden': 'true' }, lineIcon('chevronRight', 16)), title);
  const panel = h('div', { class: 'tool-body', id: bodyId, role: 'group', 'aria-labelledby': `${bodyId}-toggle`, hidden: open ? null : true }, ...children);
  const section = h('section', { class: 'place-tool', 'data-tool': name }, h('h3', { class: 'sub-heading' }, toggle), panel);
  /** Opens the group, so a message about a field inside it is never hidden. */
  section.expand = () => setOpen(true);
  return section;
}

/**
 * The aliases group's body: the other names with a Remove button each, and an Add alias box. `addAlias` and
 * `removeAlias` resolve to the saved place (its aliases) or throw an ApiError, which is shown under the box.
 */
export function aliasTool({ place, addAlias, removeAlias }) {
  let aliases = [...(place.aliases || [])];
  const list = h('div', { class: 'alias-list-slot' });
  const input = h('input', {
    id: 'place-alias-input', class: 'input', type: 'text', name: 'alias', maxlength: MAX_ALIAS, autocomplete: 'off',
    'aria-describedby': 'place-alias-error', placeholder: 'Another name'
  });
  const error = h('p', { class: 'form-error', id: 'place-alias-error', role: 'alert', hidden: true });
  const submit = h('button', { type: 'button', class: 'btn btn-touch', 'data-action': 'add-alias' }, lineIcon('plus', 16), 'Add alias');
  const show = message => {
    error.textContent = message;
    if (message) { error.removeAttribute('hidden'); input.setAttribute('aria-invalid', 'true'); } else { error.setAttribute('hidden', ''); input.removeAttribute('aria-invalid'); }
  };
  let busy = false;
  const setBusy = value => {
    busy = value;
    for (const button of [submit, ...list.querySelectorAll('[data-action="remove-alias"]')]) {
      if (value) button.setAttribute('disabled', ''); else button.removeAttribute('disabled');
    }
  };
  const draw = () => {
    if (!aliases.length) { list.replaceChildren(h('p', { class: 'muted', 'data-alias-empty': '' }, 'No other names yet.')); return; }
    list.replaceChildren(h('ul', { class: 'alias-list', 'aria-label': 'Other names for this location' },
      ...aliases.map(alias => {
        const remove = h('button', {
          type: 'button', class: 'btn btn-sm btn-touch', 'data-action': 'remove-alias', 'data-alias': alias, 'aria-label': `Remove alias ${alias}`,
          onclick: async () => {
            if (busy) return;
            setBusy(true);
            show('');
            try {
              aliases = (await removeAlias(alias))?.aliases ?? aliases.filter(a => a !== alias);
            } catch (failure) {
              if (failure instanceof ApiError && failure.status === 404) aliases = aliases.filter(a => a !== alias);
              show(describeError(failure));
            }
            draw();
            setBusy(false);
          }
        }, lineIcon('close', 14), 'Remove');
        return h('li', { class: 'alias-row', 'data-alias': alias }, h('span', { class: 'alias-name' }, alias), remove);
      })));
  };
  const add = async () => {
    if (busy) return;
    const cleaned = cleanAlias(input.value);
    show(cleaned.error || '');
    if (cleaned.error) { input.focus(); return; }
    setBusy(true);
    try {
      aliases = (await addAlias(cleaned.alias))?.aliases ?? [...aliases, cleaned.alias];
      input.value = '';
      draw();
    } catch (failure) {
      show(describeError(failure));
    } finally {
      setBusy(false);
      input.focus();
    }
  };
  submit.addEventListener('click', add);
  // The modal's form must not submit (and save the details) when Enter is pressed in this box.
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.isComposing) add(); // Enter that confirms an IME candidate is not a submit
  });
  draw();
  return [
    h('p', { class: 'hint' }, 'Imports that use one of these names land on this location. Names you add or remove here are saved right away.'),
    list,
    h('div', { class: 'alias-form' },
      h('label', { class: 'sr-only', for: 'place-alias-input' }, 'Add another name for this location'),
      h('div', { class: 'alias-form-row' }, input, submit),
      error)
  ];
}
