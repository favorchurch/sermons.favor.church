import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { FakeDocument, all, one, textOf } from './helpers/fake-dom.mjs';

const J = path => new URL(`../public/assets/js/${path}`, import.meta.url).pathname;
const { createApp } = await import(J('app.js'));
const { createApi } = await import(J('api.js'));

function realApi(f, actor, calls, fail) {
  return createApi({
    fetchImpl: async (path, init) => {
      calls.push(`${init.method} ${path}`);
      if (fail.wait) await fail.wait(init.method, path);
      if (fail.on?.(init.method, path)) return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } });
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
  const fail = { on: null };
  const document = new FakeDocument();
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div'), calls, fail, pushes: [], redirects: [] };
  let current = hash;
  const app = createApp({
    api: realApi(f, actor, calls, fail), root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: dom.toast,
    getHash: () => current, setHash: next => { dom.pushes.push(next); current = next; app.render(); },
    redirect: next => { dom.redirects.push(next); current = next; app.render(); }, today: () => '2026-11-13', navigate: () => {}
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

const SERMON2_IN_W1 = 'c1000000-0000-4000-8000-000000000003';
const sermonPage = id => '#/sermons/' + id;
const toggle = (root, name) => one(root, e => e.getAttribute('data-tool-toggle') === name);

/** A second live sermon in the first workspace, so the Library keeps something after one is deleted. */
function addSermon(f, id, title, { tags = null } = {}) {
  f.db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage) VALUES (?,?,?,?)', [id, ids.w1, title, 'Psalm 23']);
  f.db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [ids.w1, id, 'Psalm 23']);
  if (tags) f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(tags), id]);
}
const libraryTitles = dom => dom.app.state.items.map(s => s.title);

async function openEditSermon(dom) {
  await until(() => byAction(dom.root, 'edit').length === 1, 'sermon page');
  byAction(dom.root, 'edit')[0].dispatch('click');
  return openDialog(dom);
}

test('the Edit sermon footer stays in the scroll flow so it cannot cover Delete', async () => {
  const css = await readFile(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  assert.ok(/\.dialog\[data-dialog=["']edit-sermon["']\]\s+\.dialog-footer\s*\{\s*position:\s*static\s*;/.test(css), 'the footer must not cover the disclosure');
});

for (const role of ['owner', 'admin', 'editor']) {
  test(`delete: ${role} sees the Delete group closed in Edit sermon, and Cancel-style Keep sermon leaves the sermon alone`, async () => {
    await withFixture(async f => {
      const dom = await mountApp(f, role, { hash: sermonPage(ids.sermon1) });
      const dialog = await openEditSermon(dom);
      const group = one(dialog, e => e.getAttribute('data-tool') === 'delete');
      assert.equal(toggle(group, 'delete').getAttribute('aria-expanded'), 'false', 'collapsed at first');
      assert.ok(one(group, e => e.hasAttribute('data-delete-confirm')).hasAttribute('hidden'));
      assert.ok(one(group, e => e.getAttribute('data-action') === 'delete-sermon').getAttribute('class').includes('btn-danger'));
      toggle(group, 'delete').dispatch('click');
      assert.equal(toggle(group, 'delete').getAttribute('aria-expanded'), 'true');
      byAction(group, 'delete-sermon')[0].dispatch('click');
      const box = one(group, e => e.hasAttribute('data-delete-confirm'));
      assert.ok(!box.hasAttribute('hidden'));
      assert.ok(byAction(group, 'delete-sermon')[0].hasAttribute('hidden'), 'the first Delete button steps aside so there are not two');
      assert.match(textOf(box), /Delete “Alpha Hope Sermon”\? It moves to Trash/);
      assert.ok(dom.document.activeElement === byAction(box, 'cancel-delete')[0], 'the safe choice has focus');
      assert.equal(textOf(byAction(box, 'cancel-delete')[0]), 'Keep sermon');
      byAction(box, 'cancel-delete')[0].dispatch('click');
      assert.ok(box.hasAttribute('hidden'), 'the confirmation closes');
      assert.ok(!byAction(group, 'delete-sermon')[0].hasAttribute('hidden'), 'the Delete button is back');
      assert.ok(dom.document.activeElement === byAction(group, 'delete-sermon')[0], 'and has focus');
      assert.ok(dialog.open, 'the Edit window stays open');
      assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, null);
      assert.ok(!dom.calls.some(c => c.startsWith('DELETE ')), 'nothing was sent');
    });
  });
}

test('delete: confirming moves the sermon to Trash, closes the window, returns to the Library and keeps the sermon out of every list', async () => {
  await withFixture(async f => {
    addSermon(f, SERMON2_IN_W1, 'Second Sermon', { tags: ['hope', 'light'] });
    f.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(['grace']), ids.sermon1]);
    const dom = await mountApp(f, 'editor', { hash: sermonPage(ids.sermon1) });
    assert.ok(libraryTitles(dom).includes('Alpha Hope Sermon'));
    const dialog = await openEditSermon(dom);
    toggle(dialog, 'delete').dispatch('click');
    byAction(dialog, 'delete-sermon')[0].dispatch('click');
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    await until(() => noDialog(dom) && dom.hash().startsWith('#/library'), 'deleted and back in the Library');
    assert.equal(dom.redirects.filter(h => h.startsWith('#/library')).length, 1, 'the Library replaces the sermon address');
    assert.equal(dom.pushes.filter(h => h.startsWith('#/library')).length, 0, 'nothing is pushed, so Back never returns to the deleted sermon');
    assert.match(textOf(dom.toast), /Moved “Alpha Hope Sermon” to Trash/);
    const trashLink = one(dom.toast, e => e.tag === 'a' && textOf(e) === 'View Trash');
    assert.equal(trashLink.getAttribute('href'), '#/settings/trash');
    assert.ok(buttons(dom.toast, 'Dismiss').length === 1, 'the actionable toast can be dismissed');
    assert.notEqual(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, null);
    assert.deepEqual(libraryTitles(dom), ['Second Sermon']);
    assert.ok(f.auditActions().includes('sermon.delete'));
    buttons(dom.toast, 'Dismiss')[0].dispatch('click');
    assert.equal(textOf(dom.toast), '', 'Dismiss clears the toast');
    // Preachings, versions and tags are all kept under the deleted sermon.
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [ids.sermon1])[0].n, 1);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermon_versions WHERE sermon_id = ?', [ids.sermon1])[0].n, 1);
    assert.equal(f.db.query('SELECT tags_json FROM sermons WHERE id = ?', [ids.sermon1])[0].tags_json, '["grace"]');
    // Its own address no longer finds it.
    dom.go(sermonPage(ids.sermon1));
    await until(() => /Sermon not found/.test(textOf(dom.root)), 'not found');
  });
});

for (const mode of ['list', 'timeline']) {
  test(`delete: from All Sermons ${mode} returns to a refreshed ${mode} and links to Trash`, async () => {
    await withFixture(async f => {
      addSermon(f, SERMON2_IN_W1, 'Second Sermon');
      const dom = await mountApp(f, 'editor', { hash: '#/all-sermons' });
      await until(() => all(dom.root, e => e.getAttribute('data-sermon-row') === ids.sermon1).length === 1, 'list loaded');
      if (mode === 'timeline') {
        one(dom.root, e => e.getAttribute('data-all-view') === 'timeline').dispatch('click');
        await until(() => all(dom.root, e => e.getAttribute('data-event-id') === ids.event1).length === 1, 'timeline loaded');
      }
      const item = mode === 'list'
        ? one(dom.root, e => e.getAttribute('data-sermon-row') === ids.sermon1)
        : one(dom.root, e => e.getAttribute('data-event-id') === ids.event1);
      const href = one(item, e => e.tag === 'a' && textOf(e) === 'Alpha Hope Sermon').getAttribute('href');
      assert.match(href, /[?&]from=all-sermons/);
      dom.go(href);
      await until(() => byAction(dom.root, 'edit').length === 1, 'detail loaded');
      const notes = one(dom.root, e => e.tag === 'a' && textOf(e) === 'Find in notes').getAttribute('href');
      assert.match(notes, /[?&]from=all-sermons/, 'the origin survives tab changes');
      dom.go(notes);
      const dialog = await openEditSermon(dom);
      toggle(dialog, 'delete').dispatch('click');
      byAction(dialog, 'delete-sermon')[0].dispatch('click');
      byAction(dialog, 'confirm-delete')[0].dispatch('click');
      await until(() => dom.hash() === '#/all-sermons', 'returned to All Sermons');
      assert.equal(dom.redirects.at(-1), '#/all-sermons', 'replace skips the deleted detail in history');
      await until(() => !/Loading/.test(textOf(dom.root)) && !textOf(dom.root).includes('Alpha Hope Sermon'), 'fresh results exclude deleted sermon');
      const link = one(dom.toast, e => e.tag === 'a' && textOf(e) === 'View Trash');
      assert.equal(link.getAttribute('href'), '#/settings/trash');
      link.dispatch('click');
      dom.go(link.getAttribute('href')); // fake DOM does not follow links itself
      await until(() => all(dom.root, e => e.getAttribute('data-trash-item') === ids.sermon1).length === 1, 'Trash opens with the deleted sermon');
      assert.equal(textOf(dom.toast), '', 'following the link clears the toast');
    });
  });
}

test('delete: from a Library history row the sermon is deleted without leaving the place page', async () => {
  await withFixture(async f => {
    addSermon(f, SERMON2_IN_W1, 'Second Sermon');
    const dom = await mountApp(f, 'owner', { hash: '#/library/places/' + ids.place1 });
    await until(() => byAction(dom.root, 'edit-sermon').length >= 1, 'history rows');
    byAction(dom.root, 'edit-sermon').find(b => b.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
    await until(() => !noDialog(dom), 'Edit sermon opens');
    const dialog = openDialog(dom);
    toggle(dialog, 'delete').dispatch('click');
    byAction(dialog, 'delete-sermon')[0].dispatch('click');
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    await until(() => noDialog(dom), 'closed');
    await until(() => !libraryTitles(dom).includes('Alpha Hope Sermon'), 'gone from the Library list');
    assert.equal(dom.hash(), '#/library/places/' + ids.place1, 'still on the place page');
    assert.match(textOf(dom.toast), /Moved “Alpha Hope Sermon” to Trash/);
    assert.ok(!/Alpha Hope Sermon/.test(textOf(dom.root)), 'the place page no longer shows the deleted sermon, so there is no ghost row to act on');
  });
});

test('delete: a refused delete shows a plain message in the window, keeps it open and gives the buttons back', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: sermonPage(ids.sermon1) });
    const dialog = await openEditSermon(dom);
    toggle(dialog, 'delete').dispatch('click');
    byAction(dialog, 'delete-sermon')[0].dispatch('click');
    // Someone else deleted it a moment ago, so the server no longer finds it.
    f.db.execute('UPDATE sermons SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon1]);
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    await until(() => !one(dialog, e => e.hasAttribute('data-delete-error')).hasAttribute('hidden'), 'error shown');
    assert.match(textOf(one(dialog, e => e.hasAttribute('data-delete-error'))), /no longer exists/);
    const errorNode = one(dialog, e => e.hasAttribute('data-delete-error'));
    assert.ok(dom.document.activeElement === errorNode, 'the message takes focus');
    assert.ok(errorNode.parent === one(dialog, e => e.hasAttribute('data-delete-confirm')), 'the message sits inside the confirmation, above its buttons');
    assert.ok(dialog.open);
    assert.ok(!byAction(dialog, 'confirm-delete')[0].hasAttribute('disabled'));
    assert.ok(!byAction(dialog, 'submit')[0].hasAttribute('disabled'), 'Save changes is usable again');
    assert.equal(all(dom.document.body, e => e.getAttribute('aria-busy') === 'true').length, 0);
  });
});

test('delete: a second click on the red confirm while the delete runs sends nothing more, and Save is off until it ends', async () => {
  await withFixture(async f => {
    addSermon(f, SERMON2_IN_W1, 'Second Sermon');
    const dom = await mountApp(f, 'owner', { hash: sermonPage(ids.sermon1) });
    const dialog = await openEditSermon(dom);
    toggle(dialog, 'delete').dispatch('click');
    byAction(dialog, 'delete-sermon')[0].dispatch('click');
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    assert.ok(byAction(dialog, 'submit')[0].hasAttribute('disabled'), 'Save changes is off while the delete runs');
    assert.equal(one(dialog, e => e.tag === 'form').getAttribute('aria-busy'), 'true');
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    one(dialog, e => e.tag === 'form').dispatch('submit'); // Enter in a field must not save a sermon that is being deleted
    await until(() => noDialog(dom), 'closed');
    await settle();
    assert.equal(dom.calls.filter(c => c.startsWith('DELETE ')).length, 1, 'one DELETE');
    assert.ok(!dom.calls.some(c => c.startsWith('PATCH ') || c.startsWith('PUT ')), 'no save was sent for the sermon being deleted');
  });
});

test('delete: leaving the page while the delete is running does not pull the person back to the Library', async () => {
  await withFixture(async f => {
    addSermon(f, SERMON2_IN_W1, 'Second Sermon');
    const dom = await mountApp(f, 'owner', { hash: sermonPage(ids.sermon1) });
    const dialog = await openEditSermon(dom);
    toggle(dialog, 'delete').dispatch('click');
    byAction(dialog, 'delete-sermon')[0].dispatch('click');
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    dom.go('#/settings/people'); // a route change closes the open window while DELETE is in flight
    await until(() => /Moved “Alpha Hope Sermon” to Trash/.test(textOf(dom.toast)), 'the delete finishes');
    await settle();
    assert.equal(dom.hash(), '#/settings/people', 'the person stays where they went');
    assert.notEqual(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, null, 'it was deleted');
  });
});

test('delete: switching workspace during a delete does not offer a Trash link for the wrong workspace', async () => {
  await withFixture(async f => {
    f.db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,'viewer',CURRENT_TIMESTAMP)", [ids.w2, ids.editor]);
    const dom = await mountApp(f, 'editor', { hash: sermonPage(ids.sermon1) });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    dom.fail.wait = (method, path) => method === 'DELETE' && path.includes('/sermons/') ? gate : Promise.resolve();
    const dialog = await openEditSermon(dom);
    toggle(dialog, 'delete').dispatch('click');
    byAction(dialog, 'delete-sermon')[0].dispatch('click');
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    one(dom.header, e => e.tag === 'button' && textOf(e).startsWith('Private Beta')).dispatch('click');
    await until(() => dom.app.state.workspaceId === ids.w2 && dom.app.state.phase === 'ready', 'second workspace loaded');
    release();
    await until(() => f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at !== null, 'delete completed');
    await settle();
    assert.equal(all(dom.toast, e => e.tag === 'a' && e.getAttribute('href') === '#/settings/trash').length, 0, 'no link to the other workspace’s Trash');
    assert.ok(!textOf(dom.toast).includes('Alpha Hope Sermon'), 'no stale deletion message');
  });
});

test('delete: switching workspace after success removes the old workspace Trash link', async () => {
  await withFixture(async f => {
    f.db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,'viewer',CURRENT_TIMESTAMP)", [ids.w2, ids.editor]);
    const dom = await mountApp(f, 'editor', { hash: sermonPage(ids.sermon1) });
    const dialog = await openEditSermon(dom);
    toggle(dialog, 'delete').dispatch('click');
    byAction(dialog, 'delete-sermon')[0].dispatch('click');
    byAction(dialog, 'confirm-delete')[0].dispatch('click');
    await until(() => all(dom.toast, e => e.tag === 'a' && e.getAttribute('href') === '#/settings/trash').length === 1, 'Trash link shown');
    one(dom.header, e => e.tag === 'button' && textOf(e).startsWith('Private Beta')).dispatch('click');
    await until(() => dom.app.state.workspaceId === ids.w2 && dom.app.state.phase === 'ready', 'second workspace loaded');
    assert.equal(textOf(dom.toast), '', 'the previous workspace’s delete confirmation is cleared');
    assert.equal(all(dom.toast, e => e.tag === 'a' && e.getAttribute('href') === '#/settings/trash').length, 0, 'no misleading Trash link');
  });
});

test('delete: a Viewer has no Edit, no Delete, no Trash, and the server refuses a direct call', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'viewer', { hash: sermonPage(ids.sermon1) });
    await until(() => /View-only access/.test(textOf(dom.root)), 'sermon page');
    for (const action of ['edit', 'delete-sermon', 'confirm-delete', 'archive']) assert.equal(byAction(dom.root, action).length, 0, action);
    assert.equal(all(dom.document.body, e => e.hasAttribute('data-tool')).length, 0);
    const trash = await mountApp(f, 'viewer', { hash: '#/settings/trash' });
    await settle();
    assert.match(textOf(trash.root), /Trash is not available to your role/);
    assert.equal(all(trash.root, e => e.hasAttribute('data-trash-item') || e.hasAttribute('data-trash-empty')).length, 0);
    assert.equal(byAction(trash.root, 'restore').length, 0);
    assert.ok(!trash.calls.some(c => c.includes('/trash')), 'no Trash request');
    assert.deepEqual(all(trash.root, e => e.tag === 'a' && /#\/settings\//.test(e.getAttribute('href') || '')).map(textOf).filter(t => t === 'Trash'), [], 'no Trash link in Settings');
    assert.equal((await f.call('DELETE', f.w('/sermons/' + ids.sermon1), 'viewer')).status, 403);
    assert.equal((await f.call('GET', f.w('/trash'), 'viewer')).status, 403);
    assert.equal((await f.call('POST', f.w('/sermons/' + ids.sermon1 + '/undelete'), 'viewer')).status, 403);
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, null);
  });
});

const trashRows = dom => all(dom.root, e => e.hasAttribute('data-trash-item'));

test('trash: lists deleted sermons newest first with Scripture, preachings, places, the deletion date and who deleted them, and an empty Trash says so', async () => {
  await withFixture(async f => {
    const empty = await mountApp(f, 'owner', { hash: '#/settings/trash' });
    await until(() => all(empty.root, e => e.hasAttribute('data-trash-empty')).length === 1, 'empty Trash');
    assert.match(textOf(empty.root), /Trash is empty/);

    addSermon(f, SERMON2_IN_W1, 'Older Deleted');
    // Deleted through the API so the audit row that names who deleted it exists. The first was deleted by an Editor.
    assert.equal((await f.call('DELETE', f.w('/sermons/' + SERMON2_IN_W1), 'owner')).status, 200);
    assert.equal((await f.call('DELETE', f.w('/sermons/' + ids.sermon1), 'editor')).status, 200);
    f.db.execute("UPDATE sermons SET deleted_at = '2026-11-01 08:00:00' WHERE id = ?", [SERMON2_IN_W1]);
    f.db.execute("UPDATE sermons SET deleted_at = '2026-12-02 18:10:00' WHERE id = ?", [ids.sermon1]);
    f.db.execute("UPDATE sermons SET deleted_at = '2026-12-05 09:00:00' WHERE id = ?", [ids.sermon2]); // deleted, but in the other workspace
    const dom = await mountApp(f, 'owner', { hash: '#/settings/trash' });
    await until(() => trashRows(dom).length === 2, 'two rows');
    assert.deepEqual(trashRows(dom).map(r => r.getAttribute('data-trash-item')), [ids.sermon1, SERMON2_IN_W1], 'newest deletion first');
    const [first, second] = trashRows(dom);
    assert.match(textOf(first), /Alpha Hope Sermon/);
    assert.match(textOf(first), /John 3:16 · 1 preaching · Harbor Chapel · Deleted Dec 2, 2026 by editor/);
    assert.match(textOf(second), /Psalm 23 · 0 preachings · Deleted Nov 1, 2026 by owner/);
    assert.ok(!/Harbor Chapel/.test(textOf(second)), 'a sermon with no preaching lists no place');
    assert.equal(all(dom.root, e => e.getAttribute('aria-label') === 'Restore Older Deleted').length, 1, 'each Restore names its sermon');
    assert.ok(!textOf(dom.root).includes('Beta Secret Sermon'), 'another workspace is never listed');
    // The nav offers Trash to editors too.
    const editor = await mountApp(f, 'editor', { hash: '#/settings/trash' });
    await until(() => trashRows(editor).length === 2, 'Editor sees Trash');
  });
});

test('trash: Restore returns the sermon to the Library with its tags, preachings and versions, and the row leaves Trash', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermons SET deleted_at = '2026-12-02 18:10:00', tags_json = '[\"grace\"]' WHERE id = ?", [ids.sermon1]);
    addSermon(f, SERMON2_IN_W1, 'Second Sermon');
    const dom = await mountApp(f, 'owner', { hash: '#/settings/trash' });
    await until(() => trashRows(dom).length === 1, 'row');
    assert.deepEqual(libraryTitles(dom), ['Second Sermon'], 'not in the Library while in Trash');
    assert.match(textOf(trashRows(dom)[0]), /Deleted Dec 2, 2026Restore$/, 'no audit row, so no "by" and never "by undefined"');
    byAction(trashRows(dom)[0], 'restore')[0].dispatch('click');
    await until(() => all(dom.root, e => e.hasAttribute('data-trash-empty')).length === 1, 'Trash is empty again');
    assert.match(textOf(dom.toast), /Restored “Alpha Hope Sermon” to the Library\.$/);
    assert.ok(!/still archived/.test(textOf(dom.toast)), 'a sermon that was not archived does not say so');
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, null);
    assert.ok(libraryTitles(dom).includes('Alpha Hope Sermon'), 'the Library list has it again');
    assert.equal(f.db.query('SELECT tags_json FROM sermons WHERE id = ?', [ids.sermon1])[0].tags_json, '["grace"]');
    assert.ok(f.auditActions().includes('sermon.undelete'));
    dom.go('#/library/places/' + ids.place1);
    await until(() => /Alpha Hope Sermon/.test(textOf(dom.root)), 'listed under its place again');
    dom.go(sermonPage(ids.sermon1));
    await until(() => /Preaching history/.test(textOf(dom.root)) && /Alpha Hope Sermon/.test(textOf(dom.root)), 'its page opens');
  });
});

test('trash: an archived sermon is restored still archived', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermons SET deleted_at = '2026-12-02 18:10:00', archived_at = '2026-10-01 00:00:00' WHERE id = ?", [ids.sermon1]);
    const dom = await mountApp(f, 'owner', { hash: '#/settings/trash' });
    await until(() => trashRows(dom).length === 1, 'row');
    byAction(trashRows(dom)[0], 'restore')[0].dispatch('click');
    await until(() => trashRows(dom).length === 0, 'restored');
    assert.match(textOf(dom.toast), /Restored “Alpha Hope Sermon” to the Library\.$/);
    assert.notEqual(f.db.query('SELECT archived_at FROM sermons WHERE id = ?', [ids.sermon1])[0].archived_at, null);
  });
});

test('trash: a Restore the server refuses shows a plain message on its row, and a sermon already restored elsewhere leaves the list', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermons SET deleted_at = '2026-12-02 18:10:00' WHERE id = ?", [ids.sermon1]);
    const dom = await mountApp(f, 'owner', { hash: '#/settings/trash' });
    await until(() => trashRows(dom).length === 1, 'row');
    f.db.execute('UPDATE sermons SET deleted_at = NULL WHERE id = ?', [ids.sermon1]);
    byAction(trashRows(dom)[0], 'restore')[0].dispatch('click');
    await until(() => trashRows(dom).length === 0, 'the list is refreshed');
    assert.ok(all(dom.root, e => e.hasAttribute('data-trash-empty')).length === 1);
    assert.doesNotMatch(textOf(dom.root), /Error|conflict|not_deleted/i, 'no server text');
    assert.match(textOf(dom.toast), /not in Trash any more/, 'the row is replaced, so the reason is said in a toast');
  });
});

test('trash: a Restore that fails keeps the row, shows the message on it, takes focus, and works again on retry', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermons SET deleted_at = '2026-12-02 18:10:00' WHERE id = ?", [ids.sermon1]);
    const dom = await mountApp(f, 'owner', { hash: '#/settings/trash' });
    await until(() => trashRows(dom).length === 1, 'row');
    dom.fail.on = (method, path) => method === 'POST' && path.endsWith('/undelete');
    const row = trashRows(dom)[0];
    byAction(row, 'restore')[0].dispatch('click');
    const error = one(row, e => e.hasAttribute('data-trash-error'));
    await until(() => !error.hasAttribute('hidden'), 'message shown');
    assert.match(textOf(error), /Something went wrong on our side/);
    assert.ok(dom.document.activeElement === error, 'the message takes focus');
    assert.ok(!byAction(row, 'restore')[0].hasAttribute('disabled'), 'Restore is usable again');
    assert.equal(trashRows(dom).length, 1, 'the row stays');
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, '2026-12-02 18:10:00');
    dom.fail.on = null;
    byAction(row, 'restore')[0].dispatch('click');
    await until(() => trashRows(dom).length === 0, 'restored on retry');
    assert.equal(f.db.query('SELECT deleted_at FROM sermons WHERE id = ?', [ids.sermon1])[0].deleted_at, null);
  });
});

test('trash: a failed list load shows an alert with Try again, never an empty Trash', async () => {
  await withFixture(async f => {
    const dom = await mountApp(f, 'owner', { hash: '#/settings/workspace' });
    f.env.DB = new Proxy(f.env.DB, { get: (target, key) => (key === 'prepare' ? () => { throw new Error('down'); } : Reflect.get(target, key)) });
    dom.go('#/settings/trash');
    await until(() => all(dom.root, e => e.getAttribute('role') === 'alert').length >= 1, 'alert');
    assert.match(textOf(dom.root), /Trash could not be loaded/);
    assert.equal(all(dom.root, e => e.hasAttribute('data-trash-empty')).length, 0);
    assert.equal(buttons(dom.root, 'Try again').length, 1);
  });
});
