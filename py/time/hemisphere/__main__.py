import csv
import json
from os import environ
from typing import Optional

from python.runfiles import runfiles

r = runfiles.Create()


def is_northern_hemisphere(latitude) -> Optional[bool]:
    if latitude.startswith('+'):
        return True
    elif latitude.startswith('-'):
        return False
    else:
        return None

def read_zones(input_file):
    timezone_mapping = {}

    with open(input_file, 'r', encoding='utf-8') as file:
        # Create a CSV reader, skipping lines that start with '#'
        reader = csv.reader((line for line in file if not line.startswith('#')), delimiter='\t')
        for row in reader:
            if len(row) < 3:
                continue  # Skip malformed rows

            coordinates, tz_name = row[1], row[2]
            latitude = coordinates[:7]  # Extract latitude from coordinates
            northern_hemisphere = is_northern_hemisphere(latitude)
            timezone_mapping[tz_name] = northern_hemisphere

    return timezone_mapping


# Prefer zone1970.tab for existing entries, adding country-specific names from zone.tab.
zones = read_zones(r.Rlocation(environ["COUNTRY_ZONE_TAB"]))
zones.update(read_zones(r.Rlocation(environ["ZONE_TAB"])))
# Intl can return older IANA spellings. Keep the coordinates of any alias
# that has its own table entry (for example, Africa/Luanda).
with open(r.Rlocation(environ["TZ_BACKWARD"]), encoding="utf-8") as backward:
    for line in backward:
        fields = line.partition("#")[0].split()
        if len(fields) == 3 and fields[0] == "Link":
            _, target, alias = fields
            if target in zones:
                zones.setdefault(alias, zones[target])

print(json.dumps(zones, indent=2))
