"""Usage sessions: when the TV was on, and what was done in each period.

Sources
  * power-off history (data:/tvpower/webos_offhistory): every record has the switch-off time
    and the uptime, so  switch-on = switch-off - uptime.
  * derived power events (flash.power_from_implant): standby resume / mains power loss.
  * every dated, non file-system event: activity outside a recorded on-period becomes its own
    session ("first/last recorded activity"), e.g. after a resume from standby or when the TV
    was still on at acquisition.
Records with an unset clock (before first setup) are summarised as one pre-setup block.

Writes sessions.csv, sessions.json and sessions.html next to the timeline.
"""
import csv
import datetime as _dt
import html
import os

from . import appdefs
from .attrib import attribute, known_apps
from .common import get_tz, iso, parse_iso, write_json

# computed switch-on can be a little late (uptime starts after early boot), switch-off is exact
TOL_START = _dt.timedelta(minutes=3)
TOL_END = _dt.timedelta(seconds=15)
GAP = _dt.timedelta(minutes=20)     # activity gap that splits unrecorded periods
USE_CATS = ("app", "playback", "content", "web", "search")
HIGHLIGHT_CATS = ("app", "playback", "content", "web", "search", "install", "network", "power", "settings")


def _t(e):
    return parse_iso(e["ts"])


def _fmt(d, tz):
    return d.astimezone(tz).strftime("%a %d-%m %H:%M:%S") if d else ""


def _highlights(evs, tz):
    out = []
    for e in evs:
        if e["actor"] in ("attacker", "examiner") or e["category"] not in HIGHLIGHT_CATS:
            continue
        launch = "opened by user" in e["summary"]
        if e["level"] == "info" and not launch and e["category"] not in ("search", "web", "power"):
            continue
        if e["category"] == "app" and "app data written" in e["summary"] and e["level"] == "info":
            continue
        out.append(f"{_t(e).astimezone(tz).strftime('%H:%M:%S')}  {e['summary']}")
    return list(dict.fromkeys(out))[:40]


def _describe(evs, known, tz):
    used, installed = {}, {}
    for e in evs:
        if e["actor"] in ("attacker", "examiner"):
            continue
        for a in sorted(attribute(e, known)):
            if e["category"] in USE_CATS:
                used.setdefault(a, _t(e))
            elif e["category"] == "install":
                installed.setdefault(a, _t(e))
    by = lambda d: [appdefs.name(a) for a, _ in sorted(d.items(), key=lambda x: x[1])]
    acq = sorted(_t(e) for e in evs if e["actor"] == "examiner")
    att = sorted(_t(e) for e in evs if e["actor"] == "attacker")
    notes = []
    if acq:
        notes.append(f"acquisition: {len(acq)} examiner events {_fmt(acq[0], tz)[-8:]}–{_fmt(acq[-1], tz)[-8:]}")
    if att:
        notes.append(f"implant/attacker: {len(att)} events {_fmt(att[0], tz)[-8:]}–{_fmt(att[-1], tz)[-8:]}")
    return {"apps_used": by(used), "app_ids_used": [a for a, _ in sorted(used.items(), key=lambda x: x[1])],
            "apps_installed": by(installed),
            "user_events": sum(1 for e in evs if e["actor"] == "user"),
            "examiner_events": len(acq), "attacker_events": len(att),
            "notes": notes, "highlights": _highlights(evs, tz)}


def build(events, flash_art):
    power = (flash_art or {}).get("power_off", [])
    tz = get_tz(next((p.get("timezone") for p in power if p.get("timezone")), "UTC"))
    known = known_apps(events)
    periods = []
    for p in power:
        if p.get("timeValid") and p.get("uptime_s"):
            off = parse_iso(p["utc"])
            periods.append({"start": off - _dt.timedelta(seconds=p["uptime_s"]), "end": off,
                            "start_basis": "switched on (switch-off time minus uptime)",
                            "end_basis": "switched off (power-off record)", "events": []})
    dated = sorted((e for e in events if e["ts"] and e["ts_quality"] not in ("unsynced", "day", "unknown")
                    and e["category"] != "fs"), key=_t)
    loose = []
    for e in dated:
        t = _t(e)
        p = next((p for p in periods if p["start"] - TOL_START <= t <= p["end"] + TOL_END), None)
        if p:
            p["events"].append(e)
        elif loose and t - _t(loose[-1]["events"][-1]) <= GAP:
            loose[-1]["events"].append(e)
        else:
            loose.append({"events": [e]})
    for c in loose:
        evs = c["events"]
        kinds = {e["details"].get("kind") for e in evs}
        c["start"], c["end"] = _t(evs[0]), _t(evs[-1])
        c["start_basis"] = ("woke from standby (derived)" if "standby_resume" in kinds
                            else "first recorded activity (no power-on record)")
        if "power_loss" in kinds:
            c["end_basis"] = "lost mains power (derived: no power-off record)"
        elif any(e["actor"] == "examiner" for e in evs):
            c["end_basis"] = "still on at acquisition"
        else:
            c["end_basis"] = "last recorded activity (no power-off record)"
        # activity of only a few system/attacker events (e.g. a lone log line) is not a session
        if not any(e["actor"] in ("user", "examiner") for e in evs):
            c["drop"] = True
    sessions = sorted([p for p in periods + loose if not p.get("drop")], key=lambda s: s["start"])
    out = []
    pre = [p for p in power if not p.get("timeValid")]
    pre_ev = [e for e in events if e["ts_quality"] == "unsynced"]
    if pre or pre_ev:
        d = _describe(sorted(pre_ev, key=_t), known, tz)
        out.append({"id": "S0", "start": "", "end": "", "local": "before first setup (clock not set)",
                    "minutes": round(sum(p.get("uptime_s") or 0 for p in pre) / 60),
                    "start_basis": f"{len(pre)} power-on periods with the clock unset "
                                   f"({', '.join(str(round((p.get('uptime_s') or 0) / 60)) + ' min' for p in pre)})",
                    "end_basis": "switched off (power-off records)", **d})
    for i, s in enumerate(sessions, 1):
        d = _describe(s["events"], known, tz)
        out.append({"id": f"S{i}", "start": iso(s["start"]), "end": iso(s["end"]),
                    "local": f"{_fmt(s['start'], tz)} – {_fmt(s['end'], tz)[-8:]} ({tz.key if hasattr(tz, 'key') else 'UTC'})",
                    "minutes": round((s["end"] - s["start"]).total_seconds() / 60),
                    "start_basis": s["start_basis"], "end_basis": s["end_basis"], **d})
    return out


def finding(sessions):
    items = []
    for s in sessions:
        apps = ", ".join(s["apps_used"]) or "no app use recorded"
        items.append(f"{s['id']}  {s['local']}  [{s['minutes']} min]  on: {s['start_basis']}; "
                     f"off: {s['end_basis']}. Apps: {apps}"
                     + (f". Installed: {', '.join(s['apps_installed'])}" if s["apps_installed"] else "")
                     + (f". {'; '.join(s['notes'])}" if s["notes"] else ""))
    return {"severity": "info", "title": "Usage sessions (when the TV was on and what was done)",
            "text": "Details per session in sessions.html / sessions.csv.", "items": items}


def write(sessions, out):
    write_json(os.path.join(out, "sessions.json"), sessions)
    cols = ["id", "local", "start", "end", "minutes", "start_basis", "end_basis", "apps_used", "apps_installed",
            "user_events", "examiner_events", "attacker_events", "notes", "highlights"]
    with open(os.path.join(out, "sessions.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(cols)
        for s in sessions:
            w.writerow(["; ".join(s[c]) if isinstance(s[c], list) and c != "highlights"
                        else "\n".join(s[c]) if c == "highlights" else s[c] for c in cols])
    with open(os.path.join(out, "sessions.html"), "w", encoding="utf-8") as f:
        f.write(_html(sessions))


def _html(sessions):
    def apps(s):
        return ", ".join(
            f'<a href="apps/{html.escape(appdefs.slug(a))}/report.html">{html.escape(appdefs.name(a))}</a>'
            for a in s.get("app_ids_used", [])) or "—"
    cards = "".join(
        f'<section><h2>{s["id"]} · {html.escape(s["local"])} <span class="m">{s["minutes"]} min</span></h2>'
        f'<p class="m">on: {html.escape(s["start_basis"])} · off: {html.escape(s["end_basis"])}</p>'
        f'<p><b>Apps used:</b> {apps(s)}</p>'
        + (f'<p><b>Installed:</b> {html.escape(", ".join(s["apps_installed"]))}</p>' if s["apps_installed"] else "")
        + "".join(f'<p class="m">{html.escape(n)}</p>' for n in s["notes"])
        + ("<ul>" + "".join(f"<li>{html.escape(h)}</li>" for h in s["highlights"]) + "</ul>" if s["highlights"] else "")
        + "</section>" for s in sessions)
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Usage sessions</title><style>
:root{{--bg:#fafaf9;--fg:#1c1917;--mut:#78716c;--line:#e7e5e4;--a:#1d4ed8;--card:#fff}}
@media (prefers-color-scheme:dark){{:root{{--bg:#1c1917;--fg:#f5f5f4;--mut:#a8a29e;--line:#44403c;--a:#93c5fd;--card:#292524}}}}
body{{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}}main{{max-width:1000px;margin:0 auto;padding:16px}}
section{{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 16px;margin:12px 0}}
h2{{font-size:16px;margin:0 0 4px}}.m{{color:var(--mut);font-weight:400;font-size:13px;margin:2px 0}}a{{color:var(--a)}}
ul{{margin:8px 0 0;padding-left:18px;font-variant-numeric:tabular-nums}}li{{margin:2px 0;overflow-wrap:anywhere}}
</style></head><body><main><h1>Usage sessions</h1>
<p><a href="report.html">← full report</a> · <a href="apps/index.html">per-app timelines</a> · local times; UTC in sessions.csv</p>
{cards}</main></body></html>"""
