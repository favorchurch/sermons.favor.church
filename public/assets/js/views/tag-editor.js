// Tags on the sermon detail. Everyone who can open the sermon sees its tags. Owner, Admin and Editor also get the editor:
// the tags with a remove button, a box to add one, and the suggestions with Add and Hide. Accepted and typed tags look
// the same (solid pills); a suggestion is an outlined pill under its own heading, so the two are never confused.
// The server decides every write: this file only draws the state app.js hands it.
import { h } from '../dom.js';
import { MAX_TAGS, tagCountLine } from '../tags-model.js';
import { tagHref } from '../router.js';

/** The "N of 20" line shows only when the limit is near, so it is not a second copy of the count in the heading. */
const COUNT_FROM = MAX_TAGS - 2;
import { lineIcon } from './covers.js';

const hide = el => el.setAttribute('hidden', '');
const show = el => el.removeAttribute('hidden');

/** A tag's name is a link to All Sermons filtered on it, the same address the header chips use. */
const tagName = (name, sermon) => h('a', {
  class: 'tag-pill-name tag-pill-link', href: tagHref(name, { archived: Boolean(sermon.archived_at) }), 'data-tag-link': name, title: `All sermons tagged ${name}`, 'aria-label': `All sermons tagged ${name}`
}, name);

function readOnlyTags(sermon) {
  const tags = sermon.tags || [];
  return tags.length
    ? h('ul', { class: 'tag-edit-list', role: 'list', 'aria-label': 'Tags on this sermon' },
      ...tags.map(name => h('li', { class: 'tag-pill is-read-only', 'data-tag-name': name }, tagName(name, sermon))))
    : h('p', { class: 'muted', 'data-tags-empty': '' }, 'No tags yet.');
}

function activeTags(tags, ctx, sermon) {
  if (!tags.length) return h('p', { class: 'muted', 'data-tags-empty': '' }, 'No tags yet.');
  return h('ul', { class: 'tag-edit-list', role: 'list', 'aria-label': 'Tags on this sermon' },
    ...tags.map((tag, index) => h('li', { class: 'tag-pill', 'data-tag-name': tag.name, 'data-tag-id': tag.id },
      tagName(tag.name, sermon),
      h('button', {
        type: 'button', class: 'tag-pill-button', 'data-action': 'remove-tag', 'data-focus-key': `tag-remove-${tag.id}`,
        'aria-label': `Remove tag ${tag.name}`, onclick: () => ctx.remove(index)
      }, lineIcon('close', 14)))));
}

function suggestions(list, ctx) {
  if (!list.length) return h('p', { class: 'muted', 'data-suggestions-empty': '' }, 'No suggestions right now.');
  return h('ul', { class: 'tag-suggest-list', role: 'list', 'aria-label': 'Suggested tags' },
    ...list.map((suggestion, index) => h('li', { class: 'tag-suggest', 'data-suggestion': suggestion.name },
      h('button', {
        type: 'button', class: 'tag-suggest-add', 'data-action': 'accept-tag', 'data-focus-key': `suggest-accept-${index}`,
        'aria-label': `Add suggested tag ${suggestion.name}`, onclick: () => ctx.accept(index)
      }, lineIcon('plus', 14), h('span', { class: 'tag-pill-name' }, suggestion.name)),
      // A word, not the × of Remove: hiding a suggestion and deleting a tag are different acts.
      h('button', {
        type: 'button', class: 'tag-suggest-hide', 'data-action': 'hide-tag', 'data-focus-key': `suggest-hide-${index}`,
        'aria-label': `Hide suggested tag ${suggestion.name}`, onclick: () => ctx.hide(index)
      }, 'Hide'))));
}

function addForm(ctx, error) {
  const input = h('input', {
    id: 'tag-add-input', class: 'input', type: 'text', name: 'tag', autocomplete: 'off', value: ctx.state.draft, 'data-focus-key': 'tag-add-input',
    'aria-describedby': 'tag-error', 'aria-invalid': ctx.state.error ? 'true' : null,
    // Typing clears a message about the last attempt, and the box keeps what was typed through a redraw.
    oninput: () => { ctx.setDraft(input.value); if (!error.hasAttribute('hidden')) { hide(error); input.removeAttribute('aria-invalid'); } }
  });
  return h('form', { class: 'tag-add', 'data-tag-form': '', novalidate: true, onsubmit: event => { event.preventDefault(); ctx.add(input.value); } },
    h('label', { class: 'tag-add-label', for: 'tag-add-input' }, 'Add a tag'),
    h('div', { class: 'tag-add-row' },
      input,
      h('button', { type: 'submit', class: 'btn btn-touch', 'data-action': 'add-tag', 'data-focus-key': 'tag-add-button' }, lineIcon('plus', 16), 'Add tag')));
}

function editorBody(ctx) {
  const { state, sermon } = ctx;
  if (state.phase === 'loading') return h('p', { class: 'muted', role: 'status', 'data-tags-loading': '' }, 'Loading tags…');
  if (state.phase === 'failed') {
    return h('div', { class: 'tag-failed' },
      h('p', { class: 'form-error', role: 'alert', 'data-tag-error': '' }, state.error),
      h('button', { type: 'button', class: 'btn btn-touch', 'data-action': 'retry-tags', onclick: ctx.retry }, 'Try again'));
  }
  const { tags, suggested } = state.data;
  const error = h('p', { class: 'form-error', id: 'tag-error', role: 'alert', 'data-tag-error': '', hidden: state.error ? null : true }, state.error);
  return h('div', { class: 'tag-editor-body' },
    activeTags(tags, ctx, sermon),
    addForm(ctx, error),
    error,
    tags.length >= COUNT_FROM ? h('p', { class: 'tag-count muted', 'data-tag-count': '' }, tagCountLine(tags.length)) : null,
    h('div', { class: 'tag-suggest-block' },
      h('h3', { class: 'sub-heading', id: 'tag-suggest-title' }, 'Suggested tags'),
      h('p', { class: 'hint' }, 'Add one to use it. A hidden one can still be typed in.'),
      suggestions(suggested, ctx)));
}

/** The Tags section of the sermon detail. `themed` is layouts A and C (section-heading classes), else the Original layout. */
export function tagEditorSection({ sermon, editor, state, themed, actions }) {
  const count = editor && state?.phase === 'ready' ? state.data.tags.length : (sermon.tags || []).length;
  return h('section', {
    class: themed ? 'detail-section tag-editor' : 'tag-editor', 'aria-labelledby': 'tags-title', 'data-tag-editor': editor ? 'edit' : 'view',
    'aria-busy': state?.busy ? 'true' : null
  },
    h('h2', { class: themed ? 'section-heading' : null, id: 'tags-title', tabindex: '-1' }, 'Tags ', h('span', { class: 'count' }, `(${count})`)),
    editor && state ? editorBody({ ...actions, state, sermon }) : readOnlyTags(sermon));
}
