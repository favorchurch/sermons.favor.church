import { h } from '../dom.js';
import { describeError } from '../api.js';
import { LAYOUTS, LAYOUT_LABELS } from '../layout.js';
import { LIBRARY_HREF, LOCATIONS_HREF, VIEWS, VIEW_LABELS } from '../router.js';

const DESCRIPTIONS = {
  a: 'Navigation on the side',
  c: 'Navigation across the top',
  original: 'The original Sermon Bank header'
};

function viewControl(label, hint, active, attr, onChange) {
  return h('div', { class: 'pref-row' },
    h('div', { class: 'pref-copy' },
      h('strong', null, label),
      h('p', { class: 'muted' }, hint)),
    h('div', { class: 'segmented', role: 'group', 'aria-label': label },
      ...VIEWS.map(view => h('button', {
        type: 'button',
        [attr]: view,
        'aria-pressed': String(active === view),
        onclick: () => onChange(view)
      }, VIEW_LABELS[view]))));
}

export function layoutSection({ state, changeLayout, setLocationView, setHistoryView, resetViews }) {
  const showViews = state.phase === 'ready' && setLocationView && setHistoryView;
  return h('section', { class: 'settings-section theme-layout-settings' },
    h('h2', null, 'Layout'),
    h('p', { class: 'lead' }, 'Choose how workspace navigation is arranged. Your choice follows you across devices.'),
    h('div', { class: 'layout-options switch-list', role: 'group', 'aria-label': 'Layout' },
      ...LAYOUTS.map(value => h('button', {
        type: 'button',
        class: state.layout === value ? 'btn btn-primary place-main layout-option' : 'btn place-main layout-option',
        'data-layout-option': value,
        'aria-pressed': String(state.layout === value),
        disabled: Boolean(state.layoutSaving),
        onclick: () => changeLayout(value, 'settings')
      },
      h('span', { class: 'layout-option-title' }, LAYOUT_LABELS[value]),
      h('span', { class: 'layout-option-description' }, DESCRIPTIONS[value]),
      state.layout === value ? h('span', { class: 'layout-option-mark', 'data-layout-selected-mark': '', 'aria-hidden': 'true' }, 'Selected') : null))),
    state.layoutSaving ? h('p', { class: 'layout-saving', role: 'status' }, 'Saving layout…') : null,
    state.layoutError ? h('p', { class: 'form-error', role: 'alert' }, describeError(state.layoutError)) : null,
    showViews ? h('div', { class: 'view-prefs-panel' },
      h('h3', null, 'Default views'),
      viewControl('Library view', 'Location directory. Default: Covers.', state.locationView || 'covers', 'data-pref-location-view', setLocationView),
      viewControl('Preaching history view', 'Inside a location. Default: Table.', state.historyView || 'table', 'data-pref-history-view', setHistoryView),
      h('div', { class: 'pref-row' },
        h('span', { class: 'muted' }, 'Restore Covers for Library and Table for preaching history.'),
        h('button', { type: 'button', class: 'btn', 'data-action': 'reset-views', onclick: () => resetViews?.() }, 'Reset views'))) : null,
    state.phase === 'ready' ? h('p', { class: 'muted' }, h('a', { href: LOCATIONS_HREF }, 'Manage locations')) : null,
    state.phase === 'no-workspace' ? h('a', { href: LIBRARY_HREF }, 'Back to workspace setup') : null);
}
