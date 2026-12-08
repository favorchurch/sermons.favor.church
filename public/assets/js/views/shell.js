// Persistent app navigation: icon-only Library, Search, Locations, and Settings controls
// across Side rail (layout a), Top bar (layout c), and Original, collapsing to a compact
// icon top bar on phones. No Calendar item anywhere.
import { h, uid } from '../dom.js';
import { ROLE_LABELS } from '../permissions.js';
import { LIBRARY_HREF, LOCATIONS_HREF, SEARCH_HREF, SETTINGS_HREF, hrefFor, libraryHref, locationHref } from '../router.js';
import { NO_LOCATION_ID } from '../locations-model.js';
import { lineIcon } from './covers.js';
import { applyRail, readRail, saveRail } from '../rail.js';
import { setTip, withTip } from '../tooltip.js';

const NAV = [
  ['library', 'Library', LIBRARY_HREF, 'library'],
  ['search', 'Search', SEARCH_HREF, 'search'],
  ['locations', 'Locations', LOCATIONS_HREF, 'pin'],
  ['settings', 'Settings', SETTINGS_HREF, 'settings']
];

function navActiveKey(route) {
  if (!route) return 'library';
  return ['library', 'location', 'sermon'].includes(route.name) ? 'library' : route.name;
}

function iconNav(route, className = 'theme-nav', extra = null, id = null) {
  const active = navActiveKey(route);
  return h('nav', { class: className, id, 'aria-label': 'Main' },
    ...NAV.map(([key, label, target, icon]) => withTip(h('a', {
      class: 'nav-icon-link',
      href: target,
      'data-nav': key,
      'aria-label': label,
      'aria-current': key === active ? 'page' : null
    },
    lineIcon(icon, 20),
    // Hidden from view while the rail is collapsed, shown beside the icon once it is expanded.
    h('span', { class: 'nav-label' }, label)), label)),
    extra);
}

/** Expand or collapse the side rail. A real button with a state, so the keyboard and a screen reader get the same control. */
function railToggle(navId, layoutSwitch = null) {
  const button = withTip(h('button', { type: 'button', class: 'nav-icon-btn rail-toggle', 'data-action': 'toggle-rail', 'aria-controls': navId }), '');
  const show = state => {
    const expanded = state === 'expanded';
    const label = expanded ? 'Collapse navigation' : 'Expand navigation';
    button.setAttribute('aria-expanded', String(expanded));
    // The top-bar layout switch is only offered while the rail is collapsed: hidden from view and from assistive tech when expanded.
    if (layoutSwitch) {
      if (expanded) {
        // Do not leave focus on a control that is about to disappear: it moves to the toggle.
        const hadFocus = globalThis.document?.activeElement === layoutSwitch;
        layoutSwitch.setAttribute('hidden', '');
        if (hadFocus) button.focus();
      } else layoutSwitch.removeAttribute('hidden');
    }
    button.setAttribute('aria-label', label);
    setTip(button, label);
    button.replaceChildren(lineIcon(expanded ? 'panelLeftClose' : 'panelLeftOpen', 20), h('span', { class: 'nav-label' }, expanded ? 'Collapse' : 'Expand'));
  };
  button.addEventListener('click', () => {
    const next = readRail() === 'expanded' ? 'collapsed' : 'expanded';
    saveRail(next);
    // Only a person's own toggle animates the rail: a stored choice applied at start-up must not slide in over the page.
    document.documentElement.setAttribute('data-rail-motion', '');
    applyRail(next);
    show(next);
  });
  show(readRail());
  return button;
}

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function createMenuCoordinator() {
  let closeCurrent = null;
  return {
    open(closeFn, container) {
      if (closeCurrent && closeCurrent !== closeFn) closeCurrent();
      closeCurrent = closeFn;
      const onPointerDown = event => {
        if (container.isConnected === false) { cleanup(); return; }
        if (!container.contains?.(event.target)) {
          cleanup();
          closeFn();
        }
      };
      const onKeyDown = event => {
        if (container.isConnected === false) { cleanup(); return; }
        if (event.key === 'Escape') {
          event.preventDefault();
          cleanup();
          closeFn(true);
        }
      };
      const cleanup = () => {
        if (closeCurrent === closeFn) closeCurrent = null;
        document.removeEventListener?.('pointerdown', onPointerDown);
        document.removeEventListener?.('keydown', onKeyDown);
      };
      document.addEventListener?.('pointerdown', onPointerDown);
      document.addEventListener?.('keydown', onKeyDown);
      return cleanup;
    }
  };
}

function workspaceListItems(ctx, afterPick) {
  const { state } = ctx;
  return [
    ...state.workspaces.map(w => h('li', null, h('button', {
      type: 'button',
      'aria-pressed': String(w.id === state.workspaceId),
      onclick: () => { afterPick(); ctx.switchWorkspace(w.id); }
    }, w.name, h('span', { class: 'muted' }, ` · ${ROLE_LABELS[w.role] || w.role}`)))),
    h('li', { class: 'menu-new' }, h('button', {
      type: 'button', 'data-action': 'new-workspace',
      onclick: () => { afterPick(); ctx.newWorkspace(); }
    }, 'New workspace'))
  ];
}

function workspaceSwitcher(ctx, current, { className = 'switcher', themed = false, menus = null } = {}) {
  const { state } = ctx;
  if (!state.account || !current) return null;
  const menuId = uid('workspace-menu');
  let menu;
  let toggle;
  let container;
  let cleanup = null;
  const setOpen = (open, restoreFocus = false) => {
    if (open) {
      menu.removeAttribute('hidden');
      toggle.setAttribute('aria-expanded', 'true');
      if (menus) cleanup = menus.open(focusToggle => setOpen(false, focusToggle), container);
    } else {
      cleanup?.();
      cleanup = null;
      menu.setAttribute('hidden', '');
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus) toggle.focus();
    }
  };
  menu = h('ul', { class: 'menu', id: menuId, hidden: true },
    ...workspaceListItems(ctx, () => { setOpen(false); toggle.focus(); }));
  toggle = themed
    ? h('button', {
      type: 'button', class: 'btn btn-quiet workspace-toggle', 'data-test': 'workspace-switcher',
      'aria-expanded': 'false', 'aria-controls': menuId,
      onclick: () => setOpen(menu.hasAttribute('hidden'))
    },
    h('span', { class: 'workspace-toggle-text' },
      h('span', { class: 'workspace-toggle-name' }, current.name),
      h('span', { class: 'workspace-toggle-role' }, ROLE_LABELS[current.role] || current.role)),
    h('span', { class: 'workspace-chevron', 'aria-hidden': 'true' }, '▾'))
    : h('button', {
      type: 'button', class: 'btn btn-quiet', 'data-test': 'workspace-switcher',
      'aria-expanded': 'false', 'aria-controls': menuId,
      onclick: () => setOpen(menu.hasAttribute('hidden'))
    }, 'Switch workspace ▾');
  container = h('div', {
    class: className,
    onkeydown: event => {
      if (event.key === 'Escape' && !menu.hasAttribute('hidden')) {
        event.preventDefault();
        setOpen(false, true);
      }
    }
  }, toggle, menu);
  return container;
}

function layoutToggle(ctx, placement, { options = [['a', 'Side rail'], ['c', 'Top bar']], label = 'Quick layout switch', attr = 'data-quick-layout', source = 'header', onPick = null } = {}) {
  return h('div', { class: `theme-layout-toggle ${placement}`, role: 'group', 'aria-label': label },
    h('span', { class: 'theme-layout-caption' }, 'Layout'),
    h('div', { class: 'theme-layout-buttons' },
      ...options.map(([value, text]) => h('button', {
        type: 'button', [attr]: value, 'aria-pressed': String(ctx.state.layout === value),
        disabled: Boolean(ctx.state.layoutSaving),
        'aria-label': text,
        onclick: () => { onPick?.(); ctx.changeLayout(value, source); }
      }, text))));
}

function quickLayoutIconButton(ctx) {
  const next = ctx.state.layout === 'a' ? 'c' : 'a';
  const label = next === 'c' ? 'Switch to top bar navigation' : 'Switch to side rail navigation';
  return withTip(h('button', {
    type: 'button',
    class: 'nav-icon-btn',
    'data-quick-layout': next,
    'aria-label': label,
    disabled: Boolean(ctx.state.layoutSaving),
    onclick: () => ctx.changeLayout(next, 'header')
  }, lineIcon(next === 'c' ? 'top' : 'rail', 20)), label);
}

function personBlock(state, current, extraClass = '') {
  const detail = state.account?.email_normalized || (current ? ROLE_LABELS[current.role] || current.role : null);
  return h('div', { class: extraClass ? `theme-person ${extraClass}` : 'theme-person' },
    h('span', { class: 'theme-person-name' }, state.account.display_name),
    detail ? h('span', { class: 'theme-person-role' }, detail) : null);
}

function accountMenu(ctx, current, { menus = null, includeWorkspaces = false } = {}) {
  const { state } = ctx;
  const menuId = uid('account-menu');
  let menu;
  let toggle;
  let container;
  let cleanup = null;
  const setOpen = (open, restoreFocus = false) => {
    if (open) {
      menu.removeAttribute('hidden');
      toggle.setAttribute('aria-expanded', 'true');
      if (menus) cleanup = menus.open(focusToggle => setOpen(false, focusToggle), container);
    } else {
      cleanup?.();
      cleanup = null;
      menu.setAttribute('hidden', '');
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus) toggle.focus();
    }
  };
  const person = personBlock(state, current, 'theme-mobile-person');
  const workspaceSection = includeWorkspaces && current
    ? h('div', { class: 'theme-menu-section' },
      h('span', { class: 'theme-layout-caption' }, 'Workspace'),
      h('ul', { class: 'menu-inline' }, ...workspaceListItems(ctx, () => { setOpen(false); toggle.focus(); })))
    : null;
  const mobileLayout = layoutToggle(ctx, 'mobile', {
    options: [['a', 'Side rail'], ['c', 'Top bar'], ['original', 'Original']],
    label: 'Layout switch',
    attr: 'data-mobile-layout',
    source: 'mobile-menu',
    onPick: () => setOpen(false, true)
  });
  const signout = h('button', {
    type: 'button', class: 'theme-signout theme-mobile-signout',
    onclick: () => { setOpen(false, true); ctx.signOut(); }
  }, 'Sign out');
  menu = h('div', { class: 'theme-mobile-menu', id: menuId, hidden: true }, person, workspaceSection, mobileLayout, signout);
  const label = `${state.account.display_name || 'Account'} menu`;
  toggle = h('button', {
    type: 'button',
    class: 'theme-avatar-btn',
    'data-test': 'account-menu',
    'aria-label': label,
    title: label,
    'aria-expanded': 'false',
    'aria-controls': menuId,
    onclick: () => setOpen(menu.hasAttribute('hidden'))
  }, h('span', { 'aria-hidden': 'true' }, initialsOf(state.account.display_name)));
  container = h('div', {
    class: 'theme-more',
    onkeydown: event => {
      if (event.key === 'Escape' && !menu.hasAttribute('hidden')) {
        event.preventDefault();
        setOpen(false, true);
      }
    }
  }, toggle, menu);
  return container;
}

function originalHeader(ctx, current) {
  const { state } = ctx;
  const authenticated = Boolean(state.account) && state.phase !== 'signedout';
  const brand = h('a', { class: 'brand', href: LIBRARY_HREF, 'aria-label': 'Sermon Bank, Library', title: 'Sermon Bank' },
    h('img', { class: 'brand-mark', src: '/assets/icon.svg', alt: '', width: 34, height: 34 }),
    h('div', { class: 'brand-text' },
      h('span', { class: 'brand-name' }, 'Sermon Bank'),
      authenticated && current ? h('span', { class: 'brand-workspace' }, current.name) : null));
  const signedIn = Boolean(authenticated && current);
  return h('div', { class: 'header-inner' },
    brand,
    signedIn ? iconNav(ctx.route, 'main-nav') : null,
    h('div', { class: 'header-right' },
      signedIn ? workspaceSwitcher(ctx, current) : null,
      authenticated ? h('span', { class: 'who' }, state.account.display_name, current ? h('span', { class: 'pill' }, ROLE_LABELS[current.role] || current.role) : null) : null,
      authenticated ? h('button', { type: 'button', class: 'btn btn-quiet', onclick: ctx.signOut }, 'Sign out') : null));
}

export function header(ctx) {
  const { state } = ctx;
  const current = state.workspaces.find(w => w.id === state.workspaceId);
  if (!['a', 'c'].includes(state.layout)) return originalHeader(ctx, current);

  const authenticated = Boolean(state.account) && state.phase !== 'signedout';
  const signedIn = Boolean(authenticated && current);
  const brand = h('a', { class: 'theme-brand', href: LIBRARY_HREF, 'aria-label': 'Sermon Bank, Library', title: 'Sermon Bank' },
    h('img', { class: 'theme-book-mark', src: '/assets/icon.svg', alt: '', width: 34, height: 34 }));
  const menus = createMenuCoordinator();
  const quickToggle = authenticated ? quickLayoutIconButton(ctx) : null;

  if (state.layout === 'a') {
    const account = authenticated ? accountMenu(ctx, current, { menus, includeWorkspaces: signedIn }) : null;
    const navId = uid('main-nav');
    applyRail(readRail());
    return h('aside', { class: authenticated ? 'theme-shell theme-rail has-mobile-menu' : 'theme-shell theme-rail', 'aria-label': 'Workspace navigation' },
      brand,
      signedIn ? iconNav(ctx.route, 'theme-nav', null, navId) : null,
      // The expand and collapse toggle is pinned to the bottom of the rail, below the items, in every rail state.
      authenticated ? h('div', { class: 'theme-rail-footer' },
        h('div', { class: 'rail-controls' }, signedIn ? railToggle(navId, quickToggle) : null, quickToggle),
        account) : null);
  }

  const switcher = signedIn ? workspaceSwitcher(ctx, current, { className: 'theme-switcher', themed: true, menus }) : null;
  const account = authenticated ? accountMenu(ctx, current, { menus, includeWorkspaces: signedIn }) : null;
  return h('div', { class: 'theme-shell theme-topbar' },
    brand,
    signedIn ? iconNav(ctx.route, 'theme-nav') : null,
    h('div', { class: 'theme-topbar-right' }, switcher, quickToggle, account));
}

function workspaceLocationName(state, locId) {
  if (!locId) return null;
  if (locId === NO_LOCATION_ID) return 'No location';
  return (state.places || []).find(p => p.id === locId)?.display_name || null;
}

const sharedMenus = createMenuCoordinator();

/** Compact single-row workspace title & breadcrumb bar shown at top of main content (layouts A and C). */
export function workspaceBar(ctx) {
  const { state, route } = ctx;
  const current = state.workspaces.find(w => w.id === state.workspaceId);
  if (!state.account || !current || !['a', 'c'].includes(state.layout)) return null;
  const menus = sharedMenus;
  const roleLabel = ROLE_LABELS[current.role] || current.role;
  const libHref = libraryHref(state.locationFilters);
  const roleBadge = h('span', { class: 'pill workspace-role', 'data-workspace-role': '' }, roleLabel);
  const sep = () => h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, lineIcon('chevronRight', 14));

  let identity;
  if (route?.name === 'location') {
    const locName = workspaceLocationName(state, route.id);
    const nav = h('nav', { class: 'breadcrumb workspace-crumb-nav', 'aria-label': 'Breadcrumb' },
      lineIcon('book', 16),
      h('a', { class: 'crumb-link workspace-crumb', href: libHref }, current.name),
      locName ? [sep(), h('span', { class: 'crumb-current', 'aria-current': 'page' }, locName)] : null);
    identity = h('div', { class: 'workspace-bar-left' }, nav, roleBadge);
  } else if (route?.name === 'sermon') {
    const locId = route.loc || null;
    const locName = workspaceLocationName(state, locId) || 'Location';
    const searchCrumb = route.from === 'search' && route.searchReturn
      ? [sep(), h('a', { class: 'crumb-link', href: hrefFor({ name: 'search', ...route.searchReturn }) }, 'Search')]
      : [];
    const locCrumb = locId
      ? [sep(), h('a', { class: 'crumb-link', href: locationHref(locId) }, locName)]
      : [];
    const nav = h('nav', { class: 'breadcrumb workspace-crumb-nav', 'aria-label': 'Breadcrumb' },
      lineIcon('book', 16),
      h('a', { class: 'crumb-link workspace-crumb', href: libHref }, current.name),
      ...searchCrumb,
      ...locCrumb,
      sep(),
      h('span', { class: 'crumb-current', 'aria-current': 'page' }, 'Sermon details'));
    identity = h('div', { class: 'workspace-bar-left' }, nav, roleBadge);
  } else {
    const titleNode = route?.name && route.name !== 'library'
      ? h('a', { class: 'crumb-link workspace-crumb', href: libHref }, current.name)
      : h('strong', null, current.name);
    identity = h('div', { class: 'workspace-bar-id' },
      lineIcon('book', 16),
      titleNode,
      roleBadge);
  }

  return h('div', { class: 'workspace-bar' },
    identity,
    workspaceSwitcher(ctx, current, { className: 'workspace-bar-switcher theme-switcher', themed: true, menus }));
}
