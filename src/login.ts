import type { Env } from "./types";
import { deriveCodeHash, json, randomId, sha256 } from "./security";

/** Replacement-device login. Failures never affect the currently authorized device. */
export async function login(request: Request, env: Env): Promise<Response> {
  const body = await request.json<{ username?: string; code?: string }>();
  const name = String(body.username || "").toLowerCase(), code = String(body.code || "");
  const bucket = Math.floor(Date.now() / 900000);
  await env.DB.prepare("DELETE FROM login_attempts WHERE bucket < ?").bind(bucket).run();
  // 5 tries per network and 20 per account in each 15-minute window.
  for (const [value, limit] of [[`ip:${request.headers.get("CF-Connecting-IP")}:${name}`, 5], [`user:${name}`, 20]] as const) {
    const row = await env.DB.prepare("INSERT INTO login_attempts(key,bucket,count) VALUES(?,?,1) ON CONFLICT(key,bucket) DO UPDATE SET count=count+1 RETURNING count")
      .bind(await sha256(value), bucket).first<{ count: number }>();
    if (!row || row.count > limit) return json({ error: "Too many attempts. Try again later." }, 429);
  }
  const user = await env.DB.prepare("SELECT u.user_id AS userId, u.username, l.salt, l.code_hash AS hash FROM users u JOIN login_codes l ON l.user_id=u.user_id WHERE u.username=? AND u.status='active'")
    .bind(name).first<{ userId: string; username: string; salt: string; hash: string }>();
  const hash = await deriveCodeHash(code, user?.salt || "none");
  if (!user || hash !== user.hash) return json({ error: "Username or Login Code is incorrect." }, 401);
  const token = randomId("cht_") + randomId();
  await env.DB.prepare("UPDATE user_credentials SET token_hash=?, revoked_at=NULL WHERE user_id=?").bind(await sha256(token), user.userId).run();
  return json({ username: user.username, token });
}
