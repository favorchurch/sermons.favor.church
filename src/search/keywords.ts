/**
 * Note keywords: a deterministic keyphrase pass (TF-IDF over the note's own paragraphs, no model call), the
 * tags suggested from it, and the sermon search over stored keywords. Same text in, same keywords out, so a job
 * that runs twice stores the same result. Nothing here logs or returns text beyond the keywords themselves.
 */
import { extractReferences } from './bible.ts';

export const MAX_KEYWORDS = 25;
export const MAX_SUGGESTED_TAGS = 5;
export const MAX_TAG_CHARS = 40;
export const MAX_KEYWORD_QUERY_WORDS = 12;
/** Below this many words a note is too short to tag: its few words would all look equally important. */
const MIN_WORDS_FOR_TAGS = 60;
/** A word or phrase must repeat once the note is longer than this many words. */
const REPEAT_ABOVE_WORDS = 150;
const MIN_SEGMENTS = 6;
const WINDOW_WORDS = 40;
const PHRASE_WEIGHT = 1.5;

export type Keyword = { term: string; display: string; count: number; words: 1 | 2; score: number };

const STOPWORDS = new Set((
  // English
  'about above after again against all also although always among and any are because been before being below between both but ' +
  'came can cannot come could did does doing done down during each else even ever every few for from further get gets give given goes ' +
  'going gone got had has have having her here hers herself him himself his how however into its itself just let like made make makes ' +
  'many may might more most much must myself nor not now off once one only onto other others our ours ourselves out over own per ' +
  'said same say says see seen she should since some still such take than that the their theirs them themselves then there these they ' +
  'this those though through thus too under until upon very was way were what when where whether which while who whom whose why will ' +
  'with within without would yet you your yours yourself yourselves ' +
  // Filipino / Tagalog
  'ako akin akong ano anong at ay bago bakit bawat dahil dito doon ganito ganoon habang hindi iba ikaw ito kahit kami kanila kanilang ' +
  'kapag kasi kaya kay kayo kaysa kung lahat lamang mga mo mula namin nang natin ng ngunit nila niya niyang nito noon pa pag ' +
  'pagkatapos para pero po sa saan sila siya sino tayo tulad uri wala yan yang yung ang ' +
  'naman lang din rin na ni nang nasa may mayroon at ka ko kong'
).split(/\s+/));

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;
const fold = (word: string): string => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

type Token = { term: string; display: string; start: number; end: number; usable: boolean; segment: number };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let line = 0, last = 0;
  for (const match of text.matchAll(WORD)) {
    const start = match.index!;
    if (text.slice(last, start).includes('\n')) line++;
    last = start + match[0].length;
    const term = fold(match[0]);
    const usable = term.length >= 3 && term.length <= 40 && /\p{L}/u.test(term) && !STOPWORDS.has(term) && !/^\p{N}+$/u.test(term);
    tokens.push({ term, display: match[0].normalize('NFC').toLowerCase(), start, end: last, usable, segment: line });
  }
  return tokens;
}

/** Blank out Bible references so "John 3:16" does not count as a topic of the sermon. */
function withoutReferences(text: string): string {
  let out = '', at = 0;
  for (const ref of extractReferences(text)) {
    if (ref.start < at) continue;
    out += text.slice(at, ref.start) + ' '.repeat(ref.end - ref.start);
    at = ref.end;
  }
  return out + text.slice(at);
}

const round = (value: number): number => Math.round(value * 10000) / 10000;
const compareKeywords = (a: Keyword, b: Keyword): number =>
  b.score - a.score || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0);

/**
 * Ranked keywords of a note: single words and two-word phrases, scored count x ln(1 + paragraphs / paragraphs
 * containing it). Paragraphs are the note's lines, or fixed windows of words when it has too few lines. Stop words,
 * numbers and Bible references are ignored. Ties break on the folded term, so the order never depends on input order.
 */
export function extractKeywords(text: string, limit = MAX_KEYWORDS): Keyword[] {
  const clean = withoutReferences(text.normalize('NFC'));
  const tokens = tokenize(clean);
  if (!tokens.length) return [];
  if (new Set(tokens.map(token => token.segment)).size < MIN_SEGMENTS) tokens.forEach((token, i) => { token.segment = Math.floor(i / WINDOW_WORDS); });
  const segments = new Set(tokens.map(token => token.segment)).size;
  const minCount = tokens.length > REPEAT_ABOVE_WORDS ? 2 : 1;

  type Tally = { display: string; count: number; segments: Set<number>; words: 1 | 2 };
  const tally = new Map<string, Tally>();
  const bump = (term: string, display: string, words: 1 | 2, segment: number) => {
    const entry = tally.get(term) ?? { display, count: 0, segments: new Set<number>(), words };
    entry.count++;
    entry.segments.add(segment);
    tally.set(term, entry);
  };
  tokens.forEach((token, i) => {
    if (!token.usable) return;
    bump(token.term, token.display, 1, token.segment);
    const next = tokens[i + 1];
    // A phrase is two usable words separated by spaces only: no punctuation, no line break.
    if (next?.usable && next.term !== token.term && /^[ \t]+$/.test(clean.slice(token.end, next.start))) {
      bump(token.term + ' ' + next.term, token.display + ' ' + next.display, 2, token.segment);
    }
  });

  const keywords: Keyword[] = [];
  for (const [term, entry] of tally) {
    if (entry.count < minCount) continue;
    const weight = entry.words === 2 ? PHRASE_WEIGHT : 1;
    keywords.push({
      term, display: entry.display, count: entry.count, words: entry.words,
      score: round(weight * entry.count * Math.log(1 + segments / entry.segments.size))
    });
  }
  return keywords.sort(compareKeywords).slice(0, limit);
}

/**
 * Tags to suggest for a sermon: the best few keywords of a note long enough to judge. A word that is part of an
 * already chosen phrase (or the other way round) is skipped so the tags do not repeat each other.
 */
export function suggestTags(keywords: Keyword[], wordCount: number, limit = MAX_SUGGESTED_TAGS): string[] {
  if (wordCount < MIN_WORDS_FOR_TAGS) return [];
  const tags: Keyword[] = [];
  for (const keyword of keywords) {
    if (tags.length >= limit) break;
    if (keyword.display.length > MAX_TAG_CHARS) continue;
    const parts = keyword.term.split(' ');
    const overlapping = tags.some(tag => {
      const chosen = tag.term.split(' ');
      return parts.some(part => chosen.includes(part));
    });
    if (!overlapping) tags.push(keyword);
  }
  return tags.map(tag => tag.display);
}

/** Number of words in the text, the measure suggestTags uses to decide whether the note is long enough. */
export const countWords = (text: string): number => (text.match(WORD) ?? []).length;

export type NoteAnalysis = { keywords: Keyword[]; tags: string[] };

export function analyzeNoteText(text: string): NoteAnalysis {
  const keywords = extractKeywords(text);
  return { keywords, tags: suggestTags(keywords, countWords(text)) };
}

// ---- Storage and search ----

/** Replace the keywords of one note. Writes nothing when the note no longer exists. */
export async function replaceNoteKeywords(db: D1Database, workspaceId: string, noteId: string, keywords: Keyword[]): Promise<void> {
  const rows = keywords.map(keyword => ({ keyword: keyword.term, score: keyword.score }));
  await db.batch([
    db.prepare("DELETE FROM note_keywords WHERE workspace_id = ? AND note_id = ?").bind(workspaceId, noteId),
    db.prepare("INSERT INTO note_keywords(workspace_id, note_id, keyword, score) " +
      "SELECT ?, ?, json_extract(j.value, '$.keyword'), json_extract(j.value, '$.score') FROM json_each(?) j " +
      "WHERE EXISTS (SELECT 1 FROM preaching_notes n WHERE n.workspace_id = ? AND n.id = ?)")
      .bind(workspaceId, noteId, JSON.stringify(rows), workspaceId, noteId)
  ]);
}

export type KeywordHit = { sermon_id: string; title: string; archived: boolean };

/**
 * Sermons that have a keyword matching every word of the query, found through the keywords of their notes.
 * A word matches a keyword equal to it or a phrase keyword containing it (case and diacritics folded). Notes copied
 * from a version whose indexing was revoked never match. Reads stored keywords only, never note text.
 */
export async function searchSermonsByKeywords(
  db: D1Database, workspaceId: string, text: string, options: { includeArchived?: boolean; limit: number }
): Promise<KeywordHit[]> {
  const terms = [...new Set([...text.normalize('NFC').matchAll(WORD)].map(match => fold(match[0])).filter(Boolean))];
  if (!terms.length || terms.length > MAX_KEYWORD_QUERY_WORDS || options.limit <= 0) return [];
  const present = "EXISTS (SELECT 1 FROM note_keywords k " +
    "JOIN preaching_notes n ON n.workspace_id = k.workspace_id AND n.id = k.note_id " +
    "JOIN preaching_events e ON e.workspace_id = n.workspace_id AND e.id = n.event_id " +
    "WHERE k.workspace_id = s.workspace_id AND e.sermon_id = s.id AND (k.keyword = ? OR k.keyword LIKE ? OR k.keyword LIKE ?) " +
    "AND NOT EXISTS (SELECT 1 FROM sermon_versions v WHERE v.workspace_id = n.workspace_id AND v.id = n.source_version_id AND v.indexing_state = 'revoked'))";
  const rows = await db.prepare("SELECT s.id, s.title, s.archived_at FROM sermons s WHERE s.workspace_id = ? AND s.deleted_at IS NULL" +
    (options.includeArchived ? '' : ' AND s.archived_at IS NULL') + terms.map(() => ' AND ' + present).join('') +
    " ORDER BY s.created_at DESC, s.id DESC LIMIT ?")
    .bind(workspaceId, ...terms.flatMap(term => [term, term + ' %', '% ' + term]), options.limit)
    .all<{ id: string; title: string; archived_at: string | null }>();
  return (rows.results || []).map(row => ({ sermon_id: row.id, title: row.title, archived: row.archived_at !== null }));
}
