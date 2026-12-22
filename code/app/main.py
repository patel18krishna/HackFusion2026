"""Flask app factory and waitress entry point (SPEC 5, 8)."""
from __future__ import annotations

import gzip
import logging
import time
from datetime import timedelta
from logging.handlers import RotatingFileHandler

from flask import Flask, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException

from app import admin, auth, db, events, settings, students

log = logging.getLogger("shopnova")


def setup_logging() -> None:
    if log.handlers:
        return
    settings.LOGS.mkdir(exist_ok=True)
    handler = RotatingFileHandler(settings.LOGS / "app.log", maxBytes=2_000_000, backupCount=5, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)


def create_app() -> Flask:
    setup_logging()
    db.init()
    app = Flask(__name__, static_folder=None)
    app.config.update(
        SECRET_KEY=settings.secret_key(),
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_NAME="shopnova",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
        MAX_CONTENT_LENGTH=settings.MAX_UPLOAD_BYTES + 256 * 1024,  # multipart overhead; the file itself is checked exactly
        JSON_SORT_KEYS=False,
    )
    app.register_blueprint(auth.bp)
    app.register_blueprint(students.bp)
    app.register_blueprint(admin.bp)
    app.teardown_appcontext(db.close)

    @app.before_request
    def before():
        request._t0 = time.perf_counter()
        auth.check_csrf()

    @app.after_request
    def after(resp):
        if request.path.startswith("/s/"):
            resp.headers["X-Server-Time"] = f"{events.now():.3f}"  # clock sync for countdowns; header, not body, so ETags hold
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        if request.path.startswith("/static/"):
            resp.headers["Cache-Control"] = "public, max-age=300"
        elif "Cache-Control" not in resp.headers:
            resp.headers["Cache-Control"] = "no-store"
        if (resp.status_code == 200 and not resp.direct_passthrough and "gzip" in request.headers.get("Accept-Encoding", "")
                and resp.mimetype in ("application/json", "text/html", "text/css", "application/javascript",
                                      "text/javascript", "text/csv", "image/svg+xml")
                and "Content-Encoding" not in resp.headers):
            data = resp.get_data()
            if len(data) > 1024:
                resp.set_data(gzip.compress(data, compresslevel=5))
                resp.headers["Content-Encoding"] = "gzip"
                resp.headers["Vary"] = "Accept-Encoding"
        ms = (time.perf_counter() - getattr(request, "_t0", time.perf_counter())) * 1000
        if resp.status_code >= 400 or ms > 300:
            log.info("%s %s %s %.0fms", request.method, request.path, resp.status_code, ms)
        return resp

    @app.errorhandler(HTTPException)
    def http_error(exc: HTTPException):
        if exc.code == 413:
            return jsonify(error="That file is over 30 MB. Clear large outputs and save it again."), 413
        if exc.code == 404 and not request.path.startswith(("/s/", "/api/")):
            return exc
        return jsonify(error=exc.description if exc.code == 403 else exc.name), exc.code

    @app.errorhandler(Exception)
    def crash(exc: Exception):
        log.exception("unhandled error on %s %s", request.method, request.path)
        return jsonify(error="Something went wrong on the server. Tell an organiser; nothing was lost."), 500

    # ---------------------------------------------------------------- pages and static files
    @app.get("/")
    def student_page():
        return send_from_directory(settings.STATIC / "student", "index.html")

    @app.get("/admin")
    def admin_page():
        return send_from_directory(settings.STATIC / "admin", "index.html")

    @app.get("/static/<path:name>")
    def static_file(name: str):
        return send_from_directory(settings.STATIC, name)

    @app.get("/healthz")
    def healthz():
        return jsonify(ok=True)

    if settings.TESTING:
        @app.post("/__test/clock")
        def test_clock():
            """Test-only time travel (SHOPNOVA_TEST=1): shift the server clock by +seconds."""
            db.kv_set("test_clock_offset", float(db.kv_get("test_clock_offset", "0")) + float(request.json["advance_s"]))
            auth.reset_rate_limits()
            return jsonify(ok=True, now=events.now())

    return app


def main() -> None:
    from waitress import serve
    app = create_app()
    log.info("starting on %s:%s", settings.HOST, settings.PORT)
    print(f"ShopNova lab running on http://{settings.HOST}:{settings.PORT}/  (admin: /admin)")
    serve(app, host=settings.HOST, port=settings.PORT, threads=settings.THREADS, channel_timeout=60,
          connection_limit=200, ident="shopnova")


if __name__ == "__main__":
    main()
