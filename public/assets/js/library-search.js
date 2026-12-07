// The Library search box's server stage. Locations are filtered on the page while this waits (instant and local);
// the answer of GET /search/quick, which the server limits to the workspace, then supplies both the Locations
// and Sermons groups. This controller owns the
// request: it waits for typing to pause, runs one request at a time, and drops an answer that is no longer
// the one asked for. It holds no DOM, so the page can be rebuilt (Back, a switch toggle) without losing it.
import { cleanQuery } from './router.js';

export const SEARCH_DELAY = 300;
/** The server rejects a longer query with a 400. The page says so instead of sending it. */
export const MAX_WORDS = 12;

// Words are counted the way the server counts them (src/search/index.ts): runs of letters, digits, private-use and
// Latin combining marks, skipping a run that folds to nothing. "don't" is two words and "-" or "?" is none.
const WORD = /[\p{L}\p{N}\p{Co}\u0300-\u036f]+/gu;
const wordCount = text => [...text.normalize('NFC').matchAll(WORD)].filter(m => m[0].normalize('NFD').replace(/\p{M}/gu, '')).length;
/** Whether the server can search this: at least one word and no more than MAX_WORDS. */
const searchable = q => { const n = wordCount(q); return n > 0 && n <= MAX_WORDS; };
const keyOf = (q, archived) => JSON.stringify([q, Boolean(archived)]);

/**
 * Phases a caller sees for a query: `idle` (empty, or with no word to search for, like "-"), `too-long`, `loading` (waiting to send or in flight),
 * `ready` ({data}) and `failed` ({error}).
 */
export function createLibrarySearch({ client, delay = SEARCH_DELAY, schedule = (fn, ms) => setTimeout(fn, ms), cancel = id => clearTimeout(id) }) {
  let result = null; // { key, phase, data?, error? } for the request last sent
  let timer = null;
  let listener = () => {};

  const stopTimer = () => { if (timer !== null) { cancel(timer); timer = null; } };

  function send(q, archived) {
    const mine = { key: keyOf(q, archived), phase: 'loading' };
    result = mine;
    client.quickSearch(q, { archived }).then(
      data => { mine.phase = 'ready'; mine.data = data; },
      error => { mine.phase = 'failed'; mine.error = error; }
    ).then(() => { if (result === mine) listener(); });
  }

  /** The state for what is typed now. Pure: it never starts a request. */
  function status(text, archived) {
    const q = cleanQuery(text);
    if (!q || wordCount(q) === 0) return { phase: 'idle' };
    if (wordCount(q) > MAX_WORDS) return { phase: 'too-long' };
    return result?.key === keyOf(q, archived) ? result : { phase: 'loading' };
  }

  return {
    status,
    /** Called with each keystroke: sends once typing has paused, unless this exact search is already held. */
    input(text, archived) {
      stopTimer();
      const q = cleanQuery(text);
      if (!searchable(q) || result?.key === keyOf(q, archived)) return;
      timer = schedule(() => { timer = null; send(q, Boolean(archived)); }, delay);
    },
    /** Called when a page is built for a query that is already settled (Back, a switch): no wait. */
    ensure(text, archived) {
      stopTimer();
      const q = cleanQuery(text);
      if (!searchable(q) || result?.key === keyOf(q, archived)) return;
      send(q, Boolean(archived));
    },
    /** Try again after a failure. */
    retry(text, archived) {
      stopTimer();
      const q = cleanQuery(text);
      if (searchable(q)) send(q, Boolean(archived));
    },
    /** Forget the held answer (a write changed the sermons), so the next page build asks again. */
    reset() { stopTimer(); result = null; },
    /** The newest page registers here to redraw when an answer lands. */
    bind(fn) { listener = typeof fn === 'function' ? fn : () => {}; }
  };
}
