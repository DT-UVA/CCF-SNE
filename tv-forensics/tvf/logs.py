"""Parse the webOS RAM-disk logs (/tmp/var/log, e.g. log.tar from the acquisition).

Produces timeline events from:
  * messages*        structured NL_* telemetry (app launches, windows, volume, media, pairing...)
  * legacy-log*      media pipeline stream URLs (LG Channels / FAST channels)
  * bootd.log        launch points with install times
"""
import gzip
import json
import os
import re
import shutil
import tarfile
import urllib.parse
from collections import OrderedDict

from .common import (event, parse_iso, is_unsynced, from_epoch, b64_try, log)

SRC = "logs"


# --------------------------------------------------------------------------- input
def _safe_filter(member, dest):
    """tarfile 'data' filter, but skip (don't abort on) unsafe members like absolute symlinks."""
    try:
        return tarfile.data_filter(member, dest)
    except tarfile.FilterError:
        return None


def prepare(path, work):
    """Return a directory holding the (decompressed) log files."""
    out = os.path.join(work, "logs")
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)
    if os.path.isfile(path) and tarfile.is_tarfile(path):
        with tarfile.open(path) as t:
            t.extractall(out, filter=_safe_filter)
    elif os.path.isdir(path):
        shutil.copytree(path, os.path.join(out, "src"), symlinks=True, dirs_exist_ok=True)
    else:
        raise SystemExit(f"--logs: {path} is neither a tar file nor a directory")
    root = None
    for r, _d, files in os.walk(out):
        if "messages" in files or "legacy-log" in files:
            root = r
            break
    if root is None:
        raise SystemExit("--logs: no 'messages' or 'legacy-log' file found")
    # expand rotated / archived logs next to the originals
    for fn in sorted(os.listdir(root)):
        p = os.path.join(root, fn)
        if not os.path.isfile(p) or os.path.islink(p):
            continue
        try:
            if fn.endswith((".tar.gz", ".tgz")):
                dest = os.path.join(root, "_expanded", fn)
                os.makedirs(dest, exist_ok=True)
                with tarfile.open(p) as t:
                    t.extractall(dest, filter=_safe_filter)
            elif fn.endswith(".gz"):
                with gzip.open(p, "rb") as g, open(os.path.join(root, fn[:-3]), "wb") as o:
                    shutil.copyfileobj(g, o)
        except (OSError, tarfile.TarError, EOFError) as e:
            log(f"logs: could not expand {fn}: {e}")
    return root


def _files(root, prefix):
    """messages, messages.0 ... oldest first (higher rotation number = older)."""
    found = []
    for fn in os.listdir(root):
        if fn == prefix or (fn.startswith(prefix + ".") and fn[len(prefix) + 1:].isdigit()):
            n = -1 if fn == prefix else int(fn[len(prefix) + 1:])
            found.append((n, os.path.join(root, fn)))
    return [p for _n, p in sorted(found, key=lambda x: -x[0])]


# --------------------------------------------------------------------------- NL_* telemetry
NL_RX = re.compile(r"^(\d{4}-\d\d-\d\dT[\d:.]+Z) \[[\d.]+\] (\S+) (\S+) .*?\b(NL_[A-Z0-9_]+) (\{.*)$")
_dec = json.JSONDecoder()


def _json_after(s):
    """Parse the JSON payload; some events log an empty {} first and the data second."""
    objs, i = [], 0
    while i < len(s) and len(objs) < 2:
        while i < len(s) and s[i] != "{":
            i += 1
        if i >= len(s):
            break
        try:
            o, j = _dec.raw_decode(s, i)
        except ValueError:
            break
        objs.append(o)
        i = j
    for o in objs:
        if isinstance(o, dict) and o:
            return o
    return objs[0] if objs else {}


def decode_content_id(cid):
    try:
        return json.loads(urllib.parse.unquote(cid))
    except (ValueError, TypeError):
        return urllib.parse.unquote(cid or "")


def parse_nl(root, cfg):
    rows = []
    for path in _files(root, "messages"):
        art = os.path.basename(path)
        with open(path, errors="replace") as f:
            for line in f:
                m = NL_RX.match(line.rstrip("\n"))
                if not m:
                    continue
                ts, _level, proc, name, rest = m.groups()
                rows.append((parse_iso(ts), art, proc, name, _json_after(rest)))
    rows.sort(key=lambda r: r[0])
    events, open_win = [], {}
    fg = None  # current foreground card app
    last_ssg = None
    for dt, art, proc, name, d in rows:
        q = "unsynced" if is_unsynced(dt) else "exact"
        E = lambda cat, summ, **kw: events.append(event(dt, SRC, art, cat, summ, ts_quality=q, nl=name, data=d, **kw))
        if name == "NL_APP_LAUNCH":
            E("app", f"{d.get('app_id')} opened by user from {d.get('launched_from')} (tile {d.get('launched_location')})")
            events[-1]["actor"] = "user"
        elif name == "NL_APP_LAUNCH_BEGIN":
            caller, app = d.get("caller_id", ""), d.get("app_id")
            if "preloadmanager" in caller:
                E("app", f"{app} pre-loaded in background by system")
                events[-1]["actor"] = "system"
            elif "apiadapter" in caller:
                remote = last_ssg and (dt - last_ssg).total_seconds() < 10
                E("security" if app == "com.webos.app.voiceweb" else "app",
                  f"{app} launched through the network API (second-screen client)" +
                  (" - matches SlopBro root-exploit pattern" if app == "com.webos.app.voiceweb" else ""),
                  after_ssg_pairing=bool(remote))
                ev = events[-1]
                ev["level"] = "notable"
                if app == "com.webos.app.voiceweb":  # SlopBro exploit entry point
                    ev["actor"] = "examiner" if cfg.get("examiner_exploit") else "unknown"
                    if cfg.get("examiner_exploit"):
                        ev["category"] = "acquisition"
                else:  # any other app started from a phone / second-screen client is normal use
                    ev["actor"] = "user"
            elif "surfacemanager" in caller or "bootManager" in caller:
                continue
            else:
                E("app", f"{app} launched by {caller}")
                events[-1]["actor"] = "user" if caller == "com.webos.app.home" else "system"
        elif name == "NL_VSC":
            app, vis, wt = d.get("app_id"), d.get("visible"), d.get("window_type", "")
            if app in ("com.webos.app.toast", "com.webos.app.alert") and vis:
                E("notification", f"{'Toast' if 'toast' in app else 'Alert'} shown on screen")
            if "CARD" not in wt:
                continue
            if vis:
                open_win[app] = (dt, art)
                fg = app
            elif app in open_win:
                start, a0 = open_win.pop(app)
                dur = (dt - start).total_seconds()
                if is_unsynced(start) != is_unsynced(dt) or dur < 0:
                    dur = None  # clock was set (NTP) while the window was open
                events.append(event(start, SRC, a0, "app",
                                    f"{app} on screen for {int(dur // 60)}m{int(dur % 60):02d}s" if dur is not None
                                    else f"{app} on screen (duration unknown: clock was synchronised meanwhile)",
                                    ts_quality="unsynced" if is_unsynced(start) else "exact",
                                    actor="system" if app in ("com.webos.app.home",) else "user",
                                    nl="NL_VSC", app_id=app, start=start.isoformat(), end=dt.isoformat(),
                                    duration_s=round(dur, 1) if dur is not None else None))
                if fg == app:
                    fg = None
        elif name == "NL_SOUND":
            if "volume" in d:
                E("system", f"Volume set to {d['volume']} (output {d.get('sound_output')})")
                events[-1]["actor"] = "user"
            elif d.get("input_codec") not in (None, "none"):
                E("playback", f"Audio started: {d.get('input_source')} {d.get('input_codec')}", foreground=fg)
        elif name == "NL_MEDIA_INFO":
            E("playback", f"Playback stream started in {fg or '?'}: {d.get('vdec')} / {d.get('adec')} "
                          f"{d.get('resolution')} drm={d.get('drmType')}", foreground=fg)
        elif name == "NL_MEDIA":
            E("network", f"Media remote / cast client {'connected' if d.get('is_connected') == 'true' else 'disconnected'}"
                         f" (foreground {fg})", foreground=fg)
            events[-1]["level"] = "notable"
        elif name == "NL_POWER_STATE":
            E("power", f"Power state {d.get('old')} -> {d.get('new')} ({d.get('PowerOnReason', '')})")
        elif name == "NL_QCARD_SHELF_CONTENT":
            cid = decode_content_id(d.get("content_id")) if d.get("content_id") else None
            E("content", f"Selected in {d.get('shelf_title')}: {d.get('item')}" +
              (f" -> {d.get('app_title')}" if d.get("app_title") else ""), content_id_decoded=cid)
            events[-1]["actor"] = "user"
            events[-1]["level"] = "notable"
        elif name == "NL_SPORT_FAVORITE_LEAGUE":
            E("content", f"Favourite league chosen: {d.get('league_name')}")
            events[-1]["actor"] = "user"
        elif name == "NL_SSG_PAIRING":
            last_ssg = dt
            E("network", "Second-screen gateway client paired / used API permissions "
                         f"{','.join(d.get('permission_group', []))}")
            events[-1]["level"] = "notable"
        elif name in ("NL_PAIRING_CHECK", "NL_ACCOUNT_AUTOLOGIN", "NL_FIRSTUSE", "NL_PICTURE_POWER_ON_REPORT"):
            E("system", f"{name[3:].lower()}: {json.dumps(d, ensure_ascii=False)}")
        elif name == "NL_SHELF_LIST_SHOWN" and d.get("shelf_label"):
            E("content", f"Home shelf shown: {d.get('shelf_label')} ({d.get('recommend_type')})")
        elif name == "NL_RCU_CONTROL_USE":
            E("system", f"Remote key {d.get('key_code')} pressed")
            events[-1]["actor"] = "user"
    # dedupe identical consecutive events (rotated files overlap)
    seen, out = set(), []
    for e in events:
        k = (e["ts"], e["summary"])
        if k not in seen:
            seen.add(k)
            out.append(e)
    return out


# --------------------------------------------------------------------------- stream URLs
URL_RX = re.compile(r"https?://[A-Za-z0-9._~:/?#@!$&+,;=%-]+")
TS_RX = re.compile(r"^(\d{4}-\d\d-\d\dT[\d:.]+Z)")
IGNORE_HOSTS = ("wiselg.com", "freedesktop.org", "lgtvonline.lge.com", "lgappstv.com", "freeviewplay")


def describe_stream(url):
    """Return (key, human name, channel hints) for a media URL."""
    p = urllib.parse.urlparse(url)
    host, path = p.netloc, p.path
    q = dict(urllib.parse.parse_qsl(p.query))
    hints, name = [], None
    m = re.search(r"/(TE[A-Za-z0-9_-]{8,})(/|$)", path)
    if m:
        name = b64_try(m.group(1))
    m = re.search(r"(sysdata_[a-z0-9_]+)", url)
    if m:
        hints.append(m.group(1).split("-UTC")[0])
    m = re.search(r"(amg\d+)(?:-([a-z0-9]+(?:-[a-z0-9]+)*))?", host + path)
    if m:
        hints.append(m.group(1))
        slug = re.search(r"/playlist/(amg\d+-[a-z0-9-]+)/", path)
        if slug:
            name = name or slug.group(1)
    if q.get("ads.wurl_name"):
        name = name or q["ads.wurl_name"]
    for tok in re.findall(r"bitok/([A-Za-z0-9_-]+)", path):
        dec = b64_try(tok)
        if dec and dec.startswith("{"):
            try:
                j = json.loads(dec)
                hints.append(f"yourchannels_{j.get('mkt')}_{j.get('ch')}")
                name = name or f"Rakuten TV FAST ({j.get('mkt')} channel {j.get('ch')})"
            except ValueError:
                pass
    key = (host if not hints else hints[0])
    if "rakuten.tv" in host and hints:
        key = hints[-1]
    return key, name or host, hints


def parse_streams(root):
    streams = OrderedDict()
    for path in _files(root, "legacy-log"):
        art = os.path.basename(path)
        with open(path, errors="replace") as f:
            for line in f:
                if "http" not in line:
                    continue
                tm = TS_RX.match(line)
                if not tm:
                    continue
                for url in URL_RX.findall(line):
                    host = urllib.parse.urlparse(url).netloc
                    if any(h in host for h in IGNORE_HOSTS):
                        continue
                    if not re.search(r"\.(m3u8|ts|mp4|m4s|mpd)(\?|$)|playlist|master|beacon", url):
                        continue
                    key, name, hints = describe_stream(url)
                    dt = parse_iso(tm.group(1))
                    s = streams.setdefault(key, {"first": dt, "last": dt, "n": 0, "name": name,
                                                 "hints": set(), "example": url[:300], "artifact": art})
                    s["last"] = max(s["last"], dt)
                    s["first"] = min(s["first"], dt)
                    s["n"] += 1
                    s["hints"].update(hints)
                    if s["name"] == host and name != host:
                        s["name"] = name
    events = []
    for key, s in streams.items():
        dur = (s["last"] - s["first"]).total_seconds()
        events.append(event(s["first"], SRC, s["artifact"], "playback",
                            f"Stream tuned: {s['name']} ({int(dur)}s of segment requests)",
                            actor="user", level="notable", stream_key=key, channel_hints=sorted(s["hints"]),
                            last_seen=s["last"].isoformat(), requests=s["n"], example_url=s["example"]))
    return events


# --------------------------------------------------------------------------- launch points
def parse_launchpoints(root):
    events, seen = [], set()
    for fn in ("bootd.log",):
        p = os.path.join(root, fn)
        if not os.path.exists(p):
            continue
        txt = open(p, errors="replace").read()
        for m in re.finditer(r'"launchPoints":\[', txt):
            try:
                arr, _ = _dec.raw_decode(txt, m.end() - 1)
            except ValueError:
                continue
            for lp in arr:
                if not isinstance(lp, dict) or not lp.get("installTime") or lp.get("id") in seen:
                    continue
                seen.add(lp.get("id"))
                if lp.get("systemApp"):
                    continue
                events.append(event(from_epoch(int(lp["installTime"])), SRC, fn, "install",
                                    f"App installed: {lp.get('title')} ({lp.get('id')})",
                                    actor="user", app_id=lp.get("id"), title=lp.get("title")))
    return events


def run(path, work, cfg):
    root = prepare(path, work)
    log(f"logs: parsing {root}")
    ev = parse_nl(root, cfg) + parse_streams(root) + parse_launchpoints(root)
    log(f"logs: {len(ev)} events")
    return ev
