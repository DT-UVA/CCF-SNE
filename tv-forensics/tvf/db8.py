"""Minimal LevelDB reader (log + .ldb tables, pure-python snappy) for webOS DB8.

DB8 stores objects in its own binary encoding; strings are `\\x04<utf8>\\x00`.
We recover every value, pull out its strings, attribute it to a kind
(e.g. com.webos.service.contentminer.contents:1) and export tables.
"""
import csv
import os
import re
import struct
import urllib.parse
from collections import OrderedDict

from .common import log


def _varint(b, i):
    r = s = 0
    while True:
        c = b[i]
        i += 1
        r |= (c & 0x7F) << s
        if c < 0x80:
            return r, i
        s += 7


def snappy_decompress(b):
    n, i = _varint(b, 0)
    out = bytearray()
    while i < len(b):
        tag = b[i]
        i += 1
        t = tag & 3
        if t == 0:
            ln = tag >> 2
            if ln >= 60:
                nb = ln - 59
                ln = int.from_bytes(b[i:i + nb], "little")
                i += nb
            ln += 1
            out += b[i:i + ln]
            i += ln
            continue
        if t == 1:
            ln = 4 + ((tag >> 2) & 7)
            off = ((tag >> 5) << 8) | b[i]
            i += 1
        elif t == 2:
            ln = (tag >> 2) + 1
            off = int.from_bytes(b[i:i + 2], "little")
            i += 2
        else:
            ln = (tag >> 2) + 1
            off = int.from_bytes(b[i:i + 4], "little")
            i += 4
        if off == 0 or off > len(out):
            raise ValueError("bad snappy offset")
        for _ in range(ln):  # overlapping copies allowed
            out.append(out[-off])
    if len(out) != n:
        raise ValueError("snappy length mismatch")
    return bytes(out)


def _block_entries(blk):
    nres = struct.unpack_from("<I", blk, len(blk) - 4)[0]
    end = len(blk) - 4 - 4 * nres
    i, key = 0, b""
    while i < end:
        shared, i = _varint(blk, i)
        nonshared, i = _varint(blk, i)
        vlen, i = _varint(blk, i)
        key = key[:shared] + blk[i:i + nonshared]
        i += nonshared
        yield key, blk[i:i + vlen]
        i += vlen


def _read_block(f, off, size):
    f.seek(off)
    raw = f.read(size + 5)
    data, ctype = raw[:size], raw[size]
    return snappy_decompress(data) if ctype == 1 else data


def read_ldb(path):
    with open(path, "rb") as f:
        f.seek(-48, 2)
        footer = f.read(48)
        if footer[-8:] != struct.pack("<Q", 0xdb4775248b80fb57):
            return
        _mo, i = _varint(footer, 0)
        _ms, i = _varint(footer, i)
        io_, i = _varint(footer, i)
        is_, i = _varint(footer, i)
        for _k, handle in _block_entries(_read_block(f, io_, is_)):
            bo, j = _varint(handle, 0)
            bs, _ = _varint(handle, j)
            try:
                blk = _read_block(f, bo, bs)
                for k, v in _block_entries(blk):
                    yield k[:-8], v, k[-8] if len(k) >= 8 else None  # strip seq/type
            except (ValueError, IndexError, struct.error):
                continue


def read_log(path):
    data = open(path, "rb").read()
    pos, rec = 0, b""
    while pos + 7 <= len(data):
        blk_left = 32768 - pos % 32768
        if blk_left < 7:
            pos += blk_left
            continue
        _crc, ln, typ = struct.unpack_from("<IHB", data, pos)
        payload = data[pos + 7: pos + 7 + ln]
        pos += 7 + ln
        if typ == 0 and ln == 0:
            continue
        if typ in (1, 2):
            rec = payload
        else:
            rec += payload
        if typ in (1, 4):
            yield from _batch(rec)
            rec = b""


def _batch(b):
    try:
        _seq, cnt = struct.unpack_from("<QI", b, 0)
        i = 12
        for _ in range(cnt):
            tag = b[i]
            i += 1
            kl, i = _varint(b, i)
            k = b[i:i + kl]
            i += kl
            if tag == 1:
                vl, i = _varint(b, i)
                yield k, b[i:i + vl], 1
                i += vl
            else:
                yield k, b"", 0
    except (IndexError, struct.error):
        return


STR_RX = re.compile(rb"\x04([^\x00\x04]{1,4000})\x00")
KIND_RX = re.compile(r"^[a-z][a-zA-Z0-9_.-]+:\d+$")


def strings(v):
    return [s.decode("utf-8", "replace") for s in STR_RX.findall(v)]


def kind_of(strs):
    ks = [s for s in strs if KIND_RX.match(s)]
    return ks[-1] if ks else ""


HEXID = re.compile(r"^([0-9a-f]{3,6}|[0-9a-f-]{36})$")
APPID = re.compile(r"^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)*$")


def contentminer_items(strs):
    """Records are sequences: shelf, [image urls], deeplink, appId, title, 'content'."""
    for i, s in enumerate(strs):
        if s != "content" or i < 3:
            continue
        title, app, link = strs[i - 1], strs[i - 2], strs[i - 3]
        if not title or not APPID.match(app) or not re.search(r"%7B|[=/$]", link):
            continue
        shelf, images = "", []
        for j in range(i - 4, max(-1, i - 10), -1):
            t = strs[j]
            if "://" in t:
                images.append(t)
                continue
            if t and not HEXID.match(t) and t not in ("content", "title"):
                shelf = t
            break
        yield OrderedDict(app=app, shelf=shelf, title=title, deeplink=urllib.parse.unquote(link)[:300],
                          image=images[-1][:300] if images else "")


def export(db_root, outdir):
    rows, seen = [], set()
    for dirpath, _d, files in os.walk(db_root):
        for fn in sorted(files):
            p = os.path.join(dirpath, fn)
            if fn.endswith(".ldb"):
                gen = read_ldb(p)
            elif fn.endswith(".log") and fn[:-4].isdigit():
                gen = read_log(p)
            else:
                continue
            try:
                for k, v, live in gen:
                    strs = strings(v)
                    kind = kind_of(strs)
                    sig = (kind, tuple(strs))
                    if not strs or sig in seen:
                        continue
                    seen.add(sig)
                    rows.append({"file": os.path.relpath(p, db_root), "kind": kind, "deleted": live == 0,
                                 "key": k[:24].hex(), "strings": strs, "raw": v})
            except Exception as e:  # damaged table: keep going
                log(f"db8: {fn}: {e}")
    with open(os.path.join(outdir, "db8_records.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["file", "kind", "deleted", "key_prefix", "strings"])
        for r in rows:
            if r["kind"].startswith("Permission") or "_permissions/" in " ".join(r["strings"][:2]):
                continue
            w.writerow([r["file"], r["kind"], r["deleted"], r["key"], " | ".join(r["strings"])[:4000]])
    # contentminer: what apps pushed to the home screen (incl. 'Continue Watching')
    cm, cmseen = [], set()
    for r in rows:
        if "content" not in r["strings"]:
            continue
        for rec in contentminer_items(r["strings"]):
            rec["source_file"] = r["file"]
            k = (rec["app"], rec["shelf"], rec["title"], rec["deeplink"])
            if k not in cmseen:
                cmseen.add(k)
                cm.append(rec)
    with open(os.path.join(outdir, "contentminer.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["app", "shelf", "title", "deeplink", "image", "source_file"])
        w.writeheader()
        w.writerows(cm)
    notes = [r["strings"] for r in rows if "notificationhistory" in r["kind"]
             and not any(s.startswith("_permissions") for s in r["strings"])]
    kinds = {}
    for r in rows:
        kinds[r["kind"]] = kinds.get(r["kind"], 0) + 1
    log(f"db8: {len(rows)} records, {len(cm)} contentminer items")
    return {"db8_kinds": dict(sorted(kinds.items(), key=lambda x: -x[1])), "contentminer": cm,
            "notification_history": notes}
