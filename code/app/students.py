"""Student routes (SPEC 3.1, 8.1): content, files, tasks, hints, handover, pass-by, poll, submit, result."""
from __future__ import annotations

import hashlib
import json
import re
import uuid
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file

from app import db, events, jobs, penalties, settings
from app.auth import fail, student

bp = Blueprint("students", __name__)
SAFE_NAME = re.compile(r"^[\w][\w .()\-]{0,150}$")


def slug(team: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", team)[:60]


def closed(user, writes: bool = True):
    """None when the student may act now; otherwise the refusal (freeze, not started, time up)."""
    if user["role"] == "BA" and events.is_frozen(user["team"]):
        return fail("Your screen is paused for the pass-by. Wait for the timer to reach zero.", 403)
    state = events.timer()["state"]
    if state == "idle":
        return fail("The event has not started yet. Wait for the organisers to start the timer.", 403)
    if state == "over" and writes:
        return fail("Time is up for this event. Ask a volunteer.", 403)
    return None


def public_timer() -> dict:
    """Timer with absolute times only, so the poll body (and its ETag) stays the same until something changes."""
    t = events.timer()
    running = t["state"] == "running"
    return {"state": t["state"], "minutes": t["minutes"], "ends_at": t.get("ends_at") if running else None,
            "remaining_s": None if running else t["remaining_s"]}


# ---------------------------------------------------------------- me, content, files, tasks
@bp.get("/s/me")
def s_me():
    from app.auth import current_user
    user = current_user()
    if not user:
        return jsonify(user=None, now=events.now())
    return jsonify(user=dict(user), timer=public_timer(), now=events.now())


@bp.get("/s/content")
@student
def s_content(user):
    content = json.loads((settings.CONFIG / "content.json").read_text(encoding="utf-8"))
    opened = events.timer()["state"] != "idle"
    tasks = [t for t in content.get("tasks", []) if t.get("role", "ALL").upper() in ("ALL", user["role"])]
    return jsonify(title=content.get("title"), tagline=content.get("tagline"), chapters=content.get("chapters", []),
                   tasks=tasks if opened else [], files=list_files(user["role"]) if opened else [], opened=opened)


def list_files(role: str) -> list[dict]:
    out = []
    for scope in ("shared", role.lower()):
        folder = settings.TEAM_FILES / scope
        if folder.is_dir():
            out += [{"name": p.name, "scope": scope, "size": p.stat().st_size}
                    for p in sorted(folder.iterdir()) if p.is_file() and not p.name.startswith(".")]
    return out


@bp.get("/s/file")
@student
def s_file(user):
    refused = closed(user)
    if refused:
        return refused
    scope, name = request.args.get("scope", ""), request.args.get("name", "")
    if scope not in ("shared", user["role"].lower()):
        return fail("That file is not for your role.", 403)
    if not SAFE_NAME.match(name) or ".." in name:
        return fail("File not found.", 404)
    folder = (settings.TEAM_FILES / scope).resolve()
    path = (folder / name).resolve()
    if path.parent != folder or not path.is_file():
        return fail("File not found.", 404)
    return send_file(path, as_attachment=True, download_name=name)


@bp.post("/s/tasks")
@student
def s_tasks(user):
    refused = closed(user)
    if refused:
        return refused
    body = request.get_json(silent=True) or {}
    title = str(body.get("title", ""))[:200]
    content = json.loads((settings.CONFIG / "content.json").read_text(encoding="utf-8"))
    if title not in {t["title"] for t in content.get("tasks", [])}:
        return fail("Unknown task.", 400)
    done = [t for t in events.tasks_done(user["team"]) if t != title]
    if body.get("done", True):
        done.append(title)
    events.set_tasks_done(user["team"], done)
    return jsonify(ok=True, done=done)


# ---------------------------------------------------------------- hints (BA only)
@bp.get("/s/hints")
@student
def s_hints(user):
    if user["role"] != "BA":
        return fail("Cyber hints are given in person by the organisers.", 403)
    refused = closed(user, writes=False)
    if refused:
        return refused
    con = db.get()
    taken = {r["card"]: r for r in con.execute("SELECT * FROM hints WHERE team=?", (user["team"],))}
    names = {r["student_id"]: r["name"] for r in con.execute("SELECT student_id,name FROM users WHERE team=?",
                                                              (user["team"],))}
    cost = penalties.card_cost("BA", events.has_cs(user["team"]))
    cards = [{"card": c["card"], "title": c["title"], "cost": cost, "taken": c["card"] in taken,
              "text": c["text"] if c["card"] in taken else "",
              "taken_by": names.get(taken[c["card"]]["student_id"], "a teammate") if c["card"] in taken else ""}
             for c in penalties.load_cards().values() if c["role"] == "BA"]
    return jsonify(cards=cards)


@bp.post("/s/hints/take")
@student
def s_hint_take(user):
    if user["role"] != "BA":
        return fail("Cyber hints are given in person by the organisers.", 403)
    refused = closed(user)
    if refused:
        return refused
    card_id = str((request.get_json(silent=True) or {}).get("card", "")).strip().upper()
    card = penalties.load_cards().get(card_id)
    if not card or card["role"] != "BA":
        return fail("That is not a valid hint card for your side.", 400)
    team, cost = user["team"], penalties.card_cost("BA", events.has_cs(user["team"]))
    con = db.get()
    cur = con.execute("INSERT OR IGNORE INTO hints(team,card,student_id,recorded_by,ts) VALUES(?,?,?,?,?)",
                      (team, card_id, user["student_id"], "student:" + user["student_id"], events.now()))
    if not cur.rowcount:
        return jsonify(text=card["text"], banner="", cost=0, already=True)
    penalties.audit("student:" + user["student_id"], team, "hint_card", None, f"{card_id} (-{cost:g})")
    event_id = events.emit(team, "hint", -cost, "hint_public", "hint", cost)
    return jsonify(text=card["text"], banner=events.banner_of(event_id), cost=cost, event=event_id, already=False)


# ---------------------------------------------------------------- handover
@bp.post("/s/handover/add")
@student
def s_ho_add(user):
    if user["role"] != "CS":
        return fail("Only the Cyber side sends findings.", 403)
    refused = closed(user)
    if refused:
        return refused
    if events.team_row(user["team"])["handover_complete"]:
        return fail("The handover is already complete.", 409)
    body = request.get_json(silent=True) or {}
    ftype, value, note = (str(body.get(k, "")).strip() for k in ("ftype", "value", "note"))
    if not value:
        return fail("Fill in the value (what you found).")
    ftype = ftype[:60] or "Other"
    note = note[:300]
    if len(value) > 20000:  # every poll carries the handover, so keep it light; long logs go as a file
        return fail("That is too long to paste. Send it as a .txt or .docx file instead.")
    db.get().execute("INSERT INTO handover(team,ftype,value,note,by_student,ts) VALUES(?,?,?,?,?,?)",
                     (user["team"], ftype, value, note, user["student_id"], events.now()))
    return jsonify(ok=True)


@bp.post("/s/handover/file")
@student
def s_ho_file(user):
    if user["role"] != "CS":
        return fail("Only the Cyber side sends findings.", 403)
    refused = closed(user)
    if refused:
        return refused
    if events.team_row(user["team"])["handover_complete"]:
        return fail("The handover is already complete.", 409)
    up = request.files.get("file")
    ext = Path(up.filename).suffix.lower() if up and up.filename else ""
    if ext not in (".txt", ".docx"):
        return fail("Send a Word file (.docx) or a text file (.txt).")
    data = up.read(settings.HANDOVER_FILE_MAX + 1)
    if len(data) > settings.HANDOVER_FILE_MAX:
        return fail("That file is over 5 MB.", 413)
    if ext == ".docx" and not data.startswith(b"PK"):
        return fail("That does not look like a Word file. Save it as .docx and try again.")
    folder = settings.SUBMISSIONS / slug(user["team"]) / "handover"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{uuid.uuid4().hex}{ext}"
    path.write_bytes(data)
    preview = data.decode("utf-8", "replace")[:1500] if ext == ".txt" else "(Word file: download it to read it.)"
    db.get().execute("INSERT INTO handover(team,ftype,value,note,by_student,ts,path,fname) VALUES(?,?,?,?,?,?,?,?)",
                     (user["team"], "Document", preview, str(request.form.get("note", ""))[:300],
                      user["student_id"], events.now(), str(path), Path(up.filename).name[:120]))
    return jsonify(ok=True)


@bp.get("/s/handover/download")
@student
def s_ho_download(user):
    refused = closed(user, writes=False)
    if refused:
        return refused
    try:
        item_id = int(request.args.get("id", "0"))
    except ValueError:
        return fail("File not found.", 404)
    row = db.get().execute("SELECT path,fname FROM handover WHERE id=? AND team=?", (item_id, user["team"])).fetchone()
    if not row or not row["path"] or not Path(row["path"]).is_file():
        return fail("File not found.", 404)
    return send_file(row["path"], as_attachment=True, download_name=row["fname"] or "handover")


@bp.post("/s/handover/use")
@student
def s_ho_use(user):
    if user["role"] != "BA":
        return fail("Only the Analytics side marks findings as used.", 403)
    refused = closed(user)
    if refused:
        return refused
    body = request.get_json(silent=True) or {}
    try:
        item_id = int(body.get("id", 0))
    except (TypeError, ValueError):
        return fail("Unknown finding.")
    db.get().execute("UPDATE handover SET used=?, reply=? WHERE id=? AND team=?",
                     (1 if body.get("used", True) else 0, str(body.get("reply", ""))[:300], item_id, user["team"]))
    return jsonify(ok=True)


@bp.post("/s/handover/complete")
@student
def s_ho_complete(user):
    if user["role"] != "CS":
        return fail("Only the Cyber side can complete the handover.", 403)
    refused = closed(user)
    if refused:
        return refused
    if not events.handover_items(user["team"]):
        return fail("Send at least one finding first.")
    event_id = events.complete_handover(user["team"])
    return jsonify(ok=True, banner=events.banner_of(event_id) if event_id else "", event=event_id)


# ---------------------------------------------------------------- pass-by (CS only, after minute 45)
@bp.post("/s/passby")
@student
def s_passby(user):
    if user["role"] != "CS":
        return fail("Only a Cyber student can take the pass-by. Teams with no Cyber student open the findings "
                    "on the handover page once they are available, at no cost.", 403)
    refused = closed(user)
    if refused:
        return refused
    team, t = user["team"], events.team_row(user["team"])
    if t["handover_complete"]:
        return fail("The handover is already complete, so a pass-by is not needed.", 409)
    unlock_in = int(events.UNLOCK_S - events.timer()["elapsed_s"])
    if unlock_in > 0:
        return jsonify(error=f"The pass-by unlocks {settings.PASSBY_UNLOCK_MIN} minutes after the start "
                             f"(in {unlock_in // 60}:{unlock_in % 60:02d}).", unlock_in_s=unlock_in), 409
    ptype = str((request.get_json(silent=True) or {}).get("type", ""))
    if ptype not in settings.PASSBY_TYPES:
        return fail("Choose the pass-by: CTF pass-by or full cyber pass-by.")
    nxt = events.passby_stage(team)
    if ptype != nxt:
        if ptype == "full_cyber" and not t["passby_at"]:
            return fail("Take the CTF pass-by first. The full cyber pass-by opens after its wait.", 409)
        if ptype == "full_cyber" and t["passby_type"] == "ctf":
            return fail("Wait for the CTF pass-by timer to finish first.", 409)
        return fail("Your team has already used this pass-by.", 409)
    event_id = events.take_passby(team, ptype, "student:" + user["student_id"])
    if not event_id:
        return fail("Your team has already used this pass-by.", 409)
    penalties.audit("student:" + user["student_id"], team, "pass_by", None, ptype)
    return jsonify(ok=True, banner=events.banner_of(event_id), event=event_id)


@bp.post("/s/nocs_open")
@student
def s_nocs_open(user):
    """A team with no CS student opens the Cyber findings: 5-minute pause, then the findings. No marks lost."""
    refused = closed(user)
    if refused:
        return refused
    team = user["team"]
    if events.has_cs(team):
        return fail("Your team has a Cyber student: the findings come from them.", 403)
    if not events.nocs_available(team):
        t = events.team_row(team)
        return fail("Already opened: the findings appear when the timer ends." if t["nocs_marked_at"] else
                    "Not available yet: the findings open once the first Cyber team completes its handover.", 409)
    event_id = events.open_nocs(team, "student:" + user["student_id"])
    if not event_id:
        return fail("Already opened: the findings appear when the timer ends.", 409)
    penalties.audit("student:" + user["student_id"], team, "nocs_open", None, "opened")
    return jsonify(ok=True, banner=events.banner_of(event_id), event=event_id)


# ---------------------------------------------------------------- poll (ETag / 304)
def board_rows(sealed: bool) -> list[dict]:
    con = db.get()
    rows = []
    for t in con.execute("SELECT team, COUNT(*) n FROM users GROUP BY team ORDER BY lower(team)").fetchall():
        team = t["team"]
        trow = events.team_row(team)
        has_items = con.execute("SELECT 1 FROM handover WHERE team=? LIMIT 1", (team,)).fetchone()
        sub = con.execute("SELECT ts FROM submissions WHERE team=? ORDER BY id DESC LIMIT 1", (team,)).fetchone()
        rows.append({"team": team, "members": t["n"],
                     "handover": "Complete" if trow["handover_complete"] else ("In progress" if has_items else "Not started"),
                     "submitted": sub["ts"] if sub else None, "hints": len(penalties.hint_ledger(team)),
                     "lost": penalties.live_lost(team, sealed)})
    return rows


def unlocked(user) -> bool:
    """CS see other teams only after their own handover; BA once the event has started."""
    if events.timer()["state"] == "idle":
        return False
    return user["role"] == "BA" or bool(events.team_row(user["team"])["handover_complete"])


@bp.get("/s/poll")
@student
def s_poll(user):
    events.tick()
    team, con = user["team"], db.get()
    if user["role"] == "BA":
        con.execute("UPDATE handover SET seen=1 WHERE team=? AND seen=0", (team,))
    open_ = unlocked(user)
    sealed = not events.published()
    try:
        since = int(request.args.get("since", "0") or 0)
    except ValueError:
        since = 0
    if since:
        evs = con.execute("SELECT * FROM events WHERE id>? ORDER BY id LIMIT 100", (since,)).fetchall()
    else:
        evs = list(reversed(con.execute("SELECT * FROM events ORDER BY id DESC LIMIT 25").fetchall()))
    shown = [{"id": e["id"], "ts": e["ts"], "team": e["team"], "kind": e["kind"], "delta": e["delta"], "text": e["text"],
              "own": e["team"] == team, "banner": e["banner"] if e["team"] == team else ""}
             for e in evs if (e["team"] == team or open_) and not (sealed and e["kind"] in ("ai", "steps"))]
    tally, board = None, []
    if open_:
        ledger = penalties.hint_ledger(team)
        tally = [{"name": m["name"], "role": m["role"],
                  "cards": [h["card"] for h in ledger if h["student_id"] == m["student_id"]],
                  "cost": sum(h["cost"] for h in ledger if h["student_id"] == m["student_id"])}
                 for m in con.execute("SELECT student_id,name,role FROM users WHERE team=? ORDER BY role, name", (team,))]
        board = board_rows(sealed)
        if not sealed:
            final = {r["team"]: r for r in penalties.leaderboard()}
            for row in board:
                f = final.get(row["team"])
                row["final"], row["rank"] = (f["final_marks"], f["rank"]) if f else (None, None)
    sub = con.execute("SELECT id,ts,filename FROM submissions WHERE team=? ORDER BY id DESC LIMIT 1", (team,)).fetchone()
    submission = None
    if sub:
        status, detail = jobs.student_stage(team)
        submission = dict(sub) | {"status": status, "detail": detail}
    # no 'now' in the payload: it would change the ETag every second (time goes in the X-Server-Time header)
    payload = {"timer": public_timer(), "events": shown, "tally": tally, "board": board, "unlocked": open_,
               "lost": penalties.live_lost(team, sealed), "freeze": events.freeze_info(team),
               "tasks_done": events.tasks_done(team), "published": not sealed,
               "handover": events.handover_view(team), "submission": submission}
    body = json.dumps(payload, sort_keys=True, default=str)
    etag = '"' + hashlib.sha1(body.encode()).hexdigest() + '"'
    if request.headers.get("If-None-Match") == etag:
        resp = jsonify()
        resp.status_code = 304
    else:
        resp = jsonify(payload)
    resp.headers["ETag"] = etag
    resp.headers["Cache-Control"] = "no-cache, private"
    return resp


# ---------------------------------------------------------------- report and result
@bp.get("/s/report")
@student
def s_report(user):
    """Reports are for the organisers (SPEC 7.3); students only see that one exists."""
    return jsonify(ready=False, text="", note="The written report is read by the organisers.")


@bp.get("/s/result")
@student
def s_result(user):
    if not events.published():
        return jsonify(published=False)
    team = user["team"]
    row = penalties.final_row(team)
    if not row:
        return jsonify(published=True, ready=False)
    res = penalties.result_row(team)
    breakdown = json.loads(res["breakdown"])
    item_marks, item3_why = penalties.judge_items(team, res)
    items = []
    for n, maximum in settings.ITEM_MAX.items():
        parts = [p for p in breakdown if p.get("item") == n]
        shown = [{"part": p["part"], "awarded": p["awarded"], "max": p["max"], "why": p.get("why", "")} for p in parts]
        zeroed = events.team_row(team)["passby_type"] == "full_cyber" and n in settings.PASSBY_TYPES["full_cyber"]
        if n == 3 or (zeroed and item_marks.get(n, 0) == 0):                         # platform record applied
            reason = item3_why if n == 3 else "Set to 0 by the full cyber pass-by."
            shown = [{"part": p["part"], "awarded": item_marks.get(n, 0) if len(parts) == 1 else 0, "max": p["max"],
                      "why": reason} for p in parts]
        items.append({"n": n, "max": maximum, "marks": item_marks.get(n, 0), "parts": shown,
                      "name": "", "reason": "", "reviewed": False, "note": ""})
    steps = [{"n": s, "text": ""} for s in json.loads(res["steps_missed"])]
    return jsonify(published=True, ready=True, items=items, steps=steps, summary="", cross_checked=True, totals=row)


# ---------------------------------------------------------------- submit (BA only; one submission per team)
ALREADY_SUBMITTED = "Your team has already submitted its notebook. Each team submits once; ask an organiser if something went wrong."

@bp.post("/s/submit")
@student
def s_submit(user):
    if user["role"] != "BA":
        return fail("Only the Analytics side submits the notebook.", 403)
    refused = closed(user)
    if refused:
        return refused
    if events.published():
        return fail("Results have been released, so submissions are closed.", 409)
    team = user["team"]
    if not events.team_row(team)["handover_complete"]:
        return fail("Your Cyber side needs to complete the handover (or a pass-by must finish) before you submit.", 409)
    up = request.files.get("file")
    if not up or not up.filename or not up.filename.lower().endswith(".ipynb"):
        return fail("Choose a .ipynb notebook file.")
    data = up.read(settings.MAX_UPLOAD_BYTES + 1)
    if len(data) > settings.MAX_UPLOAD_BYTES:
        return fail("That notebook is over 30 MB. Clear large outputs and save it again.", 413)
    try:
        nb = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError):
        return fail("That file is not a valid notebook (it is not JSON). Save it again from Jupyter or Colab.")
    if not isinstance(nb, dict) or nb.get("nbformat") != 4 or not isinstance(nb.get("cells"), list):
        return fail("That file is not a Jupyter notebook in format 4. Save it again from Jupyter or Colab.")
    if len(nb["cells"]) > settings.MAX_CELLS:
        return fail(f"That notebook has {len(nb['cells'])} cells. The limit is {settings.MAX_CELLS}: "
                    "remove scratch cells and submit again.")
    token = str(request.form.get("token", ""))[:64] or None
    con = db.get()
    if token:
        dup = con.execute("SELECT id FROM submissions WHERE team=? AND token=?", (team, token)).fetchone()
        if dup:
            return jsonify(ok=True, duplicate=True, submission_id=dup["id"], banner="", event=None)
    if settings.ONE_SUBMISSION_PER_TEAM and con.execute("SELECT 1 FROM submissions WHERE team=?", (team,)).fetchone():
        return fail(ALREADY_SUBMITTED, 409)
    folder = settings.SUBMISSIONS / slug(team)
    path = folder / f"{uuid.uuid4().hex}.ipynb"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(path)
    except OSError:
        return fail("The server could not save your file (disk problem). Tell an organiser; nothing was lost.", 507)
    con.execute("BEGIN IMMEDIATE")
    try:
        if token and con.execute("SELECT 1 FROM submissions WHERE team=? AND token=?", (team, token)).fetchone():
            con.execute("ROLLBACK")
            path.unlink(missing_ok=True)
            return jsonify(ok=True, duplicate=True, banner="", event=None)
        if settings.ONE_SUBMISSION_PER_TEAM and con.execute("SELECT 1 FROM submissions WHERE team=?", (team,)).fetchone():
            con.execute("ROLLBACK")                                  # two teammates submitting at the same moment
            path.unlink(missing_ok=True)
            return fail(ALREADY_SUBMITTED, 409)
        cur = con.execute("INSERT INTO submissions(team,ts,filename,path,sha256,size,token) VALUES(?,?,?,?,?,?,?)",
                          (team, events.now(), Path(up.filename).name[:120], str(path),
                           hashlib.sha256(data).hexdigest(), len(data), token))
        sub_id = int(cur.lastrowid)
        jobs.enqueue(team, sub_id)
        event_id = events.emit(team, "submit", 0, "submit_public", "submit")
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        path.unlink(missing_ok=True)
        raise
    return jsonify(ok=True, duplicate=False, submission_id=sub_id, banner=events.banner_of(event_id), event=event_id)
