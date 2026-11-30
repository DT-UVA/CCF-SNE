"""Shared helpers: the Event record, time handling, safe artifact output."""
import datetime as _dt
import hashlib
import json
import os
import re
import stat

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

UTC = _dt.timezone.utc

# Event fields (one row per event in timeline.csv / timeline.jsonl)
#   ts          ISO-8601 UTC ("...Z"), or "" when unknown
#   ts_quality  exact | second | minute | day | unsynced | derived | unknown
#   source      logs | mem | flash
#   artifact    file / structure the event came from
#   category    app | playback | content | web | search | power | network | install | security |
#               acquisition | fs | system | notification
#   ts_quality "derived" = computed from other evidence (e.g. standby resume, see flash.power_from_implant)
#   actor       user | system | examiner | attacker | unknown
#   level       info | notable | alert
#   summary     one-line human description
#   details     dict with the raw fields
FIELDS = ["ts", "ts_quality", "source", "artifact", "category", "actor", "level", "summary", "details"]


def event(ts, source, artifact, category, summary, *, actor="unknown", level="info",
          ts_quality="second", **details):
    if isinstance(ts, _dt.datetime):
        if is_unsynced(ts.astimezone(UTC)):
            ts_quality = "unsynced"
        ts = iso(ts)
    return {"ts": ts or "", "ts_quality": ts_quality if ts else "unknown", "source": source,
            "artifact": artifact, "category": category, "actor": actor, "level": level,
            "summary": summary, "details": details}


def iso(dt):
    if dt is None:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def from_epoch(sec, nsec=0):
    return _dt.datetime.fromtimestamp(sec + nsec / 1e9, UTC)


def parse_iso(s):
    s = s.strip().replace("Z", "+00:00")
    dt = _dt.datetime.fromisoformat(s)
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def get_tz(name):
    if not name or name.upper() == "UTC" or ZoneInfo is None:
        return UTC
    return ZoneInfo(name)


def local_to_utc(naive, tz):
    """Interpret a naive datetime as wall-clock time in tz."""
    return naive.replace(tzinfo=tz).astimezone(UTC)


def is_unsynced(dt):
    """webOS boots with the clock at 2023-01-01 until it gets network time."""
    return dt.year == 2023 and dt.month == 1 and dt.day == 1


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def defang(path):
    """Strip execute bits from everything under path (extracted evidence must never run)."""
    for root, dirs, files in os.walk(path):
        for d in dirs:
            os.chmod(os.path.join(root, d), 0o755)
        for fn in files:
            p = os.path.join(root, fn)
            if not os.path.islink(p):
                os.chmod(p, stat.S_IMODE(os.lstat(p).st_mode) & ~0o111 | 0o600)


def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False, default=str)


B64URL = re.compile(r"^[A-Za-z0-9_-]+=*$")


def b64_try(s):
    import base64
    s2 = s + "=" * (-len(s) % 4)
    try:
        out = base64.urlsafe_b64decode(s2)
        txt = out.decode("utf-8")
        if txt.isprintable():
            return txt
    except Exception:
        pass
    return None


def log(msg):
    print(f"[tvf] {msg}", flush=True)
