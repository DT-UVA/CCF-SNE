"""Analyse a full eMMC image (mmcblk0) of an LG webOS TV.

Read-only on the evidence: ext4 partitions are copied with `e2image -ra -o <offset>`
(sparse, used blocks only) into the work dir, and the copies get their journal
replayed with `e2fsck -fy` (live acquisitions leave `needs_recovery` set, and
without replay recent directory entries are missing). Everything else is read
with `debugfs`.
"""
import csv
import datetime as _dt
import ipaddress
import json
import os
import re
import sqlite3
import struct
import subprocess
import urllib.parse
from collections import Counter, OrderedDict

from .common import (event, from_epoch, iso, local_to_utc, is_unsynced, sha256_file, defang,
                     write_json, log, UTC)
from . import browser, db8, searches, webapps

SRC = "flash"
PARTINFO_OFF = 0x100000
PARTINFO_MAGIC = b"\x16\x07\x12\x20"


# --------------------------------------------------------------------------- partitions
def read_partinfo(img):
    with open(img, "rb") as f:
        f.seek(PARTINFO_OFF)
        d = f.read(0x2000)
        f.seek(0, 2)
        size = f.tell()
    if d[:4] != PARTINFO_MAGIC:
        raise SystemExit("flash: LG partinfo table not found at 0x100000")
    parts, names = [], Counter()
    for s in range(0x50, len(d) - 0x60, 0x60):
        name = d[s:s + 32].split(b"\0")[0].decode(errors="replace")
        if not name or not name.isprintable():
            break
        off, sz = struct.unpack_from("<QQ", d, s + 32)
        fn = d[s + 48:s + 80].split(b"\0")[0].decode(errors="replace")
        names[name] += 1
        uname = name if names[name] == 1 else f"{name}_{names[name]}"
        parts.append({"name": uname, "offset": off, "size": sz, "file": fn})
    with open(img, "rb") as f:
        for p in parts:
            if p["offset"] + 2048 > size:
                p["fstype"] = "beyond-image"
                continue
            f.seek(p["offset"])
            head = f.read(2048)
            if head[1024 + 0x38:1024 + 0x3a] == b"\x53\xef":
                p["fstype"] = "ext4"
                p["last_mounted"] = head[1024 + 0x88:1024 + 0xc8].split(b"\0")[0].decode(errors="replace")
            elif head[:4] == b"hsqs":
                p["fstype"] = "squashfs"
            elif head[:5] == b"Linux":
                p["fstype"] = "hibernation"
            elif not any(head):
                p["fstype"] = "empty-start"
            else:
                p["fstype"] = "raw"
    return parts


def replay_copy(img, part, work, replay=True):
    """Return a debugfs device string for the partition."""
    if not replay:
        return f"{img}?offset={part['offset']}"
    out = os.path.join(work, f"{part['name']}.ext4")
    if not os.path.exists(out):
        log(f"flash: copying {part['name']} ({part['size'] / 2**20:.0f} MB, sparse) and replaying journal")
        subprocess.run(["e2image", "-ra", "-o", str(part["offset"]), img, out], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        r = subprocess.run(["e2fsck", "-fy", out], capture_output=True, text=True)
        with open(out + ".fsck.txt", "w") as f:
            f.write(r.stdout + r.stderr)
        if r.returncode > 2:
            log(f"flash: e2fsck on copy of {part['name']} returned {r.returncode} (see {out}.fsck.txt)")
    return out


# --------------------------------------------------------------------------- debugfs helpers
LS_RX = re.compile(r"^\s*<?(\d+)>?\s+(\d+)\s+\((\d+)\)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+-\w+-\d+ \d+:\d+)\s(.*)$")
TIME_RX = re.compile(r"^\s*(a|c|m|cr)time: 0x([0-9a-f]+)(?::([0-9a-f]+))? --")


def debugfs(dev, cmds):
    r = subprocess.run(["debugfs", "-f", "-", dev], input="\n".join(cmds) + "\n",
                       capture_output=True, text=True, errors="replace")
    return r.stdout


def _ext4_time(sec_hex, extra_hex):
    sec = int(sec_hex, 16)
    if sec >= 1 << 31:
        sec -= 1 << 32
    ns = 0
    if extra_hex:
        extra = int(extra_hex, 16)
        sec += (extra & 3) << 32
        ns = extra >> 2
    return from_epoch(sec, ns)


def walk(dev):
    """Recursive listing + per-inode timestamps (UTC, ns precision)."""
    entries, todo = [], ["/"]
    while todo:
        batch, todo = todo[:300], todo[300:]
        cur = None
        for line in debugfs(dev, [f'ls -l "{p}"' for p in batch]).splitlines():
            if line.startswith("debugfs: ls -l"):
                cur = line.split('"')[1]
                continue
            m = LS_RX.match(line)
            if not m or cur is None:
                continue
            ino, mode, _l, uid, gid, size, _date, name = m.groups()
            if name in (".", ".."):
                continue
            path = cur.rstrip("/") + "/" + name
            entries.append({"path": path, "ino": int(ino), "mode": int(mode, 8), "size": int(size),
                            "uid": int(uid), "gid": int(gid)})
            if mode.startswith("4") and name != "lost+found":
                todo.append(path)
    by_ino = {}
    inos = sorted({e["ino"] for e in entries})
    for i in range(0, len(inos), 2000):
        cur = None
        for line in debugfs(dev, [f"stat <{n}>" for n in inos[i:i + 2000]]).splitlines():
            if line.startswith("Inode:"):
                cur = int(line.split()[1])
                by_ino[cur] = {}
                continue
            m = TIME_RX.match(line)
            if m and cur is not None:
                by_ino[cur][m.group(1) + "time"] = _ext4_time(m.group(2), m.group(3))
    for e in entries:
        e.update(by_ino.get(e["ino"], {}))
    return entries


def dump(dev, path, dest):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    debugfs(dev, [f'dump "{path}" "{dest}"'])
    return dest if os.path.exists(dest) else None


def rdump(dev, path, dest_dir):
    os.makedirs(dest_dir, exist_ok=True)
    debugfs(dev, [f'rdump "{path}" "{dest_dir}"'])
    out = os.path.join(dest_dir, os.path.basename(path.rstrip("/")))
    return out if os.path.exists(out) else None


# --------------------------------------------------------------------------- file-system timeline
NOISY = re.compile(r"/(jail|GPUCache|Code Cache|cobalt/cache|milo-disk-cache|channel_logo|softhsm|"
                   r"igallery|qtshadercache|fontconfig|license/|luna-service2|ls2/roles|admanager/cache|"
                   r"_expanded|lost\+found)|/usr/palm/applications/[^/]+/.+|/var/cache/configurator/")


def fs_rows(part, entries):
    for e in entries:
        t = "dir" if e["mode"] >> 12 == 4 else "link" if e["mode"] >> 12 == 0o12 else "file"
        yield {"partition": part, "path": e["path"], "type": t, "mode": oct(e["mode"] & 0o7777),
               "size": e["size"], "uid": e["uid"], "gid": e["gid"],
               **{k: iso(e.get(k)) for k in ("crtime", "mtime", "ctime", "atime")}}


def fs_events(part, entries, since):
    ev = []
    for e in entries:
        if NOISY.search(e["path"]):
            continue
        is_dir = e["mode"] >> 12 == 4
        cr, mt = e.get("crtime"), e.get("mtime")
        app = re.search(r"/apps/usr/palm/applications/([^/]+)$", e["path"])
        if app and is_dir and cr:
            ev.append(event(cr, SRC, f"{part}:{e['path']}", "install",
                            f"App directory created: {app.group(1)} ({part})", ts_quality="exact",
                            actor="user", path=e["path"]))
            continue
        if is_dir:
            continue
        for kind, t in (("created", cr), ("modified", mt)):
            if not t or (since and t < since) or (kind == "modified" and cr and abs((mt - cr).total_seconds()) < 2):
                continue
            ev.append(event(t, SRC, f"{part}:{e['path']}", "fs", f"File {kind}: {part}:{e['path']} ({e['size']} B)",
                            ts_quality="exact", path=e["path"], size=e["size"]))
    return ev


# --------------------------------------------------------------------------- artifact parsers
def p_offhistory(path, ev):
    try:
        d = json.load(open(path))
    except (OSError, ValueError):
        return []
    rows = []
    for o in d.get("offHistory", []):
        lt = o.get("localtime", {})
        rows.append({"utc": iso(from_epoch(o["utc"])), "timeValid": o.get("timeValid"),
                     "time_source": o.get("systemTimeSource"), "timezone": o.get("timezone"),
                     "local": "{year}-{month:02}-{day:02} {hour:02}:{minute:02}:{second:02}".format(**lt),
                     "uptime_s": o.get("timestamp", {}).get("sec")})
        ev.append(event(from_epoch(o["utc"]), SRC, "data:/tvpower/webos_offhistory", "power",
                        f"TV switched off (uptime {rows[-1]['uptime_s']}s, clock "
                        f"{'valid' if o.get('timeValid') else 'NOT synced'})",
                        ts_quality="exact" if o.get("timeValid") else "unsynced", actor="user", **rows[-1]))
    return rows


def p_connman(root, ev, tz, year):
    profiles = []
    for dirpath, _d, files in os.walk(root):
        for fn in files:
            p = os.path.join(dirpath, fn)
            if fn == "settings" and os.path.basename(dirpath) != "connman":
                kv = {}
                for line in open(p, errors="replace"):
                    if "=" in line:
                        k, v = line.rstrip("\n").split("=", 1)
                        kv[k] = "<redacted>" if k in ("Passphrase", "PSK", "Password") else v
                kv["profile"] = os.path.basename(dirpath)
                profiles.append(kv)
                # redact secrets in the exported copy too
                with open(p, "w") as f:
                    f.write("".join(f"{k}={v}\n" for k, v in kv.items() if k != "profile"))
                if kv.get("Modified"):
                    ev.append(event(_dt.datetime.fromisoformat(kv["Modified"].replace("Z", "+00:00")),
                                    SRC, f"data:/var/lib/connman/{kv['profile']}/settings", "network",
                                    f"Network profile '{kv.get('Name', kv['profile'])}' last connected/modified "
                                    f"(DHCP last address {kv.get('IPv4.DHCP.LastAddress', '?')}"
                                    + (f"; current address {kv['IPv4.local_address']}" if kv.get("IPv4.local_address") else "")
                                    + (f", gateway {kv['IPv4.gateway']}" if kv.get("IPv4.gateway") else "") + ")",
                                    ts_quality="exact", actor="system",
                                    **{k: v for k, v in kv.items() if k != "Passphrase"}))
                for key in ("IPv4.DHCP.LastAddress", "IPv4.local_address"):
                    ip = kv.get(key)
                    try:
                        if ip and ipaddress.ip_address(ip).is_global:
                            ev.append(event("", SRC, f"data:/var/lib/connman/{kv['profile']}/settings",
                                            "security", f"TV received a PUBLIC IPv4 address {ip} on "
                                            f"'{kv.get('Name', kv['profile'])}' (no NAT: services on the TV are "
                                            "reachable from the internet)", level="alert", ip=ip))
                    except ValueError:
                        pass
            elif fn == "normalLog":
                cur = {}
                for line in open(p, errors="replace"):
                    m = re.match(r"(\d+)\.(time|error_code|msg)=(.*)", line.strip())
                    if not m:
                        continue
                    cur.setdefault(m.group(1), {})[m.group(2)] = m.group(3)
                for _i, r in sorted(cur.items(), key=lambda x: int(x[0])):
                    m = re.match(r"(\d\d)/(\d\d)\((\d\d):(\d\d):(\d\d)\)", r.get("time", ""))
                    if not m:
                        continue
                    mo, dd, hh, mi, ss = map(int, m.groups())
                    unsynced = (mo, dd) == (1, 1)
                    y = 2023 if unsynced else year
                    dt = local_to_utc(_dt.datetime(y, mo, dd, hh, mi, ss), tz)
                    ev.append(event(dt, SRC, "data:/var/lib/connman/normalLog", "network",
                                    f"Network: {r.get('msg')} ({r.get('error_code')})",
                                    ts_quality="unsynced" if unsynced else "second", actor="user", **r))
    return profiles


def p_downloads(dbpath, examiner_hosts, ev):
    rows = []
    try:
        c = sqlite3.connect(f"file:{dbpath}?immutable=1", uri=True)
        data = c.execute("select ticket, owner, interface, state, history from DownloadHistory order by ticket").fetchall()
    except sqlite3.Error as e:
        log(f"flash: downloadhistory: {e}")
        return rows
    agg = OrderedDict()
    for ticket, owner, _i, state, hist in data:
        try:
            h = json.loads(hist)
        except (TypeError, ValueError):
            h = {}
        if not isinstance(h, dict):
            h = {}
        url = h.get("sourceUrl") or h.get("url") or ""
        if not url:
            continue
        host = urllib.parse.urlparse(url).hostname or ""
        who = "examiner" if host in examiner_hosts else "system" if host.endswith(("lge.com", "wiselg.com",
                                                                                  "lgtvcommon.com")) else "unknown"
        rows.append({"ticket": ticket, "owner": owner, "state": state, "url": url, "host": host,
                     "target": h.get("target"), "bytes": h.get("amountReceived"), "http": h.get("httpStatus"),
                     "actor": who})
        if owner == "com.webos.app.voiceweb" or who != "system":
            k = (host, owner, who)
            a = agg.setdefault(k, {"n": 0, "files": Counter(), "first": ticket, "last": ticket})
            a["n"] += 1
            a["files"][os.path.basename(urllib.parse.urlparse(url).path)] += 1
            a["last"] = ticket
    for (host, owner, who), a in agg.items():
        ev.append(event("", SRC, "data:/var/luna/data/downloadhistory.db",
                        "acquisition" if who == "examiner" else "security",
                        f"{a['n']} downloads by {owner} from {host} (tickets {a['first']}-{a['last']}): "
                        + ", ".join(f"{f}x{n}" for f, n in a["files"].most_common(6)),
                        actor=who, level="notable" if who == "examiner" else "alert", host=host,
                        files=dict(a["files"])))
    return rows


NETD_LOG_RX = re.compile(r"^(\S+): (\d{4}/\d\d/\d\d \d\d:\d\d:\d\d(?:\.\d+)?) (\w+)\s+(.*)$")
IOC_URL_RX = re.compile(r"https?://[A-Za-z0-9.\-]+(?::\d+)?[^\s\"'<>]*")
IP_RX = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")


BENIGN_URL = re.compile(r"ns\.adobe\.com|www\.w3\.org|purl\.org|schemas\.|rootmy\.tv|github\.com/webosbrew|"
                        r"example\.com|localhost|127\.0\.0\.1")


def _clean_urls(urls):
    out = set()
    for u in urls:
        u = u.rstrip(")}],.;'\"")
        if not BENIGN_URL.search(u):
            out.add(u)
    return sorted(out)


CAPABILITY_RX = [
    ("DDoS floods", r"\b(?:run|flood)(\w*Flood\w*|TCP\w*|UDP\w*|TLS\w*|HTTP\w*|Raw|Chrom\w*|Remna)\b"),
    ("remote shell commands", r"\(\*Agent\)\.runShell\b"),
    ("self-update", r"\(\*Agent\)\.runSelfUpdate\b"),
    ("kills competing botnets", r"\(\*Agent\)\.AntiBotnet\w*"),
    ("kills other loaders", r"\(\*Agent\)\.LoaderKiller\w*"),
    ("LD_PRELOAD hiding library", r"\(\*Agent\)\.PreloadLoop\b|LD_PRELOAD="),
    ("SOCKS5 proxy", r"proxy_socks5|socks5"),
    ("network scanner", r"\(\*Agent\)\.\w*[Ss]can\w*|Scanner"),
    ("C2 address from a blockchain contract (eth_call)", r"chain/resolver\.go|eth_call"),
]


def elf_capabilities(txt):
    caps = []
    for name, rx in CAPABILITY_RX:
        hits = sorted(set(re.findall(rx, txt)))
        if hits:
            if name == "DDoS floods":
                kinds = sorted({h for h in hits if h and h.lower() != "flood"})
                caps.append(f"{name} ({', '.join(kinds[:12])})" if kinds else name)
            else:
                caps.append(name)
    return caps


def power_from_implant(ev, power_off):
    """Use a periodic implant log message as a clock that only runs while the TV is awake.

    A gap of (interval + d) across a power-off record with no 'agent starting' line means the
    process was frozen, not killed: the switch-off was standby (Quick Start) and the TV woke
    d seconds later. If the periodic lines simply stop and no power-off record follows within
    one interval, the TV lost mains power (unplugged / power cut)."""
    lines = sorted((e for e in ev if e["actor"] == "attacker" and e["category"] == "security"
                    and e["details"].get("program") and e["ts"]), key=lambda e: e["ts"])
    if len(lines) < 4:
        return []
    from .common import parse_iso
    by_msg = {}
    for e in lines:
        msg = re.sub(r"^\[[^\]]+\]\s+\w+\s+", "", e["summary"])
        by_msg.setdefault(msg, []).append(parse_iso(e["ts"]))
    msg, ts = max(by_msg.items(), key=lambda x: len(x[1]))
    if len(ts) < 4:
        return []
    gaps = sorted((b - a).total_seconds() for a, b in zip(ts, ts[1:]))
    interval = gaps[len(gaps) // 2]
    starts = [parse_iso(e["ts"]) for e in lines if "agent starting" in e["summary"]]
    offs = sorted(parse_iso(p["utc"]) for p in power_off if p.get("timeValid"))
    out = []
    for a, b in zip(ts, ts[1:]):
        gap = (b - a).total_seconds()
        if gap <= interval * 1.25:
            continue
        off = next((o for o in offs if a < o < b), None)
        if off and not any(a < s < b for s in starts):
            asleep = gap - interval
            resume = off + _dt.timedelta(seconds=asleep)
            out.append(event(resume, SRC, "derived: implant timer vs power-off history", "power",
                             f"TV woke from standby at ~{iso(resume)[11:19]}Z after {int(asleep // 60)}m{int(asleep % 60):02d}s: "
                             f"the 'switch-off' at {iso(off)[11:19]}Z was standby (Quick Start), not a shutdown "
                             f"(implant kept running: '{msg[:40]}' every {int(interval)}s resumed without restart)",
                             actor="user", level="notable", ts_quality="derived", kind="standby_resume",
                             standby_from=iso(off), asleep_s=round(asleep), interval_s=interval))
    last = ts[-1]
    nxt = next((o for o in offs if o > last), None)
    later = any(e["ts"] and e["ts_quality"] not in ("unsynced", "day") and e["category"] != "fs"
                and (parse_iso(e["ts"]) - last).total_seconds() > interval * 1.5 for e in ev)
    # only when the timeline goes on afterwards (otherwise the TV may simply have been seized running)
    if later and (not nxt or (nxt - last).total_seconds() > interval * 1.5):
        out.append(event(last, SRC, "derived: implant timer vs power-off history", "power",
                         f"TV lost mains power between {iso(last)[11:19]}Z and "
                         f"{iso(last + _dt.timedelta(seconds=interval))[11:19]}Z: the implant's {int(interval)}s "
                         "timer stops and no power-off record follows (unplugged or power cut)",
                         actor="unknown", level="notable", ts_quality="derived", kind="power_loss",
                         last_line=iso(last), interval_s=interval))
    ev += out
    return out


def analyse_suspect(local, part_path, tz, ev, findings, hidden=False):
    info = {"path": part_path, "local_copy": local, "size": os.path.getsize(local),
            "sha256": sha256_file(local), "verdict": None}
    head = open(local, "rb").read(4096)
    info["type"] = "ELF" if head[:4] == b"\x7fELF" else "script" if head[:2] == b"#!" else "data"
    txt = open(local, "rb").read(4 << 20).decode("latin-1")
    if info["type"] != "ELF":
        info["urls"] = _clean_urls(IOC_URL_RX.findall(txt))[:50]
        info["ips"] = sorted({ip for ip in IP_RX.findall(txt) if not ip.startswith(("0.", "127.", "255."))})
    else:
        txt = open(local, "rb").read().decode("latin-1")  # Go symbol names sit near the end
        info["go_build"] = bool(re.search(r"Go build|go1\.\d+", txt))
        info["capabilities"] = elf_capabilities(txt)
        info["strings_of_interest"] = sorted(set(re.findall(r"myc2[\w-]*|beacon[\w/]*|web3[\w-]*|stealth[\w ]{0,20}",
                                                            txt)))[:40]
        if hidden:
            info["verdict"] = "ELF executable hidden in a dot-directory (implant)"
    if re.search(r"myc2-|beacon_url|ld\.so\.preload|@reboot", txt):
        info["verdict"] = "malicious loader (C2 agent installer with persistence attempts)"
    # Go-style agent log lines
    for line in txt.splitlines():
        m = NETD_LOG_RX.match(line.strip())
        if not m:
            continue
        prog, ts, lvl, msg = m.groups()
        try:
            naive = _dt.datetime.strptime(ts.split(".")[0], "%Y/%m/%d %H:%M:%S")
        except ValueError:
            continue
        dt = local_to_utc(naive, tz)
        ev.append(event(dt, SRC, part_path, "security", f"[{prog}] {lvl} {msg}", actor="attacker",
                        level="alert", ts_quality="second", program=prog))
        for u in _clean_urls(IOC_URL_RX.findall(msg)):
            findings.setdefault("iocs", set()).add(u)
        info["verdict"] = info["verdict"] or "implant activity log"
    if info["verdict"] or hidden:
        for u in info.get("urls", []):
            findings.setdefault("iocs", set()).add(u)
    return info


KNOWN_TOOL_PATHS = ("/var/lib/webosbrew/", "/home/root/.config", "/home/root/.cache")
KNOWN_HIDDEN = {".pushclient", ".accountmanager", ".service-logger", ".sportsalarm", ".ruleengine", ".iot",
                ".config", ".cache", ".wallpapers", ".sysservice", ".temp", ".unwritable", ".ssh"}


def hunt(part, dev, entries, outdir, tz, ev, findings):
    suspects = []
    for e in entries:
        name = e["path"].rsplit("/", 1)[-1]
        is_dir = e["mode"] >> 12 == 4
        if "/jail/" in e["path"]:
            continue
        if not is_dir and e["size"] == 0 and name.startswith(".") and (e["mode"] & 0o777) == 0o777:
            cr, mt = e.get("crtime"), e.get("mtime")
            if cr:
                ev.append(event(cr, SRC, f"{part}:{e['path']}", "security",
                                f"World-writable empty marker {part}:{e['path']} first created", level="notable",
                                ts_quality="exact", created=iso(cr), modified=iso(mt)))
            if mt and (not cr or abs((mt - cr).total_seconds()) > 2):
                # These .f markers also exist on TVs that were never compromised and here were
                # created during first setup, so a rewrite is not by itself attacker activity.
                ev.append(event(mt, SRC, f"{part}:{e['path']}", "security",
                                f"Marker {part}:{e['path']} rewritten (writer unknown; file first created "
                                f"{iso(cr) or '?'})", level="notable", ts_quality="exact",
                                created=iso(cr), modified=iso(mt)))
            findings.setdefault("markers", []).append(e["path"])
        if is_dir and name.startswith(".") and name not in KNOWN_HIDDEN:
            ev.append(event(e.get("crtime"), SRC, f"{part}:{e['path']}", "security",
                            f"Unknown hidden directory {part}:{e['path']}", level="alert", ts_quality="exact"))
            findings.setdefault("hidden_dirs", []).append(e["path"])
        hidden_parent = any(seg.startswith(".") and seg not in KNOWN_HIDDEN for seg in e["path"].split("/")[1:-1])
        if e["path"].startswith(KNOWN_TOOL_PATHS):
            continue  # rooting tool (Homebrew Channel), reported by p_webosbrew
        if not is_dir and e["size"] > 0 and ((e["mode"] & 0o111 and e["size"] > 1024) or hidden_parent) \
                and not e["path"].endswith((".json", ".txt", ".db")):
            suspects.append((e, hidden_parent))
    infos = []
    for e, hidden in suspects:
        local = dump(dev, e["path"], os.path.join(outdir, "suspects", part + e["path"]))
        if not local:
            continue
        info = analyse_suspect(local, f"{part}:{e['path']}", tz, ev, findings, hidden)
        info.update(created=iso(e.get("crtime")), modified=iso(e.get("mtime")))
        bad = bool(info["verdict"])
        if bad or info["type"] in ("ELF", "script"):
            infos.append(info)
            ev.append(event(e.get("crtime"), SRC, f"{part}:{e['path']}", "security",
                            f"{'Malicious' if bad else 'Unexpected'} {info['type']} on writable storage: "
                            f"{part}:{e['path']} sha256={info['sha256'][:16]}… " + (info["verdict"] or "")
                            + (f"; capabilities: {', '.join(info['capabilities'])}" if info.get("capabilities") else ""),
                            level="alert" if bad else "notable", actor="attacker" if bad else "unknown",
                            ts_quality="exact", **{k: v for k, v in info.items() if k != "local_copy"}))
    defang(os.path.join(outdir, "suspects"))
    # manifest, so a copy that later goes missing or changes is noticed (sha256sum -c SHA256SUMS)
    sdir = os.path.join(outdir, "suspects")
    if os.path.isdir(sdir):
        with open(os.path.join(sdir, "SHA256SUMS"), "w") as f:
            for root, _d, files in os.walk(sdir):
                for fn in sorted(files):
                    if fn != "SHA256SUMS":
                        p = os.path.join(root, fn)
                        f.write(f"{sha256_file(p)}  {os.path.relpath(p, sdir)}\n")
    return infos


def p_webosbrew(prefs_dir, files_by_path, ev, findings):
    flags = sorted(f for f in os.listdir(prefs_dir) if f.startswith(("webosbrew", "devmode"))) if os.path.isdir(prefs_dir) else []
    rooted = any(p.startswith("/var/lib/webosbrew") for p in files_by_path) or bool(flags)
    st = {"rooted_homebrew": rooted, "pref_flags": flags,
          "telnet_root_no_password": rooted and "webosbrew_telnet_disabled" not in flags,
          "sshd_enabled": "webosbrew_sshd_enabled" in flags,
          "root_authorized_keys": "/home/root/.ssh/authorized_keys" in files_by_path,
          "updates_blocked": "webosbrew_block_updates" in flags}
    st["default_root_password_alpine"] = rooted and not st["root_authorized_keys"]
    if rooted:
        ev.append(event("", SRC, "data:/var/lib/webosbrew", "security",
                        "TV is rooted (webOS Homebrew Channel startup hooks present)", level="notable", **st))
    if st["telnet_root_no_password"]:
        ev.append(event("", SRC, "data:/var/luna/preferences", "security",
                        "Homebrew startup.sh starts telnetd -l /bin/sh on boot (no 'webosbrew_telnet_disabled' "
                        "flag): unauthenticated ROOT shell on TCP/23", level="alert", **st))
    findings["webosbrew"] = st
    return st


# --------------------------------------------------------------------------- main
TARGETS_DATA = ["/var/preferences/com.webos.applicationManager/app_launch_history.json", "/tvpower/webos_offhistory",
                "/var/luna/data/downloadhistory.db", "/var/firstUseDate.json", "/lastchannel.json",
                "/var/lib/connman", "/var/lib/webosbrew", "/var/luna/preferences",
                "/iconnectivity/qs_data/history.db", "/var/palm/data/com.webos.appInstallService/installHistory2.db",
                "/var/spool/faultmanager"]


def run(img, work, outdir, cfg):
    tz, year, examiner = cfg["tz"], cfg["year"], set(cfg.get("examiner_hosts", []))
    os.makedirs(outdir, exist_ok=True)
    parts = read_partinfo(img)
    write_json(os.path.join(outdir, "partitions.json"), parts)
    log("flash: " + ", ".join(f"{p['name']}={p['fstype']}" for p in parts if p["fstype"] == "ext4"))
    ev, findings, art = [], {}, {"partitions": parts}
    devs, listing = {}, {}
    for p in parts:
        if p["fstype"] == "ext4" and p["name"] in cfg.get("partitions", ("db8", "data", "apps")):
            devs[p["name"]] = replay_copy(img, p, work, cfg.get("replay", True))
            listing[p["name"]] = walk(devs[p["name"]])
            log(f"flash: {p['name']}: {len(listing[p['name']])} entries")
    # file-system timeline (full, separate file)
    with open(os.path.join(outdir, "fs_timeline.csv"), "w", newline="") as f:
        w = None
        for part, entries in listing.items():
            for row in fs_rows(part, entries):
                if w is None:
                    w = csv.DictWriter(f, fieldnames=list(row))
                    w.writeheader()
                w.writerow(row)
    # pick the analysis window for 'notable' fs events: first-use date if known
    since = None
    ex = os.path.join(outdir, "extracted")
    if "data" in devs:
        dev = devs["data"]
        for t in TARGETS_DATA:
            dest = os.path.join(ex, "data" + os.path.dirname(t))
            rdump(dev, t, dest)
        defang(ex)
        fu = os.path.join(ex, "data/var/firstUseDate.json")
        if os.path.exists(fu):
            try:
                d = json.load(open(fu))["first_use_date"]
                art["first_use_date"] = d
                since = _dt.datetime.fromisoformat(d).replace(tzinfo=UTC) - _dt.timedelta(days=1)
                ev.append(event(_dt.datetime.fromisoformat(d).replace(tzinfo=UTC), SRC, "data:/var/firstUseDate.json",
                                "system", f"First-use (setup) date: {d}", ts_quality="day", actor="user"))
            except (ValueError, KeyError):
                pass
        art["power_off"] = p_offhistory(os.path.join(ex, "data/tvpower/webos_offhistory"), ev)
        art["network_profiles"] = p_connman(os.path.join(ex, "data/var/lib/connman"), ev, tz, year)
        art["downloads"] = p_downloads(os.path.join(ex, "data/var/luna/data/downloadhistory.db"), examiner, ev)
        try:
            art["app_launch_history"] = json.load(open(os.path.join(
                ex, "data/var/preferences/com.webos.applicationManager/app_launch_history.json")))
        except (OSError, ValueError):
            pass
        p_webosbrew(os.path.join(ex, "data/var/luna/preferences"), {e["path"] for e in listing["data"]}, ev, findings)
        art["suspects"] = hunt("data", dev, listing["data"], outdir, tz, ev, findings)
        art["channel_logos"] = sorted(e["path"].rsplit("/", 1)[-1] for e in listing["data"]
                                      if e["path"].startswith("/channel_logo/"))
        art["browser"] = browser.run(dev, listing["data"], ex, ev, rdump)
    if "apps" in devs:
        dev = devs["apps"]
        dl = rdump(dev, "/internal/downloads", os.path.join(ex, "apps/internal"))
        defang(ex)
        art["downloads_folder"] = []
        if dl:
            entries = {e["path"]: e for e in listing["apps"]}
            for fn in sorted(os.listdir(dl)):
                p = os.path.join(dl, fn)
                txt = open(p, "rb").read(1 << 20).decode("latin-1")
                e = entries.get("/internal/downloads/" + fn, {})
                tags = [t for t, rx in (("SlopBro exploit", r"SlopBro"), ("ddTV acquisition", r"ddTV"),
                                        ("disk/RAM dump", r"/dev/mmcblk0|/dev/mem"),
                                        ("homebrew ipk", r"webosbrew|debian-binary")) if re.search(rx, txt)]
                hosts = sorted(set(re.findall(r'REMOTE_HOST\s*=\s*"([^"]+)"', txt)))
                rec = {"file": fn, "size": os.path.getsize(p), "sha256": sha256_file(p), "tags": tags,
                       "remote_hosts": hosts, "modified": iso(e.get("mtime")), "created": iso(e.get("crtime"))}
                art["downloads_folder"].append(rec)
                if tags:
                    who = "examiner" if (set(hosts) & examiner or cfg.get("examiner_exploit")) else "unknown"
                    ev.append(event(e.get("mtime"), SRC, f"apps:/internal/downloads/{fn}",
                                    "acquisition" if who == "examiner" else "security",
                                    f"Downloaded {fn}: {', '.join(tags)}" + (f" -> {', '.join(hosts)}" if hosts else ""),
                                    actor=who, level="notable", ts_quality="exact", **rec))
        for e in listing["apps"]:
            m = re.match(r"^/(cryptofs|developer|system)/apps/var/lib/opkg/info/(.+)\.control$", e["path"])
            if m and e.get("crtime"):
                ev.append(event(e["crtime"], SRC, f"apps:{e['path']}", "install",
                                f"Package registered: {m.group(2)} ({m.group(1)}"
                                f"{', developer-mode / sideloaded' if m.group(1) == 'developer' else ''})",
                                actor="user", ts_quality="exact" if not is_unsynced(e["crtime"]) else "unsynced",
                                level="notable" if m.group(1) == "developer" else "info", package=m.group(2)))
    if "db8" in devs:
        d = rdump(devs["db8"], "/vardb", os.path.join(ex, "db8"))
        defang(ex)
        if d:
            art.update(db8.export(d, outdir))
            installed = {m.group(1) for e in listing.get("apps", [])
                         for m in [re.search(r"/usr/palm/applications/([^/]+)$", e["path"])] if m}
            with open(os.path.join(outdir, "db8_records.csv"), newline="", encoding="utf-8") as f:
                art["universal_search"] = searches.from_db8(csv.DictReader(f), ev, installed or None,
                                                            cfg.get("mem_path"))
            for c in art.get("contentminer", []):
                ev.append(event("", SRC, "db8:contentminer.contents", "content",
                                f"Home-screen content from {c['app']}: [{c['shelf']}] {c['title']}",
                                actor="system", level="notable" if "continue" in c["shelf"].lower() else "info", **c))
    if cfg.get("apps", True):
        art["webapps"] = webapps.run(devs, listing, outdir, ev, rdump, dump)
    art["derived_power"] = [e["summary"] for e in power_from_implant(ev, art.get("power_off", []))]
    for part, entries in listing.items():
        ev += fs_events(part, entries, since)
    if findings.get("iocs"):
        findings["iocs"] = sorted(findings["iocs"])
    art["findings"] = findings
    log(f"flash: {len(ev)} events")
    return ev, art
