// The compact-history preview fixture (?preview=compact-history): the Gold Stamped prototype's synthetic data, loaded
// from docs/prototypes/compact-history/mock-data.js itself so the content is the same by construction, then written
// into the preview database the way the app stores it. Synthetic data only; nothing here reaches a real workspace.
import { readFileSync } from 'node:fs';
import { PREVIEW_OWNER } from './theme-preview-data.mjs';

export const COMPACT_HISTORY_WORKSPACE = 'c1000000-0000-4000-8000-000000000001';
/** The prototype's location ids mapped to place ids. "none" is the No location entry, which the app builds itself. */
export const COMPACT_HISTORY_PLACES = {
  riverbend: 'd1000000-0000-4000-8000-000000000001',
  lakeside: 'd1000000-0000-4000-8000-000000000002',
  harborview: 'd1000000-0000-4000-8000-000000000003',
  longname: 'd1000000-0000-4000-8000-000000000004',
  none: 'none'
};
// The shipped cover palettes (migration 0010): the prototype names a palette, a place stores its index.
const COVER_PALETTES = ['linen', 'moss', 'sage', 'clay', 'night', 'paper'];

/** The prototype's sermon id (s0001) as a sermon uuid. */
export const compactSermonId = mockId => `b2000000-0000-4000-8000-${mockId.slice(1).padStart(12, '0')}`;

/** Runs mock-data.js against a stand-in window and returns its MOCK ({ workspace, locations, sermons, events }). */
export function loadCompactHistoryMock() {
  const source = readFileSync(new URL('../docs/prototypes/compact-history/mock-data.js', import.meta.url), 'utf8');
  const window = {};
  new Function('window', source)(window);
  return window.MOCK;
}

export function seedCompactHistory(db, { layout = 'a', role = 'owner' } = {}) {
  if (!['a', 'c', 'original'].includes(layout)) throw new Error('Unsupported preview layout');
  if (!['owner', 'editor', 'viewer'].includes(role)) throw new Error('Unsupported preview role');
  const mock = loadCompactHistoryMock();
  const owner = PREVIEW_OWNER;
  const ws = COMPACT_HISTORY_WORKSPACE;
  db.execute('INSERT INTO user_accounts(id,email_normalized,display_name,layout_theme) VALUES (?,?,?,?)', [owner.id, owner.email, owner.name, layout]);
  db.execute('INSERT INTO workspaces(id,name,owner_account_id) VALUES (?,?,?)', [ws, mock.workspace, owner.id]);
  db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,?,CURRENT_TIMESTAMP)", [ws, owner.id, role]);
  for (const loc of mock.locations) {
    if (loc.fallback) continue;
    const [city, country] = loc.place.split(', ');
    db.execute('INSERT INTO places(id,workspace_id,display_name,city,country,cover) VALUES (?,?,?,?,?,?)',
      [COMPACT_HISTORY_PLACES[loc.id], ws, loc.name, city, country, Math.max(0, COVER_PALETTES.indexOf(loc.palette))]);
  }
  let versionSeq = 0;
  const versions = new Map(); // "<sermon>|<label, lower case>" -> version id
  const versionFor = (sermon, label) => {
    if (!label) return null;
    const key = sermon.id + '|' + label.toLowerCase();
    if (!versions.has(key)) {
      const id = `e2000000-0000-4000-8000-${String(++versionSeq).padStart(12, '0')}`;
      db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,indexing_state) VALUES (?,?,?,?,'google_doc',?,'not_indexed')",
        [id, ws, compactSermonId(sermon.id), label, `compact-history-doc-${versionSeq}`]);
      versions.set(key, id);
    }
    return versions.get(key);
  };
  for (const sermon of mock.sermons) {
    const id = compactSermonId(sermon.id);
    db.execute(`INSERT INTO sermons(id,workspace_id,title,scripture_passage,series_name,description${sermon.archived ? ',archived_at' : ''}) VALUES (?,?,?,?,?,?${sermon.archived ? ',CURRENT_TIMESTAMP' : ''})`,
      [id, ws, sermon.title, sermon.refs.join('; '), sermon.series || '', '']);
    sermon.refs.forEach((ref, position) => db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,?,?)', [ws, id, position, ref]));
    // A stored PDF makes has_pdf true. It is the "PDF notes" version, which an occasion may also name as the version used.
    if (sermon.hasNotes) {
      const pdf = `e2000000-0000-4000-8000-${String(++versionSeq).padStart(12, '0')}`;
      db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state) VALUES (?,?,?,'PDF notes','pdf',?,'not_indexed')",
        [pdf, ws, id, `preview/compact-history/${sermon.id}.pdf`]);
      versions.set(sermon.id + '|pdf notes', pdf);
    }
  }
  const byId = new Map(mock.sermons.map(sermon => [sermon.id, sermon]));
  let eventSeq = 0;
  const insertEvent = (event, placeId) => db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
    [`f2000000-0000-4000-8000-${String(++eventSeq).padStart(12, '0')}`, ws, compactSermonId(event.sid), versionFor(byId.get(event.sid), event.version), placeId, event.date, event.precision]);
  for (const event of mock.events) insertEvent(event, event.loc ? COMPACT_HISTORY_PLACES[event.loc] : null);
  // The long-name location mirrors Lakeside Hall's history, as the prototype's "mirror" does.
  for (const loc of mock.locations.filter(l => l.mirror)) {
    for (const event of mock.events.filter(e => e.loc === loc.mirror)) insertEvent(event, COMPACT_HISTORY_PLACES[loc.id]);
  }
}
