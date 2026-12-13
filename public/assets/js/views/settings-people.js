// People & Access: members with role change and revoke, and the pending invitations with Resend and Revoke.
// An invitation is emailed. When the email did not go out (off, suppressed, failed) the response still carries the
// link and the one-time code, so the row shows them for the inviter to pass on by hand. They live only in this
// section's memory for this visit: the list never returns a token, so a row loaded later shows no link until it is resent.
import { h, field, openDialog } from '../dom.js';
import { ApiError, describeError } from '../api.js';
import { formatDay, formatStamp, plural } from '../format.js';
import { manilaToday } from '../add-preaching-model.js';
import { ROLE_LABELS, ROLE_ORDER, assignableRoles, canManageMember } from '../permissions.js';
import { Handled, actions, confirmDialog, dialogFooter, formErrorBox, wireForm } from './dialogs.js';
import { panel, sectionBox } from './panel.js';

const roleOptions = (roles, selected) => roles.map(role => h('option', { value: role, selected: role === selected }, ROLE_LABELS[role]));

function inviteDialog({ client, role, onIssued }) {
  const email = field({ label: 'Email address', name: 'email', type: 'email', required: true, maxlength: 254, autofocus: true, hint: 'The Google account they will sign in with.' });
  const roles = assignableRoles(role);
  const roleField = field({ label: 'Role', name: 'role', required: true, children: roleOptions(roles, roles.includes('viewer') ? 'viewer' : roles[0]) });
  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Create invitation');
  const form = h('form', { novalidate: true }, email.wrapper, roleField.wrapper, dialogFooter(formError, node));
  const opened = openDialog({ title: 'Invite someone', body: form, name: 'invite' });
  dialogApi.close = opened.close;
  let invitation = null;
  wireForm({
    form, submit, formError, dialog: opened, fields: { email, role: roleField },
    save: async () => {
      // QA11: the server answers a bad address with a bare invalid_invitation, so check it here and tie the message to the field.
      // Same rule as parseEmail in src/auth/security.ts.
      const address = email.control.value.trim();
      if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
        email.setError('Enter their full email address, for example name@example.org.');
        email.control.focus();
        throw new Handled();
      }
      invitation = await client.invite(address, roleField.control.value);
    },
    onDone: () => { const issued = invitation; invitation = null; return onIssued(issued); }
  });
  return opened;
}

function roleDialog({ client, member, actor, onDone }) {
  const roles = assignableRoles(actor);
  const roleField = field({ label: `Role for ${member.display_name}`, name: 'role', required: true, autofocus: true, children: roleOptions(roles, member.role) });
  const formError = formErrorBox();
  const dialogApi = { close: () => {} };
  const { submit, node } = actions(dialogApi, 'Save role');
  const form = h('form', { novalidate: true }, roleField.wrapper, dialogFooter(formError, node));
  const opened = openDialog({ title: 'Change role', body: form });
  dialogApi.close = opened.close;
  wireForm({ form, submit, formError, dialog: opened, onDone, fields: { role: roleField }, save: () => client.changeRole(member.account_id, roleField.control.value) });
  return opened;
}

const revokeDialog = ({ client, member, onDone }) => confirmDialog({
  title: 'Revoke access?',
  body: `${member.display_name} (${member.email}) will lose access to this workspace on their next request. Their other workspaces are not affected. You can invite them again later.`,
  confirmLabel: 'Revoke access', danger: true, onDone, save: () => client.revokeMember(member.account_id)
});

function memberRow(member, ctx, reload) {
  const self = member.account_id === ctx.state.account?.id;
  const manage = !self && canManageMember(ctx.state.role, member.role);
  const done = message => async () => { ctx.toast(message); await reload({ quiet: true }); };
  return h('tr', null,
    h('th', { scope: 'row', 'data-label': 'Name' }, member.display_name, self ? h('span', { class: 'pill' }, 'You') : null),
    h('td', { 'data-label': 'Email' }, member.email),
    h('td', { 'data-label': 'Role' }, ROLE_LABELS[member.role] || member.role),
    h('td', { 'data-label': 'Actions' }, manage ? h('div', { class: 'row-actions' },
      h('button', { type: 'button', class: 'btn', 'data-action': 'role', onclick: () => roleDialog({ client: ctx.client, member, actor: ctx.state.role, onDone: done('Role changed.') }) }, 'Change role'),
      h('button', { type: 'button', class: 'btn', 'data-action': 'revoke', onclick: () => revokeDialog({ client: ctx.client, member, onDone: done('Access revoked.') }) }, 'Revoke')) : null));
}

// How each email_status is worded. Only a real failure is red: "off" and "suppressed" are settings, not faults.
const EMAIL_STATUS = {
  sent: { label: 'Email sent', tone: 'good' },
  disabled: { label: 'Email not sent', tone: 'neutral', why: 'Email sending is off, so nothing was emailed.' },
  suppressed: { label: 'Email not sent', tone: 'neutral', why: 'No email was sent to this address.' },
  failed: { label: 'Email failed', tone: 'bad', why: 'The email could not be sent.' },
  pending: { label: 'Email sending', tone: 'neutral', why: '' }
};
const statusInfo = status => EMAIL_STATUS[status] || EMAIL_STATUS.disabled;
const roleLabel = role => ROLE_LABELS[role] || role;
const expiryDay = seconds => formatDay(manilaToday(new Date(seconds * 1000)));

/** A read-only box with a Copy button. The fallback when the clipboard is blocked is to select the text for the person. */
function copyBox({ id, label, value, copyLabel, action, toast, done, hint }) {
  const input = h('input', { id, type: 'text', readonly: true, value, class: 'token-input', autocomplete: 'off', spellcheck: 'false', 'data-invite-value': action });
  const copy = h('button', {
    type: 'button', class: 'btn', 'data-action': action, 'aria-label': `${copyLabel} for ${label}`,
    onclick: async () => {
      try { await navigator.clipboard.writeText(value); toast(done); }
      catch { input.focus?.(); input.select?.(); toast('Select the text and copy it.'); }
    }
  }, copyLabel);
  return h('div', { class: 'field invite-copy' },
    h('label', { for: id }, hint),
    h('div', { class: 'invite-copy-row' }, input, copy));
}

/** What the inviter hands on when the email did not go out: the link, and the one-time code behind it. */
function linkPanel(invite, issued, toast) {
  const info = statusInfo(issued.status);
  return h('div', { class: 'invite-link', 'data-invite-link': invite.id, 'data-invite-link-status': issued.status },
    h('p', { class: 'notice', role: 'status' }, `${info.why} Send ${invite.email} this link yourself.`.trim()),
    copyBox({ id: `invite-link-${invite.id}`, label: invite.email, value: issued.url, copyLabel: 'Copy link', action: 'copy-link', toast, done: 'Link copied.', hint: 'Invitation link' }),
    copyBox({ id: `invite-code-${invite.id}`, label: invite.email, value: issued.token, copyLabel: 'Copy code', action: 'copy-code', toast, done: 'Code copied.', hint: 'Or give them the one-time code to enter after they sign in' }),
    h('p', { class: 'hint' }, 'Works once, for 7 days. Resending replaces this link and code.'));
}

function inviteRow(invite, ctx, { links, resend, revoke }) {
  const info = statusInfo(invite.email_status);
  const issued = links.get(invite.id);
  const error = h('p', { class: 'form-error', role: 'alert', tabindex: '-1', hidden: true, 'data-invite-error': '' });
  const status = h('span', { class: 'form-status', role: 'status' });
  const resendButton = h('button', { type: 'button', class: 'btn', 'data-action': 'resend', 'aria-label': `Resend invitation to ${invite.email}`, onclick: () => resend(invite, { buttons: [resendButton, revokeButton], error, status }) }, 'Resend');
  const revokeButton = h('button', { type: 'button', class: 'btn', 'data-action': 'revoke-invite', 'aria-label': `Revoke invitation to ${invite.email}`, onclick: () => revoke(invite) }, 'Revoke');
  const needsLink = invite.email_status !== 'sent' && !issued;
  const sent = [
    `Invited by ${invite.invited_by}`,
    `Invited ${plural(invite.send_count || 0, 'time')}`,
    invite.last_sent_at ? `Last sent ${formatStamp(invite.last_sent_at)}` : null,
    invite.expired ? 'Expired' : `Expires ${expiryDay(invite.expires_at)}`
  ].filter(Boolean);
  return h('li', { class: 'invite-row', 'data-invite-id': invite.id, 'data-invite-email': invite.email, 'data-invite-status': invite.email_status, 'data-invite-expired': invite.expired ? 'true' : null },
    h('div', { class: 'invite-main' },
      h('p', { class: 'invite-email' }, invite.email),
      h('p', { class: 'invite-pills' },
        h('span', { class: 'pill' }, roleLabel(invite.role)),
        h('span', { class: `pill pill-${info.tone}`, 'data-invite-email-status': '' }, info.label),
        invite.expired ? h('span', { class: 'pill pill-warn', 'data-invite-expired-pill': '' }, 'Expired') : null),
      h('p', { class: 'muted invite-meta' }, sent.join(' · ')),
      invite.expired ? h('p', { class: 'hint' }, 'Resend to give them 7 more days.') : null),
    invite.can_manage
      ? h('div', { class: 'row-actions invite-actions' }, resendButton, revokeButton, status)
      : h('p', { class: 'hint' }, 'Only an Owner can resend or revoke an invitation for an Admin.'),
    error,
    issued ? linkPanel(invite, issued, ctx.toast) : null,
    invite.can_manage && needsLink && !invite.expired && invite.email_status !== 'pending' ? h('p', { class: 'hint', 'data-invite-needs-link': '' }, 'Resend to get a link you can share.') : null);
}

export function peopleSection(ctx) {
  const { node, reload } = panel({
    label: 'members',
    load: async () => (await ctx.client.listMembers()).sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.display_name.localeCompare(b.display_name)),
    render: members => h('div', { class: 'table-wrap' },
      h('table', { class: 'sermon-table people-table' },
        h('caption', { class: 'sr-only' }, 'Members of this workspace'),
        h('thead', null, h('tr', null, ...['Name', 'Email', 'Role', 'Actions'].map(label => h('th', { scope: 'col' }, label)))),
        h('tbody', null, ...members.map(member => memberRow(member, ctx, reload)))))
  });

  // The link and code of invitations created or resent during this visit, by invitation id. Dropped when the invitation
  // is sent by email, revoked or gone, and with the section itself.
  const links = new Map();
  const noteIssued = (issued, { created }) => {
    const email = issued.invited_email ?? '';
    const status = issued.email?.status;
    if (status === 'sent') {
      links.delete(issued.invitation_id);
      ctx.toast(created ? `Invitation emailed to ${email}.` : `Invitation emailed to ${email} again.`);
    } else {
      links.set(issued.invitation_id, { url: issued.accept_url, token: issued.token, status });
      ctx.toast(created ? `Invitation created for ${email}.` : `New link ready for ${email}.`);
    }
  };
  const pending = panel({
    label: 'invitations',
    load: () => ctx.client.listInvitations(),
    render: invitations => (invitations.length
      ? h('ul', { class: 'invite-list', 'aria-label': 'Pending invitations' }, ...invitations.map(invite => inviteRow(invite, ctx, { links, resend, revoke })))
      : h('p', { class: 'muted', 'data-invites-empty': '' }, 'No pending invitations.'))
  });
  /** After a new link appears, put keyboard focus on its Copy button, so the next key press can copy it. */
  const focusLink = id => pending.node.querySelector(`[data-invite-id="${id}"]`)?.querySelector('[data-action="copy-link"]')?.focus();

  async function resend(invite, { buttons, error, status }) {
    if (buttons[0].hasAttribute('disabled')) return;
    buttons.forEach(button => button.setAttribute('disabled', ''));
    error.setAttribute('hidden', '');
    status.textContent = 'Sending…';
    try {
      noteIssued(await ctx.client.resendInvitation(invite.id), { created: false });
    } catch (failure) {
      status.textContent = '';
      buttons.forEach(button => button.removeAttribute('disabled'));
      if (failure instanceof ApiError && [404, 409].includes(failure.status)) {
        // The invitation is gone or already used: say so and show the list as it is now.
        links.delete(invite.id);
        ctx.toast(describeError(failure));
        await pending.reload({ quiet: true });
        return;
      }
      error.textContent = describeError(failure);
      error.removeAttribute('hidden');
      error.focus();
      return;
    }
    await pending.reload({ quiet: true });
    focusLink(invite.id);
  }

  const revoke = invite => {
    let stale = null; // the invitation was accepted or removed elsewhere: say so, close, and show the list as it is now
    return confirmDialog({
      title: 'Revoke invitation?',
      body: `${invite.email} will no longer be able to join with this invitation. Its link and code stop working at once. You can invite them again later.`,
      confirmLabel: 'Revoke invitation', danger: true,
      save: async () => {
        try { await ctx.client.revokeInvitation(invite.id); }
        catch (failure) {
          if (!(failure instanceof ApiError && [404, 409].includes(failure.status))) throw failure;
          stale = failure;
        }
      },
      onDone: async () => {
        links.delete(invite.id);
        ctx.toast(stale ? describeError(stale) : 'Invitation revoked.');
        await pending.reload({ quiet: true });
      }
    });
  };

  const invite = h('button', {
    type: 'button', class: 'btn btn-primary', 'data-action': 'invite',
    onclick: () => inviteDialog({
      client: ctx.client, role: ctx.state.role,
      onIssued: async issued => { noteIssued(issued, { created: true }); await pending.reload({ quiet: true }); focusLink(issued.invitation_id); }
    })
  }, 'Invite someone');
  return sectionBox('people-title', 'People & Access',
    'Who can open this workspace, and the invitations still waiting to be accepted.',
    h('div', { class: 'section-actions' }, invite),
    h('h3', { id: 'members-title' }, 'Members'), node,
    h('h3', { id: 'invitations-title' }, 'Pending invitations'), pending.node);
}
