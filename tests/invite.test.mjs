import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { handleRequest } from '../src/auth/app.ts';
import { sha256, SESSION_COOKIE, randomToken } from '../src/auth/security.ts';
import { DatabaseMock } from './helpers/d1.mjs';

const origin = 'https://sermons.example.org';
const ids = { owner: 'a0000000-0000-4000-8000-000000000001', admin: 'a0000000-0000-4000-8000-000000000002', viewer: 'a0000000-0000-4000-8000-000000000003',
  invitee: 'a0000000-0000-4000-8000-000000000004', editor: 'a0000000-0000-4000-8000-000000000005',
  w1: 'b0000000-0000-4000-8000-000000000001', w2: 'b0000000-0000-4000-8000-000000000002' };
const inv = (w = ids.w1, rest = '') => '/api/workspaces/' + w + '/invitations' + rest;
const now = () => Math.floor(Date.now() / 1000);

async function fixture({ mode = 'on', binding = true, from } = {}) {
  const db = new DatabaseMock();
  const accounts = [[ids.owner, 'owner@example.test'], [ids.admin, 'admin@example.test'], [ids.viewer, 'viewer@example.test'],
    [ids.invitee, 'invitee@example.test'], [ids.editor, 'editor@example.test']];
  for (const [id, email] of accounts) db.execute('INSERT INTO user_accounts(id,email_normalized,display_name) VALUES (?,?,?)', [id, email, 'Name ' + email.split('@')[0]]);
  for (const [w, owner, name] of [[ids.w1, ids.owner, 'Private Alpha'], [ids.w2, ids.invitee, 'Private Beta']]) db.execute('INSERT INTO workspaces(id,name,owner_account_id) VALUES (?,?,?)', [w, name, owner]);
  for (const [w, id, role] of [[ids.w1, ids.owner, 'owner'], [ids.w1, ids.admin, 'admin'], [ids.w1, ids.viewer, 'viewer'], [ids.w1, ids.editor, 'editor'], [ids.w2, ids.invitee, 'owner']])
    db.execute('INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES(?,?,?,CURRENT_TIMESTAMP)', [w, id, role]);
  const sent = [];
  const env = { DB: db, PUBLIC_ORIGIN: origin, GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'fake-unit-secret',
    INVITE_EMAIL_MODE: mode, ...(from ? { INVITE_EMAIL_FROM: from } : { INVITE_EMAIL_FROM: 'invites@favor.church' }) };
  if (binding === true) env.INVITE_EMAIL = { async send(message) { sent.push(message); } };
  else if (binding) env.INVITE_EMAIL = binding;
  if (mode === 'UNSET') delete env.INVITE_EMAIL_MODE;
  const tokens = {};
  for (const [id] of accounts) { const token = randomToken(); tokens[id] = token; db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_at) VALUES(?,?,?)', [await sha256(token), id, now() + 86400]); }
  const request = (method, path, actor, body, extra = {}) => new Request(origin + path, { method,
    headers: { ...(actor ? { cookie: SESSION_COOKIE + '=' + tokens[actor] } : {}), ...(method === 'GET' ? {} : { origin, 'content-type': 'application/json' }), ...extra },
    body: method === 'GET' || method === 'DELETE' || body === undefined ? undefined : JSON.stringify(body) });
  const call = (method, path, actor, body, extra) => handleRequest(request(method, path, actor, body, extra), env);
  const create = async (email, role = 'viewer', actor = ids.owner, w = ids.w1) => {
    const res = await call('POST', inv(w), actor, { email, role });
    assert.equal(res.status, 201); return res.json();
  };
  // The accept page: form post (or GET) with optional session and extra cookies.
  const accept = (actor, token, { method = 'POST', headers = {}, cookie = '' } = {}) => {
    const cookies = [actor ? SESSION_COOKIE + '=' + tokens[actor] : '', cookie].filter(Boolean).join('; ');
    return handleRequest(new Request(origin + '/invite/accept', { method,
      headers: { ...(cookies ? { cookie: cookies } : {}), ...(method === 'POST' ? { origin, 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
      body: method === 'POST' ? 'token=' + encodeURIComponent(token ?? '') : undefined }), env);
  };
  return { env, db, sent, tokens, request, call, create, accept };
}

function parse(message) {
  const [head, ...rest] = message.raw.split('\r\n\r\n');
  const body = Buffer.from(rest.join('').replace(/\r\n/g, ''), 'base64').toString('utf8');
  const header = name => head.split('\r\n').find(line => line.toLowerCase().startsWith(name.toLowerCase() + ':'))?.slice(name.length + 1).trim();
  return { head, body, subject: header('Subject'), from: header('From'), to: header('To') };
}
const decodeSubject = value => value.startsWith('=?UTF-8?B?') ? Buffer.from(value.slice(10, -2), 'base64').toString('utf8') : value;
const row = (f, sql, ...args) => f.db.connection.prepare(sql).get(...args);
const count = (f, sql, ...args) => row(f, 'SELECT COUNT(*) AS n FROM (' + sql + ')', ...args).n;
const deliveries = f => f.db.connection.prepare('SELECT kind,delivery FROM invitation_sends ORDER BY rowid').all().map(r => ({ ...r }));

test('create emails the accept link through the INVITE_EMAIL binding and still returns the one-time token', async () => {
  const f = await fixture();
  try {
    const j = await f.create('New.Person@example.test', 'editor');
    assert.equal(j.email.status, 'sent');
    assert.equal(j.accept_url, origin + '/invite/' + j.token);
    assert.equal(f.sent.length, 1);
    const message = f.sent[0], mail = parse(message);
    assert.equal(message.to, 'new.person@example.test');
    assert.equal(message.from, 'invites@favor.church');
    assert.equal(mail.to, 'new.person@example.test');
    assert.equal(mail.from, 'Sermon Bank <invites@favor.church>');
    assert.equal(decodeSubject(mail.subject), 'You are invited to Private Alpha on Sermon Bank');
    assert.ok(mail.body.includes(j.accept_url), 'body carries the accept URL');
    assert.ok(mail.body.includes('an Editor'));
    assert.deepEqual(deliveries(f), [{ kind: 'create', delivery: 'sent' }]);
  } finally { f.db.close(); }
});

test('mode off, unset or unrecognised sends nothing and the code path still works', async () => {
  for (const mode of ['off', 'UNSET', '', 'ON', 'true', 'staff']) {
    const f = await fixture({ mode });
    try {
      const j = await f.create('someone@favor.church');
      assert.equal(f.sent.length, 0, String(mode));
      assert.deepEqual(j.email, { status: 'disabled' });
      assert.match(j.token, /^[A-Za-z0-9_-]{43}$/);
      assert.deepEqual(deliveries(f), [{ kind: 'create', delivery: 'off' }]);
    } finally { f.db.close(); }
  }
});

test('staff_only suppresses every recipient outside favor.church', async () => {
  const f = await fixture({ mode: 'staff_only' });
  try {
    assert.equal((await f.create('pastor@favor.church')).email.status, 'sent');
    assert.equal(f.sent.length, 1);
    for (const email of ['pastor@gmail.com', 'x@favor.church.evil.test', 'x@evil-favor.church', 'x@mail.favor.church', 'x@FAVOR.CHURCH.example.test']) {
      const j = await f.create(email);
      assert.equal(j.email.status, 'suppressed', email);
      assert.match(j.token, /^[A-Za-z0-9_-]{43}$/);
    }
    assert.equal(f.sent.length, 1, 'nothing else was sent');
    // Upper-case staff domain is normalised by parseEmail and counts as staff.
    assert.equal((await f.create('Boss@FAVOR.church')).email.status, 'sent');
    assert.equal(f.sent.at(-1).to, 'boss@favor.church');
  } finally { f.db.close(); }
});

test('on mode refuses recipients that are not a plain mailbox, and a sender off favor.church', async () => {
  const f = await fixture({ mode: 'on' });
  try {
    const j = await f.create('a,b@example.test');
    assert.equal(j.email.status, 'suppressed');
    assert.equal(f.sent.length, 0);
  } finally { f.db.close(); }
  const g = await fixture({ mode: 'on', from: 'attacker@evil.test' });
  try {
    assert.equal((await g.create('someone@example.test')).email.status, 'failed');
    assert.equal(g.sent.length, 0);
  } finally { g.db.close(); }
});

test('delivery failure or a missing binding still creates the invite and never leaks the error', async () => {
  const boom = { async send() { throw new Error('boom owner@example.test SECRET-SMTP'); } };
  for (const binding of [false, boom]) {
    const f = await fixture({ mode: 'on', binding });
    try {
      const res = await f.call('POST', inv(), ids.owner, { email: 'someone@example.test', role: 'viewer' });
      assert.equal(res.status, 201);
      const text = await res.text();
      assert.ok(!/boom|SECRET/.test(text));
      assert.equal(JSON.parse(text).email.status, 'failed');
      assert.deepEqual(deliveries(f), [{ kind: 'create', delivery: 'failed' }]);
      assert.equal(count(f, 'SELECT 1 FROM workspace_invitations'), 1);
    } finally { f.db.close(); }
  }
});

test('workspace names cannot inject headers and non-ASCII subjects are encoded', async () => {
  const f = await fixture();
  try {
    f.db.execute('UPDATE workspaces SET name=? WHERE id=?', ['Alpha\r\nBcc: evil@example.test', ids.w1]);
    await f.create('one@example.test');
    const first = parse(f.sent[0]);
    assert.ok(!first.head.split('\r\n').some(line => /^bcc:/i.test(line)));
    assert.equal(decodeSubject(first.subject), 'You are invited to Alpha Bcc: evil@example.test on Sermon Bank');
    f.db.execute('UPDATE workspaces SET name=? WHERE id=?', ['Église de Café', ids.w1]);
    await f.create('two@example.test');
    const second = parse(f.sent[1]);
    assert.ok(second.subject.startsWith('=?UTF-8?B?'));
    assert.equal(decodeSubject(second.subject), 'You are invited to Église de Café on Sermon Bank');
    assert.ok(second.body.includes('Église de Café'));
  } finally { f.db.close(); }
});

test('a blank inviter name does not leave a leading space in the email', async () => {
  const f = await fixture();
  try {
    f.db.execute("UPDATE user_accounts SET display_name='   ' WHERE id=?", [ids.owner]);
    await f.create('one@example.test');
    assert.ok(parse(f.sent[0]).body.startsWith('Someone invited you to join "Private Alpha"'));
  } finally { f.db.close(); }
});

test('the 21st create-or-resend in 24 hours is refused, mixing creates and resends', async () => {
  const f = await fixture();
  try {
    const first = await f.create('first@example.test');
    let latest = first.token;
    for (let i = 1; i < 10; i++) await f.create('u' + i + '@example.test'); // 10 creates in total
    for (let i = 0; i < 10; i++) { // 10 resends make 20
      const res = await f.call('POST', inv(ids.w1, '/' + first.invitation_id + '/resend'), ids.owner);
      assert.equal(res.status, 200, 'resend ' + i);
      latest = (await res.json()).token;
    }
    assert.equal(count(f, 'SELECT 1 FROM invitation_sends'), 20);
    assert.equal(f.sent.length, 20);
    const create = await f.call('POST', inv(), ids.owner, { email: 'late@example.test', role: 'viewer' });
    assert.equal(create.status, 429);
    assert.equal((await create.json()).error, 'invite_limit_reached');
    const resend = await f.call('POST', inv(ids.w1, '/' + first.invitation_id + '/resend'), ids.owner);
    assert.equal(resend.status, 429);
    assert.equal((await resend.json()).error, 'invite_limit_reached');
    // Refusals change nothing: no row, no email, the last token still the live one.
    assert.equal(count(f, 'SELECT 1 FROM workspace_invitations'), 10);
    assert.equal(count(f, 'SELECT 1 FROM invitation_sends'), 20);
    assert.equal(f.sent.length, 20);
    assert.equal(row(f, 'SELECT token_hash FROM workspace_invitations WHERE id=?', first.invitation_id).token_hash, await sha256(latest));
    // Another workspace has its own allowance.
    assert.equal((await f.create('x@example.test', 'viewer', ids.invitee, ids.w2)).role, 'viewer');
    // Sends older than 24 hours stop counting.
    f.db.execute("UPDATE invitation_sends SET created_at=datetime('now','-2 days') WHERE workspace_id=?", [ids.w1]);
    assert.equal((await f.call('POST', inv(), ids.owner, { email: 'late@example.test', role: 'viewer' })).status, 201);
  } finally { f.db.close(); }
});

test('resend makes the old token invalid on both paths and restarts the 7-day expiry', async () => {
  const f = await fixture();
  try {
    const first = await f.create('invitee@example.test', 'viewer');
    f.db.execute('UPDATE workspace_invitations SET expires_at=? WHERE id=?', [now() + 60, first.invitation_id]);
    const res = await f.call('POST', inv(ids.w1, '/' + first.invitation_id + '/resend'), ids.owner);
    assert.equal(res.status, 200);
    const second = await res.json();
    assert.notEqual(second.token, first.token);
    assert.equal(second.email.status, 'sent');
    assert.equal(second.accept_url, origin + '/invite/' + second.token);
    assert.ok(row(f, 'SELECT expires_at FROM workspace_invitations WHERE id=?', first.invitation_id).expires_at > now() + 6 * 86400);
    assert.deepEqual(deliveries(f), [{ kind: 'create', delivery: 'sent' }, { kind: 'resend', delivery: 'sent' }]);
    assert.ok(parse(f.sent[1]).body.includes(second.accept_url));
    // Old token: refused by code and by link.
    assert.equal((await f.call('POST', '/api/invitations/accept', ids.invitee, { token: first.token })).status, 404);
    const oldLink = await f.accept(ids.invitee, first.token);
    assert.equal(oldLink.status, 404);
    assert.equal(count(f, "SELECT 1 FROM workspace_memberships WHERE account_id='" + ids.invitee + "' AND workspace_id='" + ids.w1 + "'"), 0);
    // New token works by link.
    const ok = await f.accept(ids.invitee, second.token);
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get('location'), '/');
    assert.equal(row(f, 'SELECT role FROM workspace_memberships WHERE account_id=? AND workspace_id=?', ids.invitee, ids.w1).role, 'viewer');
    assert.equal(row(f, "SELECT COUNT(*) AS n FROM audit_events WHERE action='invitation.resend'").n, 1);
  } finally { f.db.close(); }
});

test('expired invites cannot be accepted by code or link, but can be resent; the 7-day expiry applies to both paths', async () => {
  const f = await fixture();
  try {
    const first = await f.create('invitee@example.test', 'editor');
    assert.ok(Math.abs(row(f, 'SELECT expires_at FROM workspace_invitations WHERE id=?', first.invitation_id).expires_at - (now() + 7 * 86400)) < 5);
    f.db.execute('UPDATE workspace_invitations SET expires_at=? WHERE id=?', [now() - 1, first.invitation_id]);
    assert.equal((await f.call('POST', '/api/invitations/accept', ids.invitee, { token: first.token })).status, 404);
    assert.equal((await f.accept(ids.invitee, first.token)).status, 404);
    const listed = await (await f.call('GET', inv(), ids.owner)).json();
    assert.equal(listed.invitations[0].expired, true);
    const resent = await (await f.call('POST', inv(ids.w1, '/' + first.invitation_id + '/resend'), ids.owner)).json();
    assert.equal((await f.accept(ids.invitee, resent.token)).status, 303);
  } finally { f.db.close(); }
});

test('revoked invites cannot be accepted by code or link, resent or revoked again', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test');
    const revoked = await f.call('DELETE', inv(ids.w1, '/' + j.invitation_id), ids.owner);
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), { invitation_id: j.invitation_id, revoked: true });
    assert.equal((await f.call('POST', '/api/invitations/accept', ids.invitee, { token: j.token })).status, 404);
    assert.equal((await f.accept(ids.invitee, j.token)).status, 404);
    assert.equal((await f.call('POST', inv(ids.w1, '/' + j.invitation_id + '/resend'), ids.owner)).status, 409);
    const again = await f.call('DELETE', inv(ids.w1, '/' + j.invitation_id), ids.owner);
    assert.equal(again.status, 200, 'revoking twice succeeds');
    assert.deepEqual(await again.json(), { invitation_id: j.invitation_id, revoked: true });
    assert.equal((await f.call('DELETE', inv(ids.w1, '/' + j.invitation_id), ids.admin)).status, 200);
    assert.equal(row(f, "SELECT COUNT(*) AS n FROM audit_events WHERE action='invitation.revoke' AND target_id=?", j.invitation_id).n, 1, 'no second audit row');
    assert.equal((await (await f.call('GET', inv(), ids.owner)).json()).invitations.length, 0);
    // Accepted invites are not pending either.
    const k = await f.create('invitee@example.test');
    assert.equal((await f.call('POST', '/api/invitations/accept', ids.invitee, { token: k.token })).status, 200);
    assert.equal((await f.call('DELETE', inv(ids.w1, '/' + k.invitation_id), ids.owner)).status, 409);
    assert.equal((await f.call('POST', inv(ids.w1, '/' + k.invitation_id + '/resend'), ids.owner)).status, 409);
  } finally { f.db.close(); }
});

test('resend refuses an address that already has access', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test');
    f.db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES(?,?,'viewer',CURRENT_TIMESTAMP)", [ids.w1, ids.invitee]);
    const res = await f.call('POST', inv(ids.w1, '/' + j.invitation_id + '/resend'), ids.owner);
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'member_exists');
    assert.equal(f.sent.length, 1);
  } finally { f.db.close(); }
});

test('POST /invitations/:id/revoke revokes, is idempotent, is role-checked and workspace-scoped; other methods do not revoke', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test', 'editor');
    const adminInvite = await f.create('a@example.test', 'admin');
    const path = id => inv(ids.w1, '/' + id + '/revoke');
    assert.equal((await f.call('POST', path(j.invitation_id), ids.viewer)).status, 403);
    assert.equal((await f.call('POST', path(adminInvite.invitation_id), ids.admin)).status, 403);
    assert.equal((await f.call('POST', inv(ids.w2, '/' + j.invitation_id + '/revoke'), ids.invitee)).status, 404, 'another workspace cannot see it');
    assert.equal((await f.call('GET', path(j.invitation_id), ids.owner)).status, 404);
    assert.ok((await f.call('PUT', path(j.invitation_id), ids.owner)).status >= 400);
    assert.equal(row(f, 'SELECT revoked_at FROM workspace_invitations WHERE id=?', j.invitation_id).revoked_at, null);
    const res = await f.call('POST', path(j.invitation_id), ids.owner);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { invitation_id: j.invitation_id, revoked: true });
    assert.equal((await f.accept(ids.invitee, j.token)).status, 404);
    assert.equal((await f.call('POST', '/api/invitations/accept', ids.invitee, { token: j.token })).status, 404);
    assert.equal((await f.call('POST', path(j.invitation_id), ids.admin)).status, 200, 'revoking twice succeeds');
    assert.equal(row(f, "SELECT COUNT(*) AS n FROM audit_events WHERE action='invitation.revoke' AND target_id=?", j.invitation_id).n, 1);
    assert.equal((await f.call('POST', path(adminInvite.invitation_id), ids.owner)).status, 200);
    assert.equal((await f.call('POST', path('not-a-uuid'), ids.owner)).status, 404);
    assert.equal((await f.call('POST', path(crypto.randomUUID()), ids.owner)).status, 404);
  } finally { f.db.close(); }
});

test('Editors and Viewers get 403 on list, resend and revoke; Admins cannot touch admin invites', async () => {
  const f = await fixture();
  try {
    const adminInvite = await f.create('a@example.test', 'admin');
    const editorInvite = await f.create('e@example.test', 'editor');
    for (const actor of [ids.editor, ids.viewer]) {
      assert.equal((await f.call('GET', inv(), actor)).status, 403);
      assert.equal((await f.call('POST', inv(ids.w1, '/' + editorInvite.invitation_id + '/resend'), actor)).status, 403);
      assert.equal((await f.call('DELETE', inv(ids.w1, '/' + editorInvite.invitation_id), actor)).status, 403);
    }
    assert.equal(count(f, 'SELECT 1 FROM invitation_sends'), 2);
    assert.equal((await f.call('GET', inv(), ids.admin)).status, 200);
    assert.equal((await f.call('POST', inv(ids.w1, '/' + adminInvite.invitation_id + '/resend'), ids.admin)).status, 403);
    assert.equal((await f.call('DELETE', inv(ids.w1, '/' + adminInvite.invitation_id), ids.admin)).status, 403);
    assert.equal(row(f, 'SELECT revoked_at FROM workspace_invitations WHERE id=?', adminInvite.invitation_id).revoked_at, null);
    assert.equal(count(f, 'SELECT 1 FROM invitation_sends'), 2);
    assert.equal((await f.call('POST', inv(ids.w1, '/' + editorInvite.invitation_id + '/resend'), ids.admin)).status, 200);
    assert.equal((await f.call('DELETE', inv(ids.w1, '/' + editorInvite.invitation_id), ids.admin)).status, 200);
    assert.equal((await f.call('POST', inv(ids.w1, '/' + adminInvite.invitation_id + '/resend'), ids.owner)).status, 200);
    assert.equal((await f.call('DELETE', inv(ids.w1, '/' + adminInvite.invitation_id), ids.owner)).status, 200);
  } finally { f.db.close(); }
});

test('invitation routes are workspace-scoped, same-origin only and need a session', async () => {
  const f = await fixture();
  try {
    const j = await f.create('a@example.test');
    const resend = inv(ids.w1, '/' + j.invitation_id + '/resend');
    assert.equal((await f.call('GET', inv(), ids.invitee)).status, 404, 'non-member');
    assert.equal((await f.call('POST', inv(ids.w2, '/' + j.invitation_id + '/resend'), ids.invitee)).status, 404, 'other workspace');
    assert.equal((await f.call('DELETE', inv(ids.w2, '/' + j.invitation_id), ids.invitee)).status, 404, 'other workspace');
    assert.equal((await f.call('POST', inv(ids.w1, '/not-a-uuid/resend'), ids.owner)).status, 404);
    assert.equal((await f.call('POST', inv(ids.w1, '/' + ids.owner + '/resend'), ids.owner)).status, 404);
    assert.equal((await f.call('POST', resend, ids.owner, undefined, { origin: 'https://evil.example.test' })).status, 403);
    assert.equal((await f.call('DELETE', inv(ids.w1, '/' + j.invitation_id), ids.owner, undefined, { origin: 'https://evil.example.test' })).status, 403);
    assert.equal((await f.call('POST', resend, null)).status, 401);
    assert.equal((await f.call('GET', inv(), null)).status, 401);
    assert.equal((await f.call('PATCH', '/api/workspaces/' + ids.w1 + '/members/' + ids.viewer + '/resend', ids.owner, { revoke: true })).status, 404);
    assert.equal(count(f, 'SELECT 1 FROM invitation_sends'), 1);
  } finally { f.db.close(); }
});

test('the pending list shows delivery state but never a token or hash', async () => {
  const f = await fixture({ mode: 'staff_only' });
  try {
    const a = await f.create('a@favor.church', 'editor');
    const b = await f.create('b@example.test', 'viewer');
    await f.call('POST', inv(ids.w1, '/' + b.invitation_id + '/resend'), ids.owner);
    const accepted = await f.create('invitee@example.test');
    await f.call('POST', '/api/invitations/accept', ids.invitee, { token: accepted.token });
    const res = await f.call('GET', inv(), ids.admin);
    const text = await res.text();
    for (const secret of [a.token, b.token, accepted.token, await sha256(a.token)]) assert.ok(!text.includes(secret));
    assert.ok(!/token/.test(text));
    const { invitations } = JSON.parse(text);
    assert.equal(invitations.length, 2, 'accepted invites are not pending');
    const byEmail = Object.fromEntries(invitations.map(i => [i.email, i]));
    assert.equal(byEmail['a@favor.church'].email_status, 'sent');
    assert.equal(byEmail['a@favor.church'].send_count, 1);
    assert.equal(byEmail['b@example.test'].email_status, 'suppressed');
    assert.equal(byEmail['b@example.test'].send_count, 2);
    assert.equal(byEmail['b@example.test'].expired, false);
    assert.equal(byEmail['b@example.test'].invited_by, 'Name owner');
    assert.equal(byEmail['b@example.test'].can_manage, true);
    const asOwner = await (await f.call('POST', inv(), ids.owner, { email: 'c@example.test', role: 'admin' })).json();
    const adminView = await (await f.call('GET', inv(), ids.admin)).json();
    assert.equal(adminView.invitations.find(i => i.id === asOwner.invitation_id).can_manage, false);
  } finally { f.db.close(); }
});

test('GET /invite/<token> parks the token and redirects, whatever the token; /invite is one generic page', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test');
    const get = (path, { actor, cookie } = {}) => handleRequest(new Request(origin + path, { headers: { ...(actor || cookie ? { cookie: [actor ? SESSION_COOKIE + '=' + f.tokens[actor] : '', cookie ?? ''].filter(Boolean).join('; ') } : {}) } }), f.env);
    const unknown = randomToken();
    const real = await get('/invite/' + j.token), bogus = await get('/invite/' + unknown);
    const shape = (r, t) => [r.status, r.headers.get('location'), r.headers.get('set-cookie').replace(t, 'T'), r.headers.get('cache-control'), r.headers.get('referrer-policy')];
    assert.deepEqual(shape(real, j.token), shape(bogus, unknown));
    assert.deepEqual(shape(real, j.token), [303, '/invite', '__Host-sb_invite=T; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=Lax', 'no-store, private', 'no-referrer']);
    assert.equal(await real.text(), '');
    // A malformed token parks nothing.
    for (const junk of ['short', 'x'.repeat(44), 'a%20b']) {
      const res = await get('/invite/' + junk);
      assert.equal(res.status, 303, junk);
      assert.equal(res.headers.get('location'), '/invite');
      assert.equal(res.headers.get('set-cookie'), null);
    }
    // /invite is the same page for a parked valid token, a parked unknown token and no token at all (no code field once parked).
    const pages = [];
    for (const cookie of ['__Host-sb_invite=' + j.token, '__Host-sb_invite=' + unknown]) pages.push(await (await get('/invite', { cookie })).text());
    assert.equal(pages[0], pages[1]);
    assert.ok(!pages[0].includes(j.token));
    assert.ok(!pages[0].includes('name="token"'));
    const bare = await get('/invite');
    assert.equal(bare.status, 200);
    assert.ok((await bare.text()).includes('name="token"'), 'no parked token: paste-a-code field');
    const first = await get('/invite', { cookie: '__Host-sb_invite=' + j.token });
    assert.equal(first.headers.get('set-cookie'), null);
    assert.equal(first.headers.get('cache-control'), 'no-store, private');
    assert.match(first.headers.get('content-type'), /^text\/html/);
    const csp = first.headers.get('content-security-policy');
    assert.ok(!/script/.test(csp) && !pages[0].includes('<script'), 'no scripts at all');
    assert.match(csp, /form-action 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.ok(pages[0].includes('Continue with Google'));
    const signedIn = await (await get('/invite', { actor: ids.invitee, cookie: '__Host-sb_invite=' + j.token })).text();
    assert.ok(signedIn.includes('Accept invitation'));
    assert.ok(!signedIn.includes(j.token));
    // /invite/accept stays a page too, and other methods on a token path are not routed.
    assert.equal((await get('/invite/accept')).status, 200);
    const post = await handleRequest(new Request(origin + '/invite/' + j.token, { method: 'POST', headers: { origin } }), f.env);
    assert.equal(post.status, 404);
  } finally { f.db.close(); }
});

test('signed in as the wrong account, the page says so with the invited address masked, and nothing is accepted', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test', 'viewer');
    const wrong = await f.accept(ids.viewer, j.token);
    assert.equal(wrong.status, 403);
    const text = await wrong.text();
    assert.ok(text.includes('i***@e***.test'), text);
    assert.ok(!text.includes('invitee@example.test') && !text.includes(j.token));
    assert.ok(/not the Google account you are signed in with/.test(text));
    // The token stays parked so the right account can resume.
    assert.equal(wrong.headers.get('set-cookie'), null);
    assert.equal(row(f, 'SELECT accepted_at FROM workspace_invitations WHERE id=?', j.invitation_id).accepted_at, null);
    // Other failures stay generic and never show an address, even for the wrong account.
    for (const sql of ["UPDATE workspace_invitations SET revoked_at=CURRENT_TIMESTAMP", 'UPDATE workspace_invitations SET expires_at=1']) {
      f.db.execute(sql);
      const gone = await f.accept(ids.viewer, j.token);
      assert.equal(gone.status, 404);
      const goneText = await gone.text();
      assert.ok(!/\*\*\*/.test(goneText) && !goneText.includes('different'), 'generic');
      f.db.execute('UPDATE workspace_invitations SET revoked_at=NULL, expires_at=?', [now() + 3600]);
    }
    // The code path still answers 404 for the wrong account.
    assert.equal((await f.call('POST', '/api/invitations/accept', ids.viewer, { token: j.token })).status, 404);
    // A signed-out visitor never gets this message.
    const out = await f.accept(null, j.token);
    assert.equal(out.status, 303);
  } finally { f.db.close(); }
});

test('GET /invite shows a signed-in invitee the workspace and role, and nobody else', async () => {
  const f = await fixture();
  try {
    f.db.execute("UPDATE workspaces SET name=? WHERE id=?", ['Grace <b>&"Chapel"</b>', ids.w1]);
    const j = await f.create('invitee@example.test', 'editor');
    const get = (actor, token) => handleRequest(new Request(origin + '/invite', { headers: { cookie: [actor ? SESSION_COOKIE + '=' + f.tokens[actor] : '', token ? '__Host-sb_invite=' + token : ''].filter(Boolean).join('; ') } }), f.env);
    const mine = await get(ids.invitee, j.token), text = await mine.text();
    assert.equal(mine.status, 200);
    assert.ok(text.includes('invited to join <strong>Grace &#60;b&#62;&#38;&#34;Chapel&#34;&#60;/b&#62;</strong> as Editor.'), text);
    assert.ok(!text.includes('<b>') && !text.includes(j.token));
    assert.ok(text.includes('Accept invitation'));
    // A signed-out visitor learns nothing about the token.
    const out = await (await get(null, j.token)).text();
    assert.ok(!out.includes('Chapel') && !out.includes('Editor'));
    // Another signed-in account gets the wrong-account page, not the workspace.
    const wrong = await get(ids.viewer, j.token), wrongText = await wrong.text();
    assert.equal(wrong.status, 403);
    assert.ok(wrongText.includes('i***@e***.test') && !wrongText.includes('Chapel') && !wrongText.includes('Editor'));
    assert.equal(wrong.headers.get('set-cookie'), null);
    // Dead tokens (unknown, revoked, expired, replaced) get the generic page and the cookie is cleared.
    const dead = [randomToken()];
    f.db.execute('UPDATE workspace_invitations SET revoked_at=CURRENT_TIMESTAMP');
    dead.push(j.token);
    for (const token of dead) {
      const res = await get(ids.invitee, token), body = await res.text();
      assert.equal(res.status, 404);
      assert.match(res.headers.get('set-cookie'), /__Host-sb_invite=; .*Max-Age=0/);
      assert.ok(body.includes('cannot be used') && !body.includes('Chapel'));
    }
    f.db.execute('UPDATE workspace_invitations SET revoked_at=NULL, expires_at=1');
    assert.equal((await get(ids.invitee, j.token)).status, 404, 'expired');
    f.db.execute('UPDATE workspace_invitations SET expires_at=?', [now() + 3600]);
    const fresh = await (await f.call('POST', inv(ids.w1, '/' + j.invitation_id + '/resend'), ids.owner)).json();
    assert.equal((await get(ids.invitee, j.token)).status, 404, 'replaced token');
    assert.equal((await get(ids.invitee, fresh.token)).status, 200);
  } finally { f.db.close(); }
});

test('the wrong-account page escapes a crafted invited address', async () => {
  const f = await fixture();
  try {
    const crafted = 'a@e.com><svg/onload=alert(1)>';
    const res = await f.call('POST', inv(), ids.owner, { email: crafted, role: 'viewer' });
    // Whether the address is accepted or refused, nothing unescaped may reach a page.
    let token = res.status === 201 ? (await res.json()).token : null;
    if (!token) {
      token = randomToken();
      f.db.execute('INSERT INTO workspace_invitations(id,workspace_id,email_normalized,invited_role,token_hash,invited_by_account_id,expires_at) VALUES (?,?,?,?,?,?,?)',
        [crypto.randomUUID(), ids.w1, crafted, 'viewer', await sha256(token), ids.owner, now() + 3600]);
    }
    for (const page of [await f.accept(ids.viewer, token), await handleRequest(new Request(origin + '/invite', { headers: { cookie: SESSION_COOKIE + '=' + f.tokens[ids.viewer] + '; __Host-sb_invite=' + token } }), f.env)]) {
      const text = await page.text();
      assert.equal(page.status, 403);
      assert.ok(text.includes('not the Google account you are signed in with'));
      assert.ok(!text.includes('<svg') && !text.includes('onload=alert(1)>'), text);
      assert.ok(text.includes('&#60;svg'), 'the markup is shown as text');
    }
  } finally { f.db.close(); }
});

test('POST /invite/accept refuses cross-origin and origin-less posts without changing anything', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test');
    for (const headers of [{ origin: 'https://evil.example.test' }, { origin: 'null' }, { origin: origin, 'sec-fetch-site': 'cross-site' }]) {
      const res = await f.accept(ids.invitee, j.token, { headers });
      assert.equal(res.status, 403, JSON.stringify(headers));
      assert.equal(res.headers.get('set-cookie'), null);
    }
    const noOrigin = await handleRequest(new Request(origin + '/invite/accept', { method: 'POST', headers: { cookie: SESSION_COOKIE + '=' + f.tokens[ids.invitee], 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' + j.token }), f.env);
    assert.equal(noOrigin.status, 403);
    const signedOut = await handleRequest(new Request(origin + '/invite/accept', { method: 'POST', headers: { origin: 'https://evil.example.test', 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' + j.token }), f.env);
    assert.equal(signedOut.status, 403);
    assert.equal(signedOut.headers.get('set-cookie'), null);
    assert.equal(row(f, 'SELECT accepted_at FROM workspace_invitations WHERE id=?', j.invitation_id).accepted_at, null);
    assert.equal(count(f, "SELECT 1 FROM workspace_memberships WHERE account_id='" + ids.invitee + "' AND workspace_id='" + ids.w1 + "'"), 0);
  } finally { f.db.close(); }
});

test('a signed-out post cannot tell a real token from an unknown one', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test');
    const real = await f.accept(null, j.token), unknown = await f.accept(null, randomToken());
    const shape = r => [r.status, r.headers.get('location'), (r.headers.get('set-cookie') ?? '').replace(/=[^;]+/, '=X')];
    assert.deepEqual(shape(real), shape(unknown));
    assert.deepEqual(shape(real), [303, '/auth/google/start', '__Host-sb_invite=X; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=Lax']);
    const malformed = await f.accept(null, 'short');
    assert.equal(malformed.status, 400);
    assert.equal(malformed.headers.get('set-cookie'), null);
    assert.equal(count(f, 'SELECT 1 FROM auth_sessions WHERE account_id IS NULL'), 0);
    assert.equal(row(f, 'SELECT accepted_at FROM workspace_invitations WHERE id=?', j.invitation_id).accepted_at, null);
  } finally { f.db.close(); }
});

test('signed in: the right account joins by link once, every other unusable case is one generic page', async () => {
  const f = await fixture();
  try {
    const j = await f.create('invitee@example.test', 'viewer');
    const unknown = await (await f.accept(ids.viewer, randomToken())).text();
    const wrong = await f.accept(ids.viewer, j.token);
    assert.equal(wrong.status, 403, 'a real token for another account gets the wrong-account page');
    assert.equal(row(f, 'SELECT accepted_at FROM workspace_invitations WHERE id=?', j.invitation_id).accepted_at, null);
    const ok = await f.accept(ids.invitee, j.token);
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get('location'), '/');
    assert.match(ok.headers.get('set-cookie'), /__Host-sb_invite=; .*Max-Age=0/);
    assert.equal(row(f, 'SELECT role FROM workspace_memberships WHERE account_id=? AND workspace_id=?', ids.invitee, ids.w1).role, 'viewer');
    const replay = await f.accept(ids.invitee, j.token);
    assert.equal(replay.status, 404, 'a used link is just unavailable');
    assert.equal(await replay.text(), unknown);
    // A second pending invite for someone who already has access sends them on to the app and stays unused.
    const second = f.db.execute("INSERT INTO workspace_invitations(id,workspace_id,email_normalized,invited_role,token_hash,invited_by_account_id,expires_at) VALUES('i-second',?,'invitee@example.test','editor',?,?,?)", [ids.w1, await sha256('s'.repeat(43)), ids.owner, now() + 3600]);
    assert.equal(second.changes, 1);
    const member = await f.accept(ids.invitee, 's'.repeat(43));
    assert.equal(member.status, 303);
    assert.equal(member.headers.get('location'), '/');
    assert.equal(row(f, "SELECT accepted_at FROM workspace_invitations WHERE id='i-second'").accepted_at, null);
    assert.equal(row(f, 'SELECT role FROM workspace_memberships WHERE account_id=? AND workspace_id=?', ids.invitee, ids.w1).role, 'viewer');
    assert.equal(count(f, "SELECT 1 FROM audit_events WHERE action='invitation.accept'"), 1);
    const again = await f.accept(ids.owner, j.token);
    assert.equal(again.status, 404);
    assert.equal(await again.text(), unknown);
  } finally { f.db.close(); }
});

test('the link survives Google sign-in through a parked cookie, and sign-in without one still lands on /', async () => {
  const f = await fixture(); const originalFetch = globalThis.fetch;
  try {
    const j = await f.create('invitee@example.test', 'viewer');
    const parked = (await f.accept(null, j.token)).headers.get('set-cookie').match(/__Host-sb_invite=([^;]+)/)[1];
    assert.equal(parked, j.token);
    const callback = await googleCallback(f, { sub: 'invitee-google-subject', email: 'invitee@example.test' });
    const withCookie = new Request(callback.url, { headers: { cookie: callback.headers.get('cookie') + '; __Host-sb_invite=' + parked } });
    const done = await handleRequest(withCookie, f.env);
    assert.equal(done.status, 303);
    assert.equal(done.headers.get('location'), '/invite');
    const session = done.headers.get('set-cookie').match(/__Host-sb_session=([^;]+)/)[1];
    const cookies = SESSION_COOKIE + '=' + session + '; __Host-sb_invite=' + parked;
    const pageRes = await handleRequest(new Request(origin + '/invite', { headers: { cookie: cookies } }), f.env);
    const text = await pageRes.text();
    assert.ok(text.includes('Accept invitation'));
    assert.ok(!text.includes('name="token"') && !text.includes(parked));
    const posted = await handleRequest(new Request(origin + '/invite/accept', { method: 'POST', headers: { cookie: cookies, origin, 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' }), f.env);
    assert.equal(posted.status, 303);
    assert.equal(posted.headers.get('location'), '/');
    assert.equal(row(f, 'SELECT role FROM workspace_memberships WHERE account_id=? AND workspace_id=?', ids.invitee, ids.w1).role, 'viewer');
    // A normal sign-in (no parked token) still goes to the app.
    const plain = await handleRequest(await googleCallback(f, { sub: 'owner-google-subject', email: 'owner@example.test' }), f.env);
    assert.equal(plain.headers.get('location'), '/');
    // A malformed parked cookie is ignored.
    const junk = await googleCallback(f, { sub: 'admin-google-subject', email: 'admin@example.test' });
    const junkDone = await handleRequest(new Request(junk.url, { headers: { cookie: junk.headers.get('cookie') + '; __Host-sb_invite=not-a-token' } }), f.env);
    assert.equal(junkDone.headers.get('location'), '/');
  } finally { globalThis.fetch = originalFetch; f.db.close(); }
});

test('tokens are never logged or stored raw, and the only places they appear are the response and the email', async () => {
  const f = await fixture();
  const lines = [];
  const saved = {}; for (const level of ['log', 'info', 'warn', 'error', 'debug']) { saved[level] = console[level]; console[level] = (...args) => lines.push(args.map(String).join(' ')); }
  const tokens = [];
  try {
    const a = await f.create('invitee@example.test'); tokens.push(a.token);
    const b = await (await f.call('POST', inv(ids.w1, '/' + a.invitation_id + '/resend'), ids.owner)).json(); tokens.push(b.token);
    const c = await f.create('other@example.test'); tokens.push(c.token);
    await f.call('DELETE', inv(ids.w1, '/' + c.invitation_id), ids.owner);
    await f.accept(ids.viewer, b.token); await f.accept(null, b.token); await f.accept(ids.invitee, a.token); await f.accept(ids.invitee, b.token);
    const listText = await (await f.call('GET', inv(), ids.owner)).text();
    const dump = JSON.stringify({ list: listText,
      invitations: f.db.query('SELECT * FROM workspace_invitations'), sends: f.db.query('SELECT * FROM invitation_sends'), audit: f.db.query('SELECT * FROM audit_events') });
    for (const token of tokens) {
      assert.ok(!dump.includes(token), 'stored or listed');
      assert.ok(!lines.join('\n').includes(token), 'logged');
    }
    const outside = f.sent.filter(m => tokens.some(t => m.raw.includes(t)));
    assert.equal(outside.length, 0, 'raw MIME is base64 encoded, so the token is not readable outside the decoded body');
    assert.equal(f.sent.filter(m => tokens.some(t => parse(m).body.includes(t))).length, 3);
  } finally { for (const level of Object.keys(saved)) console[level] = saved[level]; f.db.close(); }
});

test('database failures in list, resend and revoke return a generic 503', async () => {
  const f = await fixture();
  try {
    const j = await f.create('a@example.test');
    const boom = async () => { throw new Error('boom owner@example.test SELECT secret'); };
    const realBatch = f.db.batch.bind(f.db), realPrepare = f.db.prepare.bind(f.db);
    const cases = [['list', 'GET', inv(), 'select'], ['resend', 'POST', inv(ids.w1, '/' + j.invitation_id + '/resend'), 'batch'], ['revoke', 'DELETE', inv(ids.w1, '/' + j.invitation_id), 'batch']];
    for (const [name, method, path, mode] of cases) {
      f.db.batch = mode === 'batch' ? boom : realBatch;
      f.db.prepare = sql => { const stmt = realPrepare(sql); if (mode !== 'select' || !/FROM workspace_invitations i JOIN user_accounts/i.test(sql)) return stmt; return { bind: (...args) => ({ ...stmt.bind(...args), all: boom }) }; };
      const res = await f.call(method, path, ids.owner);
      assert.equal(res.status, 503, name);
      assert.ok(!/boom|owner@|SELECT/.test(await res.text()), name);
    }
  } finally { f.db.close(); }
});

test('migration 0015 counts invitations made before it toward the 24-hour limit', () => {
  const dir = new URL('../migrations/', import.meta.url);
  const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  const target = files.indexOf('0015_invitation_sends.sql');
  assert.ok(target > 0);
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON');
    for (const name of files.slice(0, target)) db.exec(readFileSync(new URL(name, dir), 'utf8'));
    db.exec("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES('o','o@example.test','O')");
    db.exec("INSERT INTO workspaces(id,name,owner_account_id) VALUES('w','W','o')");
    db.exec("INSERT INTO workspace_invitations(id,workspace_id,email_normalized,invited_role,token_hash,invited_by_account_id,expires_at,created_at) VALUES('i1','w','a@example.test','viewer','h1','o',1,CURRENT_TIMESTAMP),('i2','w','b@example.test','viewer','h2','o',1,datetime('now','-3 days'))");
    db.exec(readFileSync(new URL('0015_invitation_sends.sql', dir), 'utf8'));
    const sends = db.prepare('SELECT invitation_id, kind, delivery FROM invitation_sends ORDER BY invitation_id').all();
    assert.deepEqual(sends.map(s => ({ ...s })), [{ invitation_id: 'i1', kind: 'create', delivery: 'off' }, { invitation_id: 'i2', kind: 'create', delivery: 'off' }]);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM invitation_sends WHERE workspace_id='w' AND created_at > datetime('now','-1 day')").get().n, 1);
    assert.throws(() => db.exec("INSERT INTO invitation_sends(id,invitation_id,workspace_id,kind) VALUES('s','i1','w','bogus')"));
    assert.throws(() => db.exec("INSERT INTO invitation_sends(id,invitation_id,workspace_id,kind,delivery) VALUES('s','i1','w','create','bogus')"));
    db.exec("DELETE FROM workspace_invitations WHERE id='i1'");
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invitation_sends').get().n, 1, 'sends go with their invitation');
  } finally { db.close(); }
});

let signingKeys;
// Runs /auth/google/start then builds a signed fake id_token callback request for the given identity.
async function googleCallback(f,{sub,email}){
  const start=await handleRequest(f.request('GET','/auth/google/start'),f.env);
  assert.equal(start.status,303);
  const state=start.headers.get('set-cookie').match(/__Secure-sb_flow=([^;]+)/)?.[1];
  assert.ok(state);
  const login=f.db.connection.prepare('SELECT nonce FROM oauth_login_attempts').get();
  // One key pair per process: the app caches Google's JWKS at module level.
  signingKeys??=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  const keys=signingKeys;
  const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'fixture-key-2026',use:'sig',alg:'RS256'};
  const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const now=Math.floor(Date.now()/1000);
  const header=encode({alg:'RS256',typ:'JWT',kid:jwk.kid});
  const payload=encode({iss:'https://accounts.google.com',aud:f.env.GOOGLE_CLIENT_ID,iat:now,exp:now+3600,nonce:login.nonce,sub,email,email_verified:true,name:'Fixture'});
  const text=header+'.'+payload;
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(text));
  const idToken=text+'.'+Buffer.from(signature).toString('base64url');
  globalThis.fetch=async url=>{
    const value=String(url);
    if(value.includes('/token')) return new Response(JSON.stringify({id_token:idToken}),{status:200,headers:{'content-type':'application/json'}});
    if(value.includes('/certs')) return new Response(JSON.stringify({keys:[jwk]}),{status:200,headers:{'content-type':'application/json','cache-control':'max-age=60'}});
    throw Error('Unexpected network request');
  };
  return new Request(origin+'/auth/google/callback?code=fictional-code&state='+state,{headers:{cookie:'__Secure-sb_flow='+state}});
}

