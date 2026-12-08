# Workspace invitations

Owner and Admin invite people by email. The email carries an accept link. The one-time code stays in the API response as a fallback. This file is the contract for the routes, the config and the email rules. [auth-handoff.md](auth-handoff.md) still describes sign-in and roles.

## Roles

| Action | Owner | Admin | Editor | Viewer |
| --- | --- | --- | --- | --- |
| Create, list, resend, revoke an invite to an Editor or Viewer | Yes | Yes | 403 | 403 |
| Create, resend, revoke an invite to an Admin | Yes | 403 | 403 | 403 |

Admins can list admin invites but cannot manage them (`can_manage: false`). The rule is `canInvite(actorRole, invitedRole)` in `src/auth/security.ts`. Non-members get 404 on every workspace path.

## Routes

All mutations need `Origin` equal to `PUBLIC_ORIGIN`. Workspace routes are under `/api/workspaces/:workspaceId`.

| Route | Result |
| --- | --- |
| `POST /invitations` `{email, role}` | 201 `{invitation_id, role, email, token, accept_url, acceptance_endpoint, expires_in_seconds, email_delivery}`. 409 `member_exists`, 429 `invite_limit_reached`. |
| `GET /invitations` | 200 `{invitations: [{id, email, role, created_at, expires_at, expired, invited_by, send_count, last_sent_at, delivery, can_manage}]}`. Unaccepted, unrevoked invites, newest first, expired ones flagged. No token or hash. |
| `POST /invitations/:id/resend` | 200, same shape as create. 404, 403, 409 `invitation_not_pending`, 409 `member_exists`, 429. |
| `DELETE /invitations/:id` | 200 `{invitation_id, revoked: true}`. 404, 403, 409 `invitation_not_pending`. |
| `POST /api/invitations/accept` `{token}` | The code path, unchanged: 200 `{workspace_id, role}`, 404 `invitation_not_available`, 409 `already_a_member`. |
| `GET /invite/accept`, `POST /invite/accept` | The accept page (below). |

`email_delivery` is `sent`, `suppressed`, `off` or `failed`. Whatever it says, the response carries the token so the inviter can pass the code on by hand.

## Limits and expiry

- 20 creates plus resends per workspace in a rolling 24 hours. The 21st gets 429 `invite_limit_reached`. The count lives in `invitation_sends` (migration `0013_invitation_sends.sql`), one row per create or resend. The cap is checked inside the same statement that writes the invite, so concurrent requests cannot go over. Revoking does not count. Invitations made before the migration were backfilled as sends.
- An invite expires 7 days after it was created or last resent. This applies to the link and the code, because both go through one redeem function.
- Resend replaces the token hash, so the old token (link or code) stops working at once, and restarts the 7-day expiry. An expired invite can be resent.
- Revoked, expired, replaced and used invites all behave as "not available" on both paths.

## Email

Delivery uses the Cloudflare `send_email` binding `INVITE_EMAIL` (declared at the top level and in both environments of `wrangler.jsonc`, which must stay free of comments because tests parse it as plain JSON). Code is in `src/auth/invite-email.ts`.

| `INVITE_EMAIL_MODE` | Behavior |
| --- | --- |
| `off` (default, and anything unrecognised) | Nothing is sent. `email_delivery: "off"`. |
| `staff_only` | Sent only when the recipient's domain is exactly `favor.church`. Anyone else is `suppressed`. |
| `on` | Sent to any recipient. |

- `INVITE_EMAIL_FROM` is the sender (default `invites@favor.church`). A sender outside `favor.church` is refused (`failed`).
- The recipient must be a plain mailbox (no quotes, commas, angle brackets). Otherwise it is `suppressed`.
- The message is plain text, base64 encoded, with workspace and inviter names stripped of control characters. A non-ASCII subject is RFC 2047 encoded.
- Delivery never throws and never logs. A failure is recorded as `failed` and the invite stays valid.
- The first real send needs Cloudflare Email sending enabled for the `favor.church` sender and the mode changed in staging or production. That needs Rico's OK and is not part of this change. Tests use a fake binding and never reach a network.

## Accept link and page

The link is `PUBLIC_ORIGIN/invite/accept#token=<token>`. The token is in the fragment, which browsers do not send to the server, so it stays out of access logs, Worker logs and Referer headers until the visitor presses the button.

1. `GET /invite/accept` returns the same page for every visitor and every token (the server never sees the token). A small inline script, allowed by hash in the CSP, copies the fragment into the form and removes it from the address bar. Without JavaScript the visitor pastes the code.
2. `POST /invite/accept` (form post, same origin only, otherwise 403):
   - Signed out: the token is parked in an HttpOnly `__Host-sb_invite` cookie for 15 minutes with no lookup, and the visitor is sent to Google sign-in. A real and an unknown token get the same answer. Sign-in then returns to `/invite/accept`, which reads the cookie.
   - Signed in: the shared redeem function runs. Success, or already a member, goes to `/`. Anything else is one generic "this invitation cannot be used" page (404). It does not say whether the token exists or why it failed.
3. The signed-in account's verified email must equal the invited email.

## Logging

The token appears only in the create and resend responses, the email body and the parked cookie. It is not logged, stored (only its SHA-256 is), listed or put in audit rows. The Worker's catch-all returns a generic 503.

## Audit

`invitation.create`, `invitation.resend`, `invitation.revoke`, `invitation.accept` in `audit_events`, with no details.

## Not covered here

The People & Access UI for the list, Resend and Revoke is Phase B. The new routes still need rows in the `scripts/staging-qa.mjs` route table, and `docs/auth-handoff.md` and `docs/pilot.md` still say "no email" and "cannot be listed".
