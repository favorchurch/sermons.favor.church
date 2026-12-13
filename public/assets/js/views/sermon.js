// Sermon detail: breadcrumb back to contextual location or search, complete cross-location
// preaching history with per-occasion editing, shared metadata editing, versioned notes,
// and existing permitted actions.
import { h } from '../dom.js';
import { LIBRARY_HREF, hrefFor, locationHref, notesHref, sermonHref, tagHref } from '../router.js';
import { SOURCE_LABELS, formatStamp, formatWhen, indexingStatus, plural } from '../format.js';
import { canEdit, isOwner } from '../permissions.js';
import { coverFor, spineIndex } from '../covers.js';
import { NO_LOCATION_ID, detailLocationGroups } from '../locations-model.js';
import { isThemed, lineIcon, miniBookCover } from './covers.js';
import { tagEditorSection } from './tag-editor.js';
import { ApiError, describeError } from '../api.js';

function queuedIsStale(updatedAt) {
  const stamp = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)/.exec(updatedAt || '');
  if (!stamp) return false;
  const time = Date.parse(`${stamp[1]}T${stamp[2]}Z`);
  return Number.isFinite(time) && time < Math.floor(Date.now() / 1000) * 1000 - 15 * 60 * 1000;
}

const failureMessage = reason => ({
  storage: 'The file could not be read from storage.',
  no_text: 'No text was found in this PDF.',
  unreadable: 'This PDF could not be read.',
  text_too_large: 'The text in this PDF is too large to read.'
}[reason] || 'The PDF could not be read.');

function retryControl(version, ctx, statusNode) {
  if (!canEdit(ctx.role) || version.source_type !== 'pdf' || !ctx.retryExtraction) return null;
  const state = version.retryUi || (version.retryUi = { busy: false, message: '', error: false });
  const eligible = ['failed', 'not_indexed'].includes(version.indexing_state) || (version.indexing_state === 'queued' && queuedIsStale(version.updated_at));
  if (!eligible && !state.message) return null;
  const message = h('p', { role: state.error ? 'alert' : 'status', class: state.error ? 'form-error' : 'hint' }, state.message);
  const say = (text, error = false) => {
    state.message = message.textContent = text; state.error = error;
    message.setAttribute('role', error ? 'alert' : 'status');
    message.setAttribute('class', error ? 'form-error' : 'hint');
  };
  const button = h('button', { type: 'button', class: 'btn', 'data-action': 'retry-extraction', 'aria-label': `Try reading ${version.label} again` }, 'Try reading again');
  if (state.busy) button.setAttribute('disabled', '');
  button.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    button.setAttribute('disabled', '');
    say('Reading the PDF…');
    try {
      const result = await ctx.retryExtraction(version.id);
      version.indexing_state = result.state;
      const status = indexingStatus(result.state);
      statusNode.textContent = status.label;
      statusNode.setAttribute('class', `pill pill-${status.tone}`);
      if (result.state === 'failed') say(failureMessage(result.failure_reason), true);
      else { say(result.state === 'awaiting_consent' ? 'Text read from the PDF. Owner consent is needed to index the text.' : 'Text read from the PDF.'); button.remove(); }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        say('Loading the latest PDF status…');
        const conflict = {
          pdf_missing: 'No PDF file is available for this version. Check Docs & Privacy. The latest status is shown.',
          text_already_held: 'Text has already been read for this PDF. Check Docs & Privacy. The latest status is shown.'
        }[error.code] || "This PDF's status changed. The latest status is shown.";
        if (!ctx.refreshSermon || !(await ctx.refreshSermon(version.id, state, conflict))) say('The latest status could not be loaded. Reload the page and try again.', true);
      } else say(describeError(error), true);
    } finally { state.busy = false; button.removeAttribute('disabled'); ctx.renderRetry?.(); }
  });
  return h('div', null, eligible ? button : null, message);
}

function versionLink(version) {
  return version.source_type === 'google_doc' && version.google_document_id
    ? `https://docs.google.com/document/d/${encodeURIComponent(version.google_document_id)}/edit`
    : version.source_type === 'external' && /^https:\/\//.test(version.source_url || '') ? version.source_url : null;
}

function versionCard(version, ctx) {
  const status = indexingStatus(version.indexing_state);
  const link = versionLink(version);
  const statusNode = h('span', { class: `pill pill-${status.tone}` }, status.label);
  return h('li', { class: 'version-card' },
    h('div', { class: 'version-head' },
      h('strong', null, version.label),
      statusNode),
    h('p', { class: 'muted' }, SOURCE_LABELS[version.source_type] || 'Source'),
    link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Open original ', h('span', { class: 'sr-only' }, '(opens in a new tab)'), '↗') : null,
    retryControl(version, ctx, statusNode));
}

const NOTE_KIND_LABELS = { pdf: 'PDF', docx: 'Word (.docx)', text: 'Pasted text', google_doc: 'Google Doc', drive: 'Google Drive' };

/** The notes saved on this sermon's preachings, so a note that was just added shows up here and not only as a toast. */
function notesSection(sermon, { themed }) {
  const notes = sermon.notes || [];
  if (!notes.length) return null;
  const events = new Map((sermon.preaching_events || []).map(event => [event.id, event]));
  const heading = themed
    ? h('h2', { class: 'section-heading', id: 'saved-notes-title' }, 'Notes ', h('span', { class: 'count' }, `(${notes.length})`))
    : h('h2', { id: 'saved-notes-title' }, 'Notes ', h('span', { class: 'count' }, `(${notes.length})`));
  return h('section', { class: themed ? 'detail-section' : null, 'aria-labelledby': 'saved-notes-title', 'data-saved-notes': '' },
    heading,
    h('ul', { class: 'versions' }, ...notes.map(note => {
      const event = events.get(note.event_id);
      const meta = [NOTE_KIND_LABELS[note.kind] || 'Note', event && formatWhen(event.preached_on, event.date_precision)].filter(Boolean).join(' · ');
      return h('li', { class: 'version-card', 'data-note-id': note.id },
        h('div', { class: 'version-head' }, h('strong', null, note.label)),
        h('p', { class: 'muted' }, meta));
    })));
}

function themedVersionRow(version, ctx) {
  const status = indexingStatus(version.indexing_state);
  const link = versionLink(version);
  const statusNode = h('span', { class: `pill pill-${status.tone}` }, status.label);
  return h('li', { class: 'version-row' },
    h('div', { class: 'version-top' },
      h('span', { class: 'version-name' }, version.label),
      statusNode),
    h('span', { class: 'version-sub' }, SOURCE_LABELS[version.source_type] || 'Source'),
    link ? h('a', { class: 'version-link', href: link, target: '_blank', rel: 'noopener noreferrer' },
      'Open original', h('span', { class: 'sr-only' }, ' (opens in a new tab)'), lineIcon('external', 14)) : null,
    retryControl(version, ctx, statusNode));
}

function breadcrumb(ctx) {
  const { route = {}, places = [], libraryHref = LIBRARY_HREF } = ctx;
  const locId = route.loc || null;
  const locName = locId === NO_LOCATION_ID
    ? 'No location'
    : locId ? (places.find(p => p.id === locId)?.display_name || 'Location') : null;

  if (route.from === 'search' && route.searchReturn) {
    const searchBack = hrefFor({ name: 'search', ...route.searchReturn });
    return h('nav', { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
      h('a', { class: 'crumb-link', href: searchBack }, lineIcon('arrowLeft', 15), 'Search'),
      locId ? [
        h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, lineIcon('chevronRight', 14)),
        h('a', { class: 'crumb-link', href: locationHref(locId) }, locName)
      ] : null,
      h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, lineIcon('chevronRight', 14)),
      h('span', { class: 'muted' }, 'Sermon details'));
  }
  if (locId) {
    return h('nav', { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
      h('a', { class: 'crumb-link', href: libraryHref }, lineIcon('arrowLeft', 15), 'Library'),
      h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, lineIcon('chevronRight', 14)),
      h('a', { class: 'crumb-link', href: locationHref(locId) }, locName),
      h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, lineIcon('chevronRight', 14)),
      h('span', { class: 'muted' }, 'Sermon details'));
  }
  return h('div', { class: 'back-bar' },
    h('a', { class: 'back-link', href: libraryHref },
      isThemed() ? lineIcon('arrowLeft', 16) : '← ', 'Library'));
}

/** Owners can correct the Scripture detected for the sermon. */
function scriptureEditor(ctx, owner) {
  return owner && ctx.editScripture
    ? h('button', { type: 'button', class: 'btn btn-quiet btn-sm scripture-edit', 'data-action': 'edit-scripture', onclick: ctx.editScripture },
      lineIcon('edit', 14), 'Edit Scripture')
    : null;
}

function occasionLine(event, { editor, editEvent }) {
  const detail = [event.occasion, event.version_label && `Version: ${event.version_label}`].filter(Boolean);
  const when = formatWhen(event.preached_on, event.date_precision);
  return h('li', { class: 'timeline-item' },
    h('div', { class: 'timeline-row' },
      h('div', { class: 'timeline-content' },
        h('div', { class: 'timeline-date' }, when,
          event.date_precision === 'needs_review' ? h('span', { class: 'pill pill-warn' }, 'Date needs review') : null),
        detail.length ? h('div', { class: 'timeline-detail' }, detail.join(' · ')) : null,
        event.raw_date ? h('div', { class: 'timeline-detail' }, `Recorded as “${event.raw_date}”`) : null),
      editor && editEvent
        ? h('button', {
          type: 'button',
          class: 'btn btn-quiet btn-sm',
          'data-action': 'edit-event',
          'data-event-id': event.event_id,
          'aria-label': `Edit preaching on ${when}`,
          title: 'Edit preaching date and location',
          onclick: () => editEvent(event.event_id)
        }, lineIcon('edit', 14), h('span', { class: 'sr-only' }, 'Edit preaching'))
        : null));
}

function historyGroupsView(groups, { editor, editEvent, archived }) {
  if (!groups.length) {
    return h('p', { class: 'muted' }, 'Not preached yet.', editor && !archived ? ' Use “Add preaching” when it is.' : '');
  }
  return h('div', { class: 'history-groups' },
    ...groups.map(group => h('div', { class: 'history-group', 'data-history-place': group.placeId },
      h('div', { class: 'history-group-head' },
        h('a', { class: 'history-place-link', href: locationHref(group.placeId) },
          lineIcon('pin', 15), group.placeName),
        h('span', { class: 'history-group-meta' },
          h('span', { class: 'muted' }, plural(group.dates.length, 'preaching')),
          group.isCurrent ? h('span', { class: 'pill' }, 'Current location') : null)),
      h('ol', { class: 'timeline' },
        ...group.dates.map(date => occasionLine(date, { editor, editEvent }))))));
}

/** What both detail layouts show about the sermon's preachings, read from the API's locations[]. */
function preachingSummary({ sermon, route = {}, editEvent }) {
  const groups = detailLocationGroups(sermon.locations, route.loc);
  const events = new Map((sermon.preaching_events || []).map(event => [event.id, event]));
  return {
    groups,
    total: groups.reduce((sum, group) => sum + group.dates.length, 0),
    editEvent: editEvent && (id => { const event = events.get(id); if (event) editEvent(event); })
  };
}

function tabContext(route) {
  const ctx = {};
  if (route?.loc) ctx.loc = route.loc;
  if (route?.from === 'search' && route?.searchReturn) {
    ctx.from = 'search';
    ctx.searchReturn = route.searchReturn;
  } else if (route?.from === 'all-sermons') {
    ctx.from = 'all-sermons';
  }
  return ctx;
}

/** Merge into…: Editors only (the API refuses everyone else). Opens a dry-run preview before anything moves. */
function mergeButton(ctx, icon) {
  return h('button', { type: 'button', class: 'btn', 'data-action': 'merge-sermon', onclick: ctx.mergeSermon },
    icon ? lineIcon('merge', 16) : null, 'Merge into…');
}

function sermonTabs(sermon, tab, q, route, className = 'view-tabs sermon-tabs') {
  const ctx = tabContext(route);
  return h('nav', { class: className, 'aria-label': 'Sermon sections' },
    h('a', { href: sermonHref(sermon.id, ctx), 'aria-current': tab === 'notes' ? null : 'page' }, 'Details'),
    h('a', { href: notesHref(sermon.id, q || '', ctx), 'aria-current': tab === 'notes' ? 'page' : null }, 'Find in notes'));
}

/** A tag on the detail page opens All Sermons filtered on it. */
const tagLink = (tag, sermon) => h('a', { class: 'chip-link', href: tagHref(tag, { archived: Boolean(sermon.archived_at) }), 'data-tag-link': tag, title: `All sermons tagged ${tag}` }, tag);

/** Both detail layouts share the "Manage documents and privacy" modal trigger for editors and above. */
const manageDocsButton = (editor, ctx) => (editor
  ? h('p', null, h('button', { type: 'button', class: 'link-btn', 'data-action': 'manage-docs', 'aria-haspopup': 'dialog', onclick: () => ctx.manageDocs?.() }, 'Manage documents and privacy'))
  : null);

function themedSermonPage(ctx, { editor, history }) {
  const { sermon, route = {} } = ctx;
  const owner = isOwner(ctx.role);
  const swatch = spineIndex(sermon);
  const versions = sermon.versions || [];
  const onNotes = ctx.tab === 'notes';

  return h('article', { class: 'detail browse-page', 'data-view': 'sermon-detail' },
    h('header', { class: `detail-header spine-${swatch}` },
      h('div', { class: 'detail-header-identity' },
        miniBookCover(swatch),
        h('div', { class: 'detail-header-main' },
          sermon.series_name ? h('p', { class: 'detail-series' }, sermon.series_name) : null,
          h('h1', { class: 'page-title', id: 'sermon-title', tabindex: '-1' }, sermon.title),
          sermon.archived_at ? h('p', null, h('span', { class: 'pill pill-warn' }, 'Archived')) : null,
          (sermon.scripture_references?.length || sermon.tags?.length)
            ? h('ul', { class: 'detail-chips', 'aria-label': 'Scripture and tags' },
              ...(sermon.scripture_references || []).map(ref => h('li', { class: 'chip-scripture' }, ref)),
              ...(sermon.tags || []).map(tag => h('li', { class: 'chip-tag' }, tagLink(tag, sermon))))
            : null,
          scriptureEditor(ctx, owner))),
      editor
        ? h('div', { class: 'detail-actions' },
          sermon.archived_at ? null : h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'log', onclick: ctx.logPreaching }, lineIcon('plus', 16), 'Add preaching'),
          h('button', { type: 'button', class: 'btn', 'data-action': 'edit', onclick: ctx.edit }, lineIcon('edit', 16), 'Edit'),
          ctx.mergeSermon ? mergeButton(ctx, true) : null,
          h('button', { type: 'button', class: 'btn', 'data-action': sermon.archived_at ? 'restore' : 'archive', onclick: sermon.archived_at ? ctx.restore : ctx.archive },
            lineIcon('archive', 16), sermon.archived_at ? 'Restore' : 'Archive'))
        : h('span', { class: 'pill' }, 'View-only access')),
    sermonTabs(sermon, ctx.tab, ctx.q, route, 'tab-bar'),
    onNotes ? ctx.notes : h('div', { class: 'detail-grid' },
      h('div', { class: 'detail-main' },
        h('section', { class: 'detail-section', 'aria-labelledby': 'history-title' },
          h('h2', { class: 'section-heading', id: 'history-title' }, 'Preaching history ', h('span', { class: 'count' }, `(${history.total})`)),
          historyGroupsView(history.groups, { editor, editEvent: history.editEvent, archived: sermon.archived_at })),
        h('section', { class: 'detail-section', 'aria-labelledby': 'about-title' },
          h('h2', { class: 'section-heading', id: 'about-title' }, 'About this sermon'),
          sermon.description ? h('p', { class: 'body-copy description' }, sermon.description) : h('p', { class: 'muted' }, 'No description yet.')),
        tagEditorSection({ sermon, editor, state: ctx.tags, themed: true, actions: ctx.tagActions })),
      h('aside', { class: 'detail-aside' },
        notesSection(sermon, { themed: true }),
        h('section', { class: 'detail-section', 'aria-labelledby': 'versions-title' },
          h('h2', { class: 'section-heading', id: 'versions-title' }, 'Versions ', h('span', { class: 'count' }, `(${versions.length})`)),
          versions.length
            ? h('div', { class: 'panel edge-list-mobile' },
              h('ul', { class: 'versions' }, ...versions.map(version => themedVersionRow(version, ctx))))
            : h('p', { class: 'muted' }, 'No versions attached yet.'),
          manageDocsButton(editor, ctx)),
        h('section', { class: 'detail-section', 'aria-labelledby': 'record-title' },
          h('h2', { class: 'section-heading', id: 'record-title' }, 'Record'),
          h('dl', { class: 'facts' },
            h('dt', null, 'Added'), h('dd', null, formatStamp(sermon.created_at) || '—'),
            h('dt', null, 'Last edited'), h('dd', null, formatStamp(sermon.updated_at) || '—'),
            h('dt', null, 'Preached'), h('dd', null, plural(history.total, 'time')),
            h('dt', null, 'Locations'), h('dd', null, plural(history.groups.length, 'location')))))));
}

export function sermonPage(ctx) {
  const { sermon, role, route = {} } = ctx;
  const editor = canEdit(role);
  const history = preachingSummary(ctx);
  if (isThemed(ctx.layout)) return themedSermonPage(ctx, { editor, history });

  const cover = coverFor(sermon);
  const owner = isOwner(role);
  return h('article', { class: 'detail', 'data-view': 'sermon-detail' },
    breadcrumb(ctx),
    h('header', { class: `detail-head cover-${cover.palette}` },
      h('div', { class: 'detail-titles' },
        sermon.series_name ? h('p', { class: 'eyebrow' }, sermon.series_name) : null,
        h('h1', { id: 'sermon-title', tabindex: '-1' }, sermon.title),
        sermon.archived_at ? h('p', null, h('span', { class: 'pill pill-warn' }, 'Archived')) : null,
        h('ul', { class: 'chips', 'aria-label': 'Scripture and tags' },
          ...(sermon.scripture_references || []).map(ref => h('li', { class: 'chip chip-ref' }, ref)),
          ...(sermon.tags || []).map(tag => h('li', { class: 'chip' }, tagLink(tag, sermon)))),
        scriptureEditor(ctx, owner)),
      editor
        ? h('div', { class: 'detail-actions' },
          h('button', { type: 'button', class: 'btn', 'data-action': 'edit', onclick: ctx.edit }, 'Edit'),
          ctx.mergeSermon ? mergeButton(ctx, false) : null,
          sermon.archived_at ? null : h('button', { type: 'button', class: 'btn', 'data-action': 'log', onclick: ctx.logPreaching }, 'Add preaching'),
          h('button', { type: 'button', class: 'btn', 'data-action': sermon.archived_at ? 'restore' : 'archive', onclick: sermon.archived_at ? ctx.restore : ctx.archive },
            sermon.archived_at ? 'Restore' : 'Archive'))
        : h('p', { class: 'view-only' }, 'View-only access')),
    sermonTabs(sermon, ctx.tab, ctx.q, route),
    ctx.tab === 'notes' ? ctx.notes : h('div', { class: 'detail-grid' },
      h('div', { class: 'detail-main' },
        h('section', { 'aria-labelledby': 'history-title' },
          h('h2', { id: 'history-title' }, 'Preaching history ', h('span', { class: 'count' }, `(${history.total})`)),
          historyGroupsView(history.groups, { editor, editEvent: history.editEvent, archived: sermon.archived_at })),
        h('section', { 'aria-labelledby': 'about-title' },
          h('h2', { id: 'about-title' }, 'About this sermon'),
          sermon.description ? h('p', { class: 'description' }, sermon.description) : h('p', { class: 'muted' }, 'No description yet.')),
        tagEditorSection({ sermon, editor, state: ctx.tags, themed: false, actions: ctx.tagActions })),
      h('aside', { class: 'detail-side' },
        notesSection(sermon, { themed: false }),
        h('section', { 'aria-labelledby': 'versions-title' },
          h('h2', { id: 'versions-title' }, 'Versions'),
          (sermon.versions || []).length
            ? h('ul', { class: 'versions' }, ...sermon.versions.map(version => versionCard(version, ctx)))
            : h('p', { class: 'muted' }, 'No versions attached yet.'),
          manageDocsButton(editor, ctx)),
        h('section', { 'aria-labelledby': 'record-title' },
          h('h2', { id: 'record-title' }, 'Record'),
          h('dl', { class: 'facts' },
            h('dt', null, 'Added'), h('dd', null, formatStamp(sermon.created_at) || '—'),
            h('dt', null, 'Last edited'), h('dd', null, formatStamp(sermon.updated_at) || '—'),
            h('dt', null, 'Preached'), h('dd', null, plural(history.total, 'time')),
            h('dt', null, 'Locations'), h('dd', null, plural(history.groups.length, 'location')))))));
}
