// Thin same-origin JSON client. Errors carry only the status, the server's error code and
// the offending field name. Server text is never shown to people, so nothing sensitive can leak into the UI.
export class ApiError extends Error {
  constructor(status, code = 'error', field = null) {
    super(code);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export function createApi({ fetchImpl = (...args) => fetch(...args) } = {}) {
  async function request(method, path, body, rawType, headers = {}) {
    let response;
    try {
      response = await fetchImpl(path, {
        method,
        credentials: 'same-origin',
        headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': rawType || 'application/json' }), ...headers },
        body: body === undefined ? undefined : rawType ? body : JSON.stringify(body)
      });
    } catch {
      throw new ApiError(0, 'network');
    }
    let data = null;
    try { data = await response.json(); } catch { /* empty or non-JSON body */ }
    if (!response.ok) throw new ApiError(response.status, typeof data?.error === 'string' ? data.error : 'error', typeof data?.field === 'string' ? data.field : null);
    return data;
  }
  return {
    get: path => request('GET', path),
    /** `headers` adds request headers, such as the Idempotency-Key that lets a retried POST return its first result. */
    post: (path, body, { headers } = {}) => request('POST', path, body ?? {}, undefined, headers),
    patch: (path, body) => request('PATCH', path, body),
    delete: path => request('DELETE', path),
    /** Raw bytes (a File or ArrayBuffer), for PDF or thumbnail upload. */
    postBinary: (path, body, contentType, { headers } = {}) => request('POST', path, body, contentType, headers)
  };
}

const FIELD_LABELS = {
  title: 'title', series_name: 'series', description: 'description', tags: 'tags', scripture_references: 'Scripture references',
  preached_on: 'date', date_precision: 'date precision', occasion: 'occasion', place_id: 'location', version_id: 'version', display_name: 'location name', city: 'city', country: 'country', cover: 'cover', name: 'name',
  q: 'search', label: 'version name', target_place_id: 'location to merge into', target_sermon_id: 'sermon to merge into', alias: 'alias', email: 'email', role: 'role'
};

// Fixed text for the codes the Settings screens can meet. Anything unknown falls back to the status text.
const CODE_TEXT = {
  invite_limit_reached: 'This workspace has reached its limit of 20 invitations a day. Try again tomorrow.',
  member_exists: 'That person is already a member of this workspace.',
  invitation_not_pending: 'That invitation was already accepted or removed. The list is up to date now.',
  not_deleted: 'That sermon is not in Trash any more. The list is up to date now.',
  invalid_invitation: 'Check the email address and role, then try again.',
  invalid_workspace_name: 'The name must be 3 to 120 characters.',
  invalid_membership_change: 'That role change is not allowed.',
  membership_changed: 'That person’s access changed while you were working. Reload and try again.',
  invalid_row_state: 'That row changed while you were working. Reload the list and try again.',
  not_a_pdf: 'That file is not a PDF.',
  not_an_image: 'Choose a PNG, JPEG or WebP image.',
  unsupported_media_type: 'That file is not a PDF.',
  too_large: 'That file is over the size limit.',
  duplicate_occasion: 'This sermon is already logged for that location and date.',
  pdf_already_uploaded: 'This version already has a file. Add a new version to use a different one.',
  not_pdf_version: 'Only PDF versions can hold an uploaded file.',
  not_awaiting_consent: 'This version is not waiting for consent any more. Reload and try again.',
  nothing_to_revoke: 'There is nothing to revoke for this version.',
  state_changed: 'This version changed while you were working. Reload and try again.',
  revoked: 'Access to this version has been revoked.',
  place_changed: 'That location changed while you were working. Reload and try again.',
  label_in_use: 'This sermon already has a version with that name.',
  source_locked: 'This version’s source can no longer be changed.',
  invalid_layout: 'That layout option is not available.',
  target_archived: 'That sermon is archived. Restore it first, or choose another sermon to merge into.',
  sermon_changed: 'One of these sermons changed while you were working. Show what will change again, then confirm.',
  sermon_merged: 'This sermon was already merged into another one. Open the sermon it was merged into.',
  tag_limit: 'A sermon can have up to 20 tags. Remove one to add another.',
  google_notes_not_set_up: 'Google Docs and Drive notes are not set up for this workspace yet.',
  too_many_notes: 'This preaching already has the most notes it can hold.',
  idempotency_key_reused: 'This note was already used for a different upload. Remove it and add it again.',
  not_a_docx: 'That file is not a Word (.docx) document.',
  unreadable: 'That file could not be read.',
  no_text: 'That file has no text to read.',
  text_too_large: 'That file has too much text to keep.'
};

/** Plain-language message for an ApiError. Only the status and a known code ever shape the text. */
export function describeError(error) {
  if (error?.name === 'IncompleteListError') return error.message;
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again in a moment.';
  const { status, code, field } = error;
  if (status === 401) return 'Your session has ended. Sign in again to continue.';
  if (Object.hasOwn(CODE_TEXT, code) && (status !== 400 || field === null || code === 'tag_limit')) return CODE_TEXT[code];
  if (status === 413) return CODE_TEXT.too_large;
  if (status === 415) return CODE_TEXT.not_a_pdf;
  if (status === 422) return CODE_TEXT.unreadable;
  if (status === 403) return 'You don’t have permission to change this workspace.';
  if (status === 404) return 'That item no longer exists, or you don’t have access to it.';
  if (status === 400) {
    const label = FIELD_LABELS[field];
    if (code === 'precision_mismatch') return 'The date doesn’t match the precision you chose.';
    return label ? `Check the ${label} and try again.` : 'Check what you entered and try again.';
  }
  if (status === 409) {
    if (code === 'already_archived') return 'That sermon is already archived.';
    if (code === 'not_archived') return 'That sermon is not archived.';
    if (code === 'name_in_use' || code === 'name_taken') return 'That name is already in use.';
    return 'That changed while you were working. Reload and try again.';
  }
  if (status === 429) return 'Too many requests. Wait a moment and try again.';
  return 'Something went wrong on our side. Try again in a moment.';
}
