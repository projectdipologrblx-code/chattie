-- Owner sessions, moderator appointments and case/flag links.
-- The Owner credential is NOT stored in D1 (see README: Owner setup).
CREATE TABLE IF NOT EXISTS owner_sessions (
  token_hash TEXT PRIMARY KEY,
  credential_fingerprint TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS moderators (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  appointed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS case_flags (
  case_id TEXT NOT NULL REFERENCES moderation_cases(case_id) ON DELETE CASCADE,
  flag_id TEXT NOT NULL UNIQUE REFERENCES moderation_flags(flag_id) ON DELETE CASCADE,
  PRIMARY KEY(case_id, flag_id)
);

CREATE INDEX IF NOT EXISTS idx_audit_actor ON owner_audit_logs(actor_user_id, created_at);

-- The audit log is append-only.
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON owner_audit_logs BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON owner_audit_logs BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
