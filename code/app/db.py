"""SQLite access: WAL mode, busy_timeout, one connection per request (SPEC 5)."""
from __future__ import annotations

import sqlite3
from pathlib import Path

from flask import g

from app import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, team TEXT NOT NULL, student_id TEXT NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('CS','BA')), pw TEXT NOT NULL, UNIQUE(team, student_id));
CREATE INDEX IF NOT EXISTS users_team ON users(team);

CREATE TABLE IF NOT EXISTS teams(
  team TEXT PRIMARY KEY,
  handover_complete INTEGER NOT NULL DEFAULT 0, handover_ts REAL,
  passby_at REAL, passby_flag INTEGER, passby_by TEXT,
  freeze_until REAL, nocs_marked_at REAL,
  tasks_done TEXT NOT NULL DEFAULT '[]');

CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, team TEXT NOT NULL, kind TEXT NOT NULL,
  delta REAL NOT NULL DEFAULT 0, text TEXT NOT NULL, banner TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS events_team ON events(team, id);

CREATE TABLE IF NOT EXISTS hints(
  team TEXT NOT NULL, card TEXT NOT NULL, student_id TEXT, recorded_by TEXT NOT NULL, ts REAL NOT NULL,
  PRIMARY KEY(team, card));

CREATE TABLE IF NOT EXISTS handover(
  id INTEGER PRIMARY KEY AUTOINCREMENT, team TEXT NOT NULL, ftype TEXT NOT NULL, value TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', by_student TEXT NOT NULL DEFAULT '', ts REAL NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, reply TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '', fname TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS handover_team ON handover(team, id);

CREATE TABLE IF NOT EXISTS penalties(
  team TEXT PRIMARY KEY, ai_misuse INTEGER NOT NULL DEFAULT 0, steps_missed_override INTEGER,
  notes TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, who TEXT NOT NULL, team TEXT NOT NULL,
  field TEXT NOT NULL, old TEXT, new TEXT);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
  BEGIN SELECT RAISE(ABORT, 'audit rows cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
  BEGIN SELECT RAISE(ABORT, 'audit rows cannot be deleted'); END;

CREATE TABLE IF NOT EXISTS submissions(
  id INTEGER PRIMARY KEY AUTOINCREMENT, team TEXT NOT NULL, ts REAL NOT NULL, filename TEXT NOT NULL,
  path TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL, token TEXT,
  status TEXT NOT NULL DEFAULT 'submitted', UNIQUE(team, token));
CREATE INDEX IF NOT EXISTS submissions_team ON submissions(team, id);

CREATE TABLE IF NOT EXISTS jobs(
  id INTEGER PRIMARY KEY AUTOINCREMENT, team TEXT NOT NULL, submission_id INTEGER NOT NULL,
  stage TEXT NOT NULL DEFAULT 'queued', status TEXT NOT NULL DEFAULT 'queued',
  started REAL, finished REAL, error TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0,
  created REAL NOT NULL);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, id);
CREATE INDEX IF NOT EXISTS jobs_team ON jobs(team, id);

CREATE TABLE IF NOT EXISTS results(
  team TEXT PRIMARY KEY, submission_id INTEGER NOT NULL, judge_total REAL NOT NULL,
  item_scores TEXT NOT NULL, steps_missed TEXT NOT NULL DEFAULT '[]', breakdown TEXT NOT NULL DEFAULT '[]',
  needs_review INTEGER NOT NULL DEFAULT 0, review_reasons TEXT NOT NULL DEFAULT '[]', created REAL NOT NULL);

CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS usage(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
  stage TEXT NOT NULL, team TEXT NOT NULL DEFAULT '', tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0, est_in INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 1,
  ms INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS usage_pm ON usage(provider, model, ts);
"""
MIGRATIONS = ["ALTER TABLE jobs ADD COLUMN force INTEGER NOT NULL DEFAULT 0",
              "ALTER TABLE results ADD COLUMN meta TEXT NOT NULL DEFAULT '{}'",
              "ALTER TABLE teams ADD COLUMN passby_type TEXT",          # 'ctf' | 'full_cyber' (matrix 2026-12-13)
              "ALTER TABLE teams ADD COLUMN ctf_override TEXT"]         # NULL = automatic, 'Y' / 'N' set by Admin A


def connect(path: Path | None = None) -> sqlite3.Connection:
    path = Path(path or settings.DB_PATH)
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=5, isolation_level=None)  # autocommit; explicit BEGIN where atomic
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    return con


def init(path: Path | None = None) -> None:
    con = connect(path)
    try:
        con.executescript(SCHEMA)
        for sql in MIGRATIONS:
            try:
                con.execute(sql)
            except sqlite3.OperationalError:
                pass  # column already there
    finally:
        con.close()


def get() -> sqlite3.Connection:
    """The connection for the current request (opened on first use, closed at teardown)."""
    if "db" not in g:
        g.db = connect()
    return g.db


def close(_exc: BaseException | None = None) -> None:
    con = g.pop("db", None)
    if con is not None:
        con.close()


def kv_get(key: str, default: str | None = None) -> str | None:
    row = get().execute("SELECT v FROM kv WHERE k=?", (key,)).fetchone()
    return row["v"] if row else default


def kv_set(key: str, value: object) -> None:
    get().execute("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (key, str(value)))


def kv_del(*keys: str) -> None:
    get().executemany("DELETE FROM kv WHERE k=?", [(k,) for k in keys])
