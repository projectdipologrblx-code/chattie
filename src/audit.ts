import type { Env } from "./types";
import { randomId } from "./security";

/** actor_user_id value for Owner events. Real user IDs always start with "CHT-". */
export const OWNER_ACTOR = "OWNER";

/**
 * Returns a prepared statement so callers can put it in the same D1 batch
 * (one transaction) as the change it describes. Never pass secrets or message text.
 */
export function auditStatement(env: Env, actor: string | null, event: string, subject: string | null = null,
  metadata: Record<string, unknown> | null = null, outcome = "success") {
  return env.DB.prepare(
    "INSERT INTO owner_audit_logs(audit_id,actor_user_id,event_type,subject_user_id,outcome,metadata_json) VALUES(?,?,?,?,?,?)"
  ).bind(randomId("audit_"), actor, event, subject, outcome, metadata ? JSON.stringify(metadata) : null);
}

export async function audit(...args: Parameters<typeof auditStatement>): Promise<void> {
  await auditStatement(...args).run();
}
