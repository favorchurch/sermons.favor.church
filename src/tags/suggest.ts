/**
 * Local tag suggester: no network, no model. It reads a bounded amount of a sermon's own text and ranks 1 to 3 word
 * phrases by where and how often they occur. A phrase the workspace already uses as a tag is allowed on thinner
 * evidence and ranks above an equally scored new word. The same input always gives the same output.
 */
import { BOOK_ALIASES, normalizeBook } from '../search/bible.ts';
import { tagKeys } from './names.ts';
import { STOP_WORDS } from './stopwords.ts';

export const MAX_SUGGESTIONS = 8;
/** Characters read per field, so a very long note cannot make suggesting slow. */
export const TEXT_LIMITS = { title: 300, series: 300, description: 4000, notes: 20000 } as const;

export type SuggestInput = { title: string; series: string | null; description: string | null; notes: string[] };
export type Vocabulary = { name: string; uses: number }[];
export type Suggestion = { name: string; existing: boolean; uses: number };

const FIELD_WEIGHT = { title: 3, series: 2, description: 1.5, notes: 1 } as const;
/** One note-heavy word must not outrank the title: notes count at most this many times. */
const NOTE_COUNT_CAP = 5;
const MIN_WORD = 3;
const MAX_WORD = 30;

const MULTIWORD_BOOKS = new Set(Object.values(BOOK_ALIASES).flat().concat(Object.keys(BOOK_ALIASES))
  .map(alias => alias.toLowerCase()).filter(alias => alias.includes(' ') && !/\d/.test(alias)));

/** Runs of words with no punctuation, number or Bible book name inside; a candidate phrase never spans a break. */
function runs(text: string): string[][] {
  const out: string[][] = [];
  for (const segment of text.replace(/[’‘]/g, "'").split(/[^\p{L}\p{N}'\s]+/u)) {
    const tokens = segment.split(/\s+/).map(t => t.replace(/^'+|'+$/g, '').replace(/'s$/i, '').toLowerCase()).filter(Boolean);
    const blocked = new Array<boolean>(tokens.length).fill(false);
    tokens.forEach((token, i) => {
      if (/\p{N}/u.test(token) || normalizeBook(token)) blocked[i] = true;
      for (const n of [3, 2]) {
        if (i + n <= tokens.length && MULTIWORD_BOOKS.has(tokens.slice(i, i + n).join(' '))) for (let k = i; k < i + n; k++) blocked[k] = true;
      }
    });
    let run: string[] = [];
    tokens.forEach((token, i) => {
      if (blocked[i]) { if (run.length) out.push(run); run = []; } else run.push(token);
    });
    if (run.length) out.push(run);
  }
  return out;
}

const isStop = (word: string) => STOP_WORDS.has(word);
/** The only words allowed inside a 3-word phrase ("Fruit of Spirit"). "and" or "but" would join two unrelated ideas. */
const LINKS = new Set(['of', 'for', 'in', 'to', 'on', 'with']);
const goodWord = (word: string) => !isStop(word) && [...word].length >= MIN_WORD && word.length <= MAX_WORD;

/** Candidate phrases in a text, each with its occurrence count. 1-2 words have no stop-words; 3 words may have a link word (of, for, in, to, on, with) in the middle. */
function phrases(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (words: string[]) => { const key = words.join(' '); counts.set(key, (counts.get(key) ?? 0) + 1); };
  for (const run of runs(text)) {
    for (let i = 0; i < run.length; i++) {
      if (goodWord(run[i])) add([run[i]]);
      if (i + 1 < run.length && goodWord(run[i]) && goodWord(run[i + 1])) add([run[i], run[i + 1]]);
      if (i + 2 < run.length && goodWord(run[i]) && LINKS.has(run[i + 1]) && goodWord(run[i + 2])) add(run.slice(i, i + 3));
      if (i + 2 < run.length && goodWord(run[i]) && goodWord(run[i + 1]) && goodWord(run[i + 2])) add(run.slice(i, i + 3));
    }
  }
  return counts;
}

const titleCase = (key: string) => key.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/**
 * Up to 8 suggestions. `exclude` holds the folded keys (both foldings, see tagKeys) of every name the sermon already
 * has a tag row for in any state, so tags in use, hidden suggestions and removed tags are never offered.
 */
export function suggestTags(input: SuggestInput, vocabulary: Vocabulary, exclude: ReadonlySet<string>): Suggestion[] {
  const known = new Map<string, { name: string; uses: number }>();
  for (const tag of vocabulary) {
    const { key, ascii } = tagKeys(tag.name);
    for (const k of [key, ascii]) if (!known.has(k)) known.set(k, tag);
  }
  const score = new Map<string, number>();
  const bump = (text: string, weight: number, cap = Infinity) => {
    for (const [phrase, count] of phrases(text)) score.set(phrase, (score.get(phrase) ?? 0) + weight * Math.min(count, cap));
  };
  bump(input.title.slice(0, TEXT_LIMITS.title), FIELD_WEIGHT.title);
  if (input.series) bump(input.series.slice(0, TEXT_LIMITS.series), FIELD_WEIGHT.series);
  if (input.description) bump(input.description.slice(0, TEXT_LIMITS.description), FIELD_WEIGHT.description);
  let budget = TEXT_LIMITS.notes;
  for (const note of input.notes) {
    if (budget <= 0) break;
    const slice = note.slice(0, budget);
    budget -= slice.length;
    bump(slice, FIELD_WEIGHT.notes, NOTE_COUNT_CAP);
  }

  const ranked = [...score].flatMap(([phrase, base]) => {
    const words = phrase.split(' ').length;
    const { key, ascii } = tagKeys(phrase);
    if (exclude.has(key) || exclude.has(ascii)) return [];
    const tag = known.get(key) ?? known.get(ascii);
    if (base < (tag ? 1 : words === 1 ? 2 : 3)) return [];
    const total = base + (tag ? 2 + Math.min(tag.uses, 20) / 10 : 0);
    return [{ phrase, words, total, base, name: tag ? tag.name : titleCase(phrase), existing: Boolean(tag), uses: tag?.uses ?? 0 }];
  }).sort((a, b) => b.total - a.total || b.words - a.words || (a.phrase < b.phrase ? -1 : a.phrase > b.phrase ? 1 : 0));

  // A word that only repeats part of an already chosen phrase of at least its own score adds nothing.
  const chosen: typeof ranked = [];
  for (const candidate of ranked) {
    const padded = ' ' + candidate.phrase + ' ';
    if (chosen.some(c => c.words > candidate.words && c.base >= candidate.base && (' ' + c.phrase + ' ').includes(padded))) continue;
    chosen.push(candidate);
    if (chosen.length === MAX_SUGGESTIONS) break;
  }
  return chosen.map(({ name, existing, uses }) => ({ name, existing, uses }));
}
