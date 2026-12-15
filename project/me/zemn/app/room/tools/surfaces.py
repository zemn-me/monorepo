"""Render seamless, seeded surface albedos in sRGB at build time."""
import math
from pathlib import Path
import random
import struct
import sys
import zlib

SIZE = 512
rng = random.Random(1690)
grain = [[rng.uniform(-1, 1) for _ in range(64)] for _ in range(64)]


def noise(x, y):
    ix, iy = math.floor(x), math.floor(y)
    u, v = x - ix, y - iy
    u, v = u*u*(3-2*u), v*v*(3-2*v)
    top, bottom = grain[iy % 64], grain[(iy+1) % 64]
    left, right = ix % 64, (ix+1) % 64
    return (1-v)*((1-u)*top[left]+u*top[right]) + v*((1-u)*bottom[left]+u*bottom[right])


def colour(material, x, y):
    u, v = x/SIZE, y/SIZE
    speck = rng.uniform(-1, 1)
    if material in ('walnut', 'floorboards'):
        row = int(v*8)
        phase = row*7 if material == 'floorboards' else 0
        bend = noise(u*4, v*8)*.028 + .015*math.cos(math.tau*u)
        rings = math.sin(math.tau*(65*(v+bend)+noise(4*u, 16*v)+phase))
        value = 9*rings + 7*noise(8*u+phase, 64*v) + 4*speck
        if material == 'floorboards':
            value += 8*math.sin(row*17)
            if y % 64 < 2 or (x + row*173) % 256 < 2:
                value -= 30
            return (131, 96, 65), value
        return (132, 89, 57), value
    if material == 'plaster':
        return (116, 133, 121), 5*noise(8*u, 8*v)+3*noise(32*u, 32*v)+3*speck
    pores = abs(noise(64*u, 64*v))
    return (62, 66, 54), 9*pores-7*(pores < .11)+3*speck


def chunk(name, data):
    return struct.pack('>I', len(data))+name+data+struct.pack('>I', zlib.crc32(name+data))


def render(folder, name):
    pixels = bytearray()
    for y in range(SIZE):
        pixels.append(0)
        for x in range(SIZE):
            rgb, shade = colour(name, x, y)
            pixels.extend(round(c+shade) for c in rgb)
    header = struct.pack('>IIBBBBB', SIZE, SIZE, 8, 2, 0, 0, 0)
    (folder / (name+'.png')).write_bytes(
        b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header)
        + chunk(b'IDAT', zlib.compress(pixels, 9)) + chunk(b'IEND', b''))


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    for name in ('walnut', 'floorboards', 'plaster', 'leather'):
        render(folder, name)
