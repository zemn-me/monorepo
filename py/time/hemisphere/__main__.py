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
print(json.dumps(zones, indent=2))
