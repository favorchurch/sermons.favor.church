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
| `POST /invitations` `{email, role}` | 201 `{invitation_id, role, invited_email, token, accept_url, acceptance_endpoint, expires_in_seconds, email: {status}}`. 409 `member_exists`, 429 `invite_limit_reached`. |
| `GET /invitations` | 200 `{invitations: [{id, email, role, created_at, expires_at, expired, invited_by, send_count, last_sent_at, email_status, can_manage}]}`. Unaccepted, unrevoked invites, newest first, expired ones flagged. No token or hash. |
| `POST /invitations/:id/resend` | 200, same shape as create. 404, 403, 409 `invitation_not_pending`, 409 `member_exists`, 429. |
| `POST /invitations/:id/revoke` (also `DELETE /invitations/:id`) | 200 `{invitation_id, revoked: true}`. Revoking an already revoked invite is also 200 and writes no second audit row. 404, 403, 409 `invitation_not_pending` (already accepted). |
| `POST /api/invitations/accept` `{token}` | The code path, unchanged: 200 `{workspace_id, role}`, 404 `invitation_not_available`, 409 `already_a_member`. |
| `GET /invite/<token>` | The email link. 303 to `/invite` with the token parked in a cookie (below). |
| `GET /invite`, `POST /invite/accept` | The accept page (below). |

`email.status` is `sent`, `disabled` (mode off), `suppressed` or `failed`. The list shows the same values as `email_status`, or `pending` while an attempt is unresolved. Whatever the status is, the response carries the token so the inviter can pass the code on by hand.

## Limits and expiry

- 20 creates plus resends per workspace in a rolling 24 hours. The 21st gets 429 `invite_limit_reached`. The count lives in `invitation_sends` (migration `0015_invitation_sends.sql`), one row per create or resend. The cap is checked inside the same statement that writes the invite, so concurrent requests cannot go over. Revoking does not count. Invitations made before the migration were backfilled as sends.
- An invite expires 7 days after it was created or last resent. This applies to the link and the code, because both go through one redeem function.
- Resend replaces the token hash, so the old token (link or code) stops working at once, and restarts the 7-day expiry. An expired invite can be resent.
- Revoked, expired, replaced and used invites all behave as "not available" on both paths.

## Email

Delivery uses the Cloudflare `send_email` binding `INVITE_EMAIL` (declared at the top level and in both environments of `wrangler.jsonc`, which must stay free of comments because tests parse it as plain JSON). Code is in `src/auth/invite-email.ts`.

| `INVITE_EMAIL_MODE` | Behavior |
| --- | --- |
| `off` (default, and anything unrecognised) | Nothing is sent. `email.status: "disabled"`. |
| `staff_only` | Sent only when the recipient's domain is exactly `favor.church`. Anyone else is `suppressed`. |
| `on` | Sent to any recipient. |

- `INVITE_EMAIL_FROM` is the sender (default `invites@favor.church`). A sender outside `favor.church` is refused (`failed`).
- The recipient must be a plain mailbox (no quotes, commas, angle brackets). Otherwise it is `suppressed`.
- The message is plain text, base64 encoded, with workspace and inviter names stripped of control characters. A non-ASCII subject is RFC 2047 encoded.
- Delivery never throws and never logs. A failure is recorded as `failed` and the invite stays valid.
- The first real send needs Cloudflare Email sending enabled for the `favor.church` sender and the mode changed in staging or production. That needs Rico's OK and is not part of this change. Tests use a fake binding and never reach a network.

## Accept link and page

The link is `PUBLIC_ORIGIN/invite/<token>`.

1. `GET /invite/<token>` does no lookup. A well-formed token is parked in an HttpOnly `__Host-sb_invite` cookie for 15 minutes and the visitor gets 303 to `/invite`. A malformed token gets the same redirect without a cookie. A real and an unknown token get identical answers, and the redirect response has `Referrer-Policy: no-referrer`.
2. `GET /invite` (and `/invite/accept`) has no scripts. A signed-out visitor, or one with no parked token, gets the same static page whatever the token: a button, or a paste-a-code field when no token is parked. A signed-in visitor with a parked token has it validated: if it is theirs the page names the workspace (HTML-escaped) and role above the Accept button. If it belongs to another address they get the wrong-account message (403). An unusable one gets the generic page (404) and the parked cookie is cleared.
3. `POST /invite/accept` (form post, same origin only, otherwise 403), using the posted code or the parked token:
   - Signed out: the token stays parked and the visitor is sent to Google sign-in, which returns to `/invite`.
   - Signed in: the shared redeem function runs. Success, or already a member, goes to `/` and clears the cookie.
   - Signed in as a different account than the invited email: 403 with a plain message naming the invited address masked (`p***@e***.org`). The token stays parked so the right account can resume after switching.
   - Any other failure (unknown, expired, revoked, replaced or used) is one generic "this invitation cannot be used" page (404) that does not say which.
4. The signed-in account's verified email must equal the invited email. The JSON code path (`POST /api/invitations/accept`) answers a wrong account with the generic 404.

## Logging

The token appears only in the create and resend responses, the email body and the parked cookie. It is not logged, stored (only its SHA-256 is), listed or put in audit rows. The Worker's catch-all returns a generic 503.

## Audit

`invitation.create`, `invitation.resend`, `invitation.revoke`, `invitation.accept` in `audit_events`, with no details.

## Not covered here

The People & Access UI for the list, Resend and Revoke is Phase B. The new routes still need rows in the `scripts/staging-qa.mjs` route table, and `docs/auth-handoff.md` and `docs/pilot.md` still say "no email" and "cannot be listed".

## Known limit

`GET /invitations` returns at most 200 pending invitations, newest first (`LIMIT 200` in `src/auth/invites.ts`), and gives no sign when the list was cut. Recorded in the Phase B invitations QA note, which is archived and listed in `docs/history.jsonl`.
