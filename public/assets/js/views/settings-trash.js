// Trash: sermons that were deleted from the workspace, newest deletion first, each with a Restore button.
// Restoring clears the deletion and nothing else, so the sermon returns with its preachings, versions and tags (and
// stays archived if it was archived). Owner, Admin and Editor only; the server refuses everyone else.
import { h } from '../dom.js';
import { ApiError, describeError } from '../api.js';
import { formatStamp, plural } from '../format.js';
import { panel, sectionBox } from './panel.js';

function trashRow(sermon, ctx, reload) {
  const error = h('p', { class: 'form-error', role: 'alert', tabindex: '-1', hidden: true, 'data-trash-error': '' });
  const restore = h('button', {
    type: 'button', class: 'btn', 'data-action': 'restore', 'aria-label': `Restore ${sermon.title}`,
    onclick: async () => {
      if (restore.hasAttribute('disabled')) return;
      restore.setAttribute('disabled', '');
      error.setAttribute('hidden', '');
      try {
        await ctx.client.undeleteSermon(sermon.id);
      } catch (failure) {
        restore.removeAttribute('disabled');
        error.textContent = describeError(failure);
        error.removeAttribute('hidden');
        error.focus();
        // A sermon that is no longer in Trash (restored elsewhere, or merged away) is gone from the list too.
        if (failure instanceof ApiError && [404, 409].includes(failure.status)) {
          ctx.toast(describeError(failure));
          await reload({ quiet: true });
        }
        return;
      }
      ctx.toast(sermon.archived_at
        ? `Restored “${sermon.title}” to the Library. It is still archived.`
        : `Restored “${sermon.title}” to the Library.`);
      // The Library list must show it again before the person goes back there.
      await ctx.refreshLibrary();
      await reload({ quiet: true });
    }
  }, 'Restore');
  const details = [
    sermon.series_name,
    sermon.scripture_references?.length ? sermon.scripture_references.join(', ') : null,
    plural(sermon.event_count || 0, 'preaching'),
    `Deleted ${formatStamp(sermon.deleted_at) || 'on an unknown date'}`
  ].filter(Boolean);
  return h('li', { class: 'trash-row', 'data-trash-item': sermon.id },
    h('div', { class: 'trash-main' },
      h('p', { class: 'trash-title' }, sermon.title, sermon.archived_at ? h('span', { class: 'pill pill-warn' }, 'Archived') : null),
      h('p', { class: 'muted trash-meta' }, details.join(' · '))),
    h('div', { class: 'row-actions' }, restore),
    error);
}

export function trashSection(ctx) {
  const { node } = panel({
    label: 'trash',
    load: () => ctx.client.listTrash(),
    render: (sermons, reload) => (sermons.length
      ? h('ul', { class: 'trash-list', 'aria-label': 'Deleted sermons' }, ...sermons.map(sermon => trashRow(sermon, ctx, reload)))
      : h('p', { class: 'muted', 'data-trash-empty': '' }, 'Trash is empty. A sermon you delete from its Edit sermon window waits here until you restore it.'))
  });
  return sectionBox('trash-title', 'Trash',
    'Sermons deleted from this workspace. Restore one to put it back in the Library with its preachings, versions and tags.', node);
}
