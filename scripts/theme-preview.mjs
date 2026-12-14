#!/usr/bin/env node
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRequest } from '../src/auth/app.ts';
import { randomToken, sha256, SESSION_COOKIE } from '../src/auth/security.ts';
import { textKey } from '../src/sources/pdf.ts';
import { DatabaseMock } from '../tests/helpers/d1.mjs';
import { PREVIEW_AWAITING_PDF_VERSION_ID, PREVIEW_OWNER, PREVIEW_PDF_KEY, seedPreviewData } from './theme-preview-data.mjs';
import { seedCompactHistory } from './compact-history-data.mjs';
import { HISTORY_SCENARIOS, scenarioStub } from './compact-history-scenarios.mjs';

const root = resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const mime = { '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

const LAYOUTS = ['a', 'c', 'original'];
// The preview session never expires (9999-12-31). A full visual capture can run for over an hour, and a session that
// lapsed mid-run would send every later state to the sign-in screen.
export const PREVIEW_SESSION_EXPIRES_AT = 253402300799;
export const FIXTURES = ['default', 'empty', 'error', 'loading', 'no-workspace', 'viewer', 'editor', 'slow', 'denied', 'blank', 'blank-editor', 'blank-viewer', 'first-run-places', 'save-error', 'fresh', 'many', 'float-covered', 'tags-full', 'invite-limit', 'compact-history', 'compact-history-viewer', 'sermon-docs-modal', 'sermon-docs-modal-editor'];
/** These fixtures start from the seeded data on every page load, so a write captured at one width can be captured again at the next. */
// The compact-history fixtures reset too, so a sort or view one capture saves never carries into the next.
const RESETTING_FIXTURES = ['slow', 'fresh', 'editor', 'tags-full', 'proto-upload-failed', 'compact-history', 'compact-history-viewer', 'sermon-docs-modal', 'sermon-docs-modal-editor'];
/** The compact-history fixtures: the Gold Stamped prototype's data (scripts/compact-history-data.mjs), owner or Viewer. */
const COMPACT_HISTORY_FIXTURES = { 'compact-history': 'owner', 'compact-history-viewer': 'viewer' };
// ?preview_history=<scenario> drives a place page to one of the 22 reference states (scripts/compact-history-scenarios.mjs).
const historyStubPath = name => `/__preview/history-${name}.js`;
/** The slow fixture holds every write for this long, so the pending state of a form can be captured. */
export const SLOW_WRITE_MS = 3500;
// A 1x1 sage PNG: the preview's one seeded location thumbnail (stretched by the covers).
const PREVIEW_THUMBNAIL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
// A 16x16 moss-to-gold PNG that ?preview_file=thumb-valid offers as a freshly chosen upload.
const PREVIEW_UPLOAD_PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAm0lEQVR4nGNwzw70zgn0zwsMLgiKKAqKKQlKKAtOrQjOrArOrQkpqgspqw+tagytaw5tbg1rbw9jIEl1d2cYA0mqJ3SHM5CkekpvOANJqmf0hzOQpHruxAgGklQvnBTBQJLqpVMiGUhSvXJaJANJqtfNiGQgSfWmWVEMJKneNieKgSTVu+dFMZCkev+CaAaSVB9eFM1AkuoTS2IAP4hkKZMYldgAAAAASUVORK5CYII=';
const PREVIEW_THUMBNAIL_PLACE = 'd1000000-0000-4000-8000-000000000002';
// A one-page blank PDF stored for the seeded PDF notes version, so its notes link opens a real file.
const PREVIEW_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const FIXTURE_COOKIE = 'sb_preview';
const LAYOUT_COOKIE = 'sb_layout';
const PROTO_COOKIE = 'sb_proto';
/** The library list calls the Library view makes: GET /api/workspaces/<id>/sermons and /events. */
const LIBRARY_LIST = /^\/api\/workspaces\/[^/]+\/(?:sermons|events)\/?$/;
// The loading fixture holds the library list in the browser, never on the server: a script placed ahead of the app
// swaps fetch for one whose library list calls never settle. No server request stays open, so the page reaches load
// and network idle while the loading screen stays up. It is a same-origin file because the app CSP is script-src 'self'.
const LOADING_STUB_PATH = '/__preview/loading-stub.js';
// ?preview_rail=collapsed|expanded sets the stored side rail state before the app starts, so a capture does not depend on the page before it.
const RAIL_STATES = ['collapsed', 'expanded'];
const railStubPath = state => `/__preview/rail-${state}.js`;
// ?preview_focus=<target> puts keyboard-style focus on one navigation control once the app has rendered, so a capture
// can show its focus ring and tooltip (Office states cannot press Tab). A script focus before any click matches
// :focus-visible, the same as Tab. The control is focused again for a few seconds if a re-render replaces it.
export const FOCUS_TARGETS = {
  'nav-library': '[data-nav=library]',
  'nav-search': '[data-nav=search]',
  'nav-all-sermons': '[data-nav=all-sermons]',
  'nav-settings': '[data-nav=settings]',
  'rail-toggle': '[data-action=toggle-rail]',
  'library-location': '[data-view=locations] a[href^="#/library/places/"]',
  'history-row': '[data-view=location-history] a[href^="#/sermons/"]',
  // Settings > Layout: the first card that is not the chosen one, and the chosen one, so selected and focused can be told apart.
  'layout-card': '[data-layout-option][aria-pressed="false"]',
  'layout-card-selected': '[data-layout-option][aria-pressed="true"]'
};
// ?preview_filters=open|archived works the Library's Filters sheet once the page has rendered, so a state can use the sort,
// archived and place controls that sit in that sheet on a phone. `open` opens it; `archived` turns Include archived on and
// closes it again. Where the Filters button is hidden (a desktop width) the controls are already on the page, so `open`
// does nothing and `archived` flips the switch in place. Either way the script ends by setting data-preview-filters="done"
// on <html>: a state waits for that before it types into the page, because a modal sheet blocks typing behind it.
export const FILTERS_STATES = ['open', 'archived'];
const filtersStubPath = state => `/__preview/filters-${state}.js`;
const filtersStub = state => `const shown = el => el && el.getClientRects().length > 0;
const until = async test => {
  const end = Date.now() + 20000;
  for (;;) {
    const found = test();
    if (found || Date.now() > end) return found;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
};
(async () => {
  try {
  const button = await until(() => document.querySelector('main [data-view=locations] [data-action=open-filters]'));
  if (!button) return;
  const phone = shown(button);
  if (phone) button.click();
  if (${JSON.stringify(state === 'archived')}) {
    const toggle = await until(() => (shown(document.querySelector('#include-archived')) ? document.querySelector('#include-archived') : null));
    toggle.click();
    // Turning the switch on draws the page again, so wait for the new switch before closing the sheet.
    await until(() => { const now = document.querySelector('#include-archived'); return now && now !== toggle && now.checked && shown(now); });
    if (phone) {
      document.querySelector('dialog[open] [data-action=close-filters]').click();
      await until(() => !document.querySelector('dialog[open]'));
    }
  }
  document.documentElement.setAttribute('data-preview-filters', 'done');
  } catch (error) {
    console.error('preview_filters failed', error);
    document.documentElement.setAttribute('data-preview-filters', 'error');
  }
})();
`;
const focusStubPath = target => `/__preview/focus-${target}.js`;
export const PROTOTYPE_STATES = [
  'easy-add-empty',
  'easy-add-auto-linked',
  'easy-add-several-notes',
  'easy-add-more-details',
  'easy-add-picker-open',
  'easy-add-upload-failed',
  'merge-picker-open',
  'easy-add-integrations-enabled',
  'easy-add-gdoc-added',
  'easy-add-drive-picked',
  'sermon-docs-modal',
  'sermon-docs-consent',
  'sermon-docs-revoke',
  'sermon-docs-add',
  'recent-panel-open',
  'sermon-detail-breadcrumb',
  'sermon-owner-tags',
  'sermon-owner-scripture-edit'
];
/** The writes that attach a note while saving Add preaching: a PDF sent to a version, or a note posted to the preaching. The upload-failed state fails the first of either, so it follows whichever the app uses. */
const NOTE_UPLOAD_SOURCE = String(/^\/api\/workspaces\/[^/]+\/(?:sermons\/[^/]+\/versions\/[^/]+\/pdf|events\/[^/]+\/notes)\/?$/);
const protoStubPath = state => `/__preview/proto-${state}.js`;
// ?preview_file=<kind> chooses a file for the next thumbnail or PDF notes input that opens in a dialog, so a capture can show the
// client-side checks (Office states cannot use a file picker). The file goes through the input's own change event, so
// the app's real checks run: a thumbnail is checked and previewed at once, PDF notes are checked on Save. It fills the
// first matching field of the page load only. Each kind is one fixed synthetic file; nothing else is accepted.
export const FILE_KINDS = {
  'thumb-bad-type': { input: 'thumbnail', name: 'notes.gif', type: 'image/gif', bytes: 64 },
  'thumb-too-large': { input: 'thumbnail', name: 'large-photo.png', type: 'image/png', bytes: 2 * 1024 * 1024 + 1 },
  'thumb-valid': { input: 'thumbnail', name: 'hall.png', type: 'image/png', png: true },
  'pdf-bad-type': { input: 'pdf', name: 'notes.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: 64 },
  'pdf-too-large': { input: 'pdf', name: 'long-notes.pdf', type: 'application/pdf', bytes: 10 * 1024 * 1024 + 1 },
  'pdf-valid': { input: 'pdf', name: 'grace-notes.pdf', type: 'application/pdf', pdf: true }
};
const fileStubPath = kind => `/__preview/file-${kind}.js`;
const fileStub = kind => `const kind = ${JSON.stringify(FILE_KINDS[kind])};
const PNG = ${JSON.stringify(PREVIEW_UPLOAD_PNG)};
const PDF = ${JSON.stringify(PREVIEW_PDF.toString('latin1'))};
const body = () => (kind.png ? Uint8Array.from(atob(PNG), c => c.charCodeAt(0))
  : kind.pdf ? Uint8Array.from(PDF, c => c.charCodeAt(0)) : new Uint8Array(kind.bytes));
const make = () => new File([body()], kind.name, { type: kind.type });
const timer = setInterval(() => {
  const input = document.querySelector(${JSON.stringify(`dialog[open] input[type=file][name=${FILE_KINDS[kind].input}]`)});
  if (!input || input.dataset.previewFile) return;
  input.dataset.previewFile = 'set';
  clearInterval(timer);
  const transfer = new DataTransfer();
  transfer.items.add(make());
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, 100);
setTimeout(() => clearInterval(timer), 60000);
`;
const focusStub = target => `const selector = ${JSON.stringify(FOCUS_TARGETS[target])};
let started = 0;
const stop = () => clearInterval(timer);
const timer = setInterval(() => {
  const el = document.querySelector(selector);
  if (el && document.querySelector('main [data-view]')) {
    started ||= Date.now();
    if (document.activeElement !== el) el.focus({ focusVisible: true });
  }
  if (started && Date.now() - started > 3000) stop();
}, 100);
setTimeout(stop, 20000);
addEventListener('pointerdown', stop, { once: true });
addEventListener('keydown', stop, { once: true });
`;
const railStub = state => `try { localStorage.setItem('sb_rail', '${state}'); } catch { /* storage blocked */ }\n`;
const protoStub = state => {
  if (state === 'sermon-owner-tags') {
    return `if (!location.hash.startsWith('#/sermons/')) location.hash = '#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001';
const timer = setInterval(() => {
  if (!document.querySelector('[data-action="remove-tag"]')) return;
  clearInterval(timer);
  document.querySelector('[data-action="edit-scripture"]')?.scrollIntoView({ block: 'center' });
}, 100);
setTimeout(() => clearInterval(timer), 20000);
`;
  }
  if (state === 'sermon-owner-scripture-edit') {
    return `if (!location.hash.startsWith('#/sermons/')) location.hash = '#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001';
let done = false;
const timer = setInterval(() => {
  if (done) return;
  const edit = document.querySelector('[data-action="edit-scripture"]');
  if (!edit) return;
  done = true;
  clearInterval(timer);
  edit.click();
}, 100);
setTimeout(() => clearInterval(timer), 20000);
`;
  }
  if (state === 'sermon-detail-breadcrumb') {
    return `if (!location.hash.startsWith('#/sermons/')) location.hash = '#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001';\n`;
  }
  if (state === 'recent-panel-open') {
    return `try { localStorage.setItem('sb-latest-float-min', '0'); } catch {}
let done = false;
const timer = setInterval(() => {
  if (done) return;
  const float = document.querySelector('[data-latest-float]');
  if (!float) return;
  done = true;
  clearInterval(timer);
  if (window.innerWidth <= 760) {
    if (float.getAttribute('data-open') !== 'true') float.querySelector('.lf-bar')?.click();
  } else if (float.getAttribute('data-min') === 'true') {
    float.querySelector('.lf-restore')?.click();
  }
}, 40);
setTimeout(() => clearInterval(timer), 30000);
`;
  }
  if (state === 'merge-picker-open') {
    return `if (!location.hash.startsWith('#/sermons/b1000000-0000-4000-8000-000000000900')) location.hash = '#/sermons/b1000000-0000-4000-8000-000000000900?loc=d1000000-0000-4000-8000-000000000003';
let done = false;
const timer = setInterval(() => {
  if (done) return;
  const mergeBtn = document.querySelector('[data-action="merge-sermon"]');
  if (!mergeBtn) return;
  done = true;
  clearInterval(timer);
  mergeBtn.click();
  setTimeout(() => {
    const input = document.querySelector('dialog[data-dialog="merge-sermon"][open] [data-sermon-picker="choose"]');
    if (!input) return;
    input.focus();
    input.value = 'Grace';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, 40);
}, 40);
setTimeout(() => clearInterval(timer), 30000);
`;
  }
  if (state === 'sermon-docs-modal' || state === 'sermon-docs-consent' || state === 'sermon-docs-revoke' || state === 'sermon-docs-add') {
    const follow = {
      'sermon-docs-consent': '[data-action="consent"]',
      'sermon-docs-revoke': '[data-action="revoke"]',
      'sermon-docs-add': '[data-action="open-add-pdf"]'
    }[state];
    return `if (!location.hash.startsWith('#/sermons/')) location.hash = '#/sermons/b1000000-0000-4000-8000-000000000001?loc=d1000000-0000-4000-8000-000000000001';
let opened = false;
const timer = setInterval(() => {
  if (!opened) {
    const btn = document.querySelector('[data-action="manage-docs"]');
    if (!btn) return;
    opened = true;
    btn.click();
    ${follow ? '' : 'clearInterval(timer);'}
  }${follow ? `
  const next = document.querySelector(${JSON.stringify(`dialog[data-dialog="docs-privacy"][open] ${follow}`)});
  if (!next) return;
  clearInterval(timer);
  next.click();` : ''}
}, 40);
setTimeout(() => clearInterval(timer), 30000);
`;
  }
  const failFirstUpload = state === 'easy-add-upload-failed'
    ? `const realFetch = window.fetch.bind(window);
const NOTE_UPLOAD = ${NOTE_UPLOAD_SOURCE};
let failedOnce = false;
window.fetch = (input, init) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : String(input), location.href);
  const method = (init?.method || request?.method || 'GET').toUpperCase();
  if (!failedOnce && method === 'POST' && NOTE_UPLOAD.test(url.pathname)) {
    failedOnce = true;
    return Promise.resolve(new Response(JSON.stringify({ error: 'preview_error' }), { status: 500, headers: { 'content-type': 'application/json' } }));
  }
  return realFetch(input, init);
};
`
    : '';
  // Google integrations are off everywhere but these states. Preview has no Google OAuth, so the Drive picker is a stub:
  // it resolves to a fixed file (or to nothing, leaving the picker unused), and no request leaves the page.
  const integrations = {
    'easy-add-integrations-enabled': 'async () => null',
    'easy-add-gdoc-added': 'async () => null',
    'easy-add-drive-picked': `async () => ({ label: 'Sunday outline (Drive)', documentId: '1PreviewDriveFileId0000000000', url: 'https://docs.google.com/document/d/1PreviewDriveFileId0000000000/edit' })`
  }[state];
  const integrationsStub = integrations ? `window.__SB_FEATURES__ = { googleDocs: true, googleDrive: true, pickDriveFile: ${integrations} };\n` : '';
  return `${failFirstUpload}${integrationsStub}const PDF = ${JSON.stringify(PREVIEW_PDF.toString('latin1'))};
const state = ${JSON.stringify(state)};
let done = false;
const timer = setInterval(() => {
  if (done) return;
  const trigger = document.querySelector('[data-action="add-preaching"]');
  if (!trigger) return;
  done = true;
  clearInterval(timer);
  trigger.click();
  setTimeout(() => {
    const dialog = document.querySelector('dialog[data-dialog="add-preaching"][open]');
    if (!dialog) return;
    const title = dialog.querySelector('input[name="title"]');
    const addFile = (selector, bytes, name, type) => {
      const input = dialog.querySelector(selector);
      if (!input) return;
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (state === 'easy-add-auto-linked' && title) {
      title.value = 'grace enough for today';
      title.dispatchEvent(new Event('input', { bubbles: true }));
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else if (state === 'easy-add-picker-open' && title) {
      title.focus();
      title.value = 'Grace';
      title.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (state === 'easy-add-more-details') {
      const details = dialog.querySelector('[data-more-details]');
      if (details) {
        details.setAttribute('open', '');
        details.scrollIntoView({ block: 'end' });
      }
      const occasion = dialog.querySelector('input[name="occasion"]');
      if (occasion) occasion.value = 'Sunday morning gathering';
    } else if (state === 'easy-add-integrations-enabled') {
      setTimeout(() => dialog.querySelector('[data-action="pick-drive-note"]')?.scrollIntoView({ block: 'center' }), 40);
    } else if (state === 'easy-add-gdoc-added') {
      if (title) {
        title.value = 'Hope in Every Season';
        title.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const gdoc = dialog.querySelector('input[name="google_doc_url"]');
      if (gdoc) {
        gdoc.value = 'https://docs.google.com/document/d/1PreviewGoogleDocId000000000/edit';
        gdoc.dispatchEvent(new Event('input', { bubbles: true }));
      }
      dialog.querySelector('[data-action="add-gdoc-note"]')?.click();
      setTimeout(() => dialog.querySelector('[data-notes-list]')?.scrollIntoView({ block: 'nearest' }), 40);
    } else if (state === 'easy-add-drive-picked') {
      if (title) {
        title.value = 'Hope in Every Season';
        title.dispatchEvent(new Event('input', { bubbles: true }));
      }
      dialog.querySelector('[data-action="pick-drive-note"]')?.click();
      setTimeout(() => dialog.querySelector('[data-notes-list]')?.scrollIntoView({ block: 'nearest' }), 80);
    } else if (state === 'easy-add-several-notes') {
      if (title) {
        title.value = 'Hope in Every Season';
        title.dispatchEvent(new Event('input', { bubbles: true }));
      }
      addFile('input[name="pdf"]', Uint8Array.from(PDF, c => c.charCodeAt(0)), 'grace-notes.pdf', 'application/pdf');
      addFile('input[name="docx"]', new Uint8Array([80, 75, 3, 4, 1, 2, 3, 4]), 'sermon-outline.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      const pasteBtn = dialog.querySelector('[data-action="toggle-paste-note"]');
      if (pasteBtn) {
        pasteBtn.click();
        const area = dialog.querySelector('textarea[name="pasted_notes_draft"]');
        if (area) area.value = 'Opening prayer, 2 Corinthians 12:7-10 reading, three points on sufficient grace.';
        dialog.querySelector('[data-action="commit-paste-note"]')?.click();
      }
      setTimeout(() => dialog.querySelector('[data-notes-list]')?.scrollIntoView({ block: 'nearest' }), 40);
    } else if (state === 'easy-add-upload-failed') {
      if (title) {
        title.value = 'Faith in the Storm';
        title.dispatchEvent(new Event('input', { bubbles: true }));
      }
      addFile('input[name="pdf"]', Uint8Array.from(PDF, c => c.charCodeAt(0)), 'grace-notes.pdf', 'application/pdf');
      setTimeout(() => dialog.querySelector('[data-action="submit"]')?.click(), 30);
    }
  }, 40);
}, 40);
setTimeout(() => clearInterval(timer), 30000);
`;
};
const LOADING_STUB = `const libraryList = ${LIBRARY_LIST};
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : String(input), location.href);
  const method = (init?.method || request?.method || 'GET').toUpperCase();
  return method === 'GET' && libraryList.test(url.pathname) ? new Promise(() => {}) : realFetch(input, init);
};
`;

// ?preview_motion=reduce emulates prefers-reduced-motion: reduce for the page. A URL cannot set the browser's preference,
// and the state runner cannot emulate it, so the stylesheets that the page links are rewritten instead.
export const MOTION_STATES = ['reduce'];
/** The stylesheet a page sees under prefers-reduced-motion: reduce. Each reduce query is made to match, and each
 *  no-preference query is made never to match (max-width: 0px only matches a zero-width viewport), so the reduced-motion
 *  rules apply and the rest of the CSS is unchanged. */
export function emulateReducedMotion(css) {
  return css
    .replace(/\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/gi, '(min-width: 0px)')
    .replace(/\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/gi, '(max-width: 0px)');
}

const SERMON_MERGE = /^\/api\/workspaces\/[^/]+\/sermons\/[^/]+\/merge\/?$/;
/** True for the dry-run POST that previews a sermon merge (`dry_run: true`), which writes nothing. */
export function isSermonMergePreview(method, pathname, body) {
  if (method !== 'POST' || !SERMON_MERGE.test(pathname)) return false;
  try { return JSON.parse(body?.toString('utf8') ?? '').dry_run === true; } catch { return false; }
}

export function parseArgs(args) {
  const options = { port: 4181, signedOut: false, layout: 'a', empty: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') {
      const value = args[++i];
      if (!/^\d+$/.test(value || '') || Number(value) < 1 || Number(value) > 65535) throw new Error('--port must be an integer from 1 to 65535');
      options.port = Number(value);
    } else if (args[i] === '--layout') {
      const value = args[++i];
      if (!LAYOUTS.includes(value)) throw new Error('--layout must be a, c, or original');
      options.layout = value;
    } else if (args[i] === '--signed-out') options.signedOut = true;
    else if (args[i] === '--empty') options.empty = true;
    else throw new Error(`Unknown option: ${args[i]}`);
  }
  return options;
}

function readCookie(header, name) {
  for (const part of (header || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

export async function createPreviewServer(options = {}) {
  const settings = { port: 4181, signedOut: false, layout: 'a', empty: false, ...options };
  const origin = 'https://preview.example.test';

  function memoryBucket() {
    const objects = new Map();
    return {
      async head(key) { return objects.has(key) ? { size: objects.get(key).bytes.byteLength } : null; },
      async get(key) {
        const entry = objects.get(key);
        if (!entry) return null;
        return {
          body: entry.bytes,
          size: entry.bytes.byteLength,
          httpMetadata: entry.httpMetadata,
          text: async () => new TextDecoder().decode(entry.bytes),
          arrayBuffer: async () => entry.bytes.slice().buffer
        };
      },
      async put(key, value, opts = {}) {
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(typeof value === 'string' ? Buffer.from(value) : await new Response(value).arrayBuffer());
        objects.set(key, { bytes, httpMetadata: opts.httpMetadata || {} });
      },
      async delete(key) { objects.delete(key); }
    };
  }

  async function openFixture(store, layout) {
    const db = new DatabaseMock();
    if (Object.hasOwn(COMPACT_HISTORY_FIXTURES, store)) {
      seedCompactHistory(db, { layout, role: COMPACT_HISTORY_FIXTURES[store] });
      const token = randomToken();
      db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_at) VALUES (?,?,?)', [await sha256(token), PREVIEW_OWNER.id, PREVIEW_SESSION_EXPIRES_AT]);
      return { db, bucket: memoryBucket(), token, keepSaved: false };
    }
    const docsModal = store === 'sermon-docs-modal' || store === 'sermon-docs-modal-editor';
    seedPreviewData(db, { empty: store === 'empty', layout, noWorkspace: store === 'no-workspace', blank: store.startsWith('blank'), firstRunPlaces: store === 'first-run-places', many: store === 'many', lastWeekend: store === 'float-covered', tagsFull: store === 'tags-full', inviteLimit: store === 'invite-limit', docsModal, trash: ['fresh', 'editor', 'save-error'].includes(store), role: ['viewer', 'editor'].includes(store) ? store : store === 'blank-editor' || store === 'sermon-docs-modal-editor' ? 'editor' : store === 'blank-viewer' ? 'viewer' : 'owner' });
    const token = randomToken();
    db.execute('INSERT INTO auth_sessions(token_hash,account_id,expires_at) VALUES (?,?,?)', [await sha256(token), PREVIEW_OWNER.id, PREVIEW_SESSION_EXPIRES_AT]);
    const bucket = memoryBucket();
    if (store !== 'empty' && store !== 'no-workspace') await seedThumbnail(db, bucket);
    if (db.query('SELECT 1 FROM sermon_versions WHERE r2_object_key = ?', [PREVIEW_PDF_KEY]).length) {
      await bucket.put(PREVIEW_PDF_KEY, PREVIEW_PDF, { httpMetadata: { contentType: 'application/pdf' } });
    }
    if (docsModal) {
      await bucket.put(textKey('c1000000-0000-4000-8000-000000000001', PREVIEW_AWAITING_PDF_VERSION_ID), 'Grace upon grace: illustration notes on Psalm 119:105 and Matthew 14:22-33.', { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
    }
    return { db, bucket, token, keepSaved: false };
  }

  /** Lakeside Hall gets a stored thumbnail, so the cards, the edit dialog and its Remove thumbnail button can be seen. */
  async function seedThumbnail(db, bucket) {
    const place = db.query('SELECT workspace_id FROM places WHERE id = ?', [PREVIEW_THUMBNAIL_PLACE])[0];
    if (!place) return;
    const key = `workspaces/${place.workspace_id}/places/${PREVIEW_THUMBNAIL_PLACE}/thumbnail-preview.png`;
    await bucket.put(key, PREVIEW_THUMBNAIL, { httpMetadata: { contentType: 'image/png' } });
    db.execute("UPDATE places SET thumbnail_key = ?, thumbnail_content_type = 'image/png', thumbnail_updated_at = CURRENT_TIMESTAMP, thumbnail_version = 1 WHERE id = ?", [key, PREVIEW_THUMBNAIL_PLACE]);
  }

  // Each fixture that needs different data gets its own database, opened on first use.
  // The default one (empty with --empty) is the returned `db`.
  const defaultStore = settings.empty ? 'empty' : 'full';
  const primary = await openFixture(defaultStore, settings.layout);
  const stores = new Map([[defaultStore, primary]]);
  const settledDbs = new Set([primary.db]);
  const evicted = new Set();
  const trackFixture = promise => {
    Promise.resolve(promise).then(f => { if (f?.db) settledDbs.add(f.db); }, () => {});
    return promise;
  };
  const fixtureFor = (name, layout) => {
    const store = ['empty', 'no-workspace', 'viewer', 'editor', 'slow', 'blank', 'blank-editor', 'blank-viewer', 'first-run-places', 'fresh', 'save-error', 'many', 'float-covered', 'tags-full', 'invite-limit', 'proto-upload-failed', 'sermon-docs-modal', 'sermon-docs-modal-editor', ...Object.keys(COMPACT_HISTORY_FIXTURES)].includes(name) ? name : defaultStore;
    if (!stores.has(store)) stores.set(store, trackFixture(openFixture(store, layout)));
    return stores.get(store);
  };

    const env = fixture => ({
    DB: fixture.db, PRIVATE_PDFS: fixture.bucket, PUBLIC_ORIGIN: origin, GOOGLE_CLIENT_ID: 'preview-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'preview-only-secret',
    // Invitations never send mail from the preview: with the mode off the API answers email.status "disabled" and the page shows the copy-link fallback.
    INVITE_EMAIL_MODE: 'off',
    ASSETS: { async fetch(request) {
      const url = new URL(request.url);
      let relative;
      try {
        relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      } catch {
        return new Response(null, { status: 400 });
      }
      const path = resolve(root, relative);
      if (!path.startsWith(root + sep) && path !== resolve(root, 'index.html')) return new Response(null, { status: 404 });
      try {
        const content = await readFile(path);
        // A page linked with ?preview_motion=reduce gets each stylesheet with the reduced-motion queries applied.
        const reduced = url.searchParams.get('preview_motion') === 'reduce' && extname(path) === '.css';
        return new Response(reduced ? emulateReducedMotion(content.toString('utf8')) : content, { headers: { 'content-type': mime[extname(path)] || 'application/octet-stream' } });
      } catch { return new Response(null, { status: 404 }); }
    } }
  });

  const plain = (outgoing, status, text) => outgoing.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end(text);

  const server = createServer(async (incoming, outgoing) => {
    const port = server.address()?.port ?? settings.port;
    const rawHost = String(incoming.headers.host || '').toLowerCase();
    const expectedHosts = [`127.0.0.1:${port}`, `localhost:${port}`, ...(port === 80 ? ['127.0.0.1', 'localhost'] : [])];
    if (!expectedHosts.includes(rawHost)) return plain(outgoing, 421, 'Misdirected Request');
    try {
      if (!incoming.url || incoming.url.startsWith('//')) return plain(outgoing, 400, 'Bad Request');
      const url = new URL(incoming.url, 'http://preview.local');
      const queryFixture = url.searchParams.get('preview');
      const queryLayout = url.searchParams.get('preview_layout');
      if (queryFixture !== null && !FIXTURES.includes(queryFixture)) return plain(outgoing, 400, 'Unknown preview fixture');
      if (queryLayout !== null && !LAYOUTS.includes(queryLayout)) return plain(outgoing, 400, 'Unknown preview layout');
      const queryRail = url.searchParams.get('preview_rail');
      if (queryRail !== null && !RAIL_STATES.includes(queryRail)) return plain(outgoing, 400, 'Unknown preview rail state');
      const queryMotion = url.searchParams.get('preview_motion');
      if (queryMotion !== null && !MOTION_STATES.includes(queryMotion)) return plain(outgoing, 400, 'Unknown preview motion state');
      const queryFocus = url.searchParams.get('preview_focus');
      if (queryFocus !== null && !Object.hasOwn(FOCUS_TARGETS, queryFocus)) return plain(outgoing, 400, 'Unknown preview focus target');
      const queryFilters = url.searchParams.get('preview_filters');
      if (queryFilters !== null && !FILTERS_STATES.includes(queryFilters)) return plain(outgoing, 400, 'Unknown preview filters state');
      const queryFile = url.searchParams.get('preview_file');
      if (queryFile !== null && !Object.hasOwn(FILE_KINDS, queryFile)) return plain(outgoing, 400, 'Unknown preview file');
      const queryHistory = url.searchParams.get('preview_history');
      if (queryHistory !== null && !Object.hasOwn(HISTORY_SCENARIOS, queryHistory)) return plain(outgoing, 400, 'Unknown preview history scenario');
      const historyStubMatch = Object.keys(HISTORY_SCENARIOS).find(name => url.pathname === historyStubPath(name));
      if (incoming.method === 'GET' && historyStubMatch) {
        return outgoing.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(scenarioStub(historyStubMatch));
      }
      const queryProto = url.searchParams.get('preview_proto');
      if (queryProto !== null && !PROTOTYPE_STATES.includes(queryProto)) return plain(outgoing, 400, 'Unknown preview prototype state');
      const protoStubMatch = PROTOTYPE_STATES.find(state => url.pathname === protoStubPath(state));
      if (incoming.method === 'GET' && protoStubMatch) {
        return outgoing.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(protoStub(protoStubMatch));
      }
      const fileStubMatch = Object.keys(FILE_KINDS).find(kind => url.pathname === fileStubPath(kind));
      if (incoming.method === 'GET' && fileStubMatch) {
        return outgoing.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(fileStub(fileStubMatch));
      }
      const filtersStubMatch = FILTERS_STATES.find(state => url.pathname === filtersStubPath(state));
      if (incoming.method === 'GET' && filtersStubMatch) {
        return outgoing.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(filtersStub(filtersStubMatch));
      }
      const focusStubMatch = Object.keys(FOCUS_TARGETS).find(target => url.pathname === focusStubPath(target));
      if (incoming.method === 'GET' && focusStubMatch) {
        return outgoing.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(focusStub(focusStubMatch));
      }
      const railStubMatch = RAIL_STATES.find(state => url.pathname === railStubPath(state));
      if (incoming.method === 'GET' && railStubMatch) {
        return outgoing.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(railStub(railStubMatch));
      }
      // The slow fixture starts from fresh data on each page load, so a save captured at one size can be captured again
      // at the next (a second "Saved Hall" would otherwise be a duplicate name).
      // The fresh fixture does the same without the delay, so a completed save that takes several writes is captured quickly.
      // The editor fixture does too: an Editor's merge is captured to its end, then again at the next width.
      const cookieFixture = readCookie(incoming.headers.cookie, FIXTURE_COOKIE);
      const cookieLayout = readCookie(incoming.headers.cookie, LAYOUT_COOKIE);
      const cookieProto = readCookie(incoming.headers.cookie, PROTO_COOKIE);
      const requestedProto = queryProto ?? (incoming.method === 'GET' && url.pathname === '/' ? null : cookieProto);
      const baseFixture = queryFixture ?? (FIXTURES.includes(cookieFixture) ? cookieFixture : 'default');
      const fixtureName = requestedProto === 'easy-add-upload-failed' && baseFixture === 'default'
        ? 'proto-upload-failed'
        : baseFixture;
      const activeProto = requestedProto ?? (fixtureName === 'sermon-docs-modal' || fixtureName === 'sermon-docs-modal-editor' ? 'sermon-docs-modal' : null);
      if (incoming.method === 'GET' && url.pathname === '/' && RESETTING_FIXTURES.includes(fixtureName) && stores.has(fixtureName)) {
        const old = stores.get(fixtureName);
        stores.delete(fixtureName);
        // Close the replaced database once any slow write still running against it has finished, or on server close.
        const entry = { promise: old, timer: null };
        entry.timer = setTimeout(() => {
          evicted.delete(entry);
          Promise.resolve(old).then(f => { try { f.db.close(); } catch {} settledDbs.delete(f.db); }).catch(() => {});
        }, SLOW_WRITE_MS + 1000);
        entry.timer.unref?.();
        evicted.add(entry);
      }
      const requested = queryLayout ?? (LAYOUTS.includes(cookieLayout) ? cookieLayout : settings.layout);
      const fixture = await fixtureFor(fixtureName, requested);
      // The chosen layout (?preview_layout, else the cookie, else --layout) follows the browser into every fixture, so the
      // empty and no-workspace fixtures render the same layout as the default one. The exception is a layout saved through
      // PATCH /api/me in this fixture: that saved choice wins over a stale or missing cookie until ?preview_layout sets one.
      if (queryLayout !== null) fixture.keepSaved = false;
      // The sermon page shows a remove control per tag, so this state gives Grace Enough for Today a few generated tags.
      if ((activeProto === 'sermon-owner-tags' || activeProto === 'sermon-owner-scripture-edit') && incoming.method === 'GET' && url.pathname === '/') {
        fixture.db.execute('UPDATE sermons SET tags_json = ? WHERE id = ?', [JSON.stringify(['grace', 'weakness', 'sufficiency']), 'b1000000-0000-4000-8000-000000000001']);
      }
      const saved = fixture.db.query('SELECT layout_theme FROM user_accounts WHERE id = ?', [PREVIEW_OWNER.id])[0]?.layout_theme;
      if (!fixture.keepSaved && saved !== requested) fixture.db.execute('UPDATE user_accounts SET layout_theme = ? WHERE id = ?', [requested, PREVIEW_OWNER.id]);
      const layout = fixture.keepSaved && !settings.signedOut && LAYOUTS.includes(saved) ? saved : requested;

      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === 'string' && !['host', 'content-length', 'origin', 'sec-fetch-site'].includes(name)) headers.set(name, value);
      }
      const cookies = (headers.get('cookie') || '').split(';').map(value => value.trim())
        .filter(value => value && !value.startsWith(`${SESSION_COOKIE}=`) && !value.startsWith(`${LAYOUT_COOKIE}=`));
      if (!settings.signedOut) cookies.push(`${SESSION_COOKIE}=${fixture.token}`);
      cookies.push(`${LAYOUT_COOKIE}=${layout}`);
      headers.set('cookie', cookies.join('; '));
      if (incoming.method !== 'GET' && incoming.method !== 'HEAD') headers.set('origin', origin);

      if (incoming.method === 'GET' && LIBRARY_LIST.test(url.pathname)) {
        if (fixtureName === 'error') return outgoing.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify({ error: 'preview_error' }));
        if (fixtureName === 'denied') return outgoing.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify({ error: 'forbidden' }));
      }

      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;

      // The save-error fixture fails every API write (except saving the layout choice) with a server error before it
      // reaches the database, so a form's save-failure message can be captured. It also has its own copy of the data.
      // A sermon merge's dry-run preview is only a read, so it still works: the Merge into… dialog can show its preview
      // and then fail on the confirm, which leaves the confirm button usable for another try.
      if (fixtureName === 'save-error' && !['GET', 'HEAD'].includes(incoming.method) && url.pathname.startsWith('/api/')
        && !(incoming.method === 'PATCH' && url.pathname === '/api/me') && !isSermonMergePreview(incoming.method, url.pathname, body)) {
        return outgoing.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify({ error: 'preview_error' }));
      }

      if (incoming.method === 'GET' && url.pathname === LOADING_STUB_PATH) {
        return outgoing.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(LOADING_STUB);
      }

      const request = new Request(origin + incoming.url, { method: incoming.method, headers, body });
      if (fixtureName === 'slow' && incoming.method !== 'GET' && incoming.method !== 'HEAD' && url.pathname.startsWith('/api/workspaces/')) await new Promise(done => setTimeout(done, SLOW_WRITE_MS));
      const response = await handleRequest(request, env(fixture));
      if (incoming.method === 'PATCH' && url.pathname === '/api/me' && response.status === 200) fixture.keepSaved = true;
      const responseHeaders = Object.fromEntries(response.headers);
      delete responseHeaders['content-length'];
      delete responseHeaders['set-cookie'];
      // The app's layout cookie is Secure, which a browser on local http can drop. Strip it so the saved layout survives a reload.
      const setCookies = response.headers.getSetCookie()
        .map(line => (line.startsWith(`${LAYOUT_COOKIE}=`) ? line.replace(/;\s*Secure\s*(?=;|$)/gi, '') : line));
      // Preview-only cookies skip Secure so every browser keeps them over local http.
      if (queryFixture !== null) setCookies.push(`${FIXTURE_COOKIE}=${queryFixture}; Path=/; SameSite=Lax; Max-Age=3600`);
      if (queryLayout !== null) setCookies.push(`${LAYOUT_COOKIE}=${queryLayout}; Path=/; SameSite=Lax; Max-Age=3600`);
      if (queryProto === 'easy-add-upload-failed') setCookies.push(`${PROTO_COOKIE}=${queryProto}; Path=/; SameSite=Lax; Max-Age=3600`);
      else if (queryProto !== null || (incoming.method === 'GET' && url.pathname === '/')) setCookies.push(`${PROTO_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`);
      if (setCookies.length) responseHeaders['set-cookie'] = setCookies;
      let payload = Buffer.from(await response.arrayBuffer());
      if ((response.headers.get('content-type') || '').startsWith('text/html')) {
        const stubs = [
          fixtureName === 'loading' ? LOADING_STUB_PATH : null,
          queryRail ? railStubPath(queryRail) : null,
          queryFocus ? focusStubPath(queryFocus) : null,
          queryFilters ? filtersStubPath(queryFilters) : null,
          queryFile ? fileStubPath(queryFile) : null,
          activeProto ? protoStubPath(activeProto) : null,
          queryHistory ? historyStubPath(queryHistory) : null
        ].filter(Boolean);
        if (stubs.length) payload = Buffer.from(payload.toString('utf8').replace('<head>', () => `<head>${stubs.map(path => `<script src="${path}"></script>`).join('')}`));
        if (queryMotion !== null) payload = Buffer.from(payload.toString('utf8').replace(/href="(\/assets\/[^"]+\.css)"/g, (_, href) => 'href="' + href + '?preview_motion=' + queryMotion + '"'));
      }
      outgoing.writeHead(response.status, { ...responseHeaders, 'x-content-type-options': 'nosniff' });
      outgoing.end(incoming.method === 'HEAD' ? undefined : payload);
    } catch {
      if (!outgoing.headersSent) plain(outgoing, 500, 'Preview request failed');
      else outgoing.destroy();
    }
  });
  // The caller closes the returned `db`; the extra and evicted fixture databases close with the server.
  server.on('close', () => {
    for (const entry of evicted) clearTimeout(entry.timer);
    for (const db of settledDbs) {
      if (db !== primary.db) try { db.close(); } catch {}
    }
    settledDbs.clear();
    const pending = [...[...stores].filter(([store]) => store !== defaultStore).map(([, p]) => p), ...[...evicted].map(e => e.promise)];
    evicted.clear();
    Promise.allSettled(pending.map(p => Promise.resolve(p).then(f => { try { f?.db?.close(); } catch {} })));
  });
  return { server, db: primary.db };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const { server, db } = await createPreviewServer(options);
    server.on('close', () => db.close());
    server.once('error', error => { console.error(error instanceof Error ? error.message : 'Unable to start theme preview'); db.close(); process.exitCode = 1; });
    server.listen(options.port, '127.0.0.1', () => console.log(`Theme preview at http://127.0.0.1:${options.port}/ (${options.signedOut ? 'signed out' : 'preview owner'}, layout ${options.layout}${options.empty ? ', empty' : ''})`));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Unable to start theme preview');
    process.exitCode = 1;
  }
}
