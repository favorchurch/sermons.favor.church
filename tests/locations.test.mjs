import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { handleRequest } from '../src/auth/app.ts';
import { SESSION_COOKIE } from '../src/auth/security.ts';
import { MAX_THUMBNAIL_BYTES } from '../src/api/place-thumbnails.ts';

const u = (group, n) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sermonId = n => u('c', 100 + n), placeId = n => u('e', 100 + n), eventId = n => u('f', 100 + n);

/** In-memory stand-in for the private R2 bucket. */
class BucketMock {
  objects = new Map();
  types = new Map();
  deletes = [];
  async head(key) { return this.objects.has(key) ? { key } : null; }
  async get(key) {
    const bytes = this.objects.get(key);
    if (!bytes) return null;
    return { size: bytes.byteLength, body: new Blob([bytes]).stream() };
  }
  /** Optional async hooks that let a test hold a request mid-flight: onPut runs after the object is stored, onDelete before it is removed. */
  onPut = null;
  onDelete = null;
  async put(key, value, options = {}) {
    this.objects.set(key, new Uint8Array(value));
    this.types.set(key, options.httpMetadata?.contentType);
    if (this.onPut) await this.onPut(key);
    return { key };
  }
  async delete(key) {
    if (this.onDelete) await this.onDelete(key);
    this.deletes.push(key);
    this.objects.delete(key);
  }
  keys() { return [...this.objects.keys()]; }
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 9, 9]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const text = s => new TextEncoder().encode(s);
const padded = (head, size) => { const out = new Uint8Array(size); out.set(head); return out; };

async function withFixture(run) {
  const f = await fixture();
  f.bucket = new BucketMock();
  f.env.PRIVATE_PDFS = f.bucket;
  const sermon = (n, title, workspace = ids.w1, deleted = false) =>
    f.db.execute('INSERT INTO sermons(id,workspace_id,title,deleted_at) VALUES (?,?,?,?)', [sermonId(n), workspace, title, deleted ? '2026-01-01 00:00:00' : null]);
  const place = (n, name, workspace = ids.w1) => f.db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)', [placeId(n), workspace, name]);
  const event = (n, sermon, placeNo, preachedOn, precision, workspace = ids.w1) => f.db.execute(
    'INSERT INTO preaching_events(id,workspace_id,sermon_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?)',
    [eventId(n), workspace, sermon === 1 ? ids.sermon1 : sermonId(sermon), placeNo === null ? null : placeNo === 1 ? ids.place1 : placeId(placeNo), preachedOn, precision]);
  f.seed = { sermon, place, event };
  f.places = actor => f.call('GET', f.w('/places'), actor ?? 'owner');
  f.thumbPath = (place = ids.place1, workspace = ids.w1) => `/api/workspaces/${workspace}/places/${place}/thumbnail`;
  f.thumb = (method, actor, { bytes, type = 'image/png', headers = {}, place, workspace } = {}) =>
    raw(f, method, f.thumbPath(place, workspace), actor, bytes, type === null ? headers : { 'content-type': type, ...headers });
  try { await run(f); } finally { f.db.close(); }
}

async function raw(f, method, path, actor, bytes, headers = {}) {
  const response = await handleRequest(new Request(origin + path, {
    method,
    headers: { ...(actor ? { cookie: SESSION_COOKIE + '=' + f.tokens[actor] } : {}), ...(method === 'GET' ? {} : { origin }), ...headers },
    body: method === 'GET' || method === 'DELETE' ? undefined : bytes
  }), f.env);
  const body = new Uint8Array(await response.arrayBuffer());
  let json = null;
  try { json = JSON.parse(new TextDecoder().decode(body)); } catch { /* binary */ }
  return { status: response.status, headers: response.headers, body, json };
}

const one = (f, sql, args = []) => f.db.query(sql, args)[0];

// ---------------------------------------------------------------- create and edit places

test('POST /places takes display_name with optional city, country and cover', () => withFixture(async f => {
  const bare = await f.call('POST', f.w('/places'), 'editor', { display_name: '  Lakeside   Hall ' });
  assert.equal(bare.status, 201);
  assert.equal(bare.json.display_name, 'Lakeside Hall');
  assert.deepEqual([bare.json.city, bare.json.country, bare.json.cover], [null, null, null]);
  assert.deepEqual([bare.json.event_count, bare.json.sermon_count, bare.json.first_preached_on, bare.json.last_preached_on], [0, 0, null, null]);
  assert.equal(bare.json.has_thumbnail, false);

  const full = await f.call('POST', f.w('/places'), 'owner', { display_name: 'Favor Manila', city: 'Manila', country: 'Philippines', cover: 3 });
  assert.equal(full.status, 201);
  assert.deepEqual([full.json.city, full.json.country, full.json.cover], ['Manila', 'Philippines', 3]);
  const stored = one(f, 'SELECT city, country, cover FROM places WHERE id = ?', [full.json.id]);
  assert.deepEqual({ ...stored }, { city: 'Manila', country: 'Philippines', cover: 3 });

  const blanks = await f.call('POST', f.w('/places'), 'owner', { display_name: 'Blanks', city: '   ', country: null, cover: 0 });
  assert.equal(blanks.status, 201);
  assert.deepEqual([blanks.json.city, blanks.json.country, blanks.json.cover], [null, null, 0], 'cover 0 is a real value');
  assert.deepEqual(f.auditActions().filter(a => a === 'place.create').length, 3);
}));

test('POST /places rejects bad metadata, unknown fields, duplicate names and Viewers', () => withFixture(async f => {
  const before = one(f, 'SELECT COUNT(*) AS n FROM places').n;
  const bad = [
    [{ display_name: 'X', cover: 6 }, 'cover'], [{ display_name: 'X', cover: -1 }, 'cover'], [{ display_name: 'X', cover: 1.5 }, 'cover'],
    [{ display_name: 'X', cover: '2' }, 'cover'], [{ display_name: 'X', city: 5 }, 'city'], [{ display_name: 'X', country: 'y'.repeat(121) }, 'country'],
    [{ display_name: 'X', city: 'a\u0000b' }, 'city'], [{ display_name: '' }, 'display_name'], [{ display_name: 'X', thumbnail_key: 'k' }, 'thumbnail_key'],
    [{ display_name: 'X', id: placeId(9) }, 'id']
  ];
  for (const [body, field] of bad) {
    const res = await f.call('POST', f.w('/places'), 'editor', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.field, field);
  }
  // A name that is another place's name or alias, in any letter case, is name_in_use.
  f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, ids.place1, 'The Harbor']);
  for (const name of ['harbor chapel', 'HARBOR CHAPEL', 'the harbor']) {
    const res = await f.call('POST', f.w('/places'), 'editor', { display_name: name });
    assert.deepEqual([res.status, res.json.error], [409, 'name_in_use'], name);
  }
  assert.equal((await f.call('POST', f.w('/places'), 'viewer', { display_name: 'Nope' })).status, 403);
  assert.equal((await f.call('POST', f.w('/places'), 'outsider', { display_name: 'Nope' })).status, 404);
  assert.equal(one(f, 'SELECT COUNT(*) AS n FROM places').n, before);
}));

test('PATCH /places/:id edits name and metadata without changing id, aliases or events', () => withFixture(async f => {
  f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, ids.place1, 'The Harbor']);
  f.seed.sermon(2, 'Second');
  f.seed.event(2, 2, 1, '2026-02-01', 'exact');
  const eventsBefore = f.db.query('SELECT * FROM preaching_events WHERE place_id = ? ORDER BY id', [ids.place1]).map(r => ({ ...r }));
  const res = await f.call('PATCH', f.w(`/places/${ids.place1}`), 'editor', { display_name: 'Harbor Church', city: 'Cebu', country: 'Philippines', cover: 4 });
  assert.equal(res.status, 200);
  assert.equal(res.json.id, ids.place1);
  assert.deepEqual([res.json.display_name, res.json.city, res.json.country, res.json.cover], ['Harbor Church', 'Cebu', 'Philippines', 4]);
  assert.deepEqual(res.json.aliases, ['The Harbor']);
  assert.equal(res.json.event_count, 2);
  assert.ok(res.json.updated_at);
  // History still resolves: the same events, the same aliases, listed by the unchanged id.
  const eventsAfter = f.db.query('SELECT * FROM preaching_events WHERE place_id = ? ORDER BY id', [ids.place1]).map(r => ({ ...r }));
  assert.deepEqual(eventsAfter, eventsBefore);
  const listed = await f.call('GET', f.w(`/events?place_id=${ids.place1}`), 'viewer');
  assert.equal(listed.json.events.length, 2);
  assert.ok(listed.json.events.every(e => e.place_name === 'Harbor Church'));
  assert.deepEqual(f.db.query('SELECT alias FROM place_aliases WHERE place_id = ?', [ids.place1]).map(r => r.alias), ['The Harbor']);
  // The alias still blocks its name for a new place.
  assert.equal((await f.call('POST', f.w('/places'), 'owner', { display_name: 'the harbor' })).json.error, 'name_in_use');
  // Metadata alone, a cleared field, and the same name in another case are all fine.
  assert.equal((await f.call('PATCH', f.w(`/places/${ids.place1}`), 'owner', { city: null })).json.city, null);
  const meta = await f.call('PATCH', f.w(`/places/${ids.place1}`), 'owner', { cover: null });
  assert.equal(meta.json.cover, null);
  assert.equal(meta.json.display_name, 'Harbor Church', 'a metadata-only patch leaves the name alone');
  assert.equal((await f.call('PATCH', f.w(`/places/${ids.place1}`), 'owner', { display_name: 'HARBOR CHURCH' })).json.display_name, 'HARBOR CHURCH');
  // A name-only change keeps its original audit action; anything else is place.update.
  assert.deepEqual(f.auditActions(), ['place.update', 'place.update', 'place.update', 'place.rename']);
  assert.equal(JSON.parse(one(f, "SELECT details_json AS d FROM audit_events WHERE action = 'place.update' ORDER BY rowid LIMIT 1").d).fields.length, 4);
}));

test('PATCH /places/:id refuses collisions, bad input, empty bodies, Viewers and other workspaces', () => withFixture(async f => {
  f.seed.place(3, 'Lakeside Hall');
  f.db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [ids.w1, placeId(3), 'Lakeside']);
  const path = f.w(`/places/${ids.place1}`);
  assert.deepEqual((await f.call('PATCH', path, 'editor', { display_name: 'lakeside hall' })).json, { error: 'name_in_use' });
  assert.deepEqual((await f.call('PATCH', path, 'editor', { display_name: 'LAKESIDE' })).json, { error: 'name_in_use' });
  assert.equal((await f.call('PATCH', path, 'editor', {})).json.error, 'empty_update');
  assert.equal((await f.call('PATCH', path, 'editor', { cover: 9 })).status, 400);
  assert.equal((await f.call('PATCH', path, 'editor', { thumbnail_key: 'x' })).json.error, 'unknown_field');
  assert.equal((await f.call('PATCH', path, 'viewer', { city: 'Nope' })).status, 403);
  assert.equal((await f.call('PATCH', path, 'outsider', { city: 'Nope' })).status, 404);
  assert.equal((await f.call('PATCH', f.w(`/places/${ids.place2}`), 'owner', { city: 'Nope' })).status, 404, 'a place of another workspace');
  assert.equal((await f.call('PATCH', f.w(`/places/${placeId(99)}`), 'owner', { city: 'Nope' })).status, 404);
  assert.deepEqual({ ...one(f, 'SELECT display_name, city, cover FROM places WHERE id = ?', [ids.place1]) }, { display_name: 'Harbor Chapel', city: null, cover: null });
  assert.equal(one(f, 'SELECT city FROM places WHERE id = ?', [ids.place2]).city, null);
}));

test('GET /places/:id returns one place; foreign and missing ids are a bare 404', () => withFixture(async f => {
  const ok = await f.call('GET', f.w(`/places/${ids.place1}`), 'viewer');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.id, ids.place1);
  assert.equal(ok.json.event_count, 1);
  assert.deepEqual((await f.call('GET', f.w(`/places/${ids.place2}`), 'owner')).json, { error: 'not_found' });
  assert.equal((await f.call('GET', f.w(`/places/${ids.place1}`), 'outsider')).status, 404);
  assert.equal((await f.call('GET', f.w(`/places/${ids.place1}`), null)).status, 401);
}));

// ---------------------------------------------------------------- counts, dates and the fallback

test('the list shows empty places with zero counts and never mixes workspaces', () => withFixture(async f => {
  f.seed.place(3, 'Quiet Hollow');
  const res = await f.places('viewer');
  assert.equal(res.status, 200);
  const quiet = res.json.places.find(p => p.id === placeId(3));
  assert.ok(quiet, 'an empty place is listed');
  assert.deepEqual([quiet.event_count, quiet.sermon_count, quiet.first_preached_on, quiet.last_preached_on, quiet.first_date_precision, quiet.last_date_precision],
    [0, 0, null, null, null, null]);
  assert.ok(!res.json.places.some(p => p.id === ids.place2), 'the other workspace place is absent');
  assert.deepEqual(res.json.places.map(p => p.display_name), ['Harbor Chapel', 'Quiet Hollow']);
}));

test('counts are unique sermons and total events; first and last honour date precision', () => withFixture(async f => {
  f.seed.sermon(2, 'Two'); f.seed.sermon(3, 'Three'); f.seed.sermon(4, 'Four');
  // Harbor: sermon 1 preached twice (event 1 exists), sermon 2 with a year-only and an undated event, sermon 3 with a needs_review date.
  f.seed.event(3, 1, 1, '2025-04-13', 'exact');
  f.seed.event(4, 2, 1, '2024-01-01', 'year');
  f.seed.event(5, 2, 1, null, 'unknown');
  f.seed.event(6, 3, 1, '2027-02-01', 'needs_review');
  f.seed.event(7, 4, 1, '2023-06-01', 'unknown');
  const harbor = (await f.places()).json.places.find(p => p.id === ids.place1);
  assert.equal(harbor.event_count, 6, 'total preaching events');
  assert.equal(harbor.sermon_count, 4, 'unique sermons: 1, 2, 3 and 4');
  assert.deepEqual([harbor.first_preached_on, harbor.first_date_precision], ['2024-01-01', 'year']);
  assert.deepEqual([harbor.last_preached_on, harbor.last_date_precision], ['2025-04-13', 'exact'], 'needs_review 2027 and unknown 2023 never become first or last');
  // A place whose only dates are unknown or needs_review has no first or last at all.
  f.seed.place(3, 'Undated');
  f.seed.event(8, 2, 3, '2026-01-01', 'needs_review');
  f.seed.event(9, 3, 3, null, 'unknown');
  const undated = (await f.places()).json.places.find(p => p.id === placeId(3));
  assert.deepEqual([undated.event_count, undated.sermon_count, undated.first_preached_on, undated.last_preached_on], [2, 2, null, null]);
  // On the same day the more precise date is the one reported.
  f.seed.place(4, 'Tie');
  f.seed.event(10, 2, 4, '2026-03-01', 'year');
  f.seed.event(11, 3, 4, '2026-03-01', 'exact');
  const tie = (await f.places()).json.places.find(p => p.id === placeId(4));
  assert.deepEqual([tie.first_date_precision, tie.last_date_precision], ['exact', 'exact']);
  // A soft-deleted sermon and another workspace's events are not counted.
  f.seed.sermon(5, 'Gone', ids.w1, true);
  f.seed.event(12, 5, 1, '2030-01-01', 'exact');
  const again = (await f.places()).json.places.find(p => p.id === ids.place1);
  assert.deepEqual([again.event_count, again.sermon_count, again.last_preached_on], [6, 4, '2025-04-13']);
}));

test('the fallback counts NULL-place events and event-less sermons without creating any row', () => withFixture(async f => {
  f.seed.sermon(2, 'Unplaced only'); f.seed.sermon(3, 'Eventless'); f.seed.sermon(4, 'Both');
  f.seed.event(2, 2, null, '2025-06-01', 'month');
  f.seed.event(3, 2, null, '2024-01-01', 'year');
  f.seed.event(4, 4, null, null, 'unknown');
  f.seed.event(5, 4, 1, '2026-01-04', 'exact');
  f.seed.sermon(5, 'Deleted eventless', ids.w1, true);
  // The other workspace has its own unplaced event and eventless sermon: neither may leak in.
  f.seed.sermon(71, 'Beta unplaced', ids.w2);
  f.seed.event(6, 71, null, '2020-01-01', 'exact', ids.w2);
  f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [sermonId(70), ids.w2, 'Beta eventless']);
  const counts = () => ({ places: one(f, 'SELECT COUNT(*) AS n FROM places').n, sermons: one(f, 'SELECT COUNT(*) AS n FROM sermons').n, events: one(f, 'SELECT COUNT(*) AS n FROM preaching_events').n });
  const before = counts();
  const res = await f.places('viewer');
  assert.equal(res.json.fallback.event_count, 3, 'NULL-place events');
  assert.equal(res.json.fallback.eventless_sermon_count, 1, 'sermons with no event at all');
  assert.equal(res.json.fallback.sermon_count, 3, 'sermons 2, 3 and 4 have no location for some or all of their history');
  assert.deepEqual([res.json.fallback.first_preached_on, res.json.fallback.first_date_precision], ['2024-01-01', 'year']);
  assert.deepEqual([res.json.fallback.last_preached_on, res.json.fallback.last_date_precision], ['2025-06-01', 'month']);
  assert.deepEqual(counts(), before, 'reading the fallback creates no place, sermon or event');
  assert.ok(!res.json.places.some(p => p.display_name === 'No location'));
  assert.ok(res.json.fallback && !('id' in res.json.fallback));
  // A workspace with nothing at all reports zeros.
  const empty = await f.call('GET', `/api/workspaces/${ids.w2}/places`, 'owner2');
  assert.equal(empty.json.fallback.event_count, 1);
  f.db.execute('DELETE FROM preaching_events WHERE workspace_id = ?', [ids.w2]);
  f.db.execute('DELETE FROM sermons WHERE workspace_id = ?', [ids.w2]);
  const zero = await f.call('GET', `/api/workspaces/${ids.w2}/places`, 'owner2');
  assert.deepEqual([zero.json.fallback.event_count, zero.json.fallback.sermon_count, zero.json.fallback.eventless_sermon_count, zero.json.fallback.first_preached_on], [0, 0, 0, null]);
}));

test('GET /events?place_id=none lists only events with no location', () => withFixture(async f => {
  f.seed.sermon(2, 'Two');
  f.seed.event(2, 2, null, '2025-06-01', 'month');
  const none = await f.call('GET', f.w('/events?place_id=none'), 'viewer');
  assert.equal(none.status, 200);
  assert.deepEqual(none.json.events.map(e => e.id), [eventId(2)]);
  assert.equal(none.json.events[0].place_id, null);
  assert.equal((await f.call('GET', f.w('/events?place_id=nonsense'), 'viewer')).status, 400);
  assert.equal((await f.call('GET', f.w(`/events?place_id=${ids.place2}`), 'viewer')).status, 404);
}));

// ---------------------------------------------------------------- events and places

test('an event takes a real place of its workspace, or none; foreign places are refused', () => withFixture(async f => {
  const create = body => f.call('POST', f.w(`/sermons/${ids.sermon1}/events`), 'editor', body);
  const withPlace = await create({ preached_on: '2026-05-03', place_id: ids.place1 });
  assert.equal(withPlace.status, 201);
  assert.equal(withPlace.json.place_id, ids.place1);
  const without = await create({ preached_on: '2026-05-03' });
  assert.equal(without.status, 201);
  assert.equal(without.json.place_id, null);
  assert.equal((await create({ preached_on: '2026-05-04', place_id: null })).json.place_id, null);
  assert.equal((await create({ preached_on: '2026-05-05', place_id: ids.place2 })).status, 404, 'another workspace');
  assert.equal((await create({ preached_on: '2026-05-05', place_id: placeId(99) })).status, 404);
  assert.equal((await create({ preached_on: '2026-05-05', place_id: 'not-a-uuid' })).status, 400);
  // PATCH may move an event to another place of the workspace, or to none, but never to a foreign place.
  f.seed.place(3, 'Annex');
  const id = withPlace.json.id;
  assert.equal((await f.call('PATCH', f.w(`/events/${id}`), 'editor', { place_id: placeId(3) })).json.place_id, placeId(3));
  assert.equal((await f.call('PATCH', f.w(`/events/${id}`), 'editor', { place_id: null })).json.place_id, null);
  assert.equal((await f.call('PATCH', f.w(`/events/${id}`), 'editor', { place_id: ids.place2 })).status, 404);
  assert.equal(one(f, 'SELECT place_id FROM preaching_events WHERE id = ?', [id]).place_id, null);
}));

test('an exact duplicate occasion is refused with 409 duplicate_occasion and nothing is written', () => withFixture(async f => {
  const path = f.w(`/sermons/${ids.sermon1}/events`);
  const events = () => one(f, 'SELECT COUNT(*) AS n FROM preaching_events').n;
  const audits = () => one(f, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'event.create'").n;
  const base = { place_id: ids.place1, preached_on: '2026-05-10', raw_date: 'May 10', date_precision: 'exact' };
  assert.equal((await f.call('POST', path, 'editor', base)).status, 201);
  const [e0, a0] = [events(), audits()];
  const dup = await f.call('POST', path, 'editor', base);
  assert.deepEqual([dup.status, dup.json], [409, { error: 'duplicate_occasion' }]);
  // Version and occasion text are not part of the identity of an occasion.
  const dup2 = await f.call('POST', path, 'editor', { ...base, version_id: ids.version1, occasion: 'Evening' });
  assert.deepEqual([dup2.status, dup2.json.error], [409, 'duplicate_occasion']);
  assert.deepEqual([events(), audits()], [e0, a0], 'no event row and no audit row for a refused duplicate');
  // Any one differing part makes it a new occasion.
  f.seed.place(3, 'Annex');
  for (const change of [{ place_id: placeId(3) }, { place_id: null }, { preached_on: '2026-05-17' }, { raw_date: 'May 10th' }, { raw_date: null }, { date_precision: 'month', preached_on: '2026-05-01' }]) {
    const res = await f.call('POST', path, 'editor', { ...base, ...change });
    assert.equal(res.status, 201, JSON.stringify(change));
  }
  // Another sermon may repeat the same occasion.
  f.seed.sermon(2, 'Two');
  assert.equal((await f.call('POST', f.w(`/sermons/${sermonId(2)}/events`), 'editor', base)).status, 201);
}));

test('duplicate detection treats NULL place, date and raw_date as equal values', () => withFixture(async f => {
  const path = f.w(`/sermons/${ids.sermon1}/events`);
  assert.equal((await f.call('POST', path, 'editor', { preached_on: '2026-06-07' })).status, 201);
  assert.equal((await f.call('POST', path, 'editor', { preached_on: '2026-06-07' })).json.error, 'duplicate_occasion');
  assert.equal((await f.call('POST', path, 'editor', { raw_date: 'sometime in spring' })).status, 201);
  assert.equal((await f.call('POST', path, 'editor', { raw_date: 'sometime in spring' })).json.error, 'duplicate_occasion');
  assert.equal((await f.call('POST', path, 'editor', {})).status, 201);
  assert.equal((await f.call('POST', path, 'editor', {})).json.error, 'duplicate_occasion');
  assert.equal((await f.call('POST', path, 'editor', { date_precision: 'needs_review', preached_on: '2026-06-07' })).status, 201, 'a different precision is a different occasion');
  // The existing fixture event and its version association are untouched.
  assert.deepEqual({ ...one(f, 'SELECT version_id, place_id, preached_on, date_precision FROM preaching_events WHERE id = ?', [ids.event1]) },
    { version_id: ids.version1, place_id: ids.place1, preached_on: '2025-03-09', date_precision: 'exact' });
}));

test('merging places is unchanged: preview, counts, moved history and the recorded alias', () => withFixture(async f => {
  f.seed.place(3, 'Harbor');
  f.seed.sermon(2, 'Two');
  f.seed.event(2, 2, 3, '2026-02-01', 'exact');
  f.seed.event(3, 1, 3, '2026-03-01', 'exact');
  const preview = await f.call('GET', f.w(`/places/${placeId(3)}/merge-preview?target=${ids.place1}`), 'viewer');
  assert.equal(preview.status, 200);
  assert.deepEqual([preview.json.events_to_move, preview.json.resulting_event_count, preview.json.new_alias], [2, 3, 'Harbor']);
  const merged = await f.call('POST', f.w(`/places/${placeId(3)}/merge`), 'editor', { target_place_id: ids.place1 });
  assert.equal(merged.status, 200);
  assert.equal(merged.json.place.event_count, 3);
  assert.deepEqual(merged.json.place.aliases, ['Harbor']);
  assert.equal(one(f, 'SELECT COUNT(*) AS n FROM places WHERE id = ?', [placeId(3)]).n, 0);
  assert.equal(one(f, 'SELECT moved_event_count AS n FROM place_merges WHERE source_place_id = ?', [placeId(3)]).n, 2);
  assert.equal((await f.call('POST', f.w(`/places/${placeId(3)}/merge`), 'editor', { target_place_id: ids.place1 })).status, 404);
}));

// ---------------------------------------------------------------- thumbnails

test('thumbnail upload: Editor and above only; Viewers are refused before the body is read', () => withFixture(async f => {
  // A Viewer is turned away before the content type, the size or the body matter.
  for (const options of [{ bytes: PNG }, { bytes: text('not an image'), type: 'text/plain' }, { bytes: PNG, headers: { 'content-length': String(MAX_THUMBNAIL_BYTES + 1) } }]) {
    const res = await f.thumb('POST', 'viewer', options);
    assert.deepEqual([res.status, res.json.error], [403, 'forbidden']);
  }
  // The body stream is never pulled for a Viewer.
  let pulled = false;
  const stream = new ReadableStream({ pull(controller) { pulled = true; controller.enqueue(PNG); controller.close(); } }, { highWaterMark: 0 });
  const streamed = await handleRequest(new Request(origin + f.thumbPath(), {
    method: 'POST', duplex: 'half', body: stream,
    headers: { cookie: SESSION_COOKIE + '=' + f.tokens.viewer, origin, 'content-type': 'image/png' }
  }), f.env);
  assert.equal(streamed.status, 403);
  assert.equal(pulled, false, 'the Viewer body was read');
  assert.equal(f.bucket.keys().length, 0);
  assert.equal((await f.thumb('POST', null, { bytes: PNG })).status, 401);
  assert.equal((await f.thumb('POST', 'outsider', { bytes: PNG })).status, 404, 'a non-member sees a bare 404');
  assert.equal((await f.thumb('POST', 'owner2', { bytes: PNG })).status, 404, 'an Owner of another workspace');
  // A place id of the other workspace, named inside this one, is a 404 and stores nothing.
  const foreign = await f.thumb('POST', 'owner', { bytes: PNG, place: ids.place2 });
  assert.deepEqual([foreign.status, foreign.json], [404, { error: 'not_found' }]);
  assert.equal((await f.thumb('POST', 'owner', { bytes: PNG, place: placeId(99) })).status, 404);
  assert.equal(f.bucket.keys().length, 0);
  assert.equal(one(f, 'SELECT thumbnail_key AS k FROM places WHERE id = ?', [ids.place1]).k, null);
  assert.equal(f.auditActions().filter(a => a.startsWith('place.thumbnail')).length, 0);
  for (const actor of ['editor', 'admin', 'owner']) {
    const res = await f.thumb('POST', actor, { bytes: PNG });
    assert.equal(res.status, 200, actor);
  }
}));

test('thumbnail upload accepts only PNG, JPEG and WebP proven by magic bytes, up to 2 MB', () => withFixture(async f => {
  const refuse = async (label, status, options) => {
    const res = await f.thumb('POST', 'editor', options);
    assert.equal(res.status, status, label + ' ' + JSON.stringify(res.json));
    assert.equal(f.bucket.keys().length, 0, label + ' stored something');
    assert.equal(one(f, 'SELECT thumbnail_key AS k FROM places WHERE id = ?', [ids.place1]).k, null, label);
    return res;
  };
  await refuse('no content type', 415, { bytes: PNG, type: null });
  await refuse('text', 415, { bytes: PNG, type: 'text/plain' });
  await refuse('gif', 415, { bytes: text('GIF89a....'), type: 'image/gif' });
  await refuse('svg', 415, { bytes: text('<svg xmlns="http://www.w3.org/2000/svg"/>'), type: 'image/svg+xml' });
  await refuse('html as png', 415, { bytes: text('<html><script>alert(1)</script></html>'), type: 'image/png' });
  await refuse('svg as png', 415, { bytes: text('<svg onload="alert(1)"/>'), type: 'image/png' });
  await refuse('png bytes declared jpeg', 415, { bytes: PNG, type: 'image/jpeg' });
  await refuse('jpeg bytes declared webp', 415, { bytes: JPEG, type: 'image/webp' });
  await refuse('webp bytes declared png', 415, { bytes: WEBP, type: 'image/png' });
  await refuse('empty', 415, { bytes: new Uint8Array(0) });
  await refuse('RIFF but not WEBP', 415, { bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]), type: 'image/webp' });
  await refuse('truncated png magic', 415, { bytes: PNG.slice(0, 7) });
  assert.equal((await refuse('not_an_image code', 415, { bytes: text('plain'), type: 'image/png' })).json.error, 'not_an_image');
  assert.equal((await refuse('too large', 413, { bytes: padded(PNG, MAX_THUMBNAIL_BYTES + 1) })).json.max_bytes, MAX_THUMBNAIL_BYTES);
  await refuse('declared too large', 413, { bytes: PNG, headers: { 'content-length': String(MAX_THUMBNAIL_BYTES + 1) } });
  // Exactly the limit is accepted, and each real type is stored with its verified type.
  assert.equal((await f.thumb('POST', 'editor', { bytes: padded(PNG, MAX_THUMBNAIL_BYTES) })).status, 200);
  assert.equal((await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' })).status, 200);
  assert.equal((await f.thumb('POST', 'editor', { bytes: WEBP, type: 'image/webp; charset=binary' })).status, 200);
  assert.equal(one(f, 'SELECT thumbnail_content_type AS t FROM places WHERE id = ?', [ids.place1]).t, 'image/webp');
}));

test('a stored thumbnail lives in the private bucket under workspace and place, and is never exposed by key', () => withFixture(async f => {
  const res = await f.thumb('POST', 'editor', { bytes: PNG });
  assert.equal(res.status, 200);
  assert.deepEqual([res.json.place_id, res.json.has_thumbnail, res.json.content_type, res.json.bytes], [ids.place1, true, 'image/png', PNG.byteLength]);
  const [key] = f.bucket.keys();
  assert.equal(f.bucket.keys().length, 1);
  assert.ok(key.startsWith(`workspaces/${ids.w1}/places/${ids.place1}/`), key);
  assert.equal(f.bucket.types.get(key), 'image/png');
  assert.deepEqual([...f.bucket.objects.get(key)], [...PNG]);
  const row = one(f, 'SELECT thumbnail_key AS k, thumbnail_content_type AS t, thumbnail_updated_at AS u FROM places WHERE id = ?', [ids.place1]);
  assert.deepEqual([row.k, row.t, row.u !== null], [key, 'image/png', true]);
  const [list, one1, patched] = [await f.places('viewer'), await f.call('GET', f.w(`/places/${ids.place1}`), 'viewer'),
    await f.call('PATCH', f.w(`/places/${ids.place1}`), 'editor', { city: 'Cebu' })];
  for (const body of [res.text ?? JSON.stringify(res.json), list.text, one1.text, patched.text]) {
    assert.ok(!String(body).includes('workspaces/') && !String(body).includes(key), 'the storage key leaked');
  }
  assert.equal(list.json.places.find(p => p.id === ids.place1).has_thumbnail, true);
  assert.equal(list.json.places.find(p => p.id === ids.place1).thumbnail_key, undefined);
  assert.equal(list.json.places.find(p => p.id === ids.place1).thumbnail_content_type, undefined);
  assert.deepEqual(f.auditActions().filter(a => a.startsWith('place.thumbnail')), ['place.thumbnail_set']);
  const audit = one(f, "SELECT details_json AS d FROM audit_events WHERE action = 'place.thumbnail_set'");
  assert.deepEqual(JSON.parse(audit.d), { bytes: PNG.byteLength, content_type: 'image/png' });
}));

test('GET thumbnail streams to members only, privately, with the verified type and nosniff', () => withFixture(async f => {
  assert.equal((await f.thumb('GET', 'viewer')).status, 404, 'no thumbnail yet');
  await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' });
  for (const actor of ['viewer', 'editor', 'admin', 'owner']) {
    const res = await f.thumb('GET', actor);
    assert.equal(res.status, 200, actor);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.equal(res.headers.get('cache-control'), 'private, max-age=31536000');
    assert.match(res.headers.get('etag') ?? '', /^"v1-[0-9a-f]{16}"$/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-length'), String(JPEG.byteLength));
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(res.headers.get('vary') ?? '', /Cookie/i);
    assert.deepEqual([...res.body], [...JPEG]);
  }
  const anon = await f.thumb('GET', null);
  assert.equal(anon.status, 401);
  assert.equal(anon.body.byteLength < JPEG.byteLength + 200 && !anon.headers.get('content-type')?.startsWith('image/'), true);
  assert.equal((await f.thumb('GET', 'outsider')).status, 404);
  assert.equal((await f.thumb('GET', 'owner2')).status, 404);
  assert.equal((await f.thumb('GET', 'owner', { place: ids.place2 })).status, 404, 'a place of the other workspace');
  // The other workspace's own thumbnail is not reachable through this workspace's URL.
  await raw(f, 'POST', f.thumbPath(ids.place2, ids.w2), 'owner2', PNG, { 'content-type': 'image/png' });
  assert.equal((await raw(f, 'GET', f.thumbPath(ids.place2, ids.w2), 'owner2')).status, 200);
  assert.equal((await raw(f, 'GET', f.thumbPath(ids.place2, ids.w2), 'owner')).status, 404);
  // A missing object behind a row is a 404, not a crash.
  f.bucket.objects.clear();
  assert.equal((await f.thumb('GET', 'viewer')).status, 404);
}));

test('GET thumbnail is cached privately for a year and a new thumbnail_version is a new ETag', () => withFixture(async f => {
  await f.thumb('POST', 'editor', { bytes: PNG });
  const first = await f.thumb('GET', 'viewer');
  const etag = first.headers.get('etag');
  assert.match(first.headers.get('cache-control'), /^private, max-age=31536000$/);
  assert.doesNotMatch(first.headers.get('cache-control'), /public|no-store/);
  assert.equal((await f.thumb('GET', 'viewer')).headers.get('etag'), etag, 'the same image keeps its ETag');
  // The same bytes uploaded again are a new version (and a new object), so the browser must fetch them fresh.
  assert.equal((await f.thumb('POST', 'editor', { bytes: PNG })).json.thumbnail_version, 2);
  const second = await f.thumb('GET', 'viewer');
  assert.notEqual(second.headers.get('etag'), etag);
  assert.match(second.headers.get('etag'), /^"v2-/);
  // A different image is a different ETag again, and the old validator no longer matches.
  await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' });
  const third = await f.thumb('GET', 'viewer');
  assert.notEqual(third.headers.get('etag'), second.headers.get('etag'));
  const stale = await f.thumb('GET', 'viewer', { headers: { 'if-none-match': second.headers.get('etag') } });
  assert.equal(stale.status, 200, 'a stale validator is answered with the new image');
  assert.deepEqual([...stale.body], [...JPEG]);
  // A version bump alone (the counter is part of the tag) also changes it, even if the key were unchanged.
  f.db.execute('UPDATE places SET thumbnail_version = thumbnail_version + 1 WHERE id = ?', [ids.place1]);
  assert.notEqual((await f.thumb('GET', 'viewer')).headers.get('etag'), third.headers.get('etag'));
  // The storage key never appears in what the client sees.
  const key = one(f, 'SELECT thumbnail_key AS k FROM places WHERE id = ?', [ids.place1]).k;
  for (const value of third.headers.values()) assert.equal(String(value).includes(key), false);
}));

test('GET thumbnail answers If-None-Match with a 304 for members only and without reading the object', () => withFixture(async f => {
  await f.thumb('POST', 'editor', { bytes: PNG });
  const etag = (await f.thumb('GET', 'viewer')).headers.get('etag');
  let reads = 0;
  const get = f.bucket.get.bind(f.bucket);
  f.bucket.get = async key => { reads++; return get(key); };
  for (const actor of ['viewer', 'editor', 'owner']) {
    for (const header of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const res = await f.thumb('GET', actor, { headers: { 'if-none-match': header } });
      assert.equal(res.status, 304, `${actor} ${header}`);
      assert.equal(res.body.byteLength, 0);
      assert.equal(res.headers.get('etag'), etag);
      assert.equal(res.headers.get('cache-control'), 'private, max-age=31536000');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.match(res.headers.get('vary') ?? '', /Cookie/i);
    }
  }
  assert.equal(reads, 0, 'a 304 never reads the object');
  for (const header of ['"nope"', '*', '']) assert.equal((await f.thumb('GET', 'viewer', { headers: { 'if-none-match': header } })).status, 200, header);
  // The validator is no way around membership: the same header gets nothing for a stranger or without a session.
  const anon = await f.thumb('GET', null, { type: null, headers: { 'if-none-match': etag } });
  assert.equal(anon.status, 401);
  assert.equal(anon.headers.get('etag'), null);
  for (const actor of ['outsider', 'owner2']) {
    const res = await f.thumb('GET', actor, { headers: { 'if-none-match': etag } });
    assert.equal(res.status, 404, actor);
    assert.equal(res.headers.get('etag'), null);
  }
  assert.equal((await f.thumb('GET', 'owner', { place: ids.place2, headers: { 'if-none-match': etag } })).status, 404, 'a place of another workspace');
  // Once the thumbnail is deleted a stored validator no longer yields 304, and the 404 is not cacheable for a year.
  await f.thumb('DELETE', 'editor');
  const gone = await f.thumb('GET', 'viewer', { headers: { 'if-none-match': etag } });
  assert.equal(gone.status, 404);
  assert.doesNotMatch(gone.headers.get('cache-control') ?? '', /max-age=31536000/);
}));

test('replacing a thumbnail removes the old object; DELETE removes it and records audit events', () => withFixture(async f => {
  await f.thumb('POST', 'editor', { bytes: PNG });
  const [first] = f.bucket.keys();
  await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' });
  assert.equal(f.bucket.keys().length, 1, 'only the new object remains');
  assert.ok(!f.bucket.objects.has(first));
  // Uploading the identical bytes again keeps the one object.
  await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' });
  assert.equal(f.bucket.keys().length, 1);
  assert.equal((await f.thumb('GET', 'viewer')).headers.get('content-type'), 'image/jpeg');

  assert.equal((await f.thumb('DELETE', 'viewer')).status, 403);
  assert.equal((await f.thumb('DELETE', null)).status, 401);
  assert.equal((await f.thumb('DELETE', 'outsider')).status, 404);
  assert.equal((await f.thumb('DELETE', 'owner', { place: ids.place2 })).status, 404);
  assert.equal(f.bucket.keys().length, 1, 'refused deletes remove nothing');
  const gone = await f.thumb('DELETE', 'editor');
  assert.deepEqual([gone.status, gone.json], [200, { deleted: true, place_id: ids.place1 }]);
  assert.equal(f.bucket.keys().length, 0);
  assert.deepEqual({ ...one(f, 'SELECT thumbnail_key AS k, thumbnail_content_type AS t, thumbnail_updated_at AS u FROM places WHERE id = ?', [ids.place1]) }, { k: null, t: null, u: null });
  assert.equal((await f.thumb('GET', 'viewer')).status, 404);
  assert.equal((await f.thumb('DELETE', 'editor')).status, 404, 'nothing left to delete');
  assert.equal((await f.places()).json.places.find(p => p.id === ids.place1).has_thumbnail, false);
  assert.deepEqual(f.auditActions().filter(a => a.startsWith('place.thumbnail')), ['place.thumbnail_set', 'place.thumbnail_set', 'place.thumbnail_set', 'place.thumbnail_delete']);
}));

test('a failed database write after the upload leaves no orphan object', () => withFixture(async f => {
  const real = f.env.DB.batch.bind(f.env.DB);
  f.env.DB.batch = async () => { throw new Error('database unavailable'); };
  const failed = await f.thumb('POST', 'editor', { bytes: PNG }).catch(error => ({ status: 'threw', error }));
  f.env.DB.batch = real;
  assert.notEqual(failed.status, 200, 'the upload must not report success');
  assert.equal(f.bucket.keys().length, 0);
  assert.equal(one(f, 'SELECT thumbnail_key AS k FROM places WHERE id = ?', [ids.place1]).k, null);
}));

test('merging a place away deletes its thumbnail object; the target keeps its own', () => withFixture(async f => {
  f.seed.place(3, 'Harbor');
  await f.thumb('POST', 'editor', { bytes: PNG, place: placeId(3) });
  await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg', place: ids.place1 });
  const keys = f.bucket.keys();
  assert.equal(keys.length, 2);
  const merged = await f.call('POST', f.w(`/places/${placeId(3)}/merge`), 'editor', { target_place_id: ids.place1 });
  assert.equal(merged.status, 200);
  assert.equal(f.bucket.keys().length, 1);
  assert.ok(f.bucket.keys()[0].includes(ids.place1));
  assert.equal((await f.thumb('GET', 'viewer')).headers.get('content-type'), 'image/jpeg');
}));
// ---------------------------------------------------------------- thumbnail_version and has_pdf contracts

test('places expose thumbnail_version (null without an image, never reset) and never the timestamp or key', () => withFixture(async f => {
  const read = async () => (await f.places('viewer')).json.places.find(p => p.id === ids.place1);
  const created = await f.call('POST', f.w('/places'), 'editor', { display_name: 'Fresh' });
  assert.equal(created.json.thumbnail_version, null);
  assert.equal(created.json.has_thumbnail, false);
  assert.equal((await read()).thumbnail_version, null);

  const first = await f.thumb('POST', 'editor', { bytes: PNG });
  assert.equal(first.json.thumbnail_version, 1);
  for (const place of [await read(), (await f.call('GET', f.w(`/places/${ids.place1}`), 'viewer')).json]) {
    assert.equal(place.thumbnail_version, 1);
    assert.equal(place.has_thumbnail, true);
    assert.equal('thumbnail_updated_at' in place, false);
    assert.equal('thumbnail_key' in place, false);
  }
  assert.equal((await f.call('PATCH', f.w(`/places/${ids.place1}`), 'editor', { city: 'Cebu' })).json.thumbnail_version, 1, 'an edit does not bump it');
  assert.equal((await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' })).json.thumbnail_version, 2);
  assert.equal((await read()).thumbnail_version, 2);
  assert.equal((await f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' })).json.thumbnail_version, 3, 'even identical bytes are a new version');
  await f.thumb('DELETE', 'editor');
  const gone = await read();
  assert.deepEqual([gone.has_thumbnail, gone.thumbnail_version], [false, null]);
  assert.equal((await f.thumb('POST', 'editor', { bytes: PNG })).json.thumbnail_version, 4, 'the counter is not reset by a delete');
  // A refused upload changes nothing.
  assert.equal((await f.thumb('POST', 'editor', { bytes: text('nope') })).status, 415);
  assert.equal((await read()).thumbnail_version, 4);
}));

test('sermon rows carry has_pdf: true only for a stored PDF version whose access is not revoked', () => withFixture(async f => {
  const addVersion = (id, sermon, type, { key = null, state = 'not_indexed', workspace = ids.w1 } = {}) => f.db.execute(
    'INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state,google_document_id) VALUES (?,?,?,?,?,?,?,?)',
    [id, workspace, sermon, 'v-' + id.slice(-3), type, key, state, type === 'google_doc' ? 'doc-' + id.slice(-8) + '-padding' : null]);
  const vid = n => u('d', 200 + n);
  const hasPdf = async sermon => {
    const list = (await f.call('GET', f.w('/sermons?archived=include'), 'viewer')).json.sermons.find(s => s.id === sermon);
    const detail = (await f.call('GET', f.w(`/sermons/${sermon}`), 'viewer')).json;
    assert.equal(typeof list.has_pdf, 'boolean');
    assert.equal(list.has_pdf, detail.has_pdf, 'list and detail agree');
    return list.has_pdf;
  };
  // The fixture sermon has only a Google Doc version.
  assert.equal(await hasPdf(ids.sermon1), false, 'a Google Doc is not a PDF');
  addVersion(vid(1), ids.sermon1, 'pdf');
  assert.equal(await hasPdf(ids.sermon1), false, 'a PDF version still waiting for its file');
  f.db.execute('UPDATE sermon_versions SET r2_object_key = ?, indexing_state = ? WHERE id = ?', ['private/key-one.pdf', 'revoked', vid(1)]);
  assert.equal(await hasPdf(ids.sermon1), false, 'a revoked PDF is not available');
  f.db.execute('UPDATE sermon_versions SET indexing_state = ? WHERE id = ?', ['awaiting_consent', vid(1)]);
  assert.equal(await hasPdf(ids.sermon1), true, 'a stored PDF awaiting consent can be downloaded');
  for (const state of ['not_indexed', 'queued', 'indexed', 'failed']) {
    f.db.execute('UPDATE sermon_versions SET indexing_state = ? WHERE id = ?', [state, vid(1)]);
    assert.equal(await hasPdf(ids.sermon1), true, state);
  }
  // One revoked and one live PDF: available.
  addVersion(vid(2), ids.sermon1, 'pdf', { key: 'private/key-two.pdf', state: 'revoked' });
  assert.equal(await hasPdf(ids.sermon1), true);
  f.db.execute('UPDATE sermon_versions SET indexing_state = ? WHERE id = ?', ['revoked', vid(1)]);
  assert.equal(await hasPdf(ids.sermon1), false, 'every PDF revoked');
  // A key on a non-PDF version does not count.
  addVersion(vid(3), ids.sermon1, 'google_doc', { key: 'private/key-three.pdf' });
  assert.equal(await hasPdf(ids.sermon1), false);
  // Another sermon's or another workspace's PDF does not leak across.
  f.seed.sermon(2, 'Other sermon');
  addVersion(vid(4), sermonId(2), 'pdf', { key: 'private/key-four.pdf' });
  assert.equal(await hasPdf(sermonId(2)), true);
  assert.equal(await hasPdf(ids.sermon1), false);
  addVersion(vid(5), ids.sermon2, 'pdf', { key: 'private/key-five.pdf', workspace: ids.w2 });
  assert.equal(await hasPdf(ids.sermon1), false);
  // Object keys never appear in a sermon response.
  for (const path of ['/sermons?archived=include', `/sermons/${sermonId(2)}`, `/sermons/${ids.sermon1}`]) {
    const res = await f.call('GET', f.w(path), 'viewer');
    assert.ok(!res.text.includes('private/key') && !res.text.includes('r2_object_key'), path);
  }
}));

// ---------------------------------------------------------------- archived sermons (A21)

/** An archived sermon with a place-1 event, a NULL-place event, and a second archived sermon with no events at all. */
function seedArchived(f) {
  f.seed.sermon(2, 'Archived with events'); f.seed.sermon(3, 'Archived eventless');
  f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id IN (?, ?)', [sermonId(2), sermonId(3)]);
  f.seed.event(2, 2, 1, '2020-01-05', 'exact');
  f.seed.event(3, 2, null, '2019-01-01', 'year');
}

test('places list, get and counts leave archived sermons out by default and take them with include_archived=true', () => withFixture(async f => {
  const harborIn = async q => (await f.call('GET', f.w('/places' + q), 'viewer')).json.places.find(p => p.id === ids.place1);
  const before = await harborIn('');
  seedArchived(f);
  const fields = p => [p.event_count, p.sermon_count, p.first_preached_on, p.last_preached_on];
  assert.deepEqual(fields(await harborIn('')), fields(before), 'default: archived sermons are not counted');
  assert.deepEqual(fields(await harborIn('?include_archived=false')), fields(before));
  const included = await harborIn('?include_archived=true');
  assert.equal(included.event_count, before.event_count + 1);
  assert.equal(included.sermon_count, before.sermon_count + 1);
  assert.deepEqual([included.first_preached_on, included.first_date_precision], ['2020-01-05', 'exact'], 'the archived event now sets the first date');
  const one = async q => (await f.call('GET', f.w('/places/' + ids.place1 + q), 'viewer')).json;
  assert.deepEqual(fields(await one('')), fields(before));
  assert.deepEqual(fields(await one('?include_archived=true')), fields(included));
  // Restoring the sermon puts it back in the default counts.
  f.db.execute('UPDATE sermons SET archived_at = NULL WHERE id = ?', [sermonId(2)]);
  assert.deepEqual(fields(await harborIn('')), fields(included));
  for (const bad of ['?include_archived=maybe', '?include_archived=1', '?include_archived=']) {
    assert.equal((await f.call('GET', f.w('/places' + bad), 'viewer')).status, 400, bad);
    assert.equal((await f.call('GET', f.w('/places/' + ids.place1 + bad), 'viewer')).status, 400, bad);
  }
}));

test('the fallback summary excludes archived sermons by default and includes them with include_archived=true', () => withFixture(async f => {
  const fallback = async q => (await f.call('GET', f.w('/places' + q), 'viewer')).json.fallback;
  const before = await fallback('');
  seedArchived(f);
  assert.deepEqual(await fallback(''), before, 'default: archived NULL-place events and event-less sermons are not counted');
  const included = await fallback('?include_archived=true');
  assert.equal(included.event_count, before.event_count + 1, 'the archived NULL-place event');
  assert.equal(included.eventless_sermon_count, before.eventless_sermon_count + 1, 'the archived event-less sermon');
  assert.equal(included.sermon_count, before.sermon_count + 2);
  assert.deepEqual([included.first_preached_on, included.first_date_precision], ['2019-01-01', 'year']);
}));

test('location history leaves archived sermons out by default and takes them with include_archived=true', () => withFixture(async f => {
  seedArchived(f);
  const ids_ = async q => (await f.call('GET', f.w('/events' + q), 'viewer')).json.events.map(e => e.id);
  assert.ok(!(await ids_('?place_id=' + ids.place1)).includes(eventId(2)));
  assert.ok((await ids_('?place_id=' + ids.place1 + '&include_archived=true')).includes(eventId(2)));
  assert.ok(!(await ids_('?place_id=none')).includes(eventId(3)));
  assert.ok((await ids_('?place_id=none&include_archived=true')).includes(eventId(3)));
  // The unfiltered calendar is not a location history: it keeps listing archived sermons, flagged.
  assert.ok((await ids_('')).includes(eventId(2)));
  assert.equal((await f.call('GET', f.w('/events?include_archived=maybe'), 'viewer')).status, 400);
}));

// ---------------------------------------------------------------- places pagination (A29 / F35)

/** Follows next_cursor until it is null; returns every page body. */
async function walkPlaces(f, query = '') {
  const pages = [];
  let cursor = null;
  do {
    const path = f.w('/places') + '?' + [query, cursor ? 'cursor=' + encodeURIComponent(cursor) : ''].filter(Boolean).join('&');
    const res = await f.call('GET', path, 'viewer');
    assert.equal(res.status, 200, JSON.stringify(res.json));
    pages.push(res.json);
    cursor = res.json.next_cursor;
  } while (cursor);
  return pages;
}
const placeNo = n => ({ id: placeId(n), name: `${n % 3 === 0 ? 'alpha' : 'Alpha'} ${String(n).padStart(4, '0')}` });

test('GET /places pages past 500 with next_cursor; every location is reachable and in stable order', () => withFixture(async f => {
  for (let n = 1; n <= 523; n++) f.seed.place(n + 10, placeNo(n).name);
  const pages = await walkPlaces(f);
  assert.deepEqual(pages.map(p => p.places.length), [500, 24], 'default page is 500, then the rest (523 new + Harbor Chapel)');
  assert.equal(typeof pages[0].next_cursor, 'string');
  assert.equal(pages[1].next_cursor, null);
  for (const page of pages) assert.ok(page.fallback && 'event_count' in page.fallback, 'every page keeps the response shape');
  const all = pages.flatMap(p => p.places);
  assert.equal(new Set(all.map(p => p.id)).size, 524, 'no place repeats');
  const stored = f.db.query('SELECT id FROM places WHERE workspace_id = ?', [ids.w1]).map(r => r.id).sort();
  assert.deepEqual(all.map(p => p.id).sort(), stored, 'no place is missing');
  const names = all.map(p => p.display_name.toLowerCase());
  assert.deepEqual(names, [...names].sort(), 'ordered by name ignoring case');
  const last = all[all.length - 1];
  assert.equal((await f.call('GET', f.w(`/places/${last.id}`), 'viewer')).json.id, last.id, 'a place beyond the first 500 opens its detail');
}));

test('sermon detail and /sermons/:id/events return every occasion past 500, including the latest and its location', () => withFixture(async f => {
  f.seed.place(90, 'Late Chapel');
  for (let n = 1; n <= 501; n++) {
    const day = new Date(Date.UTC(2090, 0, n)).toISOString().slice(0, 10);
    f.seed.event(1000 + n, 1, n === 501 ? 90 : null, day, 'exact');
  }
  const total = one(f, 'SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [ids.sermon1]).n;
  const detail = await f.call('GET', f.w(`/sermons/${ids.sermon1}`), 'viewer');
  const listed = await f.call('GET', f.w(`/sermons/${ids.sermon1}/events`), 'viewer');
  for (const events of [detail.json.preaching_events, listed.json.events]) {
    assert.equal(events.length, total, 'every stored event is returned');
    assert.equal(new Set(events.map(e => e.id)).size, total, 'no event repeats across pages');
    assert.equal(events[events.length - 1].place_name, 'Late Chapel', 'the latest occasion and its location are present');
  }
}));

test('GET /places takes limit and cursor, and a walk survives inserts between pages', () => withFixture(async f => {
  for (let n = 1; n <= 12; n++) f.seed.place(n + 10, placeNo(n).name);
  const first = await f.call('GET', f.w('/places?limit=5'), 'viewer');
  assert.equal(first.json.places.length, 5);
  f.seed.place(50, 'AAA inserted before the cursor');
  f.seed.place(51, 'zzz inserted after the cursor');
  const seen = first.json.places.map(p => p.id);
  let cursor = first.json.next_cursor;
  while (cursor) {
    const res = await f.call('GET', f.w('/places?limit=5&cursor=' + encodeURIComponent(cursor)), 'viewer');
    seen.push(...res.json.places.map(p => p.id));
    cursor = res.json.next_cursor;
  }
  assert.equal(new Set(seen).size, seen.length, 'nothing is repeated');
  assert.ok(seen.includes(placeId(51)), 'a place added after the cursor shows up');
  assert.ok(!seen.includes(placeId(50)), 'one sorted before the cursor was already passed');
  for (let n = 1; n <= 12; n++) assert.ok(seen.includes(placeId(n + 10)), 'no existing place skipped');
  const exact = await f.call('GET', f.w('/places?limit=15'), 'viewer'); // Harbor Chapel + 12 + 2 inserted
  assert.equal(exact.json.next_cursor, null, 'a page that holds everything has no next cursor');
  await f.call('POST', f.w('/places'), 'editor', { display_name: 'Café Zürich 日本' });
  let walked = 0, c2 = null;
  do {
    const res = await f.call('GET', f.w('/places?limit=1' + (c2 ? '&cursor=' + encodeURIComponent(c2) : '')), 'viewer');
    walked += res.json.places.length; c2 = res.json.next_cursor;
  } while (c2);
  assert.equal(walked, one(f, 'SELECT COUNT(*) AS n FROM places WHERE workspace_id = ?', [ids.w1]).n, 'a one-at-a-time walk visits every place, including one with a non-ASCII name');
}));

test('GET /places refuses a bad limit or cursor and never mixes workspaces across pages', () => withFixture(async f => {
  const b64url = value => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const bad = ['limit=0', 'limit=501', 'limit=-1', 'limit=abc', 'limit=', 'cursor=', 'cursor=%%%', 'cursor=' + b64url('x'), 'cursor=' + b64url([1, 2]),
    'cursor=' + b64url(['a', 'not-a-uuid']), 'cursor=' + b64url(['a', placeId(1), 'extra'])];
  for (const query of bad) assert.equal((await f.call('GET', f.w('/places?' + query), 'viewer')).status, 400, query);
  const forged = await f.call('GET', f.w('/places?cursor=' + b64url(['', ids.place2])), 'viewer');
  assert.equal(forged.status, 200);
  assert.ok(!forged.json.places.some(p => p.id === ids.place2), 'a cursor naming a foreign place leaks nothing');
}));

// ---------------------------------------------------------------- thumbnail concurrency (A29 / F36)

test('two uploads at once: one wins, the other gets 409, and the current row always has its object', () => withFixture(async f => {
  assert.equal((await f.thumb('POST', 'editor', { bytes: PNG })).status, 200);
  let arrived = 0, open;
  const gate = new Promise(resolve => { open = resolve; });
  f.bucket.onPut = async () => { if (++arrived === 2) open(); await gate; };
  // Both read the same current image (A). One replaces it with B, the other re-uploads A.
  const [b, again] = await Promise.all([f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' }), f.thumb('POST', 'editor', { bytes: PNG })]);
  f.bucket.onPut = null;
  assert.deepEqual([b.status, again.status].sort(), [200, 409]);
  const loser = b.status === 409 ? b : again;
  assert.equal(loser.json.error, 'thumbnail_changed');
  const winnerBytes = b.status === 200 ? JPEG : PNG;
  const row = one(f, 'SELECT thumbnail_key AS k, thumbnail_version AS v FROM places WHERE id = ?', [ids.place1]);
  assert.equal(row.v, 2, 'exactly one replacement committed');
  assert.ok(f.bucket.objects.has(row.k), 'the object the row points at exists');
  assert.deepEqual(f.bucket.keys(), [row.k], 'the loser object and the replaced one are gone, nothing else lingers');
  const got = await f.thumb('GET', 'viewer');
  assert.equal(got.status, 200);
  assert.deepEqual([...got.body], [...winnerBytes]);
  assert.equal(f.auditActions().filter(a => a === 'place.thumbnail_set').length, 2, 'the loser is not audited');
}));

test('a DELETE that is still cleaning up cannot remove an image uploaded in the meantime', () => withFixture(async f => {
  assert.equal((await f.thumb('POST', 'editor', { bytes: PNG })).status, 200);
  let reached, release;
  const atDelete = new Promise(resolve => { reached = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  f.bucket.onDelete = async () => { f.bucket.onDelete = null; reached(); await hold; };
  const removing = f.thumb('DELETE', 'editor');
  await atDelete; // the row is already cleared; the old object is not yet removed
  const upload = await f.thumb('POST', 'editor', { bytes: PNG }); // the very same bytes as before
  assert.equal(upload.status, 200);
  release();
  assert.equal((await removing).status, 200);
  const row = one(f, 'SELECT thumbnail_key AS k FROM places WHERE id = ?', [ids.place1]);
  assert.ok(row.k && f.bucket.objects.has(row.k), 'the new image survives the old delete');
  assert.deepEqual(f.bucket.keys(), [row.k]);
  assert.equal((await f.thumb('GET', 'viewer')).status, 200);
}));

test('an upload that loses to a DELETE removes only its own object and returns 409', () => withFixture(async f => {
  assert.equal((await f.thumb('POST', 'editor', { bytes: PNG })).status, 200);
  let reached, release;
  const atPut = new Promise(resolve => { reached = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  f.bucket.onPut = async () => { f.bucket.onPut = null; reached(); await hold; };
  const uploading = f.thumb('POST', 'editor', { bytes: JPEG, type: 'image/jpeg' });
  await atPut; // the new object is stored, the row not yet swapped
  assert.equal((await f.thumb('DELETE', 'editor')).status, 200);
  release();
  const lost = await uploading;
  assert.deepEqual([lost.status, lost.json.error], [409, 'thumbnail_changed']);
  assert.equal(f.bucket.keys().length, 0, 'no object is left behind');
  assert.equal((await f.thumb('GET', 'viewer')).status, 404);
  assert.deepEqual(f.auditActions().filter(a => a.startsWith('place.thumbnail')), ['place.thumbnail_set', 'place.thumbnail_delete']);
}));

test('a DELETE that finds the image replaced under it returns 409 and keeps the new object', () => withFixture(async f => {
  assert.equal((await f.thumb('POST', 'editor', { bytes: PNG })).status, 200);
  const replacement = 'workspaces/' + ids.w1 + '/places/' + ids.place1 + '/thumbnail-replacement.jpg';
  const real = f.env.DB.batch.bind(f.env.DB);
  f.env.DB.batch = async statements => {
    f.env.DB.batch = real; // once: the competing upload lands between the DELETE's read and its write
    f.bucket.objects.set(replacement, JPEG);
    f.db.execute("UPDATE places SET thumbnail_key = ?, thumbnail_content_type = 'image/jpeg', thumbnail_version = thumbnail_version + 1 WHERE id = ?", [replacement, ids.place1]);
    return real(statements);
  };
  const res = await f.thumb('DELETE', 'editor');
  assert.deepEqual([res.status, res.json.error], [409, 'thumbnail_changed']);
  assert.ok(f.bucket.objects.has(replacement), 'the current image was not removed');
  assert.equal(one(f, 'SELECT thumbnail_key AS k FROM places WHERE id = ?', [ids.place1]).k, replacement);
  assert.equal(f.auditActions().filter(a => a === 'place.thumbnail_delete').length, 0);
}));
