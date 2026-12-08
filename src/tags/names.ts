/** Tag names: validation and the key that makes two spellings the same tag. */
import { Invalid } from '../api/http.ts';

export const MAX_TAGS = 20;
export const MAX_TAG_NAME = 40;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * One tag name: NFKC-normalized (so "①" and "1", or fullwidth and ASCII letters, are one name), runs of whitespace
 * collapsed, 1 to 40 characters, no control characters (tabs and newlines included).
 */
export function tagName(value: unknown, field = 'name'): string {
  if (typeof value !== 'string' || CONTROL.test(value)) throw new Invalid(field);
  const text = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!text || [...text].length > MAX_TAG_NAME || CONTROL.test(text)) throw new Invalid(field);
  return text;
}

/**
 * The key a validated name is unique under: each character of the name lowercased. The migration backfill folds
 * with a per-character table generated from this same rule (see tests/tags.test.mjs), so migrated and new names
 * share keys.
 */
export const tagKey = (name: string): string => [...name].map(ch => ch.toLowerCase()).join('');

/** A replacement list of tag names (PATCH /sermons, POST /sermons): at most 20, first spelling of a name wins. */
export function tagList(value: unknown, field = 'tags'): string[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TAGS) throw new Invalid(field);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of value) {
    const name = tagName(item, field);
    const key = tagKey(name);
    if (!seen.has(key)) { seen.add(key); names.push(name); }
  }
  return names;
}
