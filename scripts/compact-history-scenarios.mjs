// The 22 named scenarios of the compact-history fixture, one per reference screen in docs/prototypes/compact-history/screens.
// Each is opened with ?preview=<fixture>&preview_layout=<layout>&preview_history=<name> and the hash it names; the
// preview server then injects a script that drives the real page to the state (Include archived, sort, search, open
// histories, "Show N more dates", the phone sheet, scroll) and sets data-preview-history="done" on <html>.
import { COMPACT_HISTORY_PLACES as P, compactSermonId } from './compact-history-data.mjs';

const phone = [390, 844];
const desktop = [1440, 900];
/** name -> { screen, size: [w, h], fixture?, layout?, loc, view, sort?, archived?, q?, open?, more?, sheet?, scroll? } */
export const HISTORY_SCENARIOS = {
  '01-phone-quick-rows': { screen: '01-phone-390-quick-rows.png', size: phone, loc: 'riverbend', view: 'rows' },
  '02-phone-quick-rows-scrolled': { screen: '02-phone-390-quick-rows-scrolled.png', size: phone, loc: 'riverbend', view: 'rows', scroll: { title: 'Enough for Today', offset: 0 } },
  '03-phone-history-open': { screen: '03-phone-390-history-open.png', size: phone, loc: 'riverbend', view: 'rows', open: ['s0001', 's0003'] },
  '04-phone-history-all-14-dates': { screen: '04-phone-390-history-open-all-14-dates.png', size: phone, loc: 'riverbend', view: 'rows', open: ['s0003'], more: ['s0003'], scroll: { to: 's0002', offset: 27 } },
  '05-phone-sort-sheet': { screen: '05-phone-390-sort-sheet.png', size: phone, loc: 'riverbend', view: 'rows', sort: 'count-desc', archived: true, sheet: true },
  '06-phone-search': { screen: '06-phone-390-search.png', size: phone, loc: 'riverbend', view: 'rows', q: 'grace' },
  '07-phone-no-matches': { screen: '07-phone-390-no-matches.png', size: phone, loc: 'riverbend', view: 'rows', q: 'zzzz' },
  '08-phone-empty-location': { screen: '08-phone-390-empty-location.png', size: phone, loc: 'harborview', view: 'rows' },
  '09-phone-viewer-long-name': { screen: '09-phone-390-viewer-long-location-name.png', size: phone, fixture: 'compact-history-viewer', loc: 'longname', view: 'rows' },
  '10-phone-no-location-title-az': { screen: '10-phone-390-no-location-title-az.png', size: phone, loc: 'none', view: 'rows', sort: 'title-asc' },
  '11-phone-archived-oldest-end': { screen: '11-phone-390-archived-and-dates-oldest-end.png', size: phone, loc: 'riverbend', view: 'rows', sort: 'date-asc', archived: true, scroll: 'bottom' },
  '12-phone-table': { screen: '12-phone-390-table.png', size: phone, loc: 'riverbend', view: 'table', open: ['s0001'] },
  '13-phone-covers': { screen: '13-phone-390-covers.png', size: phone, loc: 'riverbend', view: 'covers', open: ['s0001'] },
  '14-phone-320-least-preached': { screen: '14-phone-320-least-preached.png', size: [320, 640], loc: 'riverbend', view: 'rows', sort: 'count-asc', archived: true },
  '15-phone-landscape': { screen: '15-phone-landscape-844.png', size: [844, 390], loc: 'riverbend', view: 'rows' },
  '16-tablet-quick-rows': { screen: '16-tablet-768-quick-rows.png', size: [768, 1024], loc: 'riverbend', view: 'rows', open: ['s0001'] },
  '17-desktop-quick-rows': { screen: '17-desktop-1440-quick-rows.png', size: desktop, loc: 'riverbend', view: 'rows' },
  '18-desktop-most-preached-open': { screen: '18-desktop-1440-most-preached-history-open.png', size: desktop, loc: 'riverbend', view: 'rows', sort: 'count-desc', open: ['s0003'] },
  '19-desktop-table-title-az': { screen: '19-desktop-1440-table-title-az.png', size: desktop, loc: 'riverbend', view: 'table', sort: 'title-asc' },
  '20-desktop-covers': { screen: '20-desktop-1440-covers.png', size: desktop, loc: 'riverbend', view: 'covers', open: ['s0001'] },
  '21-desktop-top-bar': { screen: '21-desktop-1440-top-bar-layout.png', size: desktop, layout: 'c', loc: 'riverbend', view: 'rows' },
  '22-phone-original': { screen: '22-phone-390-original-theme.png', size: phone, layout: 'original', loc: 'riverbend', view: 'rows' }
};

/** The address that opens a scenario, relative to the preview server's origin. */
export function scenarioUrl(name) {
  const s = HISTORY_SCENARIOS[name];
  return `/?preview=${s.fixture || 'compact-history'}&preview_layout=${s.layout || 'a'}&preview_history=${name}#/library/places/${P[s.loc]}?view=${s.view}`;
}

/** The script the preview server injects for a scenario. It only uses the page's own controls. */
export function scenarioStub(name) {
  const s = HISTORY_SCENARIOS[name];
  const steps = {
    sort: s.sort || null, archived: Boolean(s.archived), q: s.q || '', sheet: Boolean(s.sheet),
    open: (s.open || []).map(compactSermonId), more: (s.more || []).map(compactSermonId),
    scroll: s.scroll === 'bottom' ? 'bottom' : s.scroll ? { to: s.scroll.to ? compactSermonId(s.scroll.to) : null, title: s.scroll.title || null, offset: s.scroll.offset } : null
  };
  return `const S = ${JSON.stringify(steps)};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async test => { const end = Date.now() + 20000; for (;;) { const found = test(); if (found || Date.now() > end) return found; await wait(50); } };
const shown = el => Boolean(el && el.getClientRects().length > 0);
// The page is drawn again after Include archived reloads the counts: wait until it has stopped changing.
const settle = async () => { let page = null; let since = Date.now(); while (Date.now() - since < 500) { const now = document.querySelector('[data-view=location-history]'); if (now !== page) { page = now; since = Date.now(); } await wait(50); } };
(async () => {
  try {
    await until(() => document.querySelector('main [data-view=location-history] #history-results'));
    await settle();
    const phone = () => shown(document.querySelector('#history-sort-button'));
    const openSheet = async () => { if (!document.querySelector('dialog[open]#history-sort-sheet')) document.querySelector('#history-sort-button').click(); return until(() => document.querySelector('dialog[open]#history-sort-sheet')); };
    if (phone() && (S.archived || S.sort || S.sheet)) await openSheet();
    if (S.archived) {
      const box = await until(() => document.querySelector('#include-archived'));
      if (!box.checked) { box.click(); await until(() => document.querySelector('#include-archived:checked')); await settle(); if (phone()) await openSheet(); }
    }
    if (S.sort) {
      const select = await until(() => document.querySelector('#history-sort'));
      select.value = S.sort;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (phone() && !S.sheet && document.querySelector('dialog[open]#history-sort-sheet')) document.querySelector('[data-action=apply-sort]').click();
    if (S.q) {
      const input = document.querySelector('#history-search');
      input.value = S.q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    for (const id of S.open) document.querySelector('#history-results [data-toggle="' + id + '"]')?.click();
    for (const id of S.more) document.querySelector('#history-results [data-action=more-dates][data-sermon-id="' + id + '"]')?.click();
    await wait(150);
    if (!S.sheet) document.activeElement?.blur?.(); // a scripted click leaves a focus ring the reference does not show
    if (S.scroll === 'bottom') window.scrollTo(0, document.documentElement.scrollHeight);
    else if (S.scroll) {
      const row = S.scroll.to ? document.querySelector('#history-results [data-sermon="' + S.scroll.to + '"]')
        : [...document.querySelectorAll('#history-results [data-sermon]')].find(r => r.querySelector('.ch-title strong')?.textContent === S.scroll.title);
      if (row) window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - S.scroll.offset);
    }
    document.documentElement.setAttribute('data-preview-history', 'done');
  } catch (error) {
    console.error('preview_history failed', error);
    document.documentElement.setAttribute('data-preview-history', 'error');
  }
})();
`;
}
