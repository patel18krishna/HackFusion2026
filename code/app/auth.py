"""Logins, sessions, role checks, login rate limit and CSRF protection (SPEC 3.3, 8.3, 8.4)."""
from __future__ import annotations

import functools
import hmac
import threading
import time
from collections import defaultdict
from urllib.parse import urlparse

from flask import Blueprint, abort, jsonify, request, session
from werkzeug.security import check_password_hash

from app import db, settings

bp = Blueprint("auth", __name__)

_fails: dict[str, list[float]] = defaultdict(list)
_fails_lock = threading.Lock()
ADMINS = {"adminA": "A", "adminB": "B"}
LOGIN_FAILED = "That login did not work. Check it and try again."


def fail(message: str, code: int = 400):
    return jsonify(error=message), code


# ---------------------------------------------------------------- rate limit (failed logins only)
def _limited(ip: str) -> bool:
    cutoff = time.time() - 60
    with _fails_lock:
        _fails[ip] = [t for t in _fails[ip] if t > cutoff]
        return len(_fails[ip]) >= settings.LOGIN_FAILS_PER_MIN


def _record_fail(ip: str) -> None:
    with _fails_lock:
        _fails[ip].append(time.time())


def reset_rate_limits() -> None:
    with _fails_lock:
        _fails.clear()


# ---------------------------------------------------------------- CSRF: same-origin JSON/fetch requests only
def check_csrf() -> None:
    """State-changing requests must come from our own pages: custom header present, Origin (if sent) is us."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = request.headers.get("Origin") or request.headers.get("Referer")
    if origin and urlparse(origin).netloc != request.host:
        abort(403, description="Cross-site request refused.")
    if request.headers.get("X-Requested-With") != "bj":
        abort(403, description="Request refused.")


# ---------------------------------------------------------------- current user / admin
def current_user():
    uid = session.get("u")
    if not uid:
        return None
    return db.get().execute("SELECT id,team,student_id,name,role FROM users WHERE id=?", (uid,)).fetchone()


def current_admin() -> str | None:
    who = session.get("admin")
    return who if who in ("A", "B") else None


def student(fn):
    """Route needs a signed-in student; passes the user row as the first argument."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        user = current_user()
        if not user:
            return fail("Please sign in.", 401)
        return fn(user, *args, **kwargs)
    return wrapper


def admin(fn):
    """Route needs Admin A or Admin B; passes 'A' or 'B' as the first argument."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        who = current_admin()
        if not who:
            return fail("Admin sign-in needed.", 401 if not current_user() else 403)
        return fn(who, *args, **kwargs)
    return wrapper


def admin_name(who: str) -> str:
    return "adminA" if who == "A" else "adminB"


# ---------------------------------------------------------------- student login
@bp.post("/s/login")
def s_login():
    ip = request.remote_addr or "?"
    if _limited(ip):
        return fail("Too many tries. Wait a minute or ask a volunteer.", 429)
    body = request.get_json(silent=True) or {}
    team, sid = str(body.get("team", "")).strip(), str(body.get("student_id", "")).strip()
    pw = str(body.get("password", ""))
    if not team or not sid or not pw:
        return fail("Fill in your team, user ID and password.", 400)
    if len(pw) > 200 or len(sid) > 60 or len(team) > 60:
        _record_fail(ip)
        return fail(LOGIN_FAILED, 401)
    row = db.get().execute("SELECT id, pw FROM users WHERE lower(team)=lower(?) AND lower(student_id)=lower(?)",
                           (team, sid)).fetchone()
    if not row or not check_password_hash(row["pw"], pw):
        _record_fail(ip)
        return fail(LOGIN_FAILED, 401)
    session.clear()
    session.permanent = True
    session["u"] = row["id"]
    return jsonify(ok=True)


@bp.post("/s/logout")
def s_logout():
    session.clear()
    return jsonify(ok=True)


# ---------------------------------------------------------------- admin login (two logins, SPEC 3.3)
@bp.post("/admin/login")
def admin_login():
    ip = request.remote_addr or "?"
    if _limited(ip):
        return fail("Too many tries. Wait a minute.", 429)
    body = request.get_json(silent=True) or {}
    which = ADMINS.get(str(body.get("user", "")).strip())
    expected = settings.admin_password(which) if which else ""
    if not which or not expected:
        _record_fail(ip)
        return fail(LOGIN_FAILED if which else "Choose adminA or adminB.", 401)
    if not hmac.compare_digest(str(body.get("password", "")).encode(), expected.encode()):
        _record_fail(ip)
        return fail(LOGIN_FAILED, 401)
    session.clear()
    session.permanent = True
    session["admin"] = which
    return jsonify(ok=True, admin=admin_name(which), full=which == "A")


@bp.post("/admin/logout")
def admin_logout():
    session.clear()
    return jsonify(ok=True)


@bp.get("/admin/me")
def admin_me():
    who = current_admin()
    return jsonify(admin=admin_name(who) if who else None, full=who == "A")
