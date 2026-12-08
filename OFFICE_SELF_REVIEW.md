COMMIT 3cb5e29dc3f1608112eb4f488669f317c764f1f7
ROUND 1
LENS edge-cases reviewed
LENS test-strength reviewed
LENS platform skipped diff touches no scripts, CI, packaging or OS/process code beyond a schema check script
FINDING low edge-cases src/auth/invite-email.ts:70 | blank inviter name produced a leading-space sentence | fixed tests/invite.test.mjs mutation=not-required
FINDING low edge-cases src/auth/invites.ts:60 | a failed email still consumes one of the 20 sends | dismissed matches the requirement that every create or resend counts
FINDING low edge-cases src/auth/invites.ts:300 | HEAD on /invite/accept returns 404 | dismissed only GET and POST are used by links and forms
