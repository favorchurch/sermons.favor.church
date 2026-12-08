import { createHash } from 'node:crypto';

function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

// RFC-4180-style CSV reader. Handles quoted commas, newlines, escaped quotes,
// CRLF and blank rows. Rejects an unfinished quoted field rather than guessing.
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = '', quote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') {
        quote = false;
        const next = text[i + 1];
        if (next !== undefined && next !== ',' && next !== '\r' && next !== '\n') {
          throw new Error('Unexpected character after closing quote in CSV field');
        }
      } else field += ch;
    } else if (ch === '"') {
      if (field !== '') throw new Error('Unexpected quote in CSV field');
      quote = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (quote) throw new Error('Unterminated quoted CSV field');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function normalizeDate(input) {
  const raw = String(input ?? '').trim();
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (!match) return { date: null, flags: ['invalid_or_missing_date'] };
  const month = Number(match[1]), day = Number(match[2]), year = Number(match[3]);
  const valid = year >= 1900 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 &&
    day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!valid) return { date: null, flags: ['invalid_or_missing_date'] };
  return {
    date: year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0'),
    flags: day === 1 ? ['first_day_precision_review'] : []
  };
}

export function titleKey(title) {
  return String(title ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Columns of the downloadable template, in order. The first three are required, the rest are optional trailing columns. */
export const TEMPLATE_HEADERS = ['title', 'date', 'place', 'city', 'country', 'scripture', 'series', 'link'];
const LEGACY_TAIL = ['Category', 'Tags', 'Stories Shared', 'Location'];
const SCRIPTURE_MAX = 20, SCRIPTURE_ITEM_MAX = 120, SERIES_MAX = 200, LINK_MAX = 2048, PLACE_PART_MAX = 120;

/** Template dates are ISO (YYYY-MM-DD); M/D/YYYY, the legacy format, is accepted too. */
export function normalizeTemplateDate(input) {
  const raw = String(input ?? '').trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  return iso ? normalizeDate(Number(iso[2]) + '/' + Number(iso[3]) + '/' + iso[1]) : normalizeDate(raw);
}

/** Library rules for scripture, series and links, applied to template cells. A cell that breaks them is dropped and flagged. */
function templateDetails(cells, flags) {
  const text = name => String(cells[name] ?? '').trim();
  const details = {};
  const city = text('city'), country = text('country');
  if (city && city.length <= PLACE_PART_MAX) details.city = city; else if (city) flags.push('invalid_city');
  if (country && country.length <= PLACE_PART_MAX) details.country = country; else if (country) flags.push('invalid_country');
  const scripture = text('scripture');
  if (scripture) {
    const refs = [...new Set(scripture.split(/[;\n]/).map(x => x.trim().replace(/\s+/g, ' ')).filter(Boolean))];
    if (refs.length <= SCRIPTURE_MAX && refs.every(x => x.length <= SCRIPTURE_ITEM_MAX)) details.scripture = refs;
    else flags.push('invalid_scripture');
  }
  const series = text('series');
  if (series && series.length <= SERIES_MAX) details.series = series; else if (series) flags.push('invalid_series');
  const link = text('link');
  if (link) {
    let url = null;
    try { url = new URL(link); } catch { /* invalid */ }
    if (url && link.length <= LINK_MAX && url.protocol === 'https:' && !url.username && !url.password && !/[\u0000-\u0020\u007f]/.test(link)) details.link = url.href;
    else flags.push('invalid_link');
  }
  return details;
}

/**
 * Reads the downloadable template (title, date, place, city, country, scripture, series, link) or the legacy canonical
 * All History export. The two are told apart by their first header cell.
 */
export function inspectHistory(csvText, options = {}) {
  const tab = options.tab || 'All History';
  if (tab !== 'All History') throw new Error('Only canonical All History is accepted for the first import');
  const csv = parseCsv(csvText);
  const first = String(csv[0]?.[0] ?? '').trim();
  const template = /^title$/i.test(first);
  const headers = csv[0] ?? [];
  if (template) {
    const names = headers.map(h => String(h).trim().toLowerCase());
    if (names.length < 3 || names.length > TEMPLATE_HEADERS.length || names.some((n, i) => n !== TEMPLATE_HEADERS[i])) {
      throw new Error('Unexpected source headers; use the Sermon Bank import template');
    }
  } else {
    if (!/^date preached$/i.test(first) || !/^sermon title$/i.test(String(headers[1] ?? '').trim())) {
      throw new Error('Unexpected source headers; use the canonical All History export');
    }
    if ((headers.length === 2 && csv.slice(1).some(row => row.length > 2)) ||
        (headers.length > 2 && LEGACY_TAIL.some((name, index) => String(headers[index + 2] ?? '').trim().toLowerCase() !== name.toLowerCase()))) {
      throw new Error('Unexpected source headers; use the canonical All History export');
    }
  }
  const fingerprint = sha256(csvText);
  const width = template ? TEMPLATE_HEADERS.length : 6;
  const rows = [], titleKeys = new Set(), placeNames = new Set(), keySet = new Set();
  const flagCounts = {};
  let duplicateCandidates = 0;
  for (let i = 1; i < csv.length; i++) {
    const values = Array.from({ length: Math.max(width, csv[i].length) }, (_, c) => String(csv[i][c] ?? ''));
    if (!values.some(x => x.trim())) continue;
    const dateCell = template ? values[1] : values[0];
    if (/^please insert rows below this row/i.test(values[0])) continue;
    const date = template ? normalizeTemplateDate(dateCell) : normalizeDate(dateCell);
    const title = (template ? values[0] : values[1]).trim(), venue = (template ? values[2] : values[5]).trim();
    const flags = ['ownership_unverified', ...date.flags];
    if (!title) flags.push('missing_title');
    if (!venue) flags.push('missing_place');
    // A blank date stays eligible as undated; a date that is there but unreadable is an error row.
    const badDate = dateCell.trim() !== '' && !date.date;
    if (badDate) flags.push('invalid_date');
    let details = null;
    if (template) {
      details = templateDetails(Object.fromEntries(TEMPLATE_HEADERS.map((name, c) => [name, values[c]])), flags);
      details.raw_date = dateCell;
    } else {
      if (!values[2].trim()) flags.push('missing_category');
      if (!values[3].trim()) flags.push('missing_tags');
    }
    if (title) titleKeys.add(titleKey(title));
    if (venue) placeNames.add(venue);
    const signature = [date.date || dateCell.trim(), titleKey(title), venue.toLowerCase()].join('|');
    if (keySet.has(signature)) {
      duplicateCandidates++;
      // Only the first of identical rows can be approved; a later copy would add a second sermon and preaching.
      if (title && venue && !badDate) flags.push('duplicate_in_file');
    }
    keySet.add(signature);
    for (const flag of flags) flagCounts[flag] = (flagCounts[flag] || 0) + 1;
    const sourceRow = i + 1;
    rows.push({
      id: sha256([fingerprint, tab, sourceRow, JSON.stringify(values)].join(':')),
      source_tab: tab,
      source_row: sourceRow,
      raw: values,
      proposed_date: date.date,
      proposed_title: title || null,
      proposed_place: venue || null,
      details,
      flags,
      owner_workspace_id: null,
      review_status: 'unreviewed'
    });
  }
  return {
    summary: {
      source_tab: tab,
      source_format: template ? 'template' : 'all_history',
      rows: rows.length,
      complete_date_title: rows.filter(r => r.proposed_date && r.proposed_title).length,
      unique_title_spellings: titleKeys.size,
      venue_variants: placeNames.size,
      exact_duplicate_candidates: duplicateCandidates,
      flag_counts: flagCounts,
      source_sha256: fingerprint,
      ownership_assigned: 0
    },
    rows
  };
}
