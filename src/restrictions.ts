import type { Env } from "./types";

export const RESTRICTION = "temporary_restriction";

export async function isRestricted(env: Env, userId: string): Promise<boolean> {
  return !!(await env.DB.prepare(
    "SELECT 1 FROM moderation_actions WHERE user_id=? AND action_type=? AND expires_at>datetime('now') LIMIT 1"
  ).bind(userId, RESTRICTION).first());
}
