"""Report the actual browser cases in each of the 30 Bazel executions."""

import collections
from pathlib import Path
import re
import subprocess
import sys

root = Path(
    subprocess.check_output(["bazelisk", "info", "bazel-testlogs"], text=True)
    .strip()
    .splitlines()[-1]
)
specs = {
    "project/me/zemn/testing/testing": {
        "chart URL": r"✓ restores a shared Astrological Chart and saves edits to the same URL(?: \(\d+ ms\))?\s*$",
        **{
            f"{zone} {route}": "✓ hydrates structured data in "
            + re.escape(zone + " on " + route)
            + r"(?: \(\d+ ms\))?\s*$"
            for zone in ("America/Los_Angeles", "Asia/Tokyo")
            for route in ("/", "/article/2026/kasimir")
        },
    },
    "project/me/zemn/testing/journal/journal_test": {
        name: r"--- PASS: " + name + r" \("
        for name in (
            "TestJournalRecordingLocationMaps",
            "TestJournalEndToEnd",
            "TestJournalDuplicateUploadClearsLocalCopy",
        )
    },
}
ansi = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
all_seen = True
for target, expected in specs.items():
    count = collections.Counter()
    for i in range(1, 31):
        path = root / target / f"run_{i}_of_30" / "test.log"
        if not path.is_file():
            print(f"{target} run {i}: test.log unavailable")
            all_seen = False
            continue
        log = ansi.sub("", path.read_text(errors="replace"))
        for name, pattern in expected.items():
            if re.search(pattern, log, re.MULTILINE):
                count[name] += 1
            else:
                print(f"{target} run {i}: no passing result for {name}")
                all_seen = False
    for name in expected:
        print(f"VERIFIED {count[name]}/30 {name}")
sys.exit(0 if all_seen else 1)
