"""Carve viewing / security artifacts from a physical RAM image (/dev/mem dump).

RAM has no file system, so this is pattern carving. Everything found is written to
artifacts (mem_*.csv/json); items with a recoverable time become timeline events.
"""
import datetime as _dt
import mmap
import re
from collections import Counter, OrderedDict

from .common import event, from_epoch, local_to_utc, log

SRC = "mem"
VID = rb"[A-Za-z0-9_-]{11}"


def _s(b):
    return b.decode("utf-8", "replace")


def cast_status(m):
    """Google-Cast / YouTube MDX MEDIA_STATUS messages (what the YouTube receiver played)."""
    out, seen = [], set()
    for x in re.finditer(rb'"mediaSessionId":(\d+)', m):
        w = m[max(0, x.start() - 400): x.start() + 1500]
        g = lambda rx: (lambda r: _s(r.group(1)) if r else None)(re.search(rx, w))
        rec = OrderedDict(
            session=_s(x.group(1)), playerState=g(rb'"playerState":"([A-Z]+)"'),
            currentTime=g(rb'"currentTime":([\d.]+)'), idleReason=g(rb'"idleReason":"([A-Z_]+)"'),
            contentId=g(rb'"contentId":"(' + VID + rb')"'), listId=g(rb'"listId":"([A-Za-z0-9_-]+)"'),
            currentIndex=g(rb'"currentIndex":(\d+)'), title=g(rb'"metadata":\{[^{}]*?"title":"([^"]+)"'),
            subtitle=g(rb'"subtitle":"([^"]*)"'), duration=g(rb'"duration":([\d.]+)'),
            image_video=g(rb'i\.ytimg\.com/vi/(' + VID + rb')/'), volume=g(rb'"level":([\d.]+)'))
        key = tuple(rec.values())
        if key not in seen and (rec["contentId"] or rec["playerState"]):
            seen.add(key)
            out.append(rec)
    # queue / media-info objects that carry metadata but sit away from a session id
    for x in re.finditer(rb'\{"contentId":"(' + VID + rb')","contentType":"x-youtube/video"', m):
        w = m[x.start(): x.start() + 900]
        g = lambda rx: (lambda r: _s(r.group(1)) if r else None)(re.search(rx, w))
        title = g(rb'"metadata":\{[^{}]*?"title":"([^"]+)"')
        if not title:
            continue
        rec = OrderedDict(session=None, playerState=None, currentTime=None, idleReason=None,
                          contentId=_s(x.group(1)), listId=g(rb'"listId":"([A-Za-z0-9_-]+)"'),
                          currentIndex=g(rb'"currentIndex":(\d+)'), title=title,
                          subtitle=g(rb'"subtitle":"([^"]*)"'), duration=g(rb'"duration":([\d.]+)'),
                          image_video=g(rb'i\.ytimg\.com/vi/(' + VID + rb')/'), volume=None)
        key = tuple(rec.values())
        if key not in seen:
            seen.add(key)
            out.append(rec)
    return out


def watch_routes(m):
    out = OrderedDict()
    rx = rb'youtube\.com/tv\?([^#\s\x00"]{0,600})#/watch\?v=(' + VID + rb')(?:&list=([A-Za-z0-9_-]+))?'
    for x in re.finditer(rx, m):
        qs = _s(x.group(1))
        st = re.search(r"start_time=(\d{10})", qs)
        la = re.search(r"launch=(\w+)", qs)
        k = (_s(x.group(2)), st.group(1) if st else None)
        out[k] = {"videoId": _s(x.group(2)), "list": _s(x.group(3)) if x.group(3) else None,
                  "start_time": int(st.group(1)) if st else None, "launch": la.group(1) if la else None}
    return list(out.values())


COBALT_RX = re.compile(rb'(?:([A-Za-z]{1,40})/)?(\d{2,6}):(\d{4})/(\d{6})\.(\d{6}):([A-Z]+\d?):'
                       rb'([A-Za-z0-9_.]+\(\d+\))\] ([\x20-\x7e]{0,500})')


def cobalt_log(m, tz, year):
    out = OrderedDict()
    for x in COBALT_RX.finditer(m):
        thread, pid, mmdd, hms, us, lvl, src, msg = [_s(g) if g else "" for g in x.groups()]
        try:
            naive = _dt.datetime(year, int(mmdd[:2]), int(mmdd[2:]), int(hms[:2]), int(hms[2:4]),
                                 int(hms[4:]), int(us))
        except ValueError:
            continue
        k = (pid, mmdd + hms + us, src)
        if k in out and len(out[k]["msg"]) >= len(msg):
            continue
        out[k] = {"utc": local_to_utc(naive, tz), "pid": pid, "thread": thread, "log_level": lvl,
                  "src": src, "msg": msg}
    return sorted(out.values(), key=lambda r: r["utc"])


def classify_cobalt(r):
    msg = r["msg"]
    if "Loaded WebModule" in msg:
        return "app", f"YouTube (Cobalt) instance pid {r['pid']} loaded its web module (app start)", "notable"
    if "initplayback" in msg:
        return "playback", f"YouTube playback initialised (pid {r['pid']})", "notable"
    m = re.search(r"i\.ytimg\.com/vi/([A-Za-z0-9_-]{11})/", msg)
    if m:
        return "content", f"YouTube thumbnail fetched for video {m.group(1)}", "info"
    m = re.search(r"complete/search\?[^ ]*?[?&]q=([^&]*)", msg)
    if m:
        q = m.group(1)
        return "content", f"YouTube search suggestions requested (query '{q}')" if q else \
            "YouTube search screen opened (empty query)", "notable"
    if "dial_data" in msg:
        return "network", "YouTube fetched DIAL/cast launch data", "info"
    return "app", f"YouTube log: {msg[:140]}", "info"


def home_tiles(m):
    """LG home 'YouTube' row: titleText <-> contentId v=ID (recommendations shown)."""
    res = OrderedDict()
    for x in re.finditer(rb'"contentId":"v=(' + VID + rb')[^"]*"', m):
        vid = _s(x.group(1))
        after = m[x.end(): x.end() + 900]
        before = m[max(0, x.start() - 1200): x.start()]
        a = re.search(rb'"titleText":"([^"]+)"', after)
        b = re.findall(rb'"titleText":"([^"]+)"', before)
        t = None
        if a and b'"image":{"url"' not in after[:a.start()]:
            t = a.group(1)
        elif b:
            t = b[-1]
        if t:
            res.setdefault(vid, Counter())[_s(t)] += 1
    return [{"videoId": v, "title": c.most_common(1)[0][0], "ambiguous": len(c) > 1} for v, c in res.items()]


TWITCH_SKIP = {"loya", "service", "favicon", "_next", "static", "assets", "api", "login", "directory",
               "lgtvcommon", "settings", "search", "home", "following", "browse"}


def twitch(m):
    c = Counter()
    for rx, kind in ((rb'lg\.tv\.twitch\.tv/([a-z0-9_]{3,25})(?![a-z0-9_])', "tv_page"),
                     (rb'frankerfacez\.com/v1/room/([a-z0-9_]{3,25})', "ffz_chat_room"),
                     (rb'usher\.ttvnw\.net/api/(?:v2/)?channel/hls/([a-z0-9_]{3,25})', "hls_stream")):
        for x in re.finditer(rx, m):
            name = _s(x.group(1))
            if name in TWITCH_SKIP or re.fullmatch(r"[0-9a-f]{8,}", name):
                continue
            c[(name, kind)] += 1
    chans = OrderedDict()
    for (name, kind), n in c.items():
        chans.setdefault(name, {})[kind] = n
    return [{"channel": k, **v} for k, v in chans.items()]


def run(path, work, cfg):
    tz, year = cfg["tz"], cfg["year"]
    f = open(path, "rb")
    m = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
    log(f"mem: scanning {path} ({len(m) / 2**30:.2f} GiB)")
    art, events = {}, []

    art["cast_status"] = cast_status(m)
    art["watch_routes"] = watch_routes(m)
    art["yt_logged_in"] = sorted({_s(x) for x in re.findall(rb'"logged_in","value":"(\d)"', m)})
    art["yt_thumbnails"] = [{"videoId": k, "count": v} for k, v in
                            Counter(_s(x) for x in re.findall(rb'i\.ytimg\.com/vi(?:_webp)?/(' + VID + rb')/', m)).most_common()]
    art["yt_inline_previews"] = sorted({_s(x) for x in re.findall(
        rb'startInlinePlaybackCommand.{0,600}?"videoId":"(' + VID + rb')"', m, re.S)})
    art["lg_home_youtube_tiles"] = home_tiles(m)
    art["twitch"] = twitch(m)
    art["iocs"] = {s: len(re.findall(re.escape(s.encode()), m)) for s in cfg.get("iocs", [])}
    cob = cobalt_log(m, cfg.get("cobalt_tz", tz), year)
    art["cobalt_log"] = [{**r, "utc": r["utc"].isoformat()} for r in cob]

    # ---- events
    for r in cob:
        cat, summ, lvl = classify_cobalt(r)
        events.append(event(r["utc"], SRC, "YouTube Cobalt log (RAM)", cat, summ, level=lvl,
                            actor="user" if cat in ("playback", "content") else "system",
                            ts_quality="exact", **{k: v for k, v in r.items() if k != "utc"}))
    for w in art["watch_routes"]:
        if w["start_time"]:
            events.append(event(from_epoch(w["start_time"]), SRC, "YouTube app URL (RAM)", "app",
                                f"YouTube instance started (launch={w['launch']}); its last route was "
                                f"watch?v={w['videoId']}" + (f" in playlist {w['list']}" if w["list"] else ""),
                                level="notable", actor="user", **w))
    for c in art["cast_status"]:
        if c["contentId"] or c["title"]:
            vid = c["image_video"] if c["title"] and c["image_video"] else c["contentId"]
            s = (f"YouTube receiver status {c['playerState']}: video {vid}" if c["playerState"] else
                 f"YouTube queue item #{c['currentIndex']} (playlist {c['listId']}): video {vid}")
            if c["title"]:
                s += f" \"{c['title']}\" ({c['subtitle']})"
            if c["idleReason"]:
                s += f" - {c['idleReason']} at {c['currentTime']}s"
            events.append(event("", SRC, "Cast/MDX MEDIA_STATUS (RAM)", "playback", s, level="notable",
                                actor="user", **c))
        elif c["idleReason"] == "FINISHED":
            events.append(event("", SRC, "Cast/MDX MEDIA_STATUS (RAM)", "playback",
                                f"YouTube receiver: current video FINISHED at {c['currentTime']}s",
                                level="notable", actor="user", **c))
    for t in art["twitch"]:
        events.append(event("", SRC, "Twitch app strings (RAM)", "playback",
                            f"Twitch channel in memory: {t['channel']} "
                            f"({', '.join(k for k in t if k != 'channel')})",
                            level="notable" if len(t) > 2 else "info", actor="user", **t))
    for k, n in art["iocs"].items():
        if n:
            events.append(event("", SRC, "IOC scan (RAM)", "security", f"Indicator '{k}' present in RAM ({n}x)",
                                level="alert"))
    m.close()
    f.close()
    log(f"mem: {len(events)} events, {len(art['yt_thumbnails'])} YouTube thumbnails, "
        f"{len(art['cast_status'])} cast status records")
    return events, art
