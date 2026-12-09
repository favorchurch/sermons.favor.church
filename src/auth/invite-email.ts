/** Invitation email delivery. Off unless INVITE_EMAIL_MODE says otherwise; nothing here logs or stores the accept link. */
import { readBinding, parseEmail } from './security.ts';

export type Delivery = 'sent' | 'suppressed' | 'off' | 'failed';
export type InviteMode = 'off' | 'staff_only' | 'on';

export const STAFF_DOMAIN = 'favor.church';
const DEFAULT_SENDER = 'invites@favor.church';
const SENDER_NAME = 'Sermon Bank';

/** Anything but an exact "staff_only" or "on" is off, so a typo never sends mail. */
export function inviteMode(env: unknown): InviteMode {
  const mode = readBinding(env, 'INVITE_EMAIL_MODE');
  return mode === 'on' || mode === 'staff_only' ? mode : 'off';
}

// Plain dot-atom mailbox, no quotes, commas, angle brackets or whitespace. Stricter than parseEmail on purpose: it is what reaches the SMTP envelope.
const MAILBOX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).toLowerCase();
}

function isStaff(address: string): boolean {
  return domainOf(address) === STAFF_DOMAIN;
}

/** One header-safe line: control characters (CR, LF, tabs) become spaces. */
function singleLine(text: string, max: number): string {
  return text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function utf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function headerText(text: string): string {
  return /^[\x20-\x7e]*$/.test(text) ? text : '=?UTF-8?B?' + utf8Base64(text) + '?=';
}

const ROLE_LABEL = { admin: 'an Admin', editor: 'an Editor', viewer: 'a Viewer' } as const;

export type InviteEmail = { to: string; workspaceName: string; inviterName: string; role: string; acceptUrl: string };

export function inviteSubject(workspaceName: string): string {
  return 'You are invited to ' + singleLine(workspaceName, 80) + ' on Sermon Bank';
}

export function inviteBody(mail: InviteEmail): string {
  const role = ROLE_LABEL[mail.role as keyof typeof ROLE_LABEL] ?? 'a member';
  return [
    (singleLine(mail.inviterName, 80) || 'Someone') + ' invited you to join "' + singleLine(mail.workspaceName, 80) + '" on Sermon Bank as ' + role + '.',
    '',
    'Accept the invitation:',
    mail.acceptUrl,
    '',
    'Sign in with the Google account for ' + mail.to + '. The link works once and expires in 7 days.',
    '',
    'If you were not expecting this, you can ignore this email.',
    ''
  ].join('\r\n');
}

function wrap76(text: string): string {
  return text.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

export function buildMime(from: string, mail: InviteEmail): string {
  return [
    'From: ' + SENDER_NAME + ' <' + from + '>',
    'To: ' + mail.to,
    'Subject: ' + headerText(inviteSubject(mail.workspaceName)),
    'Date: ' + new Date().toUTCString(),
    'Message-ID: <' + crypto.randomUUID() + '@' + domainOf(from) + '>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(utf8Base64(inviteBody(mail))),
    ''
  ].join('\r\n');
}

/** Cloudflare's EmailMessage only exists inside the Worker runtime. Elsewhere (unit tests) a plain object with the same fields is handed to the binding. */
async function makeMessage(from: string, to: string, raw: string): Promise<EmailMessage> {
  try {
    const { EmailMessage } = await import('cloudflare:email');
    return new EmailMessage(from, to, raw);
  } catch {
    return { from, to, raw } as unknown as EmailMessage;
  }
}

/** Never throws and never logs. A failure is reported as 'failed' and the caller falls back to the one-time code. */
export async function deliverInviteEmail(env: Env, mail: InviteEmail): Promise<Delivery> {
  const mode = inviteMode(env);
  if (mode === 'off') return 'off';
  const to = parseEmail(mail.to);
  if (!to || !MAILBOX.test(to)) return 'suppressed';
  if (mode === 'staff_only' && !isStaff(to)) return 'suppressed';
  const from = readBinding(env, 'INVITE_EMAIL_FROM') ?? DEFAULT_SENDER;
  const binding = Reflect.get(env, 'INVITE_EMAIL') as SendEmail | undefined;
  if (!MAILBOX.test(from) || !isStaff(from) || typeof binding?.send !== 'function') return 'failed';
  try {
    await binding.send(await makeMessage(from, to, buildMime(from, { ...mail, to })));
    return 'sent';
  } catch {
    return 'failed';
  }
}
