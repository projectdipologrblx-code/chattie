import type { Env } from "./types";
import { randomId } from "./security";
import { moderateText } from "./moderation";
import { fileReport, hashText } from "./report";
import { isRestricted } from "./restrictions";

/** One instance per conversation. Message text is relayed, not stored; hashes are held briefly for reports (flagged critical text excepted). */
export class ChatRoom {
  constructor(private state: DurableObjectState, private env: Env) {}

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/initialize") {
      const body = await request.json<{ roomId: string; participants: string[] }>();
      if (new Set(body.participants).size !== 2) return new Response("Invalid participants", { status: 400 });
      await this.state.storage.put("room", body);
      await this.state.storage.setAlarm(Date.now() + 20000);
      return Response.json({ ok: true });
    }
    const userId = request.headers.get("X-User-ID") || "";
    if (path === "/report") {
      // Works for an hour after the conversation ends. Only hashes of messages are held.
      const known = await this.state.storage.get<{ roomId: string; participants: string[] }>("room")
        ?? await this.state.storage.get<{ roomId: string; participants: string[] }>("past");
      if (!known?.participants.includes(userId)) return Response.json({ error: "This conversation can no longer be reported." }, { status: 404 });
      const other = known.participants.find(p => p !== userId)!;
      const input = await request.json<{ category?: string; description?: string; message?: unknown; context?: unknown }>().catch(() => null);
      const message = input?.message, context = Array.isArray(input?.context) ? input.context : [];
      if (!input || typeof message !== "string" || context.length > 4) return Response.json({ error: "Choose a message to report." }, { status: 400 });
      const key = await hashText(message);
      if (!await this.state.storage.get(`h:${other}:${key}`)) return Response.json({ error: "That message could not be verified." }, { status: 400 });
      const evidence = [`[Reported] ${message}`];
      for (const m of context) {
        const hash = typeof m === "string" ? await hashText(m) : "";
        const from = await this.state.storage.get(`h:${other}:${hash}`) ? "reported user" : await this.state.storage.get(`h:${userId}:${hash}`) ? "reporter" : null;
        if (!from) return Response.json({ error: "The surrounding messages could not be verified." }, { status: 400 });
        evidence.push(`[Context, ${from}] ${m}`);
      }
      return fileReport(this.env, known.roomId, userId, other, input, evidence, key.slice(0, 16));
    }
    const room = await this.state.storage.get<{ participants: string[] }>("room");
    if (!room?.participants.includes(userId)) return new Response("Not a participant", { status: 403 });
    for (const old of this.state.getWebSockets(userId)) { old.serializeAttachment(null); old.close(4000, "Replaced"); }
    const [client, server] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(server, [userId]);
    server.serializeAttachment({ userId, last: 0 });
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "chattie" } });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    const me = socket.deserializeAttachment() as { userId: string; last: number } | null;
    if (!me || typeof message !== "string" || message.length > 8000) return;
    const send = (data: unknown) => socket.send(JSON.stringify(data));
    let text = "";
    try { text = String(JSON.parse(message).text || "").normalize("NFKC").trim(); } catch { /* rejected below */ }
    if (!text || text.length > 1000) return send({ type: "error", message: "Message must be 1–1000 characters." });
    const now = Date.now();
    if (now - me.last < 2000) return send({ type: "slowmode", remainingMs: 2000 - (now - me.last), text });
    socket.serializeAttachment({ ...me, last: now });
    // A restriction, suspension or ban applied mid-conversation ends it before anything is relayed.
    const active = await this.env.DB.prepare("SELECT 1 FROM users WHERE user_id=? AND status='active'").bind(me.userId).first();
    if (!active || await isRestricted(this.env, me.userId)) return this.end();
    const result = moderateText(text);
    if (!result.allowed) {
      if (result.severity === "critical") await this.env.DB.prepare(
        "INSERT INTO moderation_flags(flag_id,user_id,category,severity,evidence_text,retention_expires_at) VALUES(?,?,?,?,?,datetime('now','+30 days'))"
      ).bind(randomId("flag_"), me.userId, result.category, result.severity, text).run();
      return send({ type: "moderation", reason: result.reason });
    }
    await this.state.storage.put(`h:${me.userId}:${await hashText(text)}`, true);
    for (const peer of this.state.getWebSockets()) {
      try { peer.send(JSON.stringify({ type: "message", text, createdAt: now, mine: peer === socket })); } catch { /* closing */ }
    }
  }

  async webSocketClose(socket: WebSocket) { if (socket.deserializeAttachment()) await this.end(); }
  async alarm() {
    if (!await this.state.storage.get("room")) await this.state.storage.deleteAll();
    else if (this.state.getWebSockets().length < 2) await this.end();
  }

  private async end() {
    const room = await this.state.storage.get<{ roomId: string }>("room");
    if (!room) return;
    await this.state.storage.put("past", room);
    await this.state.storage.delete("room");
    await this.state.storage.setAlarm(Date.now() + 3600000);
    for (const peer of this.state.getWebSockets()) { try { peer.close(1000, "Conversation ended"); } catch { /* closed */ } }
    const lobby = this.env.MATCHMAKER.get(this.env.MATCHMAKER.idFromName("lobby"));
    await lobby.fetch("https://lobby/release", { method: "POST", body: JSON.stringify({ roomId: room.roomId }) });
  }
}
