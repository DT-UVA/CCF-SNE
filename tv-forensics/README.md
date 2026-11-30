# tv-forensics — LG webOS TV timeline builder

Builds one merged, filterable timeline from the three acquisition products of an
LG webOS TV (tested on webOS 25 / 43UA75006LA):

| input | what it is | parsed by |
|---|---|---|
| `--logs log.tar` | `/tmp/var/log` RAM-disk logs | `tvf/logs.py` |
| `--mem mem.img` | physical RAM (`/dev/mem`) | `tvf/mem.py` |
| `--flash mmcblk0.img` | full eMMC image | `tvf/flash.py`, `tvf/db8.py` |

Any subset of inputs works. Python ≥ 3.9 standard library only, plus
`e2fsprogs` (`debugfs`, `e2image`, `e2fsck`) for the flash image.

```sh
python3 -I tvf.py --logs log.tar --mem mem.img --flash mmcblk0.img --out out/ \
    --work /tmp/tvf-work \
    --examiner-host 10.0.0.10 --examiner-host 145.100.102.92 --examiner-exploit
```

`./run_case.sh` holds the exact invocation for the 2026-11-30 acquisition.

## Evidence handling

* Evidence files are opened read-only. ext4 partitions are copied with
  `e2image -ra -o <offset>` (sparse, used blocks only, ~600 MB total) into `--work`,
  and only those copies get `e2fsck -fy` to replay the journal. A live acquisition
  leaves `needs_recovery` set; without replay the newest directory entries are
  missing (`--no-replay` reads in place instead).
* Everything extracted to `out/extracted` and `out/suspects` has its execute bits
  stripped. **`out/suspects` contains live malware samples. Do not run them.**
* Wi-Fi passphrases in exported connman profiles are replaced with `<redacted>`.

## Outputs (`--out`)

| file | content |
|---|---|
| `report.html` | self-contained report: findings + filterable timeline (search, level, actor, category) |
| `timeline.csv` / `timeline.jsonl` | every event: `ts` (UTC), `ts_quality`, `source`, `artifact`, `category`, `actor`, `level`, `summary`, `details` |
| `findings.json` | rule-based conclusions (implant, exposure, examiner activity, viewing) |
| `fs_timeline.csv` | all files on db8/data/apps with crtime/mtime/ctime/atime (ns, UTC) |
| `db8_records.csv` | every recoverable DB8 (LevelDB) object, as strings, incl. deleted |
| `contentminer.csv` | what apps pushed to the home screen, incl. "Continue Watching" |
| `mem_artifacts.json` | RAM carvings: cast status, YouTube routes/thumbnails, LG home tiles, Twitch, Cobalt log, IOC hits |
| `flash_artifacts.json` | partitions, power-off history, network profiles, download history, suspects, webosbrew state |
| `partitions.json` | decoded LG `partinfo` table |
| `sessions.html`, `sessions.csv`, `sessions.json` | when the TV was on and what was done per period: apps used/installed, searches, sites, playback; how each start/end is known (power-off record, standby resume, power loss, still on at acquisition) |
| `extracted/data/webbrowser/` | the LG browser profile (cookie *values* are never read or reported) |
| `suspects/SHA256SUMS` | hashes of the exported samples; check later with `cd suspects && sha256sum -c SHA256SUMS` |
| `apps/index.csv`, `apps/index.html` | one row per app: installed, first/last user activity, time on screen, launches, playback events |
| `apps/<app_id>/` | per-app `timeline.csv`, `timeline.jsonl`, `summary.json` and `report.html` (only that app's events; file-system events only from the app's own directories) |

The per-app exports are written at the end of every run (skip with `--no-apps`). To redo
them from an existing case without re-parsing the evidence:

```sh
python3 -I tvf_apps.py case-2026-11-30/
```

If you open the case folder as (part of) a VS Code workspace, keep the `.code-workspace`
file outside `--out`: deleting the output folder then deletes the workspace file, and VS Code
restarts all extensions (including any Claude Code session running in that window).

### Event fields

* `actor`: `user` · `system` · `examiner` (your own acquisition, set via
  `--examiner-host` / `--examiner-exploit`) · `attacker` · `unknown`
* `ts_quality`: `exact` (ns/µs stamp) · `second` · `minute` · `day` ·
  `unsynced` (TV clock still at the 2023-01-01 factory value, before NTP) · `unknown` (undated
  artifact, listed at the end)
* `level`: `info` · `notable` · `alert`

## What is recovered

**logs:** app launches (user vs. pre-load vs. network API), foreground sessions with
duration, volume, every playback stream start (codec/resolution/DRM), LG Channels / FAST
streams with decoded channel names, Sports/QCard selections, second-screen pairings,
cast-client connects, toasts, install times from launch points.

**mem:** YouTube MDX/Cast `MEDIA_STATUS` (video IDs, FINISHED + position, queue titles),
YouTube app URL with instance start time and last `watch?v=` route, `logged_in` flag,
YouTube (Cobalt) log lines with timestamps (local time → UTC), thumbnails shown, muted
inline previews, LG home YouTube tiles (`titleText`), Twitch channel names (TV page,
FrankerFaceZ chat room, HLS), IOC presence.

**flash:** partition map; file-system timeline; power-off history; connman profiles
(SSID, DHCP addresses, public-IP detection) and cable plug log; DownloadHistory (incl.
exploit/acquisition downloads); app launch history; webosbrew/root state (root telnetd,
default `alpine` password, update blocking); implant hunt (unknown dot-dirs, 0777
marker files, executables on writable storage, C2 URLs/IPs, Go agent log → events);
`/media/internal/downloads` classification (SlopBro, ddTV); package registration times
(sideloaded dev-mode apps flagged); DB8 contentminer + notification history.
LG browser: sites contacted (first cookie set / last sent, per domain), origins with site
storage, the browser search-box history, open tabs at last exit, browser starts, locale.
LG universal search intents from DB8 (title, content type, offering app, flagged when that
app is not installed), confirmed against RAM when `--mem` is given. Implant capabilities
from Go symbol names. Standby vs. power loss derived from the implant's periodic log line
(a frozen timer across a power-off record = standby; lines stopping with no power-off record
= mains power lost).

**sessions:** switch-on = power-off time − uptime; activity outside recorded on-periods
(after a standby resume, before acquisition) is grouped into its own session. Records from
before first setup (clock unset) are summarised as session S0.

## Caveats

* Cobalt (YouTube) log stamps are local time without year. They are converted with
  `--tz` (auto-detected from the TV's power-off history) and `--year`. Override with
  `--cobalt-tz`.
* RAM carving has no timestamps for most records; such events are `undated`.
* Viewing data inside YouTube/Netflix/Twitch is mostly not on disk. A signed-out
  YouTube keeps no account history.
* Heuristics (implant hunt, Twitch names, LG-tile title pairing) flag candidates. Verify
  them against the raw artifact named in each event.
