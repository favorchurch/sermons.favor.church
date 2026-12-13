/**
 * .docx text extraction with no native dependency: a .docx is a zip, and its body text is the `w:t` runs of
 * word/document.xml. Runs in the Worker (DecompressionStream) and in Node. No request or D1 access here, and
 * nothing in this file logs or returns document text except extractDocxText's return value.
 */
import { MAX_NOTE_CHARS } from '../search/index.ts';

export const MAX_DOCX_BYTES = 10 * 1024 * 1024;
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Decompressed size cap for the one XML part we read, so a small zip cannot expand into memory exhaustion. */
const MAX_XML_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const BODY_PART = 'word/document.xml';

export type DocxFailure = 'not_a_docx' | 'unreadable' | 'no_text' | 'text_too_large';

/** "PK\x03\x04": every non-empty zip starts with a local file header. */
export const hasZipMagic = (bytes: Uint8Array): boolean =>
  bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

type Entry = { flags: number; method: number; compressed: number; size: number; offset: number };

/** The zip's central directory, or null when it is damaged, truncated or needs zip64. */
function readEntries(bytes: Uint8Array): Map<string, Entry> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) return null;
  const count = view.getUint16(end + 10, true), size = view.getUint32(end + 12, true), start = view.getUint32(end + 16, true);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || count > MAX_ENTRIES || start + size > end) return null;
  const entries = new Map<string, Entry>();
  const decoder = new TextDecoder();
  let at = start;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) return null;
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    if (at + 46 + nameLength > end) return null;
    const compressed = view.getUint32(at + 20, true), uncompressed = view.getUint32(at + 24, true), offset = view.getUint32(at + 42, true);
    if (compressed === 0xffffffff || uncompressed === 0xffffffff || offset === 0xffffffff) return null;
    entries.set(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      { flags: view.getUint16(at + 8, true), method: view.getUint16(at + 10, true), compressed, size: uncompressed, offset });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

/** Inflate raw DEFLATE data, giving up (null) as soon as the output passes `limit` bytes. */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array | null> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

/** The uncompressed bytes of one entry, or null when it cannot be read within the limits. */
async function readEntry(bytes: Uint8Array, entry: Entry): Promise<Uint8Array | null> {
  if (entry.flags & 1 || entry.size > MAX_XML_BYTES) return null; // encrypted or oversized
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) return null;
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  if (start + entry.compressed > bytes.length) return null;
  const data = bytes.subarray(start, start + entry.compressed);
  if (entry.method === 0) return data.byteLength === entry.size ? data : null;
  if (entry.method !== 8) return null;
  const out = await inflate(data, MAX_XML_BYTES);
  return out && out.byteLength === entry.size ? out : null;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/g, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name] ?? whole;
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

/**
 * The visible text of a WordprocessingML body: text runs in order, a line break at each paragraph end, a tab for
 * w:tab and a line break for w:br. Deleted text (w:delText) is not a w:t run and is left out. Text boxes appear
 * twice in the XML (modern content and its legacy fallback), so the fallback is dropped.
 */
export function wordXmlToText(xml: string): string {
  const body = xml.replace(/<mc:Fallback[\s>][\s\S]*?<\/mc:Fallback>/g, '');
  let out = '';
  const token = /<w:t(?:\s[^>]*)?(?<!\/)>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g;
  for (let match = token.exec(body); match; match = token.exec(body)) {
    if (match[1] !== undefined) out += decodeEntities(match[1]);
    else if (match[0] === '</w:p>' || match[0].startsWith('<w:br') || match[0].startsWith('<w:cr')) out += '\n';
    else out += '\t';
  }
  return out;
}

/**
 * Extract the text of a .docx as one string, or report why that was not possible. All or nothing, and normalised
 * like the PDF path (NFC, LF line ends, no control characters, blank-line runs collapsed, trimmed).
 */
export async function extractDocxText(bytes: Uint8Array): Promise<{ text: string } | { failure: DocxFailure }> {
  if (!hasZipMagic(bytes)) return { failure: 'not_a_docx' };
  let xml: string;
  try {
    const entries = readEntries(bytes);
    if (!entries) return { failure: 'unreadable' };
    const part = entries.get(BODY_PART);
    if (!part || !entries.has('[Content_Types].xml')) return { failure: 'not_a_docx' };
    const raw = await readEntry(bytes, part);
    if (!raw) return { failure: 'unreadable' };
    xml = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return { failure: 'unreadable' };
  }
  const text = wordXmlToText(xml).normalize('NFC').replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return { failure: 'no_text' };
  if (text.length > MAX_NOTE_CHARS) return { failure: 'text_too_large' };
  return { text };
}
