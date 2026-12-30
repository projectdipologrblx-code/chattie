import type { Env } from "./types";
import { audit, auditStatement, OWNER_ACTOR } from "./audit";
import type { Permission } from "./permissions";
import { RESTRICTION } from "./restrictions";
import { staffAppeals } from "./appeals";
import { json, randomId } from "./security";

/** Who is acting. userId is null for the Owner, who holds every permission. */
export type Actor = { userId: string | null; permissions: ReadonlySet<Permission> | "all" };

const MODERATOR_MAX_HOURS = 72;
const OWNER_MAX_HOURS = 720;
const LIVE_EVIDENCE = "(f.retention_expires_at IS NULL OR f.retention_expires_at>datetime('now'))";

type CaseRow = { caseId: string; subject: string; subjectUsername: string; status: string; assignedTo: string | null; createdAt: string; updatedAt: string };
const CASE_SELECT = `SELECT c.case_id AS caseId, c.subject_user_id AS subject, u.username AS subjectUsername, c.status,
  c.assigned_to AS assignedTo, c.created_at AS createdAt, c.updated_at AS updatedAt
  FROM moderation_cases c JOIN users u ON u.user_id=c.subject_user_id`;

const can = (actor: Actor, permission: Permission) => actor.permissions === "all" || actor.permissions.has(permission);
const actorId = (actor: Actor) => actor.userId ?? OWNER_ACTOR;

async function deny(env: Env, actor: Actor, reason: string, status = 403): Promise<Response> {
  if (actor.userId) {
    // Repeats within 10 minutes are not re-recorded: the audit log cannot be pruned.
    const seen = await env.DB.prepare(
      "SELECT 1 FROM owner_audit_logs WHERE actor_user_id=? AND event_type='moderator.denied' AND metadata_json=? AND created_at>datetime('now','-10 minutes')"
    ).bind(actor.userId, JSON.stringify({ reason })).first();
    if (!seen) await audit(env, actor.userId, "moderator.denied", null, { reason }, "denied");
  }
  return json({ error: "You do not have permission to do that." }, status);
}

/** Moderators never receive internal user IDs for case subjects. */
const present = (actor: Actor, row: CaseRow) => {
  const { subject, ...rest } = row;
  return actor.userId ? rest : { ...rest, subjectUserId: subject };
};

const logCase = (env: Env, caseId: string, actor: Actor, type: string, notes: string | null = null) =>
  env.DB.prepare("INSERT INTO moderation_case_logs(log_id,case_id,actor_user_id,event_type,notes) VALUES(?,?,?,?,?)")
    .bind(randomId("log_"), caseId, actorId(actor), type, notes);

const touch = (env: Env, caseId: string) =>
  env.DB.prepare("UPDATE moderation_cases SET updated_at=CURRENT_TIMESTAMP WHERE case_id=?").bind(caseId);

/** path is the part after /api/admin/ or /api/mod/. Returns null if it is not a case route. */
export async function caseRoutes(request: Request, env: Env, path: string[], actor: Actor): Promise<Response | null> {
  const method = request.method;
  const [resource, caseId, action] = path;
  const body = async () => (await request.json<Record<string, unknown>>().catch(() => null)) || {};
  const text = (value: unknown, max: number) => {
    const out = typeof value === "string" ? value.trim() : "";
    return out && out.length <= max ? out : null;
  };

  if (resource === "flags" && path.length === 1 && method === "GET") {
    if (!can(actor, "flags.review")) return deny(env, actor, "flags.review");
    const { results } = await env.DB.prepare(
      `SELECT f.flag_id AS flagId, u.username AS subjectUsername, f.category, f.severity, f.evidence_text AS evidenceText,
       f.created_at AS createdAt, cf.case_id AS caseId
       FROM moderation_flags f JOIN users u ON u.user_id=f.user_id LEFT JOIN case_flags cf ON cf.flag_id=f.flag_id
       WHERE ${LIVE_EVIDENCE} AND f.user_id IS NOT ? ORDER BY f.created_at DESC LIMIT 100`
    ).bind(actor.userId).all<{ flagId: string }>();
    await audit(env, actorId(actor), "evidence.flags.viewed", null, { flagIds: results.map(r => r.flagId) });
    return json({ flags: results });
  }

  if (resource === "appeals" && path.length <= 3) return staffAppeals(request, env, path, actor);
  if (resource !== "cases" || path.length > 3) return null;

  if (path.length === 1 && method === "GET") {
    const all = can(actor, "cases.assign");
    if (!all && !can(actor, "reports.view")) return deny(env, actor, "reports.view");
    const { results } = await env.DB.prepare(
      `${CASE_SELECT} WHERE c.subject_user_id IS NOT ?1 AND (?2=1 OR c.assigned_to=?1) ORDER BY c.updated_at DESC LIMIT 100`
    ).bind(actor.userId, all ? 1 : 0).all<CaseRow>();
    return json({ cases: results.map(r => present(actor, r)) });
  }

  if (path.length === 1 && method === "POST") {
    // Opening a case from a flag.
    if (!can(actor, "cases.assign") || !can(actor, "flags.review")) return deny(env, actor, "cases.assign+flags.review");
    const flagId = text((await body()).flagId, 80);
    const flag = flagId && await env.DB.prepare(`SELECT f.user_id AS userId FROM moderation_flags f WHERE f.flag_id=? AND ${LIVE_EVIDENCE}`)
      .bind(flagId).first<{ userId: string }>();
    if (!flag || flag.userId === actor.userId) return json({ error: "Flag not found." }, 404);
    const id = randomId("case_");
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO moderation_cases(case_id,subject_user_id) VALUES(?,?)").bind(id, flag.userId),
        env.DB.prepare("INSERT INTO case_flags(case_id,flag_id) VALUES(?,?)").bind(id, flagId),
        logCase(env, id, actor, "opened"),
        auditStatement(env, actorId(actor), "case.opened", flag.userId, { caseId: id, flagId })
      ]);
    } catch (e) {
      if (String(e).includes("UNIQUE")) return json({ error: "That flag already has a case." }, 409);
      throw e;
    }
    return json({ caseId: id }, 201);
  }

  const found = caseId ? await env.DB.prepare(`${CASE_SELECT} WHERE c.case_id=?`).bind(caseId).first<CaseRow>() : null;
  const conflicted = !!found && found.subject === actor.userId;
  const mine = !!found && !!actor.userId && found.assignedTo === actor.userId;

  // Assignment is the one action that does not require the case to be yours.
  if (action === "assignee" && method === "PUT") {
    if (!can(actor, "cases.assign")) return deny(env, actor, "cases.assign");
    if (!found || conflicted) return json({ error: "Case not found." }, 404);
    if (found.status !== "open") return json({ error: "Case is already resolved." }, 409);
    const target = (await body()).userId;
    if (target !== null) {
      const ok = typeof target === "string" && target !== found.subject && await env.DB.prepare(
        "SELECT 1 FROM moderators m JOIN users u ON u.user_id=m.user_id WHERE m.user_id=? AND u.status='active'"
      ).bind(target).first();
      if (!ok) return json({ error: "Assignee must be an active moderator other than the case subject." }, 400);
    }
    await env.DB.batch([
      env.DB.prepare("UPDATE moderation_cases SET assigned_to=?, updated_at=CURRENT_TIMESTAMP WHERE case_id=?").bind(target, caseId),
      logCase(env, caseId, actor, "assigned"),
      auditStatement(env, actorId(actor), "case.assigned", found.subject, { caseId, from: found.assignedTo, to: target })
    ]);
    return json({ ok: true });
  }

  // Everything below: the Owner, or a moderator the case is assigned to.
  const needed: Record<string, Permission> = {
    "GET ": "reports.view", "GET evidence": "evidence.review", "GET download": "evidence.download", "POST notes": "cases.note",
    "POST restrictions": "restrictions.apply", "DELETE restrictions": "restrictions.apply", "POST resolve": "cases.resolve"
  };
  const permission = needed[`${method} ${action || ""}`];
  if (!permission || !caseId) return null;
  if (!can(actor, permission)) return deny(env, actor, permission);
  // Same answer for "missing" and "not yours" so case IDs cannot be probed.
  if (!found || conflicted || (actor.userId && !mine)) return deny(env, actor, "case not assigned", 404);

  if (!action) {
    const reports = await env.DB.prepare(
      `SELECT r.report_id AS reportId, r.category, r.description, r.status, r.created_at AS createdAt
       FROM case_reports cr JOIN reported_chats r ON r.report_id=cr.report_id WHERE cr.case_id=?`
    ).bind(caseId).all();
    const history = await env.DB.prepare(
      "SELECT actor_user_id AS actor, event_type AS event, notes, created_at AS createdAt FROM moderation_case_logs WHERE case_id=? ORDER BY rowid"
    ).bind(caseId).all();
    return json({ case: present(actor, found), reports: reports.results, history: history.results });
  }

  if (action === "evidence" || action === "download") {
    const reports = await env.DB.prepare(
      `SELECT e.evidence_id AS evidenceId, e.evidence_text AS evidenceText, e.created_at AS createdAt
       FROM case_reports cr JOIN report_evidence e ON e.report_id=cr.report_id WHERE cr.case_id=?`
    ).bind(caseId).all<{ evidenceId: string }>();
    const flags = await env.DB.prepare(
      `SELECT f.flag_id AS evidenceId, f.evidence_text AS evidenceText, f.created_at AS createdAt
       FROM case_flags cf JOIN moderation_flags f ON f.flag_id=cf.flag_id WHERE cf.case_id=? AND ${LIVE_EVIDENCE}`
    ).bind(caseId).all<{ evidenceId: string }>();
    const evidence = [...reports.results, ...flags.results];
    await audit(env, actorId(actor), action === "download" ? "evidence.downloaded" : "evidence.viewed", found.subject, { caseId, evidenceIds: evidence.map(e => e.evidenceId) });
    const response = json(action === "download" ? { caseId, exportedAt: new Date().toISOString(), evidence } : { evidence });
    if (action === "download") {
      // No download URL exists: every export is an authorized, audited request.
      response.headers.set("Content-Disposition", `attachment; filename="${caseId}-evidence.json"`);
      response.headers.set("Cache-Control", "no-store");
    }
    return response;
  }

  // Restrictions may be lifted after a case is resolved; other changes may not.
  if (action === "restrictions" && method === "DELETE") {
    await env.DB.batch([
      // Moderators may lift only restrictions they applied; the Owner may lift any.
      env.DB.prepare("UPDATE moderation_actions SET expires_at=datetime('now') WHERE user_id=?1 AND action_type=?2 AND expires_at>datetime('now') AND (?3 IS NULL OR actor_user_id=?3)")
        .bind(found.subject, RESTRICTION, actor.userId),
      logCase(env, caseId, actor, "restriction_lifted"),
      touch(env, caseId),
      auditStatement(env, actorId(actor), "restriction.lifted", found.subject, { caseId })
    ]);
    return json({ ok: true });
  }

  if (found.status !== "open") return json({ error: "Case is already resolved." }, 409);
  const input = await body();

  if (action === "notes") {
    const note = text(input.note, 2000);
    if (!note) return json({ error: "Note must be 1–2000 characters." }, 400);
    await env.DB.batch([logCase(env, caseId, actor, "note", note), touch(env, caseId),
      auditStatement(env, actorId(actor), "case.note.added", found.subject, { caseId })]);
    return json({ ok: true }, 201);
  }

  if (action === "restrictions") {
    const hours = input.hours, reason = text(input.reason, 500);
    const max = actor.userId ? MODERATOR_MAX_HOURS : OWNER_MAX_HOURS;
    if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > max || !reason)
      return json({ error: `Provide a reason and a whole number of hours from 1 to ${max}.` }, 400);
    if (actor.userId && await env.DB.prepare("SELECT 1 FROM moderators WHERE user_id=?").bind(found.subject).first())
      return deny(env, actor, "only the Owner may restrict a moderator");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO moderation_actions(action_id,user_id,actor_user_id,action_type,reason,expires_at,case_id) VALUES(?,?,?,?,?,datetime('now',?),?)")
        .bind(randomId("action_"), found.subject, actorId(actor), RESTRICTION, reason, `+${hours} hours`, caseId),
      logCase(env, caseId, actor, "restricted", `${hours}h: ${reason}`),
      touch(env, caseId),
      auditStatement(env, actorId(actor), "restriction.applied", found.subject, { caseId, hours })
    ]);
    return json({ ok: true }, 201);
  }

  const resolution = text(input.resolution, 1000);
  if (!resolution) return json({ error: "Resolution must be 1–1000 characters." }, 400);
  await env.DB.batch([
    env.DB.prepare("UPDATE moderation_cases SET status='resolved', updated_at=CURRENT_TIMESTAMP WHERE case_id=?").bind(caseId),
    logCase(env, caseId, actor, "resolved", resolution),
    auditStatement(env, actorId(actor), "case.resolved", found.subject, { caseId })
  ]);
  return json({ ok: true });
}
