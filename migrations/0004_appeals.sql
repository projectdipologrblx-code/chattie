ALTER TABLE moderation_actions ADD COLUMN case_id TEXT REFERENCES moderation_cases(case_id);
CREATE TABLE appeals (
  appeal_id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL UNIQUE REFERENCES moderation_actions(action_id),
  case_id TEXT NOT NULL REFERENCES moderation_cases(case_id),
  user_id TEXT NOT NULL REFERENCES users(user_id),
  explanation TEXT NOT NULL,
  evidence_text TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','under_review','awaiting_info','upheld','reduced','reversed','closed')),
  info_request TEXT,
  info_response TEXT,
  decision_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
