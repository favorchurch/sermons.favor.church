/** Workspace invitations: create, list, resend, revoke, and acceptance by code (JSON) or link (HTML page).
 * The token is a bearer secret. It is only ever returned in a create or resend response and in the email itself,
 * and is never logged. The database keeps its SHA-256 hash. */
import {
  randomToken, sha256, noStoreHeaders, reply, readJson, requiresSameOrigin, parseEmail, getCookie,
  canInvite, isUuid, type Role
} from './security.ts';
import { membership } from './membership.ts';
import { deliverInviteEmail, type Delivery } from './invite-email.ts';

const NOW = () => Math.floor(Date.now() / 1000);
export const INVITE_SECONDS = 7 * 24 * 60 * 60;
export const INVITE_LIMIT = 20;
export const INVITE_COOKIE = '__Host-sb_invite';
const INVITE_COOKIE_SECONDS = 15 * 60;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

type Actor = { id: string; email_normalized: string; display_name: string };
type PendingInvite = { id: string; workspace_id: string; invited_role: Role; email_normalized: string; workspace_name: string };
type StoredInvite = { id: string; email_normalized: string; invited_role: Role; accepted_at: string | null; revoked_at: string | null; workspace_name: string };

// The window and the cap live in SQL so counting and inserting happen in one statement.
const UNDER_LIMIT = `(SELECT COUNT(*) FROM invitation_sends WHERE workspace_id = ? AND created_at > datetime('now','-1 day')) < ${INVITE_LIMIT}`;

/** GET on this link parks the token in a short-lived HttpOnly cookie and redirects to /invite, so the token leaves the address bar at once. */
function acceptUrl(origin: string, token: string): string {
  return origin + '/invite/' + token;
}

async function isActiveMember(env: Env, workspaceId: string, email: string): Promise<boolean> {
  const row = await env.DB.prepare(`SELECT 1 AS found FROM workspace_memberships wm
    JOIN user_accounts u ON u.id = wm.account_id
    WHERE wm.workspace_id = ? AND u.email_normalized = ? AND wm.revoked_at IS NULL LIMIT 1`)
    .bind(workspaceId, email).first<{ found: number }>();
  return !!row;
}

async function sendAndRecord(env: Env, sendId: string, mail: Parameters<typeof deliverInviteEmail>[1]): Promise<Delivery> {
  const delivery = await deliverInviteEmail(env, mail);
  try {
    await env.DB.prepare('UPDATE invitation_sends SET delivery = ? WHERE id = ?').bind(delivery, sendId).run();
  } catch { /* The invitation exists and the token is returned to the inviter, so a bookkeeping failure must not hide it. */ }
  return delivery;
}

/** The API names the "off" mode "disabled". */
function emailStatus(delivery: Delivery | 'pending'): string {
  return delivery === 'off' ? 'disabled' : delivery;
}

function issued(invitationId: string, role: Role, email: string, token: string, origin: string, delivery: Delivery) {
  return {
    invitation_id: invitationId, role, invited_email: email, token, expires_in_seconds: INVITE_SECONDS,
    accept_url: acceptUrl(origin, token), acceptance_endpoint: origin + '/api/invitations/accept', email: { status: emailStatus(delivery) }
  };
}

async function workspaceName(env: Env, workspaceId: string): Promise<string> {
  return (await env.DB.prepare('SELECT name FROM workspaces WHERE id = ?').bind(workspaceId).first<{ name: string }>())?.name ?? 'a workspace';
}

export async function inviteMember(request: Request, env: Env, workspaceId: string, actor: Actor, actorRole: Role, origin: string): Promise<Response> {
  const body = await readJson(request);
  const email = parseEmail(body?.email), role = body?.role;
  if (!email || !canInvite(actorRole, role)) return reply(400, { error: 'invalid_invitation' });
  if (await isActiveMember(env, workspaceId, email)) return reply(409, { error: 'member_exists' });
  const inviteId = crypto.randomUUID(), sendId = crypto.randomUUID(), rawToken = randomToken();
  const results = await env.DB.batch([
    env.DB.prepare(`INSERT INTO workspace_invitations
      (id, workspace_id, email_normalized, invited_role, token_hash, invited_by_account_id, expires_at)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${UNDER_LIMIT}`)
      .bind(inviteId, workspaceId, email, role, await sha256(rawToken), actor.id, NOW() + INVITE_SECONDS, workspaceId),
    env.DB.prepare(`INSERT INTO invitation_sends(id, invitation_id, workspace_id, kind) SELECT ?, ?, ?, 'create' WHERE changes() = 1`)
      .bind(sendId, inviteId, workspaceId),
    env.DB.prepare(`INSERT INTO audit_events(id, workspace_id, actor_account_id, action, target_type, target_id)
      SELECT ?, ?, ?, 'invitation.create', 'invitation', ? WHERE changes() = 1`)
      .bind(crypto.randomUUID(), workspaceId, actor.id, inviteId)
  ]);
  if (results[0]?.meta?.changes !== 1) return reply(429, { error: 'invite_limit_reached' });
  const delivery = await sendAndRecord(env, sendId, {
    to: email, workspaceName: await workspaceName(env, workspaceId), inviterName: actor.display_name, role, acceptUrl: acceptUrl(origin, rawToken)
  });
  return reply(201, issued(inviteId, role, email, rawToken, origin, delivery));
}

type PendingRow = {
  id: string; email: string; role: Role; created_at: string; expires_at: number; invited_by: string;
  send_count: number; last_sent_at: string; delivery: Delivery | 'pending';
};

/** Unaccepted, unrevoked invitations, newest first. Expired ones stay listed (flagged) so they can be resent or revoked. Never includes a token. */
export async function listInvitations(env: Env, workspaceId: string, actorRole: Role): Promise<Response> {
  const rows = await env.DB.prepare(`SELECT i.id, i.email_normalized AS email, i.invited_role AS role, i.created_at, i.expires_at,
      u.display_name AS invited_by,
      (SELECT COUNT(*) FROM invitation_sends s WHERE s.invitation_id = i.id) AS send_count,
      (SELECT s.created_at FROM invitation_sends s WHERE s.invitation_id = i.id ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1) AS last_sent_at,
      (SELECT s.delivery FROM invitation_sends s WHERE s.invitation_id = i.id ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1) AS delivery
    FROM workspace_invitations i JOIN user_accounts u ON u.id = i.invited_by_account_id
    WHERE i.workspace_id = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL
    ORDER BY i.created_at DESC, i.id LIMIT 200`).bind(workspaceId).all<PendingRow>();
  const now = NOW();
  return reply(200, {
    invitations: (rows.results || []).map(({ delivery, ...row }) => ({
      ...row, email_status: emailStatus(delivery), expired: row.expires_at <= now, can_manage: canInvite(actorRole, row.role)
    }))
  });
}

/** Loads one pending invitation of this workspace for resend/revoke, or the response to return instead. */
async function manageable(env: Env, workspaceId: string, invitationId: string, actorRole: Role): Promise<StoredInvite | Response> {
  if (!isUuid(invitationId)) return reply(404, { error: 'not_found' });
  const invite = await env.DB.prepare(`SELECT i.id, i.email_normalized, i.invited_role, i.accepted_at, i.revoked_at, w.name AS workspace_name
    FROM workspace_invitations i JOIN workspaces w ON w.id = i.workspace_id
    WHERE i.id = ? AND i.workspace_id = ?`).bind(invitationId, workspaceId).first<StoredInvite>();
  if (!invite) return reply(404, { error: 'not_found' });
  if (!canInvite(actorRole, invite.invited_role)) return reply(403, { error: 'forbidden' });
  return invite;
}

const notPending = (invite: StoredInvite) => invite.accepted_at || invite.revoked_at ? reply(409, { error: 'invitation_not_pending' }) : null;

/** Issues a new token (the old one stops working at once), restarts the 7-day expiry and emails the link. Counts against the 20-per-24h limit. */
export async function resendInvitation(env: Env, workspaceId: string, invitationId: string, actor: Actor, actorRole: Role, origin: string): Promise<Response> {
  const invite = await manageable(env, workspaceId, invitationId, actorRole);
  if (invite instanceof Response) return invite;
  const stale = notPending(invite);
  if (stale) return stale;
  if (await isActiveMember(env, workspaceId, invite.email_normalized)) return reply(409, { error: 'member_exists' });
  const sendId = crypto.randomUUID(), rawToken = randomToken();
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE workspace_invitations SET token_hash = ?, expires_at = ?
      WHERE id = ? AND workspace_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND ${UNDER_LIMIT}`)
      .bind(await sha256(rawToken), NOW() + INVITE_SECONDS, invitationId, workspaceId, workspaceId),
    env.DB.prepare(`INSERT INTO invitation_sends(id, invitation_id, workspace_id, kind) SELECT ?, ?, ?, 'resend' WHERE changes() = 1`)
      .bind(sendId, invitationId, workspaceId),
    env.DB.prepare(`INSERT INTO audit_events(id, workspace_id, actor_account_id, action, target_type, target_id)
      SELECT ?, ?, ?, 'invitation.resend', 'invitation', ? WHERE changes() = 1`)
      .bind(crypto.randomUUID(), workspaceId, actor.id, invitationId)
  ]);
  if (results[0]?.meta?.changes !== 1) {
    // Either the cap was hit or the invitation changed since it was read.
    const now = await manageable(env, workspaceId, invitationId, actorRole);
    return now instanceof Response ? now : notPending(now) ?? reply(429, { error: 'invite_limit_reached' });
  }
  const delivery = await sendAndRecord(env, sendId, {
    to: invite.email_normalized, workspaceName: invite.workspace_name, inviterName: actor.display_name, role: invite.invited_role, acceptUrl: acceptUrl(origin, rawToken)
  });
  return reply(200, issued(invitationId, invite.invited_role, invite.email_normalized, rawToken, origin, delivery));
}

export async function revokeInvitation(env: Env, workspaceId: string, invitationId: string, actor: Actor, actorRole: Role): Promise<Response> {
  const invite = await manageable(env, workspaceId, invitationId, actorRole);
  if (invite instanceof Response) return invite;
  // Revoking twice is a success with no second audit row. An accepted invite cannot be revoked.
  if (invite.revoked_at && !invite.accepted_at) return reply(200, { invitation_id: invitationId, revoked: true });
  if (invite.accepted_at) return reply(409, { error: 'invitation_not_pending' });
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE workspace_invitations SET revoked_at = CURRENT_TIMESTAMP
      WHERE id = ? AND workspace_id = ? AND accepted_at IS NULL AND revoked_at IS NULL`).bind(invitationId, workspaceId),
    env.DB.prepare(`INSERT INTO audit_events(id, workspace_id, actor_account_id, action, target_type, target_id)
      SELECT ?, ?, ?, 'invitation.revoke', 'invitation', ? WHERE changes() = 1`)
      .bind(crypto.randomUUID(), workspaceId, actor.id, invitationId)
  ]);
  if (results[0]?.meta?.changes !== 1) {
    // Lost a race: another revoke is fine, an acceptance is not.
    const now = await manageable(env, workspaceId, invitationId, actorRole);
    if (now instanceof Response || now.accepted_at) return now instanceof Response ? now : reply(409, { error: 'invitation_not_pending' });
  }
  return reply(200, { invitation_id: invitationId, revoked: true });
}

type Redeemed = { ok: true; workspace_id: string; role: Role } | { ok: false; status: 403 | 404 | 409; error: string; invited_email_masked?: string };

/** "pastor@example.org" becomes "p***@e***.org": enough for the right person to recognise, not enough to learn the address. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at), domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const name = dot > 0 ? domain.slice(0, dot) : domain, tld = dot > 0 ? domain.slice(dot) : '';
  return local.slice(0, 1) + '***@' + name.slice(0, 1) + '***' + tld;
}

/** The usable invitation behind a raw token: unexpired, unrevoked, unaccepted, in a live workspace. */
async function findPending(env: Env, tokenHash: string): Promise<PendingInvite | null> {
  return env.DB.prepare(`SELECT i.id, i.workspace_id, i.invited_role, i.email_normalized, w.name AS workspace_name
    FROM workspace_invitations i JOIN workspaces w ON w.id = i.workspace_id
    WHERE i.token_hash = ? AND i.expires_at > ?
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND w.deleted_at IS NULL`)
    .bind(tokenHash, NOW()).first<PendingInvite>();
}

/** Shared by the JSON code path and the accept page, so both enforce the same email match, expiry, revocation and one-time use. */
export async function redeemInvite(env: Env, account: Actor, raw: string): Promise<Redeemed> {
  if (!TOKEN.test(raw)) return { ok: false, status: 404, error: 'invitation_not_available' };
  const tokenHash = await sha256(raw);
  const invitation = await findPending(env, tokenHash);
  if (!invitation) return { ok: false, status: 404, error: 'invitation_not_available' };
  if (invitation.email_normalized !== account.email_normalized) {
    return { ok: false, status: 403, error: 'wrong_account', invited_email_masked: maskEmail(invitation.email_normalized) };
  }
  if (await membership(env, invitation.workspace_id, account.id)) return { ok: false, status: 409, error: 'already_a_member' };
  const attempt = crypto.randomUUID();
  const result = await env.DB.batch([
    env.DB.prepare(`UPDATE workspace_invitations SET accepted_at = CURRENT_TIMESTAMP,
      accepted_by_account_id = ?, acceptance_attempt_id = ?
      WHERE id = ? AND token_hash = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?`)
      .bind(account.id, attempt, invitation.id, tokenHash, NOW()),
    env.DB.prepare(`UPDATE workspace_memberships SET role = ?, accepted_at = CURRENT_TIMESTAMP,
      revoked_at = NULL WHERE workspace_id = ? AND account_id = ? AND revoked_at IS NOT NULL
      AND role <> 'owner' AND EXISTS(SELECT 1 FROM workspace_invitations
        WHERE id = ? AND acceptance_attempt_id = ?)`)
      .bind(invitation.invited_role, invitation.workspace_id, account.id, invitation.id, attempt),
    env.DB.prepare(`INSERT OR IGNORE INTO workspace_memberships(workspace_id, account_id, role, accepted_at)
      SELECT workspace_id, ?, invited_role, CURRENT_TIMESTAMP FROM workspace_invitations
      WHERE id = ? AND acceptance_attempt_id = ?`)
      .bind(account.id, invitation.id, attempt),
    env.DB.prepare(`INSERT INTO audit_events(id, workspace_id, actor_account_id, action, target_type, target_id)
      SELECT ?, workspace_id, ?, 'invitation.accept', 'invitation', id
      FROM workspace_invitations WHERE id = ? AND acceptance_attempt_id = ?`)
      .bind(crypto.randomUUID(), account.id, invitation.id, attempt)
  ]);
  if (result[0]?.meta?.changes !== 1) return { ok: false, status: 409, error: 'invitation_already_used' };
  return { ok: true, workspace_id: invitation.workspace_id, role: invitation.invited_role };
}

/** POST /api/invitations/accept: the one-time code path. */
export async function acceptInviteByCode(request: Request, env: Env, account: Actor): Promise<Response> {
  const body = await readJson(request);
  const raw = typeof body?.token === 'string' ? body.token : '';
  if (!TOKEN.test(raw)) return reply(400, { error: 'invalid_invitation' });
  const result = await redeemInvite(env, account, raw);
  if (result.ok) return reply(200, { workspace_id: result.workspace_id, role: result.role });
  return result.error === 'wrong_account' ? reply(404, { error: 'invitation_not_available' }) : reply(result.status, { error: result.error });
}

// ---- Accept page -------------------------------------------------------------------------------------------------
// GET /invite/<token> parks the token in a 15-minute HttpOnly cookie without looking it up and redirects to /invite. A
// signed-out visitor sees the same page whatever the token. A signed-in one sees the workspace and role if the token is
// theirs. A signed-out POST goes to Google and sign-in returns to /invite.

const PAGE_CSS = ":root{--ground:#f8f9f5;--ink:#26392c;--muted:#5a6b5e;--accent:#476b51;--rule:#dce5db}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:var(--ground);color:var(--ink);font:16px/1.5 ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}main{width:min(100%,408px);background:#fff;border:1px solid var(--rule);border-radius:10px;padding:24px;display:grid;gap:16px}h1{margin:0;font-size:24px;line-height:1.2}p{margin:0;color:var(--muted)}label{display:grid;gap:4px;font-size:14px}input{font:inherit;padding:10px;border:1px solid var(--rule);border-radius:6px}button{font:600 16px/1 inherit;min-height:48px;border:1px solid var(--accent);background:var(--accent);color:#fff;border-radius:6px;cursor:pointer}:focus-visible{outline:3px solid #1d5fa8;outline-offset:2px}.error{color:#8a2b1f}";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const roleLabel = (role: Role) => role.charAt(0).toUpperCase() + role.slice(1);

function page(status: number, signedIn: boolean, hasToken: boolean, error?: string, offer?: PendingInvite): Response {
  const headers = noStoreHeaders();
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  const field = hasToken ? '' : '<label>Invitation code<input name="token" autocomplete="off" spellcheck="false" maxlength="64"></label>';
  const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Sermon Bank invitation</title><style>' + PAGE_CSS + '</style>' +
    '<main><h1>Join a Sermon Bank workspace</h1>' +
    (error ? '<p class="error" role="alert">' + escapeHtml(error) + '</p>'
      : offer ? '<p>You have been invited to join <strong>' + escapeHtml(offer.workspace_name) + '</strong> as ' + roleLabel(offer.invited_role) + '.</p>'
      : '<p>Use the Google account this invitation was sent to.</p>') +
    '<form method="post" action="/invite/accept" style="display:grid;gap:16px">' + field +
    '<button type="submit">' + (signedIn ? 'Accept invitation' : 'Continue with Google') + '</button></form></main></html>';
  return new Response(html, { status, headers });
}

const UNAVAILABLE = 'This invitation cannot be used. It may have expired, been replaced, been cancelled or already been used. Ask the person who invited you for a new one.';

function wrongAccount(masked: string): string {
  return 'This invitation was sent to ' + masked + ', which is not the Google account you are signed in with. Sign out, then sign in with the invited account and open the link again.';
}

function seeOther(location: string, ...cookies: string[]): Response {
  const headers = noStoreHeaders();
  headers.delete('content-type');
  headers.set('location', location);
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

export function inviteCookie(token: string): string {
  return `${INVITE_COOKIE}=${token}; Path=/; Max-Age=${INVITE_COOKIE_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
}
export function clearInviteCookie(): string {
  return `${INVITE_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
}
/** A well-formed parked token, so sign-in can resume the accept page. */
export function pendingInviteToken(request: Request): string | null {
  const value = getCookie(request, INVITE_COOKIE);
  return value && TOKEN.test(value) ? value : null;
}

/** GET /invite: generic for a signed-out visitor or no parked token. For a signed-in visitor with one, validated here. */
async function invitePage(request: Request, env: Env, account: Actor | null): Promise<Response> {
  const token = pendingInviteToken(request);
  if (!account || !token) return page(200, !!account, !!token);
  const invitation = await findPending(env, await sha256(token));
  if (!invitation) return unavailable();
  if (invitation.email_normalized !== account.email_normalized) return page(403, true, true, wrongAccount(maskEmail(invitation.email_normalized)));
  return page(200, true, true, undefined, invitation);
}

/** Dead link for a signed-in visitor: say so and drop the parked token. */
function unavailable(): Response {
  const response = page(404, true, false, UNAVAILABLE);
  response.headers.append('set-cookie', clearInviteCookie());
  return response;
}

/** Routes /invite, /invite/<token> (GET handoff) and POST /invite/accept. `segment` is the part after /invite/, if any. */
export async function handleInviteRoute(request: Request, env: Env, origin: string, getAccount: () => Promise<Actor | null>, segment: string | undefined): Promise<Response> {
  if (request.method === 'GET') {
    if (segment === undefined || segment === 'accept') return invitePage(request, env, await getAccount());
    // No lookup here: a real and an unknown token get the same answer.
    return seeOther('/invite', ...(TOKEN.test(segment) ? [inviteCookie(segment)] : []));
  }
  if (segment !== 'accept') return reply(404, { error: 'not_found' });
  if (!requiresSameOrigin(request, origin)) return reply(403, { error: 'invalid_origin' });
  const account = await getAccount();
  const type = request.headers.get('content-type')?.toLowerCase() ?? '';
  let submitted = '';
  if (type.startsWith('application/x-www-form-urlencoded') && Number(request.headers.get('content-length') ?? 0) <= 8192) {
    const text = await request.text();
    if (text.length <= 8192) submitted = new URLSearchParams(text).get('token')?.trim() ?? '';
  }
  const token = TOKEN.test(submitted) ? submitted : pendingInviteToken(request);
  if (!token) return page(400, !!account, false, UNAVAILABLE);
  // Signed out: remember the token (no lookup, so nothing is revealed) and sign in with Google, which returns to /invite.
  if (!account) return seeOther('/auth/google/start', inviteCookie(token));
  const result = await redeemInvite(env, account, token);
  if (result.ok || result.error === 'already_a_member') return seeOther('/', clearInviteCookie());
  if (result.error === 'wrong_account' && result.invited_email_masked) {
    // Keep the parked token so the right account can resume after switching.
    return page(403, true, true, wrongAccount(result.invited_email_masked));
  }
  return unavailable();
}
