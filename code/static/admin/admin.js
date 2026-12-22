"use strict";
/* Admin console (SPEC 8.2). All text goes in with textContent, never innerHTML. */
const app = document.getElementById("app");
const A = { me: null, ov: null, tab: "event", skew: 0, timer: null };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
function toast(msg, err) { const t = document.getElementById("toast"); t.textContent = msg; t.className = "show" + (err ? " err" : ""); clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3500); }
async function api(path, body, form) {
  const opt = { headers: { "X-Requested-With": "bj" }, credentials: "same-origin" };
  if (body !== undefined) { opt.method = "POST"; if (form) opt.body = body; else { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); } }
  let res;
  try { res = await fetch(path, opt); } catch (e) { throw new Error("Cannot reach the lab server."); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/admin/login") { A.me = null; renderLogin(); throw new Error("Signed out."); }
  if (res.status === 403 && data.error === "Admin sign-in needed.") {   // a student signed in on this browser replaced the admin session
    A.me = null; renderLogin("This browser is now signed in as a student, which signed the admin out. Use a separate browser or a private window for each student, then sign in here again.");
    throw new Error("Signed out.");
  }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
const safe = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
const hhmm = (ts) => (ts ? new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
const num = (n) => (n === null || n === undefined ? "" : Number(n) % 1 ? Number(n).toFixed(1) : String(Number(n)));
const serverNow = () => Date.now() / 1000 - A.skew;

/* ---------- login ---------- */
function renderLogin(msg) {
  document.getElementById("nav").replaceChildren(); document.getElementById("out").hidden = true; document.getElementById("who").textContent = "";
  const user = h("select", { id: "au" }, h("option", { value: "adminA" }, "Admin A (full)"), h("option", { value: "adminB" }, "Admin B (limited)"));
  const pw = h("input", { id: "ap", type: "password", autocomplete: "current-password" });
  const err = h("div", { class: "warn", role: "alert" }, msg || "");
  const go = async (e) => { e.preventDefault(); err.textContent = ""; try { await api("/admin/login", { user: user.value, password: pw.value }); await boot(); } catch (ex) { err.textContent = ex.message; } };
  fill(app, h("form", { class: "login card", onsubmit: go }, h("h1", {}, "Admin sign-in"), h("label", {}, "Who", user), h("label", {}, "Password", pw), err, h("button", { class: "primary", type: "submit" }, "Sign in"),
    h("p", { class: "muted" }, "Passwords are set in the .env file on this laptop.")));
}

/* ---------- shell ---------- */
const TABS = [["event", "Event"], ["teams", "Teams and penalties"], ["results", "Results"], ["queue", "Queue"], ["users", "Users"], ["files", "Files"], ["audit", "Audit"]];
function renderNav() {
  fill(document.getElementById("nav"), TABS.map(([k, l]) => h("a", { href: "#/" + k, class: A.tab === k ? "on" : "" }, l)));
}
window.addEventListener("hashchange", () => { A.tab = (location.hash.match(/^#\/(\w+)/) || [])[1] || "event"; route(); });
async function refresh() {
  const t0 = Date.now() / 1000;
  A.ov = await api("/api/admin/overview");
  A.skew = (t0 + Date.now() / 1000) / 2 - A.ov.now;
}
function route() {
  if (!A.me) return;
  renderNav();
  const page = PAGES[A.tab] || PAGES.event;
  fill(app); A.cur = page(app);
}
function tickClock() {
  if (!A.ov) return;
  const t = A.ov.timer, c = document.getElementById("clock");
  let left = t.state === "running" ? Math.max(0, Math.floor(t.ends_at - serverNow())) : t.remaining_s;
  const f = (n) => String(n).padStart(2, "0");
  c.textContent = t.state === "idle" ? "Not started" : t.state === "over" ? "Time is up" : (t.state === "paused" ? "Paused " : "") + `${f(Math.floor(left / 3600))}:${f(Math.floor(left / 60) % 60)}:${f(left % 60)}`;
}

/* ---------- pages ---------- */
const PAGES = {};

PAGES.event = (el) => {
  const box = h("div"), urls = h("div");
  const minutes = h("input", { type: "number", value: "180", min: "10", max: "600", class: "n", "aria-label": "Event minutes" });
  const ext = h("input", { type: "number", value: "10", class: "n", "aria-label": "Minutes to add" });
  const act = (action, extra) => safe(async () => { await api("/api/admin/event", Object.assign({ action }, extra || {})); await refresh(); draw(); toast("Done: " + action); });
  const draw = () => {
    const o = A.ov, t = o.timer;
    const nTeams = o.teams.length, noCS = o.teams.filter((x) => !x.has_cs).map((x) => x.team);
    fill(box,
      h("div", { class: "card" }, h("h2", {}, "Event clock"),
        h("p", {}, "State: ", h("b", {}, t.state), t.state !== "idle" ? `  |  ${t.minutes} minutes  |  elapsed ${Math.floor(t.elapsed_s / 60)} min` : ""),
        h("p", { class: "muted" }, `Pass-by unlocks for Cyber students at minute ${o.costs.passby_unlock_min}. Pressing Start locks team composition.`),
        t.state === "idle" ? h("div", { class: "row" }, "Length (minutes)", minutes, h("button", { class: "primary", onclick: safe(async () => { if (!confirm(`Start the event for ${nTeams} teams? Team composition locks now.`)) return; await act("start", { minutes: Number(minutes.value) })(); }) }, "Start event"))
          : h("div", { class: "row" }, t.state === "paused" ? h("button", { onclick: act("resume") }, "Resume") : t.state === "running" ? h("button", { onclick: act("pause") }, "Pause") : null,
            h("button", { onclick: safe(async () => { if (confirm("Stop the event now? Students can no longer act.")) await act("stop")(); }) }, "Stop event"),
            "Add minutes", ext, h("button", { onclick: () => act("extend", { minutes: Number(ext.value) })() }, "Change length"))),
      h("div", { class: "card" }, h("h2", {}, "Overview"),
        h("p", {}, `${nTeams} teams, ${o.teams.reduce((a, x) => a + x.members.length, 0)} students. Composition ${o.locked ? "locked" : "open"}.`),
        noCS.length ? h("p", {}, "Teams with no Cyber student (BA hints cost ", o.costs.ba_no_cs, "; they open the Cyber findings after the first Cyber handover): ", h("b", {}, noCS.join(", "))) : h("p", { class: "muted" }, "Every team has a Cyber student."),
        h("p", {}, "Results are ", h("b", {}, o.published ? "RELEASED" : "sealed"), ".  ",
          h("button", { class: o.published ? "" : "primary", onclick: safe(async () => { const on = !o.published; if (!confirm(on ? "Release scores to every student now?" : "Seal the scores again?")) return; await api("/api/admin/publish", { published: on }); await refresh(); draw(); }) }, o.published ? "Seal scores again" : "Release scores"),
          "  ", h("a", { class: "btn", href: "/api/admin/final.csv" }, "Download final marks CSV"))),
      h("div", { class: "card" }, h("h2", {}, "Student URL"), urls),
      h("div", { class: "card" }, h("h2", {}, "Network check"), h("p", { class: "muted" }, "Run this on the event morning, on the college Wi-Fi. It changes nothing on the laptop."),
        h("button", { onclick: safe(async () => { fill(net, h("p", { class: "muted" }, "Checking… (up to 30 seconds)")); const r = await api("/api/admin/network");
          const yes = (b) => h("b", { class: b ? "" : "warn" }, b ? "yes" : "NO");
          fill(net, h("table", { class: "ledger" }, h("tbody", {},
            h("tr", {}, h("td", {}, "Laptop address"), h("td", {}, r.lan_ips.join(", ") || h("b", { class: "warn" }, "none"))),
            h("tr", {}, h("td", {}, `Port ${r.port} listening`), h("td", {}, yes(r.listening))),
            ...r.wifi.map((w) => h("tr", {}, h("td", {}, `Network "${w.network}"`), h("td", {}, h("b", { class: w.category === "Private" ? "" : "warn" }, String(w.category))))),
            h("tr", {}, h("td", {}, "Firewall lets students in"), h("td", {}, yes(r.firewall.ok), " ", h("span", { class: "muted" }, [...r.firewall.port_rules, ...r.firewall.python_rules].join("; ")))),
            ...r.providers.map((p) => h("tr", {}, h("td", {}, `${p.provider} (${p.host})`), h("td", {}, "reachable ", yes(p.reachable), ", key set ", p.key_set ? "yes" : "no"))))),
            h("ul", {}, r.advice.map((a) => h("li", {}, a)))); }) }, "Run network check"), net),
      h("div", { class: "card" }, h("h2", {}, "Rehearsal reset"), h("p", { class: "muted" }, "Clears the clock, submissions, results, hints, handovers, pass-bys and penalties. Keeps the user list. Use it after the dress rehearsal."),
        h("button", { class: "danger", onclick: safe(async () => { const c = prompt("This wipes the event data. Type RESET to confirm."); if (c !== "RESET") return; await api("/api/admin/reset", { confirm: "RESET" }); await refresh(); draw(); toast("Event data cleared."); }) }, "Reset event data")));
  };
  const net = h("div");
  safe(async () => { const r = await api("/api/admin/url"); fill(urls, r.urls.length ? r.urls.map((u) => h("div", { class: "row", style: "align-items:flex-start;margin-bottom:.6rem" }, h("img", { class: "qr", src: "/api/admin/qr.svg?u=" + encodeURIComponent(u), alt: "QR code for " + u }), h("div", {}, h("p", { class: "big" }, u), h("p", { class: "muted" }, "Students open this on the same Wi-Fi.")))) : h("p", { class: "warn" }, "No network address found. Is the laptop on the Wi-Fi?")); })();
  el.append(h("h1", {}, "Event"), box); draw();
  return { update: draw };
};

PAGES.teams = (el) => {
  const box = h("div");
  const draw = () => {
    const o = A.ov, full = A.ov.full;
    const csCards = o.cards.filter((c) => c.role === "CS"), baCards = o.cards.filter((c) => c.role === "BA");
    fill(box, o.teams.length ? h("div", { class: "tablewrap" }, h("table", { class: "ledger" },
      h("thead", {}, h("tr", {}, ["Team", "CS/BA", "Handover", "Pass-by", "CTF (item 3)", "Hint cards", "Add hint", "AI misuse", "Steps missed", "Notes", "Final"].map((x) => h("th", {}, x)))),
      h("tbody", {}, o.teams.map((t) => {
        const hintChips = t.hints.map((x) => h("span", { class: "chip" }, `${x.card} −${num(x.cost)}`, (x.role === "CS" && !full) ? null : h("button", { title: "Undo", onclick: safe(async () => { if (!confirm(`Undo ${x.card} for ${t.team}?`)) return; await api("/api/admin/hint", { team: t.team, card: x.card, action: "undo" }); await reload(); }) }, "×")));
        const taken = new Set(t.hints.map((x) => x.card));
        const pick = h("select", { "aria-label": "Hint card for " + t.team }, h("option", { value: "" }, "card…"),
          h("optgroup", { label: `CS (−${o.costs.cs})${full ? "" : " Admin A only"}` }, csCards.map((c) => h("option", { value: c.card, disabled: !full || taken.has(c.card) }, `${c.card} ${c.title}`))),
          h("optgroup", { label: `BA (−${t.has_cs ? o.costs.ba_with_cs : o.costs.ba_no_cs})` }, baCards.map((c) => h("option", { value: c.card, disabled: taken.has(c.card) }, `${c.card} ${c.title}`))));
        const add = h("button", { onclick: safe(async () => { if (!pick.value) return; await api("/api/admin/hint", { team: t.team, card: pick.value, action: "record" }); await reload(); }) }, "Record");
        const PB = { ctf: "CTF pass-by", full_cyber: "Full cyber pass-by" };
        const COST = { ctf: `costs ${o.costs.passby} marks`, full_cyber: "costs no extra marks", nocs: "costs nothing" };
        const mark = (type, label) => safe(async () => { if (!confirm(`${label} for ${t.team}? It ${COST[type]} and freezes the team's BA screens for ${o.costs.freeze_min} minutes.`)) return; await api("/api/admin/passby", { team: t.team, type }); await reload(); });
        const frozen = t.freeze && t.freeze.until ? h("div", { class: "muted" }, "Frozen until " + hhmm(t.freeze.until)) : null;
        const pb = !t.has_cs ? (t.handover_complete ? h("span", { class: "pill ok" }, "Findings released")
            : t.nocs_opened_at ? h("div", {}, h("span", { class: "pill review" }, "Findings opened " + hhmm(t.nocs_opened_at)), frozen)
            : t.nocs_available ? h("button", { onclick: mark("nocs", "Open the Cyber findings") }, "Open findings")
            : h("span", { class: "muted" }, "no CS: findings open after the first Cyber handover"))
          : t.passby_at ? h("div", {}, h("span", { class: "pill review" }, (PB[t.passby_type] || "Pass-by") + " " + hhmm(t.passby_at)), frozen,
            t.passby_next === "full_cyber" ? h("button", { onclick: mark("full_cyber", "Record the full cyber pass-by") }, "Full cyber") : null)
          : t.handover_complete ? h("span", { class: "muted" }, "not needed")
          : h("button", { onclick: mark("ctf", "Record the CTF pass-by") }, "CTF pass-by");
        const ctfSel = h("select", { "aria-label": "CTF cleared for " + t.team, disabled: !full || !t.has_cs, onchange: safe(async () => { await api("/api/admin/ctf", { team: t.team, value: ctfSel.value }); await reload(); }) },
          [["auto", "auto"], ["Y", "Y"], ["N", "N"]].map(([v, l]) => h("option", { value: v, selected: t.ctf_override === v }, l)));
        const ctfCell = h("div", {}, h("b", {}, num(t.item3[0]) + "/10 "), t.has_cs ? ctfSel : null, h("div", { class: "muted" }, t.item3[1]));
        const ai = h("input", { type: "checkbox", checked: t.ai_misuse, "aria-label": "AI misuse " + t.team, onchange: safe(async () => { if (ai.checked && !confirm(`Mark AI misuse for ${t.team}? It costs ${o.costs.ai_misuse} marks.`)) { ai.checked = false; return; } await api("/api/admin/penalty", { team: t.team, ai_misuse: ai.checked }); await reload(); }) });
        const steps = h("input", { type: "text", class: "n", value: t.steps_missed_override === null ? "" : String(t.steps_missed_override), placeholder: "judge", "aria-label": "Steps missed " + t.team, onchange: safe(async () => { await api("/api/admin/penalty", { team: t.team, steps_missed_override: steps.value.trim() }); await reload(); }) });
        const notes = h("input", { type: "text", value: t.notes, "aria-label": "Notes " + t.team, onchange: safe(async () => { await api("/api/admin/penalty", { team: t.team, notes: notes.value }); await reload(); }) });
        return h("tr", {}, h("td", { class: "team" }, h("b", {}, t.team)), h("td", {}, `${t.cs}/${t.ba}`, t.has_cs ? "" : h("div", { class: "warn" }, "no CS")),
          h("td", {}, t.handover_complete ? h("span", { class: "pill ok" }, "Complete") : h("span", { class: "pill none" }, "Open")), h("td", {}, pb), h("td", {}, ctfCell),
          h("td", {}, hintChips.length ? hintChips : h("span", { class: "muted" }, "none")), h("td", {}, h("div", { class: "row" }, pick, add)),
          h("td", {}, ai), h("td", {}, steps), h("td", {}, notes), h("td", { class: "num" }, t.final ? num(t.final.final_marks) + (t.final.negative ? " (raw " + num(t.final.final_raw) + ")" : "") : h("span", { class: "muted" }, "no score")));
      })))) : h("p", { class: "empty" }, "No teams yet. Import users first."));
  };
  const reload = async () => { await refresh(); draw(); toast("Saved"); };
  el.append(h("h1", {}, "Teams and penalties"), h("p", { class: "lead" }, A.ov.full ? "Every change is recorded in the audit trail." : "You are Admin B: CS hint cards are view-only for you."), box);
  draw();
  return { update: () => { if (!el.contains(document.activeElement) || document.activeElement === document.body) draw(); } };
};

PAGES.results = (el) => {
  const list = h("div"), detail = h("div");
  const show = safe(async (team) => {
    const r = await api("/api/admin/result?team=" + encodeURIComponent(team));
    if (!r.result) { fill(detail, h("div", { class: "card" }, h("p", {}, team + ": no judge result yet."))); return; }
    const res = r.result, scores = res.item_scores;
    const ov = h("div", { class: "row" }, "Override item", h("select", { id: "oi" }, Object.keys(scores).map((k) => h("option", { value: k }, "Item " + k))), h("input", { id: "om", type: "number", step: "0.5", class: "n" }),
      h("button", { onclick: safe(async () => { await api("/api/admin/override", { team, item: Number(document.getElementById("oi").value), marks: Number(document.getElementById("om").value) }); toast("Overridden"); show(team); await refresh(); }) }, "Set"));
    fill(detail, h("div", { class: "card" }, h("h2", {}, team), h("p", {}, "Judge total ", h("b", {}, num(res.judge_total)), "  |  Final ", h("b", {}, r.final ? num(r.final.final_marks) : ""), res.needs_review ? h("span", { class: "pill review" }, " needs review") : null),
      res.review_reasons.length ? h("ul", {}, res.review_reasons.map((x) => h("li", {}, String(x)))) : null,
      res.meta && res.meta.sources ? h("p", { class: "muted" }, `Writer: ${res.meta.sources.writer}. Evaluator: ${res.meta.sources.evaluator.join(", ")}. Checker: ${res.meta.sources.checker.join(", ")}. ` +
        (res.meta.served_from_cache ? "Served from cache. " : `Took ${res.meta.times ? res.meta.times.total_s : "?"} s. `) + (res.meta.overrides && Object.keys(res.meta.overrides).length ? "Admin overrides: items " + Object.keys(res.meta.overrides).join(", ") + "." : "")) : null,
      h("div", { class: "tablewrap" }, h("table", { class: "ledger" }, h("thead", {}, h("tr", {}, ["Item", "Part", "Awarded", "Max", "Why", "Source"].map((x) => h("th", {}, x)))),
        h("tbody", {}, res.breakdown.map((p) => h("tr", {}, h("td", {}, p.item), h("td", {}, p.part), h("td", { class: "num" }, num(p.awarded)), h("td", { class: "num" }, num(p.max)), h("td", {}, p.why || ""), h("td", {}, p.source || "")))))),
      h("p", {}, "Steps missed (judges): ", res.steps_missed.join(", ") || "none"), ov,
      r.report ? h("details", {}, h("summary", {}, "Written report"), h("pre", { class: "rpt" }, r.report)) : h("p", { class: "muted" }, "No report file.")));
  });
  const draw = () => fill(list, h("div", { class: "tablewrap" }, h("table", { class: "ledger" }, h("thead", {}, h("tr", {}, ["Team", "Submitted", "Job", "Judge total", "Final", ""].map((x) => h("th", {}, x)))),
    h("tbody", {}, A.ov.teams.map((t) => h("tr", {}, h("td", {}, h("b", {}, t.team)), h("td", {}, t.submission ? hhmm(t.submission.ts) : "—"), h("td", {}, t.job ? `${t.job.status} (${t.job.stage})` : "—"),
      h("td", { class: "num" }, num(t.judge_total)), h("td", { class: "num" }, t.final ? num(t.final.final_marks) : ""), h("td", {}, t.judge_total !== null ? h("button", { onclick: () => show(t.team) }, "Breakdown") : null)))))));
  el.append(h("h1", {}, "Results"), h("p", { class: "row" }, h("a", { class: "btn", href: "/api/admin/final.csv" }, "Download final marks CSV")), list, detail);
  draw();
  return { update: draw };
};

PAGES.queue = (el) => {
  const box = h("div");
  const draw = safe(async () => {
    const [q, u] = await Promise.all([api("/api/admin/queue"), api("/api/admin/usage")]), w = q.worker || {};
    const beat = w.worker_heartbeat ? Date.now() / 1000 - Number(w.worker_heartbeat) : null;
    const rerun = (team, force) => safe(async () => { await api("/api/admin/rerun", { team, force }); toast(force ? "Queued: models will run again" : "Queued (cached score is reused if nothing changed)"); draw(); });
    const k = (n) => (n === null || n === undefined ? "" : Number(n) >= 1000 ? (Number(n) / 1000).toFixed(1) + "k" : String(n));
    fill(box, h("div", { class: "card" }, h("h2", {}, "Worker"), h("p", {}, beat === null ? h("span", { class: "warn" }, "Worker has not reported yet. Is worker.py running?") : beat > 60 ? h("span", { class: "warn" }, `No heartbeat for ${Math.round(beat)} s.`) : "Alive. " + (w.worker_status || "")),
      w.worker_error ? h("p", { class: "warn" }, w.worker_error) : null,
      h("p", { class: "row" }, u.paused ? h("span", { class: "warn" }, "Queue paused. ") : "Queue running. ",
        h("button", { onclick: safe(async () => { await api("/api/admin/queue_pause", { paused: !u.paused }); draw(); }) }, u.paused ? "Resume queue" : "Pause queue"),
        " Backend: " + u.backend)),
      h("div", { class: "card" }, h("h2", {}, "AI providers today"), h("p", { class: "muted" }, u.notice),
        u.warnings.map((x) => h("p", { class: "warn" }, x)),
        h("div", { class: "tablewrap" }, h("table", { class: "ledger" }, h("thead", {}, h("tr", {}, ["Provider", "Role", "Model", "Requests used", "Requests left (80%)", "Tokens used", "Tokens left (80%)", "Status", "Resets"].map((x) => h("th", {}, x)))),
          h("tbody", {}, u.models.map((m) => h("tr", {}, h("td", {}, m.provider), h("td", {}, m.role), h("td", {}, m.model), h("td", { class: "num" }, m.requests_today + (m.rpd ? " / " + m.rpd : "")),
            h("td", { class: "num" }, m.requests_left === null ? "" : m.requests_left), h("td", { class: "num" }, k(m.tokens_today)), h("td", { class: "num" }, k(m.tokens_left)),
            h("td", {}, m.status === "ok" ? "ok" : h("span", { class: "warn" }, m.status)), h("td", { class: "muted" }, m.resets)))))),
        h("p", {}, "Claude fallback: ", u.claude.ok ? "ready" : h("span", { class: "warn" }, u.claude.reason), `, ${u.claude.calls_today} of ${u.claude.cap} calls used today.`),
        Object.keys(u.projection).length ? h("p", {}, "Per report so far: ", Object.entries(u.projection).map(([p, v]) => `${p} ${k(v.tokens_per_report)} tokens in ${v.calls_per_report} calls (10 reports: ${k(v.tokens_for_10)} tokens, ${v.calls_for_10} calls)`).join("; ")) : null),
      h("div", { class: "tablewrap" }, h("table", { class: "ledger" }, h("thead", {}, h("tr", {}, ["Job", "Team", "Submission", "Stage", "Status", "Started", "Finished", "Attempts", "Error", ""].map((x) => h("th", {}, x)))),
        h("tbody", {}, q.jobs.map((j) => h("tr", {}, h("td", {}, j.id), h("td", {}, j.team), h("td", {}, j.submission_id), h("td", {}, j.stage), h("td", {}, j.status), h("td", {}, hhmm(j.started)), h("td", {}, hhmm(j.finished)), h("td", {}, j.attempts), h("td", {}, j.error),
          h("td", {}, h("button", { onclick: rerun(j.team, false) }, "Rerun"), " ", h("button", { onclick: rerun(j.team, true) }, "Rerun (force)"))))))));
  });
  el.append(h("h1", {}, "Queue"), box); draw();
  return { update: draw };
};

PAGES.users = (el) => {
  const ta = h("textarea", { rows: 10, placeholder: "team,student_id,name,role,password\nTeam 01,S-1001,Asha Rao,CS,\nTeam 01,S-1002,Ben Lee,BA," }), out = h("div"), list = h("div");
  const imp = safe(async () => {
    const r = await api("/api/admin/users", { csv: ta.value });
    const csv = "team,student_id,name,role,password\n" + r.users.map((u) => [u.team, u.student_id, u.name, u.role, u.password].map((x) => /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    fill(out, h("div", { class: "card" }, h("h2", {}, `Imported ${r.imported} students`), r.warning ? h("p", { class: "warn" }, r.warning) : null, h("p", { class: "warn" }, "Passwords are shown once. Download them now."), h("a", { class: "btn primary", href: url, download: "student_logins.csv" }, "Download logins CSV"),
      h("table", { class: "ledger" }, h("tbody", {}, r.users.map((u) => h("tr", {}, h("td", {}, u.team), h("td", {}, u.student_id), h("td", {}, u.name), h("td", {}, u.role), h("td", { class: "pw" }, u.password)))))));
    ta.value = ""; await refresh(); drawList();
  });
  const drawList = () => fill(list, A.ov.teams.map((t) => h("div", { class: "card" }, h("div", { class: "row" }, h("b", {}, t.team), h("span", { class: "muted" }, `${t.cs} CS, ${t.ba} BA`), A.ov.locked ? null : h("button", { onclick: safe(async () => { if (!confirm("Delete team " + t.team + "?")) return; await api("/api/admin/team_delete", { team: t.team }); await refresh(); drawList(); }) }, "Delete team")),
    h("ul", {}, t.members.map((m) => h("li", {}, `${m.name} (${m.student_id}, ${m.role}) `, A.ov.locked ? null : h("button", { class: "link", onclick: safe(async () => { if (!confirm("Delete " + m.name + "?")) return; await api("/api/admin/user_delete", { team: t.team, student_id: m.student_id }); await refresh(); drawList(); }) }, "delete")))))));
  el.append(h("h1", {}, "Users"), h("div", { class: "card" }, h("h2", {}, "Import"), A.ov.locked ? h("p", { class: "warn" }, "The event has started: team composition is locked.") : null,
    h("p", { class: "muted" }, "Paste CSV: team,student_id,name,role,password. Leave the password blank to generate one. Importing an existing student_id updates that student."), ta,
    h("div", { class: "row" }, h("button", { class: "primary", disabled: A.ov.locked, onclick: imp }, "Import"), h("a", { class: "btn", href: "/api/admin/users.csv" }, "Export user list (no passwords)"))), out, list);
  drawList();
  return {};
};

PAGES.files = (el) => {
  const list = h("div"), scope = h("select", {}, h("option", { value: "shared" }, "Whole team"), h("option", { value: "ba" }, "BA only"), h("option", { value: "cs" }, "CS only")), file = h("input", { type: "file" });
  const draw = safe(async () => { const r = await api("/api/admin/files"); fill(list, r.files.length ? h("table", { class: "ledger" }, h("tbody", {}, r.files.map((f) => h("tr", {}, h("td", {}, f.scope), h("td", {}, f.name), h("td", { class: "num" }, Math.ceil(f.size / 1024) + " KB"),
    h("td", {}, h("button", { onclick: safe(async () => { if (!confirm("Delete " + f.name + "?")) return; await api("/api/admin/files/delete", { scope: f.scope, name: f.name }); draw(); }) }, "Delete")))))) : h("p", { class: "empty" }, "No files yet.")); });
  const up = safe(async () => { if (!file.files[0]) return; const fd = new FormData(); fd.append("scope", scope.value); fd.append("file", file.files[0]); await api("/api/admin/files", fd, true); file.value = ""; toast("Uploaded"); draw(); });
  el.append(h("h1", {}, "Files"), h("p", { class: "lead" }, "Students download these from the Missions page after the event starts."), h("div", { class: "card row" }, scope, file, h("button", { class: "primary", onclick: up }, "Upload")), list);
  draw();
  return {};
};

PAGES.audit = (el) => {
  const box = h("div");
  const draw = safe(async () => { const r = await api("/api/admin/audit"); fill(box, h("table", { class: "ledger" }, h("thead", {}, h("tr", {}, ["When", "Who", "Team", "Field", "Old", "New"].map((x) => h("th", {}, x)))),
    h("tbody", {}, r.audit.map((a) => h("tr", {}, h("td", {}, hhmm(a.ts)), h("td", {}, a.who), h("td", {}, a.team), h("td", {}, a.field), h("td", {}, a.old ?? ""), h("td", {}, a.new ?? "")))))); });
  el.append(h("h1", {}, "Audit trail"), h("p", { class: "lead" }, "Every penalty and event change. Rows cannot be edited or deleted."), box); draw();
  return { update: draw };
};

/* ---------- boot ---------- */
async function boot() {
  const me = await api("/admin/me");
  if (!me.admin) { A.me = null; renderLogin(); return; }
  A.me = me;
  document.getElementById("who").textContent = me.full ? "Admin A (full)" : "Admin B (limited)";
  const out = document.getElementById("out"); out.hidden = false; out.onclick = safe(async () => { await api("/admin/logout", {}); location.reload(); });
  A.tab = (location.hash.match(/^#\/(\w+)/) || [])[1] || "event";
  await refresh(); route();
  clearInterval(A.timer); A.timer = setInterval(tickClock, 1000);
  clearInterval(A.poll); A.poll = setInterval(safe(async () => { if (!A.me) return; await refresh(); if (A.cur && A.cur.update && ["teams", "results"].includes(A.tab)) A.cur.update(); }), 5000);
}
boot().catch((e) => fill(app, h("p", { class: "warn" }, e.message)));
