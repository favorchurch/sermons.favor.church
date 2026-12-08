// Pure helpers for the easy Add preaching flow: title auto-linking, prefills, notes validation, and feature config.
import { parseDay } from './format.js';
import { compareRecent, editDistance, isNearExactMatch, normalizeTitle } from './sermon-picker-model.js';

export { isNearExactMatch, normalizeTitle };

export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_DOCX_BYTES = 10 * 1024 * 1024;
const GOOGLE_DOC_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const DEFAULT_NOTES_DISABLED_REASON = 'Google Docs and Drive are not connected in this workspace yet.';
export const DRIVE_PICKER_UNAVAILABLE_REASON = 'Choosing a file from Google Drive is not available in this workspace yet.';

/** One fresh key per pending note, kept across its retries: the server answers a repeat with the note it already stored. */
export const newIdempotencyKey = () =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

/** Return the most recent near-exact active sermon match for `typedTitle`, skipping `dismissedIds`. */
export function findNearExactMatch(typedTitle, sermons = [], { dismissedIds = null } = {}) {
  const q = normalizeTitle(typedTitle);
  if (!q) return null;
  const dismissed = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds || []);
  const candidates = (sermons || [])
    .filter(s => !s.archived_at && !dismissed.has(s.id) && isNearExactMatch(typedTitle, s.title));
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const distDiff = editDistance(q, normalizeTitle(a.title)) - editDistance(q, normalizeTitle(b.title));
    return distDiff || compareRecent(a, b);
  });
  return candidates[0];
}

/** The church's calendar: Rock and the pilot workspace both run on Manila time, whatever the browser's zone is. */
export const CHURCH_TIME_ZONE = 'Asia/Manila';

/** The calendar day (YYYY-MM-DD) it is in Asia/Manila at `now`. */
export function manilaToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: CHURCH_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = type => parts.find(p => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Date prefill for Add preaching: the most recent Sunday in Asia/Manila (today when today is Sunday). */
export function defaultPreachingDate(now = new Date()) {
  return mostRecentSunday(manilaToday(now));
}

/** Most recent Sunday on or before `day` (YYYY-MM-DD). Falls back to `day` if invalid. */
export function mostRecentSunday(day) {
  const parsed = parseDay(day);
  if (!parsed) return day || '';
  const utc = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
  const offset = utc.getUTCDay();
  if (offset === 0) return day;
  const sun = new Date(utc.getTime() - offset * 86400000);
  const pad = n => String(n).padStart(2, '0');
  return `${sun.getUTCFullYear()}-${pad(sun.getUTCMonth() + 1)}-${pad(sun.getUTCDate())}`;
}

/** Pick the best initial place ID: explicit default, else remembered last-used place, else ''. */
export function resolveInitialPlaceId({ defaultPlaceId = null, lastUsedPlaceId = null, places = [] } = {}) {
  const known = new Set((places || []).map(p => p.id));
  if (defaultPlaceId && known.has(defaultPlaceId)) return defaultPlaceId;
  if (lastUsedPlaceId && known.has(lastUsedPlaceId)) return lastUsedPlaceId;
  return '';
}

/** Validate a PDF file for upload (type and <= 10 MB). Returns '' when valid or null. */
export function validatePdfFile(file) {
  if (!file) return '';
  const isPdfType = file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name || ''));
  if (!isPdfType) return 'That file is not a PDF.';
  if (!(file.size > 0)) return 'That file is empty.';
  if (file.size > MAX_PDF_BYTES) return 'PDF files must be 10 MB or smaller.';
  return '';
}

/** Validate a Word (.docx) file (type/extension and <= 10 MB). Returns '' when valid or null. */
export function validateDocxFile(file) {
  if (!file) return '';
  const name = file.name || '';
  const hasDocxExt = /\.docx$/i.test(name);
  const isDocx = file.type === DOCX_MIME || ((!file.type || file.type === 'application/octet-stream') && hasDocxExt);
  if (!isDocx) return 'Choose a .docx Word document.';
  if (!(file.size > 0)) return 'That file is empty.';
  if (file.size > MAX_DOCX_BYTES) return 'Word files must be 10 MB or smaller.';
  return '';
}

/** Parse a Google Docs URL or bare document ID. Returns { documentId, url } or { error }. */
export function parseGoogleDocInput(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { error: 'Paste a Google Docs link.' };
  if (GOOGLE_DOC_ID_RE.test(value)) {
    return { documentId: value, url: `https://docs.google.com/document/d/${value}/edit` };
  }
  let parsed;
  try { parsed = new URL(value); } catch { return { error: 'Enter a valid Google Docs link.' }; }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
    return { error: 'Use a docs.google.com link.' };
  }
  const match = /^\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,128})(?:\/|$)/.exec(parsed.pathname);
  if (!match) return { error: 'That link does not point to a Google Doc.' };
  return { documentId: match[1], url: `https://docs.google.com/document/d/${match[1]}/edit` };
}

/** Format byte size into compact human text. */
export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Describe a pending note entry for display in the Add preaching notes list. */
export function formatNoteEntrySummary(entry) {
  if (!entry) return { kindLabel: 'Note', detail: '' };
  switch (entry.kind) {
    case 'pdf':
      return { kindLabel: 'PDF', detail: formatFileSize(entry.sizeBytes) || 'PDF document' };
    case 'docx':
      return { kindLabel: 'Word (.docx)', detail: formatFileSize(entry.sizeBytes) || 'Word document' };
    case 'text': {
      const words = String(entry.text || '').trim().split(/\s+/).filter(Boolean).length;
      return { kindLabel: 'Pasted text', detail: `${words} ${words === 1 ? 'word' : 'words'}` };
    }
    case 'google_doc':
      return { kindLabel: 'Google Doc', detail: entry.documentId || 'Linked document' };
    case 'drive':
      return { kindLabel: 'Google Drive', detail: entry.documentId ? 'Drive file' : 'Picked from Drive' };
    default:
      return { kindLabel: 'Note', detail: '' };
  }
}

/**
 * Normalize the workspace feature config for Google Docs and Drive notes. Drive needs a real picker adapter
 * (`pickDriveFile`) as well as the flag: without one the control stays off, because nothing could say which file was chosen.
 */
export function resolveNotesFeatures(features = {}) {
  const googleDocs = Boolean(features?.googleDocs);
  const pickerMissing = Boolean(features?.googleDrive) && typeof features?.pickDriveFile !== 'function';
  const googleDrive = Boolean(features?.googleDrive) && !pickerMissing;
  const custom = typeof features?.disabledReason === 'string' ? features.disabledReason.trim() : '';
  const disabledReason = custom || (pickerMissing && googleDocs ? DRIVE_PICKER_UNAVAILABLE_REASON : DEFAULT_NOTES_DISABLED_REASON);
  return { googleDocs, googleDrive, disabledReason };
}
