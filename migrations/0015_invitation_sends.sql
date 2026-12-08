-- One row per invitation email attempt (create or resend). It is the 20-per-24h
-- counter for a workspace and records what delivery did, never the token or the
-- message. delivery: pending until the attempt resolves, then sent, suppressed
-- (mode or recipient rules), off (INVITE_EMAIL_MODE=off) or failed.
PRAGMA foreign_keys = ON;

CREATE TABLE invitation_sends (
  id TEXT PRIMARY KEY,
  invitation_id TEXT NOT NULL REFERENCES workspace_invitations(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('create','resend')),
  delivery TEXT NOT NULL DEFAULT 'pending' CHECK(delivery IN ('pending','sent','suppressed','off','failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_invitation_sends_window ON invitation_sends(workspace_id, created_at);
CREATE INDEX idx_invitation_sends_invitation ON invitation_sends(invitation_id, created_at);

-- Invitations made before this migration count toward the same 24h limit.
INSERT INTO invitation_sends(id, invitation_id, workspace_id, kind, delivery, created_at)
SELECT lower(hex(randomblob(16))), id, workspace_id, 'create', 'off', created_at FROM workspace_invitations;
