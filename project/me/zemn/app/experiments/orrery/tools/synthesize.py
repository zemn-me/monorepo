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


def rub(samples, rng, start, length, level, cutoff):
    """Finite sliding contact, with pressure rising and falling under the hand."""
    low = prev = 0.
    alpha = 1 - math.exp(-math.tau * cutoff / RATE)
    count = round(length * RATE)
    offset = round(start * RATE)
    for i in range(count):
        white = rng.uniform(-1, 1)
        low += alpha * (white - low)
        pressure = math.sin(math.pi * i / count) ** 1.4
        samples[offset+i] += level * pressure * (.78*low + .22*(white-prev))
        prev = white


def paper(rng):
    samples = [0.] * round(.38 * RATE)
    # A fingertip separates the sheet, the bowed sheet slips, then its edge lands.
    rub(samples, rng, .01, .071, .26, 2100)
    lift = rng.uniform(.075, .105)
    rub(samples, rng, lift, .17, .42, 4600)
    for t in (lift+.045, lift+.07, .274, .29):
        contact(samples, round(t*RATE), rng, .43, .004, 7100)
    impact(samples, round(.274*RATE), [(320,.011,.5),(820,.007,.29)], .50)
    # A flexing leaf radiates much of its rustle in the middle bands.
    for _ in range(65):
        at = round(RATE * rng.uniform(lift, lift + .17))
        impact(samples, at, [(rng.uniform(1450, 4350), .002, 1)], rng.uniform(.03, .12))
    return damp(samples, 5250)


def binding(mass, lifting):
    rng = random.Random(round(1000 * mass) + int(lifting))
    samples = [0.] * round(.36*RATE)
    # Friction and leaf movement persist during lift. On return the cover also
    # loads the shelf. Its bending frequency falls as the book's mass grows.
    rub(samples, rng, .009, .16 if lifting else .055, .17, 1550)
    rub(samples, rng, .09, .12, .13, 3400)
    fundamental = 145 * math.sqrt(.22 / mass)
    at = round((.055 if lifting else .065)*RATE)
    impact(samples, at, [(fundamental,.019,.8),(fundamental*2.4,.012,.38)],
           .13 if lifting else .84)
    contact(samples, at, rng, .17 if lifting else .58, .009, 2700)
    for t in (.143,.152,.181):
        contact(samples, round(RATE*t), rng, .18, .003, 3950)
    if lifting:
        # Intermittent stick-slip against the shelf drives the board until it
        # clears. The hand damps this resonance well before the pages settle.
        for _ in range(44):
            t = rng.uniform(.018,.25)
            pressure = math.sin((t-.018)/.232*math.pi)
            impact(samples, round(t*RATE), [(fundamental,.013,.6),
                   (2.7*fundamental,.006,.21)], .13*pressure*rng.random())
    cutoff = (1650 if lifting else 1500) * (.22 / mass)**.25
    return damp(samples, cutoff)


def drawer_slide(rng):
    # Loop of wooden runners under load. Acceleration and stopping are driven
    # by the moving drawer in the client, independently of its travel length.
    samples = [0.] * RATE
    for _ in range(260):
        at = rng.randrange(RATE)
        # Uneven grain concentrates the rubbing into short groups of slips.
        pressure = (.7 + .3 * math.cos(math.tau * 3 * at / RATE)) * rng.uniform(.3, 1)
        impact(samples, at, [(193,.004,.25),(384,.003,.19),(725,.002,.20)],
               pressure, circular=True)
        impact(samples, at, [(rng.uniform(650, 1550), .003, .26)], pressure, circular=True)
        contact(samples, at, rng, .70 * pressure, .003, 4100)
    return damp(samples, 7400, periodic=True)


def gear_contact():
    """One brass tooth engaging, with a short scrape and a damped plinth response."""
    samples = [0.] * round(.055 * RATE)
    rng = random.Random(1842)
    rub(samples, rng, 0, .014, .22, 1900)
    contact(samples, round(.009 * RATE), rng, .48, .002, 4100)
    impact(samples, round(.010 * RATE),
           [(410,.007,.27), (1420,.004,.16), (2780,.003,.09)], .8)
    return samples


def mechanism(kind, rng):
    samples = [0.] * round(.33*RATE)
    if kind == 'drawerStop':
        # The runner reaches its stop; the case and loose pull settle after it.
        for t, force in [(0, 1), (.018, .53), (.064, .36), (.089, .23)]:
            at = round(t * RATE)
            impact(samples, at, [(147,.024,.60),(318,.016,.36),(780,.010,.22)], force)
            contact(samples, at, rng, force * 1.15, .008, 3600)
    elif kind == 'chain':
        # Links take up slack, the pull switch trips, then slack returns.
        for t in (.003,.018,.034,.058,.17,.21,.253):
            hz = rng.uniform(2350, 3900)
            impact(samples, round(t*RATE), [(hz,.005,.12),(hz*1.56,.003,.06)], .9)
        contact(samples, round(.11*RATE), rng, 1.1, .004, 4500)
        impact(samples, round(.113*RATE), [(780,.009,.35),(1630,.004,.25)], .8)
    else:
        contact(samples, 0, rng, .8, .004, 2900)
        impact(samples, round(.008*RATE), [(615,.012,.35),(1290,.005,.21)], .6)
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
    write(folder, 'gear', gear_contact())
    write(folder, 'tick', clock(tock=False))
    write(folder, 'tock', clock(tock=True))
    for i in range(3):
        write(folder, 'paper'+str(i), paper(random.Random(210+i)))
    for grams in (60, 200, 600):
        write(folder, 'book'+str(grams), binding(grams/1000, lifting=False))
        write(folder, 'lift'+str(grams), binding(grams/1000, lifting=True))
    write(folder, 'drawer', drawer_slide(random.Random(1780)))
    for seed, name in enumerate(('chain','drawerStop','knob')):
        write(folder, name, mechanism(name, random.Random(1890+seed)))
    write(folder, 'rain', rain(random.Random(8917)))
