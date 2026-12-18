"""Ad Factory: local dashboard over the outputs/<BATCH> pipeline (gen -> render -> publish to here.now -> notes).

Run:  py -3.13 tools/factory/server.py        then open http://127.0.0.1:8790
Stdlib only. Long jobs run as subprocesses; logs in outputs/<BATCH>/_factory/<job>.log.
"""
import json, os, re, subprocess, sys, threading, time, uuid
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

R = Path(__file__).resolve().parents[2]
OUT = R / "outputs"
sys.path.insert(0, str(R / "scripts"))
ReviewHandler = __import__("importlib").import_module("serve-review").ReviewHandler  # byte-range static server

ENV = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV")}
for line in (R / ".env").read_text().splitlines():
    if "=" in line and not line.lstrip().startswith("#"):
        k, v = line.split("=", 1); ENV.setdefault(k.strip(), v.strip())
FF6 = Path.home() / ".local/ff6"
ENV.setdefault("FFMPEG", str(next(FF6.rglob("ffmpeg.exe"), "ffmpeg")))
ENV.setdefault("FFPROBE", str(next(FF6.rglob("ffprobe.exe"), "ffprobe")))
PUBLISH = Path.home() / ".agents/skills/here-now/scripts/publish.sh"

JOBS, LOCK = {}, threading.Lock()  # ponytail: in-memory job table, lost on restart (logs survive on disk)


# ── board ──────────────────────────────────────────────────────────────────────
def batches():
    return sorted(p.parent.name for p in OUT.glob("*/ads.json"))


def ads_of(b):
    D = OUT / b
    ads = json.loads((D / "ads.json").read_text())
    links = json.loads((D / "review_links.json").read_text()) if (D / "review_links.json").exists() else {}
    rows = []
    for ad, a in ads.items():
        rows.append(dict(id=ad, title=a.get("name", ad), video=_rel(D / ad / f"{a['name']}.mp4"), kind="talking-head",
                         segs=len(a.get("segs", [])), broll=len(a.get("broll", [])), links=links.get(ad, [])))
    if (D / "ad3d.json").exists():
        vids = sorted((D / "D3").glob("*.mp4"), key=lambda p: p.stat().st_mtime)
        rows.append(dict(id="D3", title="3D animation", video=_rel(vids[-1]) if vids else None, kind="3d",
                         segs=len(json.loads((D / "ad3d.json").read_text())), broll=0, links=links.get("D3", [])))
    for r in rows:
        r["running"] = [j["action"] for j in JOBS.values() if j["batch"] == b and j["ad"] in (r["id"], "*") and j["status"] == "running"]
    return rows


def _rel(p):
    return str(p.relative_to(OUT)).replace("\\", "/") if p and Path(p).exists() else None


# ── notes (here.now) ───────────────────────────────────────────────────────────
NOTE = re.compile(r"^(rec_\w+)\s+\[(v\d+)\]\s+([\d.]+)s\s+f\d+\s+(\w+)\s+(.*)$")


def parse_notes(text):
    out, cur = [], None
    for line in text.splitlines():
        m = NOTE.match(line.strip())
        if m:
            cur = dict(id=m[1], version=m[2], t=float(m[3]), status=m[4], author=m[5], text=""); out.append(cur)
        elif cur is not None and line.strip():
            cur["text"] = (cur["text"] + "\n" + line.strip()).strip()
    return out


def notes(url):
    slug = urlparse(url).netloc.split(".")[0]
    r = subprocess.run(["node", ".claude/skills/video-review-canvas/scripts/read-notes.mjs", slug], cwd=R,
                       capture_output=True, text=True, timeout=60)
    return parse_notes(r.stdout)


# ── jobs ───────────────────────────────────────────────────────────────────────
def py(*a):
    return ["py", "-3.13", "-u", *map(str, a)]


def commands(b, ad, action):
    D = OUT / b
    if action == "generate":
        env = {"ONLY": ad} if ad != "*" else {}
        script = D / ("gen_d3v2.py" if ad == "D3" else "gen_liver.py")
        return [(py(script) if ad == "D3" else py(script, "frames", "clips"), env)]
    if action == "render":
        return [(py(D / "edit_d3v2.py") if ad == "D3" else py(D / "edit_liver.py", ad), {})]
    if action == "publish":
        return [(py(Path(__file__).with_name("publish.py"), b, ad), {})]
    raise ValueError(action)


def start(b, ad, action):
    with LOCK:
        busy = [j for j in JOBS.values() if j["batch"] == b and j["status"] == "running" and j["action"] == "generate"]
        if action == "generate" and busy:  # one generator per batch: they share state.json
            raise RuntimeError("a generate job is already running for this batch")
        jid = uuid.uuid4().hex[:8]
        logd = OUT / b / "_factory"; logd.mkdir(exist_ok=True)
        JOBS[jid] = dict(id=jid, batch=b, ad=ad, action=action, status="running", log=str(logd / f"{jid}.log"), started=time.time())
    threading.Thread(target=_run, args=(jid, commands(b, ad, action)), daemon=True).start()
    return jid


def _run(jid, cmds):
    j = JOBS[jid]
    with open(j["log"], "w", encoding="utf-8") as log:
        for cmd, extra in cmds:
            p = subprocess.run(cmd, cwd=OUT / j["batch"], env={**ENV, **extra}, stdout=log, stderr=subprocess.STDOUT)
            if p.returncode:
                j["status"] = f"failed ({p.returncode})"; return
    j["status"] = "done"


def tail(path, n=4000):
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")[-n:]
    except OSError:
        return ""


# ── intake: script -> speaker lines ("Smart split") ────────────────────────────
SPK = re.compile(r"^\s*(P\d+|[A-Z][\w ]{0,30}?)\s*(\(([^)]*)\))?\s*[:\-–]\s*(.+)$")


LABEL = re.compile(r"^\s*\*{0,2}\s*(hook\s*(\d+)|cta|body)?\s*[-–—]?\s*(voice\s*-?over|vo)?\s*\*{0,2}\s*:\s*\*{0,2}\s*", re.I)


# bold role tags: '**Hook 1, Host:** text', '**Contestant:** text', '**CTA, Host:** text', '**On-screen options:**'
TAG = re.compile(r"^\s*\*\*\s*(?:(hook\s*(\d+)|cta)\s*[,\-–—]?\s*)?([^*:]{0,40}?)\s*:\s*\*\*\s*(.*)$", re.I)
VO = re.compile(r"(?i)voice\s*-?over|vo")


def _tagged(text):
    """Yield (section, speaker, line) for bold-tagged scripts; on-screen blocks are skipped (not spoken). None if untagged."""
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    if not any(TAG.match(l) for l in lines): return None
    out, skip, spk, sec = [], False, "P1", "body"
    for l in lines:
        m = TAG.match(l)
        if m:
            role, txt = m[3].strip(), m[4].strip()
            if not txt:  # header like '**On-screen options:**'
                skip = bool(re.search(r"(?i)on.?screen|options|super|text", role)); continue
            skip = False
            sec = f"hook{m[2]}" if m[2] else "cta" if (m[1] or "").lower() == "cta" else "body"
            spk = "P1" if not role or VO.fullmatch(role) else role
            out.append((sec, spk, txt))
        elif skip or re.fullmatch(r"(?i)\**\s*(body|hooks?|cta)\s*\**", l):
            continue
        else:
            out.append((sec, spk, l.strip(" *")))  # continuation of the previous speaker
    return out


def parse_script(text):
    """Split a pasted script into hooks / body / cta. 'Hook 2 Voiceover:' -> hook 2; 'CTA Voiceover:' -> cta; rest -> body."""
    t = _tagged(text)
    if t is not None:
        hooks = {}
        for sec, _, l in t:
            if sec.startswith("hook"): hooks[int(sec[4:])] = (hooks.get(int(sec[4:]), "") + " " + l).strip()
        return dict(hooks=[hooks[k] for k in sorted(hooks)], body=" ".join(l for s, _, l in t if s == "body"),
                    cta=" ".join(l for s, _, l in t if s == "cta"))
    hooks, body, cta = {}, [], []
    for line in [l.strip() for l in text.splitlines() if l.strip()]:
        m = LABEL.match(line)
        tag = (m and m[1] or "").lower(); clean = (LABEL.sub("", line, count=1) if m and m.group(0).strip() else line).strip(" *")
        if not clean or re.fullmatch(r"(?i)body|hooks?|cta", clean): continue
        if tag.startswith("hook"): hooks[int(m[2])] = clean
        elif tag == "cta": cta.append(clean)
        else: body.append(clean)
    return dict(hooks=[hooks[k] for k in sorted(hooks)], body=" ".join(body), cta=" ".join(cta))


SUFFIX = re.compile(r"_\d+[A-Z]_9x16(_.*)?$")


def deliverables(name, n_hooks, editor="Jonah_JonahAI", ratio="9x16"):
    """One filename per hook: <base>_<N>A_<ratio>_<editor>. A pasted full name (already ending _1A_9x16_...) is reduced to its base."""
    base = SUFFIX.sub("", name.strip()).rstrip("_")
    return [f"{base}_{i}A_{ratio}_{editor}" for i in range(1, max(n_hooks, 1) + 1)]


def split_script(text):
    """Lines 'P3 (man 60s, garage): line' become one speaker each; plain prose splits by sentence (one speaker).
    Bold-tagged scripts ('**Hook 1, Host:**', '**Contestant:**') keep one row per turn with its section."""
    t = _tagged(text)
    if t is not None:
        return [dict(speaker=s, who="", line=l, section=sec) for sec, s, l in t]
    rows = []
    for line in [l for l in text.splitlines() if l.strip()]:
        m = SPK.match(line)
        if m and len(m[4]) > 3:
            rows.append(dict(speaker=m[1].strip(), who=(m[3] or "").strip(), line=m[4].strip()))
        else:
            for s in re.split(r"(?<=[.!?])\s+", LABEL.sub("", line.strip(), count=1).strip(" *")):
                if s: rows.append(dict(speaker="P1", who="", line=s))
    return rows


def intake(body):
    q = OUT / "_queue"; q.mkdir(exist_ok=True)
    slug = re.sub(r"[^a-z0-9]+", "-", (body.get("name") or "ad").lower()).strip("-")[:40] + "-" + time.strftime("%m%d-%H%M")
    body = {k: (v.strip().strip("`").strip() if isinstance(v, str) and k in ("name", "editor") else v) for k, v in body.items()}
    if body.get("files"): body["files"] = [f.strip().strip("`").strip() for f in body["files"]]
    item = dict(id=slug, created=time.strftime("%Y-%m-%d %H:%M"), status="queued", name=body.get("name", ""),
                product=body.get("product", ""), style_url=body.get("style_url", ""), style_file=body.get("style_file", ""), brief=body.get("brief", ""),
                script=body.get("script", ""), lines=body.get("lines") or split_script(body.get("script", "")))
    item["parts"] = parse_script(item["script"])
    item["editor"] = body.get("editor") or "Jonah_JonahAI"
    item["files"] = body.get("files") or deliverables(item["name"], len(item["parts"]["hooks"]), item["editor"])
    (q / f"{slug}.json").write_text(json.dumps(item, indent=1))
    return item


def queue():
    q = OUT / "_queue"
    return [json.loads(p.read_text()) for p in sorted(q.glob("*.json"), reverse=True)] if q.exists() else []


STYLES = OUT / "_queue" / "styles" / "index.json"


def styles():
    """Saved style references: [{id, name, file (OUT-relative) | url, created}]."""
    try:
        return json.loads(STYLES.read_text())
    except (OSError, ValueError):
        return []


def save_style(body):
    name = (body.get("name") or "").strip()[:80]
    file, url = (body.get("file") or "").strip(), (body.get("url") or "").strip()
    if not name: raise ValueError("name the style")
    if file:
        p = (OUT / file).resolve()
        if not p.is_relative_to(OUT) or not p.is_file(): raise ValueError("upload a reference first")
    elif not url: raise ValueError("upload a reference or paste a link first")
    items = [s for s in styles() if s.get("name", "").lower() != name.lower()]  # same name = replace
    item = dict(id=time.strftime("%y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4], name=name, file=file, url=url,
                created=time.strftime("%Y-%m-%d %H:%M"))
    STYLES.parent.mkdir(parents=True, exist_ok=True)
    STYLES.write_text(json.dumps([item, *items], indent=1))
    return item


def drop_style(body):
    items = styles(); keep = [s for s in items if s.get("id") != body.get("id")]
    if len(keep) == len(items): raise ValueError("no such style")
    STYLES.write_text(json.dumps(keep, indent=1))
    return dict(ok=True)


# ── http ───────────────────────────────────────────────────────────────────────
class H(ReviewHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(OUT), **k)

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if u.path == "/":
                b = Path(__file__).with_name("index.html").read_bytes()
                self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(b))); self.end_headers(); return self.wfile.write(b)
            if u.path == "/api/board":
                return self._json({b: ads_of(b) for b in batches()})
            if u.path == "/api/notes":
                return self._json(notes(q["url"]))
            if u.path == "/api/jobs":
                return self._json(sorted(({**j, "tail": tail(j["log"], 1500)} for j in JOBS.values()), key=lambda j: -j["started"]))
            if u.path == "/api/queue":
                return self._json(queue())
            if u.path == "/api/styles":
                return self._json(styles())
            if u.path == "/api/poster":  # first-second JPEG, cached next to the video
                v = (OUT / q["v"]).resolve(); assert v.is_relative_to(OUT) and v.suffix == ".mp4"
                jpg = v.with_suffix(".poster.jpg")
                if not jpg.exists() or jpg.stat().st_mtime < v.stat().st_mtime:
                    subprocess.run([ENV["FFMPEG"], "-v", "error", "-y", "-ss", "1", "-i", v, "-frames:v", "1", "-vf", "scale=360:-2", jpg], check=True)
                b = jpg.read_bytes()
                self.send_response(200); self.send_header("Content-Type", "image/jpeg"); self.send_header("Content-Length", str(len(b)))
                self.end_headers(); return self.wfile.write(b)
            if u.path.startswith("/media/"):
                self.path = u.path[len("/media"):]
                return super().do_GET()
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            return  # browser cancelled a video range request
        except Exception as e:
            return self._json({"error": str(e)}, 500)
        self.send_error(404)

    def do_POST(self):
        u = urlparse(self.path)
        if u.path == "/api/upload":  # raw body; ?name=<file name>. Saved under outputs/_queue/refs/
            name = re.sub(r"[^\w.\- ]+", "_", parse_qs(u.query).get("name", ["ref.mp4"])[0])[-80:]
            if Path(name).suffix.lower() not in (".mp4", ".mov", ".webm", ".m4v", ".jpg", ".jpeg", ".png"):
                return self._json({"error": "upload a video (.mp4/.mov/.webm) or image"}, 400)
            n = int(self.headers.get("Content-Length") or 0)
            if n > 1_000_000_000:
                return self._json({"error": "file over 1 GB"}, 413)
            d = OUT / "_queue" / "refs"; d.mkdir(parents=True, exist_ok=True)
            f = d / f"{time.strftime('%m%d-%H%M%S')}_{name}"
            with open(f, "wb") as out:
                left = n
                while left:
                    chunk = self.rfile.read(min(1 << 20, left))
                    if not chunk: break
                    out.write(chunk); left -= len(chunk)
            return self._json({"path": str(f.relative_to(OUT)).replace("\\", "/"), "size": f.stat().st_size})
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        try:
            if u.path == "/api/run":
                if body["batch"] not in batches(): raise ValueError("unknown batch")
                return self._json({"job": start(body["batch"], body["ad"], body["action"])})
            if u.path == "/api/split":
                return self._json(split_script(body.get("script", "")))
            if u.path == "/api/names":
                parts = parse_script(body.get("script", ""))
                return self._json(dict(parts=parts, files=deliverables(body.get("name", ""), len(parts["hooks"]), body.get("editor") or "Jonah_JonahAI")))
            if u.path == "/api/intake":
                return self._json(intake(body))
            if u.path == "/api/styles":
                return self._json(save_style(body))
            if u.path == "/api/styles/delete":
                return self._json(drop_style(body))
        except Exception as e:
            return self._json({"error": str(e)}, 400)
        self.send_error(404)


def main():
    port = int(os.environ.get("FACTORY_PORT", 8790))
    class Srv(ThreadingHTTPServer):
        allow_reuse_address = False
        def handle_error(self, request, client_address):
            if not isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
                super().handle_error(request, client_address)  # Windows SO_REUSEADDR lets a 2nd server share the port silently
        def server_bind(self):
            import socket
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            super().server_bind()
    try:
        srv = Srv(("127.0.0.1", port), H)
    except OSError:
        sys.exit(f"Ad Factory already running on http://127.0.0.1:{port}/")
    print(f"Ad Factory: http://127.0.0.1:{port}/", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
