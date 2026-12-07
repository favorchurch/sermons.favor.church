// Hover/focus tooltip for a Library location card: the location's 3 latest sermons. While it shows, the Recent sermons
// float mutes the rows from other locations (see PEEK_EVENT in latest-float.js). Touch taps keep opening the location.
import { h } from '../dom.js';
import { NO_LOCATION_ID } from '../locations-model.js';
import { agoLabel, latestForPlace, todayIso } from '../latest-model.js';
import { PEEK_EVENT } from './latest-float.js';

const announce = detail => { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PEEK_EVENT, { detail })); };
let tip = null;
let watcher = null;
let tipFor = null;

function hide() {
  if (watcher) { watcher.disconnect?.(); watcher = null; }
  if (typeof window !== 'undefined') window.removeEventListener('hashchange', hide);
  if (tip) { tip.remove(); tip = null; }
  if (tipFor) { tipFor.removeAttribute('aria-describedby'); tipFor = null; announce({ active: false }); }
}

function show(card, loc, state) {
  if (tipFor === card) return;
  hide();
  const placeId = loc.isFallback ? null : loc.id;
  const today = todayIso();
  const rows = latestForPlace(state.items, state.events, placeId, 3);
  tip = h('div', { class: 'loc-peek', role: 'tooltip', id: 'location-peek' },
    h('p', { class: 'loc-peek-head' }, `Latest at ${loc.display_name}`),
    rows.length
      ? h('ol', { class: 'loc-peek-list' }, rows.map(({ sermon, event }) => h('li', null,
        h('span', { class: 'loc-peek-title' }, sermon.title),
        h('span', { class: 'loc-peek-when' }, `Last preached ${agoLabel(event.preached_on, today)}`))))
      : h('p', { class: 'loc-peek-empty' }, 'No dated preachings yet'));
  document.body.append(tip);
  const box = card.getBoundingClientRect();
  const width = Math.min(300, window.innerWidth - 16);
  const left = Math.max(8, Math.min(box.left + box.width / 2 - width / 2, window.innerWidth - width - 8));
  tip.style.width = width + 'px';
  tip.style.left = left + 'px';
  const height = tip.offsetHeight;
  const below = box.bottom + 8 + height <= window.innerHeight || box.top < height + 16;
  tip.style.top = Math.max(8, below ? box.bottom + 8 : box.top - height - 8) + 'px';
  card.setAttribute('aria-describedby', 'location-peek');
  tipFor = card;
  // A card replaced by a results refresh or a page change never gets pointerleave: drop the tooltip when it leaves the page.
  if (typeof window !== 'undefined') window.addEventListener('hashchange', hide);
  if (typeof MutationObserver === 'function') { watcher = new MutationObserver(() => { if (!card.isConnected) hide(); }); watcher.observe(document.body, { childList: true, subtree: true }); }
  announce({ active: true, placeId: placeId || NO_LOCATION_ID });
}

/** Wire hover and keyboard focus on a location card. Touch is left alone so a tap still opens the location. */
export function wireLocationPeek(card, loc, state) {
  card.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') show(card, loc, state); });
  card.addEventListener('pointerleave', () => { if (!card.contains(document.activeElement)) hide(); });
  card.addEventListener('focusin', event => { show(card, loc, state); event.target?.setAttribute?.('aria-describedby', 'location-peek'); });
  card.addEventListener('focusout', event => { if (!card.contains(event.relatedTarget)) hide(); });
  card.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
  return card;
}
