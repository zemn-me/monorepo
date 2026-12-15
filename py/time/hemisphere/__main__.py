import json
from os import environ
from pathlib import Path

from python.runfiles import runfiles

from py.time.zoneinfo import read_locations

r = runfiles.Create()
locations = read_locations(
    Path(r.Rlocation(environ["COUNTRY_ZONE_TAB"])),
    Path(r.Rlocation(environ["ZONE_TAB"])),
    Path(r.Rlocation(environ["TZ_BACKWARD"])),
)
print(json.dumps({zone: latitude >= 0 for zone, (latitude, _) in locations.items()}, indent=2))
