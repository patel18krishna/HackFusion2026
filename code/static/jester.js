"use strict";
/* Blocky jester (original voxel-style character). Intro with an alternating two-ball juggle, and the report pipeline pop-up. */
(function () {
  const P = "#5B2BC0", P2 = "#7B3FE4", G = "#3FA11A", SK = "#F2E6D0", D = "#1B1230", RED = "#C62B3B";
  const R = (x, y, w, h, c) => `<rect x="${x * 4}" y="${(y + 6) * 4}" width="${w * 4}" height="${h * 4}" fill="${c}"/>`;
  function jesterSVG() {
    let b = "";
    b += R(14, 3, 12, 3, P2) + R(12, 6, 16, 3, P2);
    b += R(10, 5, 3, 2, P2) + R(8, 3, 3, 2, P2) + R(6, 1, 3, 2, P2) + R(4, -1, 3, 3, "#8CFF3F");
    b += R(27, 5, 3, 2, G) + R(29, 3, 3, 2, G) + R(31, 1, 3, 2, G) + R(33, -1, 3, 3, "#B28CFF");
    b += R(13, 8, 14, 14, SK) + R(16, 13, 2, 2, D) + R(22, 13, 2, 2, D) + R(19, 15, 2, 2, "#E0CDB0");
    b += R(16, 17, 1, 1, RED) + R(17, 18, 1, 1, RED) + R(18, 19, 4, 1, RED) + R(22, 18, 1, 1, RED) + R(23, 17, 1, 1, RED);
    b += R(11, 22, 18, 2, "#EDE7FA") + R(12, 24, 16, 12, P);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) if ((i + j) % 2 === 0) b += R(12 + i * 4, 24 + j * 4, 4, 4, G);
    b += R(12, 36, 16, 2, D);
    b += R(9, 25, 3, 3, P) + R(6, 27, 3, 3, P) + R(3, 29, 3, 3, P) + R(1, 31, 4, 4, SK);
    b += R(28, 25, 3, 3, G) + R(31, 27, 3, 3, G) + R(34, 29, 3, 3, G) + R(35, 31, 4, 4, SK);
    b += R(14, 38, 5, 9, "#3B1C85") + R(21, 38, 5, 9, "#2A7A12") + R(12, 47, 7, 3, D) + R(21, 47, 7, 3, D);
    return `<svg class="jester" viewBox="0 0 160 224" aria-hidden="true">${b}</svg>`;
  }
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- intro: a short film ---------- */
  function skyline() {
    let b = "", x = 0, i = 0;
    const hs = [90, 150, 120, 190, 140, 170, 110, 210, 150, 100, 180, 130, 160, 120];
    for (const ht of hs) {
      const w = 52 + (i * 11) % 26;
      b += `<rect x="${x}" y="${300 - ht}" width="${w}" height="${ht}" fill="#0C0814"/>`;
      for (let wy = 300 - ht + 12; wy < 290; wy += 20) for (let wx = x + 8; wx < x + w - 10; wx += 14) {
        const r = (wx * 7 + wy * 3 + i) % 13; if (r < 3) b += `<rect class="${r === 0 ? "win lit" : "win"}" x="${wx}" y="${wy}" width="6" height="9" fill="${r === 0 ? "#FFB347" : "#3A2D55"}"/>`;
      }
      x += w + 2; i++;
    }
    return `<svg class="city" viewBox="0 0 800 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${b}</svg>`;
  }
  function rainDrops() {
    let s = "";
    for (let k = 0; k < 46; k++) s += `<i style="left:${(k * 37) % 100}%;animation-delay:-${(k % 9) / 9}s;animation-duration:${0.55 + (k % 5) / 12}s"></i>`;
    return s;
  }
  function intro(opts) {
    opts = opts || {};
    const root = el("div"); root.id = "jintro"; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "Breach Investigation Lab announcement");
    const cam = el("div", "cam");
    cam.innerHTML = `<div class="sky"><i class="moon"></i></div>${skyline()}<div class="rain">${rainDrops()}</div>` +
      `<div class="flash"></div>` +
      `<div class="sc sc2"><div class="roof"></div><div class="sil">${watchmanSVG()}</div></div>` +
      `<div class="sc sc3"><div class="vstage">${jesterSVG()}<div class="vball a"></div><div class="vball b"></div><div class="vmix"><i></i><i></i><i></i><i></i></div>` +
      `<div class="walker sil">${watchmanSVG()}</div></div><div class="street"></div></div>`;
    const t1 = el("div", "card c1"); t1.textContent = opts.kicker || "Deakin Research and Technology Club presents";
    const t2 = el("div", "card c2"); t2.textContent = "A city. A breach. Two judges.";
    const rev = el("div", "vreveal");
    const kick = el("p", "kick"), title = el("h1"), sub = el("p", "sub"), go = el("button");
    kick.textContent = opts.kicker || "Deakin Research and Technology Club presents";
    title.textContent = opts.title || "Breach Investigation Lab";
    sub.textContent = opts.sub || "ShopNova has been breached. The evidence is scattered, the clock is ticking, and two judges are watching every move you make.";
    go.textContent = opts.button || "Enter the lab";
    rev.append(kick, title, sub, go);
    const bars = el("div", "bars", "<i></i><i></i>");
    const skip = el("button", "skip"); skip.textContent = "Skip";
    root.append(cam, t1, t2, rev, bars, skip);
    document.body.append(root);
    const timers = [];
    const at = (ms, fn) => timers.push(setTimeout(fn, ms));
    const scene = (n) => { root.classList.remove("s1", "s2", "s3"); if (n) root.classList.add("s" + n); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const close = () => { timers.forEach(clearTimeout); removeEventListener("keydown", onKey); root.classList.add("out"); setTimeout(() => { root.remove(); if (opts.onClose) opts.onClose(); }, 650); };
    addEventListener("keydown", onKey);
    skip.addEventListener("click", close); go.addEventListener("click", close);
    const ball = (c) => cam.querySelector(".vball." + c);
    const reveal = () => { root.classList.remove("juggle", "catch", "gather", "merge", "s1", "s2", "s3"); root.classList.add("reveal"); go.focus(); };
    if (reduce()) { reveal(); return { close }; }
    scene(1);
    at(2300, () => scene(2));                           // rooftop: the watchman with his lantern
    at(2300, () => root.classList.add("bolt"));
    at(4700, () => { scene(3); root.classList.add("juggle"); });   // street: the jester juggles, the watchman closes in
    at(8000, () => {                                      // catch
      const a = ball("a"), b = ball("b");
      for (const x of [a, b]) { const cs = getComputedStyle(x); x.style.left = cs.left; x.style.top = cs.top; }
      root.classList.remove("juggle"); root.classList.add("catch");
      requestAnimationFrame(() => { a.style.left = "68.7%"; a.style.top = "55%"; b.style.left = "31.3%"; b.style.top = "55%"; });
    });
    at(8500, () => { root.classList.add("gather"); for (const x of [ball("a"), ball("b")]) { x.style.left = "50%"; x.style.top = "52%"; } });
    at(9200, () => root.classList.add("merge"));
    at(9900, () => {                                      // burst of blocks, title
      const cols = ["#8B3DFF", "#5FD02A", "#C9A8FF", "#C8FF9A"], stage = cam.querySelector(".vstage");
      for (let i = 0; i < 22; i++) { const p = el("i", "vpart"); const ang = (i / 22) * Math.PI * 2, d = 120 + (i % 4) * 40;
        p.style.background = cols[i % 4]; p.style.setProperty("--dx", Math.cos(ang) * d + "px"); p.style.setProperty("--dy", Math.sin(ang) * d + "px"); stage.append(p); setTimeout(() => p.remove(), 1000); }
      reveal();
    });
    return { close };
  }


  /* ---------- Night Sweep: lantern + fog chase for the waiting pop-up. Pure fun, no effect on marks. ---------- */
  function runner(host, getProgress) {
    const MAP = ["###################", "#........#........#", "#.##.###.#.###.##.#", "#.................#", "#.##.#.#####.#.##.#", "#....#...#...#....#", "#.##.###.#.###.##.#", "#.................#", "#.##.#.#####.#.##.#", "#........#........#", "###################"];
    const W = 19, H = 11, T = 16, DIRS = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1] };
    const cv = el("canvas", "erun"); cv.width = W * T; cv.height = H * T + 16; cv.tabIndex = 0; cv.setAttribute("aria-label", "Night Sweep game. Arrow keys, WASD or swipe to move.");
    const pad = el("div", "gpad"); pad.innerHTML = '<button data-d="u">▲</button><button data-d="l">◀</button><button data-d="d">▼</button><button data-d="r">▶</button>';
    host.append(cv, pad);
    const g = cv.getContext("2d"); g.imageSmoothingEnabled = false;
    const open = (x, y) => x >= 0 && y >= 0 && x < W && y < H && MAP[y][x] !== "#";
    const floors = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (open(x, y)) floors.push([x, y]);
    let best = Number(sessionStorage.getItem("bj_sweep_best") || 0);
    let st = "ready", level = 1, lives = 3, score = 0, p, want = "", dir = "", jesters = [], cubes = [], pT = 0, jT = 0, msg = "", msgT = 0, tick = 0, raf = 0, last = 0, dead = false;
    const rect = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); };
    const rnd = (n) => Math.floor(Math.random() * n);
    const far = (x, y, d) => Math.abs(x - p.x) + Math.abs(y - p.y) >= d;
    function setup(keepScore) {
      p = { x: 1, y: 1 }; want = dir = ""; pT = jT = 0;
      jesters = []; const n = level >= 4 ? 3 : level >= 2 ? 2 : 1;
      const spots = [[17, 9], [17, 1], [1, 9]]; for (let i = 0; i < n; i++) jesters.push({ x: spots[i][0], y: spots[i][1], flick: 0 });
      if (!keepScore || !cubes.length) { cubes = []; while (cubes.length < 7 + level) { const f = floors[rnd(floors.length)]; if (far(f[0], f[1], 6) && !cubes.some((c) => c[0] === f[0] && c[1] === f[1])) cubes.push(f); } }
    }
    const start = () => { level = 1; lives = 3; score = 0; cubes = []; setup(false); st = "play"; say("Find the evidence. Mind the jester.", 90); };
    const say = (m, t) => { msg = m; msgT = t || 70; };
    function dirTo(f, to) {      // breadth-first step from f toward to
      const q = [[f.x, f.y, null]], seen = new Set([f.x + "," + f.y]);
      while (q.length) { const [x, y, first] = q.shift(); if (x === to.x && y === to.y) return first; for (const k in DIRS) { const nx = x + DIRS[k][0], ny = y + DIRS[k][1], key = nx + "," + ny; if (open(nx, ny) && !seen.has(key)) { seen.add(key); q.push([nx, ny, first || k]); } } }
      return null;
    }
    function hit() {
      lives--; if (lives <= 0) { st = "over"; best = Math.max(best, score); try { sessionStorage.setItem("bj_sweep_best", String(best)); } catch (e) {} return; }
      say("Caught! The jester took a lantern refill. Lives: " + lives, 90); setup(true);
    }
    function step() {
      if (st !== "play") return;
      tick++;
      const pSpeed = 9; if (++pT >= pSpeed) { pT = 0;
        for (const k of [want, dir]) if (k && open(p.x + DIRS[k][0], p.y + DIRS[k][1])) { dir = k; p.x += DIRS[k][0]; p.y += DIRS[k][1]; break; }
        const i = cubes.findIndex((c) => c[0] === p.x && c[1] === p.y); if (i >= 0) { cubes.splice(i, 1); score += 10; if (!cubes.length) { level++; score += 50; say("Level " + level + ". The jester got a friend." , 100); setup(false); return; } }
      }
      const jSpeed = Math.max(13, 24 - level); if (++jT >= jSpeed) { jT = 0;
        jesters.forEach((j) => { const k = Math.random() < 0.3 ? Object.keys(DIRS)[rnd(4)] : dirTo(j, p); if (k && open(j.x + DIRS[k][0], j.y + DIRS[k][1])) { j.x += DIRS[k][0]; j.y += DIRS[k][1]; } });
      }
      if (jesters.some((j) => j.x === p.x && j.y === p.y)) hit();
      if (msgT > 0) msgT--;
    }
    const vis = (x, y) => Math.hypot(x - p.x, y - p.y);
    function draw() {
      rect(0, 0, cv.width, cv.height, "#0A0713");
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const X = x * T, Y = y * T;
        if (MAP[y][x] === "#") { rect(X, Y, T, T, "#2A2146"); rect(X, Y, T, 2, "#443672"); rect(X + 3, Y + 5, 10, 6, "#1B1530"); rect(X + 5, Y + 7, 2, 2, "#8CFF3F"); }
        else { rect(X, Y, T, T, (x + y) % 2 ? "#17122A" : "#1B1531"); }
      }
      cubes.forEach((c) => { const d = vis(c[0], c[1]); if (d < 6) { const b = Math.sin(tick / 8 + c[0]) > 0 ? 0 : 1; rect(c[0] * T + 4, c[1] * T + 4 + b, 8, 8, "#FFD34D"); rect(c[0] * T + 4, c[1] * T + 4 + b, 8, 2, "#FFF1A0"); } });
      jesters.forEach((j) => { if (vis(j.x, j.y) < 3.7) { const X = j.x * T, Y = j.y * T; rect(X + 2, Y + 1, 12, 4, "#8B3DFF"); rect(X, Y, 3, 3, "#5FD02A"); rect(X + 13, Y, 3, 3, "#5FD02A"); rect(X + 4, Y + 5, 8, 5, "#F2E6D0"); rect(X + 5, Y + 6, 2, 2, "#111"); rect(X + 9, Y + 6, 2, 2, "#111"); rect(X + 3, Y + 10, 10, 5, "#5FD02A"); rect(X + 6, Y + 10, 4, 5, "#8B3DFF"); } });
      { const X = p.x * T, Y = p.y * T; rect(X + 3, Y + 1, 10, 4, "#C9C9D6"); rect(X + 2, Y + 4, 12, 1, "#8E8EA0"); rect(X + 4, Y + 5, 8, 5, "#F2E6D0"); rect(X + 5, Y + 8, 6, 1, "#3A2A1A"); rect(X + 2, Y + 10, 12, 5, "#2B3A6B"); rect(X + 7, Y + 10, 2, 5, "#FFD34D"); }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const d = vis(x, y), a = d > 5.2 ? 0.94 : d > 4 ? 0.7 : d > 2.7 ? 0.4 : d > 1.6 ? 0.15 : 0; if (a) rect(x * T, y * T, T, T, "rgba(5,3,12," + a + ")"); }
      if (jesters.some((j) => vis(j.x, j.y) >= 3.7 && vis(j.x, j.y) < 6.5) && tick % 50 < 25) rect(cv.width - 14, 4, 8, 8, "#FF5252");
      rect(0, H * T, cv.width, 16, "#000"); g.fillStyle = "#F2EEF9"; g.font = "bold 9px monospace"; g.textAlign = "left";
      g.fillText("Lvl " + level + "  Lives " + "♥".repeat(Math.max(0, lives)) + "  Score " + score + "  Best " + best, 4, H * T + 11);
      const p0 = Math.round(Math.max(0, Math.min(1, getProgress())) * 40); g.fillStyle = "#222"; g.fillRect(cv.width - 46, H * T + 4, 42, 8); g.fillStyle = "#8CFF3F"; g.fillRect(cv.width - 45, H * T + 5, p0, 6);
      if (msgT > 0 && st === "play") { rect(20, 6, cv.width - 40, 14, "rgba(0,0,0,.75)"); g.fillStyle = "#fff"; g.textAlign = "center"; g.fillText(msg, cv.width / 2, 16); g.textAlign = "left"; }
      if (st !== "play") {
        rect(30, 56, cv.width - 60, 60, "rgba(0,0,0,.85)"); g.textAlign = "center"; g.fillStyle = "#fff";
        g.fillText(st === "ready" ? "Night Sweep" : "The jester wins this round. Score " + score, cv.width / 2, 74);
        g.fillStyle = "#8CFF3F"; g.fillText("Arrow keys, WASD, click or swipe to move", cv.width / 2, 90); g.fillText(st === "ready" ? "Press any arrow or click to start" : "Click or press any arrow to retry", cv.width / 2, 104); g.textAlign = "left";
      }
    }
    const set = (k) => { if (dead) return; if (st !== "play") { start(); } want = k; };
    const KEYS = { ArrowLeft: "l", ArrowRight: "r", ArrowUp: "u", ArrowDown: "d", a: "l", d: "r", w: "u", s: "d", A: "l", D: "r", W: "u", S: "d" };
    const onKey = (e) => { if (dead || !host.isConnected) return; const k = KEYS[e.key]; if (k) { e.preventDefault(); set(k); } };
    addEventListener("keydown", onKey);
    pad.addEventListener("pointerdown", (e) => { const b = e.target.closest("button"); if (b) { e.preventDefault(); set(b.dataset.d); } });
    let sx = 0, sy = 0;
    cv.addEventListener("pointerdown", (e) => { sx = e.clientX; sy = e.clientY; if (st !== "play") start(); });
    cv.addEventListener("pointerup", (e) => {
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 18) { set(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "r" : "l") : (dy > 0 ? "d" : "u")); return; }
      // click / tap: steer toward the clicked spot (mouse and touch)
      const r = cv.getBoundingClientRect(), k = cv.width / r.width, cx = (e.clientX - r.left) * k, cy = (e.clientY - r.top) * k;
      const ex = cx - (p.x * T + T / 2), ey = cy - (p.y * T + T / 2);
      if (Math.abs(ex) > 4 || Math.abs(ey) > 4) set(Math.abs(ex) > Math.abs(ey) ? (ex > 0 ? "r" : "l") : (ey > 0 ? "d" : "u"));
    });
    setup(false);
    let acc = 0;
    function loop(ts) { if (dead) return; acc += Math.min(50, ts - (last || ts)); last = ts; while (acc >= 16.67) { step(); acc -= 16.67; } draw(); raf = requestAnimationFrame(loop); }
    raf = requestAnimationFrame(loop);
    return { destroy() { dead = true; cancelAnimationFrame(raf); removeEventListener("keydown", onKey); cv.remove(); pad.remove(); } };
  }

  /* ---------- behind the curtain: pipeline pop-up ---------- */
  const B = (x, y, w, h, c) => `<rect x="${x * 4}" y="${y * 4}" width="${w * 4}" height="${h * 4}" fill="${c}"/>`;
  const ICONS = {
    book: () => B(2, 1, 12, 14, "#5B2BC0") + B(2, 1, 2, 14, "#3B1C85") + B(5, 4, 7, 1, "#EDE7FA") + B(5, 6, 7, 1, "#EDE7FA") + B(5, 8, 5, 1, "#EDE7FA") + B(9, 11, 3, 3, "#8CFF3F"),
    table: () => B(1, 3, 14, 3, "#A8743A") + B(2, 6, 12, 8, "#7A5026") + B(3, 7, 4, 3, "#A8743A") + B(9, 7, 4, 3, "#A8743A") + B(3, 11, 10, 2, "#5C3A1C") + B(5, 0, 6, 3, "#EDE7FA"),
    mail: () => B(1, 4, 14, 10, "#B28CFF") + B(1, 4, 14, 2, "#7B3FE4") + B(3, 6, 2, 2, "#EDE7FA") + B(6, 7, 2, 2, "#EDE7FA") + B(8, 6, 2, 2, "#EDE7FA") + B(11, 6, 2, 2, "#EDE7FA") + B(7, 9, 2, 3, "#2D7A0A"),
    judges: () => B(0, 3, 7, 8, "#7B3FE4") + B(1, 5, 2, 2, "#1B1230") + B(4, 5, 2, 2, "#1B1230") + B(2, 9, 3, 1, "#1B1230") + B(9, 3, 7, 8, "#3FA11A") + B(10, 5, 2, 2, "#1B1230") + B(13, 5, 2, 2, "#1B1230") + B(11, 9, 3, 1, "#1B1230") + B(0, 12, 16, 2, "#3A3158"),
    scroll: () => B(2, 1, 12, 13, "#EDE7FA") + B(2, 1, 12, 2, "#C9BFE0") + B(2, 12, 12, 2, "#C9BFE0") + B(4, 5, 8, 1, "#A99FC0") + B(4, 7, 6, 1, "#A99FC0") + B(9, 9, 4, 4, "#C62B3B"),
  };
  const icon = (n) => `<svg viewBox="0 0 64 64" aria-hidden="true">${ICONS[n]()}</svg>`;
  const STATIONS = [["book", "Notebook in"], ["table", "Report written"], ["mail", "Report delivered"], ["judges", "Two judges"], ["scroll", "Cross-check and explain"]];

  function pipeline(opts) {
    opts = opts || {};
    const root = el("div", "jp"); root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "What happens to your notebook");
    const box = el("div", "jp-box");
    const head = el("div", "jp-head", "<h2>Behind the curtain</h2>");
    const hide = el("button"); hide.textContent = "Hide"; hide.style.cssText = "font:inherit;color:inherit;background:#1C1830;border:1px solid #3A3158;padding:.3rem .8rem;border-radius:4px;cursor:pointer";
    head.append(hide);
    const track = el("div", "jp-track");
    const walker = el("div", "jp-walker", jesterSVG());
    track.append(walker);
    const sts = STATIONS.map(([ic, label]) => { const s = el("div", "jp-st", icon(ic) + `<span class="tick"></span><b>${label}</b>`); track.append(s); return s; });
    const say = el("div", "jp-say"), chips = el("div", "jp-chips");
    const act = el("div", "jp-act"), viewBtn = el("button", "primary"), closeBtn = el("button");
    viewBtn.textContent = "Open the result page"; viewBtn.disabled = true; closeBtn.textContent = "Close";
    act.append(viewBtn, closeBtn);
    const play = el("button"); play.textContent = "Play Night Sweep while you wait";
    const gameBox = el("div", "gbox"); let game = null, prog = 0;
    play.addEventListener("click", () => { if (game) { game.destroy(); game = null; play.textContent = "Play Night Sweep while you wait"; return; } game = runner(gameBox, () => prog); play.textContent = "Stop the game"; gameBox.firstChild && gameBox.firstChild.focus(); });
    box.append(head, track, say, chips, play, gameBox, act); root.append(box); document.body.append(root);
    const close = () => { if (game) game.destroy(); root.remove(); if (opts.onClose) opts.onClose(); };
    hide.addEventListener("click", close); closeBtn.addEventListener("click", close);
    viewBtn.addEventListener("click", () => { close(); if (opts.onReport) opts.onReport(); });
    root.addEventListener("click", (e) => { if (e.target === root) close(); });
    const TXT = {
      queued: [0, "The jester takes your notebook at the door."],
      writing: [1, "Your notebook goes into the standard prompt. A fresh report is being written from it."],
      sent: [2, "The report is ready. It goes to the judges and the organizers."],
      judging: [3, "Judge one and judge two read it separately, without talking to each other."],
      cross: [4, "The judges compare notes. Where they disagree, the organizers look closer."],
      done: [4, "Scored and cross-checked. The score and the reasons for every deduction are sealed until the organizers release results."],
      failed: [0, "The act fell apart while processing your file. A volunteer has been told and will rerun it."],
      superseded: [0, "A newer notebook replaced this one."],
    };
    let lastKey = "", finished = false;
    function update(sub) {
      if (!sub) return;
      let states = {};
      if (sub.status === "judging") { try { states = JSON.parse(sub.detail || "{}"); } catch (e) { states = {}; } }
      const vals = Object.values(states);
      let key = sub.status;
      if (sub.status === "judging") key = !vals.length || vals.every((v) => v === "queued") ? "sent" : vals.every((v) => v === "done" || v === "skipped") ? "cross" : "judging";
      const [i, text] = TXT[key] || TXT.queued;
      if (key === lastKey && key !== "judging") return;
      lastKey = key;
      say.textContent = text;
      sts.forEach((s, n) => { s.classList.toggle("done", n < i || key === "done"); s.classList.toggle("now", n === i && key !== "done"); });
      walker.style.left = (10 + i * 20) + "%"; prog = key === "done" ? 1 : i / 5;
      chips.replaceChildren(...(sub.status === "judging" ? ["evaluator", "checker"].map((m, n) => { const v = states[m] || "queued";
        const c = el("span", "jp-chip " + (v === "done" ? "done" : v === "failed" ? "bad" : v === "running" || v === "retry" ? "run" : ""));
        c.textContent = `Judge ${n + 1}: ` + ({ queued: "waiting", running: "reading", retry: "trying again", done: "finished", failed: "stuck", skipped: "finished" }[v] || v); return c; }) : []));
      viewBtn.disabled = !(sub.status === "judging" || sub.status === "done");
      if ((key === "done") && !finished) { finished = true; if (!reduce()) burst(root); }
    }
    return { update, close, el: root };
  }
  function burst(host) {
    const cols = ["#8B3DFF", "#5FD02A", "#C9A8FF", "#C8FF9A"];
    for (let i = 0; i < 26; i++) { const p = el("i", "vpart"); p.style.cssText = `position:fixed;left:50%;top:40%;width:14px;height:14px;background:${cols[i % 4]}`;
      const a = (i / 26) * Math.PI * 2, d = 160 + (i % 4) * 60; p.style.setProperty("--dx", Math.cos(a) * d + "px"); p.style.setProperty("--dy", Math.sin(a) * d + "px"); host.append(p); setTimeout(() => p.remove(), 1000); }
  }

  /* ---------- the night watchman: an original character, blocky like the jester ---------- */
  const W = (x, y, w, h, c) => `<rect x="${x * 4}" y="${y * 4}" width="${w * 4}" height="${h * 4}" fill="${c}"/>`;
  function watchmanSVG() {
    const COAT = "#2B3A6B", D2 = "#1B2347";
    let b = "";
    b += W(18, 0, 4, 2, "#E4E4EE") + W(13, 2, 14, 6, "#C9C9D6") + W(11, 8, 18, 2, "#8E8EA0");
    b += W(14, 10, 12, 10, SK) + W(16, 13, 2, 2, D) + W(22, 13, 2, 2, D) + W(15, 16, 10, 2, "#3A2A1A");
    b += W(11, 20, 18, 18, COAT) + W(19, 22, 2, 2, "#FFD34D") + W(19, 27, 2, 2, "#FFD34D") + W(19, 32, 2, 2, "#FFD34D") + W(11, 30, 18, 2, D);
    b += W(7, 21, 4, 12, COAT) + W(7, 33, 4, 3, SK) + W(29, 21, 4, 12, COAT) + W(29, 33, 4, 3, SK);
    b += `<g class="lamp">` + W(31, 36, 6, 8, "#FFD34D") + W(30, 35, 8, 1, D) + W(30, 44, 8, 1, D) + `</g>`;
    b += W(13, 38, 6, 10, D2) + W(21, 38, 6, 10, D2) + W(11, 48, 8, 3, D) + W(21, 48, 8, 3, D);
    return `<svg class="watchman" viewBox="0 0 160 224" aria-hidden="true">${b}</svg>`;
  }

  /* ---------- the walking strip at the bottom of every page ---------- */
  function strip() {
    if (document.getElementById("bstrip")) return;
    const s = el("div"); s.id = "bstrip"; s.setAttribute("aria-hidden", "true");
    s.innerHTML = `<div class="act jest"><i class="bub">Hee hee, catch me!</i><div class="spr"><i class="jb a"></i><i class="jb b"></i>${jesterSVG()}</div></div>` +
      `<div class="act watch"><i class="bub">Stop right there, citizen!</i><div class="spr">${watchmanSVG()}</div></div><div class="gnd"></div>`;
    document.body.append(s); document.body.classList.add("has-strip");
    // Chase the Jester: click him as he walks past. Decorative only.
    const OWS = ["Ow!", "Hey, watch the hat!", "Missed me last time!", "Hee hee, you got me!", "Ouch! Pixels have feelings!", "Okay okay, I surrender!"];
    const jest = s.querySelector(".jest"), bub = jest.querySelector(".bub"), badge = el("div", "ccount");
    let n = 0, tm = 0; badge.hidden = true; s.append(badge);
    jest.addEventListener("pointerdown", (e) => {
      e.preventDefault(); n++; badge.hidden = false; badge.textContent = "Jester caught: " + n;
      bub.textContent = n % 7 === 0 ? "Fine. You win this round." : OWS[Math.floor(Math.random() * OWS.length)];
      jest.classList.remove("hit"); void jest.offsetWidth; jest.classList.add("hit");
      clearTimeout(tm); tm = setTimeout(() => { jest.classList.remove("hit"); bub.textContent = "Hee hee, catch me!"; }, 1400);
    });
  }

  /* ---------- the deduction pop-up, centre of the screen ---------- */
  const GAGS_J = ["Nobody said help was free!", "Cha-ching, but backwards.", "Ouch. That one went in the ledger.", "Hee hee. Pay up!", "Plot twist: it costs marks."];
  const GAGS_W = ["Noted, citizen.", "The city saw that.", "Rules are rules.", "Back to work.", "I'll just write that down."];
  const pickOne = (a) => a[Math.floor(Math.random() * a.length)];
  function deduct(amount, text, opts) {
    opts = opts || {};
    document.querySelectorAll(".dpop").forEach((x) => x.remove());
    const big = amount >= 10;
    const root = el("div", "dpop" + (big ? " big" : ""));
    root.setAttribute("role", "alertdialog");
    const card = el("div", "dcard");
    const left = el("div", "dside", jesterSVG() + `<i class="bub">${pickOne(GAGS_J)}</i>`), right = el("div", "dside", watchmanSVG() + `<i class="bub">${pickOne(GAGS_W)}</i>`);
    const mid = el("div", "dmid");
    const n = el("div", "dnum"); n.textContent = "−" + (Math.round(amount * 10) / 10);
    const t = el("div", "dline"); t.textContent = text || "";
    mid.append(n, t);
    card.append(left, mid, right);
    const hint = el("div", "dsmall"); hint.textContent = "Click anywhere to continue";
    root.append(card, hint); document.body.append(root);
    const close = () => { clearTimeout(timer); root.classList.add("out"); setTimeout(() => root.remove(), 250); };
    const timer = setTimeout(close, big ? 6500 : 4800);
    root.addEventListener("click", close);
    return { close };
  }
  window.Jester = { svg: jesterSVG, intro, pipeline, strip, deduct, watchman: watchmanSVG };
})();
