#!/usr/bin/env python3
"""Put this computer on the Peakfinity Studio Ad Factory.

    py -3.13 tools/factory/go.py --name "Sam-PC"

Run from the editor repo (needs tools/factory/server.py and .env with
PEAKFINITY_STUDIO_TOKEN = a token from your Studio Account page).

Starts the factory server if it isn't running, opens a cloudflared tunnel to it
(downloads cloudflared.exe on Windows when missing), and tells Studio this
computer's name and tunnel URL, so it shows up in the Ad Factory computer
picker. Keep this window open while you work.
"""
import argparse
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FACTORY = ROOT / "tools" / "factory"
PORT = int(os.environ.get("FACTORY_PORT", "8790"))
STUDIO = os.environ.get("STUDIO_URL", "https://peakfinity-studio.onrender.com").rstrip("/")


def env_token():
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8", errors="replace").splitlines():
            if line.strip().startswith("PEAKFINITY_STUDIO_TOKEN="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return os.environ.get("PEAKFINITY_STUDIO_TOKEN", "")


def port_open(port):
    with socket.socket() as s:
        s.settimeout(0.4)
        return s.connect_ex(("127.0.0.1", port)) == 0


def find_cloudflared():
    exe = FACTORY / "bin" / ("cloudflared.exe" if os.name == "nt" else "cloudflared")
    if exe.exists():
        return exe
    found = shutil.which("cloudflared") or str(Path.home() / ".local" / "bin" / "cloudflared")
    if Path(found).exists():
        return Path(found)
    if os.name == "nt":
        exe.parent.mkdir(parents=True, exist_ok=True)
        url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
        print("Downloading cloudflared.exe ...", flush=True)
        urllib.request.urlretrieve(url, exe)
        return exe
    sys.exit("cloudflared not found - install it (macOS: brew install cloudflared)")


def announce(token, name, url):
    req = urllib.request.Request(
        f"{STUDIO}/api/factory/nodes",
        data=json.dumps({"name": name, "url": url}).encode(),
        headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", default=platform.node() or "PC", help="this computer's name in Studio")
    args = ap.parse_args()
    token = env_token()
    if not token:
        sys.exit("Add PEAKFINITY_STUDIO_TOKEN=<token from your Studio Account page> to .env first")

    if not port_open(PORT):
        print(f"Starting the factory server on :{PORT} ...", flush=True)
        env = {k: v for k, v in os.environ.items() if k not in ("VIRTUAL_ENV", "PYTHONHOME")}
        subprocess.Popen([sys.executable, "-u", str(FACTORY / "server.py")], cwd=str(ROOT), env=env)
        for _ in range(30):
            if port_open(PORT):
                break
            time.sleep(0.3)

    cf = find_cloudflared()
    proc = subprocess.Popen(
        [str(cf), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{PORT}"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
    )
    seen = None
    assert proc.stdout is not None
    for line in proc.stdout:
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
        if not m or m.group(0) == seen:
            continue
        seen = m.group(0)
        try:
            r = announce(token, args.name, seen)
            print(f"Studio sees {r['node']['name']} ({r['node']['id']}) -> {seen}", flush=True)
        except Exception as e:  # noqa: BLE001 - show the reason and keep the tunnel up
            print(f"Could not tell Studio: {e}", flush=True)


if __name__ == "__main__":
    main()
