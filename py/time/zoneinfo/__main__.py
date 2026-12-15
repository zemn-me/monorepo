"""Emit a TypeScript lookup table for the shared time-zone coordinates library."""

import json
import sys
from pathlib import Path

from py.time.zoneinfo import read_locations


if __name__ == "__main__":
    locations = read_locations(*(Path(arg) for arg in sys.argv[1:]))
    print("export const locations = new Map<string, readonly [number, number]>([")
    for name, point in sorted(locations.items()):
        print(f"  [{json.dumps(name)}, {json.dumps(point)}],")
    print("]);")
