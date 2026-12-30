import type { Env } from "./types";
import { audit, auditStatement, OWNER_ACTOR } from "./audit";
import { authenticate } from "./auth";
import { caseRoutes } from "./cases";
import { isOwner, ownerLogin, ownerLogout } from "./owner-auth";
import { parsePermissions, PERMISSIONS } from "./permissions";
import { json } from "./security";

const notFound = () => json({ error: "Not found." }, 404);

/** Owner-only API. Same-origin, cookie-authenticated; no CORS headers are ever added. */
export async function adminApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.slice("/api/admin/".length).split("/");
  const method = request.method;

  // CSRF defence in addition to SameSite=Strict.
  if (method !== "GET" && request.headers.get("Origin") !== (env.APP_ORIGIN || url.origin)) return json({ error: "Forbidden." }, 403);
  if (path.join("/") === "login" && method === "POST") return ownerLogin(request, env);
  if (!await isOwner(request, env)) return json({ error: "Unauthorized." }, 401);

  const [resource, id, sub] = path;
  const route = `${method} ${resource}`;
  const body = async () => (await request.json<Record<string, unknown>>().catch(() => null)) || {};

  if (route === "GET session") return json({ username: env.OWNER_USERNAME, permissions: PERMISSIONS });
  if (route === "POST logout") return ownerLogout(request, env, false);
  if (route === "POST logout-all") return ownerLogout(request, env, true);

  if (route === "GET users" && path.length === 1) {
    const query = (url.searchParams.get("q") || "").trim();
    if (!query) return json({ users: [] });
    // Usernames are at most 24 characters; D1 also rejects LIKE patterns over 50 bytes.
    const like = /^[A-Za-z0-9_]{1,24}$/.test(query) ? query.replace(/_/g, "\\_") + "%" : null;
    const { results } = await env.DB.prepare(
      `SELECT u.user_id AS userId, u.username, u.status, m.user_id IS NOT NULL AS isModerator
       FROM users u LEFT JOIN moderators m ON m.user_id=u.user_id
       WHERE u.user_id=? OR u.username LIKE ? ESCAPE '\\' ORDER BY u.username LIMIT 20`
    ).bind(query, like).all();
    return json({ users: results });
  }

  if (resource === "users" && sub === "status" && path.length === 3 && method === "PUT") {
    const status = (await body()).status;
    if (status !== "active" && status !== "suspended" && status !== "banned") return json({ error: "Status must be active, suspended or banned." }, 400);
    const user = await env.DB.prepare("SELECT status FROM users WHERE user_id=?").bind(id).first<{ status: string }>();
    if (!user) return json({ error: "No account has that User ID." }, 404);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET status=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(status, id),
      auditStatement(env, OWNER_ACTOR, "account.status.changed", id, { from: user.status, to: status })
    ]);
    return json({ ok: true });
  }

  if (resource === "moderators") {
    if (method === "GET" && path.length === 1) {
      const { results } = await env.DB.prepare(
        `SELECT m.user_id AS userId, u.username, u.status, m.permissions_json AS permissions, m.appointed_at AS appointedAt
         FROM moderators m JOIN users u ON u.user_id=m.user_id ORDER BY m.appointed_at`
      ).all<{ permissions: string }>();
      return json({ moderators: results.map(r => ({ ...r, permissions: JSON.parse(r.permissions) })) });
    }

    if (method === "POST" && path.length === 1) {
      const input = await body();
      const userId = typeof input.userId === "string" ? input.userId.trim() : "";
      const permissions = parsePermissions(input.permissions);
      if (!userId || !permissions) return json({ error: "Provide a User ID and a list of known permissions." }, 400);
      const user = await env.DB.prepare("SELECT status FROM users WHERE user_id=?").bind(userId).first<{ status: string }>();
      if (!user) return json({ error: "No account has that User ID." }, 404);
      if (user.status !== "active") return json({ error: "Only an active account can be appointed." }, 409);
      try {
        await env.DB.batch([
          env.DB.prepare("INSERT INTO moderators(user_id,permissions_json) VALUES(?,?)").bind(userId, JSON.stringify(permissions)),
          auditStatement(env, OWNER_ACTOR, "moderator.appointed", userId, { permissions })
        ]);
      } catch (e) {
        if (String(e).includes("UNIQUE")) return json({ error: "That account is already a moderator." }, 409);
        throw e;
      }
      return json({ ok: true }, 201);
    }

    if (path.length === 2 && (method === "PUT" || method === "DELETE")) {
      const current = await env.DB.prepare("SELECT permissions_json AS permissions FROM moderators WHERE user_id=?")
        .bind(id).first<{ permissions: string }>();
      if (!current) return json({ error: "That account is not a moderator." }, 404);
      const before = JSON.parse(current.permissions);
      if (method === "PUT") {
        const permissions = parsePermissions((await body()).permissions);
        if (!permissions) return json({ error: "Provide a list of known permissions." }, 400);
        await env.DB.batch([
          env.DB.prepare("UPDATE moderators SET permissions_json=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(JSON.stringify(permissions), id),
          auditStatement(env, OWNER_ACTOR, "moderator.permissions.changed", id, { before, after: permissions })
        ]);
      } else {
        // Includes resolved cases, so reappointment does not restore old access.
        const assigned = await env.DB.prepare("SELECT case_id AS caseId FROM moderation_cases WHERE assigned_to=?").bind(id).all<{ caseId: string }>();
        await env.DB.batch([
          env.DB.prepare("DELETE FROM moderators WHERE user_id=?").bind(id),
          env.DB.prepare("UPDATE moderation_cases SET assigned_to=NULL, updated_at=CURRENT_TIMESTAMP WHERE assigned_to=?").bind(id),
          auditStatement(env, OWNER_ACTOR, "moderator.revoked", id, { permissions: before, unassignedCases: assigned.results.map(c => c.caseId) })
        ]);
      }
      return json({ ok: true });
    }
    return notFound();
  }

  if (route === "GET audit" && path.length === 1) {
    const actor = url.searchParams.get("actor") || null;
    const offset = Math.max(0, Math.trunc(Number(url.searchParams.get("offset")) || 0));
    const { results } = await env.DB.prepare(
      `SELECT actor_user_id AS actor, event_type AS event, subject_user_id AS subject, outcome, metadata_json AS metadata, created_at AS createdAt
       FROM owner_audit_logs WHERE (?1 IS NULL OR actor_user_id=?1) ORDER BY rowid DESC LIMIT 100 OFFSET ?2`
    ).bind(actor, offset).all();
    return json({ events: results });
  }

  return await caseRoutes(request, env, path, { userId: null, permissions: "all" }) || notFound();
}

/**
 * Moderator API. Uses the moderator's own Chattie bearer credential; the role and
 * permissions are read from D1 on every request, so revocation is immediate.
 * There are deliberately no routes here that change roles or permissions.
 */
export async function moderatorApi(request: Request, env: Env): Promise<Response> {
  const user = await authenticate(request, env);
  if (!user) return json({ error: "Unauthorized." }, 401);
  const row = await env.DB.prepare("SELECT permissions_json AS permissions FROM moderators WHERE user_id=?")
    .bind(user.userId).first<{ permissions: string }>();
  if (!row) return json({ error: "Forbidden." }, 403);
  const permissions = new Set(parsePermissions(JSON.parse(row.permissions)) || []);
  const path = new URL(request.url).pathname.slice("/api/mod/".length).split("/");

  if (path.join("/") === "me" && request.method === "GET") return json({ username: user.username, permissions: [...permissions] });
  if (path.join("/") === "moderators" && request.method === "GET") {
    // Needed to choose an assignee.
    if (!permissions.has("cases.assign")) {
      await audit(env, user.userId, "moderator.denied", null, { reason: "cases.assign" }, "denied");
      return json({ error: "You do not have permission to do that." }, 403);
    }
    const { results } = await env.DB.prepare(
      "SELECT m.user_id AS userId, u.username FROM moderators m JOIN users u ON u.user_id=m.user_id WHERE u.status='active' ORDER BY u.username"
    ).all();
    return json({ moderators: results });
  }
  return await caseRoutes(request, env, path, { userId: user.userId, permissions }) || notFound();
}
