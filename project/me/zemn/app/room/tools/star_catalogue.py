"""Extract the naked-eye star catalogue for the study's WebGL point field."""

import base64
import json
import math
import struct
from pathlib import Path
import sys


def main() -> None:
    catalogue, license_file = map(Path, sys.argv[1:])
    print("/*!\n" + license_file.read_text().strip() + "\n */")
    records = bytearray()
    for star in json.loads(catalogue.read_text())["features"]:
        magnitude = star["properties"]["mag"]
        if magnitude > 7:
            continue
        # Unit J2000 direction at sub-pixel precision. Bake the trigonometry
        # here so opening the room needs just one compact vertex buffer.
        ra, dec = map(math.radians, star["geometry"]["coordinates"])
        direction = (math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec))
        bv = float(star["properties"]["bv"] or 0.65)
        records.extend(struct.pack(
            ">hhhbb",
            *(round(v * 32767) for v in direction),
            round(magnitude * 16),
            round(max(-0.4, min(1.8, bv)) * 64),
        ))
    print("export const brightStars = '" + base64.b64encode(records).decode("ascii") + "';")


if __name__ == "__main__":
    main()
