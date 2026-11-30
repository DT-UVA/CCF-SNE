#!/usr/bin/env python3
"""Per-app timelines from an existing case directory (output of tvf.py).

  python3 -I tvf_apps.py case-2026-11-30/
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tvf import apps  # noqa: E402

if __name__ == "__main__":
    if len(sys.argv) != 2 or not os.path.exists(os.path.join(sys.argv[1], "timeline.jsonl")):
        sys.exit(__doc__)
    apps.export(sys.argv[1])
