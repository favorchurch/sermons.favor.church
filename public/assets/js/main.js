import { createApi } from './api.js';
import { createApp } from './app.js';
import { manilaToday } from './add-preaching-model.js';
import { createPrefs } from './prefs.js';
import { applyRail, readRail } from './rail.js';

// Reading window.localStorage itself can throw (blocked storage), so it is looked up inside a try.
const localStore = () => { try { return window.localStorage; } catch { return null; } };

const api = createApi();
const prefs = createPrefs({ storage: localStore(), api, win: window });
// The saved layout is on the page, and the saved Library view is known, before the first render.
const { layout: initialLayout } = prefs.boot();
applyRail(readRail());

const app = createApp({
  api,
  prefs,
  firstRunStorage: localStore(),
  root: document.getElementById('main'),
  headerRoot: document.getElementById('app-header'),
  announcer: document.getElementById('announcer'),
  toastRoot: document.getElementById('toast'),
  getHash: () => location.hash,
  setHash: hash => { location.hash = hash; },
  // Rewrites the address without a hashchange: the page does not re-render under the person typing, and the old
  // address of a merged sermon is replaced so Back never returns to it (the app renders the survivor itself).
  replaceHash: hash => { history.replaceState(history.state, '', hash); },
  // An old address is replaced for good: location.replace keeps no history entry, and its hashchange renders the new page.
  redirect: hash => { location.replace(hash); },
  today: () => manilaToday(),
  navigate: url => location.assign(url),
  scrollToTop: () => window.scrollTo(0, 0),
  // A place page returns to where it was scrolled when Back leaves one of its sermons.
  readScroll: () => window.scrollY,
  scrollTo: y => window.scrollTo(0, y),
  initialLayout
});

window.addEventListener('hashchange', app.render);
// Resolves when the first load has finished; nothing in the page needs it, tests await it.
export const ready = app.start().then(() => app.idle());
