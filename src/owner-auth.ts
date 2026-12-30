import type { Env } from "./types";
import { audit, auditStatement, OWNER_ACTOR } from "./audit";
import { deriveCodeHash, json, randomId, safeEqual, sha256 } from "./security";

/*
 * Owner authentication is fully separate from Chattie user accounts.
 * The credential lives only in Worker secrets (OWNER_USERNAME, OWNER_PASSWORD_HASH),
 * so there is no registration endpoint and no Owner row to tamper with.
 */
const COOKIE = "__Host-chattie_owner";
const IDLE_MS = 30 * 60 * 1000;
const ABSOLUTE_MS = 8 * 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000; // same bucket size as login.ts (shared table and cleanup)
const PER_NETWORK_LIMIT = 5;
const GLOBAL_LIMIT = 50;

const cookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

function readCookie(request: Request): string | null {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE && value) return value;
  }
  return null;
}

/** IPv6 clients control a whole /64, so limit by that prefix. */
function networkOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(":");
}

async function countAttempt(env: Env, key: string, bucket: number): Promise<number> {
  const row = await env.DB.prepare(
    "INSERT INTO login_attempts(key,bucket,count) VALUES(?,?,1) ON CONFLICT(key,bucket) DO UPDATE SET count=count+1 RETURNING count"
  ).bind(key, bucket).first<{ count: number }>();
  return row ? row.count : Number.MAX_SAFE_INTEGER;
}

export async function ownerLogin(request: Request, env: Env): Promise<Response> {
  const [salt, expected] = (env.OWNER_PASSWORD_HASH || "").split(":");
  if (!env.OWNER_USERNAME || !salt || !expected) return json({ error: "Owner access is not configured." }, 503);

  const body = await request.json<{ username?: unknown; password?: unknown }>().catch(() => null);
  const username = typeof body?.username === "string" ? body.username : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!username || !password || password.length > 256) return json({ error: "Username and password are required." }, 400);

  const bucket = Math.floor(Date.now() / WINDOW_MS);
  const networkKey = await sha256(`owner-ip:${networkOf(request.headers.get("CF-Connecting-IP") || "")}`);
  const network = await countAttempt(env, networkKey, bucket);
  // Locked networks do not consume the global budget.
  const global = network > PER_NETWORK_LIMIT ? 0 : await countAttempt(env, await sha256("owner-global"), bucket);
  // Past the global limit each network gets one try per window. This slows rotating
  // attackers without letting them lock the Owner out from a clean network.
  const flooded = global > GLOBAL_LIMIT;
  if (network > PER_NETWORK_LIMIT || (flooded && network > 1)) {
    // Record each lockout once, so repeated requests cannot flood the audit log.
    if (network === PER_NETWORK_LIMIT + 1)
      await audit(env, null, "owner.login.locked", null, null, "denied");
    const retry = Math.ceil(((bucket + 1) * WINDOW_MS - Date.now()) / 1000);
    const response = json({ error: "Too many attempts. Try again later." }, 429);
    response.headers.set("Retry-After", String(retry));
    return response;
  }

  // Always derive, so a wrong username costs the same as a wrong password.
  const actual = await deriveCodeHash(password, salt);
  const userOk = safeEqual(await sha256(username), await sha256(env.OWNER_USERNAME));
  const passwordOk = safeEqual(actual, expected);
  if (!userOk || !passwordOk) {
    await audit(env, null, "owner.login.failure", null, null, "failure");
    return json({ error: "Username or password is incorrect." }, 401);
  }

  const token = randomId() + randomId();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM owner_sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("INSERT INTO owner_sessions(token_hash,credential_fingerprint,created_at,last_seen_at,expires_at) VALUES(?,?,?,?,?)")
      .bind(await sha256(token), await sha256(env.OWNER_PASSWORD_HASH!), now, now, now + ABSOLUTE_MS),
    env.DB.prepare("DELETE FROM login_attempts WHERE key=?").bind(networkKey),
    auditStatement(env, OWNER_ACTOR, "owner.login.success")
  ]);
  const response = json({ ok: true });
  response.headers.set("Set-Cookie", cookie(token, ABSOLUTE_MS / 1000));
  return response;
}

/** True only for a live Owner session. A user bearer token is never consulted. */
export async function isOwner(request: Request, env: Env): Promise<boolean> {
  const token = readCookie(request);
  if (!token || !env.OWNER_USERNAME || !env.OWNER_PASSWORD_HASH) return false;
  const now = Date.now();
  // Changing the password secret invalidates every session through the fingerprint.
  const row = await env.DB.prepare(
    "UPDATE owner_sessions SET last_seen_at=? WHERE token_hash=? AND credential_fingerprint=? AND expires_at>? AND last_seen_at>? RETURNING token_hash"
  ).bind(now, await sha256(token), await sha256(env.OWNER_PASSWORD_HASH), now, now - IDLE_MS).first();
  return !!row;
}

export async function ownerLogout(request: Request, env: Env, everywhere: boolean): Promise<Response> {
  const remove = everywhere
    ? env.DB.prepare("DELETE FROM owner_sessions")
    : env.DB.prepare("DELETE FROM owner_sessions WHERE token_hash=?").bind(await sha256(readCookie(request) || ""));
  await env.DB.batch([remove, auditStatement(env, OWNER_ACTOR, everywhere ? "owner.logout.all" : "owner.logout")]);
  const response = json({ ok: true });
  response.headers.set("Set-Cookie", cookie("", 0));
  return response;
}
