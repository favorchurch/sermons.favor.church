#!/usr/bin/env node
// Library covers load time, measured the same way before and after a change.
//
//   node --experimental-strip-types scripts/perf-covers.mjs [--repo DIR] [--runs 5] [--places 24] [--cpu 4] [--json]
//
// It starts the theme preview (scripts/theme-preview.mjs of --repo, default this checkout) on a free local port, fills it with
// synthetic locations (about three in four with a ~45 KB synthetic photo, the rest illustrated), and drives headless Chrome
// over the DevTools protocol at 390x844 with the network throttled to the Lighthouse "slow 4G" mobile profile (150 ms round
// trip, 1.6 Mbit/s down, 750 kbit/s up) and the CPU slowed 4x. Nothing leaves this machine and no real data is read.
//
// Each run opens a fresh browser profile, loads the Library once to settle cookies, clears the browser cache, then loads it
// cold (empty cache) and again warm (cache kept). Reported per load, as the median of the runs:
//   firstCover   ms from navigation start until a cover is painted (a photo counts once it is decoded, an illustrated cover once rendered)
//   cardsShown   ms until the grid is in the page: app boot, which no cover change can speed up
//   aboveFold    ms until every cover that starts above the fold is painted
//   photoRequests / photoBytes   thumbnail requests that went to the network and what they transferred
//   cached       thumbnails served without the network, or revalidated with a 304
//   cls          cumulative layout shift
//
// Set CHROME_PATH to use a browser other than the usual Chrome, Chromium or Edge locations. The browser and the preview
// server are stopped before the script exits, including on Ctrl-C.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

export const VIEWPORT = { width: 390, height: 844 };
/** Lighthouse "slow 4G" mobile: latency in ms, throughput in bytes per second. */
export const NETWORK = { latency: 150, downloadThroughput: Math.round(1.6 * 1024 * 1024 / 8), uploadThroughput: Math.round(750 * 1024 / 8) };
const SETTLE_MS = 30_000;

export function parseArgs(args) {
  const options = { repo: resolve('.'), runs: 5, places: 24, cpu: 4, json: false };
  const integer = (name, value, min) => {
    if (!/^\d+$/.test(value || '') || Number(value) < min) throw new Error(`${name} must be a whole number of at least ${min}`);
    return Number(value);
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--repo') options.repo = resolve(args[++i] || '');
    else if (args[i] === '--runs') options.runs = integer('--runs', args[++i], 1);
    else if (args[i] === '--places') options.places = integer('--places', args[++i], 4);
    else if (args[i] === '--cpu') options.cpu = integer('--cpu', args[++i], 1);
    else if (args[i] === '--json') options.json = true;
    else throw new Error(`Unknown option: ${args[i]}`);
  }
  return options;
}

export const median = values => {
  const sorted = values.filter(value => value !== null && value !== undefined).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// ---------------------------------------------------------------- synthetic photos

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = bytes => { let c = 0xffffffff; for (const byte of bytes) c = CRC[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A valid RGB PNG of seeded noise, about 45 KB: incompressible, so its size on the wire is its size, and different per seed. */
export function syntheticPhoto(seed, width = 150, height = 100) {
  let state = seed >>> 0 || 1;
  const next = () => { state = (state + 0x6d2b79f5) >>> 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) & 255; };
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width * 3; x++) rows[y * (width * 3 + 1) + 1 + x] = next();
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Fill the preview through its own API: the extra locations, and a photo on three in four of every location. */
async function seed(base, count) {
  const json = async (path, init) => {
    const response = await fetch(base + path, init);
    if (!response.ok) throw new Error(`${init?.method || 'GET'} ${path} answered ${response.status}`);
    return response.json();
  };
  const workspace = (await json('/api/workspaces')).workspaces[0].id;
  const places = `/api/workspaces/${workspace}/places`;
  let list = (await json(places)).places;
  for (let n = list.length; n < count; n++) {
    await json(places, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ display_name: `Perf Hall ${String(n).padStart(2, '0')}`, city: 'Cebu', country: 'Philippines' }) });
  }
  list = (await json(places)).places;
  let seeded = 0;
  for (const [index, place] of list.entries()) {
    if (index % 4 === 3) continue; // every fourth stays illustrated: it must cost no request
    await json(`${places}/${place.id}/thumbnail`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: syntheticPhoto(index + 1) });
    seeded++;
  }
  return { workspace, places: list.length, photos: seeded };
}

// ---------------------------------------------------------------- Chrome over the DevTools protocol

function chromePath() {
  const candidates = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const found = candidates.find(path => path && existsSync(path));
  if (!found) throw new Error('No Chrome found. Set CHROME_PATH to a Chrome or Chromium binary.');
  return found;
}

async function launchChrome() {
  const profile = await mkdtemp(join(tmpdir(), 'perf-covers-'));
  const child = spawn(chromePath(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-background-networking', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let exited = false;
  child.once('exit', () => { exited = true; });
  let endpoint;
  for (let i = 0; i < 150 && !endpoint && !exited; i++) {
    await new Promise(done => setTimeout(done, 100));
    try { const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n'); if (port && path) endpoint = `ws://127.0.0.1:${port}${path}`; } catch { /* not written yet */ }
  }
  const stop = async () => {
    if (!exited) { child.kill('SIGTERM'); await new Promise(done => { child.once('exit', done); setTimeout(done, 3000); }); }
    if (!exited) child.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true });
  };
  if (!endpoint) { await stop(); throw new Error('Chrome did not start a DevTools endpoint'); }
  return { endpoint, stop };
}

async function connect(endpoint) {
  const socket = new WebSocket(endpoint);
  await new Promise((done, fail) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', () => fail(new Error('DevTools connection failed')), { once: true }); });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(String(data));
    if (message.id && pending.has(message.id)) {
      const { done, fail } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) fail(new Error(`${message.error.message}`)); else done(message.result);
    } else if (message.method) for (const listener of listeners) listener(message);
  });
  return {
    send: (method, params = {}, sessionId) => new Promise((done, fail) => { const n = ++id; pending.set(n, { done, fail }); socket.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })); }),
    on: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    close: () => socket.close()
  };
}

/** Runs in the page before anything else: notes when each cover is painted and how far the layout moves. */
const PAGE_PROBE = `(() => {
  const probe = window.__covers = { firstCover: null, cardsShown: null, aboveFold: null, cls: 0, covers: 0, aboveFoldCount: 0 };
  new PerformanceObserver(list => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) probe.cls += entry.value; }).observe({ type: 'layout-shift', buffered: true });
  const decoded = new WeakMap();
  const painted = card => {
    const img = card.querySelector('img');
    if (!img) return true; // an illustrated cover is markup: ready as soon as it is in the page
    if (!decoded.has(img)) { decoded.set(img, false); img.decode().then(() => decoded.set(img, true), () => {}); }
    return decoded.get(img);
  };
  let seen = 0; // the frame in which a cover was first found ready: the paint that shows it is the end of that frame
  const frame = now => {
    const covers = [...document.querySelectorAll('[data-location-card] .location-cover')];
    probe.covers = covers.length;
    const above = covers.filter(card => card.getBoundingClientRect().top < innerHeight);
    probe.aboveFoldCount = above.length;
    if (probe.cardsShown === null && above.length) probe.cardsShown = now; // the app has drawn the grid: everything before this is boot, not covers
    const ready = above.filter(painted);
    if (probe.firstCover === null && ready.length) probe.firstCover = now;
    if (probe.aboveFold === null && above.length && ready.length === above.length) {
      seen = seen || now;
      if (now > seen) probe.aboveFold = now; // one frame after it was all ready: that frame has been painted
    } else seen = 0;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();`;

const isThumbnail = url => /\/places\/[^/]+\/thumbnail(?:\?|$)/.test(url);

/** One navigation: the probe's readings plus what the thumbnail requests cost. */
async function loadOnce(cdp, session, url) {
  const requests = new Map();
  const off = cdp.on(message => {
    if (message.sessionId !== session) return;
    const { method, params } = message;
    if (method === 'Network.requestWillBeSent' && isThumbnail(params.request.url)) requests.set(params.requestId, { status: 0, bytes: 0, memory: false, network: true });
    else if (method === 'Network.requestServedFromCache' && requests.has(params.requestId)) requests.get(params.requestId).memory = true;
    else if (method === 'Network.responseReceived' && requests.has(params.requestId)) {
      const entry = requests.get(params.requestId);
      entry.status = params.response.status;
      if (params.response.fromDiskCache) entry.memory = true;
    } else if (method === 'Network.loadingFinished' && requests.has(params.requestId)) requests.get(params.requestId).bytes = params.encodedDataLength;
  });
  try {
    await cdp.send('Page.navigate', { url: 'about:blank' }, session);
    await cdp.send('Page.navigate', { url }, session);
    const started = Date.now();
    let probe;
    do {
      await new Promise(done => setTimeout(done, 150));
      probe = (await cdp.send('Runtime.evaluate', { expression: 'JSON.stringify(window.__covers || null)', returnByValue: true }, session)).result.value;
      probe = probe && JSON.parse(probe);
    } while ((!probe || probe.aboveFold === null) && Date.now() - started < SETTLE_MS);
    await new Promise(done => setTimeout(done, 600)); // late shifts and the remaining lazy photos
    probe = JSON.parse((await cdp.send('Runtime.evaluate', { expression: 'JSON.stringify(window.__covers)', returnByValue: true }, session)).result.value);
    const all = [...requests.values()];
    const fromNetwork = all.filter(entry => !entry.memory && entry.status !== 304 && entry.bytes > 0);
    return {
      firstCover: probe.firstCover, cardsShown: probe.cardsShown, aboveFold: probe.aboveFold, photoWait: probe.aboveFold === null || probe.cardsShown === null ? null : probe.aboveFold - probe.cardsShown, cls: Number(probe.cls.toFixed(4)), covers: probe.covers, aboveFoldCount: probe.aboveFoldCount,
      photoRequests: all.filter(entry => !entry.memory).length, photoBytes: fromNetwork.reduce((sum, entry) => sum + entry.bytes, 0),
      cached: all.filter(entry => entry.memory || entry.status === 304).length, revalidated: all.filter(entry => entry.status === 304).length
    };
  } finally { off(); }
}

async function measure(cdp, url, { cpu }) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    const to = (method, params) => cdp.send(method, params, sessionId);
    await to('Page.enable');
    await to('Network.enable');
    await to('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 2, mobile: true });
    await to('Emulation.setCPUThrottlingRate', { rate: cpu });
    await to('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_PROBE });
    await loadOnce(cdp, sessionId, url); // settles cookies; not reported
    await to('Network.clearBrowserCache');
    await to('Network.emulateNetworkConditions', { offline: false, ...NETWORK });
    const cold = await loadOnce(cdp, sessionId, url);
    const warm = await loadOnce(cdp, sessionId, url);
    return { cold, warm };
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
}

export function summarize(runs) {
  const pick = kind => Object.fromEntries(['firstCover', 'cardsShown', 'aboveFold', 'photoWait', 'photoRequests', 'photoBytes', 'cached', 'revalidated', 'cls', 'covers', 'aboveFoldCount']
    .map(key => [key, median(runs.map(run => run[kind][key]))]));
  return { cold: pick('cold'), warm: pick('warm') };
}

export async function run(options) {
  const { createPreviewServer } = await import(pathToFileURL(join(options.repo, 'scripts', 'theme-preview.mjs')).href);
  const { server, db } = await createPreviewServer({ port: 0 });
  let chrome;
  let cdp;
  const stop = async () => { cdp?.close(); await chrome?.stop(); await new Promise(done => server.close(done)); db.close(); };
  try {
    await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const data = await seed(base, options.places);
    chrome = await launchChrome();
    cdp = await connect(chrome.endpoint);
    const runs = [];
    for (let i = 0; i < options.runs; i++) runs.push(await measure(cdp, `${base}/#/library`, options));
    return { repo: options.repo, viewport: VIEWPORT, network: NETWORK, cpuSlowdown: options.cpu, data, runs: options.runs, result: summarize(runs), raw: runs };
  } finally { await stop(); }
}

const fmt = value => (value === null || value === undefined ? 'n/a' : Number.isInteger(value) ? String(value) : value.toFixed(value < 1 ? 4 : 0));

export function report(result) {
  const rows = [['cardsShown (ms)', 'cardsShown'], ['firstCover (ms)', 'firstCover'], ['aboveFold (ms)', 'aboveFold'], ['photo wait (aboveFold-cardsShown)', 'photoWait'], ['covers above the fold', 'aboveFoldCount'], ['photo requests to the network', 'photoRequests'],
    ['photo bytes transferred', 'photoBytes'], ['photos from cache', 'cached'], ['  of those, revalidated (304)', 'revalidated'], ['layout shift (cls)', 'cls']];
  const lines = [`Library covers, ${VIEWPORT.width}x${VIEWPORT.height}, slow 4G (${NETWORK.latency} ms, ${(NETWORK.downloadThroughput * 8 / 1024 / 1024).toFixed(1)} Mbit/s), CPU ${result.cpuSlowdown}x slower`,
    `${result.data.places} locations, ${result.data.photos} with a photo; median of ${result.runs} runs; repo ${result.repo}`, '', `| ${'metric'.padEnd(34)} | cold load | warm load |`, `|${'-'.repeat(36)}|-----------|-----------|`];
  for (const [label, key] of rows) lines.push(`| ${label.padEnd(34)} | ${fmt(result.result.cold[key]).padStart(9)} | ${fmt(result.result.warm[key]).padStart(9)} |`);
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  try {
    const options = parseArgs(process.argv.slice(2));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(130));
    const result = await run(options);
    console.log(options.json ? JSON.stringify(result, null, 2) : report(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'perf-covers failed');
    process.exitCode = 1;
  }
}
