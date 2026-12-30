// End-to-end Owner/moderator tests: real Worker code and real migrations on SQLite.
// The D1 binding is a small adapter over node:sqlite, not Cloudflare D1 itself.
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { pbkdf2Sync } from "node:crypto";
import assert from "node:assert/strict";
registerHooks({ resolve: (s, c, next) => next(s.startsWith("./") && !/\.\w+$/.test(s) ? s + ".ts" : s, c) });
const { default: worker } = await import("../src/index.ts");

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys=ON");
for (const f of readdirSync(new URL("../migrations/", import.meta.url)).sort())
  db.exec(readFileSync(new URL("../migrations/" + f, import.meta.url), "utf8"));
const prepare = sql => {
  let args = [];
  const s = {
    bind: (...a) => (args = a, s),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => s.exec(),
    exec: () => db.prepare(sql).run(...args)
  };
  return s;
};
const batch = async list => {
  db.exec("BEGIN");
  try { const out = list.map(s => s.exec()); db.exec("COMMIT"); return out; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
};

const ORIGIN = "https://chattie.test";
const password = "correct horse battery staple";
const hash = pbkdf2Sync(password, "salt_test", 100000, 32, "sha256").toString("base64url");
const env = {
  DB: { prepare, batch }, OWNER_USERNAME: "the-owner", OWNER_PASSWORD_HASH: `salt_test:${hash}`,
  MATCHMAKER: { idFromName: n => n, get: () => ({ fetch: async () => Response.json({ status: "waiting" }) }) }
};
async function call(method, path, { body, cookie, token, origin = ORIGIN, ip = "1.1.1.1" } = {}) {
  const headers = { "CF-Connecting-IP": ip };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await worker.fetch(new Request(ORIGIN + path, { method, headers, body: body && JSON.stringify(body) }), env);
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
}
const is = async (expected, ...args) => {
  const r = await call(...args);
  assert.equal(r.status, expected, `${args[0]} ${args[1]} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const events = name => db.prepare("SELECT count(*) n FROM owner_audit_logs WHERE event_type=?").get(name).n;
let count = 0;
const test = async (name, fn) => { await fn(); count++; console.log("ok -", name); };

const users = {};
for (const name of ["alice", "bob", "carol", "dave"]) {
  const r = await is(201, "POST", "/api/register", { body: { username: name } });
  users[name] = { token: r.token, id: db.prepare("SELECT user_id FROM users WHERE username=?").get(name).user_id };
}
const { alice, bob, carol, dave } = users;
let cookie;
const owner = (method, path, body, status = 200) => is(status, method, "/api/admin/" + path, { body, cookie });
const mod = (user, method, path, body, status = 200) => is(status, method, "/api/mod/" + path, { body, token: user.token });

await test("internal User IDs are not sent to ordinary users", async () => {
  const r = await call("POST", "/api/register", { body: { username: "erin" } });
  assert.ok(!("userId" in r.data));
  assert.deepEqual(await is(200, "GET", "/api/me", { token: alice.token }), { username: "alice" });
  await is(200, "POST", "/api/login-code", { token: r.data.token, body: { code: "12345678" } });
  const login = await is(200, "POST", "/api/login", { body: { username: "erin", code: "12345678" } });
  assert.ok(!("userId" in login));
});

await test("there is no Owner registration route", async () => {
  for (const p of ["register", "owner", "setup", "bootstrap"]) await is(401, "POST", "/api/admin/" + p, { body: {} });
});

await test("Owner login rejects bad credentials, cross-origin and unconfigured state", async () => {
  await is(401, "POST", "/api/admin/login", { body: { username: "the-owner", password: "wrong" }, ip: "2.2.2.2" });
  await is(401, "POST", "/api/admin/login", { body: { username: "alice", password }, ip: "2.2.2.2" });
  await is(403, "POST", "/api/admin/login", { body: { username: "the-owner", password }, origin: "https://evil.test" });
  await is(403, "POST", "/api/admin/login", { body: { username: "the-owner", password }, origin: null });
  const saved = env.OWNER_PASSWORD_HASH; delete env.OWNER_PASSWORD_HASH;
  await is(503, "POST", "/api/admin/login", { body: { username: "the-owner", password } });
  env.OWNER_PASSWORD_HASH = saved;
});

await test("login locks a network after 5 tries, even with the right password, and logs it once", async () => {
  for (let i = 0; i < 5; i++) await is(401, "POST", "/api/admin/login", { body: { username: "the-owner", password: "nope" }, ip: "3.3.3.3" });
  for (let i = 0; i < 3; i++) await is(429, "POST", "/api/admin/login", { body: { username: "the-owner", password }, ip: "3.3.3.3" });
  assert.equal(events("owner.login.locked"), 1);
  // The ordinary login cleanup must not wipe Owner counters.
  await call("POST", "/api/login", { body: { username: "x", code: "1" } });
  await is(429, "POST", "/api/admin/login", { body: { username: "the-owner", password }, ip: "3.3.3.3" });
});

await test("Owner login sets a hardened cookie and stores only a token hash", async () => {
  const r = await call("POST", "/api/admin/login", { body: { username: "the-owner", password } });
  assert.equal(r.status, 200);
  const set = r.headers.get("Set-Cookie");
  for (const flag of ["__Host-", "HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) assert.ok(set.includes(flag), flag);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
  cookie = set.split(";")[0];
  assert.ok(!db.prepare("SELECT token_hash FROM owner_sessions").all().some(s => cookie.includes(s.token_hash)));
  await owner("GET", "session");
});

await test("Owner and user authentication are isolated", async () => {
  await is(401, "GET", "/api/admin/moderators", { token: alice.token });
  await is(401, "GET", "/api/me", { cookie });
  await is(401, "GET", "/api/mod/me", { cookie });
  await is(403, "GET", "/api/mod/me", { token: alice.token });
});

await test("appointment needs an existing active User ID and known permissions", async () => {
  await owner("POST", "moderators", { userId: "CHT-NOPE", permissions: [] }, 404);
  await owner("POST", "moderators", { userId: "alice", permissions: [] }, 404); // username is not an ID
  await owner("POST", "moderators", { userId: alice.id, permissions: ["owner.everything"] }, 400);
  await owner("POST", "moderators", { userId: alice.id, permissions: ["reports.view"] }, 201);
  await owner("POST", "moderators", { userId: alice.id, permissions: [] }, 409);
  await owner("POST", "moderators", { userId: bob.id, permissions: [] }, 201);
  assert.equal((await owner("GET", "users?q=ali")).users[0].userId, alice.id);
  assert.equal((await owner("GET", "users?q=%25")).users.length, 0);
  assert.equal((await owner("GET", "moderators")).moderators.length, 2);
  await is(403, "PUT", "/api/admin/users/" + dave.id + "/status", { cookie, origin: "https://evil.test", body: { status: "banned" } });
});

await test("moderators cannot manage roles or reach the Owner API", async () => {
  const all = ["reports.view", "evidence.review", "flags.review", "cases.note", "cases.assign", "restrictions.apply", "cases.resolve"];
  await is(401, "POST", "/api/admin/moderators", { token: alice.token, body: { userId: carol.id, permissions: all } });
  await is(401, "PUT", "/api/admin/moderators/" + alice.id, { token: alice.token, body: { permissions: all } });
  await mod(alice, "POST", "moderators", { userId: carol.id, permissions: all }, 404);
  await mod(alice, "PUT", "moderators/" + alice.id, { permissions: all }, 404);
  await mod(alice, "GET", "audit", undefined, 404);
  assert.deepEqual((await mod(alice, "GET", "me")).permissions, ["reports.view"]);
});

// Automated flags as ChatRoom writes them; one already past retention.
const flag = (id, user, days) => db.prepare(
  "INSERT INTO moderation_flags(flag_id,user_id,category,severity,evidence_text,retention_expires_at) VALUES(?,?,'threat','critical','EVIDENCE',datetime('now',?))"
).run(id, user, days);
flag("flag_1", carol.id, "+30 days"); flag("flag_old", carol.id, "-1 days"); flag("flag_bob", bob.id, "+30 days");
let caseId;

await test("each permission is enforced by the backend", async () => {
  await mod(bob, "GET", "flags", undefined, 403);
  await mod(bob, "GET", "cases", undefined, 403);
  await mod(bob, "GET", "moderators", undefined, 403);
  await mod(bob, "POST", "cases", { flagId: "flag_1" }, 403);
  await owner("PUT", "moderators/" + alice.id, { permissions: ["flags.review", "cases.assign"] });
  const { flags } = await mod(alice, "GET", "flags");
  assert.ok(flags.some(f => f.flagId === "flag_1") && !flags.some(f => f.flagId === "flag_old"));
  assert.ok(!JSON.stringify(flags).includes("CHT-"));
  await mod(alice, "POST", "cases", { flagId: "flag_old" }, 404);
  caseId = (await mod(alice, "POST", "cases", { flagId: "flag_1" }, 201)).caseId;
  await mod(alice, "POST", "cases", { flagId: "flag_1" }, 409);
  await mod(alice, "PUT", `cases/${caseId}/assignee`, { userId: dave.id }, 400); // not a moderator
  await mod(alice, "PUT", `cases/${caseId}/assignee`, { userId: bob.id });
});

await test("an assigned moderator only gets the actions granted", async () => {
  const c = "cases/" + caseId;
  await mod(bob, "GET", c, undefined, 403);
  await mod(bob, "GET", c + "/evidence", undefined, 403);
  await mod(bob, "POST", c + "/notes", { note: "n" }, 403);
  await mod(bob, "POST", c + "/restrictions", { hours: 1, reason: "r" }, 403);
  await mod(bob, "DELETE", c + "/restrictions", undefined, 403);
  await mod(bob, "POST", c + "/resolve", { resolution: "r" }, 403);
  await mod(bob, "PUT", c + "/assignee", { userId: null }, 403);
  await owner("PUT", "moderators/" + bob.id, { permissions: ["reports.view", "evidence.review", "cases.note", "restrictions.apply", "cases.resolve"] });
  assert.equal((await mod(bob, "GET", "cases")).cases.length, 1);
  assert.ok(!JSON.stringify(await mod(bob, "GET", c)).includes(carol.id));
  assert.equal((await mod(bob, "GET", c + "/evidence")).evidence[0].evidenceText, "EVIDENCE");
  await mod(bob, "POST", c + "/notes", { note: "checked" }, 201);
  assert.ok(events("evidence.viewed") === 1 && events("evidence.flags.viewed") === 1);
});

await test("permissions do not reach unassigned cases or your own", async () => {
  await owner("PUT", "moderators/" + alice.id, { permissions: ["reports.view", "evidence.review", "flags.review", "cases.assign", "cases.resolve"] });
  await mod(alice, "GET", "cases/" + caseId + "/evidence", undefined, 404);
  await mod(alice, "POST", "cases/" + caseId + "/resolve", { resolution: "r" }, 404);
  const own = (await owner("POST", "cases", { flagId: "flag_bob" }, 201)).caseId;
  await owner("PUT", `cases/${own}/assignee`, { userId: bob.id }, 400);
  assert.ok(!(await mod(bob, "GET", "cases")).cases.some(c => c.caseId === own));
  await mod(bob, "GET", "cases/" + own, undefined, 404);
});

await test("temporary restrictions block chat, are capped, and can be lifted", async () => {
  const c = "cases/" + caseId;
  await mod(bob, "POST", c + "/restrictions", { hours: 73, reason: "r" }, 400);
  await mod(bob, "POST", c + "/restrictions", { hours: 24, reason: "threats" }, 201);
  await is(403, "POST", "/api/match/queue", { token: carol.token, body: {} });
  const socket = await worker.fetch(new Request(ORIGIN + "/api/chat/room1", { headers: { Origin: ORIGIN, Upgrade: "websocket", "Sec-WebSocket-Protocol": `chattie, ${carol.token}` } }), env);
  assert.equal(socket.status, 403);
  await mod(bob, "DELETE", c + "/restrictions");
  await is(200, "POST", "/api/match/queue", { token: carol.token, body: {} });
});

await test("only the Owner can restrict a moderator", async () => {
  flag("flag_alice", alice.id, "+30 days");
  const id = (await owner("POST", "cases", { flagId: "flag_alice" }, 201)).caseId;
  await owner("PUT", `cases/${id}/assignee`, { userId: bob.id });
  await mod(bob, "POST", `cases/${id}/restrictions`, { hours: 1, reason: "r" }, 403);
  await owner("POST", `cases/${id}/restrictions`, { hours: 1, reason: "r" }, 201);
});

await test("resolution is final", async () => {
  await mod(bob, "POST", `cases/${caseId}/resolve`, { resolution: "warned" });
  await mod(bob, "POST", `cases/${caseId}/notes`, { note: "late" }, 409);
  await owner("PUT", `cases/${caseId}/assignee`, { userId: alice.id }, 409);
});

await test("suspension and revocation take effect immediately", async () => {
  await owner("PUT", `users/${bob.id}/status`, { status: "suspended" });
  await mod(bob, "GET", "me", undefined, 401);
  await owner("PUT", `users/${bob.id}/status`, { status: "active" });
  await mod(bob, "GET", "me");
  const open = db.prepare("SELECT case_id FROM moderation_cases WHERE assigned_to=? AND status='open'").get(bob.id);
  assert.ok(open);
  await owner("DELETE", "moderators/" + bob.id);
  await mod(bob, "GET", "me", undefined, 403);
  assert.equal(db.prepare("SELECT assigned_to FROM moderation_cases WHERE case_id=?").get(open.case_id).assigned_to, null);
  await owner("DELETE", "moderators/" + bob.id, undefined, 404);
});

await test("audit log is complete, reviewable, secret-free and append-only", async () => {
  for (const e of ["owner.login.success", "owner.login.failure", "moderator.appointed", "moderator.permissions.changed",
    "moderator.revoked", "moderator.denied", "case.opened", "case.assigned", "case.note.added", "case.resolved",
    "restriction.applied", "restriction.lifted", "evidence.viewed", "account.status.changed"]) assert.ok(events(e) > 0, e);
  const dump = JSON.stringify(db.prepare("SELECT * FROM owner_audit_logs").all());
  for (const secret of [password, hash, cookie.split("=")[1], alice.token, bob.token, "EVIDENCE"]) assert.ok(!dump.includes(secret));
  const mine = (await owner("GET", "audit?actor=" + bob.id)).events;
  assert.ok(mine.length && mine.every(e => e.actor === bob.id));
  assert.throws(() => db.exec("UPDATE owner_audit_logs SET outcome='x'"), /append-only/);
  assert.throws(() => db.exec("DELETE FROM owner_audit_logs"), /append-only/);
});

await test("sessions expire when idle or too old, on password change, and on logout", async () => {
  const signIn = async ip => (await call("POST", "/api/admin/login", { body: { username: "the-owner", password }, ip })).headers.get("Set-Cookie").split(";")[0];
  db.exec("UPDATE owner_sessions SET last_seen_at=last_seen_at-31*60*1000");
  await owner("GET", "session", undefined, 401);
  cookie = await signIn("4.4.4.4");
  db.exec("UPDATE owner_sessions SET expires_at=0");
  await owner("GET", "session", undefined, 401);
  cookie = await signIn("4.4.4.4");
  const saved = env.OWNER_PASSWORD_HASH; env.OWNER_PASSWORD_HASH = "salt_new:abc";
  await owner("GET", "session", undefined, 401);
  env.OWNER_PASSWORD_HASH = saved;
  await owner("POST", "logout", {});
  await owner("GET", "session", undefined, 401);
  const other = await signIn("5.5.5.5");
  cookie = await signIn("4.4.4.4");
  await owner("POST", "logout-all", {});
  await is(401, "GET", "/api/admin/session", { cookie: other });
});

await test("the global attempt cap locks out rotating networks", async () => {
  db.exec("DELETE FROM login_attempts");
  const statuses = [];
  for (let i = 0; i < 52; i++) statuses.push((await call("POST", "/api/admin/login", { body: { username: "the-owner", password: "bad" }, ip: "9.0.0." + i })).status);
  assert.equal(statuses.filter(s => s === 401).length, 52);
  // Over the global limit: one try per network, so a second try is refused...
  await is(429, "POST", "/api/admin/login", { body: { username: "the-owner", password: "bad" }, ip: "9.0.0.51" });
  // ...but the Owner on a clean network still gets in.
  await is(200, "POST", "/api/admin/login", { body: { username: "the-owner", password }, ip: "8.8.8.8" });
});

await test("IPv6 addresses in one /64 share a lockout", async () => {
  db.exec("DELETE FROM login_attempts");
  for (let i = 1; i <= 5; i++) await is(401, "POST", "/api/admin/login", { body: { username: "the-owner", password: "bad" }, ip: "2001:db8:1:2::" + i });
  await is(429, "POST", "/api/admin/login", { body: { username: "the-owner", password }, ip: "2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd" });
});

await test("a moderator cannot lift an Owner restriction, and old access is not restored", async () => {
  db.exec("DELETE FROM login_attempts");
  cookie = (await call("POST", "/api/admin/login", { body: { username: "the-owner", password }, ip: "7.7.7.7" })).headers.get("Set-Cookie").split(";")[0];
  await owner("POST", "moderators", { userId: bob.id, permissions: ["reports.view", "restrictions.apply"] }, 201);
  await mod(bob, "GET", "cases/" + caseId, undefined, 404);
  flag("flag_dave", dave.id, "+1 day");
  const id = (await owner("POST", "cases", { flagId: "flag_dave" }, 201)).caseId;
  await owner("PUT", `cases/${id}/assignee`, { userId: bob.id });
  await owner("POST", `cases/${id}/restrictions`, { hours: 720, reason: "owner" }, 201);
  await mod(bob, "DELETE", `cases/${id}/restrictions`);
  await is(403, "POST", "/api/match/queue", { token: dave.token, body: {} });
  await owner("DELETE", `cases/${id}/restrictions`);
  await is(200, "POST", "/api/match/queue", { token: dave.token, body: {} });
  assert.equal((await owner("GET", "users?q=" + "a".repeat(60))).users.length, 0);
  assert.equal((await owner("GET", "users?q=ali")).users.length, 1);
  await mod(bob, "GET", "flags", undefined, 403);
  const before = events("moderator.denied");
  for (let i = 0; i < 3; i++) await mod(bob, "GET", "flags", undefined, 403);
  assert.equal(events("moderator.denied"), before);
});

await test("a restriction applied mid-chat stops the next message", async () => {
  const { ChatRoom } = await import("../src/chat-room.ts");
  let relayed = 0, closed = 0;
  const socket = { deserializeAttachment: () => ({ userId: dave.id, last: 0 }), serializeAttachment() {}, send: () => relayed++, close: () => closed++ };
  const room = new ChatRoom({ storage: { get: async () => ({ roomId: "r" }), delete: async () => {}, put: async () => {}, setAlarm: async () => {} }, getWebSockets: () => [socket] },
    { ...env, MATCHMAKER: { idFromName: n => n, get: () => ({ fetch: async () => new Response() }) } });
  db.prepare("INSERT INTO moderation_actions(action_id,user_id,action_type,expires_at) VALUES('a1',?,'temporary_restriction',datetime('now','+1 hour'))").run(dave.id);
  await room.webSocketMessage(socket, '{"text":"hi"}');
  assert.ok(relayed === 0 && closed === 1);
});

console.log(`${count} admin tests passed`);

// Expired-flag cleanup
{
  db.exec(`INSERT INTO users(user_id,username) VALUES('u_ret','retention_user');
    INSERT INTO moderation_flags(flag_id,user_id,category,severity,evidence_text,retention_expires_at) VALUES
    ('f_old','u_ret','spam','low','x','2000-01-01 00:00:00'),('f_held','u_ret','spam','low','x','2000-01-01 00:00:00'),
    ('f_keep','u_ret','spam','low','x',NULL);
    INSERT INTO moderation_cases(case_id,subject_user_id) VALUES('c_ret','u_ret');
    INSERT INTO case_flags(case_id,flag_id) VALUES('c_ret','f_held');`);
  const left = () => db.prepare("SELECT flag_id FROM moderation_flags WHERE user_id='u_ret' ORDER BY 1").all().map(r => r.flag_id);
  const logs = () => db.prepare("SELECT count(*) n FROM owner_audit_logs WHERE event_type='retention.flags.deleted'").get().n;
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.deepEqual(left(), ["f_held", "f_keep"]);
  assert.equal(logs(), 1);
  db.exec("UPDATE moderation_cases SET status='resolved' WHERE case_id='c_ret'");
  await worker.scheduled({}, env);
  assert.deepEqual(left(), ["f_keep"]);
  console.log("cleanup tests passed");
}

// User reporting
{
  const { ChatRoom } = await import("../src/chat-room.ts");
  const store = new Map(), sockets = [];
  const storage = { get: async k => store.get(k), put: async (k, v) => store.set(k, v), delete: async k => store.delete(k), deleteAll: async () => store.clear(), setAlarm: async () => {} };
  const room = new ChatRoom({ storage, getWebSockets: () => sockets }, env);
  env.CHAT_ROOM = { idFromName: n => n, get: () => room };
  const join = async name => {
    const { token } = await is(201, "POST", "/api/register", { body: { username: name } });
    return { token, id: db.prepare("SELECT user_id id FROM users WHERE username=?").get(name).id };
  };
  const a = await join("reporter_a"), b = await join("reported_b"), outsider = await join("outsider_c");
  store.set("room", { roomId: "r1", participants: [a.id, b.id] });
  let att = { userId: b.id, last: 0 };
  sockets.push({ deserializeAttachment: () => att, serializeAttachment: v => att = v, send() {}, close() {} });
  await room.webSocketMessage(sockets[0], JSON.stringify({ text: "hello there" }));
  await room.webSocketClose(sockets[0]);
  const body = { category: "spam", description: "Kept sending adverts", messages: ["hello there"] };
  await is(404, "POST", "/api/report/r1", { token: outsider.token, body });
  await is(400, "POST", "/api/report/r1", { token: a.token, body: { ...body, messages: ["invented"] } });
  await is(201, "POST", "/api/report/r1", { token: a.token, body });
  await is(409, "POST", "/api/report/r1", { token: a.token, body });
  assert.equal(db.prepare("SELECT count(*) n FROM moderation_cases WHERE subject_user_id=?").get(b.id).n, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM report_evidence").get().n >= 1, true);
  await room.alarm();
  assert.equal(store.size, 0);
  console.log("report tests passed");
}

// Appeals
{
  const person = async name => {
    const { token } = await is(201, "POST", "/api/register", { body: { username: name } });
    return { token, id: db.prepare("SELECT user_id id FROM users WHERE username=?").get(name).id };
  };
  const u = await person("appellant"), m = await person("appeal_mod");
  db.prepare("INSERT INTO moderators(user_id,permissions_json) VALUES(?,'[]')").run(m.id);
  db.prepare("INSERT INTO moderation_cases(case_id,subject_user_id) VALUES('c_app',?)").run(u.id);
  db.prepare("INSERT INTO moderation_actions(action_id,user_id,actor_user_id,action_type,reason,expires_at,case_id) VALUES('act_app',?,'x','temporary_restriction','spam',datetime('now','+48 hours'),'c_app')").run(u.id);
  const live = () => db.prepare("SELECT expires_at>datetime('now') v FROM moderation_actions WHERE action_id='act_app'").get().v;
  await is(201, "POST", "/api/appeals", { token: u.token, body: { actionId: "act_app", explanation: "Not me" } });
  await is(404, "POST", "/api/appeals", { token: m.token, body: { actionId: "act_app", explanation: "x" } });
  assert.equal(live(), 1);
  const id = db.prepare("SELECT appeal_id id FROM appeals").get().id;
  const decide = { token: m.token, body: { outcome: "reversed", reason: "Mistake" } };
  await is(403, "GET", "/api/mod/appeals", { token: m.token });
  await is(403, "POST", `/api/mod/appeals/${id}/decide`, decide);
  db.prepare("UPDATE moderators SET permissions_json=? WHERE user_id=?").run('["appeals.view","appeals.decide"]', m.id);
  await is(200, "POST", `/api/mod/appeals/${id}/decide`, decide);
  assert.equal(live(), 0);
  await is(409, "POST", `/api/mod/appeals/${id}/decide`, decide);
  console.log("appeal tests passed");
}

// Evidence download
{
  const { token } = await is(201, "POST", "/api/register", { body: { username: "download_mod" } });
  const id = db.prepare("SELECT user_id id FROM users WHERE username='download_mod'").get().id;
  db.prepare("INSERT INTO moderators(user_id,permissions_json) VALUES(?,?)").run(id, '["evidence.review"]');
  db.prepare("UPDATE moderation_cases SET assigned_to=? WHERE case_id='c_app'").run(id);
  await is(403, "GET", "/api/mod/cases/c_app/download", { token });
  db.prepare("UPDATE moderators SET permissions_json=? WHERE user_id=?").run('["evidence.download"]', id);
  const out = await call("GET", "/api/mod/cases/c_app/download", { token });
  assert.equal(out.status, 200);
  assert.match(out.headers.get("Content-Disposition"), /attachment/);
  await is(404, "GET", "/api/mod/cases/c_ret/download", { token });
  assert.equal(db.prepare("SELECT count(*) n FROM owner_audit_logs WHERE event_type='evidence.downloaded'").get().n, 1);
  console.log("download tests passed");
}
