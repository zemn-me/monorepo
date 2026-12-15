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

def clock(side):
    samples = [0.0] * (RATE // 4)
    modes = [(f * side, d, a) for f,d,a in [(1750,.009,.6),(3210,.005,.45),(570,.022,.29)]]
    impact(samples, 0, modes, .9)
    impact(samples, round(RATE*.011), modes, .24)
    return samples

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
    duration = 7
    samples = [0.0] * (RATE * duration)
    for _ in range(580):
        radius = rng.uniform(.55, 1.8)
        # Drop contacts excite fixed pane modes and a shorter, size-dependent splash.
        modes = [(238,.035,.21),(487,.021,.17),(883,.017,.24),(1760/radius,.009,.58)]
        impact(samples, rng.randrange(len(samples)), modes, .11*radius**2, circular=True)
    return samples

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
    write(folder, 'tick', clock(1.08))
    write(folder, 'tock', clock(.85))
    for i in range(3):
        write(folder, 'paper'+str(i), paper(random.Random(210+i)))
    for grams in (60, 200, 600):
        write(folder, 'book'+str(grams), binding(grams/1000))
    write(folder, 'rain', rain(random.Random(8917)))
