"""Wrap a room bake in google.protobuf.BytesValue for CDN delivery."""

import sys
from pathlib import Path


def main():
    payload = Path(sys.argv[1]).read_bytes()
    size = len(payload)
    header = bytearray([0x0A])  # field 1, length-delimited
    while size >= 128:
        header.append((size & 127) | 128)
        size >>= 7
    header.append(size)
    if len(header) + len(payload) > 10_000_000:
        raise ValueError("Split the bake to stay within the CDN compression limit")
    sys.stdout.buffer.write(header)
    sys.stdout.buffer.write(payload)


if __name__ == "__main__":
    main()
