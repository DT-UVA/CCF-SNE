#!/usr/bin/env python3
"""LG webOS TV forensic timeline builder.

Usage (any combination of sources):
  python3 -I tvf.py --logs log.tar --mem mem.img --flash mmcblk0.img --out out/ \
      --examiner-host 10.0.0.10 --examiner-host 145.100.102.92 --examiner-exploit

Evidence files are only read. Partition copies go to --work (default <out>/_work).
"""
import argparse
import datetime as _dt
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from tvf import logs, mem, flash, report, apps  # noqa: E402
from tvf.common import get_tz, log  # noqa: E402


def detect_tz_year(args, work):
    tzname, year = args.tz, args.year
    if tzname == "auto" and args.flash:
        try:
            parts = flash.read_partinfo(args.flash)
            data = next(p for p in parts if p["name"] == "data" and p["fstype"] == "ext4")
            dev = flash.replay_copy(args.flash, data, work, not args.no_replay)
            local = flash.dump(dev, "/tvpower/webos_offhistory", os.path.join(work, "offhistory.json"))
            hist = json.load(open(local))["offHistory"]
            tzname = next((h["timezone"] for h in reversed(hist) if h.get("timezone")), None) or "auto"
            if not year:
                year = max(_dt.datetime.fromtimestamp(h["utc"], _dt.timezone.utc).year
                           for h in hist if h.get("timeValid"))
        except Exception as e:  # noqa: BLE001
            log(f"tz/year detection from flash failed: {e}")
    if not year and args.logs:
        year = None  # determined after log parsing below
    if tzname == "auto":
        log("time zone unknown: using UTC for local-time sources (pass --tz Europe/Amsterdam etc.)")
        tzname = "UTC"
    return tzname, year


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--logs", help="log.tar or extracted /tmp/var/log directory")
    ap.add_argument("--mem", help="RAM image (/dev/mem dump)")
    ap.add_argument("--flash", help="eMMC image (mmcblk0)")
    ap.add_argument("--out", required=True, help="output directory")
    ap.add_argument("--work", help="scratch dir for partition copies (needs ~600 MB)")
    ap.add_argument("--tz", default="auto", help="TV time zone, e.g. Europe/Amsterdam (auto = from flash)")
    ap.add_argument("--cobalt-tz", help="time zone of YouTube/Cobalt log stamps in RAM (default: --tz)")
    ap.add_argument("--year", type=int, help="year for sources that log without one (auto)")
    ap.add_argument("--examiner-host", action="append", default=[], help="IP of your acquisition host(s)")
    ap.add_argument("--examiner-exploit", action="store_true",
                    help="treat SlopBro/second-screen voiceweb launches and ddTV files as examiner activity")
    ap.add_argument("--ioc", action="append", default=[], help="extra indicator string to search RAM for")
    ap.add_argument("--no-replay", action="store_true", help="read ext4 in place (no journal replay, less complete)")
    ap.add_argument("--partitions", default="db8,data,apps", help="ext4 partitions to analyse")
    ap.add_argument("--no-apps", action="store_true", help="skip per-app storage parsing and per-app timelines")
    a = ap.parse_args()
    if not (a.logs or a.mem or a.flash):
        ap.error("give at least one of --logs / --mem / --flash")
    out = os.path.abspath(a.out)
    work = os.path.abspath(a.work or os.path.join(out, "_work"))
    os.makedirs(work, exist_ok=True)
    tzname, year = detect_tz_year(a, work)
    if not year:
        year = _dt.datetime.now().year
    tz = get_tz(tzname)
    cfg = {"tz": tz, "year": year, "examiner_hosts": a.examiner_host, "examiner_exploit": a.examiner_exploit,
           "replay": not a.no_replay, "partitions": tuple(a.partitions.split(",")),
           "cobalt_tz": get_tz(a.cobalt_tz) if a.cobalt_tz else tz, "iocs": list(a.ioc), "apps": not a.no_apps,
           "mem_path": a.mem}
    log(f"time zone {tzname}, year {year}")
    events, flash_art, mem_art = [], None, None
    if a.flash:
        ev, flash_art = flash.run(a.flash, work, out, cfg)
        events += ev
        for u in flash_art.get("findings", {}).get("iocs", []):
            host = re.sub(r"^https?://", "", u).split("/")[0].split(":")[0]
            cfg["iocs"] += [host]
        for s in flash_art.get("suspects", []):
            if s.get("type") == "ELF" and s.get("verdict"):  # distinctive implant file names only
                cfg["iocs"].append(os.path.basename(s["path"].split(":", 1)[1]))
        cfg["iocs"] = sorted(set(i for i in cfg["iocs"] if len(i) >= 6))
    if a.logs:
        events += logs.run(a.logs, work, cfg)
    if a.mem:
        ev, mem_art = mem.run(a.mem, work, cfg)
        events += ev
    meta = {"generated": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "tz": tzname,
            "sources": ", ".join(os.path.basename(p) for p in (a.logs, a.mem, a.flash) if p),
            "examiner_hosts": ", ".join(a.examiner_host) or "-"}
    F, stats = report.write(events, out, mem_art, flash_art, meta)
    log(f"wrote {len(events)} events to {out}/timeline.csv, timeline.jsonl, report.html")
    for f in F:
        log(f"FINDING [{f['severity']}] {f['title']}")
    if not a.no_apps:
        apps.export(out)


if __name__ == "__main__":
    main()
