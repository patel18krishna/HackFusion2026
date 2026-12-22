"""All configuration in one place: paths, .env values, and every mark constant (SPEC 4)."""
from __future__ import annotations

import os
import secrets
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

# --- Marks (SPEC 4). Change them here only; tests fail if they are hard-coded anywhere else. ---
HINT_COST_BA_WITH_CS = 3
HINT_COST_BA_NO_CS = 5
HINT_COST_CS = 3
PASS_BY_COST = 10
PASSBY_UNLOCK_MIN = 45
PASSBY_FREEZE_MIN = 5
AI_MISUSE_COST = 30
STEP_COST = 2
ITEM_MAX = {1: 15, 2: 10, 3: 10, 4: 5, 5: 15, 6: 20, 7: 5, 8: 10, 9: 6, 10: 4}
# Marking matrix 2026-12-13 (config/marking_config.json): item 3 is a platform record, two pass-by types.
CTF_CLEARED_MARKS = 10                 # item 3 when the CTF is cleared, or automatically for a team with no CS student
PASSBY_TYPES = {"ctf": [3], "full_cyber": [1, 2, 3, 4]}   # pass-by type -> judge items set to 0
# Pass-by is two stages (owner, 2026-12-14): 'ctf' first (PASS_BY_COST, freeze), then optionally 'full_cyber'
# (no extra marks, another freeze, then the pass-by pack). A team with no CS student opens the findings once the
# first CS team has completed its handover: freeze, then the pack. No marks lost (its BA hints cost HINT_COST_BA_NO_CS).
ONE_SUBMISSION_PER_TEAM = True

# --- Folders ---
CONFIG = ROOT / "config"
DATA = ROOT / "data"
SUBMISSIONS = ROOT / "submissions"
TEAM_FILES = ROOT / "team_files"
REPORTS = ROOT / "reports"
OUTPUTS = ROOT / "outputs"
LOGS = ROOT / "logs"
STATIC = ROOT / "static"
SECRET_FILE = ROOT / ".shopnova" / "secret"

# --- Web app ---
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "5000"))
THREADS = 24
DB_PATH = Path(os.environ.get("SHOPNOVA_DB", DATA / "event.db"))
TESTING = os.environ.get("SHOPNOVA_TEST") == "1"  # enables the test clock hook; never set for the event
EVENT_MINUTES_DEFAULT = 180

# --- Uploads (SPEC 7.2, 8.4) ---
MAX_UPLOAD_BYTES = 30 * 1024 * 1024
MAX_CELLS = 400
HANDOVER_FILE_MAX = 5 * 1024 * 1024

# --- Login rate limit (SPEC 8.3): failed attempts per IP per minute ---
LOGIN_FAILS_PER_MIN = 10


def admin_password(which: str) -> str:
    """Admin A or B password from .env ('' when not set: that admin cannot log in)."""
    return os.environ.get(f"ADMIN_{which}_PASSWORD", "").strip()


def secret_key() -> bytes:
    """Random session secret, made on first run and kept in .shopnova/secret."""
    SECRET_FILE.parent.mkdir(exist_ok=True)
    if not SECRET_FILE.exists():
        SECRET_FILE.write_text(secrets.token_hex(32), encoding="utf-8")
    return SECRET_FILE.read_text(encoding="utf-8").strip().encode()
