// The side rail is icon-only until the person expands it. The choice is a device preference kept in
// localStorage (the account's preference list is fixed on the server) and shown on <html data-rail>.
export const RAIL_KEY = 'sb_rail';
export const RAIL_STATES = ['collapsed', 'expanded'];

// Reading localStorage itself can throw (blocked storage), so it is looked up inside the try.
export function readRail() {
  try { return globalThis.localStorage?.getItem(RAIL_KEY) === 'expanded' ? 'expanded' : 'collapsed'; } catch { return 'collapsed'; }
}

export function saveRail(state) {
  if (!RAIL_STATES.includes(state)) return;
  try { globalThis.localStorage?.setItem(RAIL_KEY, state); } catch { /* storage unavailable: the rail still changes for this visit */ }
}

export function applyRail(state) {
  globalThis.document?.documentElement?.setAttribute?.('data-rail', state);
}
