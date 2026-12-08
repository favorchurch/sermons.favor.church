// Search-as-you-type location picker with church icon, "No location", and "Add a new location…" (DESIGN.md rule 21).
import { h } from '../dom.js';
import { placeSubtitle } from '../locations-model.js';
import { foldText } from '../text.js';
import { createCombobox } from './combobox.js';
import { lineIcon } from './covers.js';

export const NEW_LOCATION_VALUE = '__new__';

/** Create a searchable location combobox with church icon rows, "No location", and "Add a new location…". */
export function createLocationPicker({
  id,
  name = 'place_id',
  label = 'Location',
  hint = 'Use No location if unknown.',
  autofocus = false,
  places = [],
  initialPlaceId = '',
  onChange
}) {
  let knownPlaces = [...places];

  const resolveText = placeId => {
    if (!placeId) return 'No location';
    if (placeId === NEW_LOCATION_VALUE) return 'Add a new location…';
    return knownPlaces.find(p => p.id === placeId)?.display_name || 'No location';
  };

  const combo = createCombobox({
    id,
    name,
    label,
    hint,
    placeholder: 'Search locations…',
    autofocus,
    initialValue: initialPlaceId || '',
    initialText: resolveText(initialPlaceId || ''),
    openOnEmpty: true,
    openOnFocus: true,
    allowEmptySelection: true,
    emptyText: 'No matching locations',
    controlDataAttrs: { 'data-location-picker': '' },
    getItems: query => {
      const currentVal = combo.getValue();
      const currentLabel = resolveText(currentVal);
      const q = foldText(query === currentLabel ? '' : query);
      const terms = q.split(/\s+/).filter(Boolean);
      const filtered = terms.length
        ? knownPlaces.filter(p => {
          const hay = foldText([p.display_name, p.city, p.country, ...(p.aliases || [])].join(' '));
          return terms.every(t => hay.includes(t));
        })
        : knownPlaces;
      const items = [];
      if (!terms.length || 'no location'.includes(q)) {
        items.push({ value: '', label: 'No location', displayText: 'No location', kind: 'none', sub: 'Unknown or unplaced' });
      }
      for (const place of filtered) {
        items.push({
          value: place.id,
          label: place.display_name,
          displayText: place.display_name,
          kind: 'place',
          sub: placeSubtitle(place),
          place
        });
      }
      items.push({
        value: NEW_LOCATION_VALUE,
        label: 'Add a new location…',
        displayText: 'Add a new location…',
        kind: 'new',
        sub: 'Create a new place now'
      });
      return items;
    },
    renderItem: item => h('div', { class: 'sermon-opt location-opt' },
      h('span', { class: 'sermon-opt-icon', 'aria-hidden': 'true' },
        lineIcon(item.kind === 'new' ? 'plus' : item.kind === 'none' ? 'pin' : 'church', 16)),
      h('div', { class: 'sermon-opt-copy' },
        h('div', { class: 'sermon-opt-top' },
          h('span', { class: 'sermon-opt-title' }, item.label)),
        item.sub ? h('div', { class: 'sermon-opt-meta' }, item.sub) : null)),
    onSelect: item => {
      onChange?.(item.value, item.place || null);
    },
    onInput: (_value, info) => {
      if (info.previousValue === NEW_LOCATION_VALUE) onChange?.('', null);
    },
    onBlur: () => {
      const val = combo.getValue();
      const resolved = resolveText(val);
      if (combo.control.value !== resolved) combo.setText(resolved);
    },
    onClear: () => {
      combo.setValue('', 'No location');
      onChange?.('', null);
    }
  });

  return {
    ...combo,
    getValue: () => combo.getValue(),
    setPlace(placeId) {
      const val = placeId || '';
      combo.setValue(val, resolveText(val));
      onChange?.(val, knownPlaces.find(p => p.id === val) || null);
    },
    updatePlaces(nextPlaces) {
      knownPlaces = [...(nextPlaces || [])];
      const cur = combo.getValue();
      if (cur && cur !== NEW_LOCATION_VALUE) {
        const exists = knownPlaces.some(p => p.id === cur);
        if (exists) combo.setText(resolveText(cur));
        else combo.setValue('', 'No location');
      }
    },
    getPlaces: () => knownPlaces
  };
}
