"""Event clock, live ledger, team state, pass-by, freeze and the pass-by pack (SPEC 3.1, 3.2)."""
from __future__ import annotations

import json
import random
import time

from app import db, settings

FREEZE_S = settings.PASSBY_FREEZE_MIN * 60
UNLOCK_S = settings.PASSBY_UNLOCK_MIN * 60


# ---------------------------------------------------------------- clock
def now() -> float:
    """Wall time; in test mode shifted by the time-travel offset so tests never wait for real minutes."""
    if settings.TESTING:
        return time.time() + float(db.kv_get("test_clock_offset", "0") or 0)
    return time.time()


def timer() -> dict:
    """Event clock state. Paused time does not count towards the event clock."""
    start, minutes = db.kv_get("start"), int(float(db.kv_get("minutes", str(settings.EVENT_MINUTES_DEFAULT))))
    if not start:
        return {"state": "idle", "remaining_s": minutes * 60, "elapsed_s": 0, "minutes": minutes}
    paused_at, paused_total = db.kv_get("paused_at"), float(db.kv_get("paused_total", "0"))
    end = float(paused_at) if paused_at else now()
    elapsed = max(0.0, end - float(start) - paused_total)
    remaining = int(minutes * 60 - elapsed)
    if db.kv_get("stopped") or remaining <= 0:
        state = "over"
    else:
        state = "paused" if paused_at else "running"
    origin = float(start) + paused_total  # event-clock zero in wall time (stable while running)
    return {"state": state, "remaining_s": max(remaining, 0), "elapsed_s": int(elapsed), "minutes": minutes,
            "ends_at": origin + minutes * 60, "passby_unlock_at": origin + UNLOCK_S}


def start_event(minutes: int) -> None:
    db.kv_set("minutes", minutes)
    db.kv_set("start", now())
    db.kv_set("paused_total", 0)
    db.kv_set("locked", 1)
    db.kv_del("stopped", "paused_at")


def pause() -> None:
    if timer()["state"] == "running":
        db.kv_set("paused_at", now())


def resume() -> None:
    paused_at = db.kv_get("paused_at")
    if paused_at:
        gap = now() - float(paused_at)
        db.kv_set("paused_total", float(db.kv_get("paused_total", "0")) + gap)
        # a pause must not eat a pass-by / no-CS wait: waits still running at the pause move on by its length
        db.get().execute("UPDATE teams SET freeze_until = freeze_until + ? WHERE freeze_until > ?", (gap, float(paused_at)))
        db.kv_del("paused_at")


def clock_now() -> float:
    """Time as the waits see it: it stands still while the event is paused."""
    paused_at = db.kv_get("paused_at")
    return float(paused_at) if paused_at else now()


def locked() -> bool:
    """Team composition is locked once the event has started."""
    return db.kv_get("locked") == "1"


def published() -> bool:
    return db.kv_get("published") == "1"


# ---------------------------------------------------------------- ledger
def _messages() -> dict:
    return json.loads((settings.CONFIG / "messages.json").read_text(encoding="utf-8"))


def emit(team: str, kind: str, delta: float, public_kind: str, banner_kind: str, cost: float = 0) -> int:
    bank = _messages()
    text = random.choice(bank[public_kind]).format(team=team)
    banner = random.choice(bank[banner_kind]).format(cost=f"{cost:g}", team=team)
    cur = db.get().execute("INSERT INTO events(ts,team,kind,delta,text,banner) VALUES(?,?,?,?,?,?)",
                           (now(), team, kind, delta, text, banner))
    return int(cur.lastrowid)


def banner_of(event_id: int) -> str:
    row = db.get().execute("SELECT banner FROM events WHERE id=?", (event_id,)).fetchone()
    return row["banner"] if row else ""


# ---------------------------------------------------------------- team state
def team_row(team: str):
    con = db.get()
    con.execute("INSERT OR IGNORE INTO teams(team) VALUES(?)", (team,))
    return con.execute("SELECT * FROM teams WHERE team=?", (team,)).fetchone()


def has_cs(team: str) -> bool:
    return db.get().execute("SELECT 1 FROM users WHERE team=? AND role='CS'", (team,)).fetchone() is not None


def handover_items(team: str) -> list[dict]:
    con = db.get()
    names = {r["student_id"]: r["name"] for r in con.execute("SELECT student_id,name FROM users WHERE team=?", (team,))}
    return [{"id": r["id"], "ftype": r["ftype"], "value": r["value"], "note": r["note"],
             "by": names.get(r["by_student"], "") or "Organisers", "ts": r["ts"], "seen": bool(r["seen"]),
             "used": bool(r["used"]), "reply": r["reply"], "file": bool(r["path"]), "fname": r["fname"]}
            for r in con.execute("SELECT * FROM handover WHERE team=? ORDER BY id", (team,))]


def handover_view(team: str) -> dict:
    t, clock = team_row(team), timer()
    cs = has_cs(team)
    return {"items": handover_items(team), "complete": bool(t["handover_complete"]), "no_cyber": not cs,
            "passby_at": t["passby_at"], "passby_type": t["passby_type"], "freeze_until": t["freeze_until"],
            "passby_next": passby_stage(team), "passby_unlock_at": clock.get("passby_unlock_at"),
            "passby_open": clock["elapsed_s"] >= UNLOCK_S, "passby_unlock_min": settings.PASSBY_UNLOCK_MIN,
            "passby_cost": settings.PASS_BY_COST, "freeze_min": settings.PASSBY_FREEZE_MIN,
            "nocs_available": False if cs else nocs_available(team), "nocs_opened_at": None if cs else t["nocs_marked_at"]}


def complete_handover(team: str) -> int | None:
    """Mark the handover complete once. Returns the ledger event id, or None if it was already complete."""
    cur = db.get().execute("UPDATE teams SET handover_complete=1, handover_ts=? WHERE team=? AND handover_complete=0",
                           (now(), team))
    if not cur.rowcount:
        return None
    return emit(team, "handover", 0, "handover_done_public", "handover_done")


# ---------------------------------------------------------------- pass-by and freeze
def passby_pack() -> list[tuple[str, str, str]]:
    out = []
    for line in (settings.CONFIG / "passby_pack.txt").read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.lstrip().startswith("#"):
            parts = [p.strip() for p in line.split("|")]
            if len(parts) >= 2:
                out.append((parts[0][:60], parts[1], parts[2] if len(parts) > 2 else ""))
    return out


def grant_pack(team: str) -> None:
    con = db.get()
    con.execute("BEGIN IMMEDIATE")
    try:
        if team_row(team)["handover_complete"]:
            con.execute("COMMIT")
            return
        for ftype, value, note in passby_pack():
            con.execute("INSERT INTO handover(team,ftype,value,note,by_student,ts) VALUES(?,?,?,?,?,?)",
                        (team, ftype, value, note or "From the organisers (pass-by)", "", now()))
        complete_handover(team)
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise


def cyber_gate() -> float | None:
    """When the first team with a CS student completed its handover (owner, 2026-12-14). A full cyber pass-by pack
    completes a handover too; a CTF pass-by alone does not."""
    times = [r["handover_ts"] for r in db.get().execute("SELECT team, handover_ts FROM teams WHERE handover_complete=1")
             if r["handover_ts"] and has_cs(r["team"])]
    return min(times) if times else None


def passby_stage(team: str) -> str:
    """What the CS student can do next: 'ctf' (stage 1), 'full_cyber' (stage 2), or '' (nothing)."""
    t = team_row(team)
    if not has_cs(team) or t["handover_complete"]:
        return ""
    if not t["passby_at"]:
        return "ctf"
    if t["passby_type"] == "ctf" and (t["freeze_until"] or 0) <= clock_now():
        return "full_cyber"
    return ""


def take_passby(team: str, ptype: str, by: str) -> int | None:
    """Two-stage pass-by (CS teams only, owner 2026-12-14).
    'ctf'        stage 1: costs PASS_BY_COST, starts the freeze; the organisers email the CTF files.
    'full_cyber' stage 2, only after stage 1 and its wait: no extra marks, a new freeze, then the pass-by pack.
    Returns the ledger event id, or None if this step is not open for the team."""
    if ptype not in settings.PASSBY_TYPES or passby_stage(team) != ptype:
        return None
    t, con = now(), db.get()
    if ptype == "ctf":
        cur = con.execute("UPDATE teams SET passby_at=?, passby_type='ctf', passby_by=?, freeze_until=? "
                          "WHERE team=? AND passby_at IS NULL AND handover_complete=0", (t, by, t + FREEZE_S, team))
        if not cur.rowcount:
            return None
        return emit(team, "passby", -settings.PASS_BY_COST, "passby_public", "passby", settings.PASS_BY_COST)
    cur = con.execute("UPDATE teams SET passby_type='full_cyber', passby_by=passby_by || ' + ' || ?, freeze_until=? "
                      "WHERE team=? AND passby_type='ctf' AND handover_complete=0", (by, t + FREEZE_S, team))
    if not cur.rowcount:
        return None
    return emit(team, "passby_full", 0, "passby_full_public", "passby_full")


def nocs_available(team: str) -> bool:
    """A team with no CS student can open the Cyber findings once the first CS team has completed its handover."""
    t = team_row(team)
    return not has_cs(team) and not t["handover_complete"] and not t["nocs_marked_at"] and cyber_gate() is not None


def open_nocs(team: str, by: str) -> int | None:
    """No-CS team opens the findings: freeze for PASSBY_FREEZE_MIN, then the pack. No marks lost."""
    if not nocs_available(team):
        return None
    t = now()
    cur = db.get().execute("UPDATE teams SET nocs_marked_at=?, freeze_until=?, passby_by=? "
                           "WHERE team=? AND nocs_marked_at IS NULL AND handover_complete=0", (t, t + FREEZE_S, by, team))
    if not cur.rowcount:
        return None
    return emit(team, "nocs_open", 0, "nocs_open_public", "nocs_open")


def tick() -> None:
    """Release the pass-by pack when a wait ends: after a full cyber pass-by, or after a no-CS team opened the findings.
    A CTF pass-by releases nothing here (the organisers email the CTF files)."""
    con = db.get()
    for r in con.execute("SELECT team FROM teams WHERE (passby_type='full_cyber' OR nocs_marked_at IS NOT NULL) "
                         "AND freeze_until<=? AND handover_complete=0", (clock_now(),)).fetchall():
        grant_pack(r["team"])


def ctf_cleared(team: str) -> tuple[float, str]:
    """Item 3 from the platform record (matrix 2026-12-13). Returns (marks, why)."""
    t = team_row(team)
    if not has_cs(team):
        return settings.CTF_CLEARED_MARKS, "Team with no CS student: item 3 given automatically."
    if t["passby_at"]:
        return 0, f"{'CTF' if t['passby_type'] == 'ctf' else 'Full cyber'} pass-by taken."
    if t["ctf_override"] in ("Y", "N"):
        return (settings.CTF_CLEARED_MARKS, "CTF cleared (set by an admin).") if t["ctf_override"] == "Y" \
            else (0, "CTF not cleared (set by an admin).")
    if t["handover_complete"]:
        return settings.CTF_CLEARED_MARKS, "CTF cleared: the CS student completed the handover."
    return 0, "CTF not cleared."


def freeze_info(team: str) -> dict | None:
    t = team_row(team)
    if t["freeze_until"] is None:
        return None
    left = t["freeze_until"] - clock_now()
    if left <= 0:
        return None
    return {"state": "frozen", "until": t["freeze_until"], "total_s": FREEZE_S}


def is_frozen(team: str) -> bool:
    info = freeze_info(team)
    return bool(info and info["state"] == "frozen")


def tasks_done(team: str) -> list[str]:
    return json.loads(team_row(team)["tasks_done"])


def set_tasks_done(team: str, done: list[str]) -> None:
    db.get().execute("UPDATE teams SET tasks_done=? WHERE team=?", (json.dumps(done), team))
