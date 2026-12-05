/**
 * Place thumbnails: one small private image per place, stored in the private R2 bucket.
 *
 * Only PNG, JPEG and WebP are accepted, judged by magic bytes and never by the declared type alone.
 * The object key holds the workspace id and place id and is never sent to clients. Reads are
 * member-only (the route layer has already checked membership). Because every upload bumps
 * `thumbnail_version` and gets its own object key, a response is cached privately for a long time
 * and carries an ETag that changes with the image; a client that asks for `?v=<thumbnail_version>`
 * fetches a changed image at once and never revalidates an unchanged one.
 */
import { reply } from '../auth/security.ts';
import { Conflict, auditStatement, changes, notFound, type Ctx } from './http.ts';
import { readCapped } from '../sources/pdf.ts';

export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

const TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
type ThumbnailType = typeof TYPES[number];
const EXTENSION: Record<ThumbnailType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** The real format of the bytes, or null when they are not a PNG, JPEG or WebP. */
export function sniffImage(bytes: Uint8Array): ThumbnailType | null {
  const at = (offset: number, ...expected: number[]) => expected.every((byte, i) => bytes[offset + i] === byte);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'; // RIFF....WEBP
  return null;
}

/**
 * Every upload gets its own object key, so a key is written once and never reused. That makes
 * "the row no longer points at this key" permanent, and it is what lets a replace or delete
 * remove the old object without ever touching one that a later upload made current.
 */
export const thumbnailKey = (workspaceId: string, placeId: string, type: ThumbnailType): string =>
  `workspaces/${workspaceId}/places/${placeId}/thumbnail-${crypto.randomUUID()}.${EXTENSION[type]}`;

type ThumbnailRow = { id: string; thumbnail_key: string | null; thumbnail_content_type: ThumbnailType | null; thumbnail_version: number };

async function loadThumbnailRow(c: Ctx): Promise<ThumbnailRow | null> {
  return c.env.DB.prepare(`SELECT id, thumbnail_key, thumbnail_content_type, thumbnail_version FROM places WHERE workspace_id = ? AND id = ?`)
    .bind(c.workspaceId, c.params.placeId).first<ThumbnailRow>();
}

/** Best effort. Only call it for a key the row has been moved off (or never pointed at): a failed delete just leaves an unreachable orphan. */
export async function deleteThumbnailObject(c: Ctx, key: string | null): Promise<void> {
  if (!key) return;
  try { await c.env.PRIVATE_PDFS.delete(key); } catch { /* unreachable orphan; nothing points at it */ }
}

/**
 * POST /places/:placeId/thumbnail  (raw image body, Editor and above)
 * The route layer refuses Viewers before this runs; the place is resolved before the body is read.
 */
export async function uploadThumbnail(c: Ctx): Promise<Response> {
  const place = await loadThumbnailRow(c);
  if (!place) return notFound();
  const declared = (c.request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!TYPES.includes(declared as ThumbnailType)) return reply(415, { error: 'unsupported_media_type' });
  const bytes = await readCapped(c.request, MAX_THUMBNAIL_BYTES);
  if (!bytes) return reply(413, { error: 'too_large', max_bytes: MAX_THUMBNAIL_BYTES });
  const actual = sniffImage(bytes);
  if (!actual || actual !== declared) return reply(415, { error: 'not_an_image' });

  // The new object is private to this request until the row points at it. The swap below is a
  // compare-and-swap on the (version, key) this request saw: if another upload or delete got in
  // first, nothing changes, this request removes only its own unreferenced object, and answers 409.
  const key = thumbnailKey(c.workspaceId, place.id, actual);
  await c.env.PRIVATE_PDFS.put(key, bytes, { httpMetadata: { contentType: actual } });
  let results;
  try {
    results = await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE places SET thumbnail_key = ?, thumbnail_content_type = ?, thumbnail_updated_at = CURRENT_TIMESTAMP, thumbnail_version = thumbnail_version + 1,
        updated_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND id = ? AND thumbnail_version = ? AND thumbnail_key IS ?`)
        .bind(key, actual, c.workspaceId, place.id, place.thumbnail_version, place.thumbnail_key),
      auditStatement(c, 'place.thumbnail_set', 'place', place.id, { bytes: bytes.byteLength, content_type: actual }, true)
    ]);
  } catch (error) {
    await deleteThumbnailObject(c, key);
    throw error;
  }
  if (changes(results[0]) !== 1) {
    await deleteThumbnailObject(c, key);
    if (!(await loadThumbnailRow(c))) return notFound();
    throw new Conflict('thumbnail_changed');
  }
  // The swap committed: the previous key is no longer referenced and, being unique, never will be again.
  await deleteThumbnailObject(c, place.thumbnail_key);
  return reply(200, { place_id: place.id, has_thumbnail: true, thumbnail_version: place.thumbnail_version + 1, content_type: actual, bytes: bytes.byteLength });
}

/** One year, in seconds. The URL a client builds changes with `thumbnail_version`, so a long lifetime never serves a replaced image. */
export const THUMBNAIL_MAX_AGE = 31536000;

/** Changes whenever the image does: the version counts every upload and the key is unique to one. The key itself is only ever hashed. */
async function thumbnailEtag(place: ThumbnailRow): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(place.thumbnail_key ?? ''));
  const hash = [...new Uint8Array(digest).slice(0, 8)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `"v${place.thumbnail_version}-${hash}"`;
}

/** True when an If-None-Match header lists `etag` (a weak form counts, `*` does not: there is always an image to compare). */
const etagMatches = (header: string | null, etag: string): boolean =>
  (header ?? '').split(',').some(part => part.trim().replace(/^W\//, '') === etag);

/**
 * GET /places/:placeId/thumbnail  (any member). Streams the stored image with the verified type.
 * The response is private, cached for a year and tagged with an ETag, and `If-None-Match` gets a 304 without reading the object.
 */
export async function getThumbnail(c: Ctx): Promise<Response> {
  const place = await loadThumbnailRow(c);
  if (!place?.thumbnail_key || !place.thumbnail_content_type) return notFound();
  const etag = await thumbnailEtag(place);
  const headers: Record<string, string> = {
    'cache-control': `private, max-age=${THUMBNAIL_MAX_AGE}`,
    'etag': etag,
    'content-security-policy': "default-src 'none'; sandbox",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'vary': 'Cookie'
  };
  if (etagMatches(c.request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers });
  const object = await c.env.PRIVATE_PDFS.get(place.thumbnail_key);
  if (!object) return notFound();
  return new Response(object.body, {
    status: 200,
    headers: { ...headers, 'content-type': place.thumbnail_content_type, 'content-length': String(object.size) }
  });
}

/** DELETE /places/:placeId/thumbnail  (Editor and above). */
export async function deleteThumbnail(c: Ctx): Promise<Response> {
  const place = await loadThumbnailRow(c);
  if (!place?.thumbnail_key) return notFound();
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE places SET thumbnail_key = NULL, thumbnail_content_type = NULL, thumbnail_updated_at = NULL,
      updated_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND id = ? AND thumbnail_key = ?`).bind(c.workspaceId, place.id, place.thumbnail_key),
    auditStatement(c, 'place.thumbnail_delete', 'place', place.id, {}, true)
  ]);
  if (changes(results[0]) !== 1) {
    // An upload replaced the image after it was read: its object is current and must stay.
    if ((await loadThumbnailRow(c))?.thumbnail_key) throw new Conflict('thumbnail_changed');
    return notFound();
  }
  await deleteThumbnailObject(c, place.thumbnail_key);
  return reply(200, { deleted: true, place_id: place.id });
}
