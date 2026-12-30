import type { Env, AuthUser } from "./types";
import { deriveCodeHash, getBearer, randomId, sha256 } from "./security";

export async function authenticate(request: Request, env: Env): Promise<AuthUser | null> {
  const token = getBearer(request);
  if (!token) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT u.user_id AS userId, u.username
     FROM user_credentials c JOIN users u ON u.user_id=c.user_id
     WHERE c.token_hash=? AND c.revoked_at IS NULL AND u.status='active'`
  ).bind(hash).first<AuthUser>();
  return row || null;
}

export async function createIdentity(env: Env, username: string) {
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) throw new Error("Username must be 3–24 characters using letters, numbers, or underscores.");
  const userId = `CHT-${randomId().slice(0, 4)}-${randomId().slice(0, 4)}-${randomId().slice(0, 4)}`;
  const token = randomId("cht_") + randomId();
  const credentialId = randomId("cred_");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users(user_id, username) VALUES(?, ?)").bind(userId, username),
    env.DB.prepare("INSERT INTO user_credentials(credential_id,user_id,token_hash) VALUES(?,?,?)")
      .bind(credentialId, userId, await sha256(token))
  ]);
  return { userId, username, token };
}

export async function setLoginCode(env: Env, userId: string, code: string) {
  if (!/^[0-9]{8,12}$/.test(code)) throw new Error("Login Code must contain 8–12 digits.");
  const salt = randomId("salt_");
  const hash = await deriveCodeHash(code, salt);
  await env.DB.prepare(
    `INSERT INTO login_codes(user_id,salt,code_hash) VALUES(?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET salt=excluded.salt, code_hash=excluded.code_hash, updated_at=CURRENT_TIMESTAMP`
  ).bind(userId, salt, hash).run();
}
