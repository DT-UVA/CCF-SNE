#!/usr/bin/env python3
"""
timeline.py - build a rough activity timeline from a raw memory dump.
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
from urllib.parse import unquote_plus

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
SEARCH_CATS = {"yt_search", "yt_suggest", "web_search"}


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


def clean(cat, raw):
    s = raw.decode("latin-1")
    if cat in SEARCH_CATS:
        s = unquote_plus(s)
    return s.strip()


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
                    raw = m.group(1) if rx.groups else m.group(0)
                    value = clean(cat, raw)
                    if not value:
                        continue
                    off = data_off + m.start()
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
