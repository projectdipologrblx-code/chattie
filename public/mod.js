const $ = id => document.getElementById(id);
const token = sessionStorage.getItem("chattie_token");
let perms = [];
const owner = location.hash === "#owner"; // uses the Owner session cookie
const el = (tag, text, parent) => { const n = document.createElement(tag); if (text) n.textContent = text; if (parent) parent.append(n); return n; };
const say = text => { $("msg").textContent = text; };
async function api(path, method = "GET", body) {
  const res = await fetch(`/api/${owner ? "admin" : "mod"}/${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}
const button = (label, parent, run) => { const b = el("button", label, parent); b.onclick = async () => { b.disabled = true; say(""); try { await run(); } catch (e) { say(e.message); } b.disabled = false; }; };

async function list() {
  const view = $("view"); view.replaceChildren();
  if (perms.includes("appeals.view")) await appeals(view);
  if (!perms.includes("reports.view") && !perms.includes("cases.assign")) return;
  el("h2", "Cases", view);
  const { cases } = await api("cases");
  if (!cases.length) el("p", "No cases.", view);
  for (const c of cases) {
    const card = el("div", "", view); card.className = "card";
    el("strong", `${c.subjectUsername} · ${c.status}`, card);
    el("p", `Opened ${c.createdAt} UTC`, card);
    if (perms.includes("reports.view")) button("Open", card, () => open(c.caseId));
  }
}

async function appeals(view) {
  el("h2", "Appeals", view);
  for (const a of (await api("appeals")).appeals) {
    const card = el("div", "", view); card.className = "card";
    el("strong", `${a.username} · ${a.status}`, card);
    for (const line of [`Original reason: ${a.originalReason}`, `Appeal: ${a.explanation}`, a.evidence, a.infoResponse]) if (line) el("p", line, card);
    if (perms.includes("reports.view")) button("Open case", card, () => open(a.caseId));
    if (!["submitted", "under_review", "awaiting_info"].includes(a.status)) continue;
    const note = el("input", "", card); note.placeholder = "Reason or question";
    const hours = el("input", "", card); hours.placeholder = "Reduced total hours"; hours.type = "number";
    const send = (step, body) => async () => { await api(`appeals/${a.appealId}/${step}`, "POST", body()); await list(); };
    if (perms.includes("appeals.review")) { button("Start review", card, send("review", () => ({}))); button("Request info", card, send("request-info", () => ({ message: note.value }))); }
    if (perms.includes("appeals.decide")) for (const outcome of ["upheld", "reduced", "reversed", "closed"])
      button(`Mark ${outcome}`, card, send("decide", () => ({ outcome, reason: note.value, hours: Number(hours.value) })));
  }
}

async function open(id) {
  const data = await api(`cases/${id}`), view = $("view"); view.replaceChildren();
  button("Back", view, list);
  el("h2", `${data.case.subjectUsername} · ${data.case.status}`, view);
  el("p", `Opened ${data.case.createdAt} UTC`, view);
  for (const r of data.reports) el("p", `Report: ${r.category}. ${r.description || ""}`, view);
  if (perms.includes("evidence.review")) button("View evidence", view, async () => {
    const { evidence } = await api(`cases/${id}/evidence`);
    for (const e of evidence) el("p", e.evidenceText, view).className = "card";
    if (!evidence.length) say("No evidence available.");
  });
  if (perms.includes("evidence.download")) button("Download evidence", view, async () => {
    const file = await api(`cases/${id}/download`);
    const link = el("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    link.download = `${id}-evidence.json`; link.click(); URL.revokeObjectURL(link.href);
  });
  el("h2", "History", view);
  for (const h of data.history) el("p", `${h.createdAt} · ${h.event}${h.notes ? ": " + h.notes : ""}`, view);
  const form = (permission, label, fields, run) => {
    if (!perms.includes(permission)) return;
    const card = el("div", "", view); card.className = "card";
    const inputs = fields.map(([hint, type]) => { const i = el("input", "", card); i.placeholder = hint; i.type = type; return i; });
    button(label, card, async () => { await run(inputs.map(i => i.value)); await open(id); });
  };
  if (data.case.status === "open") {
    form("cases.note", "Add note", [["Investigation note", "text"]], ([note]) => api(`cases/${id}/notes`, "POST", { note }));
    form("restrictions.apply", "Restrict", [["Hours (1–72)", "number"], ["Reason", "text"]], ([hours, reason]) => api(`cases/${id}/restrictions`, "POST", { hours: Number(hours), reason }));
    form("cases.resolve", "Resolve case", [["Resolution", "text"]], ([resolution]) => api(`cases/${id}/resolve`, "POST", { resolution }));
  }
  form("restrictions.apply", "Lift my restrictions", [], () => api(`cases/${id}/restrictions`, "DELETE"));
}

(async () => {
  if (!token && !owner) return say("Sign in on the Chattie home page, then open /mod in the same tab.");
  try { perms = (await api(owner ? "session" : "me")).permissions; await list(); } catch (e) { say(e.message); }
})();
