import { registerHooks } from "node:module";
import assert from "node:assert/strict";
registerHooks({ resolve: (s, c, next) => next(s.startsWith("./") && !/\.\w+$/.test(s) ? s + ".ts" : s, c) });
const { ChatRoom } = await import("../src/chat-room.ts");
const { Matchmaker } = await import("../src/matchmaker.ts");

const data = new Map(), sockets = [];
const storage = { get: async k => data.get(k), delete: async k => data.delete(k), setAlarm: async () => {},
  put: async (k, v) => typeof k === "string" ? data.set(k, v) : Object.entries(k).forEach(e => data.set(...e)),
  list: async ({ prefix }) => [...data].filter(([k]) => k.startsWith(prefix)) };
// Every sender is an active, unrestricted account.
const DB = { prepare: sql => ({ bind: () => ({ first: async () => sql.includes("FROM users") ? {} : null }) }) };
const room = new ChatRoom({ storage: { ...storage }, getWebSockets: () => sockets }, { DB,
  MATCHMAKER: { idFromName: n => n, get: () => ({ fetch: (u, i) => lobby.fetch(new Request(u, i)) }) } });
const lobby = new Matchmaker({ storage, blockConcurrencyWhile: f => f() },
  { CHAT_ROOM: { idFromName: n => n, get: () => ({ fetch: (u, i) => room.fetch(new Request(u, i)) }) } });
const join = async userId => (await lobby.fetch(new Request("https://l/join", { method: "POST", body: JSON.stringify({ userId }) }))).json();

assert.equal((await join("a")).status, "waiting");
assert.equal((await join("a")).status, "waiting");
const match = await join("b");
assert.equal(match.status, "matched");
assert.equal((await join("a")).roomId, match.roomId);
assert.equal((await join("c")).status, "waiting");

const fake = userId => { let at = { userId, last: 0 }; const got = [];
  return { got, send: d => got.push(JSON.parse(d)), close() {}, serializeAttachment: v => at = v, deserializeAttachment: () => at }; };
sockets.push(fake("a"), fake("b"));
const [a, b] = sockets;
await room.webSocketMessage(a, '{"text":"hi"}');
assert.equal(b.got[0].mine, false);
assert.ok(!("senderId" in b.got[0]));
await room.webSocketMessage(a, '{"text":"again"}');
assert.equal(a.got.at(-1).type, "slowmode");
await room.webSocketMessage(b, '{"text":"hello"}');
assert.equal(a.got.at(-1).text, "hello");
const rows = []; DB.batch = async s => rows.push(s);
const report = message => room.fetch(new Request("https://r/report", { method: "POST", headers: { "X-User-ID": "b" }, body: JSON.stringify({ category: "spam", message, context: ["hello"] }) }));
assert.equal((await report("hi")).status, 201);
assert.equal((await report("hello")).status, 400); // own message cannot be reported
assert.equal(rows.length, 1);
await room.webSocketClose(a);
assert.ok(!data.has("u:a") && !data.has("u:b"));
console.log("flow test passed");
