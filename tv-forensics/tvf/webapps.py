"""Per-app storage on the flash image.

* WAM (webOS web-app engine, Chromium): Cookies, Local Storage, Session Storage
* app data directories: write activity clustered into usage sessions
* app-specific state files (Prime Video persist/, Netflix artwork cache headers)

Secrets (tokens, passwords, session ids) are redacted in every export.
"""
import csv
import datetime as _dt
import json
import os
import re
import sqlite3

from .common import event, from_epoch, iso, defang, log
from . import db8, appdefs

SRC = "flash"
SECRET_KEY = re.compile(r"token|grant|refresh|access|secret|passw|session|auth|cookie|assertion|key$|_id$|uuid|"
                        r"identifier|consent", re.I)
EPOCH_MS = (1_600_000_000_000, 2_100_000_000_000)
EPOCH_S = (1_600_000_000, 2_100_000_000)


def _redact(key, value):
    if SECRET_KEY.search(key) and len(value) > 8:
        return f"<redacted {len(value)} chars>"
    return value


def _ldb_dir(d):
    for fn in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        p = os.path.join(d, fn)
        if fn.endswith(".ldb"):
            yield from db8.read_ldb(p)
        elif fn.endswith(".log") and fn[:-4].isdigit():
            yield from db8.read_log(p)


def _decode_value(v):
    if v[:1] == b"\x00":
        return v[1:].decode("utf-16-le", "replace")
    return v[1:].decode("utf-8", "replace")


def _walk_times(obj, path=""):
    """Yield (json_path, datetime) for epoch / ISO timestamps inside a JSON value."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield from _walk_times(v, f"{path}.{k}" if path else k)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from _walk_times(v, f"{path}[{i}]")
    elif isinstance(obj, (int, float)) and not isinstance(obj, bool):
        if EPOCH_MS[0] <= obj <= EPOCH_MS[1]:
            yield path, from_epoch(obj / 1000)
        elif EPOCH_S[0] <= obj <= EPOCH_S[1] and re.search(r"time|date|stamp|at$|launch", path, re.I):
            yield path, from_epoch(obj)
    elif isinstance(obj, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z", obj):
        yield path, _dt.datetime.fromisoformat(obj.replace("Z", "+00:00"))


def wam(root, outdir, ev):
    art = {"cookies": [], "local_storage": [], "session_origins": []}
    # ---- cookies
    ck = os.path.join(root, "Cookies")
    if os.path.exists(ck):
        try:
            c = sqlite3.connect(f"file:{ck}?immutable=1", uri=True)
            hosts = {}
            for host, nm, cr, la, ex in c.execute(
                    "select host_key, name, creation_utc, last_access_utc, expires_utc from cookies"):
                conv = lambda t: from_epoch(t / 1e6 - 11644473600) if t else None
                rec = {"host": host, "name": nm, "created": iso(conv(cr)), "last_access": iso(conv(la)),
                       "expires": iso(conv(ex)), "app_id": appdefs.app_for_origin(host)}
                art["cookies"].append(rec)
                h = hosts.setdefault(host, {"first": conv(cr), "last": conv(la), "names": set()})
                h["first"] = min(h["first"], conv(cr))
                h["last"] = max(h["last"], conv(la))
                h["names"].add(nm)
            for host, h in hosts.items():
                app = appdefs.app_for_origin(host)
                ev.append(event(h["first"], SRC, "data:/var/lib/wam/Default/Cookies", "app",
                                f"{appdefs.name(app) if app else host}: first cookie set by {host} (first use)",
                                actor="user", level="notable", ts_quality="exact", app_id=app, host=host,
                                cookies=sorted(h["names"])))
                ev.append(event(h["last"], SRC, "data:/var/lib/wam/Default/Cookies", "app",
                                f"{appdefs.name(app) if app else host}: cookies last sent to {host} (last use)",
                                actor="user", level="notable", ts_quality="exact", app_id=app, host=host))
        except sqlite3.Error as e:
            log(f"webapps: cookies: {e}")
    # ---- local storage
    seen = {}
    for k, v, live in _ldb_dir(os.path.join(root, "Local Storage", "leveldb")):
        ks = k.decode("latin-1")
        if not ks.startswith("_") or "\x00" not in ks:
            continue
        origin, key = ks[1:].split("\x00", 1)
        key = key[1:] if key[:1] in ("\x00", "\x01") else key
        if key.startswith(("ENACT-ILIB", "IABTCF")):
            continue
        seen[(origin, key)] = (_decode_value(v), live)
    lgch_seen = set()
    for (origin, key), (val, live) in seen.items():
        app = appdefs.app_for_origin(origin)
        art["local_storage"].append({"origin": origin, "app_id": app, "key": key, "deleted": live == 0,
                                     "value": _redact(key, val)[:4000]})
        try:
            obj = json.loads(val)
        except ValueError:
            obj = int(val) if val.isdigit() else val
        if key in ("recently_watched_channel",) or (key == "DEVICE" and isinstance(obj, dict)):
            items = obj if isinstance(obj, list) else obj.get("recentlyWatchedChannel", []) if isinstance(obj, dict) else []
            for it in items:
                if isinstance(it, dict) and it.get("timestamp") and it.get("channelId"):
                    dk = (it["channelId"], it["timestamp"])
                    if dk in lgch_seen:
                        continue
                    lgch_seen.add(dk)
                    ev.append(event(from_epoch(it["timestamp"] / 1000), SRC,
                                    f"data:wam localStorage {origin} [{key}]", "playback",
                                    f"LG Channels: channel watched {it['channelId']}", actor="user", level="notable",
                                    ts_quality="exact", app_id=app, channelId=it["channelId"], dedupe_key=
                                    f"lgch-{it['channelId']}-{it['timestamp']}"))
            continue
        if SECRET_KEY.search(key):
            continue
        for jp, dt in _walk_times(obj, key):
            if dt.year < 2020:
                continue
            ev.append(event(dt, SRC, f"data:wam localStorage {origin}", "app",
                            f"{appdefs.name(app) if app else origin}: stored time '{jp}'", actor="system",
                            ts_quality="exact", app_id=app, origin=origin, key=jp))
    # ---- session storage: which origins had live sessions
    origins = set()
    for k, _v, _l in _ldb_dir(os.path.join(root, "Session Storage")):
        m = re.match(rb"namespace-[0-9a-f_]+-(.+)$", k)
        if m:
            origins.add(m.group(1).decode("latin-1"))
    art["session_origins"] = sorted(origins)
    # exports (redacted)
    with open(os.path.join(outdir, "wam_local_storage.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["origin", "app_id", "key", "deleted", "value"])
        w.writeheader()
        w.writerows(art["local_storage"])
    with open(os.path.join(outdir, "wam_cookies.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["host", "name", "created", "last_access", "expires", "app_id"])
        w.writeheader()
        w.writerows(art["cookies"])
    return art


APPDIR = re.compile(r"^/(cryptofs|system|developer)/apps/usr/palm/applications/([^/]+)(/.*)?$")
INSTALL_NOISE = re.compile(r"\.(js|css|png|jpg|jpeg|svg|woff2?|ttf|html|map|ico|gif|webp|mp3|wasm|json|qml)$|"
                           r"/(assets|resources|lib|res|qml|locales?|fonts?|images?|i18n|ssl|static)/")


def storage_sessions(listing, ev, gap_min=15):
    """Writes inside an app's own directory after installation = the app was running."""
    dirs, writes = {}, {}
    for e in listing:
        m = APPDIR.match(e["path"])
        if not m:
            continue
        app, rest = m.group(2), m.group(3)
        if rest is None:
            dirs[app] = e.get("crtime")
            continue
        if e["mode"] >> 12 == 4 or (INSTALL_NOISE.search(rest) and "/tmp/" not in rest and "/persist/" not in rest
                                    and "/data/" not in rest):
            continue
        writes.setdefault(app, []).append(e)
    sessions = {}
    for app, es in writes.items():
        inst = dirs.get(app)
        pts = sorted(t for e in es for t in (e.get("mtime"), e.get("crtime"))
                     if t and (not inst or (t - inst).total_seconds() > 120))
        cur, out = None, []
        for t in pts:
            if cur and (t - cur[1]).total_seconds() <= gap_min * 60:
                cur[1] = t
                cur[2] += 1
            else:
                if cur:
                    out.append(cur)
                cur = [t, t, 1]
        if cur:
            out.append(cur)
        sessions[app] = [{"start": iso(a), "end": iso(b), "writes": n} for a, b, n in out]
        for a, b, n in out:
            ev.append(event(a, SRC, f"apps:/…/applications/{app}/", "app",
                            f"{appdefs.name(app)}: app data written ({n} file timestamps, "
                            f"{int((b - a).total_seconds() // 60)} min until {iso(b)[11:19]}Z) - app was running",
                            actor="user", ts_quality="exact", app_id=app, end=iso(b), writes=n))
    return sessions


def app_state_files(dev, listing, outdir, ev, dump):
    """Small text state files of specific apps (Prime Video persist/, Netflix cache headers)."""
    art = {}
    out = os.path.join(outdir, "extracted", "appstate")
    for e in listing:
        p = e["path"]
        m = APPDIR.match(p)
        if not m or e["mode"] >> 12 == 4:
            continue
        app = m.group(2)
        if app == "amazon" and "/persist/" in p and e["size"] <= 4096:
            local = dump(dev, p, os.path.join(out, "amazon", os.path.basename(p)))
            if not local:
                continue
            val = open(local, "rb").read().decode("utf-8", "replace").strip()
            art.setdefault("amazon_persist", {})[os.path.basename(p)] = val if not SECRET_KEY.search(p) else "<redacted>"
            try:
                obj = json.loads(val)
            except ValueError:
                obj = int(val) if val.isdigit() else None
            for jp, dt in _walk_times(obj, os.path.basename(p)) if obj is not None else []:
                ev.append(event(dt, SRC, f"apps:{p}", "app", f"Prime Video: {jp} = {iso(dt)}",
                                actor="user", level="notable", ts_quality="exact", app_id="amazon", value=val[:200]))
        if app == "netflix" and "/milo-disk-cache/" in p and e["size"] > 8:
            local = dump(dev, p, os.path.join(out, "netflix_hdr", os.path.basename(p)))
            if not local:
                continue
            head = open(local, "rb").read(600)
            os.remove(local)
            n = int.from_bytes(head[2:4], "little")
            url = head[4:4 + n].decode("latin-1", "replace")
            if url.startswith("http"):
                art.setdefault("netflix_cache", []).append({"file": os.path.basename(p), "url": url[:300],
                                                            "created": iso(e.get("crtime")),
                                                            "modified": iso(e.get("mtime"))})
    if os.path.isdir(out):
        defang(out)
    for k, v in art.items():
        if isinstance(v, list):
            with open(os.path.join(outdir, f"{k}.csv"), "w", newline="") as f:
                w = csv.DictWriter(f, fieldnames=list(v[0]))
                w.writeheader()
                w.writerows(v)
    return art


def run(devs, listing, outdir, ev, rdump, dump):
    art = {}
    if "data" in devs:
        d = rdump(devs["data"], "/var/lib/wam/Default", os.path.join(outdir, "extracted", "data", "var", "lib", "wam"))
        if d:
            defang(os.path.dirname(d))
            art["wam"] = wam(d, outdir, ev)
    if "apps" in listing:
        art["storage_sessions"] = storage_sessions(listing["apps"], ev)
        art.update(app_state_files(devs["apps"], listing["apps"], outdir, ev, dump))
    log(f"webapps: {len(art.get('wam', {}).get('local_storage', []))} localStorage keys, "
        f"{len(art.get('wam', {}).get('cookies', []))} cookies, sessions for {len(art.get('storage_sessions', {}))} apps")
    return art
