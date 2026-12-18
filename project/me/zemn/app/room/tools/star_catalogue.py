"""Extract the naked-eye star catalogue for the study's WebGL point field."""

import json
from pathlib import Path
import sys


def main() -> None:
    catalogue, license_file = map(Path, sys.argv[1:])
    print("/*!\n" + license_file.read_text().strip() + "\n */")
    print("export const brightStars: number[] = [")
    for star in json.loads(catalogue.read_text())["features"]:
        magnitude = star["properties"]["mag"]
        if magnitude <= 5.5:
            # XHIP J2000 right ascension and declination, magnitude, B-V colour.
            ra, dec = star["geometry"]["coordinates"]
            colour = float(star["properties"]["bv"] or 0.65)
            print(f"  {ra}, {dec}, {magnitude}, {colour},")
    print("];")


if __name__ == "__main__":
    main()
