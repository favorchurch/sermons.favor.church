// Import Review: stage a CSV, review each row's flags, then
// attest, ignore, approve or roll back. Attesting and approving are separate, explicit steps.
import { h, mount, filePicker } from '../dom.js';
import { describeError, ApiError } from '../api.js';
import { hrefFor } from '../router.js';
import { formatDay, plural } from '../format.js';
import { FILTERS, MATCH_LABELS, MATCH_REASONS, MAX_ATTEST, filterRows, flagLabel, pageOf, rowActions, statusInfo } from '../import-model.js';
import { confirmDialog } from './dialogs.js';
import { panel, notice, sectionBox } from './panel.js';
import { disclosure } from './place-tools.js';

const MAX_CSV_CHARS = 9 * 1024 * 1024;
const IMPORT_PROMPT = `Turn the sermon records I provide into a CSV with this exact header:
title,date,place,city,country,scripture,series,link
Include sermons preached by this workspace's pastors, with one row per preaching. Existing sermons are matched automatically. The title, date and place columns are required, and the place column holds the location. Every row needs a title and a location, but date may be blank. Use YYYY-MM-DD for dates. Leave unknown optional values blank. Separate multiple scripture references with semicolons. Use only HTTPS links. Do not invent titles, dates, locations, or other details. Return CSV only, quoting cells where needed.`;

function importHelp(ctx) {
  const prompt = h('textarea', { id: 'import-prompt', rows: '8', readonly: '' }, IMPORT_PROMPT);
  const message = h('p', { role: 'status', class: 'hint' });
  const copy = h('button', { type: 'button', class: 'btn', 'data-action': 'copy-import-prompt', onclick: async () => {
    try { await navigator.clipboard.writeText(IMPORT_PROMPT); message.textContent = 'Prompt copied.'; }
    catch { prompt.focus?.(); prompt.select?.(); message.textContent = 'Select the prompt and copy it manually.'; }
  } }, 'Copy prompt');
  return [
    h('h3', null, 'Prepare your CSV'),
    h('p', { class: 'import-guidance' }, "Add sermons preached by this workspace's pastors that you have permission to use, with one row per preaching. Existing sermons are matched automatically. Each row needs a title and a location. Date can be blank."),
    h('a', { class: 'btn', href: `/api/workspaces/${encodeURIComponent(ctx.state.workspaceId)}/imports/template`, download: '' }, 'Download CSV template'),
    h('div', { class: 'field' }, h('label', { for: 'import-prompt' }, 'Prompt for an AI assistant'), prompt),
    copy, message];
}

function uploadCard(ctx) {
  const input = h('input', { id: 'import-file', type: 'file', accept: '.csv,text/csv' });
  const message = h('div', { class: 'upload-message' });
  const button = h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'stage' }, 'Upload for review');
  const show = (text, tone) => mount(message, text && notice(text, tone));
  button.addEventListener('click', async () => {
    const file = input.files?.[0];
    if (!file) { show('Choose a CSV file first.'); return; }
    button.setAttribute('disabled', '');
    show('');
    try {
      const csv = await file.text();
      if (csv.length > MAX_CSV_CHARS) { show('That file is too large (limit about 9 MB).'); return; }
      const result = await ctx.client.uploadImport(csv);
      ctx.toast(result.reused ? 'That file was already uploaded. Opening it.' : 'File uploaded for review. Nothing has been imported yet.');
      ctx.setHash(hrefFor({ name: 'settings', section: 'import', batch: result.id }));
    } catch (error) {
      show(error instanceof ApiError && (error.field === 'csv' || error.field === 'body') && error.status === 400
        ? 'That file could not be uploaded. Check its size and column headers, then try again.'
        : describeError(error));
    } finally { button.removeAttribute('disabled'); }
  });
  return h('div', { class: 'upload-card' },
    ...importHelp(ctx),
    h('div', { class: 'field' },
      h('label', { for: 'import-file' }, 'Sermon CSV'), filePicker(input, { prompt: 'Choose a CSV file' }).node,
      h('p', { class: 'hint' }, 'Uploading only adds the rows for review. The same file uploaded twice opens the existing review.')),
    button, message);
}

const SUMMARY = [['total', 'Rows'], ['new', 'New'], ['matched', 'Matched'], ['duplicate', 'Duplicate'], ['error', 'Error']];

function summaryList(summary) {
  return h('div', { class: 'import-summary-block' },
    h('dl', { class: 'import-summary' }, ...SUMMARY.map(([key, label]) =>
      h('div', { class: 'tile', 'data-count': key }, h('dd', null, String(summary?.[key] ?? 0)), h('dt', null, label)))),
    h('p', { class: 'import-counts' }, ...[['flagged', 'Flagged'], ['attested', 'Permission confirmed'], ['approved', 'Approved']].map(([key, label], i) =>
      h('span', { 'data-count': key }, `${i ? ' · ' : ''}${label}: ${summary?.[key] ?? 0}`))),
    h('p', { class: 'hint import-legend' }, 'New: creates a sermon · Matched: adds a preaching · Duplicate: already preached on that date · Error: needs correction'));
}

function reviewPanel(ctx, batchId) {
  const { client } = ctx;
  const view = { filter: 'all', page: 0, selected: new Set(), busy: false, message: '' };
  let rows = [];
  let summary = null;

  const summaryBox = h('div', { class: 'summary-box' });
  const status = h('p', { class: 'review-status', role: 'status', tabindex: '-1' });
  const bar = h('div', { class: 'bulk-bar' });
  const tableBox = h('div', { class: 'table-box' });
  const checkboxes = new Map();

  const actionsFor = id => { const row = rows.find(r => r.id === id); return row ? rowActions(row) : {}; };
  const selectedWith = key => [...view.selected].filter(id => actionsFor(id)[key]);

  function say(text) { status.textContent = text; }
  function drawBar() {
    const attest = selectedWith('attest'), approve = selectedWith('approve');
    const tooMany = attest.length > MAX_ATTEST;
    mount(bar,
      h('span', { class: 'muted' }, `${plural(view.selected.size, 'row')} selected`),
      h('button', { type: 'button', class: 'btn', 'data-action': 'attest-selected', disabled: view.busy || !attest.length || tooMany, onclick: () => attestDialog(attest) }, `Confirm permission (${attest.length})`),
      h('button', { type: 'button', class: 'btn', 'data-action': 'approve-selected', disabled: view.busy || !approve.length, onclick: () => approveMany(approve) }, `Approve selected (${approve.length})`),
      tooMany ? h('span', { class: 'hint' }, `Select at most ${MAX_ATTEST} rows to confirm permission at once.`) : null);
  }

  function drawSummary() { summaryBox.replaceChildren(summaryList(summary)); }

  async function refresh() {
    [summary, rows] = await Promise.all([client.importSummary(batchId), client.importRows(batchId)]);
    const ids = new Set(rows.map(row => row.id));
    for (const id of [...view.selected]) if (!ids.has(id)) view.selected.delete(id);
    drawSummary(); drawTable(); drawBar();
  }

  /** Run one write, then reload so the screen shows what the server now holds. */
  async function run(task, success) {
    if (view.busy) return;
    view.busy = true; say(''); drawTable(); drawBar();
    try {
      await task();
      say(success);
    } catch (error) {
      say(describeError(error));
    }
    try { await refresh(); } catch (error) { say(`${status.textContent} The list could not be refreshed. ${describeError(error)}`); }
    view.busy = false; drawTable(); drawBar();
    status.focus?.();
    await ctx.refreshLibrary();
  }

  const attestDialog = ids => confirmDialog({
    title: `Confirm permission for ${plural(ids.length, 'row')}?`,
    body: [
      `Confirm that you have permission to import ${ids.length === 1 ? 'this sermon record' : 'these sermon records'} into this workspace.`,
      'Nothing is created yet. Approving is a separate step, and no owner is assumed from the file.'
    ],
    confirmLabel: 'Confirm permission',
    save: () => client.attestRows(batchId, ids),
    onDone: async () => { ids.forEach(id => view.selected.delete(id)); say(`Permission confirmed for ${plural(ids.length, 'row')}.`); await refresh(); status.focus?.(); }
  });

  const rollbackDialog = row => {
    let outcome = null;
    return confirmDialog({
      title: 'Roll back this row?',
      body: [
        `This removes the sermon and preaching created from row ${row.source_row}, but only if nobody has edited or used them since.`,
        'If they have changed, nothing is deleted and the row is marked as blocked for manual review. A location that already existed is never removed.'
      ],
      confirmLabel: 'Roll back', danger: true,
      save: async () => { outcome = await client.rollbackRow(batchId, row.id); },
      onDone: async () => {
        say(outcome?.conflict ? 'That row was edited or is in use, so it was not rolled back. It is marked for manual review.' : 'Row rolled back.');
        await refresh(); status.focus?.(); await ctx.refreshLibrary();
      }
    });
  };

  async function approveMany(ids) {
    let done = 0;
    await run(async () => {
      for (const id of ids) { await client.approveRow(batchId, id); done += 1; view.selected.delete(id); }
    }, `Approved ${plural(ids.length, 'row')}.`);
    if (done < ids.length) say(`Approved ${done} of ${ids.length}. ${status.textContent}`);
  }

  function actionButtons(row) {
    const can = rowActions(row);
    const button = (label, key, onclick, extra = {}) => h('button', { type: 'button', class: 'btn', 'data-action': key, disabled: view.busy, onclick, ...extra }, label);
    return h('div', { class: 'row-actions' },
      can.attest ? button(row.status === 'unreviewed' ? 'Confirm permission' : 'Review again', 'attest', () => attestDialog([row.id]), { 'aria-label': `${row.status === 'unreviewed' ? 'Confirm permission' : 'Review again'} row ${row.source_row}` }) : null,
      can.approve ? button('Approve', 'approve', () => run(() => client.approveRow(batchId, row.id), `Row ${row.source_row} approved.`), { 'aria-label': `Approve row ${row.source_row}` }) : null,
      can.ignore ? button('Ignore', 'ignore', () => run(() => client.ignoreRow(batchId, row.id), `Row ${row.source_row} ignored.`), { 'aria-label': `Ignore row ${row.source_row}` }) : null,
      can.rollback ? button(row.status === 'rollback_conflict' ? 'Try rollback again' : 'Roll back', 'rollback', () => rollbackDialog(row), { 'aria-label': `Roll back row ${row.source_row}` }) : null);
  }

  function rowNode(row) {
    const can = rowActions(row);
    const info = statusInfo(row.status);
    let select = null;
    if (can.attest || can.approve) {
      select = h('input', { type: 'checkbox', 'aria-label': `Select row ${row.source_row}`, 'data-row': row.id });
      select.checked = view.selected.has(row.id);
      select.addEventListener('change', () => { if (select.checked) view.selected.add(row.id); else view.selected.delete(row.id); drawBar(); });
      checkboxes.set(row.id, select);
    }
    return h('tr', { 'data-status': row.status },
      h('td', { 'data-label': 'Select' }, select ? h('label', { class: 'check' }, select) : null),
      h('th', { scope: 'row', 'data-label': 'Row' }, String(row.source_row)),
      h('td', { 'data-label': 'Sermon' }, row.proposed_title || h('span', { class: 'muted' }, 'No title')),
      h('td', { 'data-label': 'Date' }, row.proposed_date ? formatDay(row.proposed_date) : h('span', { class: 'muted' }, 'No date')),
      h('td', { 'data-label': 'Location' }, row.proposed_place || h('span', { class: 'muted' }, 'No location')),
      h('td', { 'data-label': 'Match' }, h('span', { 'data-match': row.match, class: `pill ${row.match === 'duplicate' ? 'pill-warn' : row.match === 'error' ? 'pill-bad pill-danger' : 'pill-neutral'}` }, MATCH_LABELS[row.match] || 'Unknown'),
        MATCH_REASONS[row.match_reason] ? h('p', { class: 'hint' }, MATCH_REASONS[row.match_reason]) : null),
      h('td', { 'data-label': 'Flags', class: row.flags?.length ? null : 'flags-empty' }, h('ul', { class: 'flag-list' }, ...(row.flags || []).map(flag => h('li', { class: 'pill pill-warn', 'data-flag': flag }, flagLabel(flag))))),
      h('td', { 'data-label': 'Status' },
        h('span', { class: `pill pill-${info.tone}` }, info.label),
        row.parse_outcome !== 'parsed' ? h('span', { class: 'pill pill-bad' }, 'Could not be read') : null,
        row.status === 'rollback_conflict' ? h('p', { class: 'hint' }, 'Edited or in use. Resolve it by hand, then try again.') : null),
      h('td', { 'data-label': 'Actions' }, actionButtons(row)));
  }

  /** The pager is rebuilt on every page change, so put keyboard focus back on the button that was used. */
  function focusPager(action) {
    const enabled = ['prev', 'next'].map(name => tableBox.querySelector(`[data-action="${name}"]`)).filter(button => button && !button.hasAttribute('disabled'));
    (enabled.find(button => button.getAttribute('data-action') === action) || enabled[0])?.focus();
  }

  function drawTable() {
    checkboxes.clear();
    const shown = filterRows(rows, view.filter);
    const page = pageOf(shown, view.page);
    view.page = page.page;
    const allBox = h('input', { type: 'checkbox', 'aria-label': 'Select every row on this page that can be selected' });
    allBox.addEventListener('change', () => {
      for (const [id, box] of checkboxes) { box.checked = allBox.checked; if (allBox.checked) view.selected.add(id); else view.selected.delete(id); }
      drawBar();
    });
    const body = page.rows.map(rowNode);
    mount(tableBox,
      h('p', { class: 'result-count' }, `${plural(page.total, 'row')}${view.filter === 'all' ? '' : ' match this filter'}`),
      page.total
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'sermon-table import-table' },
          h('caption', { class: 'sr-only' }, 'Rows uploaded for review'),
          h('thead', null, h('tr', null,
            h('th', { scope: 'col' }, h('label', { class: 'check' }, allBox, h('span', { class: 'import-select-all-text' }, 'Select all on this page'))),
            ...['Row', 'Sermon', 'Date', 'Location', 'Match', 'Flags', 'Status', 'Actions'].map(label => h('th', { scope: 'col' }, label)))),
          h('tbody', null, ...body)))
        : h('p', { class: 'muted' }, 'No rows to show.'),
      page.pages > 1 ? h('div', { class: 'pager' },
        h('button', { type: 'button', class: 'btn', 'data-action': 'prev', disabled: page.page === 0, onclick: () => { view.page -= 1; view.selected.clear(); drawTable(); drawBar(); focusPager('prev'); } }, 'Previous'),
        h('span', { class: 'muted' }, `Page ${page.page + 1} of ${page.pages}`),
        h('button', { type: 'button', class: 'btn', 'data-action': 'next', disabled: page.page >= page.pages - 1, onclick: () => { view.page += 1; view.selected.clear(); drawTable(); drawBar(); focusPager('next'); } }, 'Next')) : null);
  }

  const filterButtons = FILTERS.map(([value, label]) => h('button', {
    type: 'button', 'data-import-filter': value, 'aria-pressed': String(value === view.filter),
    onclick: () => {
      view.filter = value; view.page = 0; view.selected.clear();
      for (const button of filterButtons) button.setAttribute('aria-pressed', String(button.getAttribute('data-import-filter') === value));
      drawTable(); drawBar();
    }
  }, label));
  const filter = h('div', { class: 'segmented import-filter', role: 'group', 'aria-label': 'Show rows' }, ...filterButtons);

  const { node } = panel({
    label: 'the import review',
    load: async () => { await refresh(); return true; },
    render: () => h('div', { class: 'review' },
      summaryBox,
      h('div', { class: 'review-controls' },
        filter,
        bar),
      status, tableBox)
  });
  return node;
}

export function importSection(ctx) {
  const { route } = ctx;
  return sectionBox('import-title', 'Import Review',
    'Review the uploaded rows before adding them to the workspace. Confirm that you have permission to import them, then approve the rows you want.',
    disclosure({ name: 'import-upload', title: 'Prepare or upload another CSV', open: !route.batch, children: [uploadCard(ctx)] }),
    route.batch ? reviewPanel(ctx, route.batch) : h('p', { class: 'muted' }, 'No file is open. Upload a CSV above to start a review.'));
}
