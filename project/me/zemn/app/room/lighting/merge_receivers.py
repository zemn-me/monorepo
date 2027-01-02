"""Publish immutable pages and a single index from disjoint receiver shards."""
import hashlib
import json
import shutil
import sys
from pathlib import Path


def publish(folder, module, pages):
    def write_index(entries):
        payload = json.dumps(entries, separators=(",", ":")).encode()
        name = hashlib.sha256(payload).hexdigest()+".json"
        (folder / name).write_bytes(payload)
        return name

    if not pages:
        raise ValueError("No lit surface samples")
    sectors = {}
    for entry in pages:
        sector = tuple(v//4 for v in entry[:3])
        sectors.setdefault(sector, []).append(entry)
    name = write_index([[*cell, "/sha256/"+write_index(entries)] for cell, entries in sorted(sectors.items())])
    module.write_text('export const receiverIndex = "/sha256/' + name + '";\n')


def merge(folder, module, *inputs):
    folder.mkdir(exist_ok=True)
    pages = []
    owners = {}
    for source, index in zip(inputs[::2], inputs[1::2], strict=True):
        for entry in json.loads(index.read_text()):
            sector = tuple(v//4 for v in entry[:3])
            if owners.setdefault(sector, source) != source:
                raise ValueError(f"Receiver sector {sector} split across workers")
            name = Path(entry[6]).name
            if not (folder / name).exists():
                shutil.copyfile(source / name, folder / name)
            pages.append(entry)
    publish(folder, module, pages)


if __name__ == "__main__":
    merge(*map(Path, sys.argv[1:]))
