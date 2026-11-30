"""Merge events from all sources, derive findings, write CSV / JSONL / HTML."""
import csv
import html
import json
import os
from collections import Counter, defaultdict

from .common import FIELDS, write_json
from . import sessions


def enrich(events, mem_art, flash_art):
    logos = (flash_art or {}).get("channel_logos", [])
    titles = {}
    for t in (mem_art or {}).get("lg_home_youtube_tiles", []):
        if not t.get("ambiguous"):
            titles[t["videoId"]] = t["title"]
    for c in (mem_art or {}).get("cast_status", []):
        if c.get("title") and c.get("image_video"):
            titles[c["image_video"]] = c["title"]
    for e in events:
        d = e["details"]
        if e["category"] == "playback" and d.get("channel_hints"):
            hits = sorted({lg.rsplit(".", 1)[0] for lg in logos for h in d["channel_hints"] if h and h in lg})
            if hits:
                d["logo_match"] = hits
                e["summary"] += f" [channel logo: {', '.join(hits)}]"
        for key in ("videoId", "contentId"):
            v = d.get(key)
            if v and v in titles and titles[v] not in e["summary"]:
                e["summary"] += f" — \"{titles[v]}\""
    return events


def findings(events, mem_art, flash_art):
    F = []
    fa, ma = flash_art or {}, mem_art or {}
    ff = fa.get("findings", {})
    sec = [e for e in events if e["actor"] == "attacker" and e["ts"]]
    if fa.get("suspects") or ff.get("hidden_dirs") or ff.get("markers"):
        first = min((e["ts"] for e in sec), default="?")
        last = max((e["ts"] for e in sec), default="?")
        F.append({"severity": "critical", "title": "Malware / implant found on the TV",
                  "text": f"Attacker activity from {first} to {last} (UTC). Hidden dirs: "
                          f"{', '.join(ff.get('hidden_dirs', [])) or '-'}; marker files: "
                          f"{', '.join(ff.get('markers', [])) or '-'}.",
                  "items": [{k: s.get(k) for k in ("path", "type", "sha256", "verdict", "created")} for s in fa.get("suspects", [])],
                  "iocs": ff.get("iocs", [])})
        live = {k: v for k, v in ma.get("iocs", {}).items() if v}
        if ma:
            F.append({"severity": "high" if live else "info", "title": "Was the implant running at RAM capture?",
                      "text": ("Yes: indicators present in RAM: " + ", ".join(live)) if live else
                      "No implant indicators in the RAM image: it was not running at acquisition time."})
    wb = ff.get("webosbrew") or {}
    pub = [e for e in events if "PUBLIC IPv4" in e["summary"]]
    if wb.get("telnet_root_no_password") or pub:
        F.append({"severity": "critical" if (wb.get("telnet_root_no_password") and pub) else "high",
                  "title": "Likely infection vector: internet-exposed root shell",
                  "text": ("Homebrew Channel starts an unauthenticated root telnetd (TCP/23) at boot. " if wb.get("telnet_root_no_password") else "")
                          + ("Default root password 'alpine' is set (no authorized_keys). " if wb.get("default_root_password_alpine") else "")
                          + (" ".join(e["summary"] for e in pub))})
    acq = [e for e in events if e["actor"] == "examiner"]
    if acq:
        ts = sorted(e["ts"] for e in acq if e["ts"])
        F.append({"severity": "info", "title": "Examiner / acquisition activity (excluded from user activity)",
                  "text": f"{len(acq)} events" + (f", dated {ts[0]} … {ts[-1]}" if ts else "") +
                          ". Includes SlopBro/ddTV downloads and second-screen exploit launches."})
    # viewing
    view = []
    for c in ma.get("cast_status", []):
        if c.get("idleReason") == "FINISHED":
            view.append(f"YouTube: a video FINISHED at {c.get('currentTime')}s")
        if c.get("contentId") and c.get("listId"):
            view.append(f"YouTube receiver played {c['contentId']} (playlist {c['listId']})")
        if c.get("title"):
            view.append(f"YouTube queue item #{c.get('currentIndex')}: {c['title']} — {c.get('subtitle')} ({c.get('image_video')})")
    for w in ma.get("watch_routes", []):
        view.append(f"YouTube last route: watch?v={w['videoId']} list={w['list']} (instance start {w['start_time']})")
    if ma.get("yt_logged_in"):
        view.append(f"YouTube logged_in flag(s) in RAM: {', '.join(ma['yt_logged_in'])} (0 = signed out: no account history exists)")
    for t in ma.get("twitch", []):
        view.append(f"Twitch channel: {t['channel']} ({', '.join(k for k in t if k != 'channel')})")
    for e in events:
        if e["category"] in ("content", "playback") and e["level"] == "notable" and e["ts"] and e["actor"] == "user":
            view.append(f"{e['ts']}  {e['summary']}")
    for c in fa.get("contentminer", []):
        if "continue" in c["shelf"].lower():
            view.append(f"{c['app']} 'Continue Watching': {c['title']}")
    if view:
        F.append({"severity": "info", "title": "Viewing activity recovered", "items": list(dict.fromkeys(view))})
    sw = [f"{e['ts'][:19].replace('T', ' ') + 'Z  ' if e['ts'] else '(undated)  '}{e['summary']}"
          for e in events if e["category"] in ("search", "web") and e["level"] != "info"]
    if sw:
        F.append({"severity": "info", "title": "Searches and web browsing", "items": list(dict.fromkeys(sw))})
    sess = defaultdict(float)
    for e in events:
        if e["details"].get("duration_s") and e["details"].get("app_id"):
            sess[e["details"]["app_id"]] += e["details"]["duration_s"]
    if sess:
        F.append({"severity": "info", "title": "Foreground time per app (from logs)",
                  "items": [f"{a}: {int(s // 60)}m{int(s % 60):02d}s" for a, s in sorted(sess.items(), key=lambda x: -x[1])]})
    return F


def write(events, out, mem_art=None, flash_art=None, meta=None):
    os.makedirs(out, exist_ok=True)
    events = enrich(events, mem_art, flash_art)
    events.sort(key=lambda e: (e["ts"] == "", e["ts"], e["source"]))
    with open(os.path.join(out, "timeline.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(FIELDS)
        for e in events:
            w.writerow([e[k] if k != "details" else json.dumps(e[k], ensure_ascii=False, default=str) for k in FIELDS])
    with open(os.path.join(out, "timeline.jsonl"), "w", encoding="utf-8") as f:
        for e in events:
            f.write(json.dumps(e, ensure_ascii=False, default=str) + "\n")
    F = findings(events, mem_art, flash_art)
    if flash_art:
        S = sessions.build(events, flash_art)
        if S:
            sessions.write(S, out)
            F.insert(0, sessions.finding(S))
    write_json(os.path.join(out, "findings.json"), F)
    if mem_art:
        write_json(os.path.join(out, "mem_artifacts.json"), mem_art)
    if flash_art:
        write_json(os.path.join(out, "flash_artifacts.json"), flash_art)
    with open(os.path.join(out, "report.html"), "w", encoding="utf-8") as f:
        f.write(render_html(events, F, meta or {}))
    stats = Counter((e["source"], e["category"]) for e in events)
    return F, stats


def render_html(events, F, meta):
    data = json.dumps([{k: e[k] for k in FIELDS} for e in events], ensure_ascii=False, default=str)
    data = data.replace("</", "<\\/")
    fhtml = []
    for x in F:
        body = f"<p>{html.escape(x.get('text', ''))}</p>" if x.get("text") else ""
        if x.get("items"):
            body += "<ul>" + "".join(f"<li>{html.escape(json.dumps(i, ensure_ascii=False) if isinstance(i, dict) else str(i))}</li>"
                                     for i in x["items"]) + "</ul>"
        if x.get("iocs"):
            body += "<p><b>IOCs:</b></p><ul>" + "".join(f"<li><code>{html.escape(i)}</code></li>" for i in x["iocs"]) + "</ul>"
        fhtml.append(f'<details class="f {x["severity"]}" open><summary><span class="sev">{x["severity"]}</span> '
                     f'{html.escape(x["title"])}</summary>{body}</details>')
    m = html.escape(json.dumps(meta, ensure_ascii=False))
    return TEMPLATE.replace("%FINDINGS%", "\n".join(fhtml)).replace("%DATA%", data).replace("%META%", m)


TEMPLATE = r"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>TV Forensic Timeline</title>
<style>
:root{--bg:#fafaf9;--fg:#1c1917;--mut:#78716c;--line:#e7e5e4;--card:#fff;--alert:#b91c1c;--notable:#a16207;--info:#57534e;
--crit-bg:#fef2f2;--high-bg:#fff7ed;--info-bg:#f5f5f4;--ex:#1d4ed8;--atk:#b91c1c;--usr:#15803d}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#1c1917;--fg:#f5f5f4;--mut:#a8a29e;--line:#44403c;--card:#292524;
--alert:#f87171;--notable:#facc15;--info:#d6d3d1;--crit-bg:#3f1d1d;--high-bg:#3b2a12;--info-bg:#292524;--ex:#93c5fd;--atk:#f87171;--usr:#86efac}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}
main{max-width:1400px;margin:0 auto;padding:16px}
h1{font-size:20px;margin:0 0 4px}.meta{color:var(--mut);font-size:12px;margin-bottom:16px;word-break:break-all}
details.f{border:1px solid var(--line);border-radius:8px;margin:8px 0;padding:8px 12px;background:var(--card)}
details.critical{background:var(--crit-bg)}details.high{background:var(--high-bg)}details.info{background:var(--info-bg)}
.sev{text-transform:uppercase;font-size:11px;font-weight:700;margin-right:6px}
.critical .sev,.high .sev{color:var(--alert)}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:16px 0 8px;position:sticky;top:0;background:var(--bg);padding:8px 0}
.bar input[type=search]{flex:1;min-width:180px;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)}
.bar select{padding:5px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}
th{font-size:12px;color:var(--mut)}td.ts{white-space:nowrap;font-family:ui-monospace,monospace;font-size:12px}
tr.alert td.s{color:var(--alert);font-weight:600}tr.notable td.s{color:var(--notable)}
.a-examiner{color:var(--ex)}.a-attacker{color:var(--atk);font-weight:600}.a-user{color:var(--usr)}
.det{font-family:ui-monospace,monospace;font-size:11px;color:var(--mut);white-space:pre-wrap;word-break:break-all;display:none}
tr.open .det{display:block}td.s{cursor:pointer}.q{color:var(--mut);font-size:11px}
</style></head><body><main>
<h1>TV forensic timeline</h1><div class="meta" id="meta"></div>
%FINDINGS%
<div class="bar"><input type="search" id="q" placeholder="Filter (text, app, video id, IP…)">
<select id="lvl"><option value="">all levels</option><option value="notable">notable+</option><option value="alert">alerts</option></select>
<select id="act"><option value="">all actors</option><option>user</option><option>system</option><option>examiner</option><option>attacker</option><option>unknown</option></select>
<select id="cat"><option value="">all categories</option></select>
<label><input type="checkbox" id="nofs" checked> hide file-system events</label><span id="n" class="q"></span></div>
<div class="wrap"><table><thead><tr><th>UTC</th><th>src</th><th>category</th><th>actor</th><th>event (click for details)</th></tr></thead><tbody id="tb"></tbody></table></div>
</main>
<script type="application/json" id="data">%DATA%</script>
<script>
const D=JSON.parse(document.getElementById('data').textContent),meta=%META%;
document.getElementById('meta').textContent=Object.entries(meta).map(([k,v])=>k+': '+v).join(' · ');
const cats=[...new Set(D.map(e=>e.category))].sort(),cs=document.getElementById('cat');
cats.forEach(c=>{const o=document.createElement('option');o.textContent=c;cs.appendChild(o)});
const tb=document.getElementById('tb'),$=id=>document.getElementById(id);
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function draw(){const q=$('q').value.toLowerCase(),l=$('lvl').value,a=$('act').value,c=$('cat').value,nofs=$('nofs').checked;
const rank={info:0,notable:1,alert:2};let rows=[],n=0;
for(const e of D){if(nofs&&e.category==='fs')continue;if(l&&rank[e.level]<rank[l])continue;if(a&&e.actor!==a)continue;if(c&&e.category!==c)continue;
const txt=(e.summary+' '+e.artifact+' '+JSON.stringify(e.details)).toLowerCase();if(q&&!txt.includes(q))continue;
if(++n>5000)continue;
rows.push(`<tr class="${e.level}"><td class="ts">${esc(e.ts||'(undated)')}<div class="q">${esc(e.ts_quality)}</div></td><td>${esc(e.source)}</td><td>${esc(e.category)}</td><td class="a-${esc(e.actor)}">${esc(e.actor)}</td><td class="s">${esc(e.summary)}<div class="q">${esc(e.artifact)}</div><div class="det">${esc(JSON.stringify(e.details,null,1))}</div></td></tr>`)}
tb.innerHTML=rows.join('');$('n').textContent=n+' events'+(n>5000?' (first 5000 shown)':'')}
tb.addEventListener('click',ev=>{const td=ev.target.closest('td.s');if(td)td.parentElement.classList.toggle('open')});
['q','lvl','act','cat','nofs'].forEach(id=>$(id).addEventListener('input',draw));draw();
</script></body></html>"""
