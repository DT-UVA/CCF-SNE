"""LG web browser (com.webos.app.browser, Chromium based): data:/webbrowser/chrome.

What it recovers, as user events:
  * sites contacted, per registrable domain, from the Cookies DB (first cookie set /
    last cookie sent). Cookie *values* are never read or exported.
  * origins that kept Session/Local Storage (catches sites without cookies, e.g. php.net)
  * the browser's own search-box history (Local Storage key "search_keyword")
  * open tabs at the last browser exit (Default/Sessions), profile prefs (locale, country)
  * browser starts: Chromium rewrites the LevelDB LOG file of each store at every start
"""
import datetime as _dt
import glob
import json
import os
import re
import sqlite3

from .common import UTC, defang, event, iso, log

SRC = "flash"
APP = "com.webos.app.browser"
ROOT = "/webbrowser/chrome"
CHROME_EPOCH = _dt.datetime(1601, 1, 1, tzinfo=UTC)
TWO_LEVEL_TLDS = ("co.uk", "org.uk", "ac.uk", "com.au", "co.jp", "com.br")


def _chrome_time(us):
    return CHROME_EPOCH + _dt.timedelta(microseconds=us) if us else None


def site_of(host):
    host = host.lstrip(".").lower()
    parts = host.split(".")
    n = 3 if any(host.endswith("." + t) for t in TWO_LEVEL_TLDS) else 2
    return ".".join(parts[-n:])


def cookie_sites(path):
    """Per site: first cookie set, last cookie sent, cookie names. Values are not read."""
    if not os.path.exists(path):
        return []
    con = sqlite3.connect(f"file:{path}?mode=ro&immutable=1", uri=True)
    sites = {}
    try:
        rows = con.execute("SELECT host_key, name, creation_utc, last_access_utc FROM cookies").fetchall()
    finally:
        con.close()
    for host, name, cr, la in rows:
        s = sites.setdefault(site_of(host), {"site": site_of(host), "hosts": set(), "cookies": 0,
                                             "first": None, "last": None})
        s["hosts"].add(host)
        s["cookies"] += 1
        cr, la = _chrome_time(cr), _chrome_time(la)
        s["first"] = min(filter(None, (s["first"], cr)), default=None)
        s["last"] = max(filter(None, (s["last"], la, cr)), default=None)
    out = sorted(sites.values(), key=lambda s: s["first"] or CHROME_EPOCH)
    for s in out:
        s["hosts"] = sorted(s["hosts"])
    return out


ORIGIN_RX = re.compile(rb"(?:namespace-[0-9A-Fa-f_-]+-|META:|_)(https?://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d+)?/?)")
# key and value are separated by a few bytes of LevelDB framing (may include printable bytes)
SEARCH_RX = re.compile(rb"search_keyword.{0,12}?(\[\"[^\]\x00]{0,800}\])", re.S)


def storage(store_dir):
    """Origins with Session/Local Storage, and the browser search-box history."""
    origins, searches = set(), []
    for f in sorted(glob.glob(os.path.join(store_dir, "*.log")) + glob.glob(os.path.join(store_dir, "*.ldb"))):
        if os.path.basename(f).startswith("LOG"):
            continue
        b = open(f, "rb").read()
        origins |= {o.decode().rstrip("/") for o in ORIGIN_RX.findall(b)}
        for m in SEARCH_RX.findall(b):
            try:
                kw = json.loads(m.decode("utf-8", "replace"))
            except ValueError:
                continue
            for k in kw if isinstance(kw, list) else []:
                searches.append({"keyword": str(k), "file": os.path.basename(f)})
    return origins, searches


def open_tabs(path):
    if not os.path.exists(path):
        return []
    txt = open(path, "rb").read().decode("utf-8", "replace")
    return sorted({u for u in re.findall(r"https?://[^\s\"'<>]+", txt)})


def prefs(path):
    try:
        return {p["pref"]: p["value"] for p in json.load(open(path))["prefs"]["child"]}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def run(dev, entries, ex, ev, rdump):
    by_path = {e["path"]: e for e in entries if e["path"].startswith(ROOT)}
    if ROOT not in by_path:
        return {}
    dest = os.path.join(ex, "data/webbrowser")
    rdump(dev, ROOT, dest)
    defang(dest)
    base = os.path.join(dest, "chrome")
    art = {"profile_created": iso(by_path[ROOT].get("crtime"))}
    ev.append(event(by_path[ROOT].get("crtime"), SRC, f"data:{ROOT}", "app",
                    "Web browser used for the first time (browser profile created)", actor="user",
                    level="notable", ts_quality="exact", app_id=APP))
    # browser starts: every start rewrites the LevelDB LOG of each store (LOG.old = the start before)
    starts = set()
    for p, e in by_path.items():
        if re.search(r"/(Session Storage|Local Storage/leveldb|Service Worker/Database)/LOG(\.old)?$", p) and e.get("crtime"):
            starts.add(e["crtime"].replace(microsecond=0))
    art["starts"] = sorted(iso(s) for s in starts)
    for s in sorted(starts):
        ev.append(event(s, SRC, f"data:{ROOT}/*/LOG", "app",
                        "Web browser storage opened (browser start, or the engine opening the profile in the background)",
                        actor="user", ts_quality="second", app_id=APP))
    sess = by_path.get(f"{ROOT}/Default/Sessions")
    if sess and sess.get("mtime"):
        ev.append(event(sess["mtime"], SRC, f"data:{ROOT}/Default/Sessions", "app",
                        "Web browser session state last saved (browser closed or tab changed)",
                        actor="user", ts_quality="exact", app_id=APP))
    art["prefs"] = prefs(os.path.join(base, "Default/Prefs"))
    art["sites"] = []
    for s in cookie_sites(os.path.join(base, "Cookies")):
        art["sites"].append({**s, "first": iso(s["first"]), "last": iso(s["last"])})
        ev.append(event(s["first"], SRC, f"data:{ROOT}/Cookies", "web",
                        f"Browser: {s['site']} contacted (first cookie set; {s['cookies']} cookies, "
                        f"hosts {', '.join(s['hosts'])})", actor="user", level="notable", ts_quality="exact",
                        app_id=APP, site=s["site"], hosts=s["hosts"], url="https://" + s["site"]))
        if s["last"] and s["first"] and (s["last"] - s["first"]).total_seconds() > 60:
            ev.append(event(s["last"], SRC, f"data:{ROOT}/Cookies", "web",
                            f"Browser: {s['site']} last contacted (cookie last sent)", actor="user",
                            ts_quality="exact", app_id=APP, site=s["site"], url="https://" + s["site"]))
    origins, searches = set(), []
    for store in ("Session Storage", "Local Storage/leveldb"):
        o, s = storage(os.path.join(base, store))
        origins |= o
        searches += s
    cookie_sites_set = {s["site"] for s in art["sites"]}
    art["storage_origins"] = sorted(origins)
    for o in sorted(origins):
        if site_of(re.sub(r"^https?://", "", o).split("/")[0].split(":")[0]) not in cookie_sites_set:
            ev.append(event("", SRC, f"data:{ROOT}/Session+Local Storage", "web",
                            f"Browser: {o} visited (site storage present; no cookie, so no time)",
                            actor="user", level="notable", app_id=APP, url=o))
    art["searches"] = searches
    for s in searches:
        f = by_path.get(f"{ROOT}/Local Storage/leveldb/{s['file']}") or by_path.get(f"{ROOT}/Session Storage/{s['file']}")
        before = iso(f.get("mtime")) if f else ""
        ev.append(event("", SRC, f"data:{ROOT}/Local Storage/{s['file']}", "search",
                        f"Browser search box: \"{s['keyword']}\"" + (f" (stored before {before})" if before else ""),
                        actor="user", level="notable", app_id=APP, keyword=s["keyword"], stored_before=before))
    art["open_tabs"] = open_tabs(os.path.join(base, "Default/Sessions"))
    for u in art["open_tabs"]:
        ev.append(event(sess.get("mtime") if sess else "", SRC, f"data:{ROOT}/Default/Sessions", "web",
                        f"Browser tab open at last exit: {u}", actor="user", level="notable",
                        ts_quality="exact", app_id=APP, url=u))
    log(f"browser: {len(art['sites'])} sites with cookies, {len(origins)} storage origins, "
        f"{len(searches)} search-box entries, {len(starts)} starts")
    return art
