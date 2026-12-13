// Workspace-scoped data access for the library UI. Everything goes through the same
// authenticated API the server enforces; the UI never trusts its own role checks.
import { emptyFallback } from './locations-model.js';
import { listQuery, timelineQuery } from './all-sermons-model.js';

const SERMON_PAGE = 100;
const EVENT_PAGE = 1000;
const CHOICE_PAGE = 500; // the most /sermon-choices returns per page
// Far past any real workspace. Only a server that never ends its list reaches these, and that is an error.
const PAGE_LIMIT = 10000; // cursor pages of places
const MAX_OFFSET = 100000; // the highest offset the list endpoints accept

/** A list that could not be read to its end. Callers show it as a load error, never as a shorter list. */
export class IncompleteListError extends Error {
  constructor(what) {
    super(`The ${what} list could not be loaded completely. Reload the page to try again.`);
    this.name = 'IncompleteListError';
  }
}

/**
 * Every row of an offset-paged list. A page shorter than `limit` is the server saying it is done, so there is no page cap:
 * a 6,001st sermon is loaded like the first. A response without the list, or a list still full at the server's highest
 * offset, is an error.
 */
export async function listAll(api, path, key, limit) {
  const items = [];
  for (let offset = 0; offset <= MAX_OFFSET; offset += limit) {
    const sep = path.includes('?') ? '&' : '?';
    const data = await api.get(`${path}${sep}limit=${limit}&offset=${offset}`);
    if (!Array.isArray(data?.[key])) throw new IncompleteListError(key);
    items.push(...data[key]);
    if (data[key].length < limit) return items;
  }
  throw new IncompleteListError(key);
}

/**
 * Every place in the workspace: GET /places returns at most 500 per page, so follow next_cursor until it is null.
 * A response without next_cursor is one complete page. The fallback comes from the first page.
 * A missing list, a repeated cursor or a chain that never ends means the end cannot be reached: an error, not a partial result.
 */
export async function listAllPlaces(api, path) {
  const places = [];
  const seen = new Set();
  let fallback;
  let cursor = null;
  for (let page = 0; ; page++) {
    if (page === PAGE_LIMIT) throw new IncompleteListError('places');
    const sep = path.includes('?') ? '&' : '?';
    const data = await api.get(cursor === null ? path : `${path}${sep}cursor=${encodeURIComponent(cursor)}`);
    if (!Array.isArray(data?.places)) throw new IncompleteListError('places');
    places.push(...data.places);
    fallback ??= data.fallback;
    const next = data.next_cursor;
    if (typeof next !== 'string' || !next) break;
    if (seen.has(next)) throw new IncompleteListError('places');
    seen.add(next);
    cursor = next;
  }
  return { places: unique(places), fallback: fallback || emptyFallback() };
}

/**
 * POST one pending note (see add-preaching-model) to the notes API: raw bytes or text with the label in the query, or JSON for Google links.
 * The note's idempotency key travels with every attempt, so a retry after a lost response gets the first result back instead of a second note.
 */
export function addNote(api, path, note) {
  const label = String(note.label || '').trim().slice(0, 120);
  const query = label ? `?label=${encodeURIComponent(label)}` : '';
  const options = note.idempotencyKey ? { headers: { 'idempotency-key': note.idempotencyKey } } : undefined;
  switch (note.kind) {
    case 'pdf': return api.postBinary(`${path}${query}`, note.file, 'application/pdf', options);
    case 'docx': return api.postBinary(`${path}${query}`, note.file, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', options);
    case 'text': return api.postBinary(`${path}${query}`, note.text, 'text/plain; charset=utf-8', options);
    case 'google_doc': return api.post(path, { kind: 'google_doc', label, google_document_id: note.documentId }, options);
    case 'drive': return api.post(path, { kind: 'drive', label, google_document_id: note.documentId, source_url: note.url || null }, options);
    default: return Promise.reject(new Error('unknown note kind'));
  }
}

const unique = items => [...new Map(items.map(item => [item.id, item])).values()];

export function createLibraryClient(api, workspaceId) {
  const base = `/api/workspaces/${workspaceId}`;
  return {
    /** All sermons (archived included, so the switch can show them), all preaching events, and all places with the No location fallback. Place counts leave archived sermons out unless includeArchived. */
    async loadLibrary({ includeArchived = false } = {}) {
      const flag = `include_archived=${includeArchived ? 'true' : 'false'}`;
      const [sermons, events, placeData] = await Promise.all([
        listAll(api, `${base}/sermons?archived=include`, 'sermons', SERMON_PAGE),
        listAll(api, `${base}/events?${flag}`, 'events', EVENT_PAGE),
        listAllPlaces(api, `${base}/places?${flag}`)
      ]);
      return {
        sermons: unique(sermons),
        events: unique(events),
        places: placeData.places,
        fallback: placeData.fallback
      };
    },
    /** One row per sermon (GET /all-sermons). A response without its list is an error, never an empty page. */
    async loadAllSermons(query) {
      const data = await api.get(`${base}/all-sermons?${listQuery(query)}`);
      if (!Array.isArray(data?.sermons)) throw new IncompleteListError('sermons');
      return data;
    },
    /** One entry per preaching (GET /all-sermons/timeline), newest first. */
    async loadTimeline(query) {
      const data = await api.get(`${base}/all-sermons/timeline?${timelineQuery(query)}`);
      if (!Array.isArray(data?.entries)) throw new IncompleteListError('preachings');
      return data;
    },
    /** Every sermon a chooser can offer (archived included), from the one /sermon-choices endpoint, shaped like the library rows the picker model reads. */
    async loadSermonChoices() {
      const rows = await listAll(api, `${base}/sermon-choices`, 'sermons', CHOICE_PAGE);
      return unique(rows).map(({ preach_count, ...sermon }) => ({ ...sermon, preachCount: preach_count }));
    },
    /** The place this person last logged a preaching at in this workspace, or null. */
    async lastUsedPlaceId() { return (await api.get(`${base}/places/last-used`))?.place_id ?? null; },
    getSermon: id => api.get(`${base}/sermons/${id}`),
    createSermon: input => api.post(`${base}/sermons`, typeof input === 'string' ? { title: input } : input),
    updateSermon: (id, fields) => api.patch(`${base}/sermons/${id}`, fields),
    archiveSermon: id => api.post(`${base}/sermons/${id}/archive`),
    restoreSermon: id => api.post(`${base}/sermons/${id}/restore`),
    /** Soft delete: the sermon goes to Trash with everything it holds. */
    deleteSermon: id => api.delete(`${base}/sermons/${id}`),
    /** Every deleted sermon, most recently deleted first (GET /trash, Owner, Admin and Editor). */
    listTrash: () => listAll(api, `${base}/trash`, 'sermons', 100),
    undeleteSermon: id => api.post(`${base}/sermons/${id}/undelete`),
    logPreaching: (id, fields) => api.post(`${base}/sermons/${id}/events`, fields),
    /** Append one note to a preaching: a file (pdf, docx), pasted text, or a Google link. Notes are never replaced. */
    addNote: (eventId, note) => addNote(api, `${base}/events/${eventId}/notes`, note),
    updateEvent: (id, fields) => api.patch(`${base}/events/${id}`, fields),
    deleteEvent: id => api.delete(`${base}/events/${id}`),
    /** One place. A merged-away place answers with its survivor in merged_into. */
    getPlace: id => api.get(`${base}/places/${id}`),
    addPlaceAlias: (id, alias) => api.post(`${base}/places/${id}/aliases`, { alias }),
    removePlaceAlias: (id, alias) => api.post(`${base}/places/${id}/aliases/remove`, { alias }),
    loadPlaces: ({ includeArchived = false } = {}) => listAllPlaces(api, `${base}/places?include_archived=${includeArchived ? 'true' : 'false'}`),
    async listPlaces() { return (await listAllPlaces(api, `${base}/places`)).places; },
    createPlace: input => api.post(`${base}/places`, typeof input === 'string' ? { display_name: input } : input),
    updatePlace: (id, fields) => api.patch(`${base}/places/${id}`, fields),
    renamePlace: (id, displayName) => api.patch(`${base}/places/${id}`, { display_name: displayName }),
    uploadPlaceThumbnail: (id, file, contentType) => api.postBinary(`${base}/places/${id}/thumbnail`, file, contentType || file?.type || 'application/octet-stream'),
    deletePlaceThumbnail: id => api.delete(`${base}/places/${id}/thumbnail`),
    placeThumbnailHref: (id, stamp) => `${base}/places/${id}/thumbnail${stamp === undefined || stamp === null || stamp === '' ? '' : `?v=${encodeURIComponent(stamp)}`}`,
    previewMerge: (id, targetId) => api.get(`${base}/places/${id}/merge-preview?target=${encodeURIComponent(targetId)}`),
    mergePlaces: (id, targetId) => api.post(`${base}/places/${id}/merge`, { target_place_id: targetId }),
    /** The dry run of folding a duplicate sermon (id) into the survivor (targetId): what would move, nothing written. */
    previewSermonMerge: (id, targetId) => api.post(`${base}/sermons/${id}/merge`, { target_sermon_id: targetId, dry_run: true }),
    mergeSermon: (id, targetId) => api.post(`${base}/sermons/${id}/merge`, { target_sermon_id: targetId }),

    /** The sermon's tags: { tags, suggested, hidden, limit }. Suggestions are computed from the sermon's text on every read. */
    listSermonTags: id => api.get(`${base}/sermons/${id}/tags`),
    addSermonTag: (id, name) => api.post(`${base}/sermons/${id}/tags`, { name }),
    removeSermonTag: (id, tagId) => api.delete(`${base}/sermons/${id}/tags/${tagId}`),
    /** A suggestion has a tag id when the workspace already has that tag, else only its name. */
    acceptSuggestedTag: (id, suggestion) => (suggestion.id
      ? api.post(`${base}/sermons/${id}/tags/${suggestion.id}/accept`)
      : api.post(`${base}/sermons/${id}/tag-suggestions/accept`, { name: suggestion.name })),
    hideSuggestedTag: (id, suggestion) => (suggestion.id
      ? api.post(`${base}/sermons/${id}/tags/${suggestion.id}/hide`)
      : api.post(`${base}/sermons/${id}/tag-suggestions/hide`, { name: suggestion.name })),

    // scope is one of places, sermons, note_text or everything: the server reads only what that scope needs.
    search: (q, { archived = false, scope = 'everything' } = {}) => api.get(`${base}/search?${new URLSearchParams({ q, scope, include_archived: archived ? 'true' : 'false', limit: '50' })}`),
    quickSearch: (q, { archived = false } = {}) => api.get(`${base}/search/quick?${new URLSearchParams({ q, include_archived: archived ? 'true' : 'false', limit: '50' })}`),
    findInNotes: (sermonId, q) => api.get(`${base}/sermons/${sermonId}/find-in-notes?${new URLSearchParams({ q })}`),

    async listMembers() { return (await api.get(`${base}/members`)).members || []; },
    /** Unaccepted, unrevoked invitations (GET /invitations). Never carries a token. A response without its list is an error, never an empty list. */
    async listInvitations() {
      const data = await api.get(`${base}/invitations`);
      if (!Array.isArray(data?.invitations)) throw new IncompleteListError('invitations');
      return data.invitations;
    },
    invite: (email, role) => api.post(`${base}/invitations`, { email, role }),
    /** Issues a new token and link (the old ones stop working) and counts against the 20-a-day limit. */
    resendInvitation: id => api.post(`${base}/invitations/${id}/resend`),
    revokeInvitation: id => api.post(`${base}/invitations/${id}/revoke`),
    changeRole: (accountId, role) => api.patch(`${base}/members/${accountId}`, { role }),
    revokeMember: accountId => api.patch(`${base}/members/${accountId}`, { revoke: true }),

    createVersion: (sermonId, fields) => api.post(`${base}/sermons/${sermonId}/versions`, fields),
    uploadPdf: (sermonId, versionId, file) => api.postBinary(`${base}/sermons/${sermonId}/versions/${versionId}/pdf`, file, 'application/pdf'),
    retryExtraction: (sermonId, versionId) => api.post(`${base}/sermons/${sermonId}/versions/${versionId}/retry-extraction`),
    consentToIndex: (sermonId, versionId) => api.post(`${base}/sermons/${sermonId}/versions/${versionId}/consent`),
    revokeIndexing: (sermonId, versionId) => api.post(`${base}/sermons/${sermonId}/versions/${versionId}/revoke`),
    pdfHref: (sermonId, versionId) => `${base}/sermons/${sermonId}/versions/${versionId}/pdf`,

    uploadImport: csv => api.post(`${base}/imports`, { csv }),
    importSummary: batchId => api.get(`${base}/imports/${batchId}/summary`),
    async importRows(batchId) { return (await api.get(`${base}/imports/${batchId}/rows`)).rows || []; },
    attestRows: (batchId, rowIds) => api.post(`${base}/imports/${batchId}/attest`, { row_ids: rowIds }),
    ignoreRow: (batchId, rowId) => api.post(`${base}/imports/${batchId}/rows/${rowId}/ignore`),
    approveRow: (batchId, rowId) => api.post(`${base}/imports/${batchId}/rows/${rowId}/approve`),
    rollbackRow: (batchId, rowId) => api.post(`${base}/imports/${batchId}/rows/${rowId}/rollback`)
  };
}
