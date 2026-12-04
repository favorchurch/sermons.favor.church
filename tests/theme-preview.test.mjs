import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';
import { createPreviewServer, FILE_KINDS, FOCUS_TARGETS, parseArgs } from '../scripts/theme-preview.mjs';
import { validateThumbnailFile } from '../public/assets/js/locations-model.js';
import { PREVIEW_OWNER } from '../scripts/theme-preview-data.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));

test('preview flags are parsed and invalid values fail closed', () => {
  assert.equal(parseArgs([]).port, 4181);
  assert.deepEqual(parseArgs(['--port', '4321', '--signed-out', '--layout', 'c', '--empty']), { port: 4321, signedOut: true, layout: 'c', empty: true });
  for (const args of [['--port', '0'], ['--port', 'abc'], ['--layout', 'other'], ['--oops']]) assert.throws(() => parseArgs(args));
});

test('preview routes through the real handler, has prototype seed data, and rejects untrusted hosts', async () => {
  const { server, db } = await createPreviewServer({ layout: 'c' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.equal(address.address, '127.0.0.1');
    const base = `http://127.0.0.1:${address.port}`;
    const account = await fetch(base + '/api/me');
    assert.equal(account.status, 200);
    const accountBody = await account.json();
    assert.equal(accountBody.account.email_normalized, PREVIEW_OWNER.email);
    assert.equal(accountBody.account.layout, 'c');
    const shell = await fetch(base + '/');
    assert.equal(shell.status, 200);
    assert.match(await shell.text(), /assets\/js\/main\.js/);
    assert.equal((await fetch(base + '/assets/fonts/inter-latin.woff2')).status, 200);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM workspaces')[0].n, 2);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM sermons')[0].n, 13);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM sermons WHERE archived_at IS NOT NULL')[0].n, 1, 'one archived sermon, for the Include archived switch');
    assert.ok(db.query("SELECT COUNT(DISTINCT substr(preached_on,1,7)) AS n FROM preaching_events WHERE preached_on LIKE '2026-%'")[0].n >= 4);
    assert.ok(db.query('SELECT COUNT(*) AS n FROM places')[0].n >= 4);
    assert.ok(db.query('SELECT COUNT(*) AS n FROM note_texts')[0].n >= 12);
    assert.ok(db.query('SELECT COUNT(*) AS n FROM sermon_scripture_refs')[0].n >= 12);
    const rejected = await new Promise((resolve, reject) => httpRequest({ hostname: '127.0.0.1', port: address.port, path: '/', headers: { host: `attacker.test:${address.port}` } }, response => { response.resume(); resolve(response); }).on('error', reject).end());
    assert.equal(rejected.statusCode, 421);
    assert.match(rejected.headers['content-type'], /text\/plain/);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('preview_focus focuses a listed nav control, unknown targets fail, the slow fixture resets per page load, and Sermon 1 has PDF notes', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await (await fetch(base + '/?preview=default&preview_focus=nav-search')).text();
    assert.match(page, /<script src="\/__preview\/focus-nav-search\.js"><\/script>/);
    const stub = await fetch(base + '/__preview/focus-nav-search.js');
    assert.equal(stub.status, 200);
    assert.match(stub.headers.get('content-type'), /javascript/);
    assert.match(await stub.text(), /"\[data-nav=search\]"/);
    assert.equal((await fetch(base + '/?preview_focus=%5Bonclick%5D')).status, 400, 'only listed targets');
    assert.doesNotMatch(await (await fetch(base + '/?preview=default')).text(), /__preview\/focus-/);

    const pdf = db.query("SELECT r2_object_key FROM sermon_versions WHERE sermon_id = 'b1000000-0000-4000-8000-000000000001' AND source_type = 'pdf'");
    assert.equal(pdf.length, 1, 'Grace Enough for Today has stored PDF notes');
    const listed = await (await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/sermons')).json();
    const find = value => (Array.isArray(value) ? value.map(find).find(Boolean)
      : value && typeof value === 'object' ? (value.id === 'b1000000-0000-4000-8000-000000000001' && 'has_pdf' in value ? value : Object.values(value).map(find).find(Boolean)) : null);
    assert.equal(find(listed)?.has_pdf, true, 'the API reports its PDF notes, so history shows the indicator');

    const stored = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/sermons/b1000000-0000-4000-8000-000000000001/versions/e1000000-0000-4000-8000-000000000101/pdf');
    assert.equal(stored.status, 200, 'the seeded PDF notes open');
    assert.match(stored.headers.get('content-type') || '', /application\/pdf/);
    assert.match(Buffer.from(await stored.arrayBuffer()).toString('latin1', 0, 5), /^%PDF-/);
    for (const target of Object.keys(FOCUS_TARGETS)) assert.equal((await fetch(base + '/__preview/focus-' + target + '.js')).status, 200, target);

    // A location created in the slow fixture is gone after the next page load, so the save can be captured again.
    await fetch(base + '/?preview=slow');
    const created = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=slow' }, body: JSON.stringify({ display_name: 'Reset Hall' })
    });
    assert.equal(created.status, 201);
    const places = async () => (await (await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', { headers: { cookie: 'sb_preview=slow' } })).json());
    assert.match(JSON.stringify(await places()), /Reset Hall/);
    await fetch(base + '/?preview=slow');
    assert.doesNotMatch(JSON.stringify(await places()), /Reset Hall/);
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('signed-out and empty preview modes work, and src never imports the preview server', async () => {
  const preview = await createPreviewServer({ signedOut: true, empty: true, layout: 'original' });
  try {
    await new Promise(resolve => preview.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${preview.server.address().port}`;
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Sign in to open your workspace/);
    assert.equal((await fetch(base + '/api/me')).status, 401);
    assert.equal(preview.db.query('SELECT COUNT(*) AS n FROM sermons')[0].n, 0);
  } finally { await new Promise(resolve => preview.server.close(resolve)); preview.db.close(); }

  async function walk(directory) {
    const paths = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      paths.push(...(entry.isDirectory() ? await walk(path) : [path]));
    }
    return paths;
  }
  const files = await walk(resolve(repo, 'src'));
  for (const path of files.filter(path => /\.(?:[cm]?js|tsx?)$/.test(path))) {
    assert.doesNotMatch(await readFile(path, 'utf8'), /theme-preview(?:-data)?\.mjs/, `${path.slice(repo.length + 1)} imports preview code`);
  }
});

test('preview_file injects a listed synthetic thumbnail file that the app check rejects or accepts, and refuses unknown kinds', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await (await fetch(base + '/?preview=default&preview_file=thumb-too-large')).text();
    assert.match(page, /<script src="\/__preview\/file-thumb-too-large\.js"><\/script>/);
    assert.doesNotMatch(await (await fetch(base + '/?preview=default')).text(), /__preview\/file-/);
    assert.equal((await fetch(base + '/?preview_file=%2Fetc%2Fpasswd')).status, 400, 'only listed kinds');
    for (const kind of Object.keys(FILE_KINDS)) {
      const stub = await fetch(base + '/__preview/file-' + kind + '.js');
      assert.equal(stub.status, 200, kind);
      assert.match(stub.headers.get('content-type'), /javascript/);
      assert.ok((await stub.text()).includes(`input[type=file][name=${FILE_KINDS[kind].input}]`), kind);
    }
    const check = kind => validateThumbnailFile({ name: FILE_KINDS[kind].name, type: FILE_KINDS[kind].type, size: FILE_KINDS[kind].bytes ?? 600 });
    assert.match(check('thumb-bad-type'), /PNG, JPEG or WebP/i);
    assert.match(check('thumb-too-large'), /2 MB or smaller/);
    assert.equal(check('thumb-valid'), '');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('the save-error fixture fails workspace writes with a server error and leaves the data unchanged', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const places = () => db.query('SELECT COUNT(*) AS n FROM places')[0].n;
    const before = places();
    assert.equal((await fetch(base + '/?preview=save-error')).status, 200);
    const failed = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=save-error' }, body: JSON.stringify({ display_name: 'Never Hall' })
    });
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { error: 'preview_error' });
    assert.equal(places(), before, 'nothing was written');
    const read = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', { headers: { cookie: 'sb_preview=save-error' } });
    assert.equal(read.status, 200, 'reads still work');
    const saved = await fetch(base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=default' }, body: JSON.stringify({ display_name: 'Default Hall' })
    });
    assert.equal(saved.status, 201, 'the default fixture still writes');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});

test('the fresh fixture writes at once and starts from fresh data on each page load', async () => {
  const { server, db } = await createPreviewServer({ layout: 'a' });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const placesUrl = base + '/api/workspaces/c1000000-0000-4000-8000-000000000001/places';
    const names = async () => JSON.stringify(await (await fetch(placesUrl, { headers: { cookie: 'sb_preview=fresh' } })).json());
    await fetch(base + '/?preview=fresh');
    const started = Date.now();
    const created = await fetch(placesUrl, { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'sb_preview=fresh' }, body: JSON.stringify({ display_name: 'Fresh Hall' }) });
    assert.equal(created.status, 201);
    assert.ok(Date.now() - started < 2000, 'no slow-fixture delay');
    assert.match(await names(), /Fresh Hall/);
    assert.doesNotMatch(JSON.stringify(db.query('SELECT display_name FROM places')), /Fresh Hall/, 'the default data is untouched');
    await fetch(base + '/?preview=fresh');
    assert.doesNotMatch(await names(), /Fresh Hall/, 'a page load resets the fresh data');
  } finally { await new Promise(resolve => server.close(resolve)); db.close(); }
});
