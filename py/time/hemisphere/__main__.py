import csv
import json
from os import environ

from python.runfiles import runfiles

r = runfiles.Create()


def read_zones(path: str) -> dict[str, bool]:
    zones = {}
    with open(path, encoding="utf-8") as file:
        reader = csv.reader(
            (line for line in file if not line.startswith("#")), delimiter="\t"
        )
        for row in reader:
            if len(row) >= 3 and row[1][0] in "+-":
                zones[row[2]] = row[1].startswith("+")
    return zones


def add_aliases(zones: dict[str, bool], path: str) -> None:
    with open(path, encoding="utf-8") as file:
        links = [line.split()[:3] for line in file if line.startswith("Link")]

    # Preserve geographic entries and resolve aliases, including chained links.
    while links:
        unresolved = []
        for _, target, alias in links:
            if alias in zones:
                continue
            if target in zones:
                zones[alias] = zones[target]
            else:
                unresolved.append(("Link", target, alias))
        if len(unresolved) == len(links):
            break
        links = unresolved


zones = read_zones(r.Rlocation(environ["ZONE_TAB"]))
# zone.tab retains coordinates for countries sharing a modern time zone.
zones.update(read_zones(r.Rlocation(environ["COUNTRY_ZONE_TAB"])))
add_aliases(zones, r.Rlocation(environ["ZONE_BACKWARD"]))
print(json.dumps(zones, indent=2, sort_keys=True))
