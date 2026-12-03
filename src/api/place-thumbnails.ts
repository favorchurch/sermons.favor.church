/**
 * Place thumbnails: one small private image per place, stored in the private R2 bucket.
 *
 * Only PNG, JPEG and WebP are accepted, judged by magic bytes and never by the declared type alone.
 * The object key holds the workspace id and place id and is never sent to clients. Reads are
 * member-only (the route layer has already checked membership) and are never cached.
 */
import { reply } from '../auth/security.ts';
import { auditStatement, changes, notFound, type Ctx } from './http.ts';
import { readCapped, sha256Hex } from '../sources/pdf.ts';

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

export const thumbnailKey = (workspaceId: string, placeId: string, sha256: string, type: ThumbnailType): string =>
  `workspaces/${workspaceId}/places/${placeId}/thumbnail-${sha256.slice(0, 32)}.${EXTENSION[type]}`;

type ThumbnailRow = { id: string; thumbnail_key: string | null; thumbnail_content_type: ThumbnailType | null };

async function loadThumbnailRow(c: Ctx): Promise<ThumbnailRow | null> {
  return c.env.DB.prepare(`SELECT id, thumbnail_key, thumbnail_content_type FROM places WHERE workspace_id = ? AND id = ?`)
    .bind(c.workspaceId, c.params.placeId).first<ThumbnailRow>();
}

/** Best effort: a leftover object is unreachable (no row points at it), so a failed delete is not an error. */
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

  const key = thumbnailKey(c.workspaceId, place.id, await sha256Hex(bytes), actual);
  await c.env.PRIVATE_PDFS.put(key, bytes, { httpMetadata: { contentType: actual } });
  let results;
  try {
    results = await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE places SET thumbnail_key = ?, thumbnail_content_type = ?, thumbnail_updated_at = CURRENT_TIMESTAMP, thumbnail_version = thumbnail_version + 1,
        updated_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND id = ?`).bind(key, actual, c.workspaceId, place.id),
      auditStatement(c, 'place.thumbnail_set', 'place', place.id, { bytes: bytes.byteLength, content_type: actual }, true)
    ]);
  } catch (error) {
    if (key !== place.thumbnail_key) await deleteThumbnailObject(c, key);
    throw error;
  }
  if (changes(results[0]) !== 1) {
    if (key !== place.thumbnail_key) await deleteThumbnailObject(c, key);
    return notFound();
  }
  if (place.thumbnail_key && place.thumbnail_key !== key) await deleteThumbnailObject(c, place.thumbnail_key);
  const { thumbnail_version } = (await c.env.DB.prepare(`SELECT thumbnail_version FROM places WHERE workspace_id = ? AND id = ?`)
    .bind(c.workspaceId, place.id).first<{ thumbnail_version: number }>())!;
  return reply(200, { place_id: place.id, has_thumbnail: true, thumbnail_version, content_type: actual, bytes: bytes.byteLength });
}

/** GET /places/:placeId/thumbnail  (any member). Streams the stored image with the verified type. */
export async function getThumbnail(c: Ctx): Promise<Response> {
  const place = await loadThumbnailRow(c);
  if (!place?.thumbnail_key || !place.thumbnail_content_type) return notFound();
  const object = await c.env.PRIVATE_PDFS.get(place.thumbnail_key);
  if (!object) return notFound();
  return new Response(object.body, {
    status: 200,
    headers: {
      'content-type': place.thumbnail_content_type,
      'content-length': String(object.size),
      'cache-control': 'private, no-store',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'vary': 'Cookie'
    }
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
  if (changes(results[0]) !== 1) return notFound();
  await deleteThumbnailObject(c, place.thumbnail_key);
  return reply(200, { deleted: true, place_id: place.id });
}
