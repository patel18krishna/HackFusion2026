"""Job queue in SQLite (SPEC 5): latest submission wins; the worker takes jobs one at a time."""
from __future__ import annotations

import json

from app import db, events

ACTIVE = ("queued", "running")


def enqueue(team: str, submission_id: int, force: bool = False) -> int:
    """Queue a job for this submission and cancel the team's older queued/running jobs."""
    con = db.get()
    con.execute(f"UPDATE jobs SET status='cancelled', finished=?, error='A newer job replaced this one.' "
                f"WHERE team=? AND status IN {ACTIVE}", (events.now(), team))
    cur = con.execute("INSERT INTO jobs(team,submission_id,stage,status,created,force) VALUES(?,?,'queued','queued',?,?)",
                      (team, submission_id, events.now(), 1 if force else 0))
    return int(cur.lastrowid)


def latest_job(team: str):
    return db.get().execute("SELECT * FROM jobs WHERE team=? ORDER BY id DESC LIMIT 1", (team,)).fetchone()


JUDGE_DETAIL = {"verifier": ("queued", "queued"), "evaluator": ("running", "queued"),
                "checker": ("done", "running"), "reconcile": ("done", "done")}


def student_stage(team: str) -> tuple[str, str]:
    """What a student may see about processing: never a score, only a stage name (and judge states) for the animation."""
    job = latest_job(team)
    if not job:
        return "queued", ""
    if job["status"] in ("failed", "done"):
        return job["status"], ""
    if job["stage"] in JUDGE_DETAIL:
        ev, ck = JUDGE_DETAIL[job["stage"]]
        return "judging", json.dumps({"evaluator": ev, "checker": ck})
    return ("writing" if job["stage"] in ("preprocess", "writer") else "queued"), ""
