"""Hint costs, live deductions, audit trail and final marks (SPEC 4). Constants come from app.settings only."""
from __future__ import annotations

import csv
import io
import json

from app import db, events, settings

HINT_CARDS_CSV = settings.CONFIG / "hints.csv"
FINAL_FIELDS = ["rank", "team", "judge_total", "item3_ctf", "passby_type", "hint_cards", "hint_penalty", "pass_by_penalty",
                "ai_misuse_penalty", "steps_missed", "steps_penalty", "final_raw", "final_marks", "negative",
                "item6_for_ties", "notes"]


def load_cards() -> dict[str, dict]:
    """card id -> {card, role, title, text} from config/hints.csv."""
    with HINT_CARDS_CSV.open(newline="", encoding="utf-8-sig") as fh:
        return {r["card"].strip().upper(): {"card": r["card"].strip().upper(), "role": r["role"].strip().upper(),
                                            "title": r["title"].strip(), "text": r["text"].strip()}
                for r in csv.DictReader(fh) if (r.get("card") or "").strip()}


def card_cost(role: str, team_has_cs: bool) -> float:
    if role == "CS":
        return settings.HINT_COST_CS
    return settings.HINT_COST_BA_WITH_CS if team_has_cs else settings.HINT_COST_BA_NO_CS


def hint_ledger(team: str) -> list[dict]:
    """Cards taken by a team, each with the cost used (computed from the current team composition)."""
    cards, cs = load_cards(), events.has_cs(team)
    rows = db.get().execute("SELECT card, student_id, recorded_by, ts FROM hints WHERE team=? ORDER BY ts", (team,))
    return [{"card": r["card"], "role": cards[r["card"]]["role"], "student_id": r["student_id"],
             "recorded_by": r["recorded_by"], "ts": r["ts"], "cost": card_cost(cards[r["card"]]["role"], cs)}
            for r in rows if r["card"] in cards]


def penalty_row(team: str):
    con = db.get()
    con.execute("INSERT OR IGNORE INTO penalties(team) VALUES(?)", (team,))
    return con.execute("SELECT * FROM penalties WHERE team=?", (team,)).fetchone()


def audit(who: str, team: str, field: str, old: object, new: object) -> None:
    db.get().execute("INSERT INTO audit(ts,who,team,field,old,new) VALUES(?,?,?,?,?,?)",
                     (events.now(), who, team, field, None if old is None else str(old),
                      None if new is None else str(new)))


def result_row(team: str):
    return db.get().execute("SELECT * FROM results WHERE team=?", (team,)).fetchone()


def live_lost(team: str, sealed: bool) -> float:
    """Marks lost so far. Sealed (before release): only hints and pass-by, as students see them."""
    lost = sum(h["cost"] for h in hint_ledger(team))
    if events.team_row(team)["passby_at"]:
        lost += settings.PASS_BY_COST
    if sealed:
        return lost
    fin = final_row(team)
    if fin:
        return fin["judge_total"] - fin["final_raw"]
    pen = penalty_row(team)
    lost += settings.AI_MISUSE_COST if pen["ai_misuse"] else 0
    lost += settings.STEP_COST * (pen["steps_missed_override"] or 0)
    return lost


def judge_items(team: str, res) -> tuple[dict[int, float], str]:
    """The judge's item marks with the platform records applied (matrix 2026-12-13):
    item 3 from ctf_cleared (an admin override of item 3 still wins); a full cyber pass-by sets items 1, 2, 3, 4 to 0."""
    items = {int(k): float(v) for k, v in json.loads(res["item_scores"]).items()}
    meta = json.loads(res["meta"] or "{}") if "meta" in res.keys() else {}
    overrides = {int(k) for k in (meta.get("overrides") or {})}
    marks, why = events.ctf_cleared(team)
    if 3 not in overrides:
        items[3] = float(marks)
    t = events.team_row(team)
    if t["passby_at"]:
        for i in settings.PASSBY_TYPES.get(t["passby_type"] or "ctf", [3]):
            if i not in overrides:
                items[i] = 0.0
    return items, why


def final_row(team: str) -> dict | None:
    """Final marks for one team, or None if it has no judge result yet.
    FINAL = judge score - hint costs - 10 (pass-by) - 30 (AI misuse) - 2 x steps missed."""
    res = result_row(team)
    if not res:
        return None
    items, item3_why = judge_items(team, res)
    judge_total = round(sum(items.values()), 2)
    pen, t = penalty_row(team), events.team_row(team)
    hints = hint_ledger(team)
    judge_steps = len(json.loads(res["steps_missed"]))
    steps = pen["steps_missed_override"] if pen["steps_missed_override"] is not None else judge_steps
    hint_pen = sum(h["cost"] for h in hints)
    passby_pen = settings.PASS_BY_COST if t["passby_at"] else 0
    ai_pen = settings.AI_MISUSE_COST if pen["ai_misuse"] else 0
    raw = judge_total - hint_pen - passby_pen - ai_pen - steps * settings.STEP_COST
    return {"team": team, "judge_total": judge_total, "report_total": res["judge_total"], "item3_ctf": items.get(3, 0.0),
            "item3_why": item3_why, "passby_type": t["passby_type"] or "",
            "hint_cards": ";".join(f"{h['card']}({h['cost']:g})" for h in hints), "hint_penalty": hint_pen,
            "pass_by_penalty": passby_pen, "ai_misuse_penalty": ai_pen, "steps_missed": steps,
            "steps_penalty": steps * settings.STEP_COST, "final_raw": round(raw, 2),
            "final_marks": round(max(raw, 0.0), 2), "negative": "YES" if raw < 0 else "",
            "item6_for_ties": items.get(6, 0.0), "items": {str(k): v for k, v in sorted(items.items())}, "notes": pen["notes"]}


def leaderboard() -> list[dict]:
    teams = [r["team"] for r in db.get().execute("SELECT team FROM results")]
    rows = [r for r in (final_row(t) for t in teams) if r]
    rows.sort(key=lambda r: (-r["final_raw"], -r["item6_for_ties"], r["team"].lower()))
    for rank, row in enumerate(rows, 1):
        row["rank"] = rank
    return rows


def final_csv() -> str:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=FINAL_FIELDS, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(leaderboard())
    return buf.getvalue()
