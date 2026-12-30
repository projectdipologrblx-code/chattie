import type { Env } from "./types";
import { authenticate, createIdentity, setLoginCode } from "./auth";
import { json, randomId } from "./security";
import { ChatRoom } from "./chat-room";
import { Matchmaker } from "./matchmaker";
import { login } from "./login";
import { adminApi, moderatorApi } from "./admin";
import { userAppeals } from "./appeals";
import { isRestricted } from "./restrictions";

import { cleanupExpiredFlags } from "./cleanup";
export { ChatRoom, Matchmaker };

const cors = (response: Response, origin: string) => {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-User-ID");
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
};

export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await cleanupExpiredFlags(env);
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = env.APP_ORIGIN || new URL(request.url).origin;
    const { pathname } = new URL(request.url);
    // Administrative APIs are same-origin only, so they bypass the CORS wrapper.
    if (pathname.startsWith("/api/admin/") || pathname.startsWith("/api/mod/")) {
      try {
        return await (pathname.startsWith("/api/admin/") ? adminApi : moderatorApi)(request, env);
      } catch (error) {
        console.error("Admin request failed", error instanceof Error ? error.message : "unknown");
        return json({ error: "An internal error occurred." }, 500);
      }
    }
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }), origin);

    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health") return cors(json({ ok: true, service: "chattie" }), origin);

      if (url.pathname === "/api/register" && request.method === "POST") {
        const body = await request.json<{ username: string }>();
        if (!body.username) return cors(json({ error: "Username required." }, 400), origin);
        try {
          const identity = await createIdentity(env, body.username);
          // The internal User ID stays server-side; only staff tools may see it.
          return cors(json({ username: identity.username, token: identity.token }, 201), origin);
        } catch (e) {
          const message = e instanceof Error ? e.message : "Registration failed.";
          const status = message.includes("UNIQUE") ? 409 : 400;
          return cors(json({ error: status === 409 ? "Username is already taken." : message }, status), origin);
        }
      }

      if (url.pathname === "/api/login" && request.method === "POST") return cors(await login(request, env), origin);

      if (url.pathname.startsWith("/api/chat/")) {
        const [, token] = (request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map(p => p.trim());
        if (request.headers.get("Origin") !== origin || request.headers.get("Upgrade") !== "websocket") return json({ error: "Forbidden." }, 403);
        const who = await authenticate(new Request(url, { headers: { Authorization: `Bearer ${token}` } }), env);
        if (!who) return json({ error: "Unauthorized." }, 401);
        if (await isRestricted(env, who.userId)) return json({ error: "Chat is temporarily restricted on this account." }, 403);
        const forward = new Request(request);
        forward.headers.set("X-User-ID", who.userId);
        return env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(url.pathname.slice(10))).fetch(forward);
      }

      const user = await authenticate(request, env);
      if (!user && url.pathname !== "/api/support/request") return cors(json({ error: "Unauthorized." }, 401), origin);

      if (url.pathname.startsWith("/api/report/") && request.method === "POST" && user) {
        const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(url.pathname.slice("/api/report/".length)));
        return cors(await room.fetch(new Request("https://room/report", { method: "POST", headers: { "X-User-ID": user.userId }, body: await request.text() })), origin);
      }

      if ((url.pathname === "/api/appeals" || url.pathname.startsWith("/api/appeals/")) && user)
        return cors(await userAppeals(request, env, user.userId, url.pathname.split("/").slice(3)), origin);

      if (url.pathname === "/api/me" && user) return cors(json({ username: user.username }), origin);

      if (url.pathname === "/api/login-code" && request.method === "POST" && user) {
        const body = await request.json<{ code: string }>();
        await setLoginCode(env, user.userId, body.code || "");
        return cors(json({ ok: true }), origin);
      }

      if (url.pathname === "/api/support/request" && request.method === "POST") {
        const body = await request.json<{ username?: string; category?: string }>();
        const requestId = randomId("support_");
        await env.DB.prepare("INSERT INTO support_requests(request_id,claimed_username,category) VALUES(?,?,?)")
          .bind(requestId, body.username || null, body.category || "general").run();
        return cors(json({ requestId, status: "received" }, 201), origin);
      }

      if (url.pathname === "/api/match/queue" && ["POST", "DELETE"].includes(request.method) && user) {
        const lobby = env.MATCHMAKER.get(env.MATCHMAKER.idFromName("lobby"));
        const path = request.method === "POST" ? "join" : "cancel";
        if (path === "join" && await isRestricted(env, user.userId)) return cors(json({ error: "Chat is temporarily restricted on this account." }, 403), origin);
        return cors(await lobby.fetch(`https://lobby/${path}`, { method: "POST", body: JSON.stringify({ userId: user.userId }) }), origin);
      }

      if (url.pathname === "/api/logout" && request.method === "POST" && user) {
        await env.DB.prepare("UPDATE user_credentials SET revoked_at=CURRENT_TIMESTAMP WHERE user_id=? AND revoked_at IS NULL").bind(user.userId).run();
        return cors(json({ ok: true }), origin);
      }

      return cors(json({ error: "Not found." }, 404), origin);
    } catch (error) {
      console.error("Request failed", error instanceof Error ? error.message : "unknown");
      return cors(json({ error: "An internal error occurred." }, 500), origin);
    }
  }
};
