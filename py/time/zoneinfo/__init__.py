"""Representative locations from IANA's zone tables and backward links."""

import re
from pathlib import Path

# A zone.tab position has either minute or second precision on both axes.
_POSITION = re.compile(r"([+-])(\d{2})(\d{2})(\d{2})?([+-])(\d{3})(\d{2})(\d{2})?")


def _degrees(sign: str, degrees: str, minutes: str, seconds: str | None) -> float:
    arcseconds = int(degrees) * 3600 + int(minutes) * 60 + int(seconds or 0)
    return (-arcseconds if sign == "-" else arcseconds) / 3600


def read_locations(country_table: Path, zone_table: Path, backward: Path) -> dict[str, tuple[float, float]]:
    locations = {}
    # Country-specific rows (such as Antigua) have their own locations even if
    # backward links them to another city that keeps the same civil time.
    for table in (country_table, zone_table):
        for line in table.read_text(encoding="utf-8").splitlines():
            fields = line.partition("#")[0].split()
            if not fields:
                continue
            match = _POSITION.fullmatch(fields[1])
            if match is None:
                raise ValueError(f"Invalid coordinates in {table}: {line}")
            lat_sign, lat_d, lat_m, lat_s, lon_sign, lon_d, lon_m, lon_s = match.groups()
            locations[fields[2]] = (
                _degrees(lat_sign, lat_d, lat_m, lat_s),
                _degrees(lon_sign, lon_d, lon_m, lon_s),
            )

    links = {}
    for line in backward.read_text(encoding="utf-8").splitlines():
        fields = line.partition("#")[0].split()
        if fields and fields[0] == "Link":
            _, target, alias = fields
            links[alias] = target
    for alias in links:
        target = alias
        visited = set()
        while target not in locations and target in links:
            if target in visited:
                raise ValueError(f"Cyclic time-zone link at {target}")
            visited.add(target)
            target = links[target]
        if target in locations:
            locations[alias] = locations[target]
    return locations
