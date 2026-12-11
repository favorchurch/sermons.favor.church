// Tag editor on the sermon detail: the same name rules as the server (src/tags/names.ts), so a bad name is refused
// beside the box without a request. The server still decides every write.
import { ApiError, describeError } from './api.js';

export const MAX_TAGS = 20;
export const MAX_TAG_NAME = 40;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** The key two spellings of one tag share: NFKC, then each character lowercased (as the server does). */
export const tagKey = name => [...String(name).normalize('NFKC').replace(/\s+/g, ' ').trim()].map(ch => ch.toLowerCase()).join('');

/**
 * A typed tag as the server reads it: NFKC, whitespace collapsed, 1 to 40 characters, no control characters.
 * `active` is the sermon's tags, so a name it already has is said so instead of being sent. Returns { name } or { error }.
 */
export function cleanTagName(value, active = []) {
  const raw = String(value ?? '');
  if (CONTROL.test(raw)) return { error: 'A tag cannot contain tabs or line breaks.' };
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!name) return { error: 'Type a tag to add.' };
  if ([...name].length > MAX_TAG_NAME) return { error: `A tag can be up to ${MAX_TAG_NAME} characters.` };
  if (active.some(tag => tagKey(tag.name) === tagKey(name))) return { error: `“${name}” is already a tag on this sermon.` };
  return { name };
}

export const tagCountLine = count => `${count} of ${MAX_TAGS} tags`;

/** Plain-language text for a failed tag write. Only the status, the code and the field shape it. */
export function tagErrorText(error) {
  if (error instanceof ApiError && error.status === 400 && error.field === 'name') return `A tag is 1 to ${MAX_TAG_NAME} characters, with no tabs or line breaks.`;
  if (error instanceof ApiError && error.status === 404) return 'That tag or sermon no longer exists. Reload the page to see the latest.';
  if (error instanceof ApiError && error.status === 409 && error.code === 'already_tagged') return 'That tag changed while you were working. The list has been reloaded.';
  return describeError(error);
}
