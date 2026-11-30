"""Per-app timelines.

Reads a finished case directory (timeline.jsonl + *_artifacts.json) and writes
  apps/index.csv, apps/index.html
  apps/<app_id>/timeline.csv, timeline.jsonl, summary.json, report.html
Every event is attributed to the app(s) it concerns; file-system noise is left out
unless it is inside the app's own directories.
"""
import csv
import html
import json
import os
import re
from collections import defaultdict

from .common import FIELDS, write_json, log
from . import appdefs, report
from .attrib import attribute, known_apps


def summarize(app_id, evs, flash_art, mem_art):
    dated = [e for e in evs if e["ts"]]
    s = {"app_id": app_id, "name": appdefs.name(app_id), "events": len(evs)}
    inst = [e["ts"] for e in evs if e["category"] == "install"]
    s["installed"] = min(inst) if inst else ""
    use = [e for e in dated if e["category"] not in ("install", "fs") and e["actor"] in ("user", "unknown")]
    s["first_activity"] = min((e["ts"] for e in use), default="")
    s["last_activity"] = max((e["ts"] for e in use), default="")
    s["foreground_s"] = round(sum(e["details"].get("duration_s") or 0 for e in evs), 1)
    s["user_launches"] = sum(1 for e in evs if e["details"].get("nl") == "NL_APP_LAUNCH"
                             or (e["actor"] == "user" and "opened by user" in e["summary"]))
    s["playback_events"] = sum(1 for e in evs if e["category"] == "playback")
    items = []
    for e in evs:
        d = e["details"]
        if e["category"] in ("playback", "content") and e["level"] != "info":
            items.append(e["summary"])
    s["content"] = list(dict.fromkeys(items))[:200]
    sess = (flash_art or {}).get("webapps", {}).get("storage_sessions", {}).get(app_id)
    if sess:
        s["storage_sessions"] = sess
    if app_id == "youtube.leanback.v4" and mem_art:
        s["signed_in"] = {"0": False, "1": True}.get((mem_art.get("yt_logged_in") or ["?"])[0], "unknown")
        s["videos_seen_as_thumbnails"] = [t["videoId"] for t in mem_art.get("yt_thumbnails", [])]
        s["inline_previews"] = mem_art.get("yt_inline_previews", [])
    if app_id == "twitch.adamffdev.v1" and mem_art:
        s["channels"] = mem_art.get("twitch", [])
    if app_id == "netflix":
        s["artwork_cached"] = len((flash_art or {}).get("webapps", {}).get("netflix_cache", []))
    if app_id == "amazon":
        s["persist"] = (flash_art or {}).get("webapps", {}).get("amazon_persist", {})
    return s


def _findings(s):
    items = [f"{k}: {v}" for k, v in s.items() if k not in ("content", "storage_sessions", "app_id", "name")
             and v not in ("", None, [], {})]
    F = [{"severity": "info", "title": f"{s['name']} — summary", "items": items}]
    if s.get("content"):
        F.append({"severity": "info", "title": "Content / playback", "items": s["content"]})
    if s.get("storage_sessions"):
        F.append({"severity": "info", "title": "Usage sessions inferred from app-data writes",
                  "items": [f"{x['start']} → {x['end']} ({x['writes']} writes)" for x in s["storage_sessions"]]})
    return F


def export(case_dir):
    tl = os.path.join(case_dir, "timeline.jsonl")
    events = [json.loads(l) for l in open(tl, encoding="utf-8")]
    load = lambda n: json.load(open(os.path.join(case_dir, n))) if os.path.exists(os.path.join(case_dir, n)) else None
    flash_art, mem_art = load("flash_artifacts.json"), load("mem_artifacts.json")
    known = known_apps(events)
    per = defaultdict(list)
    for e in events:
        for a in attribute(e, known):
            per[a].append(e)
    out = os.path.join(case_dir, "apps")
    os.makedirs(out, exist_ok=True)
    rows = []
    for app_id, evs in sorted(per.items(), key=lambda x: -len(x[1])):
        d = os.path.join(out, appdefs.slug(app_id))
        os.makedirs(d, exist_ok=True)
        evs.sort(key=lambda e: (e["ts"] == "", e["ts"]))
        with open(os.path.join(d, "timeline.csv"), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(FIELDS)
            for e in evs:
                w.writerow([e[k] if k != "details" else json.dumps(e[k], ensure_ascii=False, default=str) for k in FIELDS])
        with open(os.path.join(d, "timeline.jsonl"), "w", encoding="utf-8") as f:
            for e in evs:
                f.write(json.dumps(e, ensure_ascii=False, default=str) + "\n")
        s = summarize(app_id, evs, flash_art, mem_art)
        write_json(os.path.join(d, "summary.json"), s)
        with open(os.path.join(d, "report.html"), "w", encoding="utf-8") as f:
            f.write(report.render_html(evs, _findings(s), {"app": f"{s['name']} ({app_id})",
                                                          "events": len(evs)}).replace(
                "<title>TV Forensic Timeline</title>", f"<title>{html.escape(s['name'])} timeline</title>").replace(
                "<h1>TV forensic timeline</h1>", f"<h1>{html.escape(s['name'])} timeline</h1>"
                                                 '<p><a href="../index.html">← all apps</a></p>'))
        rows.append({k: s.get(k, "") for k in ("app_id", "name", "installed", "first_activity", "last_activity",
                                                "foreground_s", "user_launches", "playback_events", "events")})
    with open(os.path.join(out, "index.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]) if rows else ["app_id"])
        w.writeheader()
        w.writerows(rows)
    with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as f:
        f.write(_index_html(rows))
    log(f"apps: wrote per-app timelines for {len(rows)} apps to {out}")
    return rows


def _index_html(rows):
    tr = "".join(
        f'<tr><td><a href="{html.escape(appdefs.slug(r["app_id"]))}/report.html">{html.escape(r["name"])}</a>'
        f'<div class="q">{html.escape(r["app_id"])}</div></td><td>{r["installed"][:19]}</td>'
        f'<td>{r["first_activity"][:19]}</td><td>{r["last_activity"][:19]}</td>'
        f'<td>{int(float(r["foreground_s"] or 0) // 60)}m{int(float(r["foreground_s"] or 0) % 60):02d}s</td>'
        f'<td>{r["user_launches"]}</td><td>{r["playback_events"]}</td><td>{r["events"]}</td></tr>' for r in rows)
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Per-app timelines</title><style>
:root{{--bg:#fafaf9;--fg:#1c1917;--mut:#78716c;--line:#e7e5e4;--a:#1d4ed8}}
@media (prefers-color-scheme:dark){{:root{{--bg:#1c1917;--fg:#f5f5f4;--mut:#a8a29e;--line:#44403c;--a:#93c5fd}}}}
body{{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}}main{{max-width:1100px;margin:0 auto;padding:16px}}
.wrap{{overflow-x:auto}}table{{border-collapse:collapse;width:100%}}td,th{{border-bottom:1px solid var(--line);padding:6px;text-align:left;vertical-align:top}}
th{{font-size:12px;color:var(--mut)}}a{{color:var(--a)}}.q{{color:var(--mut);font-size:11px}}td{{font-variant-numeric:tabular-nums}}
</style></head><body><main><h1>Per-app timelines</h1><p><a href="../report.html">← full report</a> · <a href="../sessions.html">usage sessions</a> · times in UTC</p>
<div class="wrap"><table><thead><tr><th>app</th><th>installed</th><th>first activity</th><th>last activity</th>
<th>on screen</th><th>launches</th><th>playback</th><th>events</th></tr></thead><tbody>{tr}</tbody></table></div></main></body></html>"""
