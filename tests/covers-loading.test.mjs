// Cover loading on the Library: which photos load at once, which wait, what a cover makes no request for, and what the
// thumbnail URL is keyed by. Run under the fake DOM, so these check the markup the browser is given.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDocument, all } from './helpers/fake-dom.mjs';
import { firstRowCount, libraryPage } from '../public/assets/js/views/library.js';
import { locationCoverArt, locationMiniArt, thumbnailSrc } from '../public/assets/js/views/covers.js';
import { createApi } from '../public/assets/js/api.js';
import { createLibraryClient } from '../public/assets/js/data.js';

const client = { placeThumbnailHref: (id, v) => `/thumbs/${id}?v=${v}` };
const photo = (n, version = 1) => ({ id: `p${n}`, display_name: `Hall ${n}`, has_thumbnail: true, thumbnail_version: version, sermon_count: 30 - n, event_count: 1, last_preached_on: null });
const plain = n => ({ id: `p${n}`, display_name: `Hall ${n}`, has_thumbnail: false, thumbnail_version: null, sermon_count: 30 - n, event_count: 1, last_preached_on: null });
const imgs = (node, cls) => all(node, e => e.tag === 'img' && e.hasClass(cls));

function mount({ places, view = 'covers', width }) {
  globalThis.document = new FakeDocument();
  if (width !== undefined) globalThis.innerWidth = width;
  const page = libraryPage({
    state: { role: 'viewer', items: [], events: [], places, fallback: { event_count: 0, sermon_count: 0, eventless_sermon_count: 0 }, locationQuery: '' },
    client, view, announce() {}, setHash() {}, setLocationView() {}, addPreaching() {}, newLocation() {}, editLocation() {}, setLocationFilters() {}
  });
  globalThis.document.body.append(page);
  return page;
}
const cleanup = () => { delete globalThis.document; delete globalThis.innerWidth; };

test('first-row cover photos load eagerly at high priority and every later photo is lazy and async', () => {
  try {
    const page = mount({ places: Array.from({ length: 10 }, (_, i) => photo(i)), width: 390 });
    const covers = imgs(page, 'location-cover-img');
    assert.equal(covers.length, 10);
    assert.equal(firstRowCount(), 2, 'two columns on a phone');
    covers.forEach((img, i) => {
      assert.equal(img.getAttribute('decoding'), 'async', `cover ${i}`);
      if (i < 2) {
        assert.equal(img.getAttribute('loading'), 'eager', `cover ${i}`);
        assert.equal(img.getAttribute('fetchpriority'), 'high', `cover ${i}`);
      } else {
        assert.equal(img.getAttribute('loading'), 'lazy', `cover ${i}`);
        assert.notEqual(img.getAttribute('fetchpriority'), 'high', `cover ${i}`);
      }
    });
  } finally { cleanup(); }
});

test('the first row is as wide as the window: two on a phone, up to six on a wide screen', () => {
  try {
    for (const [width, expected] of [[0, 2], [390, 2], [720, 2], [721, 3], [1024, 4], [1440, 6], [3000, 6]]) {
      globalThis.innerWidth = width;
      assert.equal(firstRowCount(), expected, `${width}px`);
    }
    const page = mount({ places: Array.from({ length: 12 }, (_, i) => photo(i)), width: 1024 });
    const eager = imgs(page, 'location-cover-img').filter(img => img.getAttribute('loading') === 'eager');
    assert.equal(eager.length, 4);
  } finally { cleanup(); }
});

test('every cover photo carries explicit width and height, so nothing shifts when it arrives', () => {
  try {
    const page = mount({ places: [photo(1), photo(2), photo(3)], width: 390 });
    for (const img of imgs(page, 'location-cover-img')) {
      assert.match(img.getAttribute('width'), /^\d+$/);
      assert.match(img.getAttribute('height'), /^\d+$/);
    }
    for (const size of ['sm', 'lg']) {
      const mini = all(locationMiniArt(photo(1), client, { size }), e => e.tag === 'img')[0];
      assert.match(mini.getAttribute('width'), /^\d+$/, size);
      assert.match(mini.getAttribute('height'), /^\d+$/, size);
      assert.equal(mini.getAttribute('loading'), 'lazy', `${size} mini photo waits by default`);
      assert.equal(mini.getAttribute('decoding'), 'async');
    }
  } finally { cleanup(); }
});

test('an illustrated cover is markup only: no image element and no URL', () => {
  try {
    const page = mount({ places: [plain(1), plain(2), photo(3)], width: 390 });
    const cards = all(page, e => e.hasAttribute('data-location-card'));
    assert.equal(cards.length, 3);
    assert.equal(all(cards[0], e => e.tag === 'img').length, 0);
    assert.equal(all(cards[1], e => e.tag === 'img').length, 0);
    assert.equal(all(cards[2], e => e.tag === 'img').length, 1);
    assert.equal(all(page, e => e.tag === 'img' && /^\/thumbs\/p[12]\?/.test(e.getAttribute('src'))).length, 0);
    const art = locationCoverArt(plain(9), client);
    assert.equal(all(art, e => e.tag === 'img').length, 0);
    assert.equal(all(locationMiniArt(plain(9), client), e => e.tag === 'img').length, 0);
    // A place the server says has a photo but whose URL cannot be built still shows the illustrated cover.
    assert.equal(thumbnailSrc(photo(1), {}), null);
    assert.equal(thumbnailSrc({ ...photo(1), isFallback: true }, client), null);
  } finally { cleanup(); }
});

test('quick rows put the first few photos at high priority and the rest are lazy', () => {
  try {
    const page = mount({ places: Array.from({ length: 9 }, (_, i) => photo(i)), view: 'rows', width: 390 });
    const minis = imgs(page, 'location-mini-img');
    assert.equal(minis.length, 9);
    assert.deepEqual(minis.map(img => img.getAttribute('loading')), ['eager', 'eager', 'eager', 'eager', 'eager', 'eager', 'lazy', 'lazy', 'lazy']);
    assert.equal(minis[0].getAttribute('fetchpriority'), 'high');
    assert.notEqual(minis[8].getAttribute('fetchpriority'), 'high');
  } finally { cleanup(); }
});

test('the thumbnail URL is keyed by thumbnail_version, so a replaced image is a new URL and an unchanged one is not', () => {
  assert.equal(thumbnailSrc(photo(1, 3), client), '/thumbs/p1?v=3');
  assert.notEqual(thumbnailSrc(photo(1, 3), client), thumbnailSrc(photo(1, 4), client));
  assert.equal(thumbnailSrc({ ...photo(1, 3), updated_at: '2030-01-01', name: 'renamed' }, client), '/thumbs/p1?v=3', 'an edit that is not an upload keeps the URL');
  // The real client builds the same-origin path, version in the query, never a public or absolute URL.
  const real = createLibraryClient(createApi(), 'w1');
  assert.equal(real.placeThumbnailHref('p1', 3), '/api/workspaces/w1/places/p1/thumbnail?v=3');
  assert.equal(real.placeThumbnailHref('p1', 0), '/api/workspaces/w1/places/p1/thumbnail?v=0', 'a version of 0 is still a version, never an unversioned one-year-cached URL');
});
