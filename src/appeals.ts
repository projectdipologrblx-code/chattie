import type { Env } from "./types";
import type { Actor } from "./cases";
import type { Permission } from "./permissions";
import { audit, auditStatement, OWNER_ACTOR } from "./audit";
import { json, randomId } from "./security";

export const OPEN_APPEAL = "('submitted','under_review','awaiting_info')";
const text = (v: unknown, max = 1000) => typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null;
const read = async (r: Request) => (await r.json<Record<string, unknown>>().catch(() => null)) || {};
const bad = (error: string, status = 400) => json({ error }, status);
const log = (env: Env, caseId: string, actor: string, event: string, notes: string | null) =>
  env.DB.prepare("INSERT INTO moderation_case_logs(log_id,case_id,actor_user_id,event_type,notes) VALUES(?,?,?,?,?)")
    .bind(randomId("log_"), caseId, actor, event, notes);

/** The restricted user's own side. No staff identity is ever selected. */
export async function userAppeals(request: Request, env: Env, userId: string, path: string[]): Promise<Response> {
  if (!path.length && request.method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT m.action_id AS actionId, m.reason, m.created_at AS createdAt, m.expires_at AS expiresAt, p.appeal_id AS appealId,
       p.status, p.info_request AS infoRequest, p.decision_reason AS decision
       FROM moderation_actions m LEFT JOIN appeals p ON p.action_id=m.action_id
       WHERE m.user_id=? AND m.case_id IS NOT NULL ORDER BY m.rowid DESC LIMIT 20`).bind(userId).all();
    return json({ actions: results });
  }
  if (request.method !== "POST") return bad("Not found.", 404);
  const input = await read(request);
  if (!path.length) {
    const explanation = text(input.explanation), evidence = text(input.evidence, 2000);
    const action = await env.DB.prepare("SELECT case_id AS caseId FROM moderation_actions WHERE action_id=? AND user_id=? AND case_id IS NOT NULL")
      .bind(String(input.actionId), userId).first<{ caseId: string }>();
    if (!action) return bad("Action not found.", 404);
    if (!explanation) return bad("Explain your appeal in up to 1000 characters.");
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO appeals(appeal_id,action_id,case_id,user_id,explanation,evidence_text) VALUES(?,?,?,?,?,?)")
          .bind(randomId("appeal_"), String(input.actionId), action.caseId, userId, explanation, evidence),
        log(env, action.caseId, "system", "appeal_submitted", null),
        auditStatement(env, userId, "appeal.submitted", userId, { caseId: action.caseId, actionId: String(input.actionId) })
      ]);
    } catch (e) {
      if (String(e).includes("UNIQUE")) return bad("You already appealed this action.", 409);
      throw e;
    }
    return json({ ok: true }, 201);
  }
  const reply = text(input.text, 2000);
  const appeal = await env.DB.prepare("SELECT case_id AS caseId FROM appeals WHERE appeal_id=? AND user_id=? AND status='awaiting_info'")
    .bind(path[0], userId).first<{ caseId: string }>();
  if (!appeal || !reply) return bad("No information is being requested.", 409);
  await env.DB.batch([
    env.DB.prepare("UPDATE appeals SET info_response=?, status='under_review' WHERE appeal_id=?").bind(reply, path[0]),
    log(env, appeal.caseId, "system", "appeal_info_received", reply),
    auditStatement(env, userId, "appeal.info.received", userId, { appealId: path[0] })
  ]);
  return json({ ok: true });
}

export async function staffAppeals(request: Request, env: Env, path: string[], actor: Actor): Promise<Response> {
  const [, id, step] = path, who = actor.userId ?? OWNER_ACTOR;
  const needed: Permission = !step ? "appeals.view" : step === "decide" ? "appeals.decide" : "appeals.review";
  if (actor.permissions !== "all" && !actor.permissions.has(needed)) {
    await audit(env, who, "moderator.denied", null, { reason: needed }, "denied");
    return bad("You do not have permission to do that.", 403);
  }
  const select = `SELECT p.appeal_id AS appealId, p.case_id AS caseId, p.status, p.explanation, p.evidence_text AS evidence,
    p.info_response AS infoResponse, p.created_at AS createdAt, m.reason AS originalReason, m.expires_at AS expiresAt, u.username
    FROM appeals p JOIN moderation_actions m ON m.action_id=p.action_id JOIN users u ON u.user_id=p.user_id
    WHERE p.user_id IS NOT ?`;
  if (!id && request.method === "GET")
    return json({ appeals: (await env.DB.prepare(`${select} ORDER BY p.rowid DESC LIMIT 100`).bind(actor.userId).all()).results });
  const found = id ? await env.DB.prepare(`SELECT p.case_id AS caseId, p.status, p.user_id AS userId, p.action_id AS actionId, m.actor_user_id AS author
    FROM appeals p JOIN moderation_actions m ON m.action_id=p.action_id WHERE p.appeal_id=?`).bind(id)
    .first<{ caseId: string; status: string; userId: string; actionId: string; author: string }>() : null;
  if (!found || found.userId === actor.userId || request.method !== "POST") return bad("Appeal not found.", 404);
  if (!["submitted", "under_review", "awaiting_info"].includes(found.status)) return bad("Appeal is already decided.", 409);
  if (actor.userId && found.author === actor.userId) return bad("Someone else must handle an appeal against your own action.", 403);
  const input = await read(request);
  let status = "under_review", note: string | null = null;
  const changes = [];
  if (step === "request-info") {
    note = text(input.message);
    if (!note) return bad("Say what information you need.");
    status = "awaiting_info";
    changes.push(env.DB.prepare("UPDATE appeals SET info_request=? WHERE appeal_id=?").bind(note, id));
  } else if (step === "decide") {
    status = String(input.outcome); note = text(input.reason);
    if (!["upheld", "reduced", "reversed", "closed"].includes(status) || !note) return bad("Provide an outcome and a reason.");
    if (status === "reduced" || status === "reversed") {
      if (actor.userId && found.author === OWNER_ACTOR) return bad("Only the Owner can change an Owner restriction.", 403);
      let until = "datetime('now')";
      if (status === "reduced") {
        const hours = Number(input.hours);
        const ok = Number.isInteger(hours) && hours > 0 && await env.DB.prepare("SELECT 1 FROM moderation_actions WHERE action_id=? AND datetime(created_at,?)<expires_at")
          .bind(found.actionId, `+${hours} hours`).first();
        if (!ok) return bad("Reduced length must be shorter, in whole hours.");
        until = `datetime(created_at,'+${hours} hours')`;
      }
      changes.push(env.DB.prepare(`UPDATE moderation_actions SET expires_at=min(expires_at,${until}) WHERE action_id=?`).bind(found.actionId));
    }
    changes.push(env.DB.prepare("UPDATE appeals SET decision_reason=? WHERE appeal_id=?").bind(note, id));
  } else if (step !== "review") return bad("Not found.", 404);
  await env.DB.batch([...changes,
    env.DB.prepare("UPDATE appeals SET status=? WHERE appeal_id=?").bind(status, id),
    log(env, found.caseId, who, `appeal_${status}`, note),
    auditStatement(env, who, `appeal.${status}`, found.userId, { appealId: id, caseId: found.caseId })]);
  return json({ ok: true });
}
