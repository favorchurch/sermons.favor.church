/** Tag names: validation and the keys that make two spellings the same tag. */
import { Invalid } from '../api/http.ts';

export const MAX_TAGS = 20;
export const MAX_TAG_NAME = 40;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** One tag name: 1 to 40 characters, no control characters (tabs and newlines included), spaces collapsed. */
export function tagName(value: unknown, field = 'name'): string {
  if (typeof value !== 'string' || CONTROL.test(value)) throw new Invalid(field);
  const text = value.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!text || [...text].length > MAX_TAG_NAME) throw new Invalid(field);
  return text;
}

/**
 * The folded key a name is unique under. `key` folds all of Unicode. SQLite lower() (used by the migration
 * backfill) folds ASCII only, so `ascii` is the key a legacy name with a non-ASCII capital was stored under.
 * Lookups match either; new rows are stored under `key`.
 */
export function tagKeys(name: string): { key: string; ascii: string } {
  return { key: name.toLowerCase(), ascii: name.replace(/[A-Z]+/g, match => match.toLowerCase()) };
}

/** A replacement list of tag names (PATCH /sermons, POST /sermons): at most 20, first spelling of a name wins. */
export function tagList(value: unknown, field = 'tags'): string[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TAGS) throw new Invalid(field);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of value) {
    const name = tagName(item, field);
    const { key } = tagKeys(name);
    if (!seen.has(key)) { seen.add(key); names.push(name); }
  }
  return names;
}
