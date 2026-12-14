// App controller: owns state, loads data through the API, picks the view for the current
// hash route and wires the write actions. Everything environment-specific (location,
// storage, clock) is injected so the whole flow can run under a fake DOM in tests.
import { closeOpenDialogs, h, mount, rememberFocus, restoreFocus } from './dom.js';
import { ApiError, describeError } from './api.js';
import { applyLayout, isLayout, LAYOUT_LABELS, readLayoutCookie } from './layout.js';
import { createLibraryClient } from './data.js';
import {
  LIBRARY_HREF, libraryHref, parseRoute, hrefFor, legacyRedirect, locationHref, sermonHref, notesHref, cleanQuery, hasLibraryView, hasSearchScope
} from './router.js';
import { createPrefs } from './prefs.js';
import { plural } from './format.js';
import { summarise } from './library-model.js';
import { DEFAULT_HISTORY_SORT, DEFAULT_LOCATION_SORT, HISTORY_SORT_KEYS, NO_FILTERS, NO_LOCATION_ID, emptyFallback, fallbackLocation } from './locations-model.js';
import { mostRecentSunday } from './add-preaching-model.js';
import { header, workspaceBar } from './views/shell.js';
import { hideTip } from './tooltip.js';
import { libraryPage } from './views/library.js';
import { lineIcon } from './views/covers.js';
import { latestFloat } from './views/latest-float.js';
import { locationHistoryPage } from './views/location-history.js';
import { locationsCompletePage } from './views/locations-complete.js';
import { sermonPage } from './views/sermon.js';
import { cleanTagName, tagErrorText } from './tags-model.js';
import { searchPage, notesPanel } from './views/search.js';
import { allSermonsPage } from './views/all-sermons.js';
import {
  DEFAULT_SORT, MAX_TAG_FILTERS, SORT_DEFAULT_DIR, VIEW_CHOICES, hasTag, listSummary, parseSortChoice, sortChoice, tagFocusKey, tagKey, timelineSummary
} from './all-sermons-model.js';
import { shapeSearch, stagesFor } from './search-model.js';
import { settingsPage } from './views/settings.js';
import { docsPrivacyDialog } from './views/docs-privacy.js';
import { joinForm } from './views/join.js';
import { loadingState, emptyState, errorState, deniedState } from './views/states.js';
import { canEdit, isOwner } from './permissions.js';
import {
  addPreachingDialog, confirmArchiveDialog, editEventDialog, editScriptureDialog, editSermonDialog, locationDialog, mergeSermonDialog,
  newDraftDialog, newWorkspaceDialog, workspaceNameError, workspaceNameField
} from './views/dialogs.js';

// Pages whose heading stays on screen while their data loads.
const LOADING_TITLES = { library: 'Library', 'all-sermons': 'All Sermons', 'locations-complete': 'Locations to complete' };

export function createApp({ api, root, headerRoot, announcer, toastRoot, getHash, setHash, replaceHash = setHash, redirect = replaceHash, today, navigate, initialLayout, scrollToTop, readScroll = () => 0, scrollTo = y => { if (!y) scrollToTop?.(); }, firstRunStorage = null, prefs = createPrefs({ api }), features = null }) {
  const savedLayout = prefs.get('layout');
  const bootLayout = isLayout(savedLayout) ? savedLayout : isLayout(initialLayout) ? initialLayout : readLayoutCookie();
  const state = {
    phase: 'boot', account: null, workspaces: [], workspaceId: null, role: null,
    layout: bootLayout, layoutSaving: false, layoutError: null,
    items: [], events: [], places: [], fallback: emptyFallback(),
    features: features || (typeof window !== 'undefined' && window.__SB_FEATURES__) || null,
    locationQuery: '', locationSort: DEFAULT_LOCATION_SORT, locationFilters: { ...NO_FILTERS }, manageLocationQuery: '',
    locationView: 'covers', historyView: 'table', historyQueries: {},
    // A place page's sort (saved, see loadViewPrefs), its open histories per place and the scroll to return to from a sermon (not saved).
    historySort: DEFAULT_HISTORY_SORT, historyOpen: {}, historyReturn: null,
    query: '', archive: 'active', sort: 'recent', series: 'all', error: null,
    // All Sermons: the saved view, sort and grouping (see loadViewPrefs), and the tags being filtered on (not saved, like Include archived).
    allSermons: { view: 'list', ...DEFAULT_SORT, grouping: 'default', tags: [], q: '' },
    includeArchived: false // the "Include archived" switch; off until someone turns it on, and not saved
  };
  // The saved choices that sit on the page state, read again whenever the account's copy is taken in.
  const loadViewPrefs = () => {
    state.locationView = prefs.get('locationView') ?? 'covers';
    state.historyView = prefs.get('historyView') ?? 'table';
    state.historySort = prefs.get('historySort') ?? DEFAULT_HISTORY_SORT;
    state.archive = prefs.get('archive') ?? 'active';
    state.sort = prefs.get('sort') ?? 'recent';
    state.series = prefs.get('series') ?? 'all';
    state.allSermons = {
      ...state.allSermons, view: prefs.get('allSermonsView') ?? 'list', ...parseSortChoice(prefs.get('allSermonsSort')),
      grouping: prefs.get('allSermonsGrouping') ?? 'default'
    };
  };
  loadViewPrefs();
  let client = null;
  let detail = null;
  let search = null; // { key, quick, deep } for the search page; each stage is { phase, data?, error? }
  let notes = null; // the same, for a sermon's Find in notes tab
  let tagEditor = null; // { sermon, phase, data?, draft, error, busy } for the Tags section of the open sermon (editors only)
  let allSermons = null; // { key, phase, data?, error? } for the All Sermons page; the key names every choice the answer depends on
  let allSermonsAddress = null; // the All Sermons address whose choices (view, sort, group, tags) the page already took in
  let placeLookup = null; // { id, phase } for a place page whose place is not in the loaded list (merged away, new, or gone)
  let docsLookup = null; // { id, phase, error } for resolving legacy #/settings/docs?sermon=<uuid>
  let pendingDocsModal = null; // sermon id whose Docs & Privacy modal should open after #/settings/docs redirect
  let lastSignature = null;
  let lastRoute = null; // the route last drawn, so a place page knows it is being returned to from one of its sermons
  let headerSignature = null;
  let needsFocus = false;
  let toastTimer = null;
  let toastHasTrashLink = false;

  // The same message twice in a row is still a change for a screen reader, so a repeated search is announced again.
  const announce = message => {
    if (!announcer) return;
    announcer.textContent = announcer.textContent === message ? message + '\u00a0' : message;
  };
  // QA12: announce a loading screen once when it appears, not again on each re-render while it stays up.
  let loadingShown = null;
  let loadingNext = null;
  const loading = (label, title, options) => {
    if (loadingShown !== label) announce(label);
    loadingNext = label;
    return loadingState(label, title, options);
  };
  function clearToast() {
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
    toastHasTrashLink = false;
    if (toastRoot) toastRoot.textContent = '';
  }

  function toast(message, { trashLink = false } = {}) {
    if (!toastRoot) return;
    clearToast();
    toastHasTrashLink = trashLink;
    if (trashLink) {
      toastRoot.replaceChildren(message + ' ', h('a', { href: '#/settings/trash', onclick: clearToast }, 'View Trash'),
        h('button', { type: 'button', onclick: clearToast }, 'Dismiss'));
    } else {
      toastRoot.textContent = message;
      toastTimer = setTimeout(clearToast, 6000);
    }
  }

  async function deletedSermonToast(sermon, workspaceId) {
    if (state.workspaceId !== workspaceId) return false;
    allSermons = null;
    const refreshed = await refreshLibrary();
    if (state.workspaceId !== workspaceId) return false;
    toast(`Moved “${sermon.title}” to Trash.${refreshed ? '' : ' The Library could not be refreshed. Reload the page to see the latest.'}`, { trashLink: true });
    return true;
  }

  function fail(error, retry) {
    state.error = { error, retry };
    state.phase = error instanceof ApiError && error.status === 401 ? 'signedout'
      : error instanceof ApiError && (error.status === 403 || error.status === 404) ? 'denied' : 'error';
    renderHeader();
    render();
  }

  /** The route for the current address. An address that leaves out a view or search scope gets the saved one. */
  function currentRoute() {
    const hash = legacyRedirect(getHash()) ?? getHash();
    const route = parseRoute(hash);
    if (route.name === 'library' && !hasLibraryView(hash)) {
      return { ...route, view: state.locationView || prefs.get('locationView') || 'covers' };
    }
    if (route.name === 'search' && !hasSearchScope(hash) && prefs.get('searchScope')) {
      return { ...route, scope: prefs.get('searchScope') };
    }
    return route;
  }

  function renderHeader() {
    hideTip(); // its control is about to be replaced, so it would never get its blur or mouseleave
    mount(headerRoot, header({
      state, route: currentRoute(), switchWorkspace, newWorkspace, signOut, changeLayout,
      search: q => runSearch({ q, scope: 'everything', archived: state.includeArchived })
    }));
  }

  async function signOut() {
    try { await api.post('/auth/logout'); } catch (error) { toast(describeError(error)); return; }
    navigate('/');
  }

  function setLibrary({ sermons, events, places, fallback }) {
    state.items = summarise(sermons || [], events || []);
    state.events = events || [];
    state.places = Array.isArray(places) ? places : [];
    state.fallback = fallback || emptyFallback();
  }

  async function loadWorkspace({ firstRunOnLibrary = false } = {}) {
    state.phase = 'loading';
    detail = null;
    docsLookup = null;
    pendingDocsModal = null;
    const current = state.workspaces.find(w => w.id === state.workspaceId);
    state.role = current ? current.role : null;
    client = createLibraryClient(api, state.workspaceId);
    renderHeader();
    render();
    const requested = state.workspaceId;
    try {
      const library = await client.loadLibrary({ includeArchived: state.includeArchived });
      if (state.workspaceId !== requested) return; // the person switched workspaces while this was loading
      setLibrary(library);
      state.phase = 'ready';
      if (canEdit(state.role) && !state.places.length && !state.items.length && (!getHash() || (firstRunOnLibrary && getHash() === LIBRARY_HREF)) && !firstRunSeen()) {
        replaceHash('#/welcome');
      }
      render();
    } catch (error) {
      if (state.workspaceId === requested) fail(error, () => loadWorkspace({ firstRunOnLibrary }));
    }
  }

  // Async work started by start() and layout changes; idle() resolves once all of it, and work it started, has finished.
  const work = new Set();
  function track(promise) {
    work.add(promise);
    promise.then(() => work.delete(promise), () => work.delete(promise));
    return promise;
  }
  async function idle() {
    while (work.size) await Promise.allSettled([...work]);
  }

  function start() { return track(boot()); }

  async function boot() {
    applyLayout(state.layout);
    renderHeader();
    render();
    let me, list;
    try {
      [me, list] = await Promise.all([api.get('/api/me'), api.get('/api/workspaces')]);
    } catch (error) { return fail(error, start); }
    state.account = me.account;
    prefs.merge(me.account);
    state.layout = isLayout(prefs.get('layout')) ? prefs.get('layout') : 'original';
    applyLayout(state.layout);
    loadViewPrefs();
    track(prefs.flush()); // sends what an earlier visit could not
    state.workspaces = list.workspaces || [];
    if (!state.workspaces.length) { state.phase = 'no-workspace'; renderHeader(); render(); return; }
    // A saved workspace the account no longer belongs to is ignored.
    const saved = prefs.get('workspaceId');
    state.workspaceId = (state.workspaces.find(w => w.id === saved) || state.workspaces[0]).id;
    await loadWorkspace();
  }

  function changeLayout(layout, source = null) { return track(saveLayout(layout, source)); }

  async function saveLayout(layout, source) {
    if (!state.account || state.phase === 'signedout' || !isLayout(layout) || layout === state.layout || state.layoutSaving) return;
    const active = document.activeElement;
    const origin = source ?? (active?.getAttribute?.('data-layout-option') ? 'settings' : null);
    const previous = state.layout;
    state.layout = layout;
    state.layoutSaving = true;
    state.layoutError = null;
    applyLayout(layout);
    renderHeader();
    render();
    try {
      const saved = await prefs.set({ layout });
      if (saved.rejected) {
        state.layout = previous;
        state.layoutError = saved.error;
        applyLayout(previous);
        toast(describeError(saved.error));
      } else {
        state.layout = isLayout(saved.result?.account?.layout) ? saved.result.account.layout : layout;
        applyLayout(state.layout);
        announce(`Layout changed to ${LAYOUT_LABELS[state.layout]}.`);
        if (!saved.ok) toast('Layout saved on this device. It will sync to your account later.');
      }
    } finally {
      state.layoutSaving = false;
      renderHeader();
      render();
      if (origin === 'settings') root.querySelector(`[data-layout-option="${state.layout}"]`)?.focus();
    }
  }

  function setLocationView(next) {
    if (!['covers', 'rows', 'table'].includes(next)) return;
    state.locationView = next;
    prefs.set({ locationView: next });
    if (hasLibraryView(getHash())) setHash(libraryHref(state.locationFilters));
    else render();
  }

  /**
   * Keep the Library's continent, country and city filters in the address, so Back from a location (or a
   * reload) returns to the same list. The address is replaced in place, not pushed, and no render follows:
   * the page already shows the new filters and keeps its focus.
   */
  function setLocationFilters(next) {
    state.locationFilters = { ...NO_FILTERS, ...next };
    replaceHash(hrefFor({ name: 'library', view: hasLibraryView(getHash()) ? state.locationView : null, filters: state.locationFilters }));
  }

  function setHistoryView(next) {
    if (!['covers', 'rows', 'table'].includes(next)) return;
    state.historyView = next;
    prefs.set({ historyView: next });
    // An address that names the view (#/library/places/<id>?view=rows) follows the switch, so a reload keeps it.
    const route = currentRoute();
    if (route.name === 'location' && route.view) replaceHash(hrefFor({ name: 'location', id: route.id, view: next }));
    render();
  }

  /** The place page's sort: the page redraws its own results, so this only keeps and saves the choice. */
  function setHistorySort(next) {
    if (!HISTORY_SORT_KEYS.includes(next) || next === state.historySort) return;
    state.historySort = next;
    prefs.set({ historySort: next });
  }

  function resetViews() {
    state.locationView = 'covers';
    state.historyView = 'table';
    state.historySort = DEFAULT_HISTORY_SORT;
    state.allSermons = { ...state.allSermons, view: 'list', ...DEFAULT_SORT, grouping: 'default' };
    prefs.set({ locationView: 'covers', historyView: 'table', historySort: DEFAULT_HISTORY_SORT, allSermonsView: 'list', allSermonsSort: sortChoice(DEFAULT_SORT), allSermonsGrouping: 'default' });
    toast('Default views restored.');
    announce('Default views restored.');
    render();
  }

  function switchWorkspace(id) {
    if (id === state.workspaceId) return;
    if (toastHasTrashLink) clearToast();
    state.workspaceId = id;
    state.locationQuery = '';
    state.locationFilters = { ...NO_FILTERS };
    state.manageLocationQuery = '';
    state.historyQueries = {};
    state.historyOpen = {}; // open histories and the way back name sermons and places of one workspace
    state.historyReturn = null;
    lastRoute = null; // the next draw is not a departure from this workspace's place page
    state.query = '';
    state.includeArchived = false;
    state.archive = 'active';
    state.series = 'all';
    state.allSermons = { ...state.allSermons, tags: [], q: '' }; // a tag belongs to one workspace
    prefs.set({ workspaceId: id, archive: 'active', series: 'all' });
    search = null;
    allSermons = null;
    tagEditor = null;
    notes = null;
    placeLookup = null;
    docsLookup = null;
    pendingDocsModal = null;
    setHash(LIBRARY_HREF);
    loadWorkspace({ firstRunOnLibrary: true });
  }

  const newWorkspace = () => newWorkspaceDialog({
    create: name => api.post('/api/workspaces', { name }),
    onCreated: async created => {
      let refreshed = true;
      try {
        state.workspaces = (await api.get('/api/workspaces')).workspaces || [];
      } catch {
        refreshed = false;
      }
      if (!state.workspaces.some(w => w.id === created.id)) state.workspaces = [...state.workspaces, created];
      toast(refreshed ? 'Workspace created.' : 'Workspace created, but the list could not be refreshed. Reload the page to see the latest.');
      switchWorkspace(created.id);
    }
  });

  /** Reload lists after a write without a loading screen. A failed refresh is reported, not fatal. */
  let refreshSeq = 0;
  async function refreshLibrary(failure = 'Saved, but the list could not be refreshed. Reload the page to see the latest.') {
    const seq = ++refreshSeq;
    const workspaceId = state.workspaceId;
    try {
      const library = await client.loadLibrary({ includeArchived: state.includeArchived });
      // A newer refresh, or a switch to another workspace, makes this answer stale.
      if (seq === refreshSeq && workspaceId === state.workspaceId) {
        setLibrary(library);
        return true;
      }
    } catch {
      if (seq === refreshSeq && workspaceId === state.workspaceId) toast(failure);
    }
  }

  /** The "Include archived" switch: lists filter at once, and the place counts are fetched again with include_archived. */
  async function setIncludeArchived(on) {
    on = Boolean(on);
    if (on === state.includeArchived) return;
    state.includeArchived = on;
    if (currentRoute().name === 'all-sermons') syncAllSermonsAddress();
    announce(on ? 'Archived sermons included.' : 'Archived sermons hidden.');
    render();
    // Nothing was saved here, so a failed reload says what could not be fetched.
    await refreshLibrary('The counts could not be reloaded. Reload the page to see the latest.');
    if (state.includeArchived === on) render();
  }

  async function refreshAndRender() {
    await refreshLibrary();
    render();
  }

  async function loadDetail(id, quiet, prepare = () => {}) {
    const workspaceId = state.workspaceId;
    try {
      const sermon = await client.getSermon(id);
      if (state.workspaceId !== workspaceId || detail?.id !== id) return false;
      prepare(sermon);
      if (detail?.id === id && sermon.id !== id) {
        // The API followed a merged-away sermon's old id to the survivor: show the survivor at its own address.
        detail = { id: sermon.id, phase: 'ready', sermon };
        const route = currentRoute();
        if (route.name === 'sermon' && route.id === id) {
          toast(`That address belonged to a sermon that was merged. Showing “${sermon.title}”.`);
          replaceHash(hrefFor({ ...route, id: sermon.id }));
          render();
          return true;
        }
      } else if (detail?.id === id) detail = { id, phase: 'ready', sermon };
    } catch (error) {
      if (state.workspaceId !== workspaceId || detail?.id !== id) return false;
      if (quiet && detail.phase === 'ready') { toast(describeError(error)); return false; }
      detail = { id, phase: 'failed', error };
    }
    if (currentRoute().id === id) render();
    return detail?.phase === 'ready';
  }

  async function joinWithCode(token) {
    await api.post('/api/invitations/accept', { token });
    toast('You have joined the workspace.');
    await start();
  }

  function visit(href, reset) {
    if (getHash() === href) { reset?.(); render(); } else setHash(href);
  }

  const runSearch = ({ q, scope, archived }) => {
    if (Boolean(archived) !== state.includeArchived) setIncludeArchived(archived);
    return runSearchVisit({ q, scope, archived });
  };
  const runSearchVisit = ({ q, scope, archived }) => visit(hrefFor({ name: 'search', q: cleanQuery(q), scope, archived }), () => { search = null; });

  function runStage(run, stage, route) {
    const entry = { phase: 'loading' };
    run[stage] = entry;
    // The quick pass is always Everything's: every scope's own answer comes from GET /search with that scope.
    const request = stage === 'quick' ? client.quickSearch : (q, options) => client.search(q, { ...options, scope: route.scope });
    request(route.q, { archived: route.archived }).then(
      data => { entry.phase = 'ready'; entry.data = data; },
      error => { entry.phase = 'failed'; entry.error = error; }
    ).then(() => {
      if (search !== run) return;
      const current = currentRoute();
      if (current.name !== 'search') return;
      if (entry.phase === 'ready') announceSearch(run, current);
      render();
    });
  }

  function announceSearch(run, route) {
    announce(shapeSearch({ scope: route.scope, quick: run.quick, deep: run.deep, q: route.q }).summary);
  }

  function searchView(route) {
    document.title = 'Search · Sermon Bank';
    let run = null;
    if (route.q) {
      // The scope is part of the key: each scope asks the server for its own answer, so choosing a chip always sends that scope.
      const key = JSON.stringify([state.workspaceId, route.q, route.scope, route.archived]);
      if (search?.key !== key) { search = { key, quick: null, deep: null }; announce('Searching…'); }
      run = search;
      const needs = stagesFor(route.scope);
      if (needs.deep && !run.deep) runStage(run, 'deep', route);
      if (needs.quick && !run.quick) runStage(run, 'quick', route);
    }
    const retry = stage => () => { if (run) run[stage] = null; render(); };
    return searchPage({
      route, quick: run?.quick ?? null, deep: run?.deep ?? null, search: runSearch,
      includeArchived: state.includeArchived, setIncludeArchived,
      rememberScope: searchScope => prefs.set({ searchScope }),
      retryQuick: retry('quick'), retryDeep: retry('deep')
    });
  }

  async function loadNotes(route, key) {
    notes = { key, phase: 'loading' };
    try {
      const data = await client.findInNotes(route.id, route.q);
      if (notes?.key === key) notes = { key, phase: 'ready', data };
    } catch (error) {
      if (notes?.key === key) notes = { key, phase: 'failed', error };
    }
    const current = currentRoute();
    if (notes?.key === key && current.name === 'sermon' && current.tab === 'notes') render();
  }

  function notesView(route, sermon) {
    const key = JSON.stringify([state.workspaceId, route.id, route.q]);
    if (route.q && notes?.key !== key) loadNotes(route, key);
    const ctx = {};
    if (route.loc) ctx.loc = route.loc;
    if (route.from === 'search' && route.searchReturn) { ctx.from = 'search'; ctx.searchReturn = route.searchReturn; }
    const find = q => visit(notesHref(route.id, cleanQuery(q), ctx), () => { notes = null; });
    return notesPanel({ sermon, route, result: route.q ? notes : null, announce, find, retry: () => { notes = null; render(); } });
  }

  const afterWrite = (message, id) => async () => {
    toast(message);
    await refreshLibrary();
    if (id) await loadDetail(id, true);
    render();
  };

  function openAddPreaching({ placeId = null, sermonId = null, date = null, features: overrideFeatures = null, initialNotes = [], moreDetailsOpen = false } = {}) {
    return addPreachingDialog({
      client,
      places: state.places,
      sermons: state.items, // first paint only: the dialog replaces it with the sermon-choices list as soon as that arrives
      defaultPlaceId: placeId,
      defaultSermonId: sermonId,
      defaultDate: date || mostRecentSunday(today()),
      features: overrideFeatures ?? state.features,
      initialNotes,
      moreDetailsOpen,
      // The dialog was closed after the preaching was saved but with notes still waiting: say so, then refresh.
      onPartial: async info => {
        if (info?.notesFailed) toast(`Preaching saved, but ${plural(info.notesFailed, 'note')} did not upload. Add them again from the sermon.`);
        await refreshAndRender();
      },
      onSaved: async result => {
        toast(result?.notesAdded ? `Preaching saved with ${plural(result.notesAdded, 'note')}.` : 'Preaching saved.');
        await refreshLibrary();
        if (result?.sermonId) {
          const current = currentRoute();
          if (current.name === 'sermon' && current.id === result.sermonId) {
            await loadDetail(result.sermonId, true);
            render();
          } else {
            setHash(sermonHref(result.sermonId, { loc: result.placeId || NO_LOCATION_ID }));
          }
        } else {
          render();
        }
      }
    });
  }

  /** Edit a sermon from a list row. The list omits the description, so load the whole sermon first or saving would blank it. */
  async function openEditSermon(listed) {
    const workspaceId = state.workspaceId;
    let sermon;
    try { sermon = await client.getSermon(listed.id); } catch (error) { toast(describeError(error)); return null; }
    return editSermonDialog({
      client, sermon,
      onSaved: async () => { toast('Changes saved.'); await refreshLibrary(); render(); },
      onDeleted: canEdit(state.role) ? async ({ closed } = {}) => {
        if (await deletedSermonToast(sermon, workspaceId) && (!closed || currentRoute().name === 'all-sermons')) render();
      } : null
    });
  }

  /** A sermon with no preaching yet: it is created from a title and lands on its record under No location. */
  function openNewSermon() {
    return newDraftDialog({
      client,
      onCreated: async created => {
        toast('Sermon added.');
        await refreshLibrary();
        setHash(sermonHref(created.id, { loc: NO_LOCATION_ID }));
      }
    });
  }

  function openLocationDialog(place = null, { openOnCreate = false } = {}) {
    return locationDialog({
      client,
      place,
      tools: place ? placeTools(place) : null,
      onPartial: refreshAndRender,
      onSaved: async saved => {
        const name = saved?.display_name || place?.display_name;
        toast(place ? 'Location saved.' : name ? `Location “${name}” created.` : 'Location created.');
        await refreshLibrary();
        if (openOnCreate && !place && saved?.id) setHash(locationHref(saved.id));
        else render();
      }
    });
  }

  /**
   * Save from the Locations to complete list. The location keeps its new country and city in memory at once, so the
   * list, the Library badge and the Library filters agree without a reload, and the lists are fetched again behind it.
   */
  async function completeLocation(place, fields) {
    const workspaceId = state.workspaceId;
    const saved = await client.updatePlace(place.id, fields);
    if (state.workspaceId !== workspaceId) return;
    state.places = state.places.map(p => (p.id === place.id
      ? { ...p, country: saved?.country ?? fields.country, city: saved?.city ?? fields.city, updated_at: saved?.updated_at ?? p.updated_at }
      : p));
    track(refreshLibrary());
  }

  /**
   * The place tools of the Edit location modal. An alias change shows in the lists at once and is fetched again behind
   * it; a refused one throws to the modal, which shows it. A merge removes the place, so when its own page is open the
   * address is replaced by the survivor's.
   */
  function placeTools(place) {
    const changeAlias = async (change, message) => {
      const workspaceId = state.workspaceId;
      const saved = await change();
      if (state.workspaceId !== workspaceId) return saved;
      state.places = state.places.map(p => (p.id === place.id
        ? { ...p, aliases: Array.isArray(saved?.aliases) ? saved.aliases : p.aliases, updated_at: saved?.updated_at ?? p.updated_at }
        : p));
      toast(message);
      announce(message);
      track(refreshLibrary());
      return saved;
    };
    return {
      others: state.places.filter(p => p.id !== place.id),
      addAlias: alias => changeAlias(() => client.addPlaceAlias(place.id, alias), `Alias “${alias}” added.`),
      removeAlias: alias => changeAlias(() => client.removePlaceAlias(place.id, alias), `Alias “${alias}” removed.`),
      onMerged: async merged => {
        toast('Locations merged.');
        await refreshLibrary();
        const route = currentRoute();
        if (route.name === 'location' && route.id === place.id && merged?.target_place_id) redirect(locationHref(merged.target_place_id));
        render();
      }
    };
  }

  /**
   * A place page's place when it is not in the loaded list: the API answers a merged-away id with 200 {merged_into: the
   * survivor} (the address is replaced by the survivor's, here, not by following a redirect), a place another person just
   * added (the list is fetched again) or not found.
   */
  async function resolvePlace(id) {
    const lookup = { id, phase: 'loading' };
    placeLookup = lookup;
    try {
      const found = await client.getPlace(id);
      if (placeLookup !== lookup) return;
      const refreshed = await refreshLibrary('The location list could not be refreshed. Try again.');
      if (placeLookup !== lookup) return;
      if (!refreshed && !state.places.some(p => p.id === id)) throw new Error('Location list refresh failed');
      const survivorId = typeof found?.merged_into === 'string' ? found.merged_into : found?.merged_into?.id;
      if (survivorId && survivorId !== id) {
        placeLookup = null;
        if (currentRoute().id === id) {
          const survivor = state.places.find(p => p.id === survivorId);
          toast(survivor ? `That location was merged. Showing “${survivor.display_name}”.` : 'That location was merged.');
          redirect(locationHref(survivorId));
        }
      } else if (state.places.some(p => p.id === id)) placeLookup = null;
      else lookup.phase = 'missing';
    } catch (error) {
      if (placeLookup !== lookup) return;
      if (error instanceof ApiError && error.status === 404) lookup.phase = 'missing';
      else { lookup.phase = 'failed'; lookup.error = error; }
    }
    const current = currentRoute();
    if (current.name === 'location' && current.id === id) render();
  }

  /** The choices that decide what All Sermons asks for. Any change gives a new key, so the page asks again. */
  const allSermonsKey = () => {
    const { view, sort, dir, grouping, tags } = state.allSermons;
    return JSON.stringify([state.workspaceId, view, view === 'list' ? [sort, dir] : grouping, tags.map(tag => tagKey(tag.name)), state.includeArchived]);
  };

  function loadAllSermons() {
    const { view, sort, dir, grouping, tags } = state.allSermons;
    const run = allSermons = { key: allSermonsKey(), phase: 'loading' };
    // A sort header is rebuilt with the results, so focus on one goes to the heading unless it is put back when the answer lands.
    const focusKey = document.activeElement?.getAttribute?.('data-focus-key');
    const archived = state.includeArchived;
    const request = view === 'list' ? client.loadAllSermons({ sort, dir, archived, tags }) : client.loadTimeline({ grouping, archived, tags });
    request.then(
      data => { run.phase = 'ready'; run.data = data; },
      error => { run.phase = 'failed'; run.error = error; }
    ).then(() => {
      // A newer choice, another page or another workspace makes this answer stale.
      if (allSermons !== run || currentRoute().name !== 'all-sermons') return;
      announce(run.phase === 'ready' ? (view === 'list' ? listSummary(run.data, tags) : timelineSummary(run.data, tags)) : describeError(run.error));
      render();
      // Only when focus fell back to the heading or the page: a control the person moved to meanwhile keeps it.
      const now = document.activeElement;
      if (focusKey?.startsWith('sort-') && (!now || now === document.body || now.getAttribute('id') === 'page-title')) root.querySelector(`[data-focus-key="${focusKey}"]`)?.focus();
    });
  }

  /**
   * Take in the choices an All Sermons address names (a tag link on a sermon, a shared link). Only the choices it names
   * change, and only when the address is new to the page: the page keeps the address in step with its own choices
   * (see syncAllSermonsAddress), so a change made here is never undone by its own address. They are not saved: a link is
   * a visit, the saved view, sort and grouping stay the person's own.
   */
  function takeInAllSermonsAddress(route) {
    const address = getHash();
    if (address === allSermonsAddress) return;
    allSermonsAddress = address;
    const changes = {};
    if (route.view) changes.view = route.view;
    if (route.sort) { changes.sort = route.sort; changes.dir = route.dir ?? SORT_DEFAULT_DIR[route.sort]; } else if (route.dir) changes.dir = route.dir;
    if (route.group) changes.grouping = route.group;
    if (route.tags) changes.tags = route.tags.map(name => ({ name }));
    if (Object.keys(changes).length) state.allSermons = { ...state.allSermons, ...changes };
    // A link from an archived sermon turns Include archived on, as the switch would (its counts are fetched again after this render).
    if (route.archived && !state.includeArchived) {
      state.includeArchived = true;
      Promise.resolve().then(() => refreshLibrary('The counts could not be reloaded. Reload the page to see the latest.')).then(() => render());
    }
    // An address that names no tags while the page still filters on some (the rail link, a hand-edited address) is brought back in step.
    if (!route.tags && state.allSermons.tags.length) syncAllSermonsAddress();
  }

  /** Write the page's own choices into the address (replaced in place, so Back and reload return to the same list). */
  function syncAllSermonsAddress() {
    const { view, sort, dir, grouping, tags } = state.allSermons;
    const href = hrefFor({
      name: 'all-sermons', view, tags, archived: state.includeArchived, ...(view === 'list' ? { sort, dir } : { group: grouping === 'default' ? null : grouping })
    });
    if (href === getHash()) return;
    allSermonsAddress = href;
    replaceHash(href);
  }

  function setAllSermons(changes, saved) {
    state.allSermons = { ...state.allSermons, ...changes };
    if (saved) track(prefs.set(saved));
    syncAllSermonsAddress();
    render();
  }

  function toggleAllSermonsTag(tag) {
    const { tags } = state.allSermons;
    const on = hasTag(tags, tag);
    if (!on && tags.length >= MAX_TAG_FILTERS) { toast(`Up to ${MAX_TAG_FILTERS} tags can be combined. Take one off first.`); return; }
    setAllSermons({ tags: on ? tags.filter(entry => tagKey(entry.name) !== tagKey(tag.name)) : [...tags, { id: tag.id, name: tag.name }] });
    // The tag that was chosen may be gone from the page (a row it was on no longer matches), so focus goes to the chips.
    root.querySelector(on ? '#all-sermons-tags' : `[data-focus-key="${tagFocusKey(tag)}"]`)?.focus();
  }

  function allSermonsView(route) {
    takeInAllSermonsAddress(route);
    document.title = 'All Sermons · Sermon Bank';
    if (allSermons?.key !== allSermonsKey()) loadAllSermons();
    const scriptures = state.allSermons.view === 'timeline' ? new Map(state.items.map(item => [item.id, (item.scripture_references || []).join('; ')])) : null;
    return allSermonsPage({
      state: state.allSermons, role: state.role, includeArchived: state.includeArchived,
      answer: allSermons, scriptureOf: id => scriptures?.get(id) || '',
      navigate: setHash, setIncludeArchived, newSermon: () => openNewSermon(),
      setView: view => { if (VIEW_CHOICES.includes(view) && view !== state.allSermons.view) setAllSermons({ view }, { allSermonsView: view }); },
      setSort: ({ sort, dir }) => setAllSermons({ sort, dir }, { allSermonsSort: sortChoice({ sort, dir }) }),
      setGrouping: grouping => setAllSermons({ grouping }, { allSermonsGrouping: grouping }),
      toggleTag: toggleAllSermonsTag, announce,
      // The quick filter is only the words in the box (never saved, never sent to the server): the page filters what it loaded.
      setQuery: q => { state.allSermons = { ...state.allSermons, q }; },
      clearFilter: () => { setAllSermons({ q: '' }); root.querySelector('#all-sermons-search')?.focus(); },
      searchEverything: q => setHash(hrefFor({ name: 'search', q: cleanQuery(q), scope: 'everything', archived: state.includeArchived })),
      clearTags: () => { setAllSermons({ tags: [] }); root.querySelector('#all-sermons-tags')?.focus(); },
      retry: () => { allSermons = null; render(); }
    });
  }

  // Tags on the sermon detail. The editor's data (GET /tags of the sermon) belongs to one loaded sermon object: a reload of the
  // sermon (after an Edit, say) gives a new object, so suggestions are read again for the new title or notes.
  const onTaggedSermon = te => {
    const route = currentRoute();
    return tagEditor === te && route.name === 'sermon' && route.id === te.sermon.id;
  };

  async function loadTags(te) {
    const read = te.read = (te.read || 0) + 1;
    try {
      const data = await client.listSermonTags(te.sermon.id);
      if (te.read !== read || !onTaggedSermon(te)) return;
      te.data = data;
      syncSermonTags(te, data.tags);
      te.phase = 'ready';
      te.error = '';
    } catch (error) {
      if (te.read !== read || !onTaggedSermon(te)) return;
      te.phase = 'failed';
      te.error = tagErrorText(error);
    }
    if (onTaggedSermon(te)) render();
  }

  /** The editor state for the open sermon, or null for a role that only reads. Starts the first read. */
  function tagsFor(sermon) {
    if (!canEdit(state.role)) return null;
    if (tagEditor?.sermon !== sermon) {
      const draft = tagEditor?.sermon.id === sermon.id ? tagEditor.draft : '';
      tagEditor = { sermon, phase: 'loading', data: null, draft, error: '', busy: false };
      track(loadTags(tagEditor));
    }
    return tagEditor;
  }

  /** The sermon's tag names, kept current on the page and in the Library's cached list after each tag write. */
  function syncSermonTags(te, tags) {
    const next = { ...te.sermon, tags: tags.map(tag => tag.name) };
    if (detail?.id === next.id) detail = { ...detail, sermon: next };
    te.sermon = next;
    state.items = state.items.map(item => (item.id === next.id && Array.isArray(item.tags) ? { ...item, tags: next.tags } : item));
  }

  /**
   * One tag write, one at a time. The whole list is read again afterwards (suggestions change once a name is decided), so the
   * page never shows a guess. `focus.ok` and `focus.failed` name the control that gets focus once the page is drawn again.
   */
  const writeTags = (te, write) => track(runTagWrite(te, write));
  async function runTagWrite(te, { request, announced, focus }) {
    if (tagEditor !== te || te.phase !== 'ready' || te.busy) return;
    const workspaceId = state.workspaceId;
    const writeClient = client;
    te.busy = true;
    te.error = '';
    root.querySelector('[data-tag-editor]')?.setAttribute('aria-busy', 'true');
    let saved = false;
    let failure = null;
    try { await request(); saved = true; } catch (error) { failure = error; te.error = tagErrorText(error); }
    // The sermon was merged into another while this page was open: every write would be refused, and its tag list now answers
    // with the survivor's. Load the sermon again, so the page moves to the survivor the way an old address does.
    if (failure instanceof ApiError && failure.code === 'sermon_merged') {
      te.busy = false;
      if (onTaggedSermon(te)) render();
      track(loadDetail(te.sermon.id, true));
      return;
    }
    try {
      const data = await writeClient.listSermonTags(te.sermon.id);
      if (tagEditor === te) { te.data = data; syncSermonTags(te, data.tags); }
    } catch {
      // The list on the page is out of date, so it is not offered for more edits until it has been read again.
      te.phase = 'failed';
      te.error = saved ? 'Saved, but the list could not be reloaded.' : `${te.error} The list could not be reloaded.`;
    }
    te.busy = false;
    if (saved) announce(announced);
    if (state.workspaceId === workspaceId && tagEditor !== te && tagEditor?.sermon.id === te.sermon.id && onTaggedSermon(tagEditor)) {
      await loadTags(tagEditor);
    }
    if (!onTaggedSermon(te)) return;
    // Focus follows the write only if it was still in the editor (or nowhere): a person who moved on keeps their place.
    const now = document.activeElement;
    const stay = !now || now === document.body || !now.isConnected || Boolean(now.closest?.('[data-tag-editor]'));
    render();
    if (!stay) return;
    const key = saved ? focus.ok : focus.failed;
    (root.querySelector(`[data-focus-key="${key}"]`) || root.querySelector('[data-focus-key="tag-add-input"]'))?.focus();
  }

  function tagActions(te) {
    const id = te.sermon.id;
    const next = (list, index, prefix) => (list.length > 1 ? `${prefix}${Math.min(index, list.length - 2)}` : 'tag-add-input');
    const decide = (index, call, verb, prefix) => {
      const suggestion = te.data.suggested[index];
      if (!suggestion) return;
      writeTags(te, {
        request: () => call(id, suggestion), announced: `${verb} ${suggestion.name}.`,
        focus: { ok: next(te.data.suggested, index, 'suggest-accept-'), failed: `${prefix}${index}` }
      });
    };
    return {
      setDraft: value => { te.draft = value; if (te.error) te.error = ''; },
      add: value => {
        const clean = cleanTagName(value, te.data.tags);
        if (clean.error) {
          te.draft = value;
          te.error = clean.error;
          render();
          root.querySelector('[data-focus-key="tag-add-input"]')?.focus();
          return;
        }
        writeTags(te, {
          // Text typed while the write ran is kept: only the text that was sent is cleared.
          request: async () => { await client.addSermonTag(id, clean.name); if (te.draft === value) te.draft = ''; },
          announced: `Added tag ${clean.name}.`, focus: { ok: 'tag-add-input', failed: 'tag-add-input' }
        });
      },
      remove: index => {
        const tags = te.data.tags;
        const tag = tags[index];
        if (!tag) return;
        writeTags(te, {
          request: () => client.removeSermonTag(id, tag.id), announced: `Removed tag ${tag.name}.`,
          focus: { ok: tags.length > 1 ? `tag-remove-${(tags[index + 1] ?? tags[index - 1]).id}` : 'tag-add-input', failed: `tag-remove-${tag.id}` }
        });
      },
      accept: index => decide(index, client.acceptSuggestedTag, 'Added tag', 'suggest-accept-'),
      hide: index => decide(index, client.hideSuggestedTag, 'Hid suggested tag', 'suggest-hide-'),
      retry: () => { te.phase = 'loading'; te.error = ''; render(); track(loadTags(te)); }
    };
  }

  function openDocsModal(sermon) {
    if (!canEdit(state.role)) return null;
    return docsPrivacyDialog({
      client,
      sermon,
      role: state.role,
      toast,
      onChanged: async fresh => {
        if (!fresh) return;
        if (detail?.id === sermon.id) {
          detail = { id: fresh.id, phase: 'ready', sermon: fresh };
          if (fresh.id !== sermon.id) {
            const route = currentRoute();
            if (route.name === 'sermon' && route.id === sermon.id) {
              toast(`That address belonged to a sermon that was merged. Showing “${fresh.title}”.`);
              replaceHash(hrefFor({ ...route, id: fresh.id }));
            }
          }
        }
        await refreshLibrary();
        if (currentRoute().name === 'sermon' && currentRoute().id === fresh.id) render();
      }
    });
  }

  /**
   * Legacy #/settings/docs?sermon=<uuid>: verify the sermon exists, replace the address with its detail page,
   * and open the modal for roles that can edit. Missing or unknown sermons redirect to #/library.
   */
  async function resolveLegacyDocs(id) {
    const workspaceId = state.workspaceId;
    const lookup = { id, phase: 'loading' };
    docsLookup = lookup;
    try {
      const sermon = await client.getSermon(id);
      if (docsLookup !== lookup || state.workspaceId !== workspaceId) return;
      const current = currentRoute();
      if (current.name !== 'legacy-docs' || current.sermon !== id) return;
      docsLookup = null;
      detail = { id: sermon.id, phase: 'ready', sermon };
      pendingDocsModal = canEdit(state.role) ? sermon.id : null;
      redirect(sermonHref(sermon.id));
    } catch (error) {
      if (docsLookup !== lookup || state.workspaceId !== workspaceId) return;
      const current = currentRoute();
      if (current.name !== 'legacy-docs' || current.sermon !== id) return;
      if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
        docsLookup = null;
        redirect(LIBRARY_HREF);
        return;
      }
      lookup.phase = 'failed';
      lookup.error = error;
      render();
    }
  }

  function sermonView(route) {
    if (!detail || detail.id !== route.id) {
      detail = { id: route.id, phase: 'loading' };
      loadDetail(route.id, false);
    }
    if (detail.phase === 'loading') return loading('Loading sermon…');
    if (detail.phase === 'failed') {
      const { error } = detail;
      if (error instanceof ApiError && error.status === 404) {
        return emptyState({
          title: 'Sermon not found',
          body: 'It may have been removed, or it may belong to a workspace you don’t have access to.',
          actions: [h('a', { class: 'btn', href: LIBRARY_HREF }, 'Back to the library')]
        });
      }
      return errorState({
        title: 'This sermon could not be loaded', body: describeError(error),
        actions: [h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { detail = null; render(); } }, 'Try again')]
      });
    }
    const { sermon } = detail;
    const workspaceId = state.workspaceId;
    document.title = `${sermon.title} · Sermon Bank`;
    const done = message => afterWrite(message, sermon.id);
    const tags = route.tab === 'notes' ? null : tagsFor(sermon);
    return sermonPage({
      sermon, role: state.role, layout: state.layout, route, tags, tagActions: tags && tagActions(tags), places: state.places, libraryHref: libraryHref(state.locationFilters),
      retryExtraction: versionId => client.retryExtraction(sermon.id, versionId),
      renderRetry: () => { if (detail?.sermon === sermon && currentRoute().id === sermon.id) render(); },
      refreshSermon: (versionId, retryUi, message) => {
        if (detail?.sermon !== sermon) return Promise.resolve(false);
        return loadDetail(sermon.id, true, fresh => {
          retryUi.busy = false;
          retryUi.message = message;
          retryUi.error = true;
          const version = fresh.versions?.find(item => item.id === versionId);
          if (version) version.retryUi = retryUi;
        });
      },
      tab: route.tab || 'details', q: route.q,
      notes: route.tab === 'notes' ? notesView(route, sermon) : null,
      edit: () => editSermonDialog({
        client, sermon, onSaved: done('Changes saved.'),
        onDeleted: canEdit(state.role) ? async ({ closed } = {}) => {
          if (!await deletedSermonToast(sermon, workspaceId)) return;
          const current = currentRoute();
          if (closed || current.name !== 'sermon' || current.id !== sermon.id) {
            if (current.name === 'all-sermons') render();
            return; // the person already went elsewhere
          }
          detail = null;
          // Replace, not push: Back must not return to the deleted sermon.
          redirect(route.from === 'all-sermons' ? hrefFor({ name: 'all-sermons' }) : libraryHref(state.locationFilters));
        } : null
      }),
      logPreaching: () => openAddPreaching({ placeId: route.loc || null, sermonId: sermon.id }),
      manageDocs: canEdit(state.role) ? () => openDocsModal(sermon) : null,
      // Owners only: correct the detected Scripture (sends just that field). Tags are edited in the tag editor.
      editScripture: isOwner(state.role) ? () => editScriptureDialog({ client, sermon, onSaved: done('Scripture saved.') }) : null,
      editEvent: event => editEventDialog({
        client, event, places: state.places, versions: sermon.versions || [],
        onSaved: done('Preaching updated.')
      }),
      mergeSermon: canEdit(state.role) ? () => mergeSermonDialog({
        client, sermon, places: state.places,
        others: state.items.filter(s => s.id !== sermon.id && !s.archived_at), // first paint only, replaced by sermon-choices
        onDone: async merged => {
          const survivor = merged?.target;
          toast(survivor ? `Merged into “${survivor.title}”.` : 'Sermons merged.');
          await refreshLibrary();
          if (survivor) {
            detail = null;
            setHash(sermonHref(survivor.id, route.loc ? { loc: route.loc } : {}));
          } else render();
        }
      }) : null,
      archive: () => confirmArchiveDialog({ client, sermon, restore: false, onDone: done('Sermon archived.') }),
      restore: () => confirmArchiveDialog({ client, sermon, restore: true, onDone: done('Sermon restored.') })
    });
  }

  function locationView(route) {
    const loc = route.id === NO_LOCATION_ID
      ? fallbackLocation(state.fallback)
      : state.places.find(p => p.id === route.id);
    if (!loc) {
      if (placeLookup?.id !== route.id) resolvePlace(route.id);
      if (placeLookup?.phase === 'loading') return loading('Loading location…');
      if (placeLookup?.phase === 'failed') {
        return errorState({
          title: 'This location could not be loaded', body: describeError(placeLookup.error),
          actions: [h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { placeLookup = null; render(); } }, 'Try again')]
        });
      }
      document.title = 'Location not found · Sermon Bank';
      return emptyState({
        title: 'Location not found',
        body: 'It may have been merged or removed, or it may belong to another workspace.',
        actions: [h('a', { class: 'btn btn-primary', href: LIBRARY_HREF }, 'Back to the library')]
      });
    }
    placeLookup = null;
    document.title = `${loc.display_name} · Sermon Bank`;
    // A view named in the address wins and is saved, as #/library/rows is for the Library.
    if (route.view && route.view !== state.historyView) {
      state.historyView = route.view;
      prefs.set({ historyView: route.view });
    }
    return locationHistoryPage({
      location: loc,
      state,
      client,
      view: state.historyView || 'table',
      sort: state.historySort,
      announce,
      setHash,
      setHistoryView, setHistorySort, setIncludeArchived,
      addPreaching: placeId => openAddPreaching({ placeId }),
      editSermon: openEditSermon,
      editLocation: target => openLocationDialog(target)
    });
  }

  function noWorkspaceView() {
    const name = workspaceNameField({ value: 'My Sermons' });
    const message = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const form = h('form', {
      class: 'state-form', novalidate: true,
      onsubmit: async event => {
        event.preventDefault();
        message.setAttribute('hidden', '');
        const invalid = workspaceNameError(name.control.value);
        name.setError(invalid);
        if (invalid) { name.control.focus(); return; }
        try {
          await api.post('/api/workspaces', { name: name.control.value.trim() });
          await start();
        } catch (error) {
          message.textContent = describeError(error);
          message.removeAttribute('hidden');
        }
      }
    }, name.wrapper, message, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Create workspace'));
    return h('section', { class: 'state state-empty' },
      h('h2', null, 'You don’t have a workspace yet'),
      h('p', null, 'Create your own private workspace, or use the invitation code an owner gave you.'),
      form,
      joinForm({ join: joinWithCode }),
      h('a', { href: hrefFor({ name: 'settings', section: 'layout' }) }, 'Layout settings'));
  }

  const firstRunKey = () => `sermon-bank-first-run:${state.account?.id}:${state.workspaceId}`;
  function firstRunSeen() {
    try { return firstRunStorage?.getItem(firstRunKey()) === 'done'; } catch { return false; }
  }
  function markFirstRunDone() {
    try { firstRunStorage?.setItem(firstRunKey(), 'done'); } catch { /* still leave the welcome */ }
  }

  function finishFirstRun(destination = LIBRARY_HREF) {
    markFirstRunDone();
    visit(destination);
  }

  function firstRunView(step) {
    const button = (label, action, fn, primary = false) => h('button', {
      type: 'button', class: `btn btn-touch${primary ? ' btn-primary' : ''}`, 'data-first-run-action': action, onclick: fn
    }, label);
    const go = next => visit(`#/welcome?step=${next}`);
    let body;
    if (step === 'welcome') {
      body = [h('p', null, 'Set up your workspace to begin.'),
        h('div', { class: 'state-actions' }, button('Get started', 'start', () => go('places'), true), button('Skip for now', 'skip', () => finishFirstRun()))];
    } else if (step === 'places') {
      body = [h('p', null, 'Add each church or location where you preach.'),
        state.places.length ? h('ul', { class: 'first-run-places', 'aria-label': 'Locations added' }, ...state.places.map(place => h('li', null, lineIcon('pin', 16), h('span', null, place.display_name)))) : h('p', { class: 'muted' }, 'No locations added yet.'),
        h('div', { class: 'state-actions' }, button('Add location', 'add-location', () => openLocationDialog(), !state.places.length), button('Continue', 'continue', () => go('next'), state.places.length > 0), button('Skip for now', 'skip', () => finishFirstRun()))];
    } else {
      body = [h('p', null, 'Add one now, import a CSV, or go to the Library.'),
        h('div', { class: 'state-actions' }, button('Add one sermon', 'sermon', () => {
          markFirstRunDone();
          replaceHash(LIBRARY_HREF); render(); openNewSermon();
        }, true),
          button('Import a CSV', 'import', () => finishFirstRun('#/settings/import')),
          button('Go to Library', 'library', () => finishFirstRun())),
        h('p', { class: 'muted' }, 'Google Docs import is coming soon.')];
    }
    return h('section', { class: 'first-run', 'data-first-run': step },
      h('p', { class: 'muted' }, `Step ${{ welcome: 1, places: 2, next: 3 }[step]} of 3`),
      h('h1', { id: 'page-title', class: 'page-title', tabindex: '-1' }, step === 'welcome' ? 'Welcome to Sermon Bank' : step === 'places' ? 'Add locations' : 'Add your sermons'), ...body);
  }

  function readyView(route) {
    if (route.name !== 'search') search = null;
    if (route.name !== 'all-sermons') { allSermons = null; allSermonsAddress = null; }
    if (route.name !== 'sermon') tagEditor = null;
    if (route.name !== 'legacy-docs') docsLookup = null;
    if (route.name !== 'sermon' && route.name !== 'legacy-docs') pendingDocsModal = null;
    if (!(route.name === 'sermon' && route.tab === 'notes')) notes = null;
    if (!(route.name === 'settings' && route.section === 'layout')) state.layoutError = null;

    if (route.name === 'welcome') {
      return firstRunView(route.step);
    }
    if (route.name === 'legacy-docs' && route.sermon) {
      if (docsLookup?.id !== route.sermon) track(resolveLegacyDocs(route.sermon));
      if (docsLookup?.phase === 'failed') {
        return errorState({
          title: 'This sermon could not be loaded', body: describeError(docsLookup.error),
          actions: [h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { docsLookup = null; render(); } }, 'Try again')]
        });
      }
      return loading('Loading sermon…');
    }
    if (route.name === 'sermon') return sermonView(route);
    detail = null;
    if (route.name === 'location') return locationView(route);
    if (route.name === 'locations-complete') {
      document.title = 'Locations to complete · Sermon Bank';
      return locationsCompletePage({ state, announce, save: completeLocation });
    }
    if (route.name === 'all-sermons') return allSermonsView(route);
    if (route.name === 'search') return searchView(route);
    if (route.name === 'settings') {
      document.title = 'Settings · Sermon Bank';
      return settingsPage({
        route, state, client, toast, setHash: href => visit(href, () => {}),
        refreshLibrary, switchWorkspace, join: joinWithCode, changeLayout,
        setLocationView, setHistoryView, resetViews
      });
    }
    if (route.name !== 'library') {
      return emptyState({
        title: 'That page doesn’t exist', body: 'Check the address, or head back to the library.',
        actions: [h('a', { class: 'btn btn-primary', href: LIBRARY_HREF }, 'Go to the library')]
      });
    }
    document.title = 'Library · Sermon Bank';
    // An explicit current view in the address (#/library/rows, #/library/table) wins and is saved to locationView.
    if (hasLibraryView(getHash())) {
      state.locationView = route.view;
      prefs.set({ locationView: route.view });
    }
    state.locationFilters = { ...NO_FILTERS, ...route.filters };
    const page = libraryPage({
      state, client, view: route.view, announce, setHash,
      setLocationView, setLocationFilters, setIncludeArchived,
      addPreaching: () => openAddPreaching(),
      newSermon: () => openNewSermon(),
      newLocation: () => openLocationDialog(null, { openOnCreate: true }),
      editLocation: target => openLocationDialog(target)
    });
    // Floating latest-sermons card (editors get the + to log last weekend).
    const float = latestFloat({ state, today: today(), search: typeof window === 'undefined' ? '' : window.location.search, logWeekend: date => openAddPreaching({ date }) });
    page.append(float);
    return page;
  }

  /** A result landing on the page already showing this search swaps only the results, so a half-typed query and its focus survive. */
  function keepSearchForm(next) {
    const live = root.querySelector('.search-page');
    if (!live || live.getAttribute('data-search-key') !== next.getAttribute('data-search-key')) return next;
    live.querySelector('#search-results').replaceChildren(...next.querySelector('#search-results').children);
    return live;
  }

  function render() {
    // An address from before the place pages is replaced (not pushed) by its current one, so Back never returns to it.
    const legacy = legacyRedirect(getHash());
    if (legacy) redirect(legacy);
    let route = currentRoute();
    if (state.phase === 'ready' && route.name === 'welcome' && !canEdit(state.role)) {
      replaceHash(LIBRARY_HREF);
      route = currentRoute();
    }
    const signature = `${route.name}|${route.id || ''}|${route.section || ''}|${route.step || ''}|${route.tab || ''}`;
    // Leaving the page a modal was opened on (Back, a typed address) closes it, so it never floats over another view.
    if (lastSignature !== null && signature !== lastSignature) {
      closeOpenDialogs();
      state.filterSheetOpen = false;
      state.historySheetOpen = false;
      // Leaving a place page for one of its sermons keeps where it was scrolled to, for the way back. Leaving it for
      // anywhere else forgets it, so a later visit that only passes through a sermon of this place starts at the top.
      if (lastRoute?.name === 'location') {
        state.historyReturn = route.name === 'sermon' && route.loc === lastRoute.id ? { place: lastRoute.id, sermon: route.id, y: readScroll() } : null;
      }
    }
    if (signature !== headerSignature) { renderHeader(); headerSignature = signature; }
    const focusKey = document.activeElement?.getAttribute?.('data-focus-key');
    const focused = rememberFocus();
    let view;
    loadingNext = null;
    if (state.phase === 'boot' || state.phase === 'loading') view = loading('Loading your library…', LOADING_TITLES[route.name], { splash: true });
    else if (state.phase === 'signedout') {
      view = deniedState({
        title: 'Your session has ended', body: 'Sign in again to keep working. Nothing you have saved is lost.',
        actions: [h('a', { class: 'btn btn-primary', href: '/' }, 'Sign in')]
      });
    } else if (state.phase === 'denied') {
      view = deniedState({
        title: 'You don’t have access to this workspace',
        body: 'Ask an owner or admin to invite you, or switch to a workspace you belong to.',
        actions: state.workspaces.filter(w => w.id !== state.workspaceId).map(w => h('button', { type: 'button', class: 'btn', onclick: () => switchWorkspace(w.id) }, `Open ${w.name}`))
      });
    } else if (state.phase === 'error') {
      view = errorState({
        title: 'The library could not be loaded', body: describeError(state.error?.error),
        actions: [h('button', { type: 'button', class: 'btn btn-primary', onclick: () => (state.error?.retry || start)() }, 'Try again')]
      });
    } else if (state.phase === 'no-workspace' && !(route.name === 'settings' && route.section === 'layout')) view = noWorkspaceView();
    else view = readyView(route);
    if (route.name === 'search' && state.phase === 'ready') view = keepSearchForm(view);
    loadingShown = loadingNext;

    const bar = state.phase === 'ready' ? workspaceBar({ state, route, switchWorkspace, newWorkspace }) : null;
    mount(root, bar, view);

    // Back from a sermon opened on a place page returns to the same spot of that page; any other new page starts at the top.
    const back = state.historyReturn;
    const returnTo = route.name === 'location' && lastRoute?.name === 'sermon' && back?.place === route.id && back.sermon === lastRoute.id ? back.y : 0;
    let keepScroll = false;
    if (lastSignature !== null && signature !== lastSignature) {
      needsFocus = true;
      if (returnTo > 0 && state.phase === 'ready' && root.querySelector('.location-history')) keepScroll = true;
      else scrollToTop?.();
    }
    if (route.name === 'location' && signature !== lastSignature) state.historyReturn = null; // used once
    lastSignature = signature;
    lastRoute = route;
    const target = focusKey && root.querySelector(`[data-focus-key="${focusKey}"]`);
    if (target) target.focus();
    else if (needsFocus) {
      (root.querySelector('#sermon-title') || root.querySelector('#page-title') || root).focus(keepScroll ? { preventScroll: true } : undefined);
      needsFocus = Boolean(root.querySelector('.state-loading'));
    } else restoreFocus(root, focused);
    if (keepScroll) scrollTo(returnTo);

    if (state.phase === 'ready' && route.name === 'sermon' && detail?.phase === 'ready' && pendingDocsModal === detail.sermon.id) {
      pendingDocsModal = null;
      openDocsModal(detail.sermon);
    }
  }

  return { start, render, state, idle, refreshLibrary };
}
