"""Stop the ShopNova lab started by start.py. Stops only the processes start.py recorded in .shopnova\\pids.json."""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import psutil

ROOT = Path(__file__).resolve().parent
PIDS = ROOT / ".shopnova" / "pids.json"


def ours(p: psutil.Process) -> bool:
    try:
        return str(ROOT).lower() in " ".join(p.cmdline()).lower() or str(ROOT).lower() in (p.cwd() or "").lower()
    except (psutil.Error, OSError):
        return False


def main() -> int:
    if not PIDS.exists():
        print("The lab is not running (no .shopnova\\pids.json).")
        return 0
    data = json.loads(PIDS.read_text())
    PIDS.unlink(missing_ok=True)                       # also tells a running start.py to shut down
    time.sleep(4)
    stopped = []
    for name, pid in data.get("pids", {}).items():
        try:
            p = psutil.Process(pid)
        except psutil.NoSuchProcess:
            continue
        if not ours(p):
            print(f"  skipped pid {pid}: not a ShopNova process")
            continue
        p.terminate()
        try:
            p.wait(10)
        except psutil.TimeoutExpired:
            p.kill()
        stopped.append(name)
    print("Stopped:", ", ".join(stopped) if stopped else "everything had already stopped.", " Data is kept in data\\event.db.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
