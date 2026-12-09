// Floating "Recent sermons" card on the Library page. Desktop: a small window at the top right that can be minimized to a
// pill in the same corner (remembered in localStorage). Mobile: a bar at the bottom edge that opens a sheet. Five sermons
// show first and the rest load as the list is scrolled. The + button opens Add preaching on last weekend's Sunday.
// Hovering or focusing a location card on the Library mutes the rows that were not preached at that location.
import { h } from '../dom.js';
import { sermonHref } from '../router.js';
import { NO_LOCATION_ID } from '../locations-model.js';
import { lineIcon } from './covers.js';
import { canEdit } from '../permissions.js';
import { agoLabel, latestSermons, lastWeekend, shortDay } from '../latest-model.js';

const PAGE = 5;
const MIN_KEY = 'sb-latest-float-min';
const TALL_KEY = 'sb-latest-float-tall';
let sheetOpen = false;
let shown = PAGE;
let initialised = false;
let active = 0;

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

export const PEEK_EVENT = 'sb:location-peek';
let stopPeek = null;

// Desktop: the float is fixed at the top right, so the Library leaves room on its right for it (Rico 12-07: it covered the
// toolbar and Add preaching at 1655px). The room is measured, not fixed, so it follows the layout, the rail and the
// minimized pill, and is zero when the page already ends left of the float.
export const FLOAT_GAP = 16;
/** Pixels the page's right edge must pull in so content ends FLOAT_GAP left of the float. */
export function floatRoom(pageRight, floatLeft, gap = FLOAT_GAP) {
  return Math.max(0, Math.ceil(pageRight - (floatLeft - gap)));
}
let stopRoom = null;
function keepRoom(root) {
  if (stopRoom) stopRoom();
  const win = typeof window === 'undefined' ? null : window;
  if (!win?.matchMedia || !win.requestAnimationFrame) return;
  const desktop = win.matchMedia('(min-width: 761px)');
  let frame = 0;
  let mounted = false;
  const measure = () => {
    frame = 0;
    const page = root.parentElement;
    // The float left the page (another route or a newer render): stop following it.
    if (mounted && !root.isConnected) { stop(); return; }
    if (!page || !root.isConnected) return;
    mounted = true;
    // The Library page and the workspace bar above it each get their own room. Both are border-box, so their outer edge
    // does not move when the room (padding) changes: no feedback loop.
    const floatLeft = root.getBoundingClientRect().left;
    const targets = [page, ...(page.parentElement ? page.parentElement.querySelectorAll(':scope > .workspace-bar') : [])];
    for (const el of targets) {
      const room = desktop.matches ? floatRoom(el.getBoundingClientRect().right, floatLeft) : 0;
      el.style.setProperty('--lf-room', `${room}px`);
    }
  };
  const schedule = () => { if (!frame) frame = win.requestAnimationFrame(measure); };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  observer?.observe(root);
  win.addEventListener('resize', schedule);
  schedule();
  // Once mounted, also follow the page's container (the rail opening or closing changes it).
  let watched = false;
  const watchContainer = () => { const host = root.parentElement?.parentElement; if (host && !watched) { observer?.observe(host); watched = true; } };
  win.requestAnimationFrame(watchContainer);
  const stop = () => { observer?.disconnect(); win.removeEventListener('resize', schedule); if (frame) win.cancelAnimationFrame?.(frame); if (stopRoom === stop) stopRoom = null; };
  stopRoom = stop;
}

export function latestFloat({ state, today, search = '', logWeekend }) {
  const token = ++active;
  const weekend = lastWeekend(today);
  const editor = canEdit(state.role);
  const rows = latestSermons(state.items, state.events, Infinity);
  const places = new Map((state.places || []).map(place => [place.id, place.display_name]));
  const logLabel = `Log a preaching (${shortDay(weekend.sunday)})`;
  const newest = rows[0];
  const statusText = newest ? `Last preached ${agoLabel(newest.event.preached_on, today)}` : 'No preachings logged yet';
  if (!initialised) { initialised = true; if (new URLSearchParams(search || '').get('float_open') === '1') sheetOpen = true; }

  const root = h('aside', {
    class: 'latest-float', 'data-latest-float': '',
    'data-min': readMinimized(search) ? 'true' : 'false', 'data-tall': readTall(search) ? 'true' : 'false', 'data-open': sheetOpen ? 'true' : 'false', 'aria-label': 'Recent sermons'
  });
  const sync = () => {
    const minimized = root.getAttribute('data-min') === 'true';
    root.setAttribute('data-open', sheetOpen ? 'true' : 'false');
    restore.setAttribute('aria-expanded', String(!minimized));
    bar.setAttribute('aria-expanded', String(sheetOpen));
  };
  const minimize = value => { root.setAttribute('data-min', String(value)); saveFlag(MIN_KEY, value); sync(); (value ? restore : minimizeBtn).focus(); };
  const setSheet = value => { sheetOpen = value; sync(); if (value) scroller.focus(); else bar.focus(); };

  // A location card being hovered or focused on the Library: its sermons stay bright, the others in this list are muted.
  let peek;
  const setFlag = (el, name, on) => { if (on) el.setAttribute(name, ''); else el.removeAttribute(name); };
  const applyPeek = row => setFlag(row, 'data-muted', peek !== undefined && row.getAttribute('data-place') !== peek);
  if (stopPeek) stopPeek();
  const onPeek = event => {
    peek = event.detail?.active ? (event.detail.placeId || NO_LOCATION_ID) : undefined;
    setFlag(root, 'data-peek', peek !== undefined);
    root.querySelectorAll('.lf-row').forEach(applyPeek);
  };
  const win = typeof window === 'undefined' ? null : window;
  win?.addEventListener(PEEK_EVENT, onPeek);
  stopPeek = () => { win?.removeEventListener(PEEK_EVENT, onPeek); stopPeek = null; };

  const plus = () => h('button', {
    type: 'button', class: 'lf-plus', 'data-action': 'log-last-weekend', 'aria-label': logLabel, title: logLabel,
    onclick: () => { setSheet(false); logWeekend(weekend.sunday); }
  }, lineIcon('plus', 16));

  const minimizeBtn = h('button', { type: 'button', class: 'lf-min', 'aria-label': 'Minimize recent sermons', title: 'Minimize', onclick: () => minimize(true) }, h('span', { class: 'lf-min-glyph', 'aria-hidden': 'true' }));
  const sheetClose = h('button', { type: 'button', class: 'lf-sheet-close', 'aria-label': 'Close recent sermons', title: 'Close', onclick: () => setSheet(false) }, lineIcon('chevronRight', 16));
  const head = h('div', { class: 'lf-head' },
    h('span', { class: 'lf-head-icon', 'aria-hidden': 'true' }, lineIcon('book', 16)),
    h('h2', null, 'Recent sermons'), editor ? plus() : null, minimizeBtn, sheetClose);

  const sermonRow = ({ sermon, event }) => {
    const placeId = event.place_id || NO_LOCATION_ID;
    const place = places.get(event.place_id) || 'No location';
    const link = h('a', { class: 'lf-row', 'data-place': placeId, href: sermonHref(sermon.id, { loc: placeId }) },
      h('span', { class: 'lf-row-icon', 'aria-hidden': 'true' }, lineIcon('book', 14)),
        h('span', { class: 'lf-row-main' },
          h('span', { class: 'lf-row-title' }, sermon.title),
          h('span', { class: 'lf-row-meta' }, h('span', { class: 'lf-row-place' }, place), ' · ', h('time', { class: 'lf-date', datetime: event.preached_on }, agoLabel(event.preached_on, today)))));
    applyPeek(link);
    return h('li', null, link);
  };

  const list = h('ol', { class: 'lf-list' }, rows.slice(0, shown).map(sermonRow));
  const more = h('li', { class: 'lf-more', 'aria-hidden': 'true' });
  const scroller = h('div', { id: 'latest-float-list', class: 'lf-scroll', tabindex: '0', role: 'region', 'aria-label': 'Recent sermons list' }, list);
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
      // A newer render replaced this card: its own list loads for itself, so this one must not advance the shared count.
      if (token !== active) { loading = false; return; }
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
  const expand = h('button', { type: 'button', class: 'lf-expand', 'aria-controls': 'latest-float-list', 'aria-expanded': String(root.getAttribute('data-tall') === 'true'),
    onclick: () => {
      const tall = root.getAttribute('data-tall') !== 'true';
      root.setAttribute('data-tall', String(tall)); saveFlag(TALL_KEY, tall);
      expand.setAttribute('aria-expanded', String(tall)); expandText.textContent = expandLabel();
      if (tall) loadMore(); else scroller.scrollTop = 0;
    } });
  const expandText = h('span', null, expandLabel());
  expand.append(expandText, lineIcon('chevronRight', 12));
  const panel = h('div', { class: 'lf-panel', id: 'latest-float-panel' }, head, h('p', { class: 'lf-status' }, statusText), scroller, expand);
  // Desktop minimized pill, and the mobile bar: the same button.
  const restore = h('button', { type: 'button', class: 'lf-restore', 'aria-controls': 'latest-float-panel', 'aria-expanded': String(root.getAttribute('data-min') !== 'true'), onclick: () => minimize(false) },
    h('span', null, 'Recent sermons'), lineIcon('chevronRight', 14));
  const bar = h('button', { type: 'button', class: 'lf-bar', 'aria-controls': 'latest-float-panel', 'aria-expanded': String(sheetOpen), onclick: () => setSheet(!sheetOpen) },
    h('span', { class: 'lf-bar-text' }, 'Recent sermons', h('span', { class: 'lf-bar-sub' }, statusText)), h('span', { class: 'lf-bar-chev', 'aria-hidden': 'true' }, lineIcon('chevronRight', 16)));
  root.append(panel, restore, bar);
  keepRoom(root);
  return root;
}
