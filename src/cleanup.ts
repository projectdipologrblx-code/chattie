import type { Env } from "./types";
import { OPEN_APPEAL } from "./appeals";
import { randomId } from "./security";

// Retention: a flag is deleted once retention_expires_at has passed, unless it
// belongs to a case that is not resolved. NULL expiry means keep. Cases and audit rows stay.
const ELIGIBLE = `retention_expires_at<=datetime('now') AND NOT EXISTS (
  SELECT 1 FROM case_flags cf JOIN moderation_cases c ON c.case_id=cf.case_id
  WHERE cf.flag_id=moderation_flags.flag_id AND (c.status<>'resolved'
    OR EXISTS (SELECT 1 FROM appeals p WHERE p.case_id=c.case_id AND p.status IN ${OPEN_APPEAL})))`;

export async function cleanupExpiredFlags(env: Env): Promise<void> {
  // One transaction, so the audit count matches the delete and reruns add nothing.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO owner_audit_logs(audit_id,actor_user_id,event_type,outcome,metadata_json)
      SELECT ?,'system','retention.flags.deleted','success',json_object('count',count(*))
      FROM moderation_flags WHERE ${ELIGIBLE} HAVING count(*)>0`).bind(randomId("audit_")),
    env.DB.prepare(`DELETE FROM moderation_flags WHERE ${ELIGIBLE}`)
  ]);
}
