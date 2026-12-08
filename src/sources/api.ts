/**
 * Private PDF versions: upload, Owner consent to index, revoke, download.
 *
 * A PDF is stored once per content hash and never overwritten. Its extracted text waits in
 * private storage (`awaiting_consent`) until an Owner consents; only then does it enter the
 * search index. Revoke deletes every derived copy. Responses never carry storage keys,
 * document text or consent identities, and audit details hold ids, counts and reason codes only.
 */
import { can, reply } from '../auth/security.ts';
import { Conflict, auditStatement, changes, notFound, type Ctx } from '../api/http.ts';
import { IndexRefused, indexVersion, purgeVersionIndex } from '../search/index.ts';
import { MAX_PDF_BYTES, extractPdfText, hasPdfMagic, pdfKey, readCapped, sha256Hex, textKey, type ExtractFailure } from './pdf.ts';

type VersionRow = { id: string; source_type: string; r2_object_key: string | null; indexing_state: string; index_consent_at: string | null; updated_at: string | null };

/** The version, only when its sermon is live and in this workspace. */
async function loadVersion(c: Ctx): Promise<VersionRow | null> {
  return c.env.DB.prepare(`SELECT v.id, v.source_type, v.r2_object_key, v.indexing_state, v.index_consent_at, v.updated_at FROM sermon_versions v
    JOIN sermons s ON s.workspace_id = v.workspace_id AND s.id = v.sermon_id
    WHERE v.workspace_id = ? AND v.sermon_id = ? AND v.id = ? AND s.deleted_at IS NULL`)
    .bind(c.workspaceId, c.params.sermonId, c.params.versionId).first<VersionRow>();
}

/** Retry extraction against the existing PDF. The conditional state change serializes retries. */
export async function retryExtraction(c: Ctx, extract: typeof extractPdfText = extractPdfText): Promise<Response> {
  const version = await loadVersion(c);
  if (!version) return notFound();
  await auditStatement(c, 'version.pdf_retry', 'sermon_version', version.id).run();
  if (version.source_type !== 'pdf') throw new Conflict('not_pdf_version');
  if (!['failed', 'not_indexed', 'queued'].includes(version.indexing_state)) throw new Conflict('not_retryable');
  if (version.indexing_state === 'queued') {
    const stale = await c.env.DB.prepare("SELECT datetime(?) < datetime('now', '-15 minutes') AND (? IS NULL OR datetime(?) < datetime('now', '-15 minutes')) AS stale").bind(version.updated_at, version.index_consent_at, version.index_consent_at).first<{ stale: number | null }>();
    if (!stale?.stale) throw new Conflict('not_retryable');
  }
  if (!version.r2_object_key) throw new Conflict('pdf_missing');

  const bucket = c.env.PRIVATE_PDFS;
  if (version.indexing_state === 'not_indexed' && await bucket.head(textKey(c.workspaceId, version.id))) {
    throw new Conflict('text_already_held');
  }
  const pdf = await bucket.get(version.r2_object_key);
  if (!pdf) throw new Conflict('pdf_missing');
  const claim = claimTimestamp();
  const claimed = await c.env.DB.prepare(`UPDATE sermon_versions SET indexing_state = 'queued', updated_at = ?
    WHERE workspace_id = ? AND id = ? AND sermon_id = ? AND indexing_state = ? AND updated_at IS ? AND r2_object_key = ?
    AND (? != 'queued' OR (datetime(updated_at) < datetime('now', '-15 minutes')
      AND (index_consent_at IS NULL OR datetime(index_consent_at) < datetime('now', '-15 minutes'))))
    AND EXISTS (SELECT 1 FROM sermons s WHERE s.workspace_id = sermon_versions.workspace_id
      AND s.id = sermon_versions.sermon_id AND s.deleted_at IS NULL)`)
    .bind(claim, c.workspaceId, version.id, c.params.sermonId, version.indexing_state, version.updated_at, version.r2_object_key, version.indexing_state).run();
  if (changes(claimed) !== 1) throw new Conflict(version.indexing_state === 'queued' ? 'not_retryable' : 'state_changed');

  let failure: ExtractFailure | 'storage' | null = null;
  let text = '';
  try {
    const result = await extract(new Uint8Array(await pdf.arrayBuffer()));
    if ('failure' in result) failure = result.failure;
    else text = result.text;
    if (!failure) {
      if (!(await ownsClaim(c, version.id, claim))) throw new Conflict('state_changed');
      await bucket.put(claimTextKey(c.workspaceId, version.id, claim), text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
      if (!(await ownsClaim(c, version.id, claim))) { await dropHeldText(c, version.id, claim); throw new Conflict('state_changed'); }
    }
  } catch (error) {
    if (error instanceof Conflict) throw error;
    failure = 'storage';
  }
  if (failure) {
    if (!(await ownsClaim(c, version.id, claim))) throw new Conflict('state_changed');
    await dropHeldText(c, version.id, claim);
    if (!(await transition(c, version.id, 'queued', 'failed', 'version.pdf_extract_failed', { reason: failure }, true, claim))) throw new Conflict('state_changed');
    return reply(200, { version_id: version.id, state: 'failed', failure_reason: failure });
  }
  if (version.index_consent_at) {
    try {
      if (!(await ownsClaim(c, version.id, claim))) throw new Conflict('state_changed');
      await indexVersion(c.env.DB, { workspaceId: c.workspaceId, versionId: version.id, text, actorId: c.actorId, claimUpdatedAt: claim });
      await dropHeldText(c, version.id, claim);
      return reply(200, { version_id: version.id, state: 'indexed', failure_reason: null });
    } catch (error) {
      if (error instanceof Conflict) throw error;
      if (!(error instanceof IndexRefused) || error.code !== 'consent_required') {
        if (!(await ownsClaim(c, version.id, claim))) throw new Conflict('state_changed');
        await dropHeldText(c, version.id, claim);
        if (!(await transition(c, version.id, 'queued', 'failed', 'version.pdf_extract_failed', { reason: 'storage' }, true, claim))) throw new Conflict('state_changed');
        return reply(200, { version_id: version.id, state: 'failed', failure_reason: 'storage' });
      }
    }
  }
  let held = false;
  try {
    held = await transition(c, version.id, 'queued', 'awaiting_consent', 'version.pdf_extracted', { characters: text.length }, true, claim, true);
  } catch { /* Compensate below. */ }
  if (!held) {
    await dropHeldText(c, version.id, claim);
    await transition(c, version.id, 'queued', 'failed', 'version.pdf_extract_failed', { reason: 'storage' }, true, claim).catch(() => false);
    throw new Conflict('state_changed');
  }
  return reply(200, { version_id: version.id, state: 'awaiting_consent', failure_reason: null });
}

// Include random fractional digits so a failed claim cannot return to the same timestamp
// an overlapping request observed. SQLite's datetime() still reads the time prefix.
function claimTimestamp(): string {
  return new Date().toISOString().replace('T', ' ').replace('Z', '') + Array.from(crypto.getRandomValues(new Uint32Array(2)), n => String(n).padStart(10, '0')).join('');
}

const claimTextKey = (workspaceId: string, versionId: string, claim: string): string => `${textKey(workspaceId, versionId)}.${claim}`;

async function ownsClaim(c: Ctx, versionId: string, claim: string): Promise<boolean> {
  return !!(await c.env.DB.prepare(`SELECT 1 FROM sermon_versions WHERE workspace_id = ? AND id = ?
    AND indexing_state = 'queued' AND updated_at = ?`).bind(c.workspaceId, versionId, claim).first());
}

const forbidden = (): Response => reply(403, { error: 'forbidden' });

/** Move a version between states only from `from`, recording the audit row in the same batch. */
async function transition(
  c: Ctx, versionId: string, from: string, to: string, action: string, details: Record<string, unknown>, clearConsent = false, claim?: string, preserveClaim = false
): Promise<boolean> {
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermon_versions SET indexing_state = ?, updated_at = ?${clearConsent ? ', index_consent_by = NULL, index_consent_at = NULL' : ''}
      WHERE workspace_id = ? AND id = ? AND indexing_state = ?${claim ? ' AND updated_at = ?' : ''}`)
      .bind(to, preserveClaim && claim ? claim : claimTimestamp(), c.workspaceId, versionId, from, ...(claim ? [claim] : [])),
    auditStatement(c, action, 'sermon_version', versionId, details, true)
  ]);
  return changes(results[0]) === 1;
}

/**
 * POST /sermons/:sermonId/versions/:versionId/pdf  (raw `application/pdf` body, Editor and above)
 * Stores the file, then extracts its text. Extraction failure leaves the PDF stored, the
 * version `failed` and no text anywhere. Success leaves the version `awaiting_consent`.
 */
export async function uploadPdf(c: Ctx, extract: typeof extractPdfText = extractPdfText): Promise<Response> {
  const version = await loadVersion(c);
  if (!version) return notFound();
  if (version.source_type !== 'pdf') throw new Conflict('not_pdf_version');
  if (version.r2_object_key !== null) throw new Conflict('pdf_already_uploaded');

  const type = (c.request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/pdf') return reply(415, { error: 'unsupported_media_type' });
  const bytes = await readCapped(c.request, MAX_PDF_BYTES);
  if (!bytes) return reply(413, { error: 'too_large', max_bytes: MAX_PDF_BYTES });
  if (!hasPdfMagic(bytes)) return reply(415, { error: 'not_a_pdf' });

  const bucket = c.env.PRIVATE_PDFS;
  const key = pdfKey(c.workspaceId, await sha256Hex(bytes));
  // Same bytes, same key: an existing object is already the right content and is left alone.
  if (!(await bucket.head(key))) {
    await bucket.put(key, bytes, { httpMetadata: { contentType: 'application/pdf' }, onlyIf: { etagDoesNotMatch: '*' } });
  }
  const claim = claimTimestamp();
  const set = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermon_versions SET r2_object_key = ?, indexing_state = 'queued', updated_at = ?
      WHERE workspace_id = ? AND id = ? AND r2_object_key IS NULL AND source_type = 'pdf' AND indexing_state = 'not_indexed'`)
      .bind(key, claim, c.workspaceId, version.id),
    auditStatement(c, 'version.pdf_upload', 'sermon_version', version.id, { bytes: bytes.byteLength }, true)
  ]);
  if (changes(set[0]) !== 1) throw new Conflict('pdf_already_uploaded');

  const extracted = await extract(bytes);
  if (!(await ownsClaim(c, version.id, claim))) throw new Conflict('state_changed');
  let failure: ExtractFailure | 'storage' | null = null, text = '';
  if ('failure' in extracted) failure = extracted.failure;
  else {
    text = extracted.text;
    try {
      await bucket.put(textKey(c.workspaceId, version.id), text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
      if (!(await ownsClaim(c, version.id, claim))) { await dropHeldText(c, version.id); throw new Conflict('state_changed'); }
    } catch (error) {
      if (error instanceof Conflict) throw error;
      failure = 'storage';
    }
  }
  if (failure) {
    await dropHeldText(c, version.id);
    if (!(await transition(c, version.id, 'queued', 'failed', 'version.pdf_extract_failed', { reason: failure }, false, claim))) throw new Conflict('state_changed');
    return reply(201, { version_id: version.id, indexing_state: 'failed', reason: failure, bytes: bytes.byteLength });
  }
  // The text is already held. If the state cannot move to awaiting_consent (database error, or a revoke
  // landed first), delete the held text so no copy is left behind a state that cannot reach it.
  let held = false;
  try {
    held = await transition(c, version.id, 'queued', 'awaiting_consent', 'version.pdf_extracted', { characters: text.length }, false, claim, true);
  } catch {
    held = false;
  }
  if (!held) {
    const state = await loadVersion(c).catch(() => null);
    if (state?.indexing_state === 'revoked' || state?.updated_at === claim) await dropHeldText(c, version.id);
    if (state?.indexing_state === 'revoked') return reply(409, { error: 'revoked' });
    if (state?.updated_at !== claim) throw new Conflict('state_changed');
    const failed = await transition(c, version.id, 'queued', 'failed', 'version.pdf_extract_failed', { reason: 'storage' }, false, claim).catch(() => false);
    if (!failed && state?.indexing_state === 'queued' && state.updated_at === claim) {
      // A failed batch can leave the upload claimed; release it only if it still owns that state.
      await c.env.DB.prepare(`UPDATE sermon_versions SET indexing_state = 'not_indexed', updated_at = CURRENT_TIMESTAMP
        WHERE workspace_id = ? AND id = ? AND indexing_state = 'queued' AND updated_at = ?`).bind(c.workspaceId, version.id, claim).run().catch(() => {});
    }
    return reply(201, { version_id: version.id, indexing_state: 'failed', reason: 'storage', bytes: bytes.byteLength });
  }
  return reply(201, { version_id: version.id, indexing_state: 'awaiting_consent', bytes: bytes.byteLength, characters: text.length });
}

/** Delete the held extracted text. Reports whether it worked instead of throwing: callers decide what a leftover copy means. */
async function dropHeldText(c: Ctx, versionId: string, claim?: string): Promise<boolean> {
  try {
    await c.env.PRIVATE_PDFS.delete(claim ? claimTextKey(c.workspaceId, versionId, claim) : textKey(c.workspaceId, versionId));
    return true;
  } catch {
    return false;
  }
}


async function dropAllHeldText(c: Ctx, versionId: string, claim: string | null): Promise<boolean> {
  const scoped = claim ? await dropHeldText(c, versionId, claim) : true;
  const legacy = await dropHeldText(c, versionId);
  return scoped && legacy;
}

/**
 * POST /sermons/:sermonId/versions/:versionId/consent  (Owner only)
 * Records the Owner's consent, then indexes the held text. The consent update only applies
 * to a version still `awaiting_consent`, so it cannot revive a revoked version. On an
 * already `indexed` version it only retries deleting the held copy (cleanup), never reindexing.
 */
export async function consentToIndex(c: Ctx): Promise<Response> {
  if (!can(c.role, 'consent')) return forbidden();
  const version = await loadVersion(c);
  if (!version) return notFound();
  if (version.indexing_state === 'indexed') {
    return reply(200, { version_id: version.id, indexing_state: 'indexed', held_text_deleted: await dropAllHeldText(c, version.id, version.updated_at) });
  }
  if (version.indexing_state !== 'awaiting_consent') throw new Conflict('not_awaiting_consent');

  const granted = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE sermon_versions SET indexing_state = 'queued', index_consent_by = ?, index_consent_at = CURRENT_TIMESTAMP
      WHERE workspace_id = ? AND id = ? AND indexing_state = 'awaiting_consent' AND updated_at IS ?`)
      .bind(c.actorId, c.workspaceId, version.id, version.updated_at),
    auditStatement(c, 'version.consent', 'sermon_version', version.id, {}, true)
  ]);
  if (changes(granted[0]) !== 1) throw new Conflict('not_awaiting_consent');

  const bucket = c.env.PRIVATE_PDFS;
  let result: { characters: number; references: number };
  try {
    const stored = (version.updated_at && await bucket.get(claimTextKey(c.workspaceId, version.id, version.updated_at))) || await bucket.get(textKey(c.workspaceId, version.id));
    if (!stored) throw new IndexRefused('empty_text');
    result = await indexVersion(c.env.DB, { workspaceId: c.workspaceId, versionId: version.id, text: await stored.text(), actorId: c.actorId, claimUpdatedAt: version.updated_at });
  } catch (error) {
    if (!(error instanceof IndexRefused)) {
      // Storage or database trouble: hand the decision back to the Owner so consent can be retried.
      await transition(c, version.id, 'queued', 'awaiting_consent', 'version.consent_reset', {}, true, version.updated_at ?? undefined, true);
      throw error;
    }
    // Consent lost to a concurrent revoke changes nothing here; otherwise the text is unusable.
    if (error.code !== 'consent_required') {
      if (await transition(c, version.id, 'queued', 'failed', 'version.index_failed', { reason: error.code }, true, version.updated_at ?? undefined))
        await dropAllHeldText(c, version.id, version.updated_at);
    }
    throw new Conflict(error.code);
  }
  // Indexing is done; a failed delete is not an error. The response says so and the Owner can repeat consent to retry.
  return reply(200, { version_id: version.id, indexing_state: 'indexed', ...result, held_text_deleted: await dropAllHeldText(c, version.id, version.updated_at) });
}

/**
 * POST /sermons/:sermonId/versions/:versionId/revoke  (Owner only)
 * Marks the version `revoked` first, so search and download stop at once, then deletes the
 * index rows and held text. Safe to repeat: a second call finishes any deletion that failed.
 */
export async function revokeIndexing(c: Ctx): Promise<Response> {
  if (!can(c.role, 'consent')) return forbidden();
  const version = await loadVersion(c);
  if (!version) return notFound();
  // A `not_indexed` version with a stored PDF is an upload that stopped before its state moved on.
  // It may hold extracted text, so revoke is its purge route.
  if (version.indexing_state === 'not_indexed' && version.r2_object_key === null) throw new Conflict('nothing_to_revoke');

  if (version.indexing_state !== 'revoked') {
    if (!(await transition(c, version.id, version.indexing_state, 'revoked', 'version.revoke', { from: version.indexing_state }, false, version.updated_at ?? undefined, true)))
      throw new Conflict('state_changed');
  }
  await purgeVersionIndex(c.env.DB, c.workspaceId, version.id);
  if (!(await dropAllHeldText(c, version.id, version.updated_at))) throw new Error('held_text_delete_failed');
  return reply(200, { version_id: version.id, indexing_state: 'revoked' });
}

/** GET /sermons/:sermonId/versions/:versionId/pdf  (any member). Streams the stored file as an attachment. */
export async function downloadPdf(c: Ctx): Promise<Response> {
  const version = await loadVersion(c);
  if (!version || !version.r2_object_key) return notFound();
  if (version.indexing_state === 'revoked') return reply(410, { error: 'revoked' });
  const object = await c.env.PRIVATE_PDFS.get(version.r2_object_key);
  if (!object) return notFound();
  return new Response(object.body, {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-length': String(object.size),
      'content-disposition': `attachment; filename="sermon-version-${version.id}.pdf"`,
      'cache-control': 'no-store, private',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'vary': 'Cookie'
    }
  });
}
