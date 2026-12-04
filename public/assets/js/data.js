// Workspace-scoped data access for the library UI. Everything goes through the same
// authenticated API the server enforces; the UI never trusts its own role checks.
import { emptyFallback } from './locations-model.js';

const SERMON_PAGE = 100;
const EVENT_PAGE = 1000;
const MAX_PAGES = 60;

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

/**
 * Every place in the workspace: GET /places returns at most 500 per page, so follow next_cursor until it is null.
 * A response without next_cursor is one complete page. The fallback comes from the first page.
 */
export async function listAllPlaces(api, path) {
  const places = [];
  const seen = new Set();
  let fallback;
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const data = await api.get(cursor === null ? path : `${path}${sep}cursor=${encodeURIComponent(cursor)}`);
    if (Array.isArray(data?.places)) places.push(...data.places);
    fallback ??= data?.fallback;
    const next = data?.next_cursor;
    // A repeated cursor would loop forever; stop rather than ask for the same page again.
    if (typeof next !== 'string' || !next || seen.has(next)) break;
    seen.add(next);
    cursor = next;
  }
  return { places: unique(places), fallback: fallback || emptyFallback() };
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
    getSermon: id => api.get(`${base}/sermons/${id}`),
    createSermon: input => api.post(`${base}/sermons`, typeof input === 'string' ? { title: input } : input),
    updateSermon: (id, fields) => api.patch(`${base}/sermons/${id}`, fields),
    archiveSermon: id => api.post(`${base}/sermons/${id}/archive`),
    restoreSermon: id => api.post(`${base}/sermons/${id}/restore`),
    logPreaching: (id, fields) => api.post(`${base}/sermons/${id}/events`, fields),
    updateEvent: (id, fields) => api.patch(`${base}/events/${id}`, fields),
    deleteEvent: id => api.delete(`${base}/events/${id}`),
    loadPlaces: ({ includeArchived = false } = {}) => listAllPlaces(api, `${base}/places?include_archived=${includeArchived ? 'true' : 'false'}`),
    async listPlaces() { return (await listAllPlaces(api, `${base}/places`)).places; },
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
