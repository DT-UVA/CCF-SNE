"""LG universal search ("Search" / com.webos.app.discovery) history.

webOS keeps the last search intents as DB8 objects whose fields include the marker
"tv_search_title", e.g.
    tvshow | select | com.wbd.hbomax | tv_search_title | search | 8625 | Game of Thrones | ...
(content type, action, app that offers the result, ..., title). The same objects are
often still in RAM. The records carry no readable time stamp.
"""
import os
import re

from .common import event

NOISE = {"title", "search", "select", "CONTS", "other", "original", "tv_search_title"}


def parse(fields):
    """fields: the printable strings of one record, in order."""
    if "tv_search_title" not in fields:
        return None
    i = fields.index("tv_search_title")
    head = fields[:i]
    rec = {"content_type": head[0] if head else "", "action": "", "app": ""}
    for f in head[1:]:
        if f in ("select", "search", "play", "launch"):
            rec["action"] = f
        elif re.fullmatch(r"[a-z][\w-]*(\.[\w-]+)+", f):
            rec["app"] = f
    if rec["content_type"] == "search" and not rec["action"]:
        rec["action"] = "search screen"
    words = [f for f in fields[i + 1:]
             if re.search(r"[A-Za-z]{2}", f) and f not in NOISE and "://" not in f and "|" not in f
             and not re.fullmatch(r"[0-9a-f]{3,5}|[\w-]+(\.[\w-]+){2,}|bolt-[\w-]+.*", f)]
    rec["title"] = words[0] if words else ""
    people = [w for w in words[1:] if re.fullmatch(r"[A-Z][\w'’-]+( [A-Z][\w'’.-]+){1,3}", w) and w != rec["title"]]
    rec["people"] = list(dict.fromkeys(people))[:30]
    return rec


def summary(rec, installed):
    if not rec["title"]:
        return f"LG Search opened ({rec['app'] or 'search app'})"
    s = f"LG Search: {rec['action'] or 'result'} {rec['content_type']} \"{rec['title']}\""
    if rec["app"]:
        s += f" -> offered by {rec['app']}"
        if installed is not None and rec["app"] not in installed:
            s += " (app NOT installed on this TV)"
    return s


def from_db8(rows, ev, installed=None, mem_path=None):
    """rows: iterable of dicts with 'strings' ('a | b | c') and 'file' (db8_records.csv rows)."""
    out, seen = [], set()
    for r in rows:
        if "tv_search_title" not in r["strings"]:
            continue
        rec = parse([f.strip() for f in r["strings"].split(" | ")])
        if not rec:
            continue
        key = (rec["content_type"], rec["action"], rec["app"], rec["title"])
        if key in seen:
            continue
        seen.add(key)
        rec["db8_file"] = r.get("file", "")
        out.append(rec)
    confirm_in_mem(mem_path, out)
    for rec in out:
        s = summary(rec, installed) + (" [also in RAM]" if rec.get("in_ram") else "")
        ev.append(event("", "flash", f"db8:{rec['db8_file']} (search intent)", "search", s,
                        actor="user", level="notable" if rec["title"] else "info",
                        **{k: v for k, v in rec.items() if k != "people"}))
    return out


def confirm_in_mem(mem_path, recs):
    """Mark each DB8 search whose title also sits next to a search-intent marker in RAM.

    The in-memory objects are binary DB8 encodings; carving them free-form gives junk, so
    RAM is only used to confirm what DB8 already holds (it shows the intent was loaded on the
    boot that was captured)."""
    import mmap
    titles = [r for r in recs if r.get("title")]
    if not titles or not mem_path or not os.path.exists(mem_path):
        return recs
    with open(mem_path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        for hit in re.finditer(rb"tv_search_title", m):
            win = m[max(0, hit.start() - 400): hit.end() + 400]
            for r in titles:
                if r["title"].encode() in win:
                    r["in_ram"] = r.get("in_ram", 0) + 1
    return recs
