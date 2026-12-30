PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','restricted','suspended','banned')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_credentials (
  credential_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS login_codes (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS recovery_credentials (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  salt TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS recovery_requests (
  request_id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(user_id),
  claimed_username TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS moderation_flags (
  flag_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id),
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  evidence_text TEXT NOT NULL,
  confidence REAL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  retention_expires_at TEXT
);

CREATE TABLE IF NOT EXISTS reported_chats (
  report_id TEXT PRIMARY KEY,
  reporter_user_id TEXT REFERENCES users(user_id),
  reported_user_id TEXT NOT NULL REFERENCES users(user_id),
  category TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS report_evidence (
  evidence_id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reported_chats(report_id) ON DELETE CASCADE,
  evidence_text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS moderation_cases (
  case_id TEXT PRIMARY KEY,
  subject_user_id TEXT NOT NULL REFERENCES users(user_id),
  status TEXT NOT NULL DEFAULT 'open',
  assigned_to TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS case_reports (
  case_id TEXT NOT NULL REFERENCES moderation_cases(case_id) ON DELETE CASCADE,
  report_id TEXT NOT NULL REFERENCES reported_chats(report_id) ON DELETE CASCADE,
  PRIMARY KEY(case_id, report_id)
);

CREATE TABLE IF NOT EXISTS moderation_actions (
  action_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id),
  actor_user_id TEXT,
  action_type TEXT NOT NULL,
  reason TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS moderation_case_logs (
  log_id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES moderation_cases(case_id) ON DELETE CASCADE,
  actor_user_id TEXT,
  event_type TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS support_requests (
  request_id TEXT PRIMARY KEY,
  claimed_username TEXT,
  category TEXT NOT NULL DEFAULT 'general',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS owner_audit_logs (
  audit_id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  event_type TEXT NOT NULL,
  subject_user_id TEXT,
  outcome TEXT NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reports_subject ON reported_chats(reported_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_flags_subject ON moderation_flags(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cases_subject ON moderation_cases(subject_user_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_created ON owner_audit_logs(created_at);
