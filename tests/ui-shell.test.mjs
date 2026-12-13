// UI shell tests: Worker gating of the static app, static asset hygiene, the pure client
// models, and the whole client app run under a tiny fake DOM against the real API handler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, extname } from 'node:path';
import { handleRequest } from '../src/auth/app.ts';
import { sha256, SESSION_COOKIE } from '../src/auth/security.ts';
import { fixture, ids, origin } from './helpers/library-fixture.mjs';
import { contrast, hex, over, rule, variables } from './helpers/contrast.mjs';

const root = new URL('../', import.meta.url).pathname;
// The Add preaching dialog has two comboboxes (sermon title, then Location): this is the Location one.
const locationCombo = dialog => one(dialog, e => e.getAttribute('role') === 'combobox' && e.getAttribute('placeholder') === 'Search locations');
const publicDir = join(root, 'public');
const J = path => join(publicDir, 'assets/js', path);


// ---------------------------------------------------------------- minimal fake DOM

class FakeText {
  constructor(text) { this.nodeType = 3; this.text = text; this.parent = null; }
  get textContent() { return this.text; }
}
class FakeElement {
  constructor(doc, tag) {
    this.doc = doc; this.tag = tag; this.nodeType = 1; this.attrs = new Map(); this.children = [];
    this.parent = null; this.listeners = {}; this.open = false; this._value = undefined;
    this.style = { setProperty: (name, value) => { (this.styles ||= {})[name] = value; } };
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  hasClass(name) { return (this.attrs.get('class') || '').split(/\s+/).includes(name); }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  dispatch(type, event = {}) {
    const e = { type, target: this, preventDefault() {}, ...event };
    for (const handler of this.listeners[type] || []) handler(e);
  }
  dispatchEvent(event) { this.dispatch(event.type, event); return true; }
  adopt(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = this;
    return node;
  }
  append(...nodes) { for (const node of nodes) this.children.push(this.adopt(typeof node === 'string' ? new FakeText(node) : node)); }
  replaceChildren(...nodes) { for (const child of this.children) child.parent = null; this.children = []; this.append(...nodes); }
  remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } }
  get isConnected() { let node = this; while (node.parent) node = node.parent; return node === this.doc.body; }
  get textContent() { return this.children.map(child => child.textContent).join(''); }
  set textContent(text) { this.replaceChildren(String(text)); }
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.tag === 'textarea') return this.textContent;
    if (this.tag === 'select') {
      const options = all(this, e => e.tag === 'option');
      return (options.find(o => o.hasAttribute('selected')) || options[0])?.getAttribute('value') ?? '';
    }
    return this.getAttribute('value') ?? '';
  }
  set value(v) { this._value = String(v); }
  focus() { this.doc.activeElement = this; }
  showModal() { this.open = true; }
  close() { if (!this.open) return; this.open = false; this.dispatch('close'); }
  closest(selector) { for (let node = this; node && node.nodeType === 1; node = node.parent) if (matches(node, selector)) return node; return null; }
  querySelectorAll(selector) { return all(this, e => matches(e, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
class FakeDocument {
  constructor() { this.body = new FakeElement(this, 'body'); this.documentElement = new FakeElement(this, 'html'); this.activeElement = this.body; this.title = ''; }
  createElement(tag) { return new FakeElement(this, tag); }
  createTextNode(text) { return new FakeText(text); }
  make(tag) { return this.createElement(tag); }
}
function matchesCompound(el, compound) {
  let rest = compound.trim();
  const tag = /^[a-z][a-z0-9]*/i.exec(rest);
  if (tag) { if (el.tag !== tag[0].toLowerCase()) return false; rest = rest.slice(tag[0].length); }
  while (rest) {
    let m;
    if ((m = /^#([\w-]+)/.exec(rest))) { if (el.getAttribute('id') !== m[1]) return false; }
    else if ((m = /^\.([\w-]+)/.exec(rest))) { if (!el.hasClass(m[1])) return false; }
    else if ((m = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(rest))) { if (m[2] === undefined ? !el.hasAttribute(m[1]) : el.getAttribute(m[1]) !== m[2]) return false; }
    else if ((m = /^:not\((.+?\])\)/.exec(rest))) { if (matchesCompound(el, m[1])) return false; }
    else throw new Error('fake DOM cannot match selector part: ' + rest);
    rest = rest.slice(m[0].length);
  }
  return true;
}
const matches = (el, selector) => selector.split(/,\s*(?![^(]*\))/).some(part => matchesCompound(el, part));
function all(node, predicate) {
  const found = [];
  for (const child of node.children || []) {
    if (child.nodeType === 1 && predicate(child)) found.push(child);
    if (child.nodeType === 1) found.push(...all(child, predicate));
  }
  return found;
}
const one = (node, predicate) => {
  const found = all(node, predicate)[0];
  assert.ok(found, 'expected element not found');
  return found;
};
const textOf = node => node?.textContent ?? '';

// ---------------------------------------------------------------- Worker gating

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
function withAssets(env) {
  const calls = [];
  env.ASSETS = {
    async fetch(request) {
      const url = new URL(request.url);
      calls.push(url.pathname);
      const file = join(publicDir, url.pathname === '/' ? 'index.html' : url.pathname);
      if (!file.startsWith(publicDir) || !existsSync(file) || statSync(file).isDirectory()) return new Response('not found', { status: 404 });
      return new Response(readFileSync(file), { status: 200, headers: { 'content-type': MIME[extname(file)] || 'application/octet-stream', etag: '"x"' } });
    }
  };
  return calls;
}

test('signed-out visitors can fetch only the two self-hosted fonts', async () => {
  const f = await fixture();
  try {
    const calls = withAssets(f.env);
    for (const path of ['/assets/fonts/inter-latin.woff2', '/assets/fonts/plus-jakarta-sans-latin.woff2']) {
      const font = await f.call('GET', path, null);
      assert.equal(font.status, 200);
      assert.equal(font.headers.get('content-type'), 'font/woff2');
      assert.ok(font.text.length > 0);
    }
    for (const path of ['/assets/fonts/unknown.woff2', '/assets/js/main.js']) assert.equal((await f.call('GET', path, null)).status, 404);
    assert.deepEqual(calls, ['/assets/fonts/inter-latin.woff2', '/assets/fonts/plus-jakarta-sans-latin.woff2']);
  } finally { f.db.close(); }
});

test('signed-out visitors get the sign-in page and the app shell is never fetched', async () => {
  const f = await fixture();
  try {
    const calls = withAssets(f.env);
    const res = await f.call('GET', '/', null, undefined, { cookie: 'sb_layout=original' });
    assert.equal(res.status, 200);
    assert.match(res.text, /Continue with Google/);
    assert.ok(!res.text.includes('/assets/'), 'sign-in page must not reference app assets');
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
    for (const path of ['/assets/js/main.js', '/assets/app.css']) {
      const asset = await f.call('GET', path, null);
      assert.equal(asset.status, 404);
      assert.deepEqual(asset.json, { error: 'not_found' });
      assert.ok(!asset.text.includes('import'));
    }
    assert.deepEqual(calls, []);
  } finally { f.db.close(); }
});

test('signed-in users get a static shell with no data in it and a strict CSP', async () => {
  const f = await fixture();
  try {
    const calls = withAssets(f.env);
    const res = await f.call('GET', '/', 'viewer');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(res.text, /<main id="main"/);
    assert.match(res.text, /\/assets\/js\/main\.js/);
    // Nothing from the database or the account may be embedded in the HTML.
    for (const secret of ['Alpha', 'Beta', 'Private', 'viewer@example.test', 'Harbor', ids.w1, ids.sermon1, f.tokens.viewer]) {
      assert.ok(!res.text.includes(secret), `shell leaks ${secret}`);
    }
    const csp = res.headers.get('content-security-policy');
    assert.equal(csp, "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
    assert.equal(res.headers.get('cache-control'), 'private, no-cache');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('vary'), /Cookie/);
    const js = await f.call('GET', '/assets/js/main.js', 'viewer');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.deepEqual(calls, ['/', '/assets/js/main.js']);
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------- Sermon Bank icon

const ICON_FILES = { 'icon.svg': null, 'icon-32.png': 32, 'icon-180.png': 180, 'icon-192.png': 192, 'icon-512.png': 512 };
const pngSize = buffer => {
  assert.deepEqual([...buffer.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'not a PNG');
  return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
};

test('icon assets are committed at the documented sizes, and the favicon has 16, 32 and 48 frames', () => {
  const svg = readFileSync(join(publicDir, 'assets/icon.svg'), 'utf8');
  assert.match(svg, /viewBox="0 0 32 32"/);
  assert.match(svg, /fill="#476b51"/);
  for (const [name, size] of Object.entries(ICON_FILES)) {
    if (size) assert.deepEqual(pngSize(readFileSync(join(publicDir, 'assets', name))), [size, size], name);
  }
  const ico = readFileSync(join(publicDir, 'favicon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const frames = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256);
  assert.deepEqual(frames, [16, 32, 48]);
  assert.match(readFileSync(join(publicDir, 'assets/icon-16.svg'), 'utf8'), /viewBox="0 0 16 16"/);
});

// QA14: the pixel-snapped 16px frame used to drop the ribbon and straighten the third spine,
// so three bars of different heights on a baseline read as a bar-chart icon.
const rectsOf = svg => [...svg.matchAll(/<rect ([^>]*)\/>/g)].map(m =>
  Object.fromEntries([...m[1].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map(a => [a[1], a[2]])))
  .map(r => ({ x: +(r.x ?? 0), y: +(r.y ?? 0), w: +r.width, h: +r.height, fill: r.fill?.toLowerCase(), rx: r.rx === undefined ? null : +r.rx }));
const assertEveryRectParsed = (svg, rects) => {
  assert.equal(rects.length, (svg.match(/<rect[\s/>]/g) || []).length, 'every <rect> in the SVG parsed into a rect');
  for (const r of rects) {
    assert.ok([r.x, r.y, r.w, r.h].every(Number.isFinite), `rect ${JSON.stringify(r)} has finite geometry`);
    assert.equal(typeof r.fill, 'string', `rect ${JSON.stringify(r)} names a fill`);
  }
};

test('QA14: the 16px variant still reads as shelf spines, not a bar chart', () => {
  const svg = readFileSync(join(publicDir, 'assets/icon-16.svg'), 'utf8');
  const full = readFileSync(join(publicDir, 'assets/icon.svg'), 'utf8');
  const palette = new Set([...full.matchAll(/fill="#([0-9a-fA-F]{6})"/g)].map(m => '#' + m[1].toLowerCase()));
  const rects = rectsOf(svg);
  assertEveryRectParsed(svg, rects);
  for (const r of rects) assert.ok(palette.has(r.fill), `fill ${r.fill} is not a colour from icon.svg`);
  const bg = rects.find(r => r.rx && r.w === 16 && r.h === 16);
  assert.ok(bg, 'the rounded 16x16 background tile is there');
  assert.equal(bg.fill, '#476b51');

  // Every other rect is a spine block, the 1px brass ribbon cap or the shelf: nothing unclassified.
  const ribbon = rects.filter(r => r !== bg && r.fill === '#c8a45c');
  assert.equal(ribbon.length, 1, 'exactly one brass ribbon rect');
  const shelf = rects.filter(r => r !== bg && r.fill === '#24382a');
  assert.equal(shelf.length, 1, 'exactly one shelf rect');
  const spines = rects.filter(r => r !== bg && r !== ribbon[0] && r !== shelf[0]);
  assert.ok(spines.every(r => r.w === 2), 'every spine block is 2px wide');
  const uprights = spines.filter(r => r.h >= 7).sort((a, b) => a.x - b.x);
  const lean = spines.filter(r => r.h < 7);
  assert.equal(uprights.length, 2, `exactly two upright spines (got ${uprights.length}: ${JSON.stringify(uprights)})`);
  assert.equal(uprights[0].y + uprights[0].h, uprights[1].y + uprights[1].h, 'both uprights stand on the same baseline');
  assert.ok(Math.abs(uprights[0].h - uprights[1].h) <= 1, `upright heights are near-equal (${uprights[0].h} vs ${uprights[1].h} px)`);
  assert.deepEqual(uprights.map(r => r.fill), ['#eef4ea', '#cfe0cc'], 'the uprights keep the icon.svg spine colours, middle lighter');
  const middle = uprights[1];
  const baseline = uprights[0].y + uprights[0].h;

  // The middle spine keeps its 1px brass ribbon at its top.
  assert.deepEqual({ w: ribbon[0].w, h: ribbon[0].h }, { w: middle.w, h: 1 }, 'the ribbon is a 1px cap');
  assert.equal(ribbon[0].x, middle.x, 'the ribbon sits on the middle spine');
  assert.equal(ribbon[0].y + ribbon[0].h, middle.y, 'the ribbon caps the middle spine top');

  // The third spine visibly leans: stepped blocks stacking without gaps, each shifting one pixel,
  // with its top at least 2px right of its base and its feet on the shared baseline.
  const steps = lean.slice().sort((a, b) => a.y - b.y);
  assert.ok(steps.length > 0, 'a third (leaning) spine is present');
  assert.deepEqual([...new Set(lean.map(r => r.fill))], ['#eef4ea'], 'the leaning spine keeps the icon.svg spine colour');
  for (let i = 1; i < steps.length; i++) {
    assert.equal(steps[i].y, steps[i - 1].y + steps[i - 1].h, 'lean steps stack without vertical gaps');
    assert.equal(steps[i].x, steps[i - 1].x - 1, 'each lean step shifts one pixel');
  }
  assert.equal(steps.at(-1).y + steps.at(-1).h, baseline, 'the leaning spine stands on the same baseline');
  assert.ok(steps[0].x - steps.at(-1).x >= 2, `the top leans at least 2px off the base (${steps[0].x - steps.at(-1).x} px)`);

  assert.equal(shelf[0].y, baseline, 'the shelf top is flush with the spine feet');
  assert.equal(shelf[0].w, 12, 'the shelf spans the spine row');
  assert.ok(shelf[0].y + shelf[0].h <= 16, 'the shelf fits the tile');
});

test('QA14: the favicon 16px frame is regenerated from icon-16.svg pixel for pixel', () => {
  const svg = readFileSync(join(publicDir, 'assets/icon-16.svg'), 'utf8');
  const rects = rectsOf(svg);
  assertEveryRectParsed(svg, rects);
  const bg = rects.find(r => r.rx && r.w === 16 && r.h === 16);
  assert.ok(bg, 'the background tile is there to paint');

  const ico = readFileSync(join(publicDir, 'favicon.ico'));
  assert.equal(ico.readUInt16LE(4), 3, 'the ico still carries exactly 3 frames');
  assert.equal(ico[6], 16, 'frame 0 is the 16px frame');
  assert.equal(ico[7], 16, 'frame 0 is 16px tall');
  const off0 = ico.readUInt32LE(6 + 12), size0 = ico.readUInt32LE(6 + 8);
  assert.equal(off0, 6 + 3 * 16, 'frame 0 data starts after the header and directory');
  const f = ico.subarray(off0, off0 + size0);
  assert.equal(f.readUInt16LE(14), 4, 'the 16px frame is 4bpp palettized');
  const clrUsed = f.readUInt32LE(32) || 16;
  const rowBytes = (16 * 4 + 31) >> 5 << 2;
  const maskRow = (16 + 31) >> 5 << 2;
  assert.equal(clrUsed, 16, 'the 16px frame declares its 16-entry palette');
  assert.equal(size0, 40 + clrUsed * 4 + rowBytes * 16 + maskRow * 16, 'frame 0 size covers header, palette, pixels and mask');
  assert.equal(off0 + size0, ico.readUInt32LE(6 + 16 + 12), 'frame 0 ends where frame 1 begins');
  assert.equal(ico[22], 32, 'frame 1 is the 32px frame');
  assert.equal(ico.readUInt16LE(22 + 6), 8, 'frame 1 is 8bpp');
  assert.equal(ico.readUInt32LE(22 + 12) + ico.readUInt32LE(22 + 8), ico.readUInt32LE(6 + 32 + 12), 'frame 1 ends where frame 2 begins');
  assert.equal(ico[38], 48, 'frame 2 is the 48px frame');
  assert.equal(ico.readUInt16LE(38 + 6), 32, 'frame 2 is 32bpp');
  assert.equal(ico.readUInt32LE(38 + 12) + ico.readUInt32LE(38 + 8), ico.length, 'frame 2 ends the file');

  const xor = f.subarray(40 + clrUsed * 4, 40 + clrUsed * 4 + rowBytes * 16);
  const mask = f.subarray(40 + clrUsed * 4 + rowBytes * 16, 40 + clrUsed * 4 + rowBytes * 16 + maskRow * 16);
  // A pixel's colour is the last icon-16.svg rect whose area covers its centre; pixels whose centre
  // falls outside the rounded background tile are transparent in the frame.
  const radius = bg.rx;
  const insideTile = (x, y) => {
    const cx = x + 0.5, cy = y + 0.5;
    const dx = Math.max(0, radius - cx, cx - (16 - radius));
    const dy = Math.max(0, radius - cy, cy - (16 - radius));
    return dx * dx + dy * dy <= radius * radius;
  };
  const hex = n => n.toString(16).padStart(2, '0');
  for (let row = 0; row < 16; row++) {
    for (let x = 0; x < 16; x++) {
      const y = 15 - row;                    // BMP rows are stored bottom-up
      const masked = (mask[row * maskRow + (x >> 3)] >> (7 - (x & 7))) & 1;
      if (!insideTile(x, y)) { assert.equal(masked, 1, `pixel ${x},${y} lies outside the tile and must be masked transparent`); continue; }
      assert.equal(masked, 0, `pixel ${x},${y} lies inside the tile and must be opaque`);
      let fill = null;
      for (const r of rects) {
        if (r !== bg && x + 0.5 >= r.x && x + 0.5 < r.x + r.w && y + 0.5 >= r.y && y + 0.5 < r.y + r.h) fill = r.fill;
      }
      const colour = fill ?? bg.fill;
      const byte = xor[row * rowBytes + (x >> 1)];
      const idx = x % 2 === 0 ? byte >> 4 : byte & 15;
      const [pr, pg, pb] = [f[40 + idx * 4 + 2], f[40 + idx * 4 + 1], f[40 + idx * 4]];
      assert.equal('#' + hex(pr) + hex(pg) + hex(pb), colour, `pixel ${x},${y} must paint ${colour}`);
    }
  }
});

test('the app shell links the icons and every decorative use is hidden from assistive tech', () => {
  const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  assert.ok(!html.includes('href="data:,"'), 'blank favicon placeholder is gone');
  assert.match(html, /<link rel="icon" href="\/assets\/icon\.svg"/);
  assert.match(html, /<link rel="icon" href="\/assets\/icon-32\.png"/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/assets\/icon-180\.png"/);
  for (const file of ['views/shell.js', 'views/states.js']) {
    const uses = readFileSync(J(file), 'utf8').split('\n').filter(line => line.includes('/assets/icon.svg'));
    assert.ok(uses.length >= 1, `${file} uses the icon`);
    for (const line of uses) assert.match(line, /alt: ''/, `${file} icon must be decorative`);
  }
  assert.ok(!existsSync(J('views/calendar.js')), 'calendar view is removed');
  assert.ok(!existsSync(J('calendar-model.js')), 'calendar model is removed');
  const coversSrc = readFileSync(J('views/covers.js'), 'utf8');
  assert.match(coversSrc, /'aria-hidden': 'true'/, 'decorative cover/line SVGs hide from assistive tech');
});

test('copy pass: no taglines or uppercase eyebrows over page headings ship', () => {
  const files = [...walk(publicDir).filter(path => /\.(html|js)$/.test(path)), join(publicDir, '..', 'src', 'auth', 'app.ts')];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const banned of [/kept and found/i, /Every message/i, /THE LIVING LIBRARY/, /THE CHRONICLE/, /has a story/i, /'SERMON'/]) {
      assert.ok(!banned.test(text), `${file} still has ${banned}`);
    }
  }
});

test('no asterisk, sparkle or starburst glyph ships under public/', () => {
  const banned = /[✳✱✲✴✻✼❊❋✦✧❇]/u;
  const files = walk(publicDir).filter(path => /\.(html|css|js|svg|json|txt|webmanifest)$/.test(path));
  assert.ok(files.length > 10);
  for (const file of files) assert.ok(!banned.test(readFileSync(file, 'utf8')), `${file} contains a banned glyph`);
});

test('signed-out visitors get the icon inline, /favicon.ico, and no other asset', async () => {
  const f = await fixture();
  try {
    const calls = withAssets(f.env);
    const page = await f.call('GET', '/', null, undefined, { cookie: 'sb_layout=original' });
    assert.equal(page.status, 200);
    assert.ok(!page.text.includes('/assets/'));
    const icon = page.text.match(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)" type="image\/svg\+xml">/);
    assert.ok(icon, 'sign-in page inlines its favicon');
    assert.equal(decodeURIComponent(icon[1]), readFileSync(join(publicDir, 'assets/icon.svg'), 'utf8').trim());
    const touch = page.text.match(/<link rel="apple-touch-icon" href="data:image\/png;base64,([^"]+)">/);
    assert.ok(touch, 'sign-in page inlines its apple-touch-icon');
    assert.deepEqual(pngSize(Buffer.from(touch[1], 'base64')), [180, 180]);
    assert.match(page.headers.get('content-security-policy'), /img-src data:(;|$)/);
    assert.ok(!/img-src[^;]*(https?:|'self'|\*)/.test(page.headers.get('content-security-policy')));
    const ico = await f.call('GET', '/favicon.ico', null);
    assert.equal(ico.status, 200);
    assert.equal(ico.headers.get('content-type'), 'image/x-icon');
    assert.match(ico.headers.get('cache-control'), /^public/);
    assert.equal(ico.headers.get('vary'), null, 'the icon does not depend on the session');
    assert.deepEqual(calls.splice(0), ['/favicon.ico']);
    for (const path of ['/favicon.ico/', '/favicon.ico.bak', ...Object.keys(ICON_FILES).map(name => `/assets/${name}`), '/assets/icon-16.svg']) {
      const res = await f.call('GET', path, null);
      assert.equal(res.status, 404, path);
      assert.deepEqual(res.json, { error: 'not_found' }, path);
    }
    assert.deepEqual(calls, [], 'signed-out requests never reach ASSETS');
  } finally { f.db.close(); }
});

test('Original sign-in page retains its name, copy and single-column structure', async () => {
  const f = await fixture();
  try {
    const page = await f.call('GET', '/', null, undefined, { cookie: 'sb_layout=original' });
    assert.equal(page.status, 200);
    const main = page.text.match(/<main>([\s\S]*)<\/main>/)[1];
    assert.match(page.text, /<title>Sermon Bank<\/title>/);
    assert.match(main, /<h1>Sermon Bank<\/h1>/);
    assert.equal((main.match(/<p /g) || []).length, 2, 'one sentence and one note');
    assert.match(main, /<p class="what">Sign in to open your workspace\.<\/p>/);
    assert.equal((main.match(/<a /g) || []).length, 1);
    assert.match(main, /<a class="go" href="\/auth\/google\/start">/);
    assert.match(main, /Continue with Google<\/a>/);
    assert.match(main, /<p class="note">Any Google account can sign in\./);
    assert.ok(!/My Sermons|<small|<img/.test(page.text));
  } finally { f.db.close(); }
});

test('the A and C sign-in note uses the same words as the Original sign-in note', async () => {
  const f = await fixture();
  try {
    const noteOf = html => html.match(/<p class="note">([^<]*)<\/p>/)[1];
    const original = noteOf((await f.call('GET', '/', null, undefined, { cookie: 'sb_layout=original' })).text);
    assert.equal(original, 'Any Google account can sign in. If you were invited, use the account the invitation was made for.');
    for (const cookie of [undefined, 'sb_layout=a', 'sb_layout=c']) {
      const page = await f.call('GET', '/', null, undefined, cookie ? { cookie } : undefined);
      assert.equal(noteOf(page.text), original, cookie ?? 'no cookie');
    }
  } finally { f.db.close(); }
});

test('signed-in users get the icon files with private caching', async () => {
  const f = await fixture();
  try {
    withAssets(f.env);
    for (const [name, type] of [['icon.svg', /image\/svg\+xml/], ['icon-32.png', /image\/png/], ['icon-180.png', /image\/png/]]) {
      const res = await f.call('GET', `/assets/${name}`, 'viewer');
      assert.equal(res.status, 200, name);
      assert.match(res.headers.get('content-type'), type);
      assert.equal(res.headers.get('cache-control'), 'private, no-cache');
    }
  } finally { f.db.close(); }
});

test('only the shell and /assets/* are reachable, nothing else in public/', async () => {
  const f = await fixture();
  try {
    const calls = withAssets(f.env);
    for (const path of ['/index.html', '/assets', '/assets/', '/assets//app.css', '/assets/js/..', '/robots.txt', '/signin/x']) {
      const res = await f.call('GET', path, 'owner');
      assert.equal(res.status, 404, path);
    }
    const traversal = await f.call('GET', '/assets/../index.html', 'owner');
    assert.equal(traversal.status, 404);
    const post = await f.call('POST', '/', 'owner', {});
    assert.notEqual(post.status, 200);
    assert.deepEqual(calls, [], 'ASSETS must not be asked for unrouted paths');
    const missing = await f.call('GET', '/assets/nope.js', 'owner');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { error: 'not_found' });
  } finally { f.db.close(); }
});

test('revoked and expired sessions fall back to the sign-in page, HEAD has no body', async () => {
  const f = await fixture();
  try {
    withAssets(f.env);
    const head = await handleRequest(new Request(origin + '/', { method: 'HEAD', headers: { cookie: SESSION_COOKIE + '=' + f.tokens.owner } }), f.env);
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    f.db.execute('UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = ?', [await sha256(f.tokens.owner)]);
    const res = await f.call('GET', '/', 'owner');
    assert.match(res.text, /Continue with Google/);
    assert.equal((await f.call('GET', '/assets/app.css', 'owner')).status, 404);
  } finally { f.db.close(); }
});

test('a Worker without the ASSETS binding fails closed', async () => {
  const f = await fixture();
  try {
    const res = await f.call('GET', '/', 'owner');
    assert.equal(res.status, 503);
    assert.deepEqual(res.json, { error: 'service_not_configured' });
  } finally { f.db.close(); }
});

test('existing public routes are unchanged', async () => {
  const f = await fixture();
  try {
    withAssets(f.env);
    assert.equal((await f.call('GET', '/health', null)).status, 200);
    const welcome = await f.call('GET', '/welcome', null);
    assert.equal(welcome.status, 303);
    assert.equal(welcome.headers.get('location'), '/api/me');
    assert.match((await f.call('GET', '/signin', 'owner')).text, /Continue with Google/);
    assert.equal((await f.call('GET', '/nope', 'owner')).status, 404);
  } finally { f.db.close(); }
});

test('wrangler serves public/ through an ASSETS binding with the Worker running first', () => {
  const text = readFileSync(join(root, 'wrangler.jsonc'), 'utf8').split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
  const config = JSON.parse(text);
  assert.deepEqual(config.assets, { directory: './public', binding: 'ASSETS', run_worker_first: true });
  assert.equal(config.env.staging.assets, undefined, 'staging inherits assets from the top level');
});

// ---------------------------------------------------------------- static asset hygiene

function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
const files = walk(publicDir);
const read = path => readFileSync(path, 'utf8');
const jsFiles = files.filter(file => file.endsWith('.js'));

test('public/ is static, self-contained and free of unsafe patterns', () => {
  assert.ok(files.some(file => file.endsWith('index.html')) && jsFiles.length > 5);
  for (const file of files) {
    const text = read(file);
    const rel = file.slice(publicDir.length);
    assert.ok(!/favor/i.test(text), `${rel} must not carry Favor branding`);
    if (file.endsWith('.txt')) {
      assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/, `${rel} preserves its font license`);
      continue;
    }
    if (file.endsWith('.js')) {
      assert.ok(!/\.(innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write|\beval\(|new Function\(/.test(text), `${rel} uses an HTML or code injection sink`);
      assert.ok(!/setAttribute\(\s*['"]style['"]/.test(text), `${rel} sets a style attribute (blocked by CSP)`);
      for (const url of text.match(/https?:\/\/[^\s'"`)$]+/g) || []) {
        assert.equal(url, 'https://docs.google.com/document/d/', `${rel} references ${url}`);
      }
    } else {
      assert.ok(!/https?:\/\//.test(text.replace(/<!doctype[^>]*>/i, '').replace(' xmlns="http://www.w3.org/2000/svg"', '')), `${rel} references an external URL`);
    }
    if (file.endsWith('.css')) {
      assert.ok(!/@import|@font-face/.test(text), `${rel} loads fonts or imports`);
    }
  }
  const html = read(join(publicDir, 'index.html'));
  assert.match(html, /<html lang="en">/);
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'no inline script');
  assert.ok(!/\sstyle=|\son[a-z]+=/i.test(html), 'no inline style or event handler attributes');
  assert.match(html, /class="skip-link"/);
});

test('css honours reduced motion, shows focus, and stacks the table on phones', () => {
  const css = read(join(publicDir, 'assets/app.css'));
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /animation:\s*none\s*!important/);
  assert.match(reduced, /transition:\s*none\s*!important/);
  assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*3px/);
  assert.match(css, /@media \(max-width: 720px\)[\s\S]*\.sermon-table td::before/);
  // Exemptions: the place page's count pill button moves its ring to the visible pill inside it, and the opened history
  // regions (tabindex -1) only take focus from a script, after "Show N more dates", so they carry no ring of their own.
  const exempt = css.replace(/main:focus[^}]*\}/, '').replace(/\.card-link:focus-visible[^}]*\}/, '').replace(/\.chip-link:focus-visible[^}]*\}/, '')
    .replace(/\.ch-toggle:focus-visible \{ outline: none; \}/, '').replace(/\.ch-history:focus \{ outline: none; \}/, '').replace(/\.ch-earlier-list:focus \{ outline: none; \}/, '');
  assert.ok(!/outline:\s*none/.test(exempt), 'focus outlines are never removed');
  assert.match(css, /\.ch-toggle:focus-visible \.ch-pill \{ outline: 3px solid var\(--focus\)/, 'the count pill shows the ring the button gives up');
  // The one other exemption moves the ring to the pill that holds the link (see ui-all-sermons.test.mjs).
  assert.match(css, /\.chip:has\(> \.chip-link:focus-visible\)[^{]*\{ outline: 3px solid/);
  for (const motion of ['shelfSway', 'riseIn', 'slowTurn']) assert.ok(css.includes('@keyframes ' + motion));
});

test('every module import resolves to a file inside public/assets/js', () => {
  for (const file of jsFiles) {
    for (const [, spec] of read(file).matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(existsSync(resolve(dirname(file), spec)), `${file} imports missing ${spec}`);
    }
  }
});

// ---------------------------------------------------------------- pure models

const { parseDay, formatDay, formatWhen, formatWhenShort, formatLongDay, indexingStatus, formatStamp } = await import(J('format.js'));
const lib = await import(J('library-model.js'));
const { parseRoute, hrefFor, locationHref, legacyRedirect } = await import(J('router.js'));
const { coverFor, PALETTES, MOTIFS } = await import(J('covers.js'));
const { canEdit } = await import(J('permissions.js'));
const { ApiError, describeError, createApi } = await import(J('api.js'));
const { wrapFocus } = await import(J('dom.js'));

const ev = (id, sermon, date, precision = 'exact', extra = {}) =>
  ({ id, sermon_id: sermon, preached_on: date, date_precision: precision, sermon_title: 'T' + sermon, sermon_archived: false, ...extra });

test('dates format from their parts and never shift', () => {
  assert.deepEqual(parseDay('2026-02-29'), null);
  assert.deepEqual(parseDay('2028-02-29'), { y: 2028, m: 2, d: 29 });
  assert.equal(parseDay('2026-1-5'), null);
  assert.equal(formatDay('2026-03-01'), 'Mar 1, 2026');
  assert.equal(formatDay('2025-12-31'), 'Dec 31, 2025');
  assert.equal(formatLongDay('2026-11-08'), 'Sun, November 8, 2026');
  assert.equal(formatWhen('2025-04-01', 'month'), 'April 2025 (month only)');
  assert.equal(formatWhen('2024-01-01', 'year'), '2024 (year only)');
  assert.equal(formatWhen(null, 'unknown'), 'Date unknown');
  assert.equal(formatWhenShort('2025-04-01', 'month'), 'April 2025');
  assert.equal(formatStamp('2026-10-04 09:30:00'), 'Oct 4, 2026');
  assert.deepEqual(indexingStatus('indexed'), { label: 'Indexed', tone: 'good' });
  assert.equal(indexingStatus('something_new').label, 'Unknown status');
});

test('routes parse strictly and round-trip', () => {
  const id = ids.sermon1;
  assert.deepEqual(parseRoute(''), { name: 'library', view: 'covers' });
  assert.deepEqual(parseRoute('#/library/table'), { name: 'library', view: 'table' });
  assert.deepEqual(parseRoute('#/locations'), { name: 'locations' });
  assert.deepEqual(parseRoute('#/settings/places'), { name: 'locations', legacy: 'settings-places' });
  assert.deepEqual(parseRoute('#/locations/none'), { name: 'location', id: 'none' });
  // A Library place page is the current address of a place (the Worker's /locations/<id> 308 lands on it too).
  assert.deepEqual(parseRoute('#/library/places/' + ids.place1.toUpperCase()), { name: 'location', id: ids.place1 });
  assert.deepEqual(parseRoute('#/library/places/none'), { name: 'location', id: 'none' });
  assert.deepEqual(parseRoute('#/library/places/not-a-uuid'), { name: 'missing' });
  assert.deepEqual(parseRoute('#/library/places/' + ids.place1 + '/x'), { name: 'missing' });
  assert.deepEqual(parseRoute('#/all-sermons'), { name: 'all-sermons' });
  assert.deepEqual(parseRoute('#/all-sermons/x'), { name: 'missing' });
  assert.deepEqual(parseRoute('#/sermons/' + id.toUpperCase()), { name: 'sermon', id });
  assert.deepEqual(parseRoute(`#/sermons/${id}?loc=${ids.place1}`), { name: 'sermon', id, loc: ids.place1, from: 'location' });
  assert.equal(parseRoute('#/sermons/nope').name, 'missing');
  assert.equal(parseRoute('#/sermons/' + id + '/x').name, 'missing');
  assert.equal(parseRoute('#/library/nope').name, 'missing');
  assert.equal(parseRoute('#/admin').name, 'missing');
  assert.deepEqual(parseRoute('#/library/calendar?y=2026&m=10'), { name: 'library', view: 'covers', legacy: 'calendar' });
  assert.equal(hrefFor({ name: 'all-sermons' }), '#/all-sermons');
  assert.equal(locationHref(ids.place1), '#/library/places/' + ids.place1);
  assert.equal(hrefFor({ name: 'location', id: ids.place1 }), '#/library/places/' + ids.place1);
  assert.equal(hrefFor({ name: 'location' }), '#/library/places/none');
  assert.equal(hrefFor({ name: 'sermon', id }), '#/sermons/' + id);
});

test('cover art is deterministic and varied', () => {
  assert.deepEqual(coverFor({ id: ids.sermon1 }), coverFor({ id: ids.sermon1 }));
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const cover = coverFor({ id: `c0000000-0000-4000-8000-${String(i).padStart(12, '0')}` });
    assert.ok(PALETTES.includes(cover.palette) && MOTIFS.includes(cover.motif));
    assert.ok(cover.height >= 76 && cover.height <= 100);
    seen.add(cover.palette + cover.motif);
  }
  assert.ok(seen.size > 10);
});

test('role gating mirrors the server and focus wraps inside dialogs', () => {
  assert.deepEqual(['owner', 'admin', 'editor', 'viewer', undefined, 'x'].map(canEdit), [true, true, true, false, false, false]);
  assert.equal(wrapFocus(2, 3, false), 0);
  assert.equal(wrapFocus(0, 3, true), 2);
  assert.equal(wrapFocus(-1, 3, true), 2, 'focus outside the dialog is pulled back in');
  assert.equal(wrapFocus(1, 3, false), null);
  assert.equal(wrapFocus(1, 3, true), null);
  assert.equal(wrapFocus(0, 0, false), 0);
});

test('error messages are fixed text and never echo the server', async () => {
  assert.match(describeError(new ApiError(401, 'unauthenticated')), /Sign in again/);
  assert.match(describeError(new ApiError(403, 'forbidden')), /permission/);
  assert.match(describeError(new ApiError(404, 'not_found')), /no longer exists/);
  assert.match(describeError(new ApiError(400, 'invalid_request', 'title')), /title/);
  assert.match(describeError(new ApiError(400, 'precision_mismatch', 'date_precision')), /precision/);
  assert.match(describeError(new ApiError(409, 'already_archived')), /already archived/);
  assert.match(describeError(new ApiError(503, 'temporarily_unavailable')), /our side/);
  assert.ok(!describeError(new ApiError(400, '<script>alert(1)</script>', '<b>x</b>')).includes('<'));
  const api = createApi({ fetchImpl: async () => { throw new TypeError('offline'); } });
  await assert.rejects(api.get('/x'), error => error instanceof ApiError && error.status === 0);
  const bad = createApi({ fetchImpl: async () => new Response('<html>', { status: 502 }) });
  await assert.rejects(bad.get('/x'), error => error.status === 502 && error.code === 'error');
});

// ---------------------------------------------------------------- app under a fake DOM, real API

const { createApp } = await import(J('app.js'));
const { createLibraryClient, IncompleteListError } = await import(J('data.js'));

/** An api object whose requests run through the real Worker handler as `actor`. */
let requestsInFlight = 0;
function realApi(f, actor) {
  const fetchImpl = async (path, init) => {
    requestsInFlight++;
    try {
      return await handleRequest(new Request(origin + path, {
        method: init.method,
        headers: { ...init.headers, ...(actor ? { cookie: SESSION_COOKIE + '=' + f.tokens[actor] } : {}), ...(init.method === 'GET' ? {} : { origin }) },
        body: init.body
      }), f.env);
    } finally { requestsInFlight--; }
  };
  return createApi({ fetchImpl });
}

async function mountApp(f, actor, { hash = '', api = realApi(f, actor), today = '2026-11-13', layout = 'original', storage = { get: () => null, set() {} }, firstRunStorage = null, scrollToTop, searchDelay = 0 } = {}) {
  if (layout !== 'original') f.db.execute('UPDATE user_accounts SET layout_theme = ?', [layout]);
  const document = new FakeDocument();
  document.documentElement.setAttribute('data-layout', layout);
  globalThis.document = document;
  const dom = { document, root: document.make('main'), header: document.make('header'), announcer: document.make('div'), toast: document.make('div') };
  let current = hash;
  let app;
  app = createApp({
    api, root: dom.root, headerRoot: dom.header, announcer: dom.announcer, toastRoot: dom.toast,
    getHash: () => current, setHash: next => { current = next; app.render(); },
    storage, firstRunStorage, today: () => today, initialLayout: layout,
    navigate: url => { dom.navigated = url; }, scrollToTop, searchDelay
  });
  dom.go = next => { current = next; app.render(); };
  dom.hash = () => current;
  dom.app = app;
  document.body.append(dom.root);
  await app.start();
  return dom;
}
const buttons = (node, label) => all(node, e => e.tag === 'button' && textOf(e).trim() === label);
// Lets the app finish what a click or navigation started: one short pause, then for as long as any API request is still
// running (a loaded host can take far longer than a fixed pause), then one more turn so the answer is drawn.
async function settle() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 20));
  await pause();
  for (let i = 0; i < 1000 && requestsInFlight > 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
  await pause();
}
async function until(check, message) {
  for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail(message);
}

test('owner sees the location directory with covers, an Add preaching control and counts from the API', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner');
    assert.equal(dom.app.state.phase, 'ready');
    const cards = all(dom.root, e => e.hasAttribute('data-location-card'));
    assert.equal(cards.length, 1);
    assert.match(textOf(cards[0]), /Harbor Chapel/);
    assert.match(textOf(cards[0]), /Last preached Mar 9, 2025/);
    assert.ok(all(cards[0], e => e.hasClass('location-cover')).length === 1);
    assert.equal(buttons(dom.root, 'Add preaching').length, 1);
    assert.match(textOf(dom.header), /Sermon Bank/);
    assert.match(textOf(dom.header), /Private Alpha/);
    assert.ok(!textOf(dom.root).includes('Beta Secret'), 'other workspace never appears');
    assert.ok(!textOf(dom.root).includes('Beta Chapel'), 'other workspace location never appears');
  } finally { f.db.close(); }
});

test('Quick rows and Table views list locations with links to their preaching histories', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner', { hash: '#/library/rows' });
    const rows = all(dom.root, e => e.hasClass('quick-row'));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].getAttribute('href'), '#/library/places/' + ids.place1);
    dom.go('#/library/table');
    const table = all(dom.root, e => e.tag === 'table');
    assert.equal(table.length, 1);
    assert.ok(all(table[0], e => e.tag === 'td' && e.getAttribute('data-label')).length >= 4, 'cells carry labels for the phone layout');
    assert.match(textOf(table[0]), /Mar 9, 2025/);
  } finally { f.db.close(); }
});

test('search narrows location directory and location history without rebuilding the toolbar, and Clear search recovers', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner');
    const search = one(dom.root, e => e.getAttribute('id') === 'location-search');
    search.value = 'zzzz';
    search.dispatch('input', { target: search });
    assert.equal(all(dom.root, e => e.hasAttribute('data-location-card')).length, 0);
    assert.match(textOf(dom.root), /No locations match your search/);
    assert.ok(one(dom.root, e => e.getAttribute('id') === 'location-search') === search, 'toolbar input is the same element, so it keeps focus');
    buttons(dom.root, 'Clear search')[0].dispatch('click');
    assert.equal(all(dom.root, e => e.hasAttribute('data-location-card')).length, 1);

    dom.go('#/library/places/' + ids.place1);
    const histSearch = one(dom.root, e => e.getAttribute('id') === 'history-search');
    histSearch.value = 'nope';
    histSearch.dispatch('input', { target: histSearch });
    assert.match(textOf(dom.root), /No matching sermons/);
    assert.ok(one(dom.root, e => e.getAttribute('id') === 'history-search') === histSearch, 'history input keeps focus');
    buttons(dom.root, 'Clear search')[0].dispatch('click');
    assert.match(textOf(dom.root), /Alpha Hope Sermon/);
  } finally { f.db.close(); }
});

test('Viewer sees no edit controls anywhere, and the server still refuses writes', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'viewer');
    assert.equal(buttons(dom.root, 'Add preaching').length, 0);
    assert.equal(buttons(dom.root, 'New location').length, 0);
    assert.match(textOf(dom.root), /view-only access/i);
    dom.go('#/sermons/' + ids.sermon1);
    await until(() => /Alpha Hope Sermon/.test(textOf(dom.root)), 'the sermon page is drawn');
    assert.match(textOf(dom.root), /View-only access/);
    for (const label of ['Edit', 'Add preaching', 'Archive', 'Restore']) assert.equal(buttons(dom.root, label).length, 0, label);
    assert.equal(all(dom.root, e => e.getAttribute('data-action')).length, 0);
    // The UI hiding the buttons is not the control: the API refuses the same writes.
    const client = createLibraryClient(realApi(f, 'viewer'), ids.w1);
    await assert.rejects(client.createSermon('Sneaky'), error => error.status === 403);
    await assert.rejects(client.archiveSermon(ids.sermon1), error => error.status === 403);
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title = 'Sneaky'")[0].n, 0);
  } finally { f.db.close(); }
});

test('editor adds a preaching with a new sermon through Add preaching and lands on its record', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor');
    buttons(dom.root, 'Add preaching')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    assert.ok(dialog.open, 'opened as a modal');
    assert.equal(one(dialog, e => e.getAttribute('id') === dialog.getAttribute('aria-labelledby')).tag, 'h2', 'dialog is labelled by its title');
    const title = one(dialog, e => e.getAttribute('name') === 'title');
    // Empty title: checked inline and dialog stays open.
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => title.getAttribute('aria-invalid') === 'true', 'the error is shown on the field');
    assert.ok(dialog.open);
    assert.match(textOf(dialog), /Enter a sermon title/);
    title.value = '  Grace in the Gaps  ';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => !dialog.open, 'dialog closed');
    const row = f.db.query("SELECT id, title, workspace_id FROM sermons WHERE title = 'Grace in the Gaps'")[0];
    assert.equal(row.workspace_id, ids.w1);
    await until(() => /Grace in the Gaps/.test(textOf(dom.root)), 'the new record is shown');
    assert.ok(buttons(dom.root, 'Edit').length >= 1 && buttons(dom.root, 'Archive').length === 1);
    assert.equal(dom.document.activeElement.getAttribute('id'), 'sermon-title', 'focus lands on the new record heading');
  } finally { f.db.close(); }
});

test('editing saves metadata and surfaces server validation on the right field', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    await until(() => buttons(dom.root, 'Edit').length > 0, 'the sermon detail has rendered its Edit button');
    buttons(dom.root, 'Edit')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    const field = name => one(dialog, e => e.getAttribute('name') === name);
    assert.equal(field('title').value, 'Alpha Hope Sermon');
    assert.equal(field('scripture_references').value, 'John 3:16');
    field('title').value = '';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => field('title').getAttribute('aria-invalid') === 'true', 'the empty title is flagged on the field');
    field('title').value = 'Alpha Hope, Revised';
    field('series_name').value = 'Hope Series';
    field('scripture_references').value = 'John 3:16\n\nRomans 5:1-5\n';
    field('tags').value = 'hope, grace ,';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await settle(); await settle();
    const saved = await createLibraryClient(realApi(f, 'owner'), ids.w1).getSermon(ids.sermon1);
    assert.equal(saved.title, 'Alpha Hope, Revised');
    assert.equal(saved.series_name, 'Hope Series');
    assert.deepEqual(saved.scripture_references, ['John 3:16', 'Romans 5:1-5']);
    assert.deepEqual(saved.tags, ['hope', 'grace']);
    assert.match(textOf(dom.root), /Alpha Hope, Revised/, 'detail refreshes after save');
  } finally { f.db.close(); }
});

test('logging a repeat preaching honours date precision and adds a new place on the fly', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    buttons(dom.root, 'Add preaching')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    await settle();
    const field = name => one(dialog, e => e.getAttribute('name') === name);
    const pickLocation = (dlg, value, query = '') => {
      const locInput = locationCombo(dlg);
      if (query) { locInput.value = query; locInput.dispatch('input'); }
      else locInput.dispatch('click');
      one(dlg, e => e.getAttribute('role') === 'option' && e.getAttribute('data-value') === value).dispatch('click');
    };
    const pickLocationTyped = (dlg, query, value) => pickLocation(dlg, value, query);
    const submit = () => one(dialog, e => e.tag === 'form').dispatch('submit');
    const combo = locationCombo(dialog);
    await until(() => { combo.dispatch('click'); return all(dialog, e => e.getAttribute('role') === 'option').some(o => /Harbor Chapel/.test(textOf(o))); }, 'existing places are offered');
    // Exact precision with no date: handled inline, nothing sent.
    field('preached_on').value = '';
    submit();
    await settle();
    assert.match(textOf(dialog), /Enter a date/);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [ids.sermon1])[0].n, 1);
    field('date_precision').value = 'month';
    field('date_precision').dispatch('change');
    assert.ok(field('preached_on').parent.hasAttribute('hidden'), 'day input hidden for month precision');
    assert.ok(!field('preached_on_month').parent.hasAttribute('hidden'));
    field('preached_on_month').value = '2026-04';
    pickLocation(dialog, '__new__');
    field('display_name').value = 'Riverside Hall';
    field('occasion').value = 'Easter';
    submit();
    await until(() => !dialog.open && /April 2026 \(month only\)/.test(textOf(dom.root)), 'the preaching is saved and listed');
    const events = f.db.query('SELECT preached_on, date_precision, occasion, place_id FROM preaching_events WHERE sermon_id = ? ORDER BY preached_on', [ids.sermon1]);
    assert.equal(events.length, 2);
    assert.deepEqual([events[1].preached_on, events[1].date_precision, events[1].occasion], ['2026-04-01', 'month', 'Easter']);
    const place = f.db.query("SELECT id, workspace_id FROM places WHERE display_name = 'Riverside Hall'")[0];
    assert.equal(place.workspace_id, ids.w1);
    assert.equal(events[1].place_id, place.id);
    assert.match(textOf(dom.root), /April 2026 \(month only\)/);
    assert.match(textOf(dom.root), /Riverside Hall/);
    // "Date unknown" sends a null date.
    buttons(dom.root, 'Add preaching')[0].dispatch('click');
    const second = all(dom.document.body, e => e.tag === 'dialog').at(-1);
    const sel = one(second, e => e.getAttribute('name') === 'date_precision');
    sel.value = 'unknown'; sel.dispatch('change');
    one(second, e => e.tag === 'form').dispatch('submit');
    await until(() => f.db.query("SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ? AND date_precision = 'unknown' AND preached_on IS NULL", [ids.sermon1])[0].n === 1, 'the undated preaching is saved');
  } finally { f.db.close(); }
});

test('Add preaching: typing a new name in the Location combobox and choosing Add a new location starts the new-name field from it, focused', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    buttons(dom.root, 'Add preaching')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    await settle();
    const combo = locationCombo(dialog);
    const newName = one(dialog, e => e.getAttribute('name') === 'display_name');
    assert.ok(newName.parent.hasAttribute('hidden'), 'the new-name field is hidden until asked for');
    combo.value = 'Riverside Hall';
    combo.dispatch('input');
    const add = all(dialog, e => e.getAttribute('role') === 'option').at(-1);
    assert.match(textOf(add), /Add a new location/);
    add.dispatch('click');
    assert.ok(!newName.parent.hasAttribute('hidden'), 'choosing it shows the field');
    assert.equal(newName.value, 'Riverside Hall', 'started from what was typed');
    assert.equal(dom.document.activeElement, newName, 'and focused');
    assert.equal(one(dialog, e => e.getAttribute('name') === 'place_id').value, '__new__');
  } finally { f.db.close(); }
});

test('a failed preaching save keeps the newly created place, so the corrected retry completes', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    buttons(dom.root, 'Add preaching')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    await settle();
    const field = name => one(dialog, e => e.getAttribute('name') === name);
    const submit = () => one(dialog, e => e.tag === 'form').dispatch('submit');
    const placeCount = () => f.db.query("SELECT COUNT(*) AS n FROM places WHERE display_name = 'Lakeside Tent'")[0].n;
    const eventCount = () => f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [ids.sermon1])[0].n;
    const before = eventCount();
    field('date_precision').value = 'year';
    field('date_precision').dispatch('change');
    field('preached_on_year').value = '19999';
    locationCombo(dialog).dispatch('click');
    one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-value') === '__new__').dispatch('click');
    field('display_name').value = 'Lakeside Tent';
    submit();
    await settle(); await settle(); await settle();
    assert.ok(dialog.open, 'dialog stays open on the server error');
    assert.equal(eventCount(), before, 'the rejected event was not saved');
    assert.equal(placeCount(), 1, 'the place was created once');
    const created = f.db.query("SELECT id FROM places WHERE display_name = 'Lakeside Tent'")[0].id;
    assert.equal(field('place_id').value, created, 'the created place is now the selected one');
    assert.equal(locationCombo(dialog).value, 'Lakeside Tent', 'visible picker shows the created place name');
    assert.ok(field('display_name').parent.hasAttribute('hidden'), 'the new-place name input is hidden again');
    field('preached_on_year').value = '2019';
    submit();
    await settle(); await settle(); await settle();
    assert.ok(!dialog.open, 'the corrected retry completes');
    assert.equal(placeCount(), 1, 'the retry did not create the place again');
    const saved = f.db.query('SELECT place_id, preached_on, date_precision FROM preaching_events WHERE sermon_id = ? AND place_id = ?', [ids.sermon1, created]);
    assert.deepEqual(saved.map(e => [e.preached_on, e.date_precision]), [['2019-01-01', 'year']]);
  } finally { f.db.close(); }
});

test('archive and restore need confirmation, default focus to Cancel, and use the right API calls', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'admin', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    buttons(dom.root, 'Archive')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    assert.match(textOf(dialog), /Archive “Alpha Hope Sermon”\?/);
    assert.equal(textOf(dom.document.activeElement), 'Cancel', 'the safe choice has focus');
    assert.equal(f.db.query('SELECT archived_at FROM sermons WHERE id = ?', [ids.sermon1])[0].archived_at, null, 'nothing happens before confirming');
    buttons(dialog, 'Cancel')[0].dispatch('click');
    assert.ok(!dialog.open);
    assert.equal(f.db.query('SELECT archived_at FROM sermons WHERE id = ?', [ids.sermon1])[0].archived_at, null);
    buttons(dom.root, 'Archive')[0].dispatch('click');
    const again = all(dom.document.body, e => e.tag === 'dialog').at(-1);
    one(again, e => e.tag === 'form').dispatch('submit');
    await settle(); await settle(); await settle();
    assert.notEqual(f.db.query('SELECT archived_at FROM sermons WHERE id = ?', [ids.sermon1])[0].archived_at, null);
    assert.match(textOf(dom.root), /Archived/);
    assert.equal(buttons(dom.root, 'Restore').length, 1);
    assert.equal(buttons(dom.root, 'Add preaching').length, 0, 'archived sermons cannot take new preachings from the UI');
    buttons(dom.root, 'Restore')[0].dispatch('click');
    one(all(dom.document.body, e => e.tag === 'dialog').at(-1), e => e.tag === 'form').dispatch('submit');
    await settle(); await settle(); await settle();
    assert.equal(f.db.query('SELECT archived_at FROM sermons WHERE id = ?', [ids.sermon1])[0].archived_at, null);
    assert.deepEqual(f.auditActions().slice(-2), ['sermon.archive', 'sermon.restore']);
  } finally { f.db.close(); }
});

test('a stale confirm reports the conflict instead of pretending it worked', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    buttons(dom.root, 'Archive')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon1]); // someone else archived it first
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await settle();
    assert.ok(dialog.open, 'dialog stays open on failure');
    assert.match(textOf(dialog), /already archived/);
    assert.equal(one(dialog, e => e.tag === 'button' && textOf(e) === 'Archive sermon').hasAttribute('disabled'), false, 'can retry or cancel');
  } finally { f.db.close(); }
});

test('dialog Tab key wraps focus and Escape-style close restores focus to the opener', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner');
    const opener = buttons(dom.root, 'Add preaching')[0];
    opener.focus();
    opener.dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    const focusables = all(dialog, e => ['button', 'input', 'select', 'textarea', 'a'].includes(e.tag) && !e.hasAttribute('disabled'));
    focusables.at(-1).focus();
    let prevented = false;
    dialog.dispatch('keydown', { key: 'Tab', shiftKey: false, preventDefault() { prevented = true; } });
    assert.ok(prevented);
    assert.equal(dom.document.activeElement, focusables[0], 'Tab from the last control returns to the first');
    prevented = false;
    dialog.dispatch('keydown', { key: 'Tab', shiftKey: true, preventDefault() { prevented = true; } });
    assert.equal(dom.document.activeElement, focusables.at(-1), 'Shift+Tab from the first control goes to the last');
    dialog.dispatch('keydown', { key: 'a', preventDefault() { assert.fail('only Tab is intercepted'); } });
    dialog.close();
    assert.equal(dom.document.activeElement, opener);
    assert.equal(all(dom.document.body, e => e.tag === 'dialog').length, 0);
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------- New workspace

const openNewWorkspace = dom => {
  buttons(dom.header, 'Switch workspace ▾')[0].dispatch('click');
  buttons(dom.header, 'New workspace')[0].dispatch('click');
  return one(dom.document.body, e => e.tag === 'dialog' && e.open);
};

test('New workspace is offered in the header switcher even with one workspace, and opens a labelled dialog', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner');
    dom.document.body.append(dom.header); // the harness leaves it detached, and a detached opener cannot take focus back
    assert.equal(dom.app.state.workspaces.length, 1);
    const toggle = buttons(dom.header, 'Switch workspace ▾')[0];
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    toggle.dispatch('click');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(buttons(dom.header, 'New workspace').length, 1);
    buttons(dom.header, 'New workspace')[0].dispatch('click');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false', 'the menu closes when the dialog opens');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    assert.equal(textOf(one(dialog, e => e.getAttribute('id') === dialog.getAttribute('aria-labelledby'))), 'New workspace');
    const name = one(dialog, e => e.getAttribute('name') === 'name');
    assert.equal(dom.document.activeElement, name, 'the name field is focused');
    assert.match(textOf(dialog), /Workspace name/);
    buttons(dialog, 'Cancel')[0].dispatch('click');
    assert.equal(all(dom.document.body, e => e.tag === 'dialog').length, 0);
    assert.equal(dom.document.activeElement, toggle, 'focus returns to the switcher');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM workspaces')[0].n, 2, 'cancel creates nothing');
  } finally { f.db.close(); }
});

test('New workspace checks the name like the server (3 to 120 characters, trimmed) before posting', async () => {
  const f = await fixture();
  try {
    const posts = [];
    const base = realApi(f, 'owner');
    const dom = await mountApp(f, 'owner', { api: { ...base, post: (path, body) => { posts.push(path); return base.post(path, body); } } });
    const dialog = openNewWorkspace(dom);
    const name = one(dialog, e => e.getAttribute('name') === 'name');
    for (const bad of ['', '  ab  ', 'x'.repeat(121)]) {
      name.setAttribute('aria-invalid', 'false');
      name.value = bad;
      one(dialog, e => e.tag === 'form').dispatch('submit');
      await settle();
      assert.equal(name.getAttribute('aria-invalid'), 'true', JSON.stringify(bad.slice(0, 5)));
      assert.match(textOf(dialog), /The name must be 3 to 120 characters\./);
      assert.equal(dom.document.activeElement, name);
      assert.ok(dialog.open);
    }
    assert.deepEqual(posts.filter(p => p === '/api/workspaces'), [], 'nothing was sent');
    name.value = 'x'.repeat(120);
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => !dialog.open, 'a name of exactly 120 characters is accepted');
  } finally { f.db.close(); }
});

test('New workspace creates it, reloads the list and switches to it', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner');
    const dialog = openNewWorkspace(dom);
    one(dialog, e => e.getAttribute('name') === 'name').value = '  Youth Ministry  ';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => !dialog.open, 'dialog closed');
    const row = f.db.query("SELECT id, name, owner_account_id FROM workspaces WHERE name = 'Youth Ministry'")[0];
    assert.equal(row.owner_account_id, ids.owner, 'the name is stored trimmed, owned by the signed-in account');
    await until(() => dom.app.state.workspaceId === row.id && dom.app.state.phase === 'ready', 'switched to the new workspace');
    assert.equal(dom.app.state.workspaces.length, 2);
    assert.equal(dom.app.state.role, 'owner');
    assert.match(textOf(dom.toast), /Workspace created/);
    assert.equal(textOf(one(dom.header, e => e.hasClass('brand-workspace'))), 'Youth Ministry');
    assert.equal(one(dom.root, e => e.getAttribute('data-first-run') === 'welcome').getAttribute('data-first-run'), 'welcome', 'the new blank workspace opens the welcome');
    assert.ok(!textOf(dom.root).includes('Alpha'), 'the previous workspace is not shown');
    assert.ok(!textOf(dom.root).includes('Harbor Chapel'), 'the previous workspace locations are not shown');
    buttons(dom.header, 'Switch workspace ▾')[0].dispatch('click');
    assert.equal(all(dom.header, e => e.tag === 'button' && e.getAttribute('aria-pressed') === 'true').map(textOf).join('|'), 'Youth Ministry · Owner');
  } finally { f.db.close(); }
});

test('retrying a failed new-workspace load still opens first run', async () => {
  const f = await fixture();
  try {
    const base = realApi(f, 'owner');
    let created = false;
    let failed = false;
    const api = { ...base,
      post: async (path, body) => { const result = await base.post(path, body); if (path === '/api/workspaces') created = true; return result; },
      get: path => {
        if (created && !failed && path.includes('/sermons')) { failed = true; return Promise.reject(new ApiError(503, 'x')); }
        return base.get(path);
      }
    };
    const dom = await mountApp(f, 'owner', { api });
    const dialog = openNewWorkspace(dom);
    one(dialog, e => e.getAttribute('name') === 'name').value = 'Youth Ministry';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => dom.app.state.phase === 'error', 'new workspace load failed');
    buttons(dom.root, 'Try again')[0].dispatch('click');
    await until(() => dom.app.state.phase === 'ready', 'workspace load retried');
    assert.equal(dom.hash(), '#/welcome');
    one(dom.root, e => e.getAttribute('data-first-run') === 'welcome');
  } finally { f.db.close(); }
});

test('New workspace still opens the new workspace when the list reload fails', async () => {
  const f = await fixture();
  try {
    const base = realApi(f, 'owner');
    let created = false;
    const api = { ...base,
      post: async (path, body) => { const r = await base.post(path, body); if (path === '/api/workspaces') created = true; return r; },
      get: (path) => (created && path === '/api/workspaces' ? Promise.reject(new ApiError(503, 'x')) : base.get(path)) };
    const dom = await mountApp(f, 'owner', { api });
    const dialog = openNewWorkspace(dom);
    one(dialog, e => e.getAttribute('name') === 'name').value = 'Youth Ministry';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => dom.app.state.workspaces.length === 2 && dom.app.state.phase === 'ready', 'opened from the create response');
    assert.equal(dom.app.state.workspaceId, dom.app.state.workspaces[1].id);
    assert.match(textOf(dom.toast), /could not be refreshed/);
  } finally { f.db.close(); }
});

test('New workspace shows a server error inside the dialog and changes nothing', async () => {
  const f = await fixture();
  try {
    const base = realApi(f, 'owner');
    let failure = new ApiError(500, 'boom');
    const dom = await mountApp(f, 'owner', { api: { ...base, post: (path, body) => { if (path === '/api/workspaces') return Promise.reject(failure); return base.post(path, body); } } });
    const dialog = openNewWorkspace(dom);
    one(dialog, e => e.getAttribute('name') === 'name').value = 'Youth Ministry';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => !one(dialog, e => e.hasClass('form-error')).hasAttribute('hidden'), 'error shown');
    assert.ok(dialog.open, 'the dialog stays open so the name can be fixed or retried');
    assert.match(textOf(dialog), /Something went wrong on our side/);
    assert.equal(one(dialog, e => e.tag === 'button' && textOf(e) === 'Create workspace').hasAttribute('disabled'), false, 'can retry');
    assert.equal(dom.app.state.workspaceId, ids.w1);
    assert.equal(dom.app.state.workspaces.length, 1);
    failure = new ApiError(400, 'invalid_workspace_name');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => /3 to 120 characters/.test(textOf(one(dialog, e => e.hasClass('form-error')))), 'the server name rule is explained');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM workspaces')[0].n, 2);
  } finally { f.db.close(); }
});

test('a person with no workspace creates one from the empty state, with the same name rule', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'outsider');
    assert.equal(dom.app.state.phase, 'no-workspace');
    assert.match(textOf(dom.root), /Create your own private workspace/);
    assert.equal(buttons(dom.header, 'New workspace').length, 0, 'the header offers nothing before there is a workspace');
    const form = all(dom.root, e => e.tag === 'form')[0];
    one(form, e => e.getAttribute('name') === 'name').value = 'ab';
    form.dispatch('submit');
    await settle();
    assert.match(textOf(form), /The name must be 3 to 120 characters\./);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM workspaces')[0].n, 2);
    one(form, e => e.getAttribute('name') === 'name').value = ' Grace Chapel ';
    form.dispatch('submit');
    await until(() => dom.app.state.phase === 'ready', 'created and opened');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM workspaces WHERE name = 'Grace Chapel'")[0].n, 1);
  } finally { f.db.close(); }
});

test('legacy calendar routes resolve to the Library location directory without errors', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner', { hash: '#/library/calendar?y=2025&m=3' });
    assert.equal(dom.root.querySelector('[data-view="locations"]') !== null || one(dom.root, e => e.hasClass('library')).getAttribute('data-view') === 'locations', true);
    assert.match(textOf(dom.root), /Harbor Chapel/);
    assert.ok(!/Open the calendar/i.test(textOf(dom.root)), 'no Calendar option renders anywhere');
  } finally { f.db.close(); }
});

test('empty, error, access-denied and signed-out states render with the right roles', async () => {
  const f = await fixture();
  try {
    f.db.execute('DELETE FROM preaching_events WHERE workspace_id = ?', [ids.w1]);
    f.db.execute('DELETE FROM sermon_versions WHERE workspace_id = ?', [ids.w1]);
    f.db.execute('DELETE FROM sermon_scripture_refs WHERE workspace_id = ?', [ids.w1]);
    f.db.execute('DELETE FROM sermons WHERE workspace_id = ?', [ids.w1]);
    f.db.execute('DELETE FROM places WHERE workspace_id = ?', [ids.w1]);
    const empty = await mountApp(f, 'owner', { hash: '#/library' });
    assert.match(textOf(empty.root), /No locations yet/);
    assert.equal(one(empty.root, e => e.hasClass('state')).getAttribute('role'), 'status');
    assert.equal(buttons(empty.root, 'Add preaching').length >= 1, true);
    const emptyViewer = await mountApp(f, 'viewer');
    assert.match(textOf(emptyViewer.root), /Editors and owners can add locations/);
    assert.equal(buttons(emptyViewer.root, 'Add preaching').length, 0);

    const base = realApi(f, 'owner');
    const failing = status => ({ ...base, get: async path => { if (path.includes('/sermons')) throw new ApiError(status, 'x'); return base.get(path); } });
    const denied = await mountApp(f, 'owner', { api: failing(404) });
    assert.equal(denied.app.state.phase, 'denied');
    assert.match(textOf(denied.root), /don’t have access to this workspace/);
    assert.equal(one(denied.root, e => e.hasClass('state')).getAttribute('role'), 'alert');

    const broken = await mountApp(f, 'owner', { api: failing(503) });
    assert.equal(broken.app.state.phase, 'error');
    assert.equal(one(broken.root, e => e.hasClass('state')).getAttribute('role'), 'alert');
    assert.match(textOf(broken.root), /could not be loaded/);
    const retry = buttons(broken.root, 'Try again');
    assert.equal(retry.length, 1);

    const out = await mountApp(f, null);
    assert.equal(out.app.state.phase, 'signedout');
    assert.match(textOf(out.root), /Your session has ended/);
    assert.equal(one(out.root, e => e.tag === 'a' && e.getAttribute('href') === '/').tag, 'a');

    const lost = await mountApp(f, 'outsider');
    assert.equal(lost.app.state.phase, 'no-workspace');
    assert.match(textOf(lost.root), /don’t have a workspace yet/);
  } finally { f.db.close(); }
});

test('QA12: loading is announced once through #announcer, and the skeleton is not a live region', async () => {
  const f = await fixture();
  try {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const base = realApi(f, 'owner');
    const slow = { ...base, get: async path => { if (path.includes('/sermons')) await gate; return base.get(path); } };
    const document = new FakeDocument();
    globalThis.document = document;
    const root = document.make('main');
    document.body.append(root);
    const announcer = document.make('div');
    const app = createApp({ api: slow, root, headerRoot: document.make('header'), announcer, toastRoot: document.make('div'),
      getHash: () => '', setHash() {}, storage: { get: () => null, set() {} }, today: () => '2026-11-13', navigate() {} });
    const started = app.start();
    await settle();
    const loading = one(root, e => e.hasClass('state-loading'));
    assert.equal(loading.getAttribute('role'), null, 'not a status node inserted with its text');
    assert.equal(loading.getAttribute('aria-live'), null);
    assert.equal(loading.getAttribute('aria-busy'), 'true');
    assert.equal(textOf(announcer), 'Loading your library…');
    app.render();
    assert.equal(textOf(announcer), 'Loading your library…', 'a re-render while loading does not announce again');
    release();
    await started;
    assert.equal(all(root, e => e.hasClass('state-loading')).length, 0);
    assert.equal(all(root, e => e.hasAttribute('data-location-card')).length, 1);
  } finally { f.db.close(); }
});

test('unknown sermon ids and bad routes show a not-found state, not a crash', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner', { hash: '#/sermons/' + ids.sermon2 }); // belongs to the other workspace
    await until(() => /Sermon not found/.test(textOf(dom.root)), 'not-found state');
    assert.ok(!textOf(dom.root).includes('Beta Secret'));
    dom.go('#/nowhere');
    assert.match(textOf(dom.root), /That page doesn’t exist/);
  } finally { f.db.close(); }
});

test('data client pages through more than one page of sermons and events', async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 130; i++) {
      f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [`c1000000-0000-4000-8000-${String(i).padStart(12, '0')}`, ids.w1, 'Bulk ' + i]);
    }
    const lib = await createLibraryClient(realApi(f, 'viewer'), ids.w1).loadLibrary();
    assert.equal(lib.sermons.length, 131);
    assert.equal(new Set(lib.sermons.map(s => s.id)).size, 131);
    assert.equal(lib.events.length, 1);
  } finally { f.db.close(); }
});

test('text from the API is rendered as text, never as markup', async () => {
  const f = await fixture();
  try {
    const nasty = '<img src=x onerror=alert(1)>';
    f.db.execute('UPDATE sermons SET title = ?, series_name = ? WHERE id = ?', [nasty, nasty, ids.sermon1]);
    f.db.execute('UPDATE places SET display_name = ? WHERE id = ?', [nasty, ids.place1]);
    const dom = await mountApp(f, 'owner');
    const card = one(dom.root, e => e.hasAttribute('data-location-card'));
    assert.ok(textOf(card).includes(nasty));
    assert.equal(all(dom.root, e => e.tag === 'img').length, 0);
    dom.go('#/sermons/' + ids.sermon1);
    await until(() => all(dom.root, e => e.getAttribute('data-view') === 'sermon-detail').length === 1 && textOf(dom.root).includes(nasty), 'the detail is shown');
    assert.equal(all(dom.root, e => e.tag === 'img').length, 0);
  } finally { f.db.close(); }
});

test('sign out posts to the logout route and returns to the sign-in page', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner');
    buttons(dom.header, 'Sign out')[0].dispatch('click');
    await settle(); await settle();
    assert.equal(dom.navigated, '/');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM auth_sessions WHERE revoked_at IS NOT NULL')[0].n, 1);
  } finally { f.db.close(); }
});

test('a slow load for the previous workspace cannot overwrite the workspace you switched to', async () => {
  const f = await fixture();
  try {
    f.db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,'viewer',CURRENT_TIMESTAMP)", [ids.w2, ids.editor]);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const base = realApi(f, 'editor');
    const slow = { ...base, get: async path => { if (path.startsWith(`/api/workspaces/${ids.w1}/sermons`)) await gate; return base.get(path); } };
    const document = new FakeDocument();
    globalThis.document = document;
    const root = document.make('main'), headerRoot = document.make('header');
    document.body.append(root);
    const app = createApp({ api: slow, root, headerRoot, announcer: document.make('div'), toastRoot: document.make('div'),
      getHash: () => '', setHash() {}, storage: { get: () => ids.w1, set() {} }, today: () => '2026-11-13', navigate() {} });
    const started = app.start();
    await until(() => buttons(headerRoot, 'Switch workspace ▾').length === 1, 'header offers both workspaces');
    one(headerRoot, e => e.tag === 'button' && textOf(e).startsWith('Private Beta')).dispatch('click');
    await until(() => app.state.phase === 'ready' && app.state.workspaceId === ids.w2, 'second workspace loaded');
    release();
    await started;
    await settle();
    assert.equal(app.state.workspaceId, ids.w2);
    assert.deepEqual(app.state.items.map(item => item.title), ['Beta Secret Sermon']);
    assert.ok(!textOf(root).includes('Harbor Chapel'), 'the first workspace must not appear under the second');
    assert.match(textOf(root), /Beta Chapel/);
  } finally { f.db.close(); }
});

test('a bad date is reported on the input that is visible for the chosen precision', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    buttons(dom.root, 'Add preaching')[0].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    const field = name => one(dialog, e => e.getAttribute('name') === name);
    field('date_precision').value = 'year';
    field('date_precision').dispatch('change');
    field('preached_on_year').value = '20';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => field('preached_on_year').getAttribute('aria-invalid') === 'true', 'error shown on the year input');
    assert.equal(field('preached_on').getAttribute('aria-invalid'), null, 'hidden day input is not the one flagged');
    assert.equal(dom.document.activeElement, field('preached_on_year'));
    assert.match(textOf(dialog), /Check the date/);
    assert.ok(dialog.open);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE sermon_id = ?', [ids.sermon1])[0].n, 1);
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------- browser QA regressions (docs/qa/issue-2-browser-a11y.md)

const headings = node => all(node, e => /^h[1-6]$/.test(e.tag)).map(e => ({ level: Number(e.tag[1]), text: textOf(e).trim(), id: e.getAttribute('id') }));
function assertHeadingOutline(root, where) {
  const list = headings(root);
  assert.equal(list.filter(item => item.level === 1).length, 1, `${where}: exactly one h1 (${JSON.stringify(list)})`);
  assert.equal(list[0].level, 1, `${where}: the h1 comes first`);
  list.forEach((item, i) => assert.ok(i === 0 || item.level <= list[i - 1].level + 1, `${where}: "${item.text}" skips from h${list[i - 1]?.level} to h${item.level}`));
}

test('QA1/QA2: every primary route and the sermon page have one h1 and never skip a heading level', async () => {
  const f = await fixture();
  try {
    for (const hash of ['#/library/covers', '#/library/rows', '#/library/table', '#/all-sermons', '#/library/places/' + ids.place1, '#/library/places/none', '#/sermons/' + ids.sermon1]) {
      const dom = await mountApp(f, 'owner', { hash });
      await settle();
      assertHeadingOutline(dom.root, hash);
    }
    const dom = await mountApp(f, 'owner', { hash: '#/library/covers' });
    dom.go('#/library/places/' + ids.place1);
    const title = one(dom.root, e => e.tag === 'h1');
    assert.equal(title.getAttribute('id'), 'page-title');
    assert.equal(title.getAttribute('tabindex'), '-1');
    assert.equal(dom.document.activeElement, title, 'arriving on a location history moves focus to its heading');
  } finally { f.db.close(); }
});

test('QA3/QA4: sermon tag chips and every cover palette meet WCAG AA text contrast', () => {
  const css = read(join(publicDir, 'assets/app.css'));
  const chip = rule(css, '.chip');
  assert.ok(!('opacity' in rule(css, '.detail-head .eyebrow')), 'the eyebrow is not faded below AA');
  for (const palette of ['moss', 'linen', 'night', 'sage', 'clay', 'pine', 'paper']) {
    const { background, color } = rule(css, `.cover-${palette}`);
    const bg = hex(background);
    assert.ok(contrast(hex(color), bg) >= 4.5, `${palette} text: ${contrast(hex(color), bg).toFixed(2)}`);
    // Tag and passage chips sit on the sermon header whatever its palette.
    const chipBg = over(hex(chip.background), bg);
    assert.ok(contrast(hex(chip.color), chipBg) >= 4.5, `${palette} chip: ${contrast(hex(chip.color), chipBg).toFixed(2)}`);
  }
});

test('QA10: text inputs, selects and textareas have a 3:1 border on every surface they sit on', () => {
  const css = read(join(publicDir, 'assets/app.css'));
  const vars = variables(css);
  const edge = hex(vars['--control-edge']);
  for (const surface of ['--paper', '--panel', '--background']) {
    assert.ok(contrast(edge, hex(vars[surface])) >= 3, `${surface}: ${contrast(edge, hex(vars[surface])).toFixed(2)}`);
  }
  for (const selector of ['.search input, .sort select', '.input, .select', '.field input, .field select, .field textarea']) {
    const line = css.split('\n').find(l => l.startsWith(selector + ' {'));
    assert.ok(line, selector);
    assert.match(line, /border:\s*1px solid var\(--control-edge\)/, `${selector} uses the control edge colour`);
  }
});

test('QA5/QA8/QA9: phones keep 2-col location covers, compact icon top bar, stacked tables, and 24px targets', async () => {
  const css = read(join(publicDir, 'assets/app.css'));
  const phone = css.slice(css.indexOf('@media (max-width: 720px)'));
  assert.match(phone, /\.locations-grid\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/, 'phones use 2-column location covers');
  assert.match(phone, /\.dialog\s*\{[^}]*width:\s*calc\(100vw - 16px\)/, 'dialogs go full-width on phones');
  assert.match(css, /\.check input\s*\{\s*width:\s*24px;\s*height:\s*24px;/);
  assert.match(css, /\.event-item a\s*\{[^}]*min-height:\s*24px/);
  const f = await fixture();
  try {
    for (const view of ['covers', 'rows', 'table']) {
      const dom = await mountApp(f, 'owner', { hash: `#/library/${view}` });
      assert.ok(one(dom.root, e => e.hasClass('library')).hasClass(`library-${view}`), `${view} marks its page`);
    }
  } finally { f.db.close(); }
});

test('QA13: phones render compact icon-only top bar and Library/Location history keep actions reachable', async () => {
  const css = read(join(publicDir, 'assets/app.css'));
  // The phone block runs to the next reduced-motion block after it. The splash's own reduced-motion rule sits earlier in app.css (T10).
  const phoneStart = css.lastIndexOf('@media (max-width: 720px)');
  const phone = css.slice(phoneStart, css.indexOf('@media (prefers-reduced-motion', phoneStart));
  assert.match(phone, /\.main-nav \.nav-icon-link\s*\{\s*width:\s*44px;\s*height:\s*44px;/, 'compact icon buttons are 44px touch targets in the mobile top bar');
  assert.match(phone, /\.header-inner\s*\{[^}]*flex-wrap:\s*wrap;/, 'the Original header wraps to a second row instead of widening the page');
  assert.doesNotMatch(phone, /\.who\s*\{[^}]*display:\s*inline/, 'the who label stays hidden on phones');
  const f = await fixture();
  try {
    for (const actor of ['owner', 'viewer']) {
      for (const view of ['covers', 'rows', 'table']) {
        const dom = await mountApp(f, actor, { hash: `#/library/${view}` });
        const head = one(dom.root, e => e.hasClass('page-head'));
        assert.equal(all(dom.root, e => e.tag === 'h1').length, 1, 'one h1 per page');
        assert.equal(all(head, e => e.tag === 'h1').length, 1, 'page head keeps the page title');
        assert.equal(buttons(head, 'Add preaching').length, actor === 'owner' ? 1 : 0);
      }
    }
    const covers = await mountApp(f, 'owner', { hash: '#/library/covers' });
    const signOutButtons = buttons(covers.header, 'Sign out');
    assert.equal(signOutButtons.length, 1, 'Sign out is a labelled control in the header');
  } finally { f.db.close(); }
});

test('QA7: after a saved dialog the page is re-rendered and focus returns to the control that opened it', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/sermons/' + ids.sermon1 });
    await settle();
    const opener = buttons(dom.root, 'Add preaching')[0];
    opener.focus();
    opener.dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    await settle();
    const precision = one(dialog, e => e.getAttribute('name') === 'date_precision');
    precision.value = 'unknown'; precision.dispatch('change');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await settle(); await settle(); await settle();
    assert.ok(!dialog.open, 'saved');
    const active = dom.document.activeElement;
    assert.ok(active.isConnected, 'focus is on something still in the page, not on a removed button');
    assert.equal(textOf(active).trim(), 'Add preaching');
    assert.notEqual(active, opener, 'the re-rendered button, not the stale one');
  } finally { f.db.close(); }
});

test('QA7: restoring focus copes with ids that are not valid in a #selector, and falls back to the page heading', async () => {
  const { rememberFocus, restoreFocus } = await import(J('dom.js'));
  const document = new FakeDocument();
  globalThis.document = document;
  const main = document.make('main');
  document.body.append(main);
  const build = () => {
    const heading = document.make('h1'); heading.setAttribute('id', 'page-title');
    const odd = document.make('button'); odd.setAttribute('id', 'row:1.a'); odd.append('Open');
    const prefix = document.make('div'); prefix.setAttribute('id', 'row'); // `#row:1.a` would parse as id "row" plus junk
    main.replaceChildren(heading, prefix, odd);
    return { heading, odd };
  };
  const first = build();
  first.odd.focus();
  const saved = rememberFocus();
  assert.equal(saved.id, 'row:1.a');
  const second = build();
  assert.doesNotThrow(() => restoreFocus(main, saved));
  assert.equal(document.activeElement, second.odd, 'the re-rendered control with the same id');
  // Gone entirely: the heading gets focus instead of <body>.
  second.odd.focus();
  const gone = rememberFocus();
  main.replaceChildren(second.heading);
  restoreFocus(main, gone);
  assert.equal(document.activeElement, second.heading);
});

test('QA15: after a saved Edit location dialog the place page reloads and focus lands on the re-rendered button, not <body>', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner', { hash: '#/library/places/' + ids.place1 });
    await settle(); await settle();
    const opener = one(dom.root, e => e.getAttribute('data-action') === 'edit-location');
    opener.focus();
    opener.dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog');
    await settle();
    one(dialog, e => e.getAttribute('name') === 'display_name').value = 'Harbor Chapel East';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await settle(); await settle(); await settle();
    assert.ok(!dialog.open, 'saved');
    assert.equal(textOf(one(dom.root, e => e.tag === 'h1')), 'Harbor Chapel East', 'the place page was reloaded');
    const active = dom.document.activeElement;
    assert.notEqual(active, dom.document.body, 'focus is not dropped on <body>');
    assert.ok(active.isConnected, 'focus is on something still in the page');
    assert.equal(active.getAttribute('data-action'), 'edit-location');
    assert.notEqual(active, opener, 'the re-rendered button, not the stale one');
  } finally { f.db.close(); }
});

test('QA15: focus restoration returns to the same one of several identical buttons, and to the last one if the list shrank', async () => {
  const { rememberFocus, restoreFocus } = await import(J('dom.js'));
  const document = new FakeDocument();
  globalThis.document = document;
  const main = document.make('main');
  document.body.append(main);
  const build = count => {
    const buttonsMade = Array.from({ length: count }, () => { const b = document.make('button'); b.append('Rename'); return b; });
    main.replaceChildren(...buttonsMade);
    return buttonsMade;
  };
  const first = build(3);
  first[1].focus();
  const saved = rememberFocus();
  assert.equal(saved.nth, 1);
  const second = build(3);
  restoreFocus(main, saved);
  assert.equal(document.activeElement, second[1], 'the second Rename, not the first');
  second[2].focus();
  const last = rememberFocus();
  const third = build(2);
  restoreFocus(main, last);
  assert.equal(document.activeElement, third[1], 'the list got shorter, so the last button gets focus');
});

test('QA15: a dialog whose opener was replaced while it was open still returns focus to the replacement on close', async () => {
  const { h, openDialog } = await import(J('dom.js'));
  const document = new FakeDocument();
  globalThis.document = document;
  const main = document.make('main');
  document.body.append(main);
  const makeButton = () => { const b = document.make('button'); b.append('Log preaching'); return b; };
  const opener = makeButton();
  main.append(opener);
  opener.focus();
  const { close, dialog } = openDialog({ title: 'Log a preaching', body: h('p', null, 'Body') });
  assert.ok(dialog.open);
  const replacement = makeButton();
  main.replaceChildren(replacement);
  document.activeElement = document.body; // the browser has nothing to give focus back to
  close();
  assert.equal(document.activeElement, replacement);
});


test('F18: closing a dialog with the mouse returns a visibly marked focus to its opener, and to a re-rendered replacement', async () => {
  const { h, openDialog, rememberFocus, restoreFocus } = await import(J('dom.js'));
  const document = new FakeDocument();
  globalThis.document = document;
  const main = document.make('main');
  document.body.append(main);
  const opener = document.make('button');
  opener.append('Edit');
  main.append(opener);
  opener.focus();
  const { close } = openDialog({ title: 'Edit sermon', body: h('p', null, 'Body') });
  assert.notEqual(document.activeElement, opener, 'the dialog takes focus');
  close();
  assert.equal(document.activeElement, opener, 'focus goes back to the opener');
  assert.equal(opener.hasAttribute('data-focus-return'), true, 'and is marked so its ring shows even after a mouse close');
  opener.dispatch('blur');
  // The page re-rendered while the dialog was open (a save refreshed the list): the replacement gets focus and the ring.
  opener.focus();
  const second = openDialog({ title: 'Edit sermon', body: h('p', null, 'Body') });
  const rerendered = document.make('button');
  rerendered.append('Edit');
  main.replaceChildren(rerendered);
  document.activeElement = document.body;
  second.close();
  assert.equal(document.activeElement, rerendered);
  assert.equal(rerendered.hasAttribute('data-focus-return'), true, 'a re-rendered opener still shows where focus went back');
  main.replaceChildren(opener);
  opener.focus();
  opener.setAttribute('data-focus-return', ''); // focus was given back with the ring, as after the first close
  // A re-render replaces the marked opener: the replacement keeps the visible ring.
  const saved = rememberFocus();
  const replacement = document.make('button');
  replacement.append('Edit');
  main.replaceChildren(replacement);
  document.activeElement = document.body;
  assert.equal(restoreFocus(main, saved), true);
  assert.equal(document.activeElement, replacement);
  assert.equal(replacement.hasAttribute('data-focus-return'), true, 'the replacement shows the ring too');
  replacement.dispatch('blur');
  assert.equal(replacement.hasAttribute('data-focus-return'), false, 'the mark goes when focus leaves');
  // A control that only had ordinary focus is restored without the mark.
  const plain = rememberFocus();
  const again = document.make('button');
  again.append('Edit');
  main.replaceChildren(again);
  document.activeElement = document.body;
  restoreFocus(main, plain);
  assert.equal(again.hasAttribute('data-focus-return'), false);
});

test('F20: a dialog form shows "Saving…" in a status region while its save is pending and clears it when the save fails', async () => {
  const { h, openDialog } = await import(J('dom.js'));
  const { actions, wireForm, formErrorBox } = await import(J('views/dialogs.js'));
  const document = new FakeDocument();
  globalThis.document = document;
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Create location');
  const formError = formErrorBox();
  const form = h('form', null, formError, node);
  const opened = openDialog({ title: 'New location', body: form });
  let fail;
  wireForm({ form, submit, formError, fields: {}, dialog: opened, save: () => new Promise((_, reject) => { fail = reject; }) });
  const status = form.querySelector('[data-form-status]');
  assert.equal(status.getAttribute('role'), 'status', 'the status region exists before the save starts');
  assert.equal(status.textContent, '');
  form.dispatch('submit');
  assert.equal(status.textContent, 'Saving…');
  assert.equal(submit.hasAttribute('disabled'), true);
  fail(new Error('network down'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(status.textContent, '', 'the pending status goes when the save fails');
  assert.equal(submit.hasAttribute('disabled'), false);
});

// ---------------------------------------------------------------- location history and Add preaching edge cases

test('location history is one row per sermon listing every date preached there, newest first, and #/library/places/none holds NULL-place events', async () => {
  const f = await fixture();
  try {
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
      ['f0000000-0000-4000-8000-0000000000a1', ids.w1, ids.sermon1, ids.version1, ids.place1, '2025-06-01', 'exact']);
    f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
      ['f0000000-0000-4000-8000-0000000000a2', ids.w1, ids.sermon1, ids.version1, null, '2024-01-07', 'exact']);
    const dom = await mountApp(f, 'viewer', { hash: '#/library/places/' + ids.place1 });
    const history = one(dom.root, e => e.getAttribute('data-view') === 'location-history');
    assert.ok(history.hasClass('history-table'), 'history opens in Table');
    const rows = all(history, e => e.tag === 'tr' && e.hasClass('clickable-row'));
    assert.equal(rows.length, 1, 'repeated occasions of one sermon are one row');
    assert.match(textOf(rows[0]), /\+1 earlier/, 'the latest date shows first, the rest behind "+1 earlier"');
    one(rows[0], e => e.hasClass('ch-earlier')).dispatch('click');
    const text = textOf(all(one(dom.root, e => e.getAttribute('data-view') === 'location-history'), e => e.tag === 'tr' && e.hasClass('clickable-row'))[0]);
    assert.match(text, /Alpha Hope Sermon/);
    assert.ok(/Jun(e)? 1, 2025/.test(text) && /Mar(ch)? 9, 2025/.test(text), 'every date here is listed');
    assert.ok(text.search(/Jun(e)? 1, 2025/) < text.search(/Mar(ch)? 9, 2025/), 'most recent occurrence first');
    assert.ok(!/Jan(uary)? 7, 2024/.test(text), 'a NULL-place event is not part of this location');
    assert.equal(textOf(one(rows[0], e => e.getAttribute('data-label') === 'Times here')).trim(), '2');

    dom.go('#/library/places/none');
    const none = one(dom.root, e => e.getAttribute('data-view') === 'location-history');
    const noneRows = all(none, e => e.tag === 'tr' && e.hasClass('clickable-row'));
    assert.equal(noneRows.length, 1);
    assert.match(textOf(noneRows[0]), /Jan(uary)? 7, 2024/);
    assert.ok(!/Jun(e)? 1, 2025/.test(textOf(noneRows[0])));
  } finally { f.db.close(); }
});

test('Add preaching: a duplicate occasion is a message on the form, the button can retry, and nothing is written', async () => {
  const f = await fixture();
  try {
    const before = f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE workspace_id = ?', [ids.w1])[0].n;
    const dom = await mountApp(f, 'editor', { hash: '#/library/places/' + ids.place1 });
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    assert.equal(one(dialog, e => e.getAttribute('name') === 'place_id').value, ids.place1, 'the location is preselected');
    const titleInput = one(dialog, e => e.getAttribute('name') === 'title');
    titleInput.value = 'Alpha Hope';
    titleInput.dispatch('input');
    one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
    one(dialog, e => e.getAttribute('name') === 'preached_on').value = '2025-03-09'; // already logged for this place
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => /already logged for that location and date/.test(textOf(dialog)), 'the duplicate message');
    assert.ok(dialog.open, 'stays open');
    assert.equal(one(dialog, e => e.tag === 'button' && textOf(e) === 'Save preaching').hasAttribute('disabled'), false, 'can retry');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE workspace_id = ?', [ids.w1])[0].n, before);
  } finally { f.db.close(); }
});


// ---------------------------------------------------------------- directory totals, sort and filter, pending save, thumbnails

const { filterAndSortLocations, locationCountText, validateThumbnailFile } = await import(J('locations-model.js'));
const SERMON_B = 'c0000000-0000-4000-8000-0000000000b3';
function seedTotals(f) {
  f.db.execute('UPDATE places SET city = ?, country = ? WHERE id = ?', ['Manila', 'Philippines', ids.place1]);
  f.db.execute('INSERT INTO sermons(id,workspace_id,title) VALUES (?,?,?)', [SERMON_B, ids.w1, 'Second Sermon']);
  const insert = (n, sermon, place, day) => f.db.execute('INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,?)',
    ['f0000000-0000-4000-8000-0000000000c' + n, ids.w1, sermon, null, place, day, 'exact']);
  insert(1, ids.sermon1, ids.place1, '2025-06-01');
  insert(2, SERMON_B, ids.place1, '2025-04-01');
  insert(3, ids.sermon1, null, '2024-01-07');
}

test('Library shows unique sermons, preaching totals, city, country and dates in every view, and No location appears last without an edit control', async () => {
  const f = await fixture();
  try {
    seedTotals(f);
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    const cards = all(dom.root, e => e.hasAttribute('data-location-card'));
    assert.deepEqual(cards.map(c => c.getAttribute('data-location-id')), [ids.place1, 'none'], 'No location is listed, and last');
    assert.match(textOf(cards[0]), /Manila, Philippines/);
    const headline = one(cards[0], e => e.hasClass('location-card-title'));
    assert.equal(headline.tag, 'h2');
    assert.equal(textOf(headline).trim(), 'Harbor Chapel', 'the location name is the headline under the cover');
    assert.ok(one(headline, e => e.hasClass('card-link')), 'the headline is the card link');
    assert.equal(all(one(cards[0], e => e.hasClass('card-body')), e => e.hasClass('card-place-sub')).length, 0, 'City, Country is not repeated under the headline');
    const place = one(one(cards[0], e => e.hasClass('location-cover')), e => e.hasClass('location-cover-place'));
    assert.equal(textOf(place).trim(), 'Manila, Philippines', 'City, Country sits inside the cover');
    assert.equal(all(one(cards[0], e => e.hasClass('location-cover')), e => e.hasClass('card-link')).length, 0, 'no link inside the cover');
    assert.match(textOf(cards[0]), /2 sermons · 3 preachings/);
    assert.match(textOf(cards[0]), /Last preached Jun 1, 2025/);
    assert.match(textOf(cards[1]), /No location/);
    assert.equal(textOf(one(cards[1], e => e.hasClass('location-card-title'))).trim(), 'No location', 'No location keeps its name as the headline');
    assert.equal(all(cards[1], e => e.hasClass('location-cover-place')).length, 0, 'the long Unassigned line is not put inside the cover');
    assert.match(textOf(one(cards[1], e => e.hasClass('card-place-sub'))), /Unassigned preaching history/, 'it stays under the headline');
    assert.match(textOf(cards[1]), /1 sermon · 1 preaching/);
    // One count rule: the header and the "Showing" line both count named locations and name No location, a labelled system entry, beside the count.
    const headerCount = textOf(one(dom.root, e => e.hasClass('page-summary'))).split(' · ')[0];
    assert.equal(headerCount, '1 location plus the No location system entry');
    assert.equal(textOf(one(dom.root, e => e.hasClass('result-count'))), `Showing ${headerCount}`, 'header and Showing line use one rule');
    assert.equal(all(cards[0], e => e.hasAttribute('data-system-entry')).length, 0, 'a real location is not a system entry');
    assert.match(textOf(one(cards[1], e => e.hasAttribute('data-system-entry'))), /^System entry$/);
    assert.equal(all(cards[0], e => e.getAttribute('data-action') === 'edit-location').length, 1, 'a real location can be edited');
    assert.equal(all(cards[1], e => e.getAttribute('data-action') === 'edit-location').length, 0, 'the fallback cannot');

    dom.go('#/library/rows');
    const rows = all(dom.root, e => e.hasClass('quick-row'));
    assert.equal(rows.length, 2);
    assert.match(textOf(rows[0]), /Manila, Philippines/);
    assert.match(textOf(rows[0]), /2 sermons/);
    assert.match(textOf(rows[0]), /3 preachings/);
    assert.equal(all(rows[1], e => e.hasAttribute('data-system-entry')).length, 1, 'Quick rows label No location as a system entry');
    assert.equal(all(rows[0], e => e.hasAttribute('data-system-entry')).length, 0);

    dom.go('#/library/table');
    const tr = all(dom.root, e => e.tag === 'tr' && e.hasClass('clickable-row'))[0];
    const cell = label => textOf(one(tr, e => e.getAttribute('data-label') === label)).trim();
    assert.deepEqual([cell('Unique sermons'), cell('Preachings'), cell('First preached'), cell('Last preached')], ['2', '3', 'Mar 9, 2025', 'Jun 1, 2025']);
    const tableRows = all(dom.root, e => e.tag === 'tr' && e.hasClass('clickable-row'));
    assert.equal(all(tableRows[1], e => e.hasAttribute('data-system-entry')).length, 1, 'the table labels No location as a system entry');
  } finally { f.db.close(); }
});

test('locationCountText counts named locations and names the No location system entry beside them', () => {
  const named = id => ({ id, isFallback: false });
  const system = { id: 'none', isFallback: true };
  assert.equal(locationCountText([named('a'), named('b'), system]), '2 locations plus the No location system entry');
  assert.equal(locationCountText([named('a'), system]), '1 location plus the No location system entry');
  assert.equal(locationCountText([named('a'), named('b')]), '2 locations');
  assert.equal(locationCountText([system]), 'the No location system entry');
  assert.equal(locationCountText([]), '0 locations');
});

test('filterAndSortLocations sorts by recent, name and preaching count, filters by name, city and alias, and keeps No location last in the name sort', () => {
  const place = (id, display_name, event_count, sermon_count, last, extra = {}) => ({
    id, display_name, event_count, sermon_count, last_preached_on: last, last_date_precision: last ? 'exact' : 'unknown', isFallback: false, ...extra
  });
  const list = () => [
    place('b', 'Bravo Hall', 5, 2, '2026-01-01', { city: 'Cebu', aliases: ['The Bravo'] }),
    place('a', 'Alpha Chapel', 1, 1, '2026-03-01'),
    place('c', 'Charlie Center', 3, 3, '2026-02-01'),
    place('d', 'Delta Empty', 0, 0, null),
    place('none', 'No location', 9, 9, '2027-01-01', { isFallback: true })
  ];
  const order = options => filterAndSortLocations(list(), options).map(p => p.id).join(',');
  assert.equal(order({ sort: 'recent' }), 'none,a,c,b,d', 'Recently preached: every dated location (No location included) before the undated ones');
  assert.equal(order({ sort: 'name' }), 'a,b,c,d,none');
  assert.equal(order({ sort: 'count' }), 'none,b,c,a,d', 'Most preachings is strictly by count, the fallback included');
  const small = [place('h', 'Harborview', 0, 0, null), place('none', 'No location', 1, 1, '2025-01-01', { isFallback: true })];
  assert.deepEqual(filterAndSortLocations(small, { sort: 'count' }).map(p => p.id), ['none', 'h'], 'one preaching precedes zero');
  assert.deepEqual(filterAndSortLocations(small, { sort: 'name' }).map(p => p.id), ['h', 'none']);
  const zion = [place('none', 'No location', 1, 1, '2025-01-01', { isFallback: true }), place('z', 'Zion Hall', 0, 0, null)];
  assert.deepEqual(filterAndSortLocations(zion, { sort: 'name' }).map(p => p.id), ['z', 'none'], 'name sort keeps the fallback last even after Z');
  assert.deepEqual(filterAndSortLocations(zion, { sort: 'recent' }).map(p => p.id), ['none', 'z'], 'a dated No location precedes an undated location');
  assert.deepEqual(filterAndSortLocations(small, { sort: 'recent' }).map(p => p.id), ['none', 'h'], 'Harborview has no preaching date, so it follows No location (last preached 2025)');
  const undatedAll = [place('none', 'No location', 0, 0, null, { isFallback: true }), place('z', 'Zion Hall', 0, 0, null), place('h', 'Harborview', 0, 0, null)];
  assert.deepEqual(filterAndSortLocations(undatedAll, { sort: 'recent' }).map(p => p.id), ['h', 'z', 'none'], 'among the undated, named locations come first by name and No location is last');
  const unknownDate = [place('u', 'Unknown Day', 1, 1, '2026-05-01', { last_date_precision: 'unknown' }), place('d', 'Dated', 1, 1, '2020-01-01')];
  assert.deepEqual(filterAndSortLocations(unknownDate, { sort: 'recent' }).map(p => p.id), ['d', 'u'], 'a date with unknown precision counts as undated');
  const tie = [place('none', 'No location', 2, 1, '2025-01-01', { isFallback: true }), place('t', 'Tied', 2, 1, '2025-01-01')];
  assert.deepEqual(filterAndSortLocations(tie, { sort: 'count' }).map(p => p.id), ['t', 'none'], 'a full tie keeps the fallback after');
  assert.equal(order({ query: 'charlie' }), 'c', 'by display name');
  assert.equal(order({ query: 'CEB' }), 'b', 'by city, case-insensitive and partial');
  assert.equal(order({ query: 'the bravo' }), 'b', 'by alias');
  assert.equal(order({ query: 'zzz' }), '');
});

test('validateThumbnailFile accepts PNG, JPEG and WebP up to 2 MB and refuses other types and larger files', () => {
  const MB = 1024 * 1024;
  for (const type of ['image/png', 'image/jpeg', 'image/webp']) assert.equal(validateThumbnailFile({ type, size: 2 * MB }), '');
  assert.equal(validateThumbnailFile(null), '');
  assert.match(validateThumbnailFile({ type: 'image/gif', size: 10 }), /PNG, JPEG or WebP/);
  assert.match(validateThumbnailFile({ type: 'image/png', size: 2 * MB + 1 }), /2 MB or smaller/);
});

test('Create location needs a name, saves city and country with no sermons, and checks a thumbnail before upload', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    one(dom.root, e => e.getAttribute('data-action') === 'new-location').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const form = one(dialog, e => e.tag === 'form');
    form.dispatch('submit');
    await until(() => /Enter a location name/.test(textOf(dialog)), 'the name error');
    assert.ok(dialog.open);
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM places WHERE workspace_id = ?', [ids.w1])[0].n, 1, 'nothing saved');

    const file = one(dialog, e => e.getAttribute('type') === 'file');
    file.files = [{ type: 'image/gif', size: 10, name: 'x.gif' }];
    file.dispatch('change');
    assert.equal(file.getAttribute('aria-invalid'), 'true');
    assert.match(textOf(dialog), /PNG, JPEG or WebP/);
    file.files = [{ type: 'image/png', size: 2 * 1024 * 1024 + 1, name: 'big.png' }];
    file.dispatch('change');
    assert.match(textOf(dialog), /2 MB or smaller/);

    const named = name => one(dialog, e => e.getAttribute('name') === name);
    named('display_name').value = 'Annex';
    named('city').value = 'Cebu';
    named('country').value = 'Philippines';
    file.files = [];
    file.dispatch('change');
    form.dispatch('submit');
    await until(() => !dialog.open, 'dialog closed');
    const row = f.db.query("SELECT display_name, city, country FROM places WHERE workspace_id = ? AND display_name = 'Annex'", [ids.w1])[0];
    assert.deepEqual({ ...row }, { display_name: 'Annex', city: 'Cebu', country: 'Philippines' });
    await until(() => /Annex/.test(textOf(dom.root)), 'the new location is listed');
    assert.equal(textOf(dom.toast), 'Location “Annex” created.', 'the completed save is confirmed by name in the status toast (F16)');
  } finally { f.db.close(); }
});

test('Edit location is offered to an editor on a real location history, never on No location', async () => {
  const f = await fixture();
  try {
    seedTotals(f);
    const dom = await mountApp(f, 'editor', { hash: '#/library/places/' + ids.place1 });
    const edits = () => all(dom.root, e => e.getAttribute('data-action') === 'edit-location').length;
    assert.equal(edits(), 1);
    dom.go('#/library/places/none');
    assert.equal(edits(), 0, 'the fallback is never editable');
    assert.equal(all(dom.root, e => e.getAttribute('data-action') === 'add-preaching').length, 1, 'but a preaching can still be added without a location');
  } finally { f.db.close(); }
});

test('Add preaching disables its button while saving, and a second submit adds nothing', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let posts = 0;
    const api = { ...real, post: (path, ...rest) => (/\/events$/.test(path) ? (posts++, gate.then(() => real.post(path, ...rest))) : real.post(path, ...rest)) };
    const dom = await mountApp(f, 'editor', { hash: '#/library/places/' + ids.place1, api });
    const before = f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE workspace_id = ?', [ids.w1])[0].n;
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const titleInput = one(dialog, e => e.getAttribute('name') === 'title');
    titleInput.value = 'Alpha Hope';
    titleInput.dispatch('input');
    one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
    one(dialog, e => e.getAttribute('name') === 'preached_on').value = '2026-02-01';
    const form = one(dialog, e => e.tag === 'form');
    const save = one(dialog, e => e.tag === 'button' && textOf(e) === 'Save preaching');
    form.dispatch('submit');
    await until(() => posts === 1, 'the request is in flight');
    assert.equal(save.hasAttribute('disabled'), true, 'disabled while pending');
    form.dispatch('submit');
    await settle();
    assert.equal(posts, 1, 'a second submit does not send another request');
    release();
    await until(() => !dialog.open, 'dialog closed');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM preaching_events WHERE workspace_id = ?', [ids.w1])[0].n, before + 1);
  } finally { f.db.close(); }
});


// ---------------------------------------------------------------- review follow-ups: focus, partial saves, stale refresh, event place

const { editEventDialog } = await import(J('views/dialogs.js'));

test('changing the Library view keeps keyboard focus on the view button instead of jumping to the heading', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'viewer', { hash: '#/library' });
    const rowsButton = one(dom.root, e => e.getAttribute('data-view-option') === 'rows');
    rowsButton.focus();
    rowsButton.dispatch('click');
    assert.ok(all(dom.root, e => e.hasClass('location-quick-row')).length > 0, 'Quick rows is showing');
    assert.equal(dom.document.activeElement.getAttribute('data-view-option'), 'rows', 'focus stays on the button');
  } finally { f.db.close(); }
});

test('Add preaching: a failed log after creating a sermon locks the draft, and closing still refreshes the lists', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    const api = { ...real, post: (path, ...rest) => (/\/events$/.test(path) ? Promise.reject(new ApiError(400, 'invalid_request', 'preached_on')) : real.post(path, ...rest)) };
    const dom = await mountApp(f, 'editor', { hash: '#/library', api });
    const before = dom.app.state.items.length;
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const named = name => one(dialog, e => e.getAttribute('name') === name);
    named('title').value = 'Draft That Stays';
    named('preached_on').value = '2026-02-01';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title = 'Draft That Stays'")[0].n === 1, 'the sermon was created');
    await settle();
    assert.ok(dialog.open, 'stays open on the failed log');
    assert.equal(named('title').hasAttribute('disabled'), true, 'the created draft cannot be retitled by a retry');
    assert.equal(dom.app.state.items.length, before, 'not refreshed yet');
    one(dialog, e => e.tag === 'button' && textOf(e) === 'Cancel').dispatch('click');
    await until(() => dom.app.state.items.length === before + 1, 'closing after a partial save refreshes the library');
  } finally { f.db.close(); }
});

test('Add preaching: Cancel, Close and Escape wait for a running save; a route change mid-save refreshes the lists and does not navigate away', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const api = { ...real, post: async (path, ...rest) => { if (/\/events$/.test(path)) await gate; return real.post(path, ...rest); } };
    const dom = await mountApp(f, 'editor', { hash: '#/library', api });
    const before = dom.app.state.items.length;
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const named = name => one(dialog, e => e.getAttribute('name') === name);
    named('title').value = 'Saved Mid Route';
    named('preached_on').value = '2026-03-01';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => f.db.query("SELECT COUNT(*) AS n FROM sermons WHERE title = 'Saved Mid Route'")[0].n === 1, 'the sermon was created');
    one(dialog, e => e.tag === 'button' && textOf(e) === 'Cancel').dispatch('click');
    one(dialog, e => e.getAttribute('data-action') === 'close-dialog').dispatch('click');
    let prevented = false;
    dialog.dispatch('cancel', { preventDefault() { prevented = true; } });
    assert.ok(dialog.open, 'Cancel and Close wait for the save');
    assert.ok(prevented, 'Escape waits for the save');
    dom.go('#/all-sermons');
    await settle();
    assert.equal(dialog.open, false, 'a route change still closes the dialog');
    release();
    await until(() => dom.app.state.items.length === before + 1, 'the new sermon is listed once the save settles');
    await settle();
    assert.match(dom.hash(), /^#\/all-sermons$/, 'the finished save does not navigate away from the page the person moved to');
  } finally { f.db.close(); }
});

test('a location whose thumbnail upload failed is still listed after the dialog is closed', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    const api = { ...real, postBinary: () => Promise.reject(new ApiError(415, 'unsupported_media_type')) };
    const dom = await mountApp(f, 'editor', { hash: '#/library', api });
    one(dom.root, e => e.getAttribute('data-action') === 'new-location').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    one(dialog, e => e.getAttribute('name') === 'display_name').value = 'Annex';
    const file = one(dialog, e => e.getAttribute('type') === 'file');
    file.files = [{ type: 'image/png', size: 10, name: 'a.png' }];
    file.dispatch('change');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => file.getAttribute('aria-invalid') === 'true', 'the thumbnail error');
    assert.ok(dialog.open);
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM places WHERE display_name = 'Annex'")[0].n, 1, 'the location itself was saved');
    assert.ok(!/Annex/.test(textOf(dom.root)), 'not listed yet');
    one(dialog, e => e.tag === 'button' && textOf(e) === 'Cancel').dispatch('click');
    await until(() => /Annex/.test(textOf(dom.root)), 'the saved location is listed');
  } finally { f.db.close(); }
});

test('an older library refresh that lands late cannot overwrite a newer one', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    let placeReads = 0;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const api = {
      ...real,
      get: (path, ...rest) => {
        const answer = real.get(path, ...rest);
        if (/\/places(\?|$)/.test(path) && ++placeReads === 2) return answer.then(value => gate.then(() => value)); // the first refresh, held
        return answer;
      }
    };
    const dom = await mountApp(f, 'editor', { hash: '#/library', api });
    const create = async name => {
      one(dom.root, e => e.getAttribute('data-action') === 'new-location').dispatch('click');
      const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
      one(dialog, e => e.getAttribute('name') === 'display_name').value = name;
      one(dialog, e => e.tag === 'form').dispatch('submit');
      await until(() => !dialog.open, 'dialog closed');
    };
    await create('Annex'); // its refresh is the held read: it only sees Annex
    await until(() => placeReads === 2, 'the first refresh is in flight');
    await create('Bravo'); // its refresh finishes first and sees both
    await until(() => dom.app.state.places.some(p => p.display_name === 'Bravo'), 'the newer refresh applied');
    release();
    await settle(); await settle();
    assert.ok(dom.app.state.places.some(p => p.display_name === 'Bravo'), 'the stale answer did not replace the newer list');
  } finally { f.db.close(); }
});

test('Edit preaching keeps an event on its own location even when the places list lacks it', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    const sent = [];
    const event = { id: ids.event1, place_id: ids.place1, place_name: 'Harbor Chapel', preached_on: '2025-03-09', date_precision: 'exact', occasion: '' };
    editEventDialog({ client: { updateEvent: async (id, fields) => { sent.push(fields); } }, event, places: [], onSaved() {} });
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const option = all(one(dialog, e => e.getAttribute('name') === 'place_id'), e => e.tag === 'option' && e.getAttribute('value') === ids.place1);
    assert.equal(option.length, 1, 'the event\'s own location is an option');
    assert.match(textOf(option[0]), /Harbor Chapel/);
    one(dialog, e => e.getAttribute('name') === 'occasion').value = 'Easter';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => sent.length === 1, 'saved');
    assert.equal(sent[0].place_id, ids.place1, 'the location is not silently cleared');
    assert.equal(sent[0].occasion, 'Easter');
  } finally { f.db.close(); }
});


test('Add preaching with a PDF uploads it as a note on the new preaching, and a refused upload keeps the preaching and says which note failed', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    const uploads = [];
    const cases = [
      ['upload works', async (path, body, type) => { uploads.push({ path, type }); return {}; }, '2026-03-01'],
      ['upload fails', () => Promise.reject(new ApiError(413, 'too_large')), '2026-03-02']
    ];
    for (const [label, postBinary, day] of cases) {
      const dom = await mountApp(f, 'editor', { hash: '#/library/places/' + ids.place1, api: { ...real, postBinary } });
      one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
      const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
      const titleInput = one(dialog, e => e.getAttribute('name') === 'title');
      titleInput.value = 'Alpha Hope';
      titleInput.dispatch('input');
      one(dialog, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
      one(dialog, e => e.getAttribute('name') === 'preached_on').value = day;
      one(dialog, e => e.getAttribute('name') === 'pdf').files = [{ type: 'application/pdf', size: 10, name: 'notes.pdf' }];
      one(dialog, e => e.tag === 'form').dispatch('submit');
      const saved = () => f.db.query('SELECT id FROM preaching_events WHERE sermon_id = ? AND preached_on = ?', [ids.sermon1, day]);
      if (label === 'upload works') {
        await until(() => !dialog.open && /Preaching saved with 1 note\./.test(textOf(dom.toast)), label + ': dialog closed with the note counted');
        assert.deepEqual(uploads, [{ path: `/api/workspaces/${ids.w1}/events/${saved()[0].id}/notes?label=notes.pdf`, type: 'application/pdf' }], 'one note, sent to the new preaching');
      } else {
        await until(() => /could not be uploaded/.test(textOf(dialog)), label + ': the failure is shown in the dialog');
        assert.ok(dialog.open, 'the dialog stays open');
        assert.match(textOf(one(dialog, e => e.hasClass('form-error'))), /Preaching saved\. 1 note could not be uploaded: notes\.pdf \(That file is over the size limit\./);
        assert.equal(saved().length, 1, 'the preaching is kept');
        assert.match(textOf(one(dialog, e => e.getAttribute('data-action') === 'submit')), /Retry failed notes/);
        one(dialog, e => e.getAttribute('data-action') === 'cancel').dispatch('click');
        await until(() => /1 note did not upload/.test(textOf(dom.toast)), label + ': closing says the note did not upload');
      }
      await settle();
    }
  } finally { f.db.close(); }
});


test('a rejected thumbnail or PDF centres its field, so the message is not hidden under the sticky phone action row', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    one(dom.root, e => e.getAttribute('data-action') === 'new-location').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const file = one(dialog, e => e.getAttribute('type') === 'file');
    const fieldOf = input => input.parent.parent; // field > file picker > input
    assert.match(fieldOf(file).getAttribute('class'), /\bfield\b/, 'the field wrapper');
    const calls = [];
    fieldOf(file).scrollIntoView = options => calls.push(options);
    file.files = [{ type: 'image/png', size: 10, name: 'ok.png' }];
    file.dispatch('change');
    assert.equal(calls.length, 0, 'a valid image does not scroll');
    file.files = [{ type: 'image/gif', size: 10, name: 'x.gif' }];
    file.dispatch('change');
    assert.deepEqual(calls, [{ block: 'center' }], 'a refused image centres its field');

    const page = await mountApp(f, 'editor', { hash: '#/library/places/' + ids.place1 });
    one(page.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const add = one(page.document.body, e => e.tag === 'dialog' && e.open);
    const titleInput = one(add, e => e.getAttribute('name') === 'title');
    titleInput.value = 'Alpha Hope';
    titleInput.dispatch('input');
    one(add, e => e.getAttribute('role') === 'option' && e.getAttribute('data-sermon-id') === ids.sermon1).dispatch('click');
    one(add, e => e.getAttribute('name') === 'preached_on').value = '2026-03-04';
    const pdf = one(add, e => e.getAttribute('name') === 'pdf');
    const notesArea = one(add, e => e.hasAttribute('data-notes-area'));
    const pdfCalls = [];
    notesArea.scrollIntoView = options => pdfCalls.push(options);
    pdf.files = [{ type: 'text/plain', size: 10, name: 'notes.txt' }];
    one(add, e => e.tag === 'form').dispatch('submit');
    await until(() => /not a PDF/.test(textOf(add)), 'the PDF error');
    assert.ok(add.open, 'nothing saved, the dialog stays open');
    assert.deepEqual(pdfCalls, [{ block: 'center' }], 'a refused PDF centres its field');
  } finally { f.db.close(); }
});

test('Save stays off while a thumbnail or PDF is refused, and comes back when the file is replaced or cleared (U26)', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    one(dom.root, e => e.getAttribute('data-action') === 'new-location').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const submit = one(dialog, e => e.getAttribute('data-action') === 'submit');
    const file = one(dialog, e => e.getAttribute('type') === 'file');
    one(dialog, e => e.getAttribute('name') === 'display_name').value = 'Annex';
    assert.ok(!submit.hasAttribute('disabled'));
    file.files = [{ type: 'image/gif', size: 10, name: 'x.gif' }];
    file.dispatch('change');
    assert.ok(submit.hasAttribute('disabled'), 'a refused image turns Save off');
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(dialog.open, 'a submit while the file is refused saves nothing');
    assert.equal(f.db.query("SELECT COUNT(*) AS n FROM places WHERE display_name = 'Annex'")[0].n, 0);
    file.files = [{ type: 'image/png', size: 10, name: 'ok.png' }];
    file.dispatch('change');
    assert.ok(!submit.hasAttribute('disabled'), 'a usable image turns Save back on');
    file.files = [{ type: 'image/png', size: 2 * 1024 * 1024 + 1, name: 'big.png' }];
    file.dispatch('change');
    assert.ok(submit.hasAttribute('disabled'), 'a file that is too large turns Save off');
    one(dialog, e => e.hasAttribute('data-cover-swatch')).dispatch('click');
    assert.ok(!submit.hasAttribute('disabled'), 'choosing a cover style drops the refused file');
    assert.equal(file.getAttribute('aria-invalid'), null);

    const page = await mountApp(f, 'editor', { hash: '#/library/places/' + ids.place1 });
    one(page.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const add = one(page.document.body, e => e.tag === 'dialog' && e.open);
    const save = one(add, e => e.getAttribute('data-action') === 'submit');
    const pdf = one(add, e => e.getAttribute('name') === 'pdf');
    pdf.files = [{ type: 'text/plain', size: 10, name: 'notes.txt' }];
    pdf.dispatch('change');
    assert.ok(save.hasAttribute('disabled'), 'a refused PDF turns Save preaching off');
    assert.match(textOf(add), /not a PDF/);
    pdf.files = [{ type: 'application/pdf', size: 10, name: 'notes.pdf' }];
    pdf.dispatch('change');
    assert.ok(!save.hasAttribute('disabled'));
    pdf.files = [{ type: 'application/pdf', size: 10 * 1024 * 1024 + 1, name: 'big.pdf' }];
    pdf.dispatch('change');
    assert.ok(save.hasAttribute('disabled'), 'a PDF that is too large turns Save preaching off');
    pdf.files = [];
    pdf.dispatch('change');
    assert.ok(!save.hasAttribute('disabled'), 'clearing the field turns it back on');
  } finally { f.db.close(); }
});

test('the thumbnail preview shows the chosen file under the card scrim and never a file that was replaced or refused (U25)', async () => {
  const f = await fixture();
  const readers = [];
  const hadReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  globalThis.FileReader = class { readAsDataURL() { readers.push(this); } };
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    one(dom.root, e => e.getAttribute('data-action') === 'new-location').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const preview = one(dialog, e => e.hasAttribute('data-thumb-preview'));
    const file = one(dialog, e => e.getAttribute('type') === 'file');
    const photo = () => all(preview, e => e.tag === 'img');
    file.files = [{ type: 'image/png', size: 10, name: 'a.png' }];
    file.dispatch('change');
    readers[0].result = 'data:image/png;base64,AAAA'; readers[0].onload();
    assert.equal(photo().length, 1, 'the chosen file is previewed');
    assert.equal(all(preview, e => e.hasClass('location-cover-scrim')).length, 1, 'under the same scrim the cards use');

    // A slow read of file A must not repaint after file B was refused.
    file.files = [{ type: 'image/png', size: 10, name: 'b.png' }];
    file.dispatch('change');
    file.files = [{ type: 'image/gif', size: 10, name: 'c.gif' }];
    file.dispatch('change');
    readers[1].result = 'data:image/png;base64,BBBB'; readers[1].onload();
    assert.equal(photo().length, 0, 'a refused file leaves no stale photo behind');

    // And not after the preview was cleared by choosing a cover style.
    file.files = [{ type: 'image/png', size: 10, name: 'd.png' }];
    file.dispatch('change');
    one(dialog, e => e.hasAttribute('data-cover-swatch')).dispatch('click');
    readers[2].result = 'data:image/png;base64,CCCC'; readers[2].onload();
    assert.equal(photo().length, 0, 'a read that finishes after the choice changed is ignored');
  } finally {
    if (hadReader) Object.defineProperty(globalThis, 'FileReader', hadReader); else delete globalThis.FileReader;
    f.db.close();
  }
});

// ---------------------------------------------------------------- PDF notes availability comes from has_pdf

const { sermonsForLocation } = await import(J('locations-model.js'));

test('history marks PDF notes only for a sermon whose API row says has_pdf is true', () => {
  const sermon = (id, extra) => ({ id, title: 'S ' + id, version_count: 1, ...extra });
  const sermons = [sermon('a', { has_pdf: true }), sermon('b', { has_pdf: false }), sermon('c', {}), sermon('d', { has_pdf: 'yes' })];
  const events = sermons.map(s => ({ id: 'e' + s.id, sermon_id: s.id, place_id: 'p1', preached_on: '2026-01-01', date_precision: 'exact' }));
  const notes = Object.fromEntries(sermonsForLocation('p1', sermons, events).map(row => [row.sermon.id, row.hasNotes]));
  assert.deepEqual(notes, { a: true, b: false, c: false, d: false }, 'a Google Doc, external or pending version (version_count only) is not PDF notes');
});

test('location history shows PDF notes only for sermons with a stored PDF', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'viewer', { hash: '#/library/places/' + ids.place1 });
    const rowText = () => textOf(one(dom.root, e => e.tag === 'tr' && e.hasClass('clickable-row')));
    assert.ok(!/PDF notes/.test(rowText()), 'a version without has_pdf is not PDF notes');
    dom.app.state.items = dom.app.state.items.map(item => ({ ...item, has_pdf: true }));
    dom.go('#/library/places/' + ids.place1);
    assert.match(rowText(), /PDF notes/);
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------- dialogs: capture hooks and leaving the page

test('dialogs carry stable data hooks, and leaving the page closes an open dialog', async () => {
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    assert.equal(dialog.getAttribute('data-dialog'), 'add-preaching');
    for (const action of ['submit', 'cancel', 'close-dialog']) assert.equal(all(dialog, e => e.getAttribute('data-action') === action).length, 1, action + ' hook');
    dom.go('#/all-sermons');
    assert.equal(dialog.open, false, 'the dialog does not float over the next page');
    assert.equal(all(dom.document.body, e => e.tag === 'dialog' && e.open).length, 0);
    dom.go('#/library');
    one(dom.root, e => e.getAttribute('data-action') === 'new-location').dispatch('click');
    assert.equal(one(dom.document.body, e => e.tag === 'dialog' && e.open).getAttribute('data-dialog'), 'new-location');
  } finally { f.db.close(); }
});

// ---------------------------------------------------------------- Library sermon edit and the blank-workspace empty state

const clearWorkspace = (f, workspaceId) => {
  for (const table of ['preaching_events', 'sermon_versions', 'sermon_scripture_refs', 'sermons', 'places']) f.db.execute(`DELETE FROM ${table} WHERE workspace_id = ?`, [workspaceId]);
};

test('blank workspace: Add location is first and Add sermon second, Add sermon creates a record, a Viewer sees neither', async () => {
  const f = await fixture();
  try {
    clearWorkspace(f, ids.w1);
    const dom = await mountApp(f, 'owner', { hash: '#/library' });
    const state = one(dom.root, e => e.hasClass('state'));
    const actions = all(state, e => e.hasAttribute('data-empty-action'));
    assert.deepEqual(actions.map(e => textOf(e).trim()), ['Add location', 'Add sermon'], 'DOM order is the visual order');
    assert.deepEqual(actions.map(e => e.getAttribute('data-empty-action')), ['add-location', 'add-sermon']);
    const css = ['app.css', 'themes/browse.css', 'themes/layout.css', 'themes/other.css'].map(name => readFileSync(join(root, 'public/assets', name), 'utf8')).join('\n');
    assert.ok(!/state-actions[^{]*\{[^}]*(row-reverse|order\s*:)/.test(css), 'no rule reorders the empty-state actions');

    actions[1].dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    assert.equal(dialog.getAttribute('data-dialog'), 'new-sermon');
    one(dialog, e => e.getAttribute('name') === 'title').value = 'First sermon';
    one(dialog, e => e.tag === 'form').dispatch('submit');
    await until(() => !dialog.open, 'the dialog closed');
    await until(() => all(dom.root, e => e.getAttribute('data-view') === 'sermon-detail').length === 1, 'the new record is shown');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM sermons WHERE workspace_id = ? AND title = ?', [ids.w1, 'First sermon'])[0].n, 1);

    const viewer = await mountApp(f, 'viewer');
    assert.equal(all(viewer.root, e => e.hasAttribute('data-empty-action')).length, 0, 'no write actions for a Viewer');
  } finally { f.db.close(); }
});

test('Edit sermon from a location history row stays in the Library, keeps the description, and returns focus to its opener', async () => {
  const f = await fixture();
  try {
    f.db.execute('UPDATE sermons SET description = ? WHERE id = ?', ['A long description that must survive an edit', ids.sermon1]);
    const dom = await mountApp(f, 'editor', { hash: '#/library/places/' + ids.place1 });
    const opener = one(dom.root, e => e.getAttribute('data-action') === 'edit-sermon' && e.getAttribute('data-sermon-id') === ids.sermon1);
    assert.equal(opener.getAttribute('id'), 'edit-sermon-' + ids.sermon1);
    assert.match(opener.getAttribute('aria-label'), /^Edit /);
    opener.focus();
    opener.dispatch('click');
    await until(() => all(dom.document.body, e => e.tag === 'dialog' && e.open).length === 1, 'the editor opens');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    assert.equal(dialog.getAttribute('data-dialog'), 'edit-sermon');
    assert.equal(one(dialog, e => e.getAttribute('name') === 'description').value, 'A long description that must survive an edit', 'the whole sermon is loaded, not the list row');
    assert.equal(all(dom.root, e => e.getAttribute('data-view') === 'location-history').length, 1, 'still in the Library history view');
    assert.equal(all(dom.root, e => e.getAttribute('data-view') === 'settings').length, 0, 'never Settings');

    buttons(dialog, 'Cancel')[0].dispatch('click');
    assert.equal(dom.document.activeElement, opener, 'closing returns focus to the opener');

    opener.focus();
    opener.dispatch('click');
    await until(() => all(dom.document.body, e => e.tag === 'dialog' && e.open).length === 1, 'the editor opens again');
    const again = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    one(again, e => e.getAttribute('name') === 'title').value = 'Renamed from history';
    one(again, e => e.tag === 'form').dispatch('submit');
    await until(() => !again.open, 'saved and closed');
    const saved = f.db.query('SELECT title, description FROM sermons WHERE id = ?', [ids.sermon1])[0];
    assert.deepEqual({ ...saved }, { title: 'Renamed from history', description: 'A long description that must survive an edit' });
    await until(() => dom.document.activeElement?.getAttribute?.('id') === 'edit-sermon-' + ids.sermon1, 'focus is on the re-rendered Edit button');
    assert.equal(all(dom.root, e => e.getAttribute('data-view') === 'location-history').length, 1);

    const viewer = await mountApp(f, 'viewer', { hash: '#/library/places/' + ids.place1 });
    assert.equal(all(viewer.root, e => e.getAttribute('data-action') === 'edit-sermon').length, 0, 'a Viewer has no Edit');
  } finally { f.db.close(); }
});


// ---------------------------------------------------------------- "Include archived" switch (r8)

const archivedSwitchOf = dom => one(dom.root, e => e.hasAttribute('data-include-archived'), 'the Include archived switch');
const recording = (f, actor) => {
  const real = realApi(f, actor);
  const calls = [];
  return { calls, api: { ...real, get: (path, ...rest) => { calls.push(path); return real.get(path, ...rest); } } };
};
const flipArchived = (dom, on) => { const box = archivedSwitchOf(dom); box.checked = on; box.dispatch('change'); };

test('Include archived: a failed reload of the counts says so, without claiming anything was saved', async () => {
  const f = await fixture();
  try {
    const real = realApi(f, 'editor');
    const api = { ...real, get: path => (/include_archived=true/.test(path) ? Promise.reject(new ApiError(500, 'server_error')) : real.get(path)) };
    const dom = await mountApp(f, 'editor', { hash: '#/library', api });
    flipArchived(dom, true);
    await until(() => textOf(dom.toast).length > 0, 'a message appears');
    assert.match(textOf(dom.toast), /counts could not be reloaded/);
    assert.doesNotMatch(textOf(dom.toast), /Saved/);
  } finally { f.db.close(); }
});

test('Include archived: a labelled switch, off by default, drives Library counts and history through include_archived', async () => {
  const f = await fixture();
  try {
    seedTotals(f);
    f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon1]);
    const placeNumbers = async flag => {
      const place = (await f.call('GET', f.w('/places?include_archived=' + flag), 'viewer')).json.places.find(p => p.id === ids.place1);
      return place;
    };
    const off = await placeNumbers('false');
    const on = await placeNumbers('true');
    assert.ok(on.event_count > off.event_count, 'the fixture has an archived sermon preached at the place');

    const { api, calls } = recording(f, 'editor');
    const dom = await mountApp(f, 'editor', { hash: '#/library', api });
    const box = archivedSwitchOf(dom);
    assert.equal(box.getAttribute('role'), 'switch');
    assert.equal(box.getAttribute('type'), 'checkbox', 'a native checkbox, so Space toggles it from the keyboard');
    assert.equal(box.hasAttribute('checked'), false, 'off by default');
    assert.match(textOf(box.parent), /Include archived/);
    assert.equal(box.parent.getAttribute('for'), box.getAttribute('id'), 'the label names the switch');
    assert.ok(calls.some(c => c.includes('/places?include_archived=false')), 'the first load asks for archived sermons to be left out');
    const cardText = () => textOf(one(dom.root, e => e.hasAttribute('data-location-card') && e.getAttribute('data-location-id') === ids.place1));
    assert.match(cardText(), new RegExp(`${off.sermon_count} sermon.* · ${off.event_count} preaching`));

    flipArchived(dom, true);
    await until(() => calls.some(c => c.includes('/places?include_archived=true')), 'counts are asked for again with archived included');
    await until(() => new RegExp(`${on.sermon_count} sermon.* · ${on.event_count} preaching`).test(cardText()), 'the counts update');
    assert.equal(dom.app.state.includeArchived, true);
    assert.equal(dom.document.activeElement?.getAttribute?.('data-focus-key') ?? 'include-archived', 'include-archived', 'focus stays on the switch');

    // Location history: the archived sermon is a row only while the switch is on, and the choice carries over.
    dom.go('#/library/places/' + ids.place1);
    const rows = () => all(dom.root, e => e.tag === 'tr' && e.hasClass('clickable-row'));
    assert.equal(archivedSwitchOf(dom).hasAttribute('checked'), true, 'history shows the same choice');
    const withArchived = rows().length;
    assert.ok(rows().some(tr => /Archived/.test(textOf(tr))), 'the archived sermon is flagged');
    flipArchived(dom, false);
    await until(() => rows().length === withArchived - 1, 'the archived sermon leaves the history');
    assert.ok(!rows().some(tr => /Archived/.test(textOf(tr))));
    assert.equal(dom.app.state.includeArchived, false);
  } finally { f.db.close(); }
});

test('Include archived: the Library totals leave archived sermons out until the switch is on', async () => {
  const f = await fixture();
  try {
    seedTotals(f);
    f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon1]);
    const dom = await mountApp(f, 'editor', { hash: '#/library' });
    const summary = () => textOf(one(dom.root, e => e.hasClass('page-summary')));
    const before = summary();
    flipArchived(dom, true);
    await until(() => summary() !== before, 'totals change when archived sermons are included');
    assert.match(summary(), /\d+ unique sermons?/);
    flipArchived(dom, false);
    await until(() => summary() === before, 'and change back');
  } finally { f.db.close(); }
});

test('Include archived: search shows the same switch and sends include_archived, and the archived sermon only appears with it on', async () => {
  const f = await fixture();
  try {
    f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon1]);
    const { api, calls } = recording(f, 'editor');
    const dom = await mountApp(f, 'editor', { hash: '#/search?q=Alpha&scope=everything', api });
    await settle();
    const box = archivedSwitchOf(dom);
    assert.equal(box.getAttribute('role'), 'switch');
    assert.equal(box.hasAttribute('checked'), false);
    assert.match(textOf(box.parent), /Include archived/);
    assert.ok(calls.some(c => c.includes('/search') && c.includes('include_archived=false')));
    assert.ok(!/Alpha Hope Sermon/.test(textOf(one(dom.root, e => e.getAttribute('id') === 'search-results'))), 'the archived sermon is left out by default');
    flipArchived(dom, true);
    await until(() => calls.some(c => c.includes('/search') && c.includes('include_archived=true')), 'the search is sent again with archived sermons');
    await until(() => /Alpha Hope Sermon/.test(textOf(one(dom.root, e => e.getAttribute('id') === 'search-results'))), 'the archived sermon is found with the switch on');
    assert.equal(dom.app.state.includeArchived, true, 'Library and history now show archived sermons too');

    // With no query there is nothing to search again: the switch only changes the shared choice, and stays on.
    const idle = await mountApp(f, 'editor', { hash: '#/search' });
    flipArchived(idle, true);
    await settle();
    assert.equal(idle.app.state.includeArchived, true);
    assert.equal(archivedSwitchOf(idle).checked, true, 'the switch stays on');
    idle.go('#/library');
    assert.equal(archivedSwitchOf(idle).hasAttribute('checked'), true, 'Library shows the same choice');
  } finally { f.db.close(); }
});

test('U23, U25, U26: Edit never wraps in the history table, the rail only animates after a toggle, and dialog buttons stay pinned at every width', async () => {
  const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, '');
  const read = path => strip(readFileSync(join(root, 'public/assets', path), 'utf8'));
  const app = read('app.css');
  const layout = read('themes/layout.css');
  // U23: the Edit label in the Actions column stays on one line.
  assert.match(app, /\.history-table \.sermon-edit-btn\s*\{[^}]*white-space:\s*nowrap/);
  // U25: a stored "expanded" choice is applied at start-up without a slide; only the person's own toggle opts in to the motion.
  assert.match(layout, /html\[data-layout="a"\]\[data-rail-motion\] \.theme-rail[^{]*\{[^}]*transition:/);
  assert.doesNotMatch(layout, /html\[data-layout="a"\](?!\[data-rail-motion\])[^}]*\.theme-rail[^{]*\{[^}]*transition:/);
  const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const stored = new Map([['sb_rail', 'expanded']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)) } });
  const f = await fixture();
  try {
    const dom = await mountApp(f, 'owner', { hash: '#/library', layout: 'a' });
    assert.equal(dom.document.documentElement.getAttribute('data-rail'), 'expanded', 'stored expanded state is restored on startup');
    assert.equal(dom.document.documentElement.hasAttribute('data-rail-motion'), false, 'startup restore does not enable rail transition motion');
    const toggle = one(dom.header, e => e.getAttribute('data-action') === 'toggle-rail');
    toggle.dispatch('click');
    assert.equal(dom.document.documentElement.hasAttribute('data-rail-motion'), true, 'clicking toggle opts into rail transition motion');
    assert.equal(dom.document.documentElement.getAttribute('data-rail'), 'collapsed');
  } finally {
    f.db.close();
    if (realStorage) Object.defineProperty(globalThis, 'localStorage', realStorage);
    else delete globalThis.localStorage;
  }
  // U26: the form message and the Cancel and Save buttons are sticky at every width: one unconditioned .dialog-footer rule.
  const pinned = /(^|\n)\.dialog-footer\s*\{[^}]*position:\s*sticky;[^}]*bottom:/;
  assert.match(app, pinned);
});

// ---------------------------------------------------------------- places pager (F35)

const placeUuid = i => i.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const syntheticPlace = i => ({
  id: placeUuid(i), display_name: 'Place ' + String(i).padStart(4, '0'), city: null, country: null, cover: null,
  created_at: '2026-01-01T00:00:00Z', updated_at: null, has_thumbnail: false, thumbnail_version: null, aliases: [],
  event_count: 0, sermon_count: 0, first_preached_on: null, first_date_precision: null, last_preached_on: null, last_date_precision: null
});
/** The agreed contract: GET /places answers one page with a top-level next_cursor (string, or null on the last page). */
function pagedPlaces(real, { total, pageSize = 250, field = true } = {}) {
  const requests = [];
  const get = async (path, ...rest) => {
    if (!/\/places\?/.test(path)) return real.get(path, ...rest);
    requests.push(path);
    const params = new URLSearchParams(path.split('?')[1]);
    const start = params.has('cursor') ? parseInt(params.get('cursor').replace('after:', ''), 10) : 0;
    const end = Math.min(start + pageSize, total);
    const body = { places: Array.from({ length: end - start }, (_, k) => syntheticPlace(start + k + 1)), fallback: { event_count: 0, sermon_count: 0, eventless_sermon_count: 0 } };
    if (field) body.next_cursor = end < total ? 'after:' + end + '&x=1' : null; // a value that needs URL encoding
    return body;
  };
  return { api: { ...real, get }, requests };
}
const fakeApi = (pages, extra = {}) => ({
  get: async path => {
    if (/\/places(\?|$)/.test(path)) return pages(path);
    return /\/sermons/.test(path) ? { sermons: [] } : /\/events/.test(path) ? { events: [] } : extra;
  }
});

test('the shared places helper pages until next_cursor is null, sends each cursor back encoded, and keeps the first page\'s No location summary', async () => {
  const seen = [];
  const api = fakeApi(path => {
    seen.push(path);
    const cursor = new URLSearchParams(path.split('?')[1]).get('cursor');
    const n = cursor === null ? 0 : cursor === 'a b&c' ? 1 : 2;
    return { places: [syntheticPlace(n * 2 + 1), syntheticPlace(n * 2 + 2)], fallback: { event_count: 10 - n }, next_cursor: n === 0 ? 'a b&c' : n === 1 ? 'last' : null };
  });
  const client = createLibraryClient(api, 'w');
  const library = await client.loadLibrary({ includeArchived: true });
  assert.equal(library.places.length, 6);
  assert.deepEqual(library.places.map(p => p.display_name), [1, 2, 3, 4, 5, 6].map(i => 'Place ' + String(i).padStart(4, '0')));
  assert.equal(library.fallback.event_count, 10, 'the first page\'s summary');
  const asked = seen.map(p => p.split('?')[1]);
  assert.deepEqual(asked, ['include_archived=true', 'include_archived=true&cursor=a%20b%26c', 'include_archived=true&cursor=last']);
  assert.equal((await client.loadPlaces()).places.length, 6);
  assert.equal((await client.listPlaces()).length, 6);
});

test('a places answer without next_cursor, or with null, is the whole list in one request', async () => {
  for (const tail of [{}, { next_cursor: null }, { next_cursor: '' }]) {
    let requests = 0;
    const api = fakeApi(() => { requests++; return { places: [syntheticPlace(1), syntheticPlace(2)], ...tail }; });
    const { places, fallback } = await createLibraryClient(api, 'w').loadPlaces();
    assert.equal(requests, 1, JSON.stringify(tail));
    assert.equal(places.length, 2);
    assert.ok(fallback && typeof fallback === 'object', 'an absent summary still gives the empty fallback');
  }
});

test('a repeating cursor or an endless chain is an error after a bounded number of requests, never a short list', async () => {
  let stuckAsked = 0;
  const stuck = createLibraryClient(fakeApi(() => { stuckAsked++; return { places: [syntheticPlace(stuckAsked)], next_cursor: 'same' }; }), 'w');
  await assert.rejects(() => stuck.loadPlaces(), IncompleteListError);
  assert.equal(stuckAsked, 2, 'the repeated cursor is asked once more, then the loop stops');
  let n = 0;
  const endless = createLibraryClient(fakeApi(() => ({ places: [syntheticPlace(++n)], next_cursor: 'c' + n })), 'w');
  await assert.rejects(() => endless.loadPlaces(), IncompleteListError);
  assert.equal(n, 10000, 'an endless chain is cut off at the page limit, far past 60');
  let sermonPages = 0;
  const fullPage = Array(100).fill({ id: 's' }); // a server that answers every offset with a full page never ends the list
  const endlessRows = createLibraryClient({ get: async path => /\/places/.test(path) ? { places: [] } : /\/sermons/.test(path) ? (sermonPages++, { sermons: fullPage }) : { events: [] } }, 'w');
  await assert.rejects(() => endlessRows.loadLibrary(), IncompleteListError);
  assert.equal(sermonPages, 1001, 'offsets 0 to 100000, the highest the server accepts, then an error rather than a 400');
  let page = 0;
  const failing = createLibraryClient(fakeApi(() => { if (++page === 2) throw new ApiError(500, 'server_error'); return { places: [syntheticPlace(1)], next_cursor: 'next' }; }), 'w');
  await assert.rejects(() => failing.listPlaces(), ApiError);
});

test('with more than 500 locations the Library, a place page and the Add preaching picker all see every one', async () => {
  const f = await fixture();
  try {
    const { api, requests } = pagedPlaces(realApi(f, 'editor'), { total: 620, pageSize: 250 });
    const dom = await mountApp(f, 'editor', { hash: '#/library', api });
    assert.equal(dom.app.state.places.length, 620, 'the app holds every page');
    assert.ok(requests.length >= 3 && requests.every(r => /include_archived=false/.test(r)));
    const last = locationHref(placeUuid(620));
    const first = locationHref(placeUuid(1));
    const linked = href => all(dom.root, e => e.tag === 'a' && e.getAttribute('href') === href).length > 0;
    assert.ok(linked(first) && linked(last), 'the Library directory has a card for the first and the 620th');
    dom.go('#/library/places/' + placeUuid(620));
    assert.equal(textOf(one(dom.root, e => e.tag === 'h1')), 'Place 0620', 'the 620th location opens its own place page');
    // Add preaching picker.
    dom.go('#/library');
    one(dom.root, e => e.getAttribute('data-action') === 'add-preaching').dispatch('click');
    const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
    const combo = locationCombo(dialog);
    const offered = text => { combo.value = text; combo.dispatch('input'); return all(dialog, e => e.getAttribute('role') === 'option').map(o => o.getAttribute('data-value')); };
    assert.deepEqual(offered('Place 0501'), ['', placeUuid(501), '__new__'], 'the picker finds a location past the first 500 by name');
    assert.ok(offered('Place 0620').includes(placeUuid(620)), 'and the last one');
  } finally { f.db.close(); }
});

test('a location from past the first 500 opens its own detail, not Location not found', async () => {
  const f = await fixture();
  try {
    const { api } = pagedPlaces(realApi(f, 'editor'), { total: 620, pageSize: 500 });
    const dom = await mountApp(f, 'editor', { hash: locationHref(placeUuid(601)), api });
    assert.equal(dom.document.title.startsWith('Place 0601'), true, 'the page is that location');
    assert.equal(all(dom.root, e => e.tag === 'h1' && textOf(e) === 'Place 0601').length, 1);
    // Without the next_cursor field (the server not yet paging) the same app still loads whatever the first answer holds.
    const old = pagedPlaces(realApi(f, 'editor'), { total: 40, field: false });
    const small = await mountApp(f, 'editor', { hash: '#/library', api: old.api });
    assert.equal(small.app.state.places.length, 40);
    assert.equal(old.requests.length, 1);
  } finally { f.db.close(); }
});

test('moving to another page scrolls to the top once, and re-drawing the same page does not', async () => {
  const f = await fixture();
  try {
    let scrolls = 0;
    const dom = await mountApp(f, 'owner', { hash: '#/library', scrollToTop: () => { scrolls++; } });
    assert.equal(scrolls, 0, 'the first render stays where the browser put it');
    dom.go('#/all-sermons');
    assert.equal(scrolls, 1);
    dom.go('#/all-sermons');
    assert.equal(scrolls, 1, 'the same page again');
    dom.go('#/search');
    assert.equal(scrolls, 2);
  } finally { f.db.close(); }
});


test('first run creates locations, offers next steps, and excludes Viewer', async () => {
  const f = await fixture();
  try {
    clearWorkspace(f, ids.w1);
    const dom = await mountApp(f, 'owner');
    const action = name => one(dom.root, e => e.getAttribute('data-first-run-action') === name);
    const step = name => one(dom.root, e => e.getAttribute('data-first-run') === name);
    step('welcome');
    action('start').dispatch('click');
    step('places');
    for (const name of ['Hill Chapel', 'Lake Church']) {
      action('add-location').dispatch('click');
      const dialog = one(dom.document.body, e => e.tag === 'dialog' && e.open);
      one(dialog, e => e.getAttribute('name') === 'display_name').value = name;
      one(dialog, e => e.tag === 'form').dispatch('submit');
      await until(() => !dialog.open, 'location dialog closed');
      await until(() => textOf(dom.root).includes(name), 'location appears');
    }
    action('continue').dispatch('click');
    step('next');
    assert.ok(textOf(dom.root).includes('Google Docs import is coming soon.'));
    action('import').dispatch('click');
    assert.equal(dom.hash(), '#/settings/import');
    dom.go('#/welcome?step=next');
    action('library').dispatch('click');
    assert.equal(dom.hash(), '#/library', 'Go to Library leaves the final step');
    dom.go('#/welcome?step=next');
    action('sermon').dispatch('click');
    assert.equal(one(dom.document.body, e => e.tag === 'dialog' && e.open).getAttribute('data-dialog'), 'new-sermon');
    one(dom.document.body, e => e.tag === 'dialog' && e.open).close();
    dom.go('#/welcome');
    action('skip').dispatch('click');
    assert.equal(dom.hash(), '#/library');
    clearWorkspace(f, ids.w1);
    const blank = await mountApp(f, 'editor', { hash: '#/library' });
    assert.equal(one(blank.root, e => e.getAttribute('data-action') === 'first-run-setup').getAttribute('href'), '#/welcome?step=places');
    blank.go('#/welcome?step=places');
    one(blank.root, e => e.getAttribute('data-first-run') === 'places');
    const viewer = await mountApp(f, 'viewer', { hash: '#/welcome?step=places' });
    assert.equal(viewer.hash(), '#/library');
    assert.equal(all(viewer.root, e => e.hasAttribute('data-first-run')).length, 0);
    assert.equal(all(viewer.root, e => e.hasAttribute('data-first-run-action')).length, 0);
  } finally { f.db.close(); }
});


test('first-run completion persists per account and workspace', async () => {
  const f = await fixture();
  const values = new Map();
  const firstRunStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  try {
    clearWorkspace(f, ids.w1);
    clearWorkspace(f, ids.w2);
    const first = await mountApp(f, 'owner', { firstRunStorage });
    one(first.root, e => e.getAttribute('data-first-run-action') === 'skip').dispatch('click');
    const returning = await mountApp(f, 'owner', { firstRunStorage });
    assert.equal(all(returning.root, e => e.hasAttribute('data-first-run')).length, 0, 'skip persists for the same account and workspace');
    const editor = await mountApp(f, 'editor', { firstRunStorage });
    one(editor.root, e => e.getAttribute('data-first-run') === 'welcome', 'another account has its own choice');
    const other = await mountApp(f, 'owner2', { firstRunStorage });
    one(other.root, e => e.getAttribute('data-first-run') === 'welcome', 'another workspace has its own choice');
  } finally { f.db.close(); }
});
