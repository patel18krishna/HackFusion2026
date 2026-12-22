"""Start the ShopNova lab: the web app and the judging worker, and keep them running (SPEC 11).

    python start.py               the event (data\\event.db)
    python start.py --rehearsal   dress rehearsal: same database, but reports are written with the cheaper
                                  development model so the event model's small daily quota is kept for the event.
                                  Use "Reset event data" on the admin Event page afterwards.
    python start.py --port 5050   another port if 5000 is taken

Ctrl+C (or python stop.py) stops both. The worker is restarted automatically if it dies; so is the web app.
"""
from __future__ import annotations

import argparse
import json
import os
import socket
import subprocess
import sys
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PY = ROOT / ".venv" / "Scripts" / "python.exe"
PIDS = ROOT / ".shopnova" / "pids.json"


def port_free(port: int) -> bool:
    try:                                                  # something already answering on this laptop?
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return False
    except OSError:
        pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("0.0.0.0", port))
            return True
        except OSError:
            return False


def wait_up(port: int, secs: float = 30) -> bool:
    end = time.time() + secs
    while time.time() < end:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                return True
        except OSError:
            time.sleep(0.3)
    return False


def show_urls(port: int) -> None:
    sys.path.insert(0, str(ROOT))
    from app import netcheck
    import qrcode
    urls = netcheck.student_urls(port)
    print()
    print("  Admin (this laptop):  http://127.0.0.1:%d/admin" % port)
    if not urls:
        print("  Student URL:          no network address found. Connect to the Wi-Fi, then run python check_network.py")
        return
    for u in urls:
        print("  Student URL:         ", u)
    qr = qrcode.QRCode(border=1)
    qr.add_data(urls[0])
    qr.make(fit=True)
    print("\n  Students can scan this (it is also on the admin Event page):")
    qr.print_ascii(invert=True)
    print("  If students cannot open it, run: python check_network.py")


def main() -> int:
    ap = argparse.ArgumentParser(description="Start the ShopNova lab (web app + worker).")
    ap.add_argument("--port", type=int, default=None)
    ap.add_argument("--rehearsal", action="store_true", help="use the cheaper writer model (keeps the event model's quota)")
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()

    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env")
    port = args.port or int(os.environ.get("PORT", "5000"))
    if PIDS.exists():
        try:
            old = json.loads(PIDS.read_text())
            import psutil
            if any(psutil.pid_exists(p) for p in old.get("pids", {}).values()):
                print("The lab already seems to be running (see .shopnova\\pids.json). Run python stop.py first.")
                return 1
        except (ValueError, OSError):
            pass
    if not port_free(port):
        alt = next((p for p in (5050, 5080, 8000, 8080) if port_free(p)), None)
        print(f"Port {port} is already in use by another program.")
        if alt:
            print(f"Start on another port instead:  python start.py --port {alt}")
        return 1
    if not (os.environ.get("ADMIN_A_PASSWORD", "").strip() and os.environ.get("ADMIN_B_PASSWORD", "").strip()):
        print("Warning: ADMIN_A_PASSWORD or ADMIN_B_PASSWORD is empty in .env, so that admin cannot sign in.")

    env = dict(os.environ, PORT=str(port), PYTHONUNBUFFERED="1")
    env.pop("SHOPNOVA_TEST", None)                       # never the test clock at the event
    if args.rehearsal:
        env["SHOPNOVA_REHEARSAL"] = "1"
    flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    cmds = {"web": [str(PY), "-m", "app.main"], "worker": [str(PY), "worker.py"]}
    procs: dict[str, subprocess.Popen] = {}

    def launch(name: str) -> None:
        procs[name] = subprocess.Popen(cmds[name], cwd=ROOT, env=env, creationflags=flags)
        PIDS.parent.mkdir(exist_ok=True)
        PIDS.write_text(json.dumps({"pids": {n: p.pid for n, p in procs.items()}, "port": port, "started": time.time(),
                                    "starter": os.getpid()}))

    print("Starting the ShopNova lab%s on port %d ..." % (" (REHEARSAL: cheaper writer model)" if args.rehearsal else "", port))
    launch("web")
    if not wait_up(port):
        print("The web app did not start. See logs\\app.log.")
        procs["web"].terminate()
        PIDS.unlink(missing_ok=True)
        return 1
    launch("worker")
    show_urls(port)
    if not args.no_browser:
        webbrowser.open(f"http://127.0.0.1:{port}/admin")
    print("\n  Running. Keep this window open. Ctrl+C here (or python stop.py) stops everything.\n")
    restarts = {"web": 0, "worker": 0}
    try:
        while True:
            time.sleep(3)
            if not PIDS.exists():                           # stop.py removed it: shut down
                break
            for name, p in list(procs.items()):
                if p.poll() is not None:
                    restarts[name] += 1
                    print(f"  [{time.strftime('%H:%M:%S')}] the {name} stopped (exit {p.returncode}); restarting "
                          f"(restart {restarts[name]}). Details: logs\\{'app' if name == 'web' else 'worker'}.log")
                    launch(name)
    except KeyboardInterrupt:
        print("\nStopping ...")
    finally:
        for p in procs.values():
            if p.poll() is None:
                p.terminate()
        for p in procs.values():
            try:
                p.wait(10)
            except subprocess.TimeoutExpired:
                p.kill()
        PIDS.unlink(missing_ok=True)
        print("Stopped. Queue and results are kept in data\\event.db.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
