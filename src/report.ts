import type { Env } from "./types";
import { auditStatement } from "./audit";
import { json, randomId } from "./security";

const CATEGORIES = ["harassment","threats","hate_speech","sexual_exploitation","scams","doxxing","spam","evasion","other"];

export const hashText = async (text: string) => Array.from(new Uint8Array(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), b => b.toString(16).padStart(2, "0")).join("");

/** A report never restricts anyone; it only adds to a case for human review. */
export async function fileReport(env: Env, roomId: string, reporter: string, reported: string,
  input: { category?: unknown; description?: unknown }, messages: string[]): Promise<Response> {
  const category = String(input.category), description = typeof input.description === "string" ? input.description.trim() : "";
  if (!CATEGORIES.includes(category) || description.length < 10 || description.length > 1000)
    return json({ error: "Choose a category and describe the incident in 10–1000 characters." }, 400);
  const recent = await env.DB.prepare("SELECT count(*) AS n FROM reported_chats WHERE reporter_user_id=? AND created_at>datetime('now','-1 day')")
    .bind(reporter).first<{ n: number }>();
  if ((recent?.n ?? 0) >= 5) return json({ error: "Daily report limit reached." }, 429);
  const id = `report_${roomId}_${reporter}`, log = randomId("log_");
  const openCase = "SELECT case_id FROM moderation_cases WHERE subject_user_id=? AND status='open' ORDER BY rowid LIMIT 1";
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO reported_chats(report_id,reporter_user_id,reported_user_id,category,description) VALUES(?,?,?,?,?)")
        .bind(id, reporter, reported, category, description),
      ...messages.map(m => env.DB.prepare("INSERT INTO report_evidence(evidence_id,report_id,evidence_text) VALUES(?,?,?)").bind(randomId("ev_"), id, m)),
      env.DB.prepare(`INSERT INTO moderation_cases(case_id,subject_user_id) SELECT ?,? WHERE NOT EXISTS (${openCase})`)
        .bind(randomId("case_"), reported, reported),
      env.DB.prepare(`INSERT INTO case_reports(case_id,report_id) SELECT case_id,? FROM (${openCase})`).bind(id, reported),
      env.DB.prepare("INSERT INTO moderation_case_logs(log_id,case_id,actor_user_id,event_type) SELECT ?,case_id,'system','report_added' FROM case_reports WHERE report_id=?").bind(log, id),
      auditStatement(env, reporter, "report.submitted", reported, { reportId: id })
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE")) return json({ error: "You already reported this conversation." }, 409);
    throw e;
  }
  return json({ status: "received" }, 201);
}
