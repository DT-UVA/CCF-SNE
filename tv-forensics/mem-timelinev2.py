#!/usr/bin/env python3
"""
timeline.py - build a rough activity timeline from a raw memory dump.

Idea: memory has no event log, so we (1) find "anchors" (searches, video IDs,
app IDs, Wi-Fi names...), (2) find timestamps, and (3) pair each anchor with
the closest timestamp in the same memory region. The distance in bytes becomes
a confidence rating. The result is a heuristic, NOT proof of when something
happened.

usage:
  python3 timeline.py ~/ccf/mem.dd
  python3 timeline.py ~/ccf/mem.dd --window 1024 --out timeline
  python3 timeline.py ~/ccf/mem.dd --extra 'lg_search="searchText" ?: ?"([^"]{1,100})"'

output (in --out):
  events.csv         anchors that have a nearby timestamp, sorted by time
  events.db          the same data as SQLite (query it with sqlite3)
  untimed.csv        anchors with no timestamp nearby (still traces)
  activity_by_hour.csv   count of medium/high confidence events per UTC hour
  summary_by_category.csv  one row per unique value: count, first/last seen (start here)
"""
import argparse
import bisect
import csv
import re
import sqlite3
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, unquote_plus

CHUNK = 64 * 1024 * 1024
OVERLAP = 16 * 1024

MONTHS = b"Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec"
TS_PATTERNS = {
    "iso": re.compile(rb"20(?:2[3-7])-[01]\d-[0-3]\d[T ][0-2]\d:[0-5]\d:[0-5]\d"
                      rb"(?:\.\d{1,6})?(?:Z|[+-]\d\d:?\d\d)?"),
    "http_date": re.compile(rb"(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d\d (?:" + MONTHS +
                            rb") 20(?:2[3-7]) [0-2]\d:[0-5]\d:[0-5]\d GMT"),
    "epoch_s": re.compile(rb"(?<!\d)1[6-7]\d{8}(?!\d)"),
    "epoch_ms": re.compile(rb"(?<!\d)1[6-7]\d{11}(?!\d)"),
}
# bare epoch numbers are everywhere; only accept them near a time-like word
CTX_RE = re.compile(rb"time|date|\bts\b|stamp|created|visit|last|expire|when|_at\b", re.I)

Q = rb"[^&\s\"'<>\x00]{1,200}"
ANCHORS = {
    "yt_search":  rb"youtube\.com/(?:results\?|tv#/search\?)(?:[^\s\"'<>\x00]*?&)?(?:search_query|q)=(" + Q + rb")",
    "yt_suggest": rb"suggestqueries[^\s\"'<>\x00]*?[?&]q=(" + Q + rb")",
    "web_search": rb"(?:google|bing|duckduckgo|yahoo)\.[a-z.]{2,10}/(?:search|html)\?(?:[^\s\"'<>\x00]*?&)?q=(" + Q + rb")",
    "yt_api":     rb"youtubei/v1/(search|player|next|browse)",
    "yt_video":   rb"(?:youtube\.com/watch\?v=|youtu\.be/|\"videoId\" ?: ?\")([\w-]{11})",
    "netflix":    rb"netflix\.com/watch/(\d+)",
    "json_query": rb"\"(?:query|searchTerm|keyword|searchKeyword)\" ?: ?\"([^\"]{1,100})\"",
    "app_id":     rb"\"appId\" ?: ?\"((?:com|org)\.[a-z0-9._-]{4,80})\"",
    "app_launch": rb"launch(?:ing|ed)?[^\n\x00]{0,40}?((?:com|org)\.[a-z0-9._-]{4,80})",
    "ssid":       rb"\"ssid\" ?: ?\"([^\"]{1,64})\"",
}

# ---- v2 anchors: devices, web, Netflix, app store, app inventory ----
BQ = rb'\\?"'  # a quote, optionally preceded by a backslash (JSON nested in JSON)
MAC = rb"((?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2})"


def jstr(key, maxlen=100):
    """Pattern for "key":"value", also when escaped as \\"key\\":\\"value\\"."""
    return BQ + key + BQ + rb" ?: ?" + BQ + rb"([^\"\\]{1,%d})" % maxlen + BQ


# "title":"YouTube","visible":true,"systemApp":false,"id":"youtube.leanback.v4"
APP_INV = (BQ + rb"title" + BQ + rb" ?: ?" + BQ + rb"([^\"\\]{1,60})" + BQ +
           rb", ?" + BQ + rb"visible" + BQ + rb" ?: ?(true|false), ?" + BQ + rb"systemApp" + BQ +
           rb" ?: ?(true|false), ?" + BQ + rb"id" + BQ + rb" ?: ?" + BQ + rb"([^\"\\]{1,80})")

ANCHORS.update({
    "ssid":          jstr(rb"ssid", 64),
    # --- devices that talk to / are connected to the TV ---
    "dial":          rb"apps/(\w{2,30})/dial_data(?:\?([^\s\"'<>\x00]{0,800}))?",
    "http_origin":   rb"Origin: ?(package:[a-z0-9._]+|https?://[^\r\n\x00]{3,80})",
    "http_agent":    rb"User-Agent: ?([^\r\n\x00]{10,150})",
    "ssdp_device":   rb"(?:USN|LOCATION|SERVER): ?([^\r\n\x00]{5,150})",
    "cast_name":     rb"_googlecast\._tcp[\s\S]{0,300}?fn=([^\x00\r\n]{1,60})",
    "bt_mac":        rb"bluetooth[^\n\x00]{0,300}?" + MAC,
    "usb_device":    rb"usb \d+-[\d.]+: (?:New USB device found, idVendor=[0-9a-f]{4}, idProduct=[0-9a-f]{4}"
                     rb"|Product: [^\n\x00]{1,60}|Manufacturer: [^\n\x00]{1,60}|SerialNumber: [^\n\x00]{1,40})",
    "hdmi_device":   jstr(rb"(?:osdName|cecName|deviceName)", 40),
    "wifi_bssid":    BQ + rb"bssid" + BQ + rb" ?: ?" + BQ + MAC,
    # --- web browsing ---
    "http_host":     rb"\nHost: ?([A-Za-z0-9.-]{4,100})",
    "page_title":    rb"<title>([^<\x00]{3,150})</title>",
    "web_url":       rb"https?://[A-Za-z0-9._~:/?#@!$&()*+,;=%-]{8,300}",
    # --- video apps ---
    "yt_video_param": rb"[?&]v=([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])",
    "netflix":       rb"netflix\.com/(?:watch|title)/(\d+)",
    "nflx_id":       BQ + rb"(?:movieId|episodeId)" + BQ + rb" ?: ?(\d{6,10})",
    "nflx_esn":      rb"\b(NF[A-Z0-9]{2,}-[A-Z0-9-]{8,})\b",
    # --- LG Content Store (patterns are guesses: verify, then refine) ---
    "store_query":   rb"(?:lgappstv|lgtvsdp|lgsvl|lge)\.[a-z.]{2,12}/[^\s\"'<>\x00]*?[?&]"
                     rb"(?:keyword|searchKeyword|searchWord|query|q|term)=([^&\s\"'<>\x00]{1,100})",
    "app_install":   rb"(?:appInstallService|appinstalld)[^\n\x00]{0,200}",
    # --- installed-app inventory (shows what exists, NOT what was used) ---
    "app_inventory": APP_INV,
})
SEARCH_CATS = {"yt_search", "yt_suggest", "web_search", "store_query"}

# URLs on these hosts are skipped in the generic web_url category
NOISE_RE = re.compile(
    r"(lge\.com|lgtvsdp|lgappstv|lgsvl|gstatic|googleapis|google-analytics|doubleclick|"
    r"googletagmanager|googlesyndication|schema\.org|w3\.org|apache\.org|mozilla\.org|"
    r"chromium\.org|youtube\.com|youtu\.be|ytimg|googlevideo|ggpht|netflix\.com|nflx|"
    r"xmlpull|ietf\.org|gnu\.org|openssl|github\.com|android\.com|localhost|127\.0\.0\.1|"
    r"example\.com)", re.I)


def parse_ts(kind, raw, lo, hi):
    """Return (datetime_utc, label) or None."""
    s = raw.decode("ascii", "ignore")
    try:
        if kind == "iso":
            s2 = s.replace(" ", "T")
            naive = not re.search(r"(Z|[+-]\d\d:?\d\d)$", s2)
            dt = datetime.fromisoformat(s2.replace("Z", "+00:00"))
            label = "iso_naive(tz unknown)" if naive else "iso"
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            dt = dt.astimezone(timezone.utc)
        elif kind == "http_date":
            dt = datetime.strptime(s, "%a, %d %b %Y %H:%M:%S GMT").replace(tzinfo=timezone.utc)
            label = "http_date"
        elif kind == "epoch_s":
            dt = datetime.fromtimestamp(int(s), timezone.utc)
            label = "epoch_s"
        else:
            dt = datetime.fromtimestamp(int(s) / 1000, timezone.utc)
            label = "epoch_ms"
    except (ValueError, OverflowError, OSError):
        return None
    if not (lo <= dt.year <= hi):
        return None
    return dt, label


def find_timestamps(data, lo, hi):
    out = []
    for kind, rx in TS_PATTERNS.items():
        for m in rx.finditer(data):
            if kind.startswith("epoch") and not CTX_RE.search(data[max(0, m.start() - 48):m.start()]):
                continue
            parsed = parse_ts(kind, m.group(0), lo, hi)
            if parsed:
                out.append((m.start(), m.end(), parsed[0], parsed[1]))
    out.sort()
    return out


def nearest(ts_list, positions, s, e, window):
    i = bisect.bisect_left(positions, s)
    best = None
    for j in range(max(0, i - 3), min(len(ts_list), i + 3)):
        tp, te, dt, label = ts_list[j]
        dist = s - te if te <= s else (tp - e if tp >= e else 0)
        if dist <= window and (best is None or dist < best[0]):
            best = (dist, tp - s, dt, label)
    return best


def confidence(dist):
    return "high" if dist <= 150 else "medium" if dist <= 1024 else "low"


def clean(cat, groups):
    """Turn regex groups into (readable value, explicit_datetime_or_None)."""
    parts = [g.decode("latin-1") for g in groups]
    explicit = None
    if cat == "dial":
        qs = parts[1] if len(parts) > 1 else ""
        fields = []
        for k, v in parse_qs(qs, keep_blank_values=True).items():
            val = v[0]
            if k == "oisiTimestamp" and val.isdigit():
                try:
                    dt = datetime.fromtimestamp(int(val) / 1000, timezone.utc)
                    if 2000 < dt.year < 2100:
                        explicit = dt
                except (ValueError, OverflowError, OSError):
                    pass
            if len(val) > 40 and k != "v":
                val = f"<{len(val)} chars omitted>"  # long tokens/IDs stay out of reports
            fields.append(f"{k}={val}")
        return f"{parts[0]}: " + "&".join(fields), explicit
    if cat == "app_inventory":  # groups: title, visible, systemApp, id
        return f"{parts[3]} | {parts[0]} | system={parts[2]} visible={parts[1]}", None
    if cat in SEARCH_CATS:
        parts = [unquote_plus(p) for p in parts]
    return " | ".join(parts).strip(), explicit


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dump", type=Path)
    ap.add_argument("--out", type=Path, default=Path("timeline"))
    ap.add_argument("--window", type=int, default=2048, help="max bytes between anchor and timestamp")
    ap.add_argument("--min-year", type=int, default=2023)
    ap.add_argument("--max-year", type=int, default=2027)
    ap.add_argument("--extra", nargs="*", default=[], help="NAME=REGEX (group 1 = value)")
    a = ap.parse_args()

    anchors = {k: re.compile(v, re.I) for k, v in ANCHORS.items()}
    for item in a.extra:
        name, _, rx = item.partition("=")
        anchors[name] = re.compile(rx.encode(), re.I)

    a.out.mkdir(parents=True, exist_ok=True)
    events, untimed = {}, {}
    size = a.dump.stat().st_size
    t0 = time.time()
    with open(a.dump, "rb") as f:
        tail = b""
        while True:
            block = f.read(CHUNK)
            last = not block
            data = tail + block
            if not data:
                break
            data_off = f.tell() - len(block) - len(tail)
            ts_list = find_timestamps(data, a.min_year, a.max_year)
            positions = [t[0] for t in ts_list]
            limit = len(data) if last else len(data) - OVERLAP
            for cat, rx in anchors.items():
                for m in rx.finditer(data):
                    if m.start() >= limit and not last:
                        continue
                    groups = [g for g in m.groups() if g is not None] if rx.groups else [m.group(0)]
                    value, explicit = clean(cat, groups)
                    if not value or (cat == "web_url" and NOISE_RE.search(value)):
                        continue
                    off = data_off + m.start()
                    if explicit is not None:
                        near = (0, 0, explicit, "in-URL timestamp")
                    else:
                        near = nearest(ts_list, positions, m.start(), m.end(), a.window)
                    if near is None:
                        u = untimed.setdefault((cat, value), [0, off])
                        u[0] += 1
                        continue
                    dist, delta, dt, label = near
                    key = (cat, value, dt.isoformat())
                    ev = events.get(key)
                    if ev is None:
                        events[key] = {"dist": dist, "delta": delta, "label": label,
                                       "off": off, "count": 1}
                    else:
                        ev["count"] += 1
                        if dist < ev["dist"]:
                            ev.update(dist=dist, delta=delta, label=label, off=off)
            tail = data[-OVERLAP:] if not last else b""
            print(f"\r  {min(100, f.tell() * 100 // size):3d}%  {time.time() - t0:5.0f}s",
                  end="", flush=True)
            if last:
                break
    print()

    rows = sorted(
        ((k[2], k[0], k[1], confidence(v["dist"]), v["dist"], v["delta"], v["label"], v["off"], v["count"])
         for k, v in events.items()),
        key=lambda r: r[0])
    header = ["timestamp_utc", "category", "value", "confidence", "distance_bytes",
              "ts_offset_rel", "ts_type", "file_offset", "count"]
    with open(a.out / "events.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(header)
        w.writerows(rows)
    with open(a.out / "untimed.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["category", "value", "count", "first_file_offset"])
        for (cat, val), (n, off) in sorted(untimed.items(), key=lambda x: -x[1][0]):
            w.writerow([cat, val, n, off])

    # one row per unique (category, value): total count, first/last seen
    agg = {}
    for (cat, value, iso), v in events.items():
        e = agg.setdefault((cat, value), {"n": 0, "off": v["off"], "first": iso, "last": iso})
        e["n"] += v["count"]
        e["first"], e["last"] = min(e["first"], iso), max(e["last"], iso)
    for (cat, value), (n, off) in untimed.items():
        agg.setdefault((cat, value), {"n": 0, "off": off, "first": "", "last": ""})["n"] += n
    with open(a.out / "summary_by_category.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["category", "value", "total_count", "first_seen_utc", "last_seen_utc",
                    "first_file_offset"])
        for (cat, value), e in sorted(agg.items(), key=lambda x: (x[0][0], -x[1]["n"])):
            w.writerow([cat, value, e["n"], e["first"], e["last"], e["off"]])

    con = sqlite3.connect(a.out / "events.db")
    con.execute("DROP TABLE IF EXISTS events")
    con.execute("CREATE TABLE events (timestamp_utc TEXT, category TEXT, value TEXT, confidence TEXT, "
                "distance_bytes INT, ts_offset_rel INT, ts_type TEXT, file_offset INT, count INT)")
    con.executemany("INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?)", rows)
    con.execute("CREATE INDEX idx_ts ON events(timestamp_utc)")
    con.commit()
    con.close()

    hours = Counter(r[0][:13] for r in rows if r[3] != "low")
    with open(a.out / "activity_by_hour.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["hour_utc", "events"])
        for h in sorted(hours):
            w.writerow([h + ":00", hours[h]])

    print(f"{len(rows)} timed events, {len(untimed)} untimed anchors")
    for cat, n in Counter(r[1] for r in rows).most_common():
        print(f"  {cat:<12} {n}")
    if rows:
        print(f"time range of paired timestamps: {rows[0][0]}  ->  {rows[-1][0]}")
    print(f"results in {a.out}/")


if __name__ == "__main__":
    main()
