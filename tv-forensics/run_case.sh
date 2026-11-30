#!/bin/sh
# Timeline for the 2026-11-30 acquisition of the LG 43UA75006LA.
# Examiner hosts = the team's acquisition machines (SlopBro/ddTV runs).
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
EVID="${EVID:-$HERE/..}"
OUT="${OUT:-$HERE/case-2026-11-30}"
WORK="${WORK:-${TMPDIR:-/tmp}/tvf-work}"

exec python3 -I "$HERE/tvf.py" \
  --logs "$EVID/log.tar" --mem "$EVID/mem.img" --flash "$EVID/mmcblk0.img" \
  --out "$OUT" --work "$WORK" --tz Europe/Amsterdam \
  --examiner-host 10.0.0.1 --examiner-host 10.0.0.10 \
  --examiner-host 145.100.102.91 --examiner-host 145.100.102.92 \
  --examiner-exploit
