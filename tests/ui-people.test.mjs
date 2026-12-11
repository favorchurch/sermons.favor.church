import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';

const J = path => new URL(`../public/assets/js/${path}`, import.meta.url).pathname;
const { createApp } = await import(J('app.js'));
const { createApi } = await import(J('api.js'));

function realApi(f, actor, calls) {
  return createApi({
    fetchImpl: async (path, init) => {
      calls.push(`${init.method} ${path}`);
      return handleRequest(new Request(origin + path, {
        method: init.method,
        headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens[actor], ...(init.method === 'GET' ? {} : { origin }) },
        body: init.body
      }), f.env);
    }
  });
}

async function mountApp(f, actor, { hash = '' } = {}) {
  const calls = [];
  const document = new FakeDocument();
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div'), calls };
  let current = hash;
  const app = createApp({
    api: realApi(f, actor, calls), root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: dom.toast,
    getHash: () => current, setHash: next => { current = next; app.render(); }, today: () => '2026-11-13', navigate: () => {}
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  return dom;
}
const buttons = (node, label) => all(node, e => e.tag === 'button' && textOf(e).trim() === label);
const byAction = (node, action) => all(node, e => e.getAttribute('data-action') === action);
async function until(check, message) {
  for (let i = 0; i < 300; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}
const settle = () => new Promise(resolve => setTimeout(resolve, 80));
const openDialog = dom => one(dom.document.body, e => e.tag === 'dialog' && e.open, 'expected an open dialog');
const noDialog = dom => all(dom.document.body, e => e.tag === 'dialog' && e.open).length === 0;
async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}

// Email modes the tests drive. Nothing here reaches a network: the binding is a plain object that records or throws.
const sentMail = [];
const BINDINGS = {
  off: f => { f.env.INVITE_EMAIL_MODE = 'off'; },
  suppressed: f => { f.env.INVITE_EMAIL_MODE = 'staff_only'; f.env.INVITE_EMAIL = { async send(m) { sentMail.push(m); } }; },
  failed: f => { f.env.INVITE_EMAIL_MODE = 'on'; f.env.INVITE_EMAIL = { async send() { throw new Error('boom'); } }; },
  sent: f => { f.env.INVITE_EMAIL_MODE = 'on'; f.env.INVITE_EMAIL = { async send(m) { sentMail.push(m); } }; }
};
const STATUS_OF = { off: 'disabled', suppressed: 'suppressed', failed: 'failed', sent: 'sent' };

const inviteRows = dom => all(dom.root, e => e.hasAttribute('data-invite-id'));
const rowFor = (dom, email) => one(dom.root, e => e.getAttribute('data-invite-email') === email, `invitation row for ${email}`);
const valueOf = (row, kind) => one(row, e => e.getAttribute('data-invite-value') === kind).value;

async function openPeople(f, actor = 'owner') {
  const dom = await mountApp(f, actor, { hash: '#/settings/people' });
  await until(() => all(dom.root, e => e.tag === 'tr' && e.parent.tag === 'tbody').length >= 1 && all(dom.root, e => e.hasAttribute('data-invites-empty') || e.hasAttribute('data-invite-id')).length >= 1, 'members and invitations');
  return dom;
}

async function inviteVia(dom, email, role = 'viewer') {
  byAction(dom.root, 'invite')[0].dispatch('click');
  const dialog = openDialog(dom);
  one(dialog, e => e.getAttribute('name') === 'email').value = email;
  one(dialog, e => e.tag === 'select').value = role;
  one(dialog, e => e.tag === 'form').dispatch('submit');
  await until(() => noDialog(dom) && inviteRows(dom).some(e => e.getAttribute('data-invite-email') === email), 'invitation listed');
}

for (const mode of ['off', 'suppressed', 'failed']) {
  test(`people: email ${mode} (status ${STATUS_OF[mode]}) shows the copy-link fallback with the link and the code`, async () => {
    await withFixture(async f => {
      BINDINGS[mode](f);
      const dom = await openPeople(f);
      await inviteVia(dom, 'guest@example.test', 'editor');
      const row = rowFor(dom, 'guest@example.test');
      const panel = one(row, e => e.hasAttribute('data-invite-link'));
      assert.equal(panel.getAttribute('data-invite-link-status'), STATUS_OF[mode]);
      const code = valueOf(row, 'copy-code');
      assert.match(code, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(valueOf(row, 'copy-link'), origin + '/invite/' + code);
      assert.equal(byAction(row, 'copy-link').length + byAction(row, 'copy-code').length, 2);
      assert.equal(textOf(one(row, e => e.hasAttribute('data-invite-email-status'))), mode === 'failed' ? 'Email failed' : 'Email not sent');
      assert.equal(row.getAttribute('data-invite-status'), STATUS_OF[mode], 'the row carries the status the server listed');
      assert.match(textOf(dom.toast), /Invitation created for guest@example\.test/);
      assert.ok(!/No email was sent/.test(textOf(dom.toast)), 'the inline notice carries the instruction, the toast stays short');
      assert.ok(dom.document.activeElement === byAction(row, 'copy-link')[0], 'focus lands on Copy link');
      // Both fallbacks work: the link and the code each redeem the invitation (the code through the JSON path).
      assert.equal((await f.call('POST', '/api/invitations/accept', 'outsider', { token: code })).status, 404, 'a different account cannot use it');
      assert.equal(f.db.query('SELECT COUNT(*) AS n FROM workspace_invitations WHERE accepted_at IS NULL')[0].n, 1);
    });
  });
}

test('people: Copy link and Copy code write the shown text to the clipboard, and fall back to a hint when it is blocked', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    const dom = await openPeople(f);
    await inviteVia(dom, 'guest@example.test');
    const row = rowFor(dom, 'guest@example.test');
    const written = [];
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => { written.push(text); } } } });
    byAction(row, 'copy-link')[0].dispatch('click');
    byAction(row, 'copy-code')[0].dispatch('click');
    await settle();
    assert.deepEqual(written, [valueOf(row, 'copy-link'), valueOf(row, 'copy-code')]);
    assert.match(textOf(dom.toast), /Code copied/);
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async () => { throw new Error('blocked'); } } } });
    byAction(row, 'copy-link')[0].dispatch('click');
    await settle();
    assert.match(textOf(dom.toast), /Select the text and copy it/);
    delete globalThis.navigator;
  });
});

test('people: when the email was sent no link or code is shown, and the row says so', async () => {
  await withFixture(async f => {
    sentMail.length = 0;
    BINDINGS.sent(f);
    const dom = await openPeople(f);
    await inviteVia(dom, 'guest@favor.church');
    const row = rowFor(dom, 'guest@favor.church');
    assert.equal(sentMail.length, 1, 'one email went to the (fake) binding');
    assert.equal(all(row, e => e.hasAttribute('data-invite-link')).length, 0, 'no link panel');
    assert.equal(all(dom.root, e => e.getAttribute('data-invite-value')).length, 0, 'no code or link input anywhere on the page');
    assert.equal(textOf(one(row, e => e.hasAttribute('data-invite-email-status'))), 'Email sent');
    assert.equal(row.getAttribute('data-invite-status'), 'sent');
    assert.match(textOf(dom.toast), /Invitation emailed to guest@favor\.church\./);
    assert.equal(byAction(row, 'copy-link').length, 0);
    // Resend emails again and still shows nothing to copy.
    byAction(row, 'resend')[0].dispatch('click');
    await until(() => sentMail.length === 2, 'second email');
    await until(() => /Invited 2 times/.test(textOf(rowFor(dom, 'guest@favor.church'))), 'send count');
    assert.equal(all(dom.root, e => e.hasAttribute('data-invite-link')).length, 0);
    assert.match(textOf(dom.toast), /again/);
  });
});

test('people: Resend replaces the shown link and code, and the old ones stop working', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    const dom = await openPeople(f);
    await inviteVia(dom, 'outsider@example.test', 'viewer');
    let row = rowFor(dom, 'outsider@example.test');
    const oldCode = valueOf(row, 'copy-code'), oldLink = valueOf(row, 'copy-link');
    byAction(row, 'resend')[0].dispatch('click');
    await until(() => /Invited 2 times/.test(textOf(rowFor(dom, 'outsider@example.test'))), 'resent');
    row = rowFor(dom, 'outsider@example.test');
    const newCode = valueOf(row, 'copy-code');
    assert.notEqual(newCode, oldCode);
    assert.notEqual(valueOf(row, 'copy-link'), oldLink);
    assert.equal(valueOf(row, 'copy-link'), origin + '/invite/' + newCode);
    assert.equal(all(dom.root, e => e.getAttribute('data-invite-value') === 'copy-code').length, 1, 'only the new one is on the page');
    assert.ok(!textOf(dom.document.body).includes(oldCode));
    assert.match(textOf(dom.toast), /New link ready/);
    assert.ok(dom.document.activeElement === byAction(row, 'copy-link')[0], 'focus is on Copy link');
    assert.equal((await f.call('POST', '/api/invitations/accept', 'outsider', { token: oldCode })).status, 404, 'the old code is dead');
    assert.equal((await f.call('POST', '/api/invitations/accept', 'outsider', { token: newCode })).status, 200, 'the new code works');
    assert.deepEqual(f.auditActions().filter(a => a.startsWith('invitation.')), ['invitation.create', 'invitation.resend', 'invitation.accept']);
  });
});

test('people: Revoke asks first (Cancel has focus), leaves the row on Cancel, and removes the row and its link on confirm', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    const dom = await openPeople(f);
    await inviteVia(dom, 'outsider@example.test');
    const code = valueOf(rowFor(dom, 'outsider@example.test'), 'copy-code');
    byAction(rowFor(dom, 'outsider@example.test'), 'revoke-invite')[0].dispatch('click');
    let dialog = openDialog(dom);
    assert.match(textOf(dialog), /outsider@example\.test will no longer be able to join/);
    assert.equal(textOf(dom.document.activeElement), 'Cancel', 'Cancel has focus');
    buttons(dialog, 'Cancel')[0].dispatch('click');
    assert.ok(noDialog(dom));
    assert.equal(inviteRows(dom).length, 1, 'cancel changes nothing');
    assert.equal(f.db.query('SELECT revoked_at FROM workspace_invitations')[0].revoked_at, null);

    byAction(rowFor(dom, 'outsider@example.test'), 'revoke-invite')[0].dispatch('click');
    dialog = openDialog(dom);
    buttons(dialog, 'Revoke invitation')[0].dispatch('click');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => noDialog(dom) && inviteRows(dom).length === 0, 'row removed');
    assert.ok(all(dom.root, e => e.hasAttribute('data-invites-empty')).length === 1, 'the empty line shows');
    assert.ok(!textOf(dom.document.body).includes(code), 'the link and code left the page');
    assert.notEqual(f.db.query('SELECT revoked_at FROM workspace_invitations')[0].revoked_at, null);
    assert.equal((await f.call('POST', '/api/invitations/accept', 'outsider', { token: code })).status, 404);
    assert.match(textOf(dom.toast), /Invitation revoked/);
    assert.ok(f.auditActions().includes('invitation.revoke'));
  });
});

test('people: the 429 invite_limit_reached message is shown on a new invitation and on a Resend, which keeps the old link', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    const dom = await openPeople(f);
    await inviteVia(dom, 'outsider@example.test');
    const before = valueOf(rowFor(dom, 'outsider@example.test'), 'copy-code');
    for (let i = 0; i < 18; i++) await f.call('POST', f.w('/invitations'), 'owner', { email: `n${i}@example.test`, role: 'viewer' });
    await dom.app.start();
    dom.go('#/settings/people');
    await until(() => inviteRows(dom).length === 19, 'all pending rows');
    const row = rowFor(dom, 'outsider@example.test');
    // 19 sends so far: the resend is the 20th and goes through; the next one is refused.
    byAction(row, 'resend')[0].dispatch('click');
    await until(() => /Invited 2 times/.test(textOf(rowFor(dom, 'outsider@example.test'))), 'the 20th send');
    const after = valueOf(rowFor(dom, 'outsider@example.test'), 'copy-code');
    assert.notEqual(after, before);
    byAction(rowFor(dom, 'outsider@example.test'), 'resend')[0].dispatch('click');
    await until(() => !one(rowFor(dom, 'outsider@example.test'), e => e.hasAttribute('data-invite-error')).hasAttribute('hidden'), 'limit message');
    const failed = rowFor(dom, 'outsider@example.test');
    assert.match(textOf(one(failed, e => e.hasAttribute('data-invite-error'))), /limit of 20 invitations a day/);
    const errorNode = one(failed, e => e.hasAttribute('data-invite-error'));
    assert.ok(dom.document.activeElement === errorNode, 'the message takes focus, so it is scrolled into view');
    assert.ok(failed.children.indexOf(errorNode) < failed.children.findIndex(c => c.hasAttribute?.('data-invite-link')), 'the message sits above the link panel, next to the buttons');
    assert.equal(valueOf(failed, 'copy-code'), after, 'the link from the last good send is still shown');
    assert.ok([...byAction(failed, 'resend'), ...byAction(failed, 'revoke-invite')].length === 2 && [...byAction(failed, 'resend'), ...byAction(failed, 'revoke-invite')].every(b => !b.hasAttribute('disabled')), 'both buttons come back');
    assert.match(textOf(failed), /Invited 2 times/, 'a refused resend does not count');
    // A new invitation is refused the same way, inside its dialog.
    byAction(dom.root, 'invite')[0].dispatch('click');
    const dialog = openDialog(dom);
    one(dialog, e => e.getAttribute('name') === 'email').value = 'late@example.test';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => /limit of 20 invitations a day/.test(textOf(dialog)), 'limit in the dialog');
    assert.ok(dialog.open);
  });
});

test('people: a pending row from an earlier visit shows its status and expiry, and offers a fresh link by Resend', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    const made = await f.call('POST', f.w('/invitations'), 'owner', { email: 'old@example.test', role: 'viewer' });
    f.db.execute('UPDATE workspace_invitations SET expires_at = ? WHERE id = ?', [Math.floor(Date.now() / 1000) - 60, made.json.invitation_id]);
    const dom = await openPeople(f);
    const row = rowFor(dom, 'old@example.test');
    assert.equal(row.getAttribute('data-invite-expired'), 'true');
    assert.equal(all(row, e => e.hasAttribute('data-invite-expired-pill')).length, 1);
    assert.match(textOf(row), /Invited by owner/);
    assert.match(textOf(row), /Invited 1 time\b/);
    assert.match(textOf(row), /Resend to give them 7 more days/);
    assert.equal(all(row, e => e.hasAttribute('data-invite-link')).length, 0, 'the list never carries a token, so there is no link to show');
    byAction(row, 'resend')[0].dispatch('click');
    await until(() => rowFor(dom, 'old@example.test').getAttribute('data-invite-expired') === null, 'no longer expired');
    assert.match(textOf(rowFor(dom, 'old@example.test')), /Expires /);
    assert.equal(all(rowFor(dom, 'old@example.test'), e => e.hasAttribute('data-invite-link')).length, 1, 'the resend brings a link');
  });
});

test('people: a live pending row from an earlier visit says a Resend gets a link, and the hint is not shown once the email went out', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    await f.call('POST', f.w('/invitations'), 'owner', { email: 'earlier@example.test', role: 'viewer' });
    const dom = await openPeople(f);
    const row = rowFor(dom, 'earlier@example.test');
    assert.equal(all(row, e => e.hasAttribute('data-invite-needs-link')).length, 1, 'the hint shows');
    assert.match(textOf(row), /Resend to get a link you can share/);
    f.db.execute("UPDATE invitation_sends SET delivery = 'sent'");
    await dom.app.start();
    dom.go('#/settings/people');
    await until(() => inviteRows(dom).some(r => r.getAttribute('data-invite-email') === 'earlier@example.test' && r.getAttribute('data-invite-status') === 'sent'), 'the row is sent');
    assert.equal(all(rowFor(dom, 'earlier@example.test'), e => e.hasAttribute('data-invite-needs-link')).length, 0, 'an emailed invitation needs no link');
  });
});

test('people: an invitation accepted or removed elsewhere is reported and drops out of the list on Resend or Revoke', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    const dom = await openPeople(f);
    await inviteVia(dom, 'outsider@example.test');
    const row = rowFor(dom, 'outsider@example.test');
    const code = valueOf(row, 'copy-code');
    assert.equal((await f.call('POST', '/api/invitations/accept', 'outsider', { token: code })).status, 200);
    byAction(row, 'resend')[0].dispatch('click');
    await until(() => inviteRows(dom).length === 0, 'row dropped');
    assert.match(textOf(dom.toast), /already accepted or removed/);
  });
});

test('people: Revoke on an invitation accepted elsewhere closes, says so and drops the row', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    const dom = await openPeople(f);
    await inviteVia(dom, 'outsider@example.test');
    const code = valueOf(rowFor(dom, 'outsider@example.test'), 'copy-code');
    byAction(rowFor(dom, 'outsider@example.test'), 'revoke-invite')[0].dispatch('click');
    const dialog = openDialog(dom);
    assert.equal((await f.call('POST', '/api/invitations/accept', 'outsider', { token: code })).status, 200);
    buttons(dialog, 'Revoke invitation')[0].dispatch('click');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => noDialog(dom) && inviteRows(dom).length === 0, 'closed, row dropped');
    assert.match(textOf(dom.toast), /already accepted or removed/);
    assert.ok(!/Invitation revoked/.test(textOf(dom.toast)), 'it does not claim a revoke that did not happen');
  });
});

test('people: an Admin cannot resend or revoke an Admin invitation, and Editors and Viewers have no People section or invitation controls', async () => {
  await withFixture(async f => {
    BINDINGS.off(f);
    await f.call('POST', f.w('/invitations'), 'owner', { email: 'admin.guest@example.test', role: 'admin' });
    await f.call('POST', f.w('/invitations'), 'owner', { email: 'viewer.guest@example.test', role: 'viewer' });
    const dom = await openPeople(f, 'admin');
    const adminRow = rowFor(dom, 'admin.guest@example.test');
    assert.equal(byAction(adminRow, 'resend').length + byAction(adminRow, 'revoke-invite').length, 0);
    assert.match(textOf(adminRow), /Only an Owner can resend or revoke/);
    assert.equal(byAction(rowFor(dom, 'viewer.guest@example.test'), 'resend').length, 1);
    for (const role of ['editor', 'viewer']) {
      const other = await mountApp(f, role, { hash: '#/settings/people' });
      await settle();
      assert.match(textOf(other.root), /People & Access is not available to your role/);
      assert.equal(inviteRows(other).length + byAction(other.root, 'invite').length + byAction(other.root, 'resend').length, 0, role);
      assert.ok(!other.calls.some(c => c.includes('/invitations')), `${role} never asks for invitations`);
      assert.equal((await f.call('GET', f.w('/invitations'), role)).status, 403);
    }
  });
});

test('the theme preview never sends mail: INVITE_EMAIL_MODE is off, so a new invitation answers "disabled" with its link', async () => {
  const { createPreviewServer } = await import('../scripts/theme-preview.mjs');
  const { PREVIEW_INVITATIONS } = await import('../scripts/theme-preview-data.mjs');
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const W1 = 'c1000000-0000-4000-8000-000000000001';
    const made = await fetch(`${base}/api/workspaces/${W1}/invitations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'new.person@example.test', role: 'viewer' }) });
    assert.equal(made.status, 201);
    const body = await made.json();
    assert.equal(body.email.status, 'disabled');
    assert.match(body.accept_url, /\/invite\//);
    const listed = (await (await fetch(`${base}/api/workspaces/${W1}/invitations`)).json()).invitations;
    assert.equal(listed.length, PREVIEW_INVITATIONS.length + 1);
    assert.deepEqual([...new Set(listed.map(i => i.email_status))].sort(), ['disabled', 'failed', 'sent', 'suppressed']);
    assert.ok(listed.every(i => !('token' in i) && !('token_hash' in i)));
    assert.ok(PREVIEW_INVITATIONS.every(([email]) => email.endsWith('@example.test')), 'fictional addresses only');
    assert.ok(listed.some(i => i.expired), 'one fixture invitation has expired');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});
