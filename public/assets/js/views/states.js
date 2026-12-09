// The four non-happy-path screens every view shares: loading, empty, error and access denied.
import { h } from '../dom.js';
import { emptyBooksArt, isThemed } from './covers.js';

// Not a live region (QA12): a status node inserted with its text is not reliably announced, so the app
// announces the label through the persistent #announcer when the loading screen first appears.
// `title` is the heading of the page being loaded (Library, Locations). Every layout keeps it on screen above the loading
// rows, so the page does not lose its header while the data arrives. It carries no id, so focus is not pulled to it.
const loadingHeading = title => h('header', { class: 'page-head' }, h('div', { class: 'page-head-left' },
  h('div', { class: 'page-head-copy' }, h('h1', { class: 'page-title' }, title))));

export function loadingState(label = 'Loading…', title = null, { splash = false } = {}) {
  if (splash) return splashState(label, title);
  if (isThemed()) {
    const rows = h('section', { class: 'state state-loading skeleton-list edge-list-mobile', 'aria-busy': 'true' },
      h('p', { class: 'sr-only' }, label),
      ...Array.from({ length: 6 }, () => h('div', { class: 'skeleton-row', 'aria-hidden': 'true' },
        h('div', { class: 'skel-stack' },
          h('div', { class: 'skel-bar skel-title' }),
          h('div', { class: 'skel-bar skel-sub' })),
        h('div', { class: 'skel-bar skel-meta' }),
        h('div', { class: 'skel-bar skel-meta' }))));
    if (!title) return rows;
    return h('div', { class: 'browse-page loading-page' }, loadingHeading(title), rows);
  }
  const screen = h('section', { class: 'state state-loading', 'aria-busy': 'true' },
    h('p', { class: 'sr-only' }, label),
    h('div', { class: 'skeleton-grid', 'aria-hidden': 'true' },
      ...Array.from({ length: 8 }, () => h('div', { class: 'skeleton-card' }))));
  if (!title) return screen;
  return h('div', { class: 'loading-page' }, loadingHeading(title), screen);
}

// The library and boot loading state: the logo centred on the viewport in place of the skeleton. It is the same box as
// the boot HTML's .splash (index.html), so the logo does not move when the app replaces the boot screen. A heading keeps
// its place above it, as on the other loading pages. The section has no role (QA12). The role=status region inside it
// holds the visually hidden label and the logo (F4). #announcer also sets the label once, so a screen reader may read it
// from both (T10.md, C11).
function splashState(label, title) {
  const screen = h('section', { class: 'state state-loading state-splash', 'aria-busy': 'true' },
    h('div', { class: 'splash-status', role: 'status' },
      h('p', { class: 'sr-only' }, label),
      h('img', { class: 'splash-logo', src: '/assets/icon.svg', alt: '', width: 64, height: 64 })));
  if (!title) return screen;
  return h('div', { class: isThemed() ? 'browse-page loading-page' : 'loading-page' }, loadingHeading(title), screen);
}

function stateBox(kind, { title, body, actions = [], role }) {
  if (isThemed()) {
    const isError = kind === 'error';
    return h('section', { class: `state state-${kind} state-panel${isError ? ' state-panel-error' : ''}`, role },
      !isError ? emptyBooksArt() : null,
      h('h2', { class: 'section-heading' }, title),
      body ? h('p', { class: isError ? 'body-copy' : 'body-copy muted' }, body) : null,
      actions.length ? h('div', { class: 'state-actions' }, ...actions) : null);
  }
  return h('section', { class: `state state-${kind}`, role },
    h('div', { class: 'state-mark', 'aria-hidden': 'true' }, kind === 'empty' ? h('img', { src: '/assets/icon.svg', alt: '', width: 30, height: 30 }) : kind === 'denied' ? '◌' : '!'),
    h('h2', null, title),
    body ? h('p', null, body) : null,
    actions.length ? h('div', { class: 'state-actions' }, ...actions) : null);
}

export const emptyState = options => stateBox('empty', { ...options, role: 'status' });
export const errorState = options => stateBox('error', { ...options, role: 'alert' });
export const deniedState = options => stateBox('denied', { ...options, role: 'alert' });
