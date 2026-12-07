// Floating "latest sermons" card on the Library page. Desktop: a small window at the top right that can be minimized to a
// pill in the same corner (remembered in localStorage). Mobile: a bar at the bottom edge that opens a sheet. Five sermons
// show first and the rest load as the list is scrolled. The + button opens Add preaching on last weekend's Sunday.
import { h } from '../dom.js';
import { sermonHref } from '../router.js';
import { NO_LOCATION_ID } from '../locations-model.js';
import { formatWhenShort } from '../format.js';
import { lineIcon } from './covers.js';
import { latestSermons, lastWeekend, shortDay, weekendCoverage, weekendLabel } from '../latest-model.js';

const PAGE = 5;
const MIN_KEY = 'sb-latest-float-min';
const TALL_KEY = 'sb-latest-float-tall';
let sheetOpen = false;
let shown = PAGE;

function readMinimized(search) {
  const forced = new URLSearchParams(search || '').get('float_min');
  if (forced === '1' || forced === '0') return forced === '1';
  try { return window.localStorage.getItem(MIN_KEY) === '1'; } catch { return false; }
}
function readTall(search) {
  const forced = new URLSearchParams(search || '').get('float_tall');
  if (forced === '1' || forced === '0') return forced === '1';
  try { return window.localStorage.getItem(TALL_KEY) === '1'; } catch { return false; }
}
function saveFlag(key, value) {
  try { window.localStorage.setItem(key, value ? '1' : '0'); } catch { /* storage unavailable: the choice lasts for this page only */ }
}

export function latestFloat({ state, today, search = '', logWeekend }) {
  const weekend = lastWeekend(today);
  const covered = weekendCoverage(state.events, weekend);
  const missing = !covered;
  const rows = latestSermons(state.items, state.events, Infinity);
  const places = new Map((state.places || []).map(place => [place.id, place.display_name]));
  const label = weekendLabel(weekend);
  const logLabel = `Log last weekend (${label})`;
  const statusText = missing ? `Last weekend missing (${label})` : `Last weekend logged (${shortDay(covered.preached_on)})`;
  if (new URLSearchParams(search || '').get('float_open') === '1') sheetOpen = true;

  const root = h('aside', {
    class: 'latest-float', 'data-latest-float': '', 'data-state': missing ? 'missing' : 'covered',
    'data-min': readMinimized(search) ? 'true' : 'false', 'data-tall': readTall(search) ? 'true' : 'false', 'data-open': sheetOpen ? 'true' : 'false', 'aria-label': 'Latest sermons'
  });
  const sync = () => {
    const minimized = root.getAttribute('data-min') === 'true';
    root.setAttribute('data-open', sheetOpen ? 'true' : 'false');
    restore.setAttribute('aria-expanded', String(!minimized));
    bar.setAttribute('aria-expanded', String(sheetOpen));
  };
  const minimize = value => { root.setAttribute('data-min', String(value)); saveFlag(MIN_KEY, value); sync(); (value ? restore : minimizeBtn).focus(); };
  const setSheet = value => { sheetOpen = value; sync(); if (!value) bar.focus(); };

  const signal = () => h('span', { class: missing ? 'lf-dot' : 'lf-check', 'aria-hidden': 'true' }, missing ? '' : '');
  const plus = () => h('button', {
    type: 'button', class: 'lf-plus', 'data-action': 'log-last-weekend', 'aria-label': logLabel, title: logLabel,
    onclick: () => { setSheet(false); logWeekend(weekend.sunday); }
  }, lineIcon('plus', 16), h('span', { class: missing ? 'lf-dot lf-dot-badge' : 'lf-check lf-check-badge', 'aria-hidden': 'true' }, missing ? '' : ''));

  const minimizeBtn = h('button', { type: 'button', class: 'lf-min', 'aria-label': 'Minimize latest sermons', title: 'Minimize', onclick: () => minimize(true) }, h('span', { class: 'lf-min-glyph', 'aria-hidden': 'true' }));
  const sheetClose = h('button', { type: 'button', class: 'lf-sheet-close', 'aria-label': 'Close latest sermons', title: 'Close', onclick: () => setSheet(false) }, lineIcon('chevronRight', 16));
  const head = h('div', { class: 'lf-head' },
    h('span', { class: 'lf-head-icon', 'aria-hidden': 'true' }, lineIcon('book', 16)),
    h('h2', null, 'Latest sermons'), plus(), minimizeBtn, sheetClose);

  const sermonRow = ({ sermon, event }) => h('li', null,
    h('a', { class: 'lf-row', href: sermonHref(sermon.id, { loc: event.place_id || NO_LOCATION_ID }), title: `${sermon.title} · ${places.get(event.place_id) || 'No location'}` },
      h('span', { class: 'lf-row-icon', 'aria-hidden': 'true' }, lineIcon('book', 14)),
      h('span', { class: 'lf-row-title' }, sermon.title),
      h('time', { class: 'lf-date', datetime: event.preached_on }, formatWhenShort(event.preached_on, event.date_precision))));

  const list = h('ol', { class: 'lf-list' }, rows.slice(0, shown).map(sermonRow));
  const more = h('li', { class: 'lf-more', 'aria-hidden': 'true' });
  const scroller = h('div', { class: 'lf-scroll', tabindex: '0', role: 'region', 'aria-label': 'Latest sermons list' }, list);
  const indicate = () => {
    more.replaceChildren(shown < rows.length
      ? h('span', { class: 'lf-more-dots' }, h('i'), h('i'), h('i'))
      : h('span', { class: 'lf-more-end' }, rows.length ? 'All sermons shown' : 'No dated preachings yet'));
  };
  indicate();
  list.append(more);
  let loading = false;
  const loadMore = () => {
    if (loading || shown >= rows.length) return;
    loading = true;
    setTimeout(() => {
      const next = rows.slice(shown, shown + PAGE);
      shown += next.length;
      more.before(...next.map(sermonRow));
      indicate();
      loading = false;
      if (shown < rows.length && more.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom) loadMore();
    }, 250);
  };
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) loadMore(); }, { root: scroller, rootMargin: '0px 0px -8px 0px' }).observe(more);
  } else scroller.addEventListener('scroll', () => { if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 24) loadMore(); });

  const expandLabel = () => (root.getAttribute('data-tall') === 'true' ? 'Show fewer' : 'Show more');
  const expand = h('button', { type: 'button', class: 'lf-expand', 'aria-controls': 'latest-float-panel', 'aria-expanded': String(root.getAttribute('data-tall') === 'true'),
    onclick: () => {
      const tall = root.getAttribute('data-tall') !== 'true';
      root.setAttribute('data-tall', String(tall)); saveFlag(TALL_KEY, tall);
      expand.setAttribute('aria-expanded', String(tall)); expandText.textContent = expandLabel();
      if (tall) loadMore(); else scroller.scrollTop = 0;
    } });
  const expandText = h('span', null, expandLabel());
  expand.append(expandText, lineIcon('chevronRight', 12));
  const panel = h('div', { class: 'lf-panel', id: 'latest-float-panel' }, head, h('p', { class: 'lf-status' }, signal(), statusText), scroller, expand);
  // Desktop minimized pill, and the mobile bar: the same button.
  const restore = h('button', { type: 'button', class: 'lf-restore', 'aria-controls': 'latest-float-panel', 'aria-expanded': String(root.getAttribute('data-min') !== 'true'), onclick: () => minimize(false) },
    signal(), h('span', null, 'Latest sermons'), lineIcon('chevronRight', 14));
  const bar = h('button', { type: 'button', class: 'lf-bar', 'aria-controls': 'latest-float-panel', 'aria-expanded': String(sheetOpen), onclick: () => setSheet(!sheetOpen) },
    signal(), h('span', { class: 'lf-bar-text' }, statusText), h('span', { class: 'lf-bar-chev', 'aria-hidden': 'true' }, lineIcon('chevronRight', 16)));
  root.append(panel, restore, bar);
  return root;
}
