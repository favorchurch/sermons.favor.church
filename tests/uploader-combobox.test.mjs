// Uploaders (a drop zone and a filename chip, never the raw browser control) and the Add preaching location combobox.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';
import { field, filePicker } from '../public/assets/js/dom.js';
import { placeCombobox } from '../public/assets/js/views/place-combobox.js';

const withDom = run => {
  const document = new FakeDocument();
  globalThis.document = document;
  try { return run(document); } finally { delete globalThis.document; }
};
const places = [
  { id: 'p1', display_name: 'Harbor Chapel', city: 'Manila', country: 'Philippines' },
  { id: 'p2', display_name: 'Lakeside Hall', city: 'Brisbane', country: 'Australia' },
  { id: 'p3', display_name: 'Harbor Annex', city: null, country: null }
];
const key = (target, name) => { let prevented = false, stopped = false; target.dispatch('keydown', { key: name, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } }); return { prevented, stopped }; };
const options = root => all(root, e => e.getAttribute('role') === 'option');
const labels = root => options(root).map(o => textOf(one(o, e => e.hasClass('combo-option-name'))));

test('a file field is a drop zone, not the raw control: the native input stays for keyboard and screen readers', () => withDom(() => {
  const f = field({ label: 'PDF notes (optional)', name: 'pdf', type: 'file', prompt: 'Choose a PDF', hint: 'Attaches as a new version.' });
  const input = f.control;
  assert.equal(input.getAttribute('type'), 'file');
  assert.ok(input.hasClass('file-native'), 'the native input is visually hidden, not removed');
  assert.equal(input.getAttribute('hidden'), null, 'and not display:none, so Tab still reaches it');
  const zone = one(f.wrapper, e => e.hasAttribute('data-file-drop'));
  assert.match(textOf(zone), /Choose a PDF/);
  assert.match(textOf(zone), /or drop it here/);
  assert.equal(zone.getAttribute('aria-hidden'), 'true', 'the zone is for pointer and touch; the input has the name');
  assert.match(textOf(f.wrapper), /Attaches as a new version\./, 'helper text stays');
  assert.doesNotMatch(textOf(f.wrapper), /No file chosen/);
  const chip = one(f.wrapper, e => e.hasAttribute('data-file-chip'));
  assert.ok(chip.hasAttribute('hidden'), 'no chip before a file is chosen');
}));

test('choosing a file shows a chip with its name and size, and Remove puts the zone back', () => withDom(() => {
  const f = field({ label: 'PDF notes', name: 'pdf', type: 'file' });
  const input = f.control;
  const chip = one(f.wrapper, e => e.hasAttribute('data-file-chip'));
  const zone = one(f.wrapper, e => e.hasAttribute('data-file-drop'));
  input.files = [{ name: 'harbor-notes.pdf', size: 3 * 1048576, type: 'application/pdf' }];
  input.dispatch('change');
  assert.ok(!chip.hasAttribute('hidden'));
  assert.ok(zone.hasAttribute('hidden'), 'the zone steps aside while a file is chosen');
  assert.match(textOf(chip), /harbor-notes\.pdf/);
  assert.match(textOf(chip), /3\.0 MB/);
  assert.deepEqual(all(chip, e => e.tag === 'button').map(b => textOf(b)), ['Replace', 'Remove']);
  // A browser empties `files` when value is set to ''; the fake does not.
  Object.defineProperty(input, 'value', { get() { return this._value ?? ''; }, set(v) { this._value = String(v); if (v === '') this.files = []; } });
  let changes = 0;
  input.addEventListener('change', () => { changes++; });
  one(chip, e => e.getAttribute('data-action') === 'remove-file').dispatch('click');
  assert.equal(input.value, '', 'the choice is cleared');
  assert.ok(chip.hasAttribute('hidden'));
  assert.ok(!zone.hasAttribute('hidden'));
  assert.equal(changes, 1, 'Remove tells the form the file changed');
}));

test('a file the form refuses is not shown as chosen, and the zone stays beside the error', () => withDom(() => {
  const f = field({ label: 'Thumbnail', name: 'thumbnail', type: 'file' });
  const chip = one(f.wrapper, e => e.hasAttribute('data-file-chip'));
  const zone = one(f.wrapper, e => e.hasAttribute('data-file-drop'));
  f.control.files = [{ name: 'x.gif', size: 10, type: 'image/gif' }];
  f.control.dispatch('change');
  f.setError('Choose a PNG, JPEG or WebP image.');
  assert.ok(chip.hasAttribute('hidden'));
  assert.ok(!zone.hasAttribute('hidden'));
  assert.equal(f.control.getAttribute('aria-invalid'), 'true');
  f.setError('');
  assert.ok(!chip.hasAttribute('hidden'), 'clearing the error shows the chosen file again');
}));

test('a dropped file is taken as the choice and announced to the form as a change', () => withDom(() => {
  const input = globalThis.document.make('input'); input.setAttribute('type', 'file');
  const { node } = filePicker(input, { prompt: 'Choose a PDF' });
  let changes = 0;
  input.addEventListener('change', () => { changes++; });
  const zone = one(node, e => e.hasAttribute('data-file-drop'));
  let prevented = false;
  zone.dispatch('dragover', { preventDefault() { prevented = true; } });
  assert.ok(prevented && zone.hasAttribute('data-dragover'), 'dragging over highlights the zone');
  zone.dispatch('drop', { preventDefault() {}, dataTransfer: { files: [{ name: 'dropped.pdf', size: 2048, type: 'application/pdf' }] } });
  assert.ok(!zone.hasAttribute('data-dragover'));
  assert.equal(input.files[0].name, 'dropped.pdf');
  assert.equal(changes, 1);
  assert.match(textOf(node), /dropped\.pdf/);
}));

test('the location combobox follows the ARIA combobox pattern', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', hint: 'Use No location if unknown.', places });
  const input = combo.input;
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.equal(input.getAttribute('aria-autocomplete'), 'list');
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  assert.equal(input.getAttribute('aria-controls'), combo.list.getAttribute('id'));
  assert.equal(combo.list.getAttribute('role'), 'listbox');
  assert.ok(combo.list.hasAttribute('hidden'), 'closed until asked');
  assert.equal(one(combo.wrapper, e => e.tag === 'label').getAttribute('for'), input.getAttribute('id'), 'the label names the box');
  assert.equal(combo.control.getAttribute('type'), 'hidden');
  assert.equal(combo.control.value, '', 'No location by default');
  assert.equal(input.value, 'No location');
}));

test('the list opens on ArrowDown with No location first, every location with a church icon, and Add a new location last', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places });
  key(combo.input, 'ArrowDown');
  assert.equal(combo.input.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(labels(combo.list), ['No location', 'Harbor Chapel', 'Lakeside Hall', 'Harbor Annex', 'Add a new location\u2026']);
  assert.deepEqual(options(combo.list).map(o => o.getAttribute('data-value')), ['', 'p1', 'p2', 'p3', '__new__']);
  const [none, first, , , add] = options(combo.list);
  assert.ok(all(first, e => e.tag === 'svg').length === 1, 'a location row has an icon');
  assert.ok(all(none, e => e.tag === 'svg').length === 1 && all(add, e => e.tag === 'svg').length === 1);
  assert.equal(options(combo.list).filter(o => o.getAttribute('aria-selected') === 'true').length, 1);
  assert.equal(combo.input.getAttribute('aria-activedescendant'), none.getAttribute('id'), 'the active row is the current choice');
}));

test('typing filters by name, city or country, keeping No location and Add a new location', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places });
  combo.input.value = 'harbor';
  combo.input.dispatch('input');
  assert.deepEqual(labels(combo.list), ['No location', 'Harbor Chapel', 'Harbor Annex', 'Add a new location\u2026']);
  combo.input.value = 'austra';
  combo.input.dispatch('input');
  assert.deepEqual(labels(combo.list), ['No location', 'Lakeside Hall', 'Add a new location\u2026'], 'country matches');
  combo.input.value = 'zzz';
  combo.input.dispatch('input');
  assert.deepEqual(labels(combo.list), ['No location', 'Add a new location\u2026']);
  assert.match(textOf(one(combo.wrapper, e => e.getAttribute('role') === 'status')), /No locations found/);
}));

test('Arrow keys move the active row, Enter chooses it without submitting, and Escape closes without closing the dialog', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places });
  let changes = 0;
  combo.control.addEventListener('change', () => { changes++; });
  combo.input.value = 'harbor';
  combo.input.dispatch('input');
  const active = () => combo.input.getAttribute('aria-activedescendant');
  const ids = options(combo.list).map(o => o.getAttribute('id'));
  assert.equal(active(), ids[1], 'a typed search lands on its first match');
  key(combo.input, 'ArrowDown');
  assert.equal(active(), ids[2]);
  key(combo.input, 'ArrowUp'); key(combo.input, 'ArrowUp'); key(combo.input, 'ArrowUp');
  assert.equal(active(), ids[ids.length - 1], 'it wraps from the top to the last row');
  key(combo.input, 'ArrowDown');
  const esc = key(combo.input, 'Escape');
  assert.ok(esc.prevented && esc.stopped, 'Escape is consumed while the list is open');
  assert.equal(combo.input.getAttribute('aria-expanded'), 'false');
  assert.equal(combo.input.value, 'No location', 'the text goes back to the chosen name');
  assert.equal(changes, 0);
  const closedEsc = key(combo.input, 'Escape');
  assert.ok(!closedEsc.stopped, 'with the list closed Escape reaches the dialog');
  combo.input.value = 'lake';
  combo.input.dispatch('input');
  const enter = key(combo.input, 'Enter');
  assert.ok(enter.prevented, 'Enter chooses the row instead of submitting the form');
  assert.equal(combo.control.value, 'p2');
  assert.equal(combo.input.value, 'Lakeside Hall');
  assert.equal(changes, 1);
  assert.equal(combo.input.getAttribute('aria-expanded'), 'false');
  assert.equal(key(combo.input, 'Enter').prevented, false, 'with the list closed Enter submits as usual');
}));

test('clicking a row chooses it; No location and Add a new location give their values; leaving the box restores the name', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places, value: 'p1' });
  assert.equal(combo.input.value, 'Harbor Chapel', 'a preselected location shows its name');
  const values = [];
  combo.control.addEventListener('change', () => values.push(combo.control.value));
  key(combo.input, 'ArrowDown');
  options(combo.list)[0].dispatch('click');
  assert.deepEqual(values, ['']);
  assert.equal(combo.input.value, 'No location');
  combo.input.value = 'Fresh Hall';
  combo.input.dispatch('input');
  const add = options(combo.list).at(-1);
  add.dispatch('click');
  assert.deepEqual(values, ['', '__new__']);
  assert.equal(combo.typed, 'Fresh Hall', 'what was typed is kept for the new name');
  combo.input.value = 'half-typed';
  combo.input.dispatch('input');
  combo.input.dispatch('blur');
  assert.equal(combo.input.value, 'Add a new location\u2026', 'blur settles the text on the chosen row');
  assert.equal(combo.input.getAttribute('aria-expanded'), 'false');
  assert.equal(combo.control.value, '__new__', 'nothing was changed by half-typing');
}));

test('typing a location name exactly and tabbing away chooses it', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places });
  combo.input.value = 'lakeside hall';
  combo.input.dispatch('input');
  combo.input.dispatch('blur');
  assert.equal(combo.control.value, 'p2');
  assert.equal(combo.input.value, 'Lakeside Hall');
}));

test('the combobox lists at most 100 rows and says to keep typing', () => withDom(() => {
  const many = Array.from({ length: 150 }, (_, i) => ({ id: 'x' + i, display_name: 'Place ' + String(i).padStart(3, '0') }));
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places: many });
  key(combo.input, 'ArrowDown');
  assert.equal(options(combo.list).length, 102, 'No location, 100 places and Add a new location');
  assert.match(textOf(combo.list), /50 more\. Keep typing/);
  combo.input.value = 'Place 149';
  combo.input.dispatch('input');
  assert.deepEqual(options(combo.list).map(o => o.getAttribute('data-value')), ['', 'x149', '__new__']);
}));

test('a preselected location whose list has not arrived yet says Loading, then shows its name', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places: [], value: 'p1' });
  assert.equal(combo.input.value, 'Loading locations\u2026');
  assert.equal(combo.control.value, 'p1', 'the choice is kept meanwhile');
  combo.setPlaces(places);
  assert.equal(combo.input.value, 'Harbor Chapel');
  const gone = placeCombobox({ label: 'Location', name: 'place_id', places, value: 'nope' });
  assert.equal(gone.input.value, 'Unknown location', 'an id the list does not hold is named, not silently swapped');
}));

test('setError marks the box invalid and shows the message', () => withDom(() => {
  const combo = placeCombobox({ label: 'Location', name: 'place_id', places });
  combo.setError('Pick a location.');
  assert.equal(combo.input.getAttribute('aria-invalid'), 'true');
  assert.match(textOf(combo.wrapper), /Pick a location\./);
  combo.setError('');
  assert.equal(combo.input.getAttribute('aria-invalid'), null);
}));
