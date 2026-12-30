export interface Env {
  DB: D1Database;
  CHAT_ROOM: DurableObjectNamespace;
  MATCHMAKER: DurableObjectNamespace;
  ASSETS: Fetcher;
  APP_ORIGIN?: string;
  OWNER_USERNAME?: string;
  OWNER_PASSWORD_HASH?: string;
}
export interface AuthUser { userId: string; username: string; }
export interface ChatMessage {
  type: "message";
  id: string;
  text: string;
  createdAt: number;
}
