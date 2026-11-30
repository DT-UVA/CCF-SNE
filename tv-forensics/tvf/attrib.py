"""Attribute timeline events to the app(s) they concern (used by apps.py and sessions.py)."""
import re

from . import appdefs

ID_KEYS = ("app_id", "foreground", "app", "package", "appId", "targetAppId")


def ids_in(d):
    out = set()
    for k in ID_KEYS:
        v = d.get(k)
        if isinstance(v, str) and v:
            out.add(v)
    data = d.get("data")
    if isinstance(data, dict):
        out |= ids_in(data)
    return out


def known_apps(events):
    """Every app id that occurs anywhere in the timeline, plus the registry."""
    known = set(appdefs.APPS)
    for e in events:
        known |= ids_in(e["details"])
        m = re.search(r"/applications/([A-Za-z0-9._-]+)", e["artifact"])
        if m:
            known.add(m.group(1))
    return known


def attribute(e, known):
    d = e["details"]
    ids = ids_in(d)
    text = " ".join([e["summary"], e["artifact"], str(d.get("example_url", "")), str(d.get("host", "")),
                     str(d.get("url", "")), str(d.get("origin", ""))])
    for m in re.finditer(r"/(?:applications|packages|jail|opkg/info)/([A-Za-z0-9._-]+?)(?:\.control|\.list|/|$)", text):
        ids.add(m.group(1))
    # whole-token id match, so "com.webos.chromecast" does not hit "com.webos.chromecast-settings"
    exact = set(ids) | {k for k in known if k in text and re.search(rf"(?<![\w.-]){re.escape(k)}(?![A-Za-z0-9-])", text)}
    ids |= exact
    for app_id, (_n, fps) in appdefs.APPS.items():
        if app_id in exact:
            ids.add(app_id)
            continue
        # a fingerprint that is just part of another app's id ("webosbrew" in
        # "org.webosbrew.custom-screensaver") is not evidence for this app
        hits = [fp for fp in fps if fp in text]
        if any(not any(fp in x and x != app_id for x in exact) for fp in hits):
            ids.add(app_id)
    if e["source"] == "mem" and ("Cobalt" in e["artifact"] or "MEDIA_STATUS" in e["artifact"]
                                 or "YouTube" in e["artifact"]):
        ids.add("youtube.leanback.v4")
    ids = {i for i in ids if i not in appdefs.SYSTEM_APPS and (i in known or i in appdefs.APPS)}
    if e["category"] == "fs" and not any(f"/{i}" in e["artifact"] for i in ids):
        return set()
    return ids
