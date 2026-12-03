// Visible tooltip for icon-only controls, shown on hover and on keyboard focus and hidden on Escape, blur or
// mouse leave. One shared role="tooltip" element in <body>, placed with fixed coordinates, so a nav that
// scrolls sideways or clips its overflow cannot cut it off and it never widens the page.
const TIP_ID = 'nav-tooltip';
let tip = null;
let owner = null;

function tipElement() {
  if (!tip || tip.isConnected === false) {
    tip = document.createElement('div');
    tip.setAttribute('id', TIP_ID);
    tip.setAttribute('class', 'nav-tooltip');
    tip.setAttribute('role', 'tooltip');
    tip.setAttribute('hidden', '');
    document.body.append(tip);
  }
  return tip;
}

function place(el, node) {
  const rect = el.getBoundingClientRect?.();
  if (!rect) return;
  const width = globalThis.innerWidth || 0;
  // Beside the icon on the desktop side rail, below it in every top bar (and the phone layouts).
  const side = el.closest?.('.theme-rail') && width > 720 ? 'right' : 'below';
  node.setAttribute('data-side', side);
  const gap = 8;
  const w = node.offsetWidth || 0;
  const hgt = node.offsetHeight || 0;
  let left = side === 'right' ? rect.right + gap : rect.left + rect.width / 2 - w / 2;
  const top = side === 'right' ? rect.top + rect.height / 2 - hgt / 2 : rect.bottom + gap;
  left = Math.max(gap, Math.min(left, width - w - gap));
  node.style.setProperty('left', `${Math.round(left)}px`);
  node.style.setProperty('top', `${Math.round(top)}px`);
}

export function showTip(el) {
  if (owner && owner !== el) owner.removeAttribute('aria-describedby');
  const node = tipElement();
  node.textContent = el.getAttribute('data-tip') || '';
  node.removeAttribute('hidden');
  owner = el;
  el.setAttribute('aria-describedby', TIP_ID);
  place(el, node);
}

/** Hide the tooltip; with an element, only when that element owns it (or its owner was re-rendered away). */
export function hideTip(el = null) {
  if (el && owner !== el && owner?.isConnected !== false) return;
  owner?.removeAttribute('aria-describedby');
  owner = null;
  tip?.setAttribute('hidden', '');
}

const focusVisible = el => { try { return el.matches(':focus-visible'); } catch { return true; } };

/** Give an icon-only control its tooltip. The label is also its accessible name, so it drops the native title. */
export function withTip(el, label) {
  setTip(el, label);
  el.removeAttribute('title');
  el.addEventListener('mouseenter', () => showTip(el));
  // Leaving with the pointer keeps the tooltip only while the control has keyboard focus (not after a click).
  el.addEventListener('mouseleave', () => { if (globalThis.document?.activeElement !== el || !focusVisible(el)) hideTip(el); });
  // A mouse click focuses too; only keyboard (or script) focus shows the tooltip, or it would stay up after a click.
  el.addEventListener('focus', () => { if (focusVisible(el)) showTip(el); });
  el.addEventListener('blur', () => hideTip(el));
  el.addEventListener('keydown', event => { if (event.key === 'Escape' && owner === el) hideTip(el); });
  return el;
}

/** Change a control's tooltip text, and the shown tooltip when it is this control's. */
export function setTip(el, label) {
  el.setAttribute('data-tip', label);
  if (owner === el && tip) { tip.textContent = label; place(el, tip); }
}

globalThis.addEventListener?.('hashchange', () => hideTip());
