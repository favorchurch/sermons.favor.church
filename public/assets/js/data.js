// Workspace-scoped data access for the library UI. Everything goes through the same
// authenticated API the server enforces; the UI never trusts its own role checks.
import { emptyFallback } from './locations-model.js';

const SERMON_PAGE = 100;
const EVENT_PAGE = 1000;
const MAX_PAGES = 60;
const MAX_PLACE_PAGES = 200;

async function listAll(api, path, key, limit) {
  const items = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const data = await api.get(`${path}${sep}limit=${limit}&offset=${page * limit}`);
    const batch = Array.isArray(data?.[key]) ? data[key] : [];
    items.push(...batch);
    if (batch.length < limit) break;
  }
  return items;
}

const unique = items => [...new Map(items.map(item => [item.id, item])).values()];

/**
 * Every place of the workspace. GET /places answers one page at a time with a top-level next_cursor (a string, or
 * null/absent on the last page); a cursor goes back as ?cursor=. The No location summary comes from the first page.
 * A cursor that repeats or a runaway chain throws rather than returning a short list that looks complete.
 */
export async function listAllPlaces(api, base, { includeArchived = false } = {}) {
  const flag = `include_archived=${includeArchived ? 'true' : 'false'}`;
  const places = [];
  const seen = new Set();
  let fallback = null;
  let cursor = null;
  for (let page = 0; page < MAX_PLACE_PAGES; page++) {
    const data = await api.get(`${base}/places?${flag}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    if (page === 0) fallback = data?.fallback || null;
    if (Array.isArray(data?.places)) places.push(...data.places);
    const next = typeof data?.next_cursor === 'string' && data.next_cursor ? data.next_cursor : null;
    if (!next) return { places: unique(places), fallback: fallback || emptyFallback() };
    if (seen.has(next)) break;
    seen.add(next);
    cursor = next;
  }
  throw new Error('The places list did not end.');
}

export function createLibraryClient(api, workspaceId) {
  const base = `/api/workspaces/${workspaceId}`;
  return {
    /** All sermons (archived included, so the switch can show them), all preaching events, and all places with the No location fallback. Place counts leave archived sermons out unless includeArchived. */
    async loadLibrary({ includeArchived = false } = {}) {
      const flag = `include_archived=${includeArchived ? 'true' : 'false'}`;
      const [sermons, events, placeData] = await Promise.all([
        listAll(api, `${base}/sermons?archived=include`, 'sermons', SERMON_PAGE),
        listAll(api, `${base}/events?${flag}`, 'events', EVENT_PAGE),
        listAllPlaces(api, base, { includeArchived })
      ]);
      return { sermons: unique(sermons), events: unique(events), ...placeData };
    },
    getSermon: id => api.get(`${base}/sermons/${id}`),
    createSermon: input => api.post(`${base}/sermons`, typeof input === 'string' ? { title: input } : input),
    updateSermon: (id, fields) => api.patch(`${base}/sermons/${id}`, fields),
    archiveSermon: id => api.post(`${base}/sermons/${id}/archive`),
    restoreSermon: id => api.post(`${base}/sermons/${id}/restore`),
    logPreaching: (id, fields) => api.post(`${base}/sermons/${id}/events`, fields),
    updateEvent: (id, fields) => api.patch(`${base}/events/${id}`, fields),
    deleteEvent: id => api.delete(`${base}/events/${id}`),
    loadPlaces: ({ includeArchived = false } = {}) => listAllPlaces(api, base, { includeArchived }),
    async listPlaces() { return (await listAllPlaces(api, base)).places; },
    createPlace: input => api.post(`${base}/places`, typeof input === 'string' ? { display_name: input } : input),
    updatePlace: (id, fields) => api.patch(`${base}/places/${id}`, fields),
    renamePlace: (id, displayName) => api.patch(`${base}/places/${id}`, { display_name: displayName }),
    uploadPlaceThumbnail: (id, file, contentType) => api.postBinary(`${base}/places/${id}/thumbnail`, file, contentType || file?.type || 'application/octet-stream'),
    deletePlaceThumbnail: id => api.delete(`${base}/places/${id}/thumbnail`),
    placeThumbnailHref: (id, stamp) => `${base}/places/${id}/thumbnail${stamp ? `?v=${encodeURIComponent(stamp)}` : ''}`,
    previewMerge: (id, targetId) => api.get(`${base}/places/${id}/merge-preview?target=${encodeURIComponent(targetId)}`),
    mergePlaces: (id, targetId) => api.post(`${base}/places/${id}/merge`, { target_place_id: targetId }),

    search: (q, { archived = false } = {}) => api.get(`${base}/search?${new URLSearchParams({ q, include_archived: archived ? 'true' : 'false', limit: '50' })}`),
    quickSearch: (q, { archived = false } = {}) => api.get(`${base}/search/quick?${new URLSearchParams({ q, include_archived: archived ? 'true' : 'false', limit: '50' })}`),
    findInNotes: (sermonId, q) => api.get(`${base}/sermons/${sermonId}/find-in-notes?${new URLSearchParams({ q })}`),

    async listMembers() { return (await api.get(`${base}/members`)).members || []; },
    invite: (email, role) => api.post(`${base}/invitations`, { email, role }),
    changeRole: (accountId, role) => api.patch(`${base}/members/${accountId}`, { role }),
    revokeMember: accountId => api.patch(`${base}/members/${accountId}`, { revoke: true }),

    createVersion: (sermonId, fields) => api.post(`${base}/sermons/${sermonId}/versions`, fields),
    uploadPdf: (sermonId, versionId, file) => api.postBinary(`${base}/sermons/${sermonId}/versions/${versionId}/pdf`, file, 'application/pdf'),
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
