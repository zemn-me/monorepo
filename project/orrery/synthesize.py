#!/usr/bin/env python3
"""Seeded modal synthesis. Frequencies are Hz, decay times are seconds."""
from array import array
import math
from pathlib import Path
import random
import sys
import wave

RATE = 24000

def impact(samples, at, modes, level, circular=False):
    """Impulse response of a bank of damped, slightly inharmonic modes."""
    for frequency, decay, strength in modes:
        damping = math.exp(-1 / (RATE * decay))
        coefficient = 2 * damping * math.cos(math.tau * frequency / RATE)
        prev = 0.0
        value = level * strength * math.sin(math.tau * frequency / RATE)
        size = round(RATE * decay * 7)
        if not circular:
            size = min(size, len(samples) - at)
        for offset in range(size):
            samples[(at + offset) % len(samples)] += value
            prev, value = value, coefficient * value - damping * damping * prev

def contact(samples, at, rng, level, decay, cutoff):
    """A short, band-limited force burst from many unresolved contacts."""
    envelope = level
    fall = math.exp(-1 / (RATE * decay))
    alpha = 1 - math.exp(-math.tau * cutoff / RATE)
    low = smooth = 0.0
    for i in range(round(6 * decay * RATE)):
        low += alpha * (rng.uniform(-1, 1) - low)
        smooth += .055 * (low - smooth)
        samples[(at + i) % len(samples)] += envelope * (low - smooth)
        envelope *= fall


def damp(samples, cutoff, periodic=False):
    """Two lossy stages approximate transmission through the sash or case."""
    alpha = 1 - math.exp(-math.tau * cutoff / RATE)
    first = second = 0.0
    for i in range(-512 if periodic else 0, len(samples)):
        first += alpha * (samples[i] - first)
        second += alpha * (first - second)
        if i >= 0:
            samples[i] = second
    return samples


def clock(tock):
    rng = random.Random(1769 if tock else 1481)
    samples = [0.0] * (RATE // 4)
    # Opposite pallets excite the same movement and wooden case. The release
    # and landing have different strengths and a measurable gap between them.
    contacts = [(0, .75), (.007, .35), (.031 if tock else .028, 1.0)]
    for seconds, force in contacts:
        at = round(seconds * RATE)
        contact(samples, at, rng, force * 1.7, .010, 3100 if tock else 3600)
        modes = [(478, .029, .27), (579, .034, .26), (1030, .018, .18),
                 (1390, .013, .18), (2310, .014, .37), (3450, .009, .17)]
        for hz, decay, amplitude in modes:
            impact(samples, at, [(hz, decay, amplitude * rng.uniform(.75, 1.25))], force)
    return damp(samples, 3300)


def paper(rng):
    samples = [0.0] * round(.43 * RATE)
    for i in range(95):
        t = rng.betavariate(2, 2)
        pitch = rng.uniform(1250, 3400)
        # Buckling ridges release brief crackles as a sheet curves and settles.
        impact(samples, round(t*.38*RATE), [(pitch,.002,.7),(pitch*1.73,.0013,.5)],
               rng.uniform(.05,.56) * (.4 + .6*math.sin(t*math.pi)))
    return samples

def binding(mass):
    samples = [0.0] * round(.42 * RATE)
    # For the same contact stiffness, resonance falls with the square root of mass.
    fundamental = 135 * math.sqrt(.22 / mass)
    impact(samples, 0, [(fundamental,.040,1),(fundamental*2.43,.019,.49),(820,.008,.18)], .65)
    impact(samples, round(.014*RATE), [(310,.012,.3),(1540,.004,.27)], .35)
    return samples

def rain(rng):
    duration = 19
    samples = [0.0] * (RATE * duration)
    # Filter the combined patter on the rest of the sash as heard indoors.
    # Warm up with the end of the same noise stream to make the bed periodic.
    noise = [rng.uniform(-1, 1) for _ in samples]
    low = broad = rumble = 0.0
    for i in range(-2048, len(samples)):
        low += .052 * (noise[i] - low)
        broad += .48 * (noise[i] - broad)
        rumble += .02 * (low - rumble)
        if i >= 0:
            swell = 1 + .18 * math.sin(math.tau * i / len(samples) * 3)
            samples[i] = swell * (.55 * (low - rumble) + .095 * broad)
    # Each near drop loads a different point of the pane. Larger drops have
    # longer contact times, and couple more strongly to low bending modes.
    modes = [(195, 1, 1), (351, 2, 1), (572, 1, 2), (824, 3, 1),
             (1215, 2, 3), (1820, 4, 3)]
    for _ in range(duration * 37):
        at = rng.randrange(len(samples))
        radius = min(2.3, .4 + rng.expovariate(2))
        force = radius ** 1.8
        x, y = rng.random(), rng.random()
        contact(samples, at, rng, force, .0025 + .0015 * radius, 3900 / radius)
        for hz, m, n in modes:
            coupling = math.sin(m * math.pi * x) * math.sin(n * math.pi * y)
            decay = .010 * (400 / hz) ** .35
            impact(samples, at, [(hz, decay, .16 * coupling)], force, circular=True)
    return damp(samples, 2250, periodic=True)


def write(folder, name, samples):
    peak = max(abs(value) for value in samples)
    pcm = array('h', (round(value * 26000 / peak) for value in samples))
    if sys.byteorder != 'little':
        pcm.byteswap()
    with wave.open(str(folder / (name+'.wav')), 'wb') as output:
        output.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        output.writeframes(pcm.tobytes())

if __name__ == '__main__':
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    write(folder, 'tick', clock(tock=False))
    write(folder, 'tock', clock(tock=True))
    for i in range(3):
        write(folder, 'paper'+str(i), paper(random.Random(210+i)))
    for grams in (60, 200, 600):
        write(folder, 'book'+str(grams), binding(grams/1000))
    write(folder, 'rain', rain(random.Random(8917)))
