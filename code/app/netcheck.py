"""Network check for event morning (SPEC 10): LAN IP, port, firewall rule, Wi-Fi profile, provider reachability.
Used by check_network.py and the admin "Network check" button. Never sends or prints a key (only whether one is set)."""
from __future__ import annotations

import json
import os
import socket
import subprocess
from urllib.parse import urlparse

import psutil
import requests

from app import settings

RULE_NAME = "ShopNova Lab (TCP 5000)"
SKIP = ("loopback", "vethernet", "wsl", "virtualbox", "vmware", "hyper-v", "bluetooth", "local area connection*", "docker")


def adapters() -> list[dict]:
    """Up adapters with a usable IPv4 address, Wi-Fi first. Hotspot / virtual adapters are listed but marked."""
    stats = psutil.net_if_stats()
    out = []
    for name, addrs in psutil.net_if_addrs().items():
        st = stats.get(name)
        for a in addrs:
            if a.family == socket.AF_INET and not a.address.startswith(("127.", "169.254.")) and st and st.isup:
                low = name.lower()
                out.append({"name": name, "ip": a.address, "wifi": "wi-fi" in low or "wlan" in low or "wireless" in low,
                            "virtual": any(s.rstrip("*") in low for s in SKIP)})
    return sorted(out, key=lambda d: (d["virtual"], not d["wifi"], d["name"]))


def lan_ips() -> list[str]:
    good = [a["ip"] for a in adapters() if not a["virtual"]]
    return good or [a["ip"] for a in adapters()]


def student_urls(port: int | None = None) -> list[str]:
    return [f"http://{ip}:{port or settings.PORT}/" for ip in lan_ips()]


def port_listening(port: int, host: str = "127.0.0.1") -> bool:
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def _ps(cmd: str) -> str:
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", cmd], capture_output=True,
                           text=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return r.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def firewall(port: int) -> dict:
    """Is there an enabled inbound allow rule for this port on the Private profile? Read-only."""
    out = _ps("Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow -ErrorAction SilentlyContinue | "
              "Where-Object { $_.Profile -match 'Private|Any' } | ForEach-Object { $f = $_ | Get-NetFirewallPortFilter; "
              f"if ($f.LocalPort -contains '{port}') {{ $_.DisplayName }} }}")
    names = [n for n in out.splitlines() if n.strip()]
    py = _ps("Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { $_.Program -like '*shopnova_v2*python.exe' } | "
             "Get-NetFirewallRule | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' } | "
             "ForEach-Object { $_.DisplayName + ' [' + $_.Profile + ']' }")
    return {"port_rules": names, "python_rules": [n for n in py.splitlines() if n.strip()],
            "ok": bool(names or py.strip()),
            "add_command": f'New-NetFirewallRule -DisplayName "{RULE_NAME}" -Direction Inbound -Protocol TCP '
                           f'-LocalPort {port} -Action Allow -Profile Private'}


def wifi_profile() -> list[dict]:
    out = _ps("Get-NetConnectionProfile | Select-Object Name, InterfaceAlias, NetworkCategory | ConvertTo-Json -Compress")
    try:
        data = json.loads(out) if out else []
    except ValueError:
        return []
    data = data if isinstance(data, list) else [data]
    cat = {0: "Public", 1: "Private", 2: "DomainAuthenticated"}
    return [{"network": d.get("Name"), "adapter": d.get("InterfaceAlias"),
             "category": cat.get(d.get("NetworkCategory"), d.get("NetworkCategory"))} for d in data]


def providers() -> list[dict]:
    """Can the laptop reach each provider host (HTTPS, no key sent)? Is a key set in .env (yes/no only)?"""
    cfg = json.loads((settings.CONFIG / "providers.json").read_text(encoding="utf-8"))
    out = []
    for name, p in cfg.items():
        if name.startswith("_") or not isinstance(p, dict) or "base_url" not in p:
            continue
        host = urlparse(p["base_url"]).netloc
        try:
            requests.head(f"https://{host}/", timeout=5)
            reach = True
        except requests.RequestException:
            reach = False
        out.append({"provider": name, "host": host, "reachable": reach, "key_set": bool(os.environ.get(p.get("key_env", ""), "").strip())})
    return out


def check(port: int | None = None) -> dict:
    port = port or settings.PORT
    ips = lan_ips()
    fw, prof = firewall(port), wifi_profile()
    advice = []
    if not ips:
        advice.append("No network address: connect the laptop to the Wi-Fi first.")
    if not port_listening(port):
        advice.append(f"Nothing is listening on port {port}: run python start.py.")
    if any(p["category"] == "Public" for p in prof):
        advice.append("The Wi-Fi is marked Public. Windows blocks students on Public networks: Settings > Network & internet > "
                      "Wi-Fi > this network > Network profile type: Private.")
    if not fw["ok"]:
        advice.append("No firewall rule lets students in. Either click Allow (Private networks) on the Windows pop-up when the "
                      "app starts, or run in an administrator PowerShell: " + fw["add_command"])
    advice.append("Then open the student URL on a phone connected to the same Wi-Fi. If it does not load, the network blocks "
                  "device-to-device traffic: use the fallbacks in README.md (phone hotspot, travel router, college IT).")
    return {"lan_ips": ips, "adapters": adapters(), "port": port, "listening": port_listening(port), "firewall": fw,
            "wifi": prof, "providers": providers(), "student_urls": student_urls(port),
            "admin_url": f"http://127.0.0.1:{port}/admin", "advice": advice}
