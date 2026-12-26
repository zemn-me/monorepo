"""Wrap a room bake in google.protobuf.BytesValue for CDN delivery."""

import sys
from pathlib import Path


def message(payload):
    size = len(payload)
    header = bytearray([0x0A])  # field 1, length-delimited
    while size >= 128:
        header.append((size & 127) | 128)
        size >>= 7
    header.append(size)
    if len(header) + len(payload) > 10_000_000:
        raise ValueError("Split the bake to stay within the CDN compression limit")
    return header + payload


def main():
    payload = Path(sys.argv[1]).read_bytes()
    outputs = sys.argv[2:]
    if not outputs:
        sys.stdout.buffer.write(message(payload))
        return
    for index, output in enumerate(outputs):
        start = index * len(payload) // len(outputs)
        end = (index + 1) * len(payload) // len(outputs)
        Path(output).write_bytes(message(payload[start:end]))


if __name__ == "__main__":
    main()
