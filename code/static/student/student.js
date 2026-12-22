"use strict";
const root = document.getElementById("root");
const S = { me: null, content: null, poll: null, hints: null, shown: new Set(), since: 0, tick: null, sig: {}, seen: {} };

/* ---------- helpers ---------- */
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
function fill(el, ...kids) { el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false)); }
function svg(markup) { const d = document.createElement("div"); d.innerHTML = markup; return d.firstElementChild; }  // only used with fixed strings below
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};
function toast(msg, err) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "show" + (err ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3000);
}
async function api(path, body, form) {
  const opt = { headers: { "X-Requested-With": "bj" }, credentials: "same-origin" };
  if (body !== undefined) {
    opt.method = "POST";
    if (form) opt.body = body; else { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  }
  let res;
  try { res = await fetch(path, opt); } catch (e) { throw new Error("Cannot reach the lab server. Check the Wi-Fi and try again."); }
  const st = Number(res.headers.get("X-Server-Time"));
  if (st) S.skew = Date.now() / 1000 - st;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/s/login") { location.reload(); }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
const safe = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
const serverNow = () => Date.now() / 1000 - (S.skew || 0);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const hhmm = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const num = (n) => (Number(n) % 1 ? Number(n).toFixed(1) : String(Number(n)));

/* dramatic message: big deductions take the screen, small ones a toast */
function banner(text, delta) {
  if (!text) return;
  const amt = Math.abs(delta || 0);
  if (amt < 0.5) { toast(text); return; }
  Jester.deduct(amt, text);
}

/* ---------- login ---------- */
function skylineSVG(id, withRain) {
  let b = "", x = 0, i = 0;
  const heights = [140, 210, 170, 250, 190, 230, 160, 280, 200, 150, 240, 180];
  for (const ht of heights) {
    const w = 60 + (i * 13) % 30;
    b += `<rect x="${x}" y="${420 - ht}" width="${w}" height="${ht}" fill="#0E0A18"/>`;
    for (let wy = 420 - ht + 14; wy < 400; wy += 24) for (let wx = x + 8; wx < x + w - 10; wx += 16) {
      const r = (wx * 7 + wy * 3 + i) % 11;
      if (r < 3) b += `<rect x="${wx}" y="${wy}" width="8" height="12" fill="#3A2D55" opacity=".8"/>`;
    }
    x += w + 4; i++;
  }
  const lit = `<rect class="win lit" x="${x > 300 ? 318 : 120}" y="178" width="10" height="14" rx="1"/>`;
  let rain = "";
  if (withRain) for (let k = 0; k < 40; k++) rain += `<line x1="${(k * 53) % 800}" y1="${(k * 37) % 300 - 40}" x2="${(k * 53) % 800 - 6}" y2="${(k * 37) % 300 - 18}" style="animation-delay:-${(k % 10) / 10}s;animation-duration:${0.7 + (k % 5) / 10}s"/>`;
  return `<svg id="${id}" viewBox="0 0 800 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1A0F33"/><stop offset="1" stop-color="#07050D"/></linearGradient></defs><rect width="800" height="420" fill="url(#${id}g)"/><circle cx="640" cy="80" r="34" fill="#E8E0FF" opacity=".9"/>${b}${lit}<g class="rain">${rain}</g></svg>`;
}
function renderLogin(msg) {
  const team = h("input", { id: "lt", autocomplete: "username", placeholder: "e.g. Team 07" });
  const sid = h("input", { id: "ls", autocomplete: "off", placeholder: "e.g. S-2041" });
  const pw = h("input", { id: "lp", type: "password", autocomplete: "current-password" });
  const err = h("div", { class: "err", role: "alert" }, msg || "");
  const go = safe(async (e) => {
    e.preventDefault(); err.textContent = "";
    try { await api("/s/login", { team: team.value, student_id: sid.value, password: pw.value }); await boot(); }
    catch (ex) { err.textContent = ex.message; }
  });
  const art = h("div", { class: "art" }, svg(skylineSVG("sk1", true)), h("div", { class: "cap" }, h("h1", {}, "Breach Investigation Lab"), h("p", { class: "muted" }, "Deakin Research and Technology Club")));
  fill(root, h("div", { class: "login" }, art, h("div", { class: "form" },
    h("form", { onsubmit: go }, h("h2", {}, "Sign in to the lab"), h("p", { class: "muted" }, "Your login was given to you by the organizers."),
      h("label", { class: "f" }, h("span", {}, "Team"), team), h("label", { class: "f" }, h("span", {}, "User ID"), sid),
      h("label", { class: "f" }, h("span", {}, "Password"), pw), err, h("button", { class: "primary", type: "submit" }, "Sign in")),
    h("p", { class: "muted", style: "margin-top:1rem" }, "Cannot sign in? Ask a volunteer at the help desk."))));
}

/* ---------- shell ---------- */
const NAV_BA = [["overview", "Overview"], ["story", "Case file"], ["tasks", "Missions and files"], ["hints", "Hints"], ["handover", "Handover"], ["board", "Teams board"], ["submit", "Submit"], ["report", "Report and result"]];
const NAV_CS = [["story", "Case file"], ["handover", "Handover"], ["board", "Teams board"], ["report", "Report and result"]];
const navFor = () => (S.me.user.role === "CS" ? NAV_CS : NAV_BA);
const home = () => (S.me.user.role === "CS" ? "handover" : "overview");
let ui = {};
function renderShell() {
  const me = S.me.user;
  const role = me.role === "CS" ? ["Cyber (CS)", "cs"] : ["Analytics (BA)", "ba"];
  ui.clock = h("span", { class: "clock" }, "");
  ui.lost = h("span", {}, "");
  ui.nav = h("nav", { class: "nav", "aria-label": "Sections" }, navFor().map(([k, l]) => h("a", { href: "#/" + k, "data-k": k }, l)));
  ui.main = h("main", { id: "main", tabindex: "-1" });
  ui.rail = h("aside", { class: "rail", "aria-label": "Live ledger" });
  fill(root, 
    h("header", { class: "top" }, h("div", { class: "brand" }, h("i", {}, "♦"), "Breach Investigation Lab"), h("span", { class: "sp" }),
      h("span", {}, me.team), h("span", { class: "chip " + role[1] }, role[0]), ui.clock, ui.lost,
      h("button", { class: "quiet", onclick: safe(async () => { await api("/s/logout", {}); location.reload(); }) }, "Sign out")),
    h("div", { class: "shell" }, ui.nav, ui.main, ui.rail));
}
function renderRail() {
  if (!S.poll.unlocked) { fill(ui.rail, h("h3", {}, "Live ledger"), h("p", { class: "muted" }, "Opens when your team finishes the handover. Until then you can only see your own team's news.")); return; }
  const evs = S.poll.events;
  fill(ui.rail, h("h3", {}, "Live ledger"), h("p", { class: "muted", style: "font-size:.8rem;margin:0 0 .4rem" }, "Hints and deductions, as they happen."),
    ...evs.slice().reverse().map((e) => h("div", { class: "ev" + (e.own ? " own" : "") }, h("div", {}, e.text, h("time", {}, hhmm(e.ts))), e.delta ? h("b", { class: "neg" }, "−" + num(Math.abs(e.delta))) : null)),
    ...(evs.length ? [] : [h("p", { class: "muted" }, "Quiet so far.")]));
}
function renderFreeze() {
  const fz = S.poll && S.poll.freeze;
  let el = document.getElementById("freeze");
  if (!fz || fz.state !== "frozen") { if (el) el.remove(); return; }
  const left = Math.max(0, Math.ceil(fz.until - serverNow()));
  const t = String(Math.floor(left / 60)).padStart(2, "0") + ":" + String(left % 60).padStart(2, "0");
  const ho = S.poll.handover || {};
  const msg = ho.no_cyber ? "The Cyber findings are being prepared for your team and appear in the handover room when the timer reaches zero. No marks are lost."
    : ho.passby_type === "full_cyber" ? (S.me.user.role === "CS" ? "Your team took the full cyber pass-by. The Analytics screens are paused until the timer reaches zero, then the findings appear in the handover room."
      : "Your team took the full cyber pass-by. The findings appear in the handover room when the timer reaches zero. You cannot use the platform until then.")
    : (S.me.user.role === "CS" ? "Your team took the CTF pass-by. The organisers will send you the CTF files. The Analytics screens are paused until the timer reaches zero."
      : "Your team took the CTF pass-by. Your screens are paused until the timer reaches zero. The organisers send the CTF files to your Cyber teammate.");
  if (!el) { el = h("div", { id: "freeze", role: "alert" }, h("p", { class: "fz-t" }, "Screen paused"), h("p", { class: "fz-n" }, ""), h("p", { class: "fz-m" }, msg)); document.body.append(el); }
  el.querySelector(".fz-n").textContent = left > 0 ? t : "Almost there…";
  if (left <= 0 && !S.fzPolled) { S.fzPolled = true; setTimeout(() => { S.fzPolled = false; pollNow().catch(() => {}); }, 1500); }
}
function updateTop() {
  renderFreeze();
  const t = S.poll.timer, left = t.state === "running" ? Math.max(0, Math.floor(t.ends_at - serverNow())) : t.remaining_s;
  const f = (n) => String(n).padStart(2, "0");
  ui.clock.textContent = t.state === "idle" ? "Event not started" : t.state === "over" || left === 0 ? "Time is up" : (t.state === "paused" ? "Paused, " : "") + `Time left ${f(Math.floor(left / 3600))}:${f(Math.floor(left / 60) % 60)}:${f(left % 60)}`;
  ui.clock.className = "clock" + (t.state === "running" && left < 600 ? " low" : "");
  const t2 = S.poll.tally, n = t2 ? t2.reduce((a, m) => a + m.cards.length, 0) : 0;
  ui.lost.textContent = `Team hints ${n}  |  Marks lost ${num(S.poll.lost)}`;
  if (ui.lost.parentNode) ui.lost.style.display = S.poll.unlocked ? "" : "none";
}

/* ---------- routing ---------- */
const pages = {};
function route(e) {
  if (!S.me || !S.me.user) return;
  let k = (location.hash.match(/^#\/(\w+)/) || [])[1];
  if (!k) k = store.get("bj_story_" + S.me.user.student_id) ? home() : "story";
  if (!pages[k] || !navFor().some((n) => n[0] === k)) k = home();
  if (!e && k === S.page && ui.cur) { if (S.poll) refresh(); return; }   // boot after a hashchange: keep the page (and a picked file)
  S.page = k; S.sig = {};
  ui.nav.querySelectorAll("a").forEach((a) => a.classList.toggle("on", a.dataset.k === k));
  fill(ui.main); ui.cur = pages[k](ui.main);
  window.scrollTo(0, 0);
  if (S.poll) refresh();
}
window.addEventListener("hashchange", route);
function changed(key, value) { const s = JSON.stringify(value); if (S.sig[key] === s) return false; S.sig[key] = s; return true; }
function refresh() { if (ui.cur && ui.cur.update) ui.cur.update(); }

/* ---------- pages ---------- */
pages.story = (el) => {
  const c = S.content;
  store.set("bj_story_" + S.me.user.student_id, "1");
  const scenes = {
    city: () => skylineSVG("sk2", true),
    alert: () => `<svg viewBox="0 0 400 300" aria-hidden="true"><rect width="400" height="300" fill="#07050D"/>${[0, 1, 2].map((i) => `<rect x="${40 + i * 110}" y="50" width="90" height="200" rx="4" fill="#150F26" stroke="#3A2D55"/>${[0, 1, 2, 3, 4, 5].map((j) => `<rect x="${50 + i * 110}" y="${64 + j * 28}" width="70" height="18" fill="#0E0A18"/><circle class="led ${i === 1 && j === 2 ? "r" : ""}" cx="${112 + i * 110}" cy="${73 + j * 28}" r="3" fill="${i === 1 && j === 2 ? "#FF5C6A" : "#8CFF3F"}" style="animation-delay:-${(i + j) / 3}s"/>`).join("")}`).join("")}<path d="M200 8 l22 38 h-44z" fill="none" stroke="#FF5C6A" stroke-width="3" class="led r"/></svg>`,
    logs: () => `<svg viewBox="0 0 400 300" aria-hidden="true"><rect width="400" height="300" fill="#07050D"/><g class="logline">${Array.from({ length: 16 }, (_, i) => `<rect x="24" y="${20 + i * 20}" width="${110 + (i * 53) % 220}" height="6" rx="3" fill="${i === 7 ? "#8CFF3F" : "#2D2745"}"/><rect x="${150 + (i * 53) % 220 + 20 > 360 ? 330 : 150 + (i * 53) % 220 + 20}" y="${20 + i * 20}" width="16" height="6" rx="3" fill="#3A2D55"/>`).join("")}</g></svg>`,
    deal: () => `<svg viewBox="0 0 400 300" aria-hidden="true"><rect width="400" height="300" fill="#07050D"/><g transform="rotate(-8 150 150)"><rect x="80" y="60" width="110" height="160" rx="10" fill="#4B1FA3" stroke="#B28CFF"/><text x="135" y="160" fill="#E6D8FF" font-size="54" text-anchor="middle" font-family="serif">♠</text></g><g transform="rotate(8 250 150)"><rect x="210" y="70" width="110" height="160" rx="10" fill="#2E8A12" stroke="#8CFF3F"/><text x="265" y="170" fill="#E6FFC9" font-size="54" text-anchor="middle" font-family="serif">♦</text></g></svg>`,
  };
  const chap = c.chapters.map((ch, i) => {
    const sc = h("div", { class: "scene", role: "img", "aria-label": ch.title }); sc.innerHTML = (scenes[ch.scene] || scenes.city)();
    return h("section", { class: "chap" }, h("div", {}, h("div", { class: "muted" }, "Chapter " + (i + 1)), h("h2", {}, ch.title), h("p", {}, ch.text)), sc);
  });
  const hero = h("section", { class: "hero" }, h("div", { class: "cards", "aria-hidden": "true" }, h("div", { class: "pcard a" }, h("small", {}, "CYBER"), "♠"), h("div", { class: "pcard b" }, h("small", {}, "ANALYTICS"), "♦")),
    h("h1", {}, c.title), h("p", { class: "tag" }, c.tagline), h("a", { class: "btn primary", href: "#chap0", onclick: (e) => { e.preventDefault(); chap[0].scrollIntoView({ behavior: "smooth" }); } }, "Open the case file"));
  const begin = h("div", { class: "begin" }, h("a", { class: "btn primary", href: S.me.user.role === "CS" ? "#/handover" : "#/tasks" }, S.me.user.role === "CS" ? "Go to the handover room" : "Begin the mission"));
  el.append(h("div", { class: "story" }, hero, ...chap, begin));
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.25 });
  chap.forEach((x) => io.observe(x));
  return {};
};

function doneSet() { return new Set((S.poll && S.poll.tasks_done) || []); }   // one shared list per team
function saveDone(s) { store.set("bj_done_" + S.me.user.student_id, JSON.stringify([...s])); }

pages.overview = (el) => {
  const box = h("div"); el.append(h("h1", {}, "Overview"), h("p", { class: "lead" }, "Where your team stands right now."), box);
  return { update() {
    const p = S.poll, me = S.me.user, done = doneSet();
    const sub = p.submission, sstate = sub ? (sub.status === "failed" ? "Needs a volunteer" : "Submitted " + hhmm(sub.ts)) : "Not submitted yet";
    const stage = sub ? 3 : p.handover.complete ? 2 : 1;
    const steps = ["Briefing", "Investigate", "Handover", "Submit"].map((s, i) => h("div", { class: "step" + (i < stage ? " done" : i === stage ? " now" : "") }, s));
    const next = S.content.tasks.filter((t) => !done.has(t.title)).slice(0, 3);
    fill(box, 
      h("div", { class: "panel" }, h("h3", {}, "Mission progress"), h("div", { class: "steps" }, steps),
        h("p", { class: "muted", style: "margin:0" }, `${done.size} of ${S.content.tasks.length} tasks ticked off.`)),
      h("div", { class: "grid g3", style: "margin-top:1rem" },
        h("div", { class: "panel" }, h("h3", {}, "Handover"), h("p", { style: "margin:0" }, p.handover.complete ? "Complete." : p.handover.items.length ? `${p.handover.items.length} finding(s) sent. Not complete yet.` : "Nothing sent yet."), h("p", {}, h("a", { href: "#/handover" }, "Open the handover room"))),
        h("div", { class: "panel" }, h("h3", {}, "Submission"), h("p", { style: "margin:0" }, sstate), h("p", {}, h("a", { href: "#/submit" }, "Go to submit"))),
        h("div", { class: "panel" }, h("h3", {}, "Marks lost so far"), h("p", { style: "margin:0;font-size:1.6rem" }, p.lost ? "−" + num(p.lost) : "0"), h("p", { class: "muted", style: "margin:0" }, "Hints and penalties, team total"))),
      h("div", { class: "grid g2", style: "margin-top:1rem" },
        h("div", { class: "panel" }, h("h3", {}, "Next tasks"), ...next.map((t) => h("div", { class: "task" }, h("div", {}, h("div", { class: "tt" }, t.title), h("div", { class: "muted" }, t.text)))), next.length ? null : h("p", { class: "muted" }, "Everything is ticked off.")),
        h("div", { class: "panel" }, h("h3", {}, "Who took hints"), p.tally ? tallyTable(p.tally) : h("p", { class: "muted" }, "Opens when the handover is complete."))));
  } };
};
function tallyTable(t) {
  if (!t) return h("p", { class: "muted" }, "Opens when the handover is complete.");
  return h("div", { class: "tablewrap" }, h("table", { class: "t" }, h("thead", {}, h("tr", {}, ["Student", "Side", "Cards", "Marks lost"].map((x) => h("th", {}, x)))),
    h("tbody", {}, t.map((m) => h("tr", {}, h("td", {}, m.name), h("td", { class: m.role === "CS" ? "cs" : "ba" }, m.role), h("td", {}, m.cards.join(", ") || "none"), h("td", { class: "n" }, m.cost ? "−" + m.cost : "0"))))));
}

pages.tasks = (el) => {
  const c = S.content, list = h("div"), files = h("div");
  const draw = () => { const done = doneSet(); fill(list, ...c.tasks.map((t) => {
    const cb = h("input", { type: "checkbox", checked: done.has(t.title), "aria-label": t.title, onchange: () => { const on = cb.checked; row.classList.toggle("done", on); const cur = new Set((S.poll && S.poll.tasks_done) || []); on ? cur.add(t.title) : cur.delete(t.title); if (S.poll) S.poll.tasks_done = [...cur]; S.sig.tk = JSON.stringify([...cur]); api("/s/tasks", { title: t.title, done: on }).catch(() => {}); } });
    const row = h("div", { class: "task" + (done.has(t.title) ? " done" : "") }, cb, h("div", {}, h("div", { class: "tt" }, t.title, "  ", h("span", { class: "pill" }, t.role === "ALL" ? "Team" : t.role)), h("div", { class: "muted" }, t.text)));
    return row;
  })); };
  draw();
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  const tstate = ((S.poll && S.poll.timer) || (S.me && S.me.timer) || {}).state;
  files.append(tstate === "idle" ? h("p", { class: "muted" }, "The files unlock when the volunteers start the timer.") : tstate === "over" ? h("p", { class: "muted" }, "Time is up, so downloads are closed.") : c.files.length ? h("div", { class: "tablewrap" }, h("table", { class: "t" }, h("thead", {}, h("tr", {}, ["File", "For", "Size", ""].map((x) => h("th", {}, x)))),
    h("tbody", {}, c.files.map((f) => h("tr", {}, h("td", {}, f.name), h("td", {}, h("span", { class: "pill" }, f.scope === "shared" ? "Team" : f.scope.toUpperCase())), h("td", {}, kb(f.size)),
      h("td", {}, h("a", { class: "btn", href: `/s/file?scope=${encodeURIComponent(f.scope)}&name=${encodeURIComponent(f.name)}` }, "Download"))))))) : h("p", { class: "muted" }, "No files have been shared yet. Ask a volunteer if you expected some."));
  el.append(h("h1", {}, "Missions and files"), h("p", { class: "lead" }, "Your tasks and the files you have been given. Tick a task and it ticks for everyone on your team."),
    h("div", { class: "grid g2" }, h("div", { class: "panel" }, h("h3", {}, "My tasks"), list), h("div", { class: "panel" }, h("h3", {}, "Files"), files)));
  return { update() { const k = JSON.stringify((S.poll && S.poll.tasks_done) || []); if (S.sig.tk !== k) { S.sig.tk = k; draw(); } } };
};

pages.hints = (el) => {
  const grid = h("div", { class: "grid g3" }), tally = h("div"), modal = h("div");
  const load = safe(async () => { S.hints = (await api("/s/hints")).cards; draw(); });
  const draw = () => fill(grid, ...S.hints.map((c) => h("div", { class: "panel hint" + (c.taken ? " taken" : "") },
    h("h3", {}, c.title || "Hint " + c.card), h("div", { class: "muted" }, "Card " + c.card),
    c.taken ? h("div", { class: "txt" }, c.text) : h("p", { class: "muted", style: "margin:0" }, "Locked. Taking it costs the team ", h("span", { class: "cost" }, c.cost + " marks"), "."),
    h("div", { style: "margin-top:auto" }, c.taken ? h("span", { class: "pill mid" }, "Taken by " + c.taken_by) : h("button", { class: "primary", onclick: () => confirm(c) }, "Take this hint")))));
  const confirm = (c) => {
    const close = () => fill(modal);
    fill(modal, h("div", { class: "modal", onclick: (e) => e.target.classList.contains("modal") && close() }, h("div", { class: "box", role: "dialog", "aria-label": "Confirm hint" },
      h("h2", {}, `Take hint ${c.card}?`), h("p", {}, `This costs your team ${c.cost} marks. Everyone on your team will see that you took it, and so will the other teams.`),
      h("div", { class: "row" }, h("button", { onclick: close }, "Not yet"), h("button", { class: "primary", onclick: safe(async () => {
        const r = await api("/s/hints/take", { card: c.card }); close();
        if (r.event) S.shown.add(r.event);
        banner(r.banner, -(r.cost || 0)); await load(); await pollNow();
      }) }, `Take it, −${c.cost}`)))));
  };
  el.append(h("h1", {}, "Hints"), h("p", { class: "lead" }, `Showing the hints for your side. Each one you take costs the whole team marks, and it is recorded.`), grid, h("h2", { style: "margin-top:1.4rem" }, "Team hint tally"), h("div", { class: "panel" }, tally), modal);
  load();
  return { update() { if (changed("t", S.poll.tally)) fill(tally, tallyTable(S.poll.tally)); } };
};

pages.handover = (el) => {
  const me = S.me.user, isCS = me.role === "CS";
  const list = h("div"), status = h("div"), form = h("div");
  const type = h("input", { list: "ftypes", placeholder: "e.g. Attacker IP" }), val = h("textarea", { rows: 3, placeholder: "The value or list" }), note = h("input", { placeholder: "One line of evidence (optional)" });
  const dl = h("datalist", { id: "ftypes" }, ["Attacker IP", "First request (UTC)", "Last request (UTC)", "Label window ends (UTC)", "Compromised accounts", "CTF pairs", "Attack method", "Other"].map((x) => h("option", { value: x })));
  const send = safe(async () => { await api("/s/handover/add", { ftype: type.value, value: val.value, note: note.value }); val.value = ""; note.value = ""; type.value = ""; await pollNow(); toast("Sent to Analytics"); });
  const fileIn = h("input", { type: "file", accept: ".docx,.txt", hidden: true }), fileErr = h("div", { class: "err", role: "alert" });
  fileIn.addEventListener("change", safe(async () => {
    const f = fileIn.files[0]; fileIn.value = ""; if (!f) return; fileErr.textContent = "";
    const fd = new FormData(); fd.append("file", f); fd.append("note", note.value);
    try { await api("/s/handover/file", fd, true); note.value = ""; await pollNow(); toast("File sent to Analytics"); } catch (e) { fileErr.textContent = e.message; }
  }));
  if (isCS) form.append(h("div", { class: "panel" }, h("h3", { class: "cs" }, "Send a finding to Analytics"), h("label", { class: "f" }, h("span", {}, "Finding type"), type, dl), h("label", { class: "f" }, h("span", {}, "Value"), val), h("label", { class: "f" }, h("span", {}, "Evidence note"), note), h("div", { class: "row" }, h("button", { class: "primary", onclick: send }, "Send to BA"), h("span", { class: "muted" }, "or"), h("button", { onclick: () => fileIn.click() }, "Send a Word or text file"), fileIn), fileErr));
  const complete = safe(async () => { const r = await api("/s/handover/complete", {}); if (r.event) S.shown.add(r.event); banner(r.banner, 0); toast(r.banner); await pollNow(); });
  const known = new Set();
  const draw = () => {
    const ho = S.poll.handover;
    fill(list, h("div", { class: "panel" }, h("h3", { class: isCS ? "" : "ba" }, isCS ? "Sent so far" : "Incoming from Cyber"),
      ...ho.items.map((it) => {
        const fresh = !isCS && !known.has(it.id) && known.size > 0; known.add(it.id);
        const reply = h("input", { placeholder: "Reply or ask a question", value: it.reply || "" });
        return h("div", { class: "ho" + (fresh ? " fresh" : "") }, h("div", {}, h("span", { class: "tag" }, it.ftype), "  ", h("span", { class: "muted" }, `${it.by} at ${hhmm(it.ts)}`)),
          it.file ? h("div", { class: "row" }, h("b", {}, it.fname), h("a", { class: "btn", href: "/s/handover/download?id=" + it.id }, "Download")) : null,
          h("div", { style: "white-space:pre-wrap;margin:.3rem 0" + (it.file ? ";max-height:12rem;overflow:auto" : "") }, it.value), it.note ? h("div", { class: "muted" }, it.note) : null,
          isCS ? h("div", { class: "row" }, h("span", { class: "pill" + (it.seen ? " ok" : "") }, it.seen ? "Seen by Analytics" : "Not seen yet"), it.used ? h("span", { class: "pill ok" }, "Used") : null, it.reply ? h("span", { class: "ba" }, "BA: " + it.reply) : null)
            : h("div", { class: "row" }, reply, h("button", { onclick: safe(async () => { await api("/s/handover/use", { id: it.id, used: !it.used, reply: reply.value }); await pollNow(); }) }, it.used ? "Mark as not used" : "Mark as used"), it.used ? h("span", { class: "pill ok" }, "Used") : null));
      }), ho.items.length ? null : h("p", { class: "muted" }, isCS ? "Nothing sent yet." : "Waiting for the Cyber side. New findings appear here by themselves.")));
    fill(status, h("div", { class: "panel" }, h("div", { class: "row" }, h("div", { style: "flex:1" }, h("h3", {}, "Handover status"), h("div", { class: "muted" }, ho.complete ? "The Cyber side has marked the handover complete." : `${ho.items.length} finding(s) sent. Not complete yet.`)),
      isCS && !ho.complete ? h("button", { class: "primary", disabled: !ho.items.length, onclick: complete }, "Mark handover complete") : ho.complete ? h("span", { class: "pill ok" }, "Complete") : null)));
    if (ho.complete) form.style.display = "none";
    fill(need, isCS && !ho.complete ? checklist(ho) : null);
    const pc = ho.passby_cost, fm = ho.freeze_min;
    fill(passby, ho.complete ? null : isCS || ho.passby_at ? passbyPanel(ho) : ho.no_cyber ? nocsPanel(ho) : h("div", { class: "panel" }, h("h3", {}, "Cyber side stuck?"), h("p", { class: "muted" }, `Waiting for your Cyber teammates. If they are stuck, they can take a pass-by from ${ho.passby_unlock_min} minutes into the event. It costs ${pc} marks and pauses your screen for ${fm} minutes.`)));
  };
  const passby = h("div"), need = h("div");
  const NEED = [["Attacker IP", /\bip\b|attacker/i, "The IP address that did the attack"], ["First request (UTC)", /first/i, "Time of the attacker's first request"], ["Last request (UTC)", /last/i, "Time of the attacker's last request"], ["Label window ends (UTC)", /window|label|end/i, "Where the fraud label window finishes"], ["Compromised accounts", /account|customer/i, "Every customer ID the attacker got into"]];
  const checklist = (ho) => h("div", { class: "panel" }, h("h3", { class: "cs" }, "What to hand over"), h("p", { class: "muted" }, "Analytics needs these to build the model. Send each as a finding below. A tick means it has been sent."),
    ...NEED.map(([t, re, d]) => { const done = ho.items.some((i) => re.test(i.ftype)); return h("div", { class: "row", style: "gap:.5rem;align-items:flex-start;margin:.25rem 0" }, h("span", { class: "pill " + (done ? "ok" : "") }, done ? "Sent" : "To do"), h("div", {}, h("b", {}, t), h("div", { class: "muted" }, d))); }));
  let tick = null;
  const passbyPanel = (ho) => {
    clearInterval(tick);
    const pc = ho.passby_cost, fm = ho.freeze_min;
    const take = (type, msg) => safe(async () => { if (!confirm(msg)) return; const r = await api("/s/passby", { type }); if (r.event) S.shown.add(r.event); banner(r.banner, type === "ctf" ? pc : 0); await pollNow(); });
    if (ho.passby_at) {
      const full = ho.passby_type === "full_cyber";
      const left = h("b", {}); const upd = () => { const s = Math.max(0, Math.ceil(ho.freeze_until - serverNow())); left.textContent = mmss(s); if (s <= 0) { clearInterval(tick); S.sig.h = null; pollNow().catch(() => {}); } };
      const waiting = ho.freeze_until && ho.freeze_until > serverNow();
      if (waiting) { upd(); tick = setInterval(upd, 1000); }
      const what = full ? "When the wait ends, the Cyber findings appear on this page and the Submit page opens."
        : (isCS ? "The organisers send you the CTF files, as for a team that cleared the CTF. Work through them and send your findings here as usual."
          : "The organisers send the CTF files to your Cyber teammate, who then sends the findings here.");
      const stage2 = isCS && ho.passby_next === "full_cyber" ? [
        h("p", { style: "margin-top:1rem" }, h("b", {}, "Still stuck? Full cyber pass-by: "), `the findings (attacker IP, both times, label window end, all compromised accounts) are given to your team after a ${fm}-minute wait. No extra marks are taken, but your team loses the marks for the attacker IP and window, the compromised accounts and the attack story.`),
        h("button", { class: "danger", onclick: take("full_cyber", `Take the full cyber pass-by? No extra marks are taken, but the Analytics screens pause for ${fm} minutes and items 1, 2 and 4 score 0.`) }, "Take the full cyber pass-by")] : [];
      return h("div", { class: "panel" }, h("h3", {}, full ? "Full cyber pass-by taken" : "CTF pass-by taken"), h("p", {}, what), waiting ? h("p", {}, "Wait: ", left) : null, ...stage2);
    }
    if (!isCS) return null;
    if (!ho.passby_open) {
      const left = h("b", {}); const upd = () => { const s = Math.max(0, Math.ceil(ho.passby_unlock_at - serverNow())); left.textContent = mmss(s); if (s <= 0) { clearInterval(tick); S.sig.h = null; pollNow().catch(() => {}); } };
      const paused = S.poll.timer.state !== "running";
      if (!paused) { upd(); tick = setInterval(upd, 1000); }
      return h("div", { class: "panel" }, h("h3", {}, "Stuck on the CTF?"), h("p", { class: "muted" }, `The pass-by unlocks ${ho.passby_unlock_min} minutes after the event starts. It costs the team ${pc} marks and pauses the Analytics screens for ${fm} minutes.`), paused ? null : h("p", {}, "Unlocks in ", left),
        h("button", { class: "danger", disabled: true }, "Take the pass-by (locked)"));
    }
    return h("div", { class: "panel" }, h("h3", {}, "Stuck on the CTF?"),
      h("p", {}, h("b", {}, "CTF pass-by: "), `the organisers send you the CTF files, as if you had cleared the CTF, and you carry on the investigation yourself. It costs your team ${pc} marks (the CTF marks are lost) and pauses the Analytics screens for ${fm} minutes.`),
      h("p", { class: "muted" }, `If you are still stuck after that, a full cyber pass-by opens: the findings are handed over after another ${fm}-minute wait, with no extra marks taken.`),
      h("button", { class: "danger", onclick: take("ctf", `Take the CTF pass-by? It costs your team ${pc} marks and pauses the Analytics screens for ${fm} minutes.`) }, "Take the CTF pass-by"));
  };
  const nocsPanel = (ho) => {
    clearInterval(tick);
    const title = h("h3", {}, "Your team has no Cyber student");
    if (ho.nocs_opened_at) {
      const left = h("b", {}); const upd = () => { const s = Math.max(0, Math.ceil(ho.freeze_until - serverNow())); left.textContent = mmss(s); if (s <= 0) { clearInterval(tick); S.sig.h = null; pollNow().catch(() => {}); } };
      upd(); tick = setInterval(upd, 1000);
      return h("div", { class: "panel" }, title, h("p", {}, "The Cyber findings appear here when the wait ends: ", left, ". No marks are lost."));
    }
    if (!ho.nocs_available) return h("div", { class: "panel" }, title, h("p", { class: "muted" }, `The Cyber findings become available here once the first Cyber team in the event completes its handover. Opening them pauses your screens for ${ho.freeze_min} minutes, then they appear. No marks are lost (your hints cost a little more instead). Start on the data meanwhile.`));
    const open = safe(async () => { if (!confirm(`Open the Cyber findings now? Your team's screens pause for ${ho.freeze_min} minutes, then the findings appear. No marks are lost.`)) return; const r = await api("/s/nocs_open", {}); if (r.event) S.shown.add(r.event); banner(r.banner, 0); await pollNow(); });
    return h("div", { class: "panel" }, title, h("p", {}, `The Cyber findings are available. Opening them pauses your screens for ${ho.freeze_min} minutes, then they appear here. No marks are lost.`),
      h("button", { class: "primary", onclick: open }, "Open the Cyber findings"));
  };
  el.append(h("h1", {}, "Handover"), h("p", { class: "lead" }, isCS ? "Send what you found to the Analytics side. They see each finding the moment you send it." : "Findings from the Cyber side arrive here live. Mark each one as used when you have worked it in."), h("div", { class: "grid", style: "gap:1rem" }, need, form, passby, list, status));
  return { update() { if (changed("h", S.poll.handover)) draw(); } };
};

pages.board = (el) => {
  const box = h("div"); el.append(h("h1", {}, "Teams board"), h("p", { class: "lead" }, "Where every team is. Updates by itself."), box);
  return { update() {
    if (!S.poll.unlocked) { if (changed("lk", 1)) fill(box, h("div", { class: "panel" }, h("h3", {}, "Locked for now"), h("p", { class: "muted", style: "margin:0" }, "The board opens when your team completes its handover. Cyber students: finish the handover room first."), h("p", {}, h("a", { href: "#/handover" }, "Go to handover")))); return; }
    if (!changed("b", [S.poll.board, S.poll.published])) return;
    const pub = S.poll.published;
    const base = (a, b) => (b.submitted ? 1 : 0) - (a.submitted ? 1 : 0) || (a.submitted || 9e12) - (b.submitted || 9e12) || (b.handover === "Complete") - (a.handover === "Complete") || a.team.localeCompare(b.team);
    const rows = S.poll.board.slice().sort((a, b) => (pub && (a.rank || 99) !== (b.rank || 99)) ? (a.rank || 99) - (b.rank || 99) : base(a, b));
    fill(box, h("div", { class: "panel tablewrap" }, h("table", { class: "t" }, h("thead", {}, h("tr", {}, (pub ? ["Team", "Handover", "Submitted", "Hints taken", "Marks lost", "Final marks", "Rank"] : ["Team", "Handover", "Submitted", "Hints taken", "Marks lost"]).map((x, i) => h("th", { class: i > 2 ? "n" : "" }, x)))),
      h("tbody", {}, rows.map((r) => h("tr", { class: r.team === S.me.user.team ? "me" : "" }, h("td", {}, r.team, r.team === S.me.user.team ? h("span", { class: "muted" }, "  (you)") : null),
        h("td", {}, h("span", { class: "pill" + (r.handover === "Complete" ? " ok" : r.handover === "In progress" ? " mid" : "") }, r.handover)),
        h("td", {}, r.submitted ? h("span", { class: "pill ok" }, "Yes, " + hhmm(r.submitted)) : h("span", { class: "muted" }, "Not yet")),
        h("td", { class: "n" }, r.hints), h("td", { class: "n" }, r.lost ? "−" + num(r.lost) : "0"),
        pub ? h("td", { class: "n" }, r.final == null ? "…" : num(r.final)) : null, pub ? h("td", { class: "n" }, r.rank || "…") : null))))));
  } };
};

pages.submit = (el) => {
  const input = h("input", { type: "file", accept: ".ipynb", hidden: true }), nameBox = h("div", { class: "muted" }, "No file chosen yet."), pipe = h("div"), info = h("div"), err = h("div", { class: "err", role: "alert" });
  let file = null, submitting = false;
  const go = h("button", { class: "primary", disabled: true, onclick: safe(async () => {
    err.textContent = ""; go.disabled = true; submitting = true;
    const fd = new FormData(); fd.append("file", file); fd.append("token", file.bjToken);
    try { const r = await api("/s/submit", fd, true); if (r.event) S.shown.add(r.event); banner(r.banner, 0); toast(r.banner); file = null; nameBox.textContent = "Submitted. Each team submits once, so this is your team's notebook."; await pollNow(); }
    catch (e) { err.textContent = e.message; go.disabled = false; }
    finally { submitting = false; }
  }) }, "Submit for judging");
  const pick = (f) => { if (!f) return; if (!f.name.toLowerCase().endsWith(".ipynb")) { err.textContent = "Choose a .ipynb notebook file."; return; } err.textContent = ""; file = f; f.bjToken = Date.now().toString(36) + Math.random().toString(36).slice(2, 12); nameBox.textContent = f.name; go.disabled = !(S.poll && S.poll.handover && S.poll.handover.complete); };
  input.addEventListener("change", () => pick(input.files[0]));
  const drop = h("div", { class: "drop" }, h("div", {}, "Drop your .ipynb file here or "), h("button", { onclick: () => input.click() }, "Choose a file"), h("div", { style: "margin-top:.6rem" }, nameBox));
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); pick(e.dataTransfer.files[0]); });
  el.append(h("h1", {}, "Submit your notebook"), h("p", { class: "lead" }, "One notebook per team, and each team submits once. Check it is the final version before you send it."),
    h("div", { class: "panel", style: "margin-bottom:1rem" }, info, drop, input, err, h("div", { style: "margin-top:.8rem" }, go)), h("h2", {}, "What happens next"), pipe);
  return { update() {
    const p = S.poll, sub = p.submission;
    if (!submitting) go.disabled = !(file && p.handover.complete);   // every poll, so a file picked at any moment enables it
    if (changed("s", [sub, p.handover.complete])) {
      fill(info, h("div", { class: "row", style: "margin-bottom:.8rem" }, h("span", { class: "pill" + (p.handover.complete ? " ok" : " mid") }, p.handover.complete ? "Handover complete" : "Handover not complete yet"),
        sub ? h("span", { class: "pill ok" }, "Last submitted " + hhmm(sub.ts) + " (" + sub.filename + ")") : null));
      fill(pipe, sub ? h("div", { class: "panel" }, h("p", { style: "margin-top:0" }, sub.status === "failed" ? "Something went wrong while processing your file. A volunteer has been told and will rerun it." : "Your notebook is being handled. Watch it happen, or come back later: nothing is lost if you close the window."),
        h("button", { class: "primary", onclick: () => openPipeline(true) }, "Watch behind the curtain")) : h("p", { class: "muted" }, "After you submit, a small show starts here: your notebook goes through the standard prompt, the report is made, and two judges score it."));
    }
  } };
};

pages.report = (el) => {
  const rep = h("div"), res = h("div");
  el.append(h("h1", {}, "Report and result"), h("p", { class: "lead" }, "Where your notebook is, then your score once the organizers release results."), h("h2", {}, "Your notebook"), rep, h("h2", { style: "margin-top:1.4rem" }, "Your result"), res);
  const loadRep = safe(async () => {
    const sub = S.poll.submission;
    fill(rep, h("div", { class: "panel" }, h("p", { class: "muted", style: "margin:0" }, sub ? `Submitted at ${hhmm(sub.ts)} (${sub.filename}). The written report goes to the organizers; your marks appear below when they release results.` : "Nothing here yet. Your Analytics side submits the notebook.")));
  });
  const loadRes = safe(async () => {
    const r = await api("/s/result");
    if (!r.published) return fill(res, h("div", { class: "panel" }, h("p", { class: "muted", style: "margin:0" }, "Sealed. Your score and the reason for every deduction open when the organizers release results.")));
    if (!r.ready) return fill(res, h("div", { class: "panel" }, h("p", { class: "muted", style: "margin:0" }, "Results are released, but your team has no scored notebook yet.")));
    const t = r.totals, lines = [["Judges' marks", t.judge_total], ["Adjustment on item 3", t.item3_adjustment], ["Hints", t.hint_penalty], ["Pass-by", t.pass_by_penalty], ["AI misuse", t.ai_misuse_penalty], ["Steps not followed", t.steps_penalty]];
    fill(res, h("div", { class: "panel" }, h("h3", {}, "Final marks"), h("p", { style: "font-size:2rem;margin:.2rem 0" }, num(t.final_marks || 0), t.rank ? h("span", { class: "muted", style: "font-size:1rem" }, "   Rank " + t.rank) : null),
      h("div", { class: "tablewrap" }, h("table", { class: "t" }, h("tbody", {}, lines.filter(([, v]) => v !== undefined && v !== null && v !== "" && Number(v) !== 0 || false).map(([l, v]) => h("tr", {}, h("td", {}, l), h("td", { class: "n" }, num(v)))))))),
      r.summary ? h("div", { class: "panel", style: "margin-top:1rem" }, h("h3", {}, "Summary"), h("p", { style: "margin:0" }, r.summary)) : null,
      h("div", { class: "panel", style: "margin-top:1rem" }, h("h3", {}, "Marks by item"), ...r.items.map((it) => h("div", { class: "ho" }, h("div", { class: "row" }, h("b", {}, `${it.n}. ${it.name}`), h("span", { class: "pill" }, `${num(it.marks)} / ${it.max}`), it.reviewed ? h("span", { class: "pill mid" }, "Looked at again") : null),
        h("div", { class: "muted", style: "white-space:pre-wrap" }, it.reason || ""), ...(it.parts || []).map((x) => h("div", { class: "muted" }, typeof x === "string" ? x : `${x.part || ""}: ${num(x.awarded)} of ${num(x.max)}${x.why ? ". " + x.why : ""}`)), it.note ? h("div", {}, "Organizer note: " + it.note) : null))),
      r.steps.length ? h("div", { class: "panel", style: "margin-top:1rem" }, h("h3", {}, "Steps not followed"), ...r.steps.map((x) => h("div", {}, `Step ${x.n}: ${x.text}`))) : null,
      h("p", { class: "muted" }, r.cross_checked ? "Scored by two judges and cross-checked." : "Scored by one judge."));
  });
  loadRep(); loadRes();
  return { update() { if (changed("rp", [S.poll.submission && S.poll.submission.status, S.poll.published])) { loadRep(); loadRes(); } } };
};

/* ---------- pop-ups: handover for Analytics, behind the curtain for everyone ---------- */
function modal(title, body, actions) {
  const wrap = h("div", { class: "modal", onclick: (e) => e.target === wrap && wrap.remove() }, h("div", { class: "box", role: "dialog", "aria-label": title }, h("h2", {}, title), body, h("div", { class: "row" }, actions)));
  document.body.append(wrap); return wrap;
}
function handoverPopup() {
  const nc = S.poll.handover.no_cyber;
  const m = modal(nc ? "The wait is over" : "The Cyber side is done", h("p", {}, nc ? "The Cyber findings have arrived in your handover room. Your turn." : "Your Cyber teammates have completed the handover. Everything they found is waiting in your handover room. Your turn."),
    [h("button", { onclick: () => m.remove() }, "Later"), h("button", { class: "primary", onclick: () => { m.remove(); location.hash = "#/handover"; } }, "Open the handover room")]);
}
function openPipeline(force) {
  if (S.pipe || !S.poll.submission) return;
  S.pipe = Jester.pipeline({ onClose: () => { S.pipe = null; }, onReport: () => { location.hash = "#/report"; } });
  S.pipe.update(S.poll.submission);
}
function reactToPoll(prev, p) {
  const me = S.me.user;
  if (S.pipe) S.pipe.update(p.submission);
  if (!S.init) return;
  if (prev && !prev.handover.complete && p.handover.complete && me.role === "BA") { handoverPopup(); toast("Cyber has completed the handover"); }
  if (prev && me.role === "BA" && p.handover.items.length > prev.handover.items.length && !p.handover.complete) toast("A new finding arrived from Cyber");
  const a = prev && prev.submission, b = p.submission;
  if (b && (!a || a.id !== b.id) && b.status !== "superseded") openPipeline();
}

/* ---------- polling and boot ---------- */
async function pollNow() {
  const p = await api("/s/poll?since=" + S.since);
  S.pollAt = Date.now();
  const fresh = p.events;
  const old = S.poll ? S.poll.events : [];
  const merged = S.since ? old.concat(fresh).slice(-30) : fresh;
  for (const e of fresh) {
    if (S.init && e.own && e.banner && !S.shown.has(e.id) && e.delta) { S.shown.add(e.id); banner(e.banner, e.delta); }
    S.since = Math.max(S.since, e.id);
  }
  S.init = true;
  const prev = S.poll;
  p.events = merged; S.poll = p;
  renderRail(); updateTop(); refresh();
  reactToPoll(prev, p);
}
async function boot() {
  S.me = await api("/s/me");
  if (!S.me.user) { renderLogin(); return; }
  S.content = await api("/s/content");
  S.since = 0; S.poll = null; S.shown = new Set(); S.init = false; S.page = null; ui.cur = null;
  renderShell();
  await pollNow();
  route();
  const k = "bj_intro_" + S.me.user.student_id;
  if (!sessionStorage.getItem(k)) { try { sessionStorage.setItem(k, "1"); } catch (e) {} Jester.intro({ kicker: "Deakin Research and Technology Club presents", sub: S.me.user.role === "CS" ? "Cyber side: find the story hidden in the files, then hand it over." : "Analytics side: the Cyber side will hand you the trail. Build the case." }); }
  clearInterval(S.tick); S.tick = setInterval(() => { try { updateTop(); } catch (e) {} }, 1000);
  // poll every 10 s with +-2 s jitter so 30 students do not hit the server in step (SPEC 8.3)
  clearTimeout(S.pollT);
  const loop = () => { S.pollT = setTimeout(() => pollNow().catch(() => {}).finally(loop), 8000 + Math.random() * 4000); };
  loop();
}
Jester.strip();
boot().catch((e) => { fill(root, h("div", { style: "padding:2rem" }, h("h2", {}, "Cannot reach the lab"), h("p", { class: "muted" }, e.message))); });
