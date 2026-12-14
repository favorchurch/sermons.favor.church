// Cover art: illustrated covers for locations and sermons, thumbnail frames, and SVG line icons.
// All art is decorative (aria-hidden) and built via DOM nodes (never innerHTML) so it stays strict-CSP safe.
import { h } from '../dom.js';
import { coverFor } from '../covers.js';
import { locationCover } from '../locations-model.js';

// W3C SVG XML namespace URI (not a network URL).
const SVG_NS = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');

export function layoutOf(explicit) {
  const value = explicit || globalThis.document?.documentElement?.getAttribute?.('data-layout');
  return value === 'a' || value === 'c' ? value : 'original';
}

export const isThemed = explicit => layoutOf(explicit) !== 'original';

function svgEl(tag, attrs = {}, ...children) {
  const el = typeof document.createElementNS === 'function'
    ? document.createElementNS(SVG_NS, tag)
    : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  }
  for (const child of children.flat(Infinity)) {
    if (child) el.append(child);
  }
  return el;
}

const LINE_ICONS = {
  // Books on a shelf (Rico 12-07 pick L1, replacing four boxes).
  library: [
    ['rect', { x: '4', y: '5', width: '4', height: '14', rx: '1' }],
    ['rect', { x: '9.5', y: '3.5', width: '4', height: '15.5', rx: '1' }],
    ['path', { d: 'm15.5 6.2 3.6-1 3 12.6-3.6 1z' }],
    ['path', { d: 'M3 21h18' }]
  ],
  pin: [
    ['path', { d: 'M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z' }],
    ['circle', { cx: '12', cy: '10', r: '2.5' }]
  ],
  church: [
    ['path', { d: 'M12 2v5' }],
    ['path', { d: 'M9 4h6' }],
    ['path', { d: 'M12 7l7 6v8H5v-8l7-6Z' }],
    ['path', { d: 'M9 21v-5h6v5' }],
    ['path', { d: 'M2 21h20' }]
  ],
  settings: [
    ['circle', { cx: '12', cy: '12', r: '3' }],
    ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z' }]
  ],
  book: [
    ['rect', { x: '5', y: '3', width: '14', height: '18', rx: '2' }],
    ['path', { d: 'M5 17h14' }],
    ['path', { d: 'M9 7h6' }]
  ],
  file: [
    ['path', { d: 'M6 3h8l5 5v13H6Z' }],
    ['path', { d: 'M14 3v6h5' }],
    ['path', { d: 'M9 14h7' }],
    ['path', { d: 'M9 17h5' }]
  ],
  plus: [
    ['path', { d: 'M12 5v14' }],
    ['path', { d: 'M5 12h14' }]
  ],
  search: [
    ['circle', { cx: '11', cy: '11', r: '7' }],
    ['path', { d: 'm20 20-3.5-3.5' }]
  ],
  // Search list: the nav Search item (Rico 12-07 pick S2). Search fields keep the plain magnifier.
  searchList: [
    ['path', { d: 'M3 6h9' }],
    ['path', { d: 'M3 12h6' }],
    ['path', { d: 'M3 18h6' }],
    ['circle', { cx: '16', cy: '13', r: '4' }],
    ['path', { d: 'm21 18-2.2-2.2' }]
  ],
  // All Sermons: a bulleted index of every sermon.
  allSermons: [
    ['circle', { cx: '4.5', cy: '6', r: '1.2' }],
    ['circle', { cx: '4.5', cy: '12', r: '1.2' }],
    ['circle', { cx: '4.5', cy: '18', r: '1.2' }],
    ['path', { d: 'M9 6h11' }],
    ['path', { d: 'M9 12h11' }],
    ['path', { d: 'M9 18h11' }]
  ],
  panelLeftOpen: [
    ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }],
    ['path', { d: 'M9 3v18' }],
    ['path', { d: 'm14 9 3 3-3 3' }]
  ],
  panelLeftClose: [
    ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }],
    ['path', { d: 'M9 3v18' }],
    ['path', { d: 'm16 15-3-3 3-3' }]
  ],
  // All Sermons: Timeline (a rail with three dated stops), and the two directions of the list's sort.
  timeline: [
    ['path', { d: 'M6 4v16' }],
    ['circle', { cx: '6', cy: '7', r: '1.6' }],
    ['circle', { cx: '6', cy: '12', r: '1.6' }],
    ['circle', { cx: '6', cy: '17', r: '1.6' }],
    ['path', { d: 'M11 7h9' }],
    ['path', { d: 'M11 12h9' }],
    ['path', { d: 'M11 17h6' }]
  ],
  arrowUp: [
    ['path', { d: 'M12 19V5' }],
    ['path', { d: 'm5 12 7-7 7 7' }]
  ],
  arrowDown: [
    ['path', { d: 'M12 5v14' }],
    ['path', { d: 'm19 12-7 7-7-7' }]
  ],
  chevronLeft: [
    ['path', { d: 'm15 18-6-6 6-6' }]
  ],
  chevronRight: [
    ['path', { d: 'm9 18 6-6-6-6' }]
  ],
  arrowLeft: [
    ['path', { d: 'M19 12H5' }],
    ['path', { d: 'm12 19-7-7 7-7' }]
  ],
  external: [
    ['path', { d: 'M14 4h6v6' }],
    ['path', { d: 'M10 14 20 4' }],
    ['path', { d: 'M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5' }]
  ],
  edit: [
    ['path', { d: 'M12 20h9' }],
    ['path', { d: 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z' }]
  ],
  merge: [
    ['circle', { cx: '6', cy: '5', r: '2' }],
    ['circle', { cx: '18', cy: '17', r: '2' }],
    ['path', { d: 'M6 7v4a4 4 0 0 0 4 4h6' }],
    ['path', { d: 'M6 7v12' }]
  ],
  archive: [
    ['rect', { x: '3', y: '4', width: '18', height: '4', rx: '1' }],
    ['path', { d: 'M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8' }],
    ['path', { d: 'M10 12h4' }]
  ],
  sliders: [
    ['path', { d: 'M4 7h16' }],
    ['path', { d: 'M4 17h16' }],
    ['circle', { cx: '9', cy: '7', r: '2.6' }],
    ['circle', { cx: '15', cy: '17', r: '2.6' }]
  ],
  close: [
    ['path', { d: 'm6 6 12 12' }],
    ['path', { d: 'M18 6 6 18' }]
  ],
  rows: [
    ['path', { d: 'M4 6h16' }],
    ['path', { d: 'M4 12h16' }],
    ['path', { d: 'M4 18h16' }]
  ],
  table: [
    ['rect', { x: '3', y: '4', width: '18', height: '16', rx: '2' }],
    ['path', { d: 'M3 10h18' }],
    ['path', { d: 'M9 4v16' }]
  ],
  covers: [
    ['rect', { x: '3', y: '4', width: '7', height: '7', rx: '1' }],
    ['rect', { x: '14', y: '4', width: '7', height: '7', rx: '1' }],
    ['rect', { x: '3', y: '14', width: '7', height: '7', rx: '1' }],
    ['rect', { x: '14', y: '14', width: '7', height: '7', rx: '1' }]
  ],
  upload: [
    ['path', { d: 'M12 15V4' }],
    ['path', { d: 'm7 9 5-5 5 5' }],
    ['path', { d: 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2' }]
  ],
  link: [
    ['path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }],
    ['path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }]
  ],
  drive: [
    ['path', { d: 'M14.5 4h-5L3 15l2.5 4h13L21 15l-6.5-11Z' }],
    ['path', { d: 'M3 15h18' }],
    ['path', { d: 'm9.5 4 6 11' }]
  ],
  chevronDown: [
    ['path', { d: 'm6 9 6 6 6-6' }]
  ],
  chevronUp: [
    ['path', { d: 'm6 15 6-6 6 6' }]
  ],
  // Location history: the resting mark on a sortable Table heading, and the phone sort button (one arrow up, one down).
  sortBoth: [
    ['path', { d: 'm8 9 4-4 4 4' }],
    ['path', { d: 'm8 15 4 4 4-4' }]
  ],
  sort: [
    ['path', { d: 'M7 4v16' }],
    ['path', { d: 'm3 8 4-4 4 4' }],
    ['path', { d: 'M17 20V4' }],
    ['path', { d: 'm13 16 4 4 4-4' }]
  ],
  close: [
    ['path', { d: 'M18 6 6 18' }],
    ['path', { d: 'm6 6 12 12' }]
  ]
};

export function lineIcon(name, size = 18) {
  const shapes = LINE_ICONS[name] || [];
  return svgEl('svg', {
    class: 'ic',
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  }, ...shapes.map(([tag, attrs]) => svgEl(tag, attrs)));
}

/** Exact Sermon Bank book mark (three shelf spines + brass ribbon). */
export function brandMarkArt(size = 40) {
  return svgEl('svg', {
    class: 'brand-mark',
    width: size,
    height: size,
    viewBox: '0 0 32 32',
    'aria-hidden': 'true'
  },
  svgEl('rect', { width: '32', height: '32', rx: '7', fill: 'var(--theme-accent)' }),
  svgEl('rect', { x: '6.5', y: '9', width: '4.6', height: '15', rx: '1', fill: '#eef4ea' }),
  svgEl('rect', { x: '12.4', y: '6.5', width: '4.6', height: '17.5', rx: '1', fill: '#cfe0cc' }),
  svgEl('rect', { x: '18.6', y: '9.4', width: '4.6', height: '15', rx: '1', transform: 'rotate(14 20.9 24)', fill: '#eef4ea' }),
  svgEl('path', { d: 'M13.6 6.5h2.2v6.4l-1.1-1-1.1 1z', fill: 'var(--book-ribbon)' }),
  svgEl('rect', { x: '5', y: '24', width: '22', height: '2.4', rx: '1.2', fill: 'var(--book-shelf)' }));
}

/** Calm open-book & shelf illustration for empty states in layouts A and C. */
export function emptyBooksArt() {
  return svgEl('svg', {
    class: 'empty-books-art',
    width: '76',
    height: '52',
    viewBox: '0 0 76 52',
    'aria-hidden': 'true'
  },
  svgEl('path', { d: 'M12 14c0-2.2 1.8-4 4-4h18c2.2 0 4 1.8 4 4v26c0-1.6-1.4-3-3-3H14a2 2 0 0 1-2-2V14z', fill: 'var(--theme-active)', stroke: 'var(--theme-accent)', 'stroke-width': '1.5' }),
  svgEl('path', { d: 'M64 14c0-2.2-1.8-4-4-4H42c-2.2 0-4 1.8-4 4v26c0-1.6 1.4-3 3-3h21a2 2 0 0 0 2-2V14z', fill: 'var(--theme-paper)', stroke: 'var(--theme-accent)', 'stroke-width': '1.5' }),
  svgEl('path', { d: 'M46 10h4v12l-2-1.8-2 1.8z', fill: 'var(--book-ribbon)' }),
  svgEl('path', { d: 'M18 19h12M18 24h10M18 29h8', stroke: 'var(--theme-accent)', 'stroke-width': '1.4', 'stroke-linecap': 'round', opacity: '.55' }),
  svgEl('path', { d: 'M46 25h11M46 30h9', stroke: 'var(--theme-muted)', 'stroke-width': '1.4', 'stroke-linecap': 'round', opacity: '.45' }),
  svgEl('rect', { x: '6', y: '43', width: '64', height: '3.5', rx: '1.75', fill: 'var(--book-clay-bg)' }));
}

const MINI_PALETTES = [
  ['var(--book-moss-bg)', 'var(--book-moss-fg)'],
  ['var(--book-night-bg)', 'var(--book-night-fg)'],
  ['var(--book-pine-bg)', 'var(--book-pine-fg)'],
  ['var(--book-clay-bg)', 'var(--book-clay-fg)'],
  ['var(--book-sage-bg)', 'var(--book-sage-fg)'],
  ['var(--book-linen-bg)', 'var(--book-linen-fg)']
];

/** Tactile mini book cover for Sermon Detail header in layouts A and C. */
export function miniBookCover(swatchIndex) {
  const idx = Math.abs(Number(swatchIndex) || 0);
  const [bg, fg] = MINI_PALETTES[idx % MINI_PALETTES.length];
  const motifShapes = idx % 3 === 0
    ? [
      svgEl('circle', { cx: '42', cy: '48', r: '18', stroke: fg, 'stroke-width': '1.1', fill: 'none', opacity: '.32' }),
      svgEl('circle', { cx: '42', cy: '48', r: '11', stroke: fg, 'stroke-width': '1.1', fill: 'none', opacity: '.32' })
    ]
    : idx % 3 === 1
      ? [
        svgEl('path', { d: 'M8 58 Q 22 40 36 58 T 56 54', stroke: fg, 'stroke-width': '1.2', fill: 'none', opacity: '.35' }),
        svgEl('path', { d: 'M14 64 Q 28 48 44 64', stroke: fg, 'stroke-width': '1.2', fill: 'none', opacity: '.28' })
      ]
      : [
        svgEl('path', { d: 'M14 26h28M14 33h20M14 40h24', stroke: fg, 'stroke-width': '1.3', 'stroke-linecap': 'round', opacity: '.36' })
      ];
  return svgEl('svg', {
    class: 'detail-book-thumb',
    width: '54',
    height: '72',
    viewBox: '0 0 54 72',
    'aria-hidden': 'true'
  },
  svgEl('rect', { x: '1', y: '1', width: '52', height: '70', rx: '5', fill: bg }),
  svgEl('rect', { x: '1', y: '1', width: '6', height: '70', rx: '2', fill: '#000', opacity: '.12' }),
  svgEl('line', { x1: '7', y1: '15', x2: '53', y2: '15', stroke: fg, 'stroke-width': '.9', opacity: '.3' }),
  svgEl('path', { d: 'M14 1h5v11l-2.5-2-2.5 2z', fill: 'var(--book-ribbon)' }),
  ...motifShapes,
  svgEl('rect', { x: '49', y: '1', width: '4', height: '70', rx: '1', fill: '#fff', opacity: '.2' }));
}

export function coverArt(sermon) {
  const cover = coverFor(sermon);
  const first = sermon.scripture_references?.[0];
  return h('div', { class: `bookcover cover-${cover.palette} motif-${cover.motif}`, 'aria-hidden': 'true' },
    h('span', { class: 'cover-line' }),
    h('span', { class: 'cover-art' }, h('i'), h('i'), h('i')),
    h('span', { class: 'cover-edge' }),
    h('span', { class: 'cover-index' }, first ? first.toUpperCase() : null),
    h('span', { class: 'cover-series' }, sermon.series_name || sermon.title));
}

/**
 * Location thumbnail URL when the place has a stored thumbnail, or null. The URL is keyed by `thumbnail_version`, which the
 * server bumps on every upload, so the browser keeps a thumbnail for as long as it is the current one and asks again when it changes.
 */
export function thumbnailSrc(place, client) {
  if (!place || place.isFallback || !place.has_thumbnail || !client?.placeThumbnailHref) return null;
  return client.placeThumbnailHref(place.id, place.thumbnail_version ?? place.updated_at ?? '');
}

/** Size attributes for the photo inside a card cover and a mini thumbnail. CSS sets the real box; these fix the aspect ratio before the bytes arrive. */
const COVER_IMG_SIZE = { width: 390, height: 155 };
const MINI_IMG_SIZE = { sm: { width: 43, height: 45 }, lg: { width: 63, height: 62 } };

/**
 * Loading attributes for a thumbnail `<img>`. Photos in the first row (`priority`) are fetched at once and ahead of other
 * images. The rest wait until they are near the screen and decode off the main thread.
 */
function photoLoading(priority) {
  return priority
    ? { loading: 'eager', fetchpriority: 'high', decoding: 'async' }
    : { loading: 'lazy', decoding: 'async' };
}

/**
 * Illustrated cover or uploaded photo for a location card.
 * `placeNode` (the city and country line) sits inside the cover area, over the art. The location name is the card's headline below the cover.
 * `priority` marks a first-row card: its photo loads eagerly at high priority. An illustrated cover is markup only and makes no request.
 */
export function locationCoverArt(place, client, placeNode = null, { priority = false } = {}) {
  const { palette, motif } = locationCover(place);
  const src = thumbnailSrc(place, client);
  const icon = place?.isFallback ? 'pin' : 'church';
  if (src) {
    return h('div', { class: 'bookcover location-cover has-photo' },
      h('img', { class: 'location-cover-img', ...photoLoading(priority), ...COVER_IMG_SIZE, src, alt: '' }),
      h('span', { class: 'location-cover-scrim', 'aria-hidden': 'true' }),
      h('span', { class: 'location-cover-icon', 'aria-hidden': 'true' }, lineIcon(icon, 22)),
      placeNode);
  }
  return h('div', { class: `bookcover location-cover cover-${palette} motif-${motif}` },
    h('span', { class: 'cover-line', 'aria-hidden': 'true' }),
    h('span', { class: 'cover-art', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
    h('span', { class: 'cover-edge', 'aria-hidden': 'true' }),
    h('span', { class: 'location-cover-icon', 'aria-hidden': 'true' }, lineIcon(icon, 22)),
    placeNode);
}

/** Compact square location thumbnail for quick rows, heroes and management tables. */
export function locationMiniArt(place, client, { size = 'sm', priority = false } = {}) {
  const { palette, motif } = locationCover(place);
  const src = thumbnailSrc(place, client);
  const icon = place?.isFallback ? 'pin' : 'church';
  const cls = `location-mini location-mini-${size}${src ? ' has-photo' : ` cover-${palette}`}`;
  if (src) {
    // Same treatment as the card cover: the photo under the dark scrim, so a thumbnail reads as the card does.
    return h('span', { class: cls, 'aria-hidden': 'true' },
      h('img', { class: 'location-mini-img', ...photoLoading(priority), ...MINI_IMG_SIZE[size] ?? MINI_IMG_SIZE.sm, src, alt: '' }),
      h('span', { class: 'location-cover-scrim' }));
  }
  return miniPattern(cls, motif, lineIcon(icon, size === 'lg' ? 24 : 18));
}

/** The card cover's pattern (motif art and spine edge) scaled into a mini thumbnail, with the icon on top. */
function miniPattern(cls, motif, icon) {
  return h('span', { class: `${cls} motif-${motif}`, 'aria-hidden': 'true' },
    h('span', { class: 'cover-art' }, h('i'), h('i'), h('i')),
    h('span', { class: 'cover-edge' }),
    icon);
}

/** Compact square sermon cover for location-history quick rows (36 x 38 px there, with a 16 px book). */
export function sermonMiniArt(sermon, { className = '', iconSize = 18 } = {}) {
  const cover = coverFor(sermon);
  return miniPattern(`location-mini location-mini-sm${className ? ` ${className}` : ''} cover-${cover.palette}`, cover.motif, lineIcon('book', iconSize));
}
