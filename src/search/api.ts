/**
 * Search routes. Read-only, so every active workspace member (Viewer included) may call
 * them. The workspace id comes from the verified Ctx and scopes every query; ids from
 * other workspaces resolve to 404 with no counts.
 */
import { reply } from '../auth/security.ts';
import { Invalid, intParam, notFound, type Ctx } from '../api/http.ts';
import {
  findInSermonNotes, loadOccasions, parseSearchQuery, searchLocations, searchNotes, searchPassages, searchSermonMetadata,
  type QuickHit, type SearchQuery
} from './index.ts';

function queryParam(c: Ctx): SearchQuery {
  const raw = c.url.searchParams.get('q');
  if (raw === null) throw new Invalid('q', 'missing_query');
  const parsed = parseSearchQuery(raw);
  if (!parsed) throw new Invalid('q');
  return parsed;
}

type Occasions = Awaited<ReturnType<typeof loadOccasions>>;

/** One sermon hit as /search/quick and the sermons scope return it. */
const sermonMatch = (occasions: Occasions) => (hit: QuickHit) => ({
  sermon_id: hit.sermon_id, sermon_title: hit.title, series_name: hit.series_name,
  scripture_references: hit.scripture_references, tags: hit.tags, archived: hit.archived,
  matched_on: hit.matched_on, ...(hit.passage === undefined ? {} : { passage: hit.passage }),
  occasions: occasions.get(hit.sermon_id) ?? []
});

const queryInfo = (query: SearchQuery) => ({ kind: query.kind, label: query.label });

function searchParams(c: Ctx): { query: SearchQuery; text: string; includeArchived: boolean; limit: number } {
  const query = queryParam(c);
  const archived = c.url.searchParams.get('archived') ?? 'exclude';
  if (archived !== 'exclude' && archived !== 'include') throw new Invalid('archived');
  const flag = c.url.searchParams.get('include_archived');
  if (flag !== null && flag !== 'true' && flag !== 'false') throw new Invalid('include_archived');
  return {
    query,
    text: c.url.searchParams.get('q') ?? '',
    includeArchived: archived === 'include' || flag === 'true',
    limit: intParam(c.url, 'limit', 20, 1, 50)
  };
}

export const SEARCH_SCOPES = ['places', 'sermons', 'note_text', 'everything'] as const;
export type SearchScope = typeof SEARCH_SCOPES[number];
/** Names the Search page used before scopes were renamed. They answer exactly like the scope they map to. */
const SCOPE_ALIASES: Record<string, SearchScope> = { bible: 'sermons', notes: 'note_text' };

/** `scope` as the canonical name. A missing scope means everything. Anything unknown is a 400. */
function scopeParam(c: Ctx): SearchScope {
  const raw = c.url.searchParams.get('scope');
  if (raw === null) return 'everything';
  const scope = SCOPE_ALIASES[raw] ?? raw;
  if (!(SEARCH_SCOPES as readonly string[]).includes(scope)) throw new Invalid('scope');
  return scope as SearchScope;
}

/**
 * GET /search?q=&scope=places|sermons|note_text|everything&archived=exclude|include&limit=
 * `scope` (default everything; `bible` is sermons and `notes` is note_text) picks what runs, and the body echoes
 * the canonical scope. Each scope reads only what it returns:
 * - places: `locations`, places whose name or alias matches `q`.
 * - sermons: `sermonMatches` (the /search/quick body: metadata terms, and for a reference query sermons whose
 *   passage overlaps it) and `metadataMatches` (those passage overlaps alone, reference queries only).
 * - note_text: `notesMatches`, indexed versions whose note text contains the phrase or reference, each with an
 *   excerpt (the snippet, with highlight offsets).
 * - everything: all of the above.
 * A sermon whose passage overlaps but whose notes do not appears only in the sermon parts. Every sermon hit carries
 * `occasions`, all of the sermon's preaching events with place names, so a client can group results by location.
 */
export async function search(c: Ctx): Promise<Response> {
  const { query, text, includeArchived, limit } = searchParams(c);
  const scope = scopeParam(c);
  const wantsPlaces = scope === 'places' || scope === 'everything';
  const wantsSermons = scope === 'sermons' || scope === 'everything';
  const wantsNotes = scope === 'note_text' || scope === 'everything';
  const db = c.env.DB, workspaceId = c.workspaceId;
  // One unlimited passage read feeds both sermon lists. The limit only cuts the ordered list short.
  const passages = wantsSermons && query.kind === 'reference'
    ? await searchPassages(db, workspaceId, query.reference, { includeArchived, limit: Infinity })
    : [];
  const [sermons, notes, locations] = await Promise.all([
    wantsSermons ? searchSermonMetadata(db, workspaceId, text, query, { includeArchived, limit, passages }) : [],
    wantsNotes ? searchNotes(db, workspaceId, query, { includeArchived, limit, maxExcerpts: 1 }) : [],
    wantsPlaces ? searchLocations(db, workspaceId, text, { limit, includeArchived }) : []
  ]);
  const metadata = passages.slice(0, limit);
  const occasions = await loadOccasions(db, workspaceId,
    [...sermons, ...metadata, ...notes].map(hit => hit.sermon_id), { includeArchived });
  return reply(200, {
    query: queryInfo(query),
    scope,
    ...(wantsPlaces && { locations }),
    ...(wantsSermons && {
      sermonMatches: sermons.map(sermonMatch(occasions)),
      metadataMatches: metadata.map(hit => ({
        sermon_id: hit.sermon_id, sermon_title: hit.title, source: 'sermon_passage', label: 'Sermon passage', passage: hit.passage,
        occasions: occasions.get(hit.sermon_id) ?? []
      }))
    }),
    ...(wantsNotes && {
      notesMatches: notes.map(hit => ({
        sermon_id: hit.sermon_id, sermon_title: hit.sermon_title, version_id: hit.version_id,
        version_label: hit.version_label, source_type: hit.source_type, match_count: hit.match_count,
        offset: hit.offset, excerpt: hit.excerpts[0], occasions: occasions.get(hit.sermon_id) ?? []
      }))
    }),
    limit
  });
}

/**
 * GET /search/quick?q=&archived=exclude|include&limit=
 * The fast first stage: sermons whose title, series, Scripture or tags match every term (the library
 * filter's rules), plus sermons whose own passage overlaps a reference query. Reads no note text.
 * `matched_on` lists the fields that matched: title, series, scripture, tags, passage. `locations` lists places
 * whose name or alias matches, and each sermon carries its `occasions`.
 */
export async function quickSearch(c: Ctx): Promise<Response> {
  const { query, text, includeArchived, limit } = searchParams(c);
  const [hits, locations] = await Promise.all([
    searchSermonMetadata(c.env.DB, c.workspaceId, text, query, { includeArchived, limit }),
    searchLocations(c.env.DB, c.workspaceId, text, { limit, includeArchived })
  ]);
  const occasions = await loadOccasions(c.env.DB, c.workspaceId, hits.map(hit => hit.sermon_id), { includeArchived });
  return reply(200, {
    query: queryInfo(query),
    locations,
    sermonMatches: hits.map(sermonMatch(occasions)),
    limit
  });
}

/** GET /sermons/:sermonId/find-in-notes?q= : per-version matched, not_in_notes or not_searchable. */
export async function findInNotes(c: Ctx): Promise<Response> {
  const query = queryParam(c);
  const sermon = await c.env.DB.prepare(`SELECT id FROM sermons WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`)
    .bind(c.workspaceId, c.params.sermonId).first<{ id: string }>();
  if (!sermon) return notFound();
  const versions = await findInSermonNotes(c.env.DB, c.workspaceId, sermon.id, query, 10);
  return reply(200, { sermon_id: sermon.id, query: queryInfo(query), versions });
}
