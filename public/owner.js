// All user-supplied values are rendered with textContent, never as HTML.
const $ = id => document.getElementById(id);
let permissionList = [], moderators = [], auditOffset = 0;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const note = text => { $("notice").textContent = text; };
const button = (label, run, className = "secondary") =>
  el("button", { type: "button", className, textContent: label, onclick: () => run().catch(e => note(e.message)) });

async function api(path, method = "GET", body) {
  const response = await fetch(`/api/admin/${path}`, {
    method, credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "login") showLogin();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function showLogin() {
  $("console").classList.add("hidden");
  $("login").classList.remove("hidden");
  // Do not leave administrative data in the page after the session ends.
  for (const id of ["search-results", "moderator-list", "case-list", "case-detail", "flag-list", "audit-list"]) $(id).replaceChildren();
}
async function showConsole() {
  const session = await api("session");
  permissionList = session.permissions;
  $("login").classList.add("hidden");
  $("console").classList.remove("hidden");
  await openTab("moderators");
}
async function openTab(name) {
  document.querySelectorAll("[data-panel]").forEach(p => p.classList.toggle("hidden", p.dataset.panel !== name));
  document.querySelectorAll("[data-tab]").forEach(b => b.toggleAttribute("aria-current", b.dataset.tab === name));
  if (name === "moderators") await loadModerators();
  if (name === "cases") { await loadModerators(); await loadCases(); }
  if (name === "audit") await loadAudit(true);
}

function permissionBoxes(selected) {
  const boxes = permissionList.map(p => el("input", { type: "checkbox", value: p, checked: selected.includes(p) }));
  return {
    node: el("div", { className: "perms" }, ...boxes.map(b => el("label", {}, b, b.value))),
    value: () => boxes.filter(b => b.checked).map(b => b.value)
  };
}

async function loadModerators() {
  moderators = (await api("moderators")).moderators;
  $("moderator-list").replaceChildren(...(moderators.length ? moderators.map(m => {
    const perms = permissionBoxes(m.permissions);
    return el("div", { className: "card" },
      el("strong", { textContent: m.username }), el("div", { className: "muted small", textContent: `${m.userId} · account ${m.status}` }),
      perms.node,
      el("div", { className: "row" },
        button("Save permissions", async () => { await api(`moderators/${m.userId}`, "PUT", { permissions: perms.value() }); note("Permissions saved."); await loadModerators(); }),
        button("Activity", async () => { $("audit-actor").value = m.userId; await openTab("audit"); }),
        button("Revoke", async () => {
          if (!confirm(`Revoke ${m.username}'s moderator role?`)) return;
          await api(`moderators/${m.userId}`, "DELETE"); note("Moderator revoked."); await loadModerators();
        }, "danger")));
  }) : [el("p", { className: "muted", textContent: "No moderators appointed." })]));
}

async function search() {
  const { users } = await api(`users?q=${encodeURIComponent($("search").value.trim())}`);
  $("search-results").replaceChildren(...(users.length ? users.map(u => {
    const card = el("div", { className: "card" },
      el("strong", { textContent: u.username }), el("div", { className: "muted small", textContent: `${u.userId} · ${u.status}${u.isModerator ? " · moderator" : ""}` }));
    if (!u.isModerator && u.status === "active") {
      const perms = permissionBoxes([]);
      card.append(perms.node, el("div", { className: "row" }, button("Appoint moderator", async () => {
        if (!confirm(`Appoint ${u.username} (${u.userId}) as moderator?`)) return;
        await api("moderators", "POST", { userId: u.userId, permissions: perms.value() });
        note("Moderator appointed."); await search(); await loadModerators();
      }, "primary")));
    }
    const next = u.status === "active" ? ["suspended", "banned"] : ["active"];
    card.append(el("div", { className: "row" }, ...next.map(status => button(`Set ${status}`, async () => {
      if (!confirm(`Set ${u.username} to ${status}?`)) return;
      await api(`users/${u.userId}/status`, "PUT", { status }); await search(); await loadModerators();
    }, status === "active" ? "secondary" : "danger"))));
    return card;
  }) : [el("p", { className: "muted", textContent: "No matching account." })]));
}

async function loadCases() {
  const { cases } = await api("cases");
  $("case-list").replaceChildren(...(cases.length ? cases.map(c => el("div", { className: "card" },
    el("strong", { textContent: `${c.subjectUsername} · ${c.status}` }),
    el("div", { className: "muted small", textContent: `${c.caseId} · opened ${c.createdAt} UTC` }),
    el("div", { className: "row" }, button("Open", () => openCase(c.caseId))))) :
    [el("p", { className: "muted", textContent: "No cases yet." })]));
}

async function openCase(id) {
  const { case: c, reports, history } = await api(`cases/${id}`);
  const refresh = async () => { await loadCases(); await openCase(id); };
  const card = el("div", { className: "card" }, el("strong", { textContent: `Case: ${c.subjectUsername} (${c.status})` }),
    el("div", { className: "muted small", textContent: `Subject ${c.subjectUserId}` }),
    ...reports.map(r => el("p", { textContent: `Report · ${r.category} · ${r.description || ""}` })),
    ...history.map(h => el("div", { className: "small", textContent: `${h.createdAt} · ${h.actor} · ${h.event}${h.notes ? " · " + h.notes : ""}` })));
  const evidence = el("div");
  card.append(el("div", { className: "row" }, button("Show evidence (access is logged)", async () => {
    const data = await api(`cases/${id}/evidence`);
    evidence.replaceChildren(...(data.evidence.length ? data.evidence.map(e => el("p", { textContent: e.evidenceText })) :
      [el("p", { className: "muted", textContent: "No unexpired evidence." })]));
  })), evidence);
  if (c.status === "open") {
    const assignee = el("select", { ariaLabel: "Assignee" }, el("option", { value: "", textContent: "Unassigned" }),
      ...moderators.filter(m => m.userId !== c.subjectUserId && m.status === "active").map(m => el("option", { value: m.userId, textContent: m.username })));
    assignee.value = c.assignedTo || "";
    const text = el("input", { ariaLabel: "Note, restriction reason or resolution", placeholder: "Note, restriction reason or resolution", maxLength: 1000 });
    const hours = el("input", { type: "number", min: 1, max: 720, value: 24, ariaLabel: "Restriction hours" });
    card.append(assignee,
      el("div", { className: "row" }, button("Save assignee", async () => { await api(`cases/${id}/assignee`, "PUT", { userId: assignee.value || null }); await refresh(); })),
      text, hours,
      el("div", { className: "row" },
        button("Add note", async () => { await api(`cases/${id}/notes`, "POST", { note: text.value }); await refresh(); }),
        button("Restrict for hours", async () => {
          if (!confirm(`Restrict ${c.subjectUsername} for ${hours.value} hours?`)) return;
          await api(`cases/${id}/restrictions`, "POST", { hours: Number(hours.value), reason: text.value }); await refresh();
        }, "danger"),
        button("Resolve", async () => { await api(`cases/${id}/resolve`, "POST", { resolution: text.value }); await refresh(); })));
  }
  card.append(el("div", { className: "row" }, button("Lift restrictions", async () => { await api(`cases/${id}/restrictions`, "DELETE"); await refresh(); })));
  $("case-detail").replaceChildren(card);
}

async function loadFlags() {
  const { flags } = await api("flags");
  $("flag-list").replaceChildren(...(flags.length ? flags.map(f => el("div", { className: "card" },
    el("strong", { textContent: `${f.subjectUsername} · ${f.category} · ${f.severity}` }),
    el("p", { textContent: f.evidenceText }),
    f.caseId ? el("div", { className: "muted small", textContent: `In case ${f.caseId}` }) :
      el("div", { className: "row" }, button("Open case", async () => { await api("cases", "POST", { flagId: f.flagId }); await loadCases(); await loadFlags(); })))) :
    [el("p", { className: "muted", textContent: "No unexpired flags." })]));
}

async function loadAudit(reset) {
  if (reset) { auditOffset = 0; $("audit-list").replaceChildren(); }
  const actor = $("audit-actor").value.trim();
  const { events } = await api(`audit?offset=${auditOffset}${actor ? "&actor=" + encodeURIComponent(actor) : ""}`);
  auditOffset += events.length;
  $("audit-list").append(...events.map(e => el("div", { className: "card small" },
    el("strong", { textContent: `${e.event} · ${e.outcome}` }),
    el("div", { textContent: `${e.createdAt} UTC · actor ${e.actor || "not signed in"}${e.subject ? " · subject " + e.subject : ""}` }),
    el("div", { className: "muted", textContent: e.metadata || "" }))));
  $("audit-more").classList.toggle("hidden", events.length < 100);
}

const submit = (id, run) => { $(id).onsubmit = e => { e.preventDefault(); note(""); run().catch(err => note(err.message)); }; };
submit("login-form", async () => {
  const password = $("owner-password").value;
  $("owner-password").value = "";
  await api("login", "POST", { username: $("owner-username").value, password });
  await showConsole();
});
submit("search-form", search);
submit("audit-form", () => loadAudit(true));
document.querySelectorAll("[data-tab]").forEach(b => { b.onclick = () => { note(""); openTab(b.dataset.tab).catch(e => note(e.message)); }; });
$("load-flags").onclick = () => loadFlags().catch(e => note(e.message));
$("audit-more").onclick = () => loadAudit(false).catch(e => note(e.message));
$("logout").onclick = () => api("logout", "POST", {}).then(showLogin).catch(e => note(e.message));
$("logout-all").onclick = () => api("logout-all", "POST", {}).then(showLogin).catch(e => note(e.message));
showConsole().catch(showLogin);
