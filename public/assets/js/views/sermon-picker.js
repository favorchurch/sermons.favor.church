// Shared sermon picker built on the ARIA combobox primitive and sermon-picker-model.
import { h } from '../dom.js';
import { buildTitleGroups, rankSermons, sermonRowMeta } from '../sermon-picker-model.js';
import { createCombobox } from './combobox.js';
import { lineIcon } from './covers.js';

/**
 * Create a shared sermon picker used across Add preaching, Merge into, and Docs & Privacy.
 * mode = 'choose' (pick an existing sermon) | 'title' (Add preaching title input + close matches).
 */
export function createSermonPicker({
  id,
  name,
  label = 'Sermon',
  hint = '',
  placeholder = 'Search sermons by title…',
  required = false,
  autofocus = false,
  sermons = [],
  places = [],
  excludeIds = [],
  includeArchived = true,
  initialSermon = null,
  mode = 'choose',
  onSelect,
  onChange,
  onInput
}) {
  let allSermons = [...sermons];
  let knownPlaces = [...places];
  let titleGroups = buildTitleGroups(allSermons);
  const isTitleMode = mode === 'title';

  const combo = createCombobox({
    id,
    name: isTitleMode ? undefined : name,
    label,
    hint,
    placeholder,
    required,
    autofocus,
    initialText: initialSermon?.title || '',
    initialValue: initialSermon?.id || '',
    openOnEmpty: !isTitleMode,
    openOnFocus: !isTitleMode,
    autoActivateFirst: !isTitleMode,
    emptyText: isTitleMode ? '' : 'No matching sermons',
    controlDataAttrs: { 'data-sermon-picker': mode },
    getItemAttrs: item => ({ 'data-sermon-id': item.value ?? '' }),
    getItems: query => {
      const effectiveQuery = (!isTitleMode && initialSermon && query === initialSermon.title && combo.getValue() === initialSermon.id)
        ? ''
        : query;
      return rankSermons(allSermons, effectiveQuery, { excludeIds, includeArchived }).map(sermon => ({
        value: sermon.id,
        label: sermon.title,
        displayText: sermon.title,
        sermon,
        meta: sermonRowMeta(sermon, knownPlaces, titleGroups)
      }));
    },
    renderItem: item => {
      const { meta } = item;
      return h('div', { class: 'sermon-opt' },
        h('span', { class: 'sermon-opt-icon', 'aria-hidden': 'true' }, lineIcon('book', 16)),
        h('div', { class: 'sermon-opt-copy' },
          h('div', { class: 'sermon-opt-top' },
            h('span', { class: 'sermon-opt-title' }, meta.title),
            meta.archived ? h('span', { class: 'pill pill-neutral' }, 'Archived') : null),
          h('div', { class: 'sermon-opt-meta' }, `${meta.lastPreached} · ${meta.countText}`),
          meta.distinguisher ? h('div', { class: 'sermon-opt-sub' }, meta.distinguisher) : null));
    },
    onSelect: item => {
      onSelect?.(item.sermon);
      onChange?.(item.sermon);
    },
    onClear: previousValue => {
      if (isTitleMode) onInput?.('', { previousValue });
      onChange?.(null);
    },
    onInput: (value, info) => {
      if (isTitleMode) onInput?.(value, info);
      else if (info.previousValue) onChange?.(null);
    }
  });

  if (isTitleMode && name) {
    combo.control.setAttribute('name', name);
  }

  return {
    ...combo,
    selectById(sermonId) {
      const found = allSermons.find(s => s.id === sermonId) || null;
      if (!found) {
        combo.setValue('', '');
        onChange?.(null);
        return null;
      }
      combo.setValue(found.id, found.title);
      onSelect?.(found);
      onChange?.(found);
      return found;
    },
    updateSermons(next) {
      allSermons = [...(next || [])];
      titleGroups = buildTitleGroups(allSermons);
    },
    updatePlaces(nextPlaces) {
      knownPlaces = [...(nextPlaces || [])];
    }
  };
}
