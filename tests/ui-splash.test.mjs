// T10 loading splash: the boot HTML and the library loading state show the logo in one fixed box centred on the
// viewport, and the splash motion is declared only where prefers-reduced-motion allows it. The other loading states
// render as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FakeDocument, FakeElement, all, one, textOf } from './helpers/fake-dom.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(root + path, 'utf8');

function installDom(layout) {
  const doc = new FakeDocument();
  doc.documentElement = new FakeElement(doc, 'html');
  if (layout !== null) doc.documentElement.setAttribute('data-layout', layout);
  globalThis.document = doc;
  return doc;
}

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(done => setTimeout(done, 0)); };

/** Every rule as { selector, body, media }, media being the enclosing at-rule prelude or ''. */
function rules(source) {
  const found = [];
  const walk = (text, media) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const prelude = text.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
      const body = text.slice(open + 1, j - 1);
      if (prelude.startsWith('@media')) walk(body, prelude);
      else if (!prelude.startsWith('@')) found.push({ selector: prelude.replace(/\s+/g, ' '), body, media });
      i = j;
    }
  };
  walk(source, '');
  return found;
}
const decl = (body, property) => new RegExp('(?:^|;|\\s)' + property + '\\s*:\\s*([^;]+)').exec(body)?.[1].trim();
// Theme selectors are layout-scoped (html[data-layout="a"] or "c"); the splash checks match on the part after the layout.
const selectorsOf = rule => rule.selector.split(/,\s*/).map(s => s.replace(/^html\[data-layout="[ac]"\]\s+/, ''));

test('the boot HTML shows the logo in a status splash with a visually hidden label, not the text-only line', () => {
  const html = read('public/index.html');
  const box = html.indexOf('<div class="splash">');
  assert.ok(box > 0, 'the splash is a box in main');
  const open = html.indexOf('<div class="splash-status" role="status">');
  assert.ok(open > box, 'the splash carries role=status inside the box');
  const inside = html.slice(open, html.indexOf('</div>', open));
  assert.match(inside, /<p class="sr-only">Loading your library&hellip;<\/p>/, 'the status region holds the visually hidden label');
  assert.match(inside, /<img class="splash-logo" src="\/assets\/icon\.svg" width="64" height="64" alt="">/, 'and the decorative logo');
  assert.equal(html.split('Loading your library').length - 1, 1, 'the label appears once in the boot HTML');
  assert.doesNotMatch(html, /<p class="boot" role="status">/, 'the text-only line is gone (the noscript message stays text)');
  assert.match(html, /<link rel="stylesheet" href="\/assets\/themes\/browse\.css">/, 'the splash styles load with the page');
  assert.ok(box > html.indexOf('<main') && box < html.indexOf('</main>'), 'the splash sits inside main, where the app renders');
});

test('the library and boot loading state is the logo splash: heading kept, no skeleton, the label kept for the page announcer', async () => {
  const { loadingState } = await import('../public/assets/js/views/states.js');
  for (const layout of ['a', 'c', 'original']) {
    installDom(layout);
    try {
      const page = loadingState('Loading your library…', 'Library', { splash: true });
      assert.ok(page.hasClass('loading-page'));
      assert.equal(one(page, n => n.tag === 'h1').textContent, 'Library', 'the heading stays above the splash');
      const screen = one(page, n => n.hasClass('state-splash'));
      assert.ok(screen.hasClass('state-loading'), 'the loading hook QA12 and the app rely on');
      assert.equal(screen.getAttribute('aria-busy'), 'true');
      assert.equal(screen.getAttribute('role'), null, 'the loading section has no role (QA12); the role=status region is inside it');
      const status = one(screen, n => n.getAttribute('role') === 'status', 'the splash carries role=status');
      assert.equal(textOf(one(status, n => n.hasClass('sr-only'))), 'Loading your library…', 'the status region holds the visually hidden label');
      assert.equal(one(status, n => n.hasClass('splash-logo')).getAttribute('alt'), '', 'the logo is decorative');
      assert.equal(screen.getAttribute('aria-live'), null);
      assert.equal(all(screen, n => n.hasClass('sr-only')).length, 1, 'one visually hidden label in the splash');
      const logo = one(screen, n => n.hasClass('splash-logo'));
      assert.equal(logo.tag, 'img');
      assert.equal(logo.getAttribute('src'), '/assets/icon.svg');
      assert.equal(logo.getAttribute('alt'), '', 'decorative');
      assert.equal(all(page, n => n.hasClass('skeleton-list') || n.hasClass('skeleton-row') || n.hasClass('skeleton-card')).length, 0, 'the splash replaces the skeleton');
    } finally { delete globalThis.document; }
  }
  installDom('a');
  try {
    const bare = loadingState('Loading your library…', null, { splash: true });
    assert.ok(bare.hasClass('state-splash'), 'a page with no heading gets the splash alone');
    assert.equal(all(bare, n => n.tag === 'h1').length, 0);
  } finally { delete globalThis.document; }
});

test('the other loading states render as before: no logo, and the skeleton they always had', async () => {
  const { loadingState } = await import('../public/assets/js/views/states.js');
  installDom('a');
  try {
    const sermon = loadingState('Loading sermon…');
    assert.ok(sermon.hasClass('skeleton-list'), 'themed rows, as before');
    assert.equal(all(sermon, n => n.hasClass('skeleton-row')).length, 6);
    assert.equal(all(sermon, n => n.hasClass('splash-logo')).length, 0);
    const library = loadingState('Loading library…', 'Library');
    assert.equal(all(library, n => n.hasClass('skeleton-list')).length, 1, 'a loading state without the splash option keeps its rows');
    assert.equal(all(library, n => n.hasClass('splash-logo')).length, 0);
  } finally { delete globalThis.document; }
  installDom('original');
  try {
    const sermon = loadingState('Loading sermon…');
    assert.ok(sermon.hasClass('state-loading'));
    assert.equal(all(sermon, n => n.hasClass('skeleton-card')).length, 8);
    assert.equal(all(sermon, n => n.hasClass('splash-logo')).length, 0);
  } finally { delete globalThis.document; }
});

test('the app shows the splash while the library loads, and the label is announced once', async () => {
  const { createApp } = await import('../public/assets/js/app.js');
  const doc = installDom('a');
  try {
    const main = doc.createElement('main');
    const headerRoot = doc.createElement('header');
    const announcer = doc.createElement('div');
    const textContent = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'textContent');
    const announcements = [];
    Object.defineProperty(announcer, 'textContent', {
      get() { return textContent.get.call(this); },
      set(value) { announcements.push(value); textContent.set.call(this, value); }
    });
    const toastRoot = doc.createElement('div');
    doc.body.append(main, headerRoot, announcer, toastRoot);
    const api = { get: () => new Promise(() => {}), post: () => new Promise(() => {}) };
    const app = createApp({ api, root: main, headerRoot, announcer, toastRoot, getHash: () => '#/library', setHash() {}, today: () => '2026-12-09', navigate() {} });
    app.start();
    await settle();
    const screen = one(main, n => n.hasClass('state-splash'), 'the library loading state is the splash');
    assert.equal(one(screen, n => n.hasClass('splash-logo')).getAttribute('src'), '/assets/icon.svg');
    assert.equal(screen.getAttribute('role'), null, 'the loading section has no role (QA12)');
    const region = one(screen, n => n.getAttribute('role') === 'status', 'the rendered splash carries role=status');
    assert.equal(textOf(region), 'Loading your library…', 'the rendered status region holds the label');
    assert.equal(textOf(announcer), 'Loading your library…');
    app.render();
    assert.equal(textOf(announcer), 'Loading your library…', 'a re-render while loading does not announce again');
    assert.deepEqual(announcements, ['Loading your library…'], 'loading is written to the announcer only once');
    const labelled = all(main, n => n.getAttribute('role') === 'status' && /Loading your library/.test(textOf(n)));
    assert.equal(labelled.length, 1, 'after a re-render the page has one labelled status region, not one per render');
  } finally { delete globalThis.document; }
});

test('the splash gives way to the page once the account has loaded: no splash is left behind in layouts A and C', async () => {
  const { createApp } = await import('../public/assets/js/app.js');
  for (const layout of ['a', 'c']) {
    const doc = installDom(layout);
    try {
      const main = doc.createElement('main');
      const headerRoot = doc.createElement('header');
      const announcer = doc.createElement('div');
      const toastRoot = doc.createElement('div');
      doc.body.append(main, headerRoot, announcer, toastRoot);
      // The account loads, the person has no workspace yet: the page is replaced by its no-workspace view.
      const api = {
        get: async path => (path === '/api/me' ? { account: { id: 'acct', layout } } : { workspaces: [] }),
        post: () => new Promise(() => {})
      };
      const app = createApp({ api, root: main, headerRoot, announcer, toastRoot, getHash: () => '#/library', setHash() {}, today: () => '2026-12-09', navigate() {}, initialLayout: layout });
      app.start();
      await settle();
      assert.equal(all(main, n => n.hasClass('state-splash') || n.hasClass('splash-logo')).length, 0, 'no splash once the page renders (' + layout + ')');
      assert.match(textOf(main), /don’t have a workspace yet/, 'the page that replaced it is shown');
    } finally { delete globalThis.document; }
  }
});

test('the splash rules are unscoped and live only in app.css, so the boot HTML and Original both get them', () => {
  // The boot HTML has no data-layout until main.js runs, and theme selectors must be layout-scoped, so the base rules cannot be in themes/.
  assert.doesNotMatch(/<html[^>]*>/.exec(read('public/index.html'))[0], /data-layout/, 'the boot HTML has no layout yet');
  const css = read('public/assets/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const box = rules(css).find(r => selectorsOf(r).includes('.splash'));
  assert.ok(box, 'app.css styles the boot splash');
  assert.doesNotMatch(box.selector, /data-layout/, 'the box rule has no layout scope');
  for (const themeFile of ['browse.css', 'layout.css', 'other.css']) {
    assert.doesNotMatch(read('public/assets/themes/' + themeFile).replace(/\/\*[\s\S]*?\*\//g, ''), /splash/, themeFile + ' does not style the splash');
  }
});

test('the splash box is one fixed box centred on the viewport, takes no pointer events and uses no colour of its own', () => {
  const css = read('public/assets/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const box = rules(css).find(r => selectorsOf(r).includes('.splash'));
  assert.ok(box, 'one rule styles the boot splash');
  assert.ok(selectorsOf(box).includes('.state-splash'), 'the library loading state uses the same rule');
  assert.ok(selectorsOf(box).every(s => /^\.(state-)?splash$/.test(s)), 'the rule names only the two splash boxes');
  assert.equal(decl(box.body, 'position'), 'fixed');
  assert.equal(decl(box.body, 'inset'), '0');
  assert.equal(decl(box.body, 'place-items'), 'center');
  assert.equal(decl(box.body, 'pointer-events'), 'none');
  assert.doesNotMatch(box.body, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, 'colours come from the icon and the tokens, not from this rule');
  const logo = rules(css).find(r => selectorsOf(r).includes('.splash-logo') && !r.media);
  assert.equal(decl(logo.body, 'width'), '64px');
  assert.equal(decl(logo.body, 'height'), '64px');
});

test('the splash motion is declared only under prefers-reduced-motion: no-preference, and the reduce block turns it off', () => {
  const css = read('public/assets/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const isSplash = selector => /\.(state-)?splash/.test(selector);
  const animated = rules(css).filter(r => selectorsOf(r).some(isSplash) && /animation\s*:/.test(r.body));
  assert.ok(animated.length >= 1, 'the logo animates');
  for (const r of animated) {
    if (/animation\s*:\s*none/.test(r.body)) assert.match(r.media, /prefers-reduced-motion:\s*reduce/, 'a disabled animation sits in the reduce block');
    else assert.match(r.media, /prefers-reduced-motion:\s*no-preference/, 'a splash animation outside a no-preference block would run under reduced motion');
  }
  assert.ok(animated.some(r => /prefers-reduced-motion:\s*reduce/.test(r.media) && /animation\s*:\s*none/.test(r.body)), 'the reduce block disables it');
  assert.ok(animated.some(r => /prefers-reduced-motion:\s*no-preference/.test(r.media)), 'the motion is declared under no-preference');
  const motion = animated.find(r => /prefers-reduced-motion:\s*no-preference/.test(r.media));
  assert.match(decl(motion.body, 'animation'), /^splashPulse\b/, 'the declared animation is the pulse');
  const frames = /@keyframes splashPulse\s*\{([\s\S]*?)\n\}/.exec(css);
  assert.ok(frames, 'the keyframes it names exist');
  const props = [...frames[1].matchAll(/([a-z-]+)\s*:/g)].map(m => m[1]);
  assert.ok(props.length > 0 && props.every(p => p === 'transform'), 'the pulse moves only transform, so the box does not change size');
});

test('visual-states.md: the reduced-motion splash state is the default splash state with preview_motion=reduce', async () => {
  const doc = read('docs/qa/visual-states.md');
  const line = doc.split('\n').find(l => l.startsWith('splash-library-reduced-motion = '));
  assert.equal(line, 'splash-library-reduced-motion = navigate /?preview=loading&preview_layout=a&preview_motion=reduce&state=splash-library-reduced-motion#/library ;; wait .state-splash .splash-logo -> expect .state-splash .splash-logo');
});

test('no theme stylesheet changes the splash box: position, size, spacing and background come from app.css alone', () => {
  const BOX = ['position', 'inset', 'top', 'right', 'bottom', 'left', 'margin', 'padding', 'max-width', 'width', 'height', 'display', 'place-items', 'background', 'border', 'box-shadow', 'pointer-events', 'z-index'];
  const SPLASH = /\.(state|state-loading|state-splash|splash|splash-logo|splash-status)(?![\w-])/;
  for (const themeFile of ['browse.css', 'layout.css', 'other.css']) {
    for (const r of rules(read('public/assets/themes/' + themeFile).replace(/\/\*[\s\S]*?\*\//g, ''))) {
      for (const selector of r.selector.split(/,\s*/)) {
        const element = selector.trim().split(/\s+|>/).pop(); // the compound that names the element itself
        if (!SPLASH.test(element)) continue;
        for (const property of BOX) assert.equal(decl(r.body, property), undefined, themeFile + ': "' + selector + '" sets ' + property + ' on the splash or its base state');
      }
    }
  }
});

test('a boot splash left in main is replaced when the app renders, so one splash never sits over a page', async () => {
  const { createApp } = await import('../public/assets/js/app.js');
  const doc = installDom('a');
  try {
    const main = doc.createElement('main');
    const bootSplash = doc.createElement('div');
    bootSplash.setAttribute('class', 'splash');
    main.append(bootSplash);
    const headerRoot = doc.createElement('header');
    const announcer = doc.createElement('div');
    const toastRoot = doc.createElement('div');
    doc.body.append(main, headerRoot, announcer, toastRoot);
    assert.equal(all(main, n => n.hasClass('splash')).length, 1, 'the boot splash is in main before the app starts');
    const api = { get: () => new Promise(() => {}), post: () => new Promise(() => {}) };
    const app = createApp({ api, root: main, headerRoot, announcer, toastRoot, getHash: () => '#/library', setHash() {}, today: () => '2026-12-09', navigate() {}, initialLayout: 'a' });
    app.start();
    await settle();
    assert.equal(all(main, n => n.hasClass('splash')).length, 0, 'the boot splash is replaced, not kept');
    assert.equal(all(main, n => n.hasClass('state-splash')).length, 1, 'the loading splash takes its place');
  } finally { delete globalThis.document; }
});

test('a sermon whose record is still loading keeps its own skeleton: the splash is only the library loading screen', async () => {
  const { handleRequest } = await import('../src/auth/app.ts');
  const { SESSION_COOKIE } = await import('../src/auth/security.ts');
  const { fixture, ids, origin } = await import('./helpers/library-fixture.mjs');
  const { createApi } = await import('../public/assets/js/api.js');
  const { createApp } = await import('../public/assets/js/app.js');
  const f = await fixture();
  try {
    const sermonPath = '/api/workspaces/' + ids.w1 + '/sermons/' + ids.sermon1;
    const api = createApi({ fetchImpl: async (path, init) => {
      if (init.method === 'GET' && path === sermonPath) return new Promise(() => {}); // the sermon record never arrives
      return handleRequest(new Request(origin + path, { method: init.method, headers: { ...init.headers, cookie: SESSION_COOKIE + '=' + f.tokens.owner }, body: init.body }), f.env);
    } });
    const doc = installDom('a');
    const main = doc.createElement('main');
    const headerRoot = doc.createElement('header');
    const announcer = doc.createElement('div');
    const toastRoot = doc.createElement('div');
    doc.body.append(main, headerRoot, announcer, toastRoot);
    const app = createApp({ api, root: main, headerRoot, announcer, toastRoot, getHash: () => '#/sermons/' + ids.sermon1, setHash() {}, today: () => '2026-12-09', navigate() {}, initialLayout: 'a' });
    await app.start();
    await settle();
    assert.equal(all(main, n => n.hasClass('state-splash') || n.hasClass('splash-logo')).length, 0, 'no splash while the sermon record loads');
    assert.ok(all(main, n => n.hasClass('skeleton-list') || n.hasClass('skeleton-card')).length > 0, 'the sermon loading state keeps its skeleton');
    assert.equal(textOf(main), 'Loading sermon…');
  } finally { f.db.close(); delete globalThis.document; }
});

test('visual-states.md: every library loading state expects the splash, and no description calls it a skeleton', async () => {
  const doc = read('docs/qa/visual-states.md');
  const lines = doc.split('\n');
  const libraryLoading = lines.filter(l => /^loading-[\w-]*library = /.test(l));
  assert.ok(libraryLoading.length >= 3, 'the three library loading states are listed');
  for (const line of libraryLoading) assert.match(line, /-> expect \.splash-logo$/, line.split(' = ')[0] + ' expects the splash');
  for (const line of lines.filter(l => /loading-(side-rail|top-bar|original)-library/.test(l) && !/^loading-[\w-]*library = /.test(l))) {
    assert.doesNotMatch(line, /skeleton/i, 'a library loading row describes the splash, not skeleton rows: ' + line.slice(0, 60));
  }
});
