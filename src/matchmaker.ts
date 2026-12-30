/** Single instance. Queue and active pairings are temporary, never history. */
export class Matchmaker {
  constructor(private state: DurableObjectState, private env: { CHAT_ROOM: DurableObjectNamespace }) {}
  async fetch(request: Request): Promise<Response> {
    const { userId, roomId } = await request.json<{ userId?: string; roomId?: string }>();
    const path = new URL(request.url).pathname;
    return this.state.blockConcurrencyWhile(async () => {
      const s = this.state.storage;
      let waiting = await s.get<{ userId: string; seen: number }>("waiting");
      if (waiting && Date.now() - waiting.seen > 8000) waiting = undefined;
      if (path === "/release") {
        for (const [key, value] of await s.list<string>({ prefix: "u:" })) if (value === roomId) await s.delete(key);
      } else if (path === "/cancel") {
        if (waiting?.userId === userId) await s.delete("waiting");
      } else {
        const active = await s.get<string>("u:" + userId);
        if (active) return Response.json({ status: "matched", roomId: active });
        if (!waiting || waiting.userId === userId) {
          await s.put("waiting", { userId, seen: Date.now() });
          return Response.json({ status: "waiting" });
        }
        const id = crypto.randomUUID();
        const room = this.env.CHAT_ROOM.get(this.env.CHAT_ROOM.idFromName(id));
        const res = await room.fetch("https://room/initialize", { method: "POST", body: JSON.stringify({ roomId: id, participants: [waiting.userId, userId] }) });
        if (!res.ok) throw new Error("Room setup failed");
        await s.put({ ["u:" + userId]: id, ["u:" + waiting.userId]: id });
        await s.delete("waiting");
        return Response.json({ status: "matched", roomId: id });
      }
      return Response.json({ status: "idle" });
    });
  }
}
