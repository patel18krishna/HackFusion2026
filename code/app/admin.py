"""Admin console API (SPEC 3.3, 8.2). Admin A: everything. Admin B: everything except CS-hint writes (403)."""
from __future__ import annotations

import csv
import io
import json
import os
import re
import secrets
import time
import shutil
import socket
import string

import qrcode
import qrcode.image.svg
from flask import Blueprint, Response, jsonify, request
from werkzeug.security import generate_password_hash
from werkzeug.utils import secure_filename

from app import db, events, jobs, netcheck, penalties, settings
from app.auth import admin, admin_name, fail

bp = Blueprint("admin", __name__, url_prefix="/api/admin")
ROLES = ("CS", "BA")
SCOPES = ("shared", "ba", "cs")
ID_RE = re.compile(r"^[\w .\-]{1,60}$")
TEAM_RE = re.compile(r"^[\w .,'&\-]{1,60}$")      # team names like "no risk, no rizz" (quote them in the CSV)
PW_HASH = "pbkdf2:sha256:60000"  # fast enough for 30 logins at once on this laptop; passwords are random 8-char


def gen_password(n: int = 8) -> str:
    alphabet = "".join(c for c in string.ascii_letters + string.digits if c not in "0OoIl1")
    return "".join(secrets.choice(alphabet) for _ in range(n))


def teams() -> list[str]:
    return [r["team"] for r in db.get().execute("SELECT DISTINCT team FROM users ORDER BY lower(team)")]


def body() -> dict:
    return request.get_json(silent=True) or {}


def known_team(team: str) -> bool:
    return db.get().execute("SELECT 1 FROM users WHERE team=?", (team,)).fetchone() is not None


# ---------------------------------------------------------------- overview
@bp.get("/overview")
@admin
def overview(who):
    events.tick()
    con = db.get()
    out = []
    for team in teams():
        members = [dict(r) for r in con.execute("SELECT student_id,name,role FROM users WHERE team=? ORDER BY role,name", (team,))]
        t, pen = events.team_row(team), penalties.penalty_row(team)
        sub = con.execute("SELECT id,ts,filename,size FROM submissions WHERE team=? ORDER BY id DESC LIMIT 1", (team,)).fetchone()
        job = jobs.latest_job(team)
        res = penalties.result_row(team)
        fin = penalties.final_row(team)
        out.append({
            "team": team, "members": members, "cs": sum(m["role"] == "CS" for m in members),
            "ba": sum(m["role"] == "BA" for m in members), "has_cs": events.has_cs(team),
            "handover_complete": bool(t["handover_complete"]), "handover_ts": t["handover_ts"],
            "passby_at": t["passby_at"], "passby_type": t["passby_type"], "passby_by": t["passby_by"],
            "ctf_override": t["ctf_override"] or "auto", "item3": events.ctf_cleared(team),
            "passby_next": events.passby_stage(team), "nocs_available": events.nocs_available(team),
            "nocs_opened_at": t["nocs_marked_at"],
            "freeze": events.freeze_info(team), "hints": penalties.hint_ledger(team),
            "ai_misuse": bool(pen["ai_misuse"]), "steps_missed_override": pen["steps_missed_override"],
            "notes": pen["notes"], "submission": dict(sub) if sub else None,
            "job": dict(job) if job else None, "judge_total": fin["judge_total"] if fin else None,
            "needs_review": bool(res["needs_review"]) if res else False,
            "final": fin})
    return jsonify(admin=admin_name(who), full=who == "A", timer=events.timer(), locked=events.locked(),
                   published=events.published(), teams=out, cards=list(penalties.load_cards().values()),
                   costs={"ba_with_cs": settings.HINT_COST_BA_WITH_CS, "ba_no_cs": settings.HINT_COST_BA_NO_CS,
                          "cs": settings.HINT_COST_CS, "passby": settings.PASS_BY_COST,
                          "ai_misuse": settings.AI_MISUSE_COST, "step": settings.STEP_COST,
                          "passby_unlock_min": settings.PASSBY_UNLOCK_MIN, "freeze_min": settings.PASSBY_FREEZE_MIN},
                   now=events.now())


# ---------------------------------------------------------------- users
@bp.post("/users")
@admin
def users_import(who):
    """Import users from pasted CSV team,student_id,name,role,password. Blank password -> generated, shown once."""
    if events.locked():
        return fail("The event has started, so team composition is locked.", 409)
    text = str(body().get("csv", ""))
    rows = list(csv.reader(io.StringIO(text.strip())))
    if rows and [c.strip().lower() for c in rows[0][:4]] == ["team", "student_id", "name", "role"]:
        rows = rows[1:]
    errors, clean, seen = [], [], set()
    for i, r in enumerate(rows, 1):
        r = [c.strip() for c in r] + [""] * (5 - len(r))
        team, sid, name, role, pw = r[:5]
        role = role.upper()
        if not any(r):
            continue
        if len(r) > 5 and any(r[5:]):
            errors.append(f"Line {i}: too many columns (put quotes around a team name that has a comma).")
            continue
        if not (TEAM_RE.match(team) and ID_RE.match(sid) and name and len(name) <= 80 and role in ROLES):
            errors.append(f"Line {i}: needs team, student_id, name, role (CS or BA).")
            continue
        if (team.lower(), sid.lower()) in seen:
            errors.append(f"Line {i}: {sid} appears twice for team {team}.")
            continue
        seen.add((team.lower(), sid.lower()))
        clean.append((team, sid, name, role, pw))
    if not clean:
        return jsonify(error="Nothing was imported. Fix these lines: " + " ".join(errors[:10]), lines=errors), 400
    con, shown = db.get(), []
    con.execute("BEGIN IMMEDIATE")
    try:
        for team, sid, name, role, pw in clean:
            password = pw or gen_password()
            con.execute("INSERT INTO users(team,student_id,name,role,pw) VALUES(?,?,?,?,?) "
                        "ON CONFLICT(team,student_id) DO UPDATE SET name=excluded.name, role=excluded.role, pw=excluded.pw",
                        (team, sid, name, role, generate_password_hash(password, method=PW_HASH)))
            events.team_row(team)
            shown.append({"team": team, "student_id": sid, "name": name, "role": role, "password": password})
        penalties.audit(admin_name(who), "*", "users_import", None, f"{len(clean)} users")
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise
    return jsonify(ok=True, imported=len(shown), users=shown, lines=errors,
                   warning=("Some lines were skipped: " + " ".join(errors[:10])) if errors else "")


@bp.get("/users.csv")
@admin
def users_export(who):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["team", "student_id", "name", "role"])
    for r in db.get().execute("SELECT team,student_id,name,role FROM users ORDER BY lower(team), role, name"):
        w.writerow([r["team"], r["student_id"], r["name"], r["role"]])
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=users.csv"})


@bp.post("/user_delete")
@admin
def user_delete(who):
    if events.locked():
        return fail("The event has started, so team composition is locked.", 409)
    b = body()
    cur = db.get().execute("DELETE FROM users WHERE team=? AND student_id=?", (b.get("team"), b.get("student_id")))
    penalties.audit(admin_name(who), str(b.get("team")), "user_delete", b.get("student_id"), None)
    return jsonify(ok=True, deleted=cur.rowcount)


@bp.post("/team_delete")
@admin
def team_delete(who):
    if events.locked():
        return fail("The event has started, so team composition is locked.", 409)
    team = str(body().get("team", ""))
    cur = db.get().execute("DELETE FROM users WHERE team=?", (team,))
    db.get().execute("DELETE FROM teams WHERE team=?", (team,))
    penalties.audit(admin_name(who), team, "team_delete", None, None)
    return jsonify(ok=True, deleted=cur.rowcount)


# ---------------------------------------------------------------- event clock
@bp.post("/event")
@admin
def event(who):
    b = body()
    action, state = b.get("action"), events.timer()["state"]
    if action == "start":
        if state != "idle":
            return fail("The event has already started.", 409)
        if not teams():
            return fail("Import the students first.", 409)
        try:
            minutes = int(b.get("minutes", settings.EVENT_MINUTES_DEFAULT))
        except (TypeError, ValueError):
            minutes = 0
        if not 10 <= minutes <= 600:
            return fail("Event length must be 10 to 600 minutes.")
        events.start_event(minutes)
    elif action == "pause":
        events.pause()
    elif action == "resume":
        events.resume()
    elif action == "stop":
        db.kv_set("stopped", 1)
    elif action == "extend":
        try:
            add = int(b.get("minutes", 0))
        except (TypeError, ValueError):
            add = 0
        if not -60 <= add <= 120 or state == "idle":
            return fail("Extend by -60 to 120 minutes, after the start.")
        db.kv_set("minutes", events.timer()["minutes"] + add)
        db.kv_del("stopped")
    else:
        return fail("Unknown action.")
    penalties.audit(admin_name(who), "*", "event", state, action)
    return jsonify(ok=True, timer=events.timer())


# ---------------------------------------------------------------- files per role
@bp.get("/files")
@admin
def files_list(who):
    out = []
    for scope in SCOPES:
        folder = settings.TEAM_FILES / scope
        if folder.is_dir():
            out += [{"scope": scope, "name": p.name, "size": p.stat().st_size} for p in sorted(folder.iterdir()) if p.is_file()]
    return jsonify(files=out)


@bp.post("/files")
@admin
def files_upload(who):
    scope = request.form.get("scope", "")
    up = request.files.get("file")
    if scope not in SCOPES or not up or not up.filename:
        return fail("Choose a file and who gets it (team, BA or CS).")
    name = secure_filename(up.filename)
    if not name:
        return fail("That file name cannot be used.")
    folder = settings.TEAM_FILES / scope
    folder.mkdir(parents=True, exist_ok=True)
    up.save(folder / name)
    penalties.audit(admin_name(who), "*", "file_upload", None, f"{scope}/{name}")
    return jsonify(ok=True)


@bp.post("/files/delete")
@admin
def files_delete(who):
    b = body()
    scope, name = b.get("scope", ""), secure_filename(str(b.get("name", "")))
    path = settings.TEAM_FILES / scope / name
    if scope not in SCOPES or not name or not path.is_file():
        return fail("File not found.", 404)
    path.unlink()
    penalties.audit(admin_name(who), "*", "file_delete", f"{scope}/{name}", None)
    return jsonify(ok=True)


# ---------------------------------------------------------------- penalties
@bp.post("/hint")
@admin
def hint(who):
    """Record or undo a hint card for a team. CS cards: Admin A only (403 for Admin B, SPEC 3.3)."""
    b = body()
    team, card_id, action = str(b.get("team", "")), str(b.get("card", "")).strip().upper(), b.get("action", "record")
    card = penalties.load_cards().get(card_id)
    if not card:
        return fail("Unknown hint card.")
    if card["role"] == "CS" and who != "A":
        return fail("Only Admin A can change CS hint penalties.", 403)
    if not known_team(team):
        return fail("Unknown team.", 404)
    con = db.get()
    cost = penalties.card_cost(card["role"], events.has_cs(team))
    if action == "record":
        cur = con.execute("INSERT OR IGNORE INTO hints(team,card,student_id,recorded_by,ts) VALUES(?,?,?,?,?)",
                          (team, card_id, b.get("student_id") or None, admin_name(who), events.now()))
        if not cur.rowcount:
            return fail("That card is already recorded for this team.", 409)
        penalties.audit(admin_name(who), team, "hint_card", None, f"{card_id} (-{cost:g})")
        events.emit(team, "hint", -cost, "hint_public", "hint", cost)
    elif action == "undo":
        cur = con.execute("DELETE FROM hints WHERE team=? AND card=?", (team, card_id))
        if not cur.rowcount:
            return fail("That card is not recorded for this team.", 404)
        penalties.audit(admin_name(who), team, "hint_card", f"{card_id} (-{cost:g})", None)
        # the live feed must not keep showing the -cost of a removed card (owner, 2026-12-14)
        con.execute("UPDATE events SET delta=0, text=text || ' (removed by the organisers)' WHERE id=(SELECT id FROM "
                    "events WHERE team=? AND kind='hint' AND delta<0 ORDER BY id DESC LIMIT 1)", (team,))
    else:
        return fail("Unknown action.")
    return jsonify(ok=True)


@bp.post("/passby")
@admin
def passby(who):
    """Record the next pass-by step on the CS student's behalf (any time, no 45-minute lock): 'ctf' first, then
    'full_cyber' after its wait. For a team with no CS student, type 'nocs' opens its findings (no cost)."""
    b = body()
    team, ptype = str(b.get("team", "")), str(b.get("type", ""))
    if not known_team(team):
        return fail("Unknown team.", 404)
    if events.timer()["state"] == "idle":
        return fail("Start the event first.", 409)
    if not events.has_cs(team):
        if ptype != "nocs":
            return fail("This team has no CS student, so it has no pass-by. Use 'Open findings' once a Cyber team "
                        "has completed its handover.", 409)
        if not events.open_nocs(team, admin_name(who)):
            return fail("Not available: no Cyber team has completed its handover yet, or the findings are already opened.", 409)
        penalties.audit(admin_name(who), team, "nocs_open", None, "opened")
        return jsonify(ok=True)
    if ptype not in settings.PASSBY_TYPES:
        return fail("Choose the pass-by type: ctf or full_cyber.")
    if not events.take_passby(team, ptype, admin_name(who)):
        nxt = events.passby_stage(team)
        return fail(f"Not possible now. Next step for this team: {nxt or 'none'} "
                    "(CTF pass-by first, full cyber only after its wait, nothing after a completed handover).", 409)
    penalties.audit(admin_name(who), team, "pass_by", None, ptype)
    return jsonify(ok=True)


@bp.post("/ctf")
@admin
def ctf(who):
    """Item 3 platform record: 'auto' (CTF cleared = the CS student completed the handover), 'Y' or 'N'. Admin A only."""
    if who != "A":
        return fail("Only Admin A can change the CTF record.", 403)
    b = body()
    team, val = str(b.get("team", "")), str(b.get("value", "auto"))
    if not known_team(team):
        return fail("Unknown team.", 404)
    if val not in ("auto", "Y", "N"):
        return fail("Value must be auto, Y or N.")
    t = events.team_row(team)
    new = None if val == "auto" else val
    db.get().execute("UPDATE teams SET ctf_override=? WHERE team=?", (new, team))
    penalties.audit(admin_name(who), team, "ctf_cleared", t["ctf_override"] or "auto", val)
    return jsonify(ok=True, item3=events.ctf_cleared(team)[0])


@bp.post("/penalty")
@admin
def penalty(who):
    """AI misuse Y/N, steps-missed override (blank = use the judges), notes. Every change is audited."""
    b = body()
    team = str(b.get("team", ""))
    if not known_team(team):
        return fail("Unknown team.", 404)
    row, con, name = penalties.penalty_row(team), db.get(), admin_name(who)
    if "ai_misuse" in b:
        new = 1 if b["ai_misuse"] in (True, 1, "1", "Y", "y", "yes") else 0
        if new != row["ai_misuse"]:
            con.execute("UPDATE penalties SET ai_misuse=? WHERE team=?", (new, team))
            penalties.audit(name, team, "ai_misuse", "Y" if row["ai_misuse"] else "N", "Y" if new else "N")
            if new:
                events.emit(team, "ai", -settings.AI_MISUSE_COST, "ai_public", "ai", settings.AI_MISUSE_COST)
    if "steps_missed_override" in b:
        raw = b["steps_missed_override"]
        if raw in (None, ""):
            new = None
        else:
            try:
                new = int(raw)
            except (TypeError, ValueError):
                return fail("Steps missed must be a whole number 0 to 7, or blank.")
            if not 0 <= new <= 7:
                return fail("Steps missed must be 0 to 7, or blank.")
        if new != row["steps_missed_override"]:
            con.execute("UPDATE penalties SET steps_missed_override=? WHERE team=?", (new, team))
            penalties.audit(name, team, "steps_missed_override", row["steps_missed_override"], new)
    if "notes" in b:
        new = str(b["notes"])[:500]
        if new != row["notes"]:
            con.execute("UPDATE penalties SET notes=? WHERE team=?", (new, team))
            penalties.audit(name, team, "notes", row["notes"], new)
    return jsonify(ok=True, final=penalties.final_row(team))


@bp.get("/audit")
@admin
def audit_list(who):
    rows = db.get().execute("SELECT * FROM audit ORDER BY id DESC LIMIT 500").fetchall()
    return jsonify(audit=[dict(r) for r in rows])


# ---------------------------------------------------------------- queue, results, overrides
@bp.get("/queue")
@admin
def queue(who):
    rows = db.get().execute("SELECT * FROM jobs ORDER BY id DESC LIMIT 100").fetchall()
    status = {k: db.kv_get(k) for k in ("worker_heartbeat", "worker_status", "worker_error")}
    return jsonify(jobs=[dict(r) for r in rows], worker=status, now=events.now())


@bp.post("/queue_pause")
@admin
def queue_pause(who):
    on = bool(body().get("paused"))
    db.kv_set("queue_paused", "1" if on else "0")
    penalties.audit(admin_name(who), "*", "queue_paused", None, str(on))
    return jsonify(ok=True, paused=on)


@bp.get("/usage")
@admin
def usage(who):
    """SPEC 7A.5: used and remaining today per provider/model, reset times, tokens per report, projection for 10."""
    from llm import claude_cli, providers
    con = db.get()
    cfg = providers.config()
    now = time.time()
    rows = []
    for prov, pc in cfg.items():
        if prov.startswith("_") or not isinstance(pc, dict):
            continue
        for role, model in (pc.get("roles") or {}).items():
            lim = providers.limits(prov, model)
            n, tok = providers.used(con, prov, model, 86400)
            reason = providers.unavailable_reason(prov, model)
            rpd, tpd = lim.get("rpd"), lim.get("tpd")
            rows.append({"provider": prov, "role": role, "model": model, "requests_today": n, "tokens_today": tok,
                         "rpd": rpd, "tpd": tpd, "requests_left": (int(rpd * lim["margin"]) - n) if rpd else None,
                         "tokens_left": (int(tpd * lim["margin"]) - tok) if tpd else None,
                         "resets": pc.get("resets", ""), "status": reason or "ok"})
    per_team = con.execute("SELECT team, provider, SUM(tokens_in+tokens_out) t, COUNT(*) n FROM usage WHERE ok=1 AND ts>? "
                           "GROUP BY team, provider", (now - 7 * 86400,)).fetchall()
    proj: dict[str, dict] = {}
    for r in per_team:
        p = proj.setdefault(r["provider"], {"teams": 0, "tokens": 0, "calls": 0})
        p["teams"] += 1
        p["tokens"] += r["t"] or 0
        p["calls"] += r["n"]
    projection = {k: {"tokens_per_report": round(v["tokens"] / v["teams"]), "calls_per_report": round(v["calls"] / v["teams"], 1),
                      "tokens_for_10": round(10 * v["tokens"] / v["teams"]), "calls_for_10": round(10 * v["calls"] / v["teams"])}
                  for k, v in proj.items() if v["teams"]}
    warnings = []
    for r in rows:
        if r["status"] != "ok":
            continue
        p = projection.get(r["provider"])
        if p and r["role"] in ("writer", "evaluator", "checker_alt") and r["requests_left"] is not None:
            share = p["calls_for_10"] if r["role"] != "writer" else 10
            if r["provider"] == "groq":
                share = round(p["calls_for_10"] / 2)
            if r["requests_left"] < share:
                warnings.append(f"{r['provider']} {r['model']}: {r['requests_left']} requests left today, about {share} needed for 10 reports.")
    st = claude_cli.status()
    cl_used = claude_cli.calls_today(con)
    return jsonify(models=rows, projection=projection, warnings=warnings,
                   claude={"ok": st["ok"], "reason": st.get("reason", ""), "calls_today": cl_used, "cap": claude_cli.max_calls()},
                   backend=os.environ.get("LLM_BACKEND", "auto"), paused=db.kv_get("queue_paused") == "1",
                   notice="Notebooks are processed by Google and Groq on free tiers (and Claude as a fallback). Free tiers "
                          "may use data to improve models. Data is fictional.")


@bp.post("/rerun")
@admin
def rerun(who):
    b = body()
    team, force = str(b.get("team", "")), bool(b.get("force"))
    if events.published():
        return fail("Scores are released; results are frozen.", 409)
    sub = db.get().execute("SELECT id FROM submissions WHERE team=? ORDER BY id DESC LIMIT 1", (team,)).fetchone()
    if not sub:
        return fail("This team has not submitted.", 404)
    job_id = jobs.enqueue(team, sub["id"], force=force)
    penalties.audit(admin_name(who), team, "rerun (force)" if force else "rerun", None, f"job {job_id}")
    return jsonify(ok=True, job=job_id)


@bp.get("/result")
@admin
def result(who):
    team = request.args.get("team", "")
    res = penalties.result_row(team)
    if not res:
        return jsonify(team=team, result=None)
    report = None
    rp = settings.REPORTS / f"{re.sub(r'[^A-Za-z0-9_-]', '_', team)[:60]}.md"
    if rp.is_file():
        report = rp.read_text(encoding="utf-8", errors="replace")
    return jsonify(team=team, result={k: (json.loads(res[k] or "{}") if k in ("item_scores", "steps_missed", "breakdown", "review_reasons", "meta")
                                          else res[k]) for k in res.keys()},
                   final=penalties.final_row(team), report=report)


@bp.post("/override")
@admin
def override(who):
    """Set one item's marks by hand (0..max). Judge total is recomputed; the change is audited."""
    b = body()
    team = str(b.get("team", ""))
    res = penalties.result_row(team)
    if not res:
        return fail("This team has no judge result yet.", 404)
    try:
        item, marks = int(b.get("item")), float(b.get("marks"))
    except (TypeError, ValueError):
        return fail("Give the item number and the marks.")
    if item not in settings.ITEM_MAX or not 0 <= marks <= settings.ITEM_MAX[item]:
        return fail(f"Item {item} marks must be 0 to {settings.ITEM_MAX.get(item, '?')}.")
    scores = json.loads(res["item_scores"])
    old = scores.get(str(item))
    scores[str(item)] = marks
    total = round(sum(float(v) for v in scores.values()), 2)
    meta = json.loads(res["meta"] or "{}") if "meta" in res.keys() else {}
    meta.setdefault("overrides", {})[str(item)] = marks          # survives a rerun: overrides always win
    db.get().execute("UPDATE results SET item_scores=?, judge_total=?, meta=? WHERE team=?",
                     (json.dumps(scores), total, json.dumps(meta), team))
    penalties.audit(admin_name(who), team, f"item{item}", old, marks)
    return jsonify(ok=True, judge_total=total)


# ---------------------------------------------------------------- release, export
@bp.post("/publish")
@admin
def publish(who):
    on = bool(body().get("published", True))
    db.kv_set("published", 1 if on else 0)
    penalties.audit(admin_name(who), "*", "published", None, "Y" if on else "N")
    return jsonify(ok=True, published=on)


@bp.get("/final.csv")
@admin
def final_csv(who):
    return Response(penalties.final_csv(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=final_marks.csv"})


# ---------------------------------------------------------------- student URL + QR
def lan_addresses() -> list[str]:
    """Wi-Fi adapter first; virtual, WSL and hotspot adapters only if nothing else is up (SPEC 10)."""
    return netcheck.lan_ips()


@bp.get("/network")
@admin
def network(who):
    """Event-morning network check (read-only): LAN IP, port, firewall rule, Wi-Fi profile, provider hosts."""
    return jsonify(netcheck.check())


@bp.get("/url")
@admin
def url(who):
    urls = [f"http://{ip}:{settings.PORT}/" for ip in lan_addresses()]
    return jsonify(urls=urls)


@bp.get("/qr.svg")
@admin
def qr(who):
    target = request.args.get("u") or (f"http://{lan_addresses()[0]}:{settings.PORT}/" if lan_addresses() else "")
    if not re.match(r"^http://[\d.]+:\d+/$", target):
        return fail("No student URL.", 404)
    img = qrcode.make(target, image_factory=qrcode.image.svg.SvgPathImage, box_size=12)
    buf = io.BytesIO()
    img.save(buf)
    return Response(buf.getvalue(), mimetype="image/svg+xml")


# ---------------------------------------------------------------- rehearsal reset
@bp.post("/reset")
@admin
def reset(who):
    """Clear everything from the event except the user list (needs confirm='RESET')."""
    if body().get("confirm") != "RESET":
        return fail("Type RESET to confirm.")
    con = db.get()
    con.execute("BEGIN IMMEDIATE")
    try:
        for table in ("submissions", "jobs", "results", "penalties", "hints", "handover", "events", "teams"):
            con.execute(f"DELETE FROM {table}")
        con.execute("DELETE FROM kv WHERE k NOT LIKE 'worker_%'")
        penalties.audit(admin_name(who), "*", "rehearsal_reset", None, "cleared")
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise
    for folder in (settings.SUBMISSIONS, settings.REPORTS):
        if folder.is_dir():
            for child in folder.iterdir():
                shutil.rmtree(child) if child.is_dir() else child.unlink()
    return jsonify(ok=True)
