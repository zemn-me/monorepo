"""Numerical regressions run with Blender's NumPy before the Cycles fixture."""
import io
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import receivers


def sheet(x, width, z):
    points = np.array([[x, 0, z], [x+width, 0, z], [x+width, 1, z], [x, 1, z]])
    return points[[[0, 1, 2], [0, 2, 3]]]


def check_receivers():
    origin = np.array([-2, 1, -3])
    plane = sheet(0, 1, .25)
    # A 3 mm strip midway to the lamp projects to x=.400 .. .406.
    # The initial 1/16 m sampling grid misses it entirely.
    geometry = np.concatenate((plane, sheet(.45, .003, .75)))
    lamps = [origin+[.5, .5, 1.25]]*6

    calls = []
    def render(points, normals):
        calls.append(len(points))
        x, _, z = (points-origin).T
        for lamp in range(5):
            yield lamp, np.where(normals[:, 2] > 0, lamp+1., 0.)
        shadow = (x > .400) & (x < .406) & (z == .25)
        yield 5, (~shadow).astype(float)

    leaves = {}
    spool = io.BytesIO()
    batch, = receivers.bake(geometry+origin, render, lamps, spool, size=4096)
    # Resolving this thin edge used to launch another all-light render
    # at every depth. The only extra rays should be silhouette samples.
    assert len(calls) == 2 and calls[1] < calls[0], calls
    for cell, lamp, depth, codes, values in batch:
        assert cell == tuple(origin)
        leaves.setdefault(lamp, []).append((depth, codes, values))
    assert len(leaves) == 6
    for lamp in range(5):
        assert len(leaves[lamp]) == 1
        depth, codes, values = leaves[lamp][0]
        assert depth == 2
        assert np.all(values[:, 0] == np.where(codes >> 6 == 4, lamp+1, 0))
    assert len(leaves[5]) > 1

    def lookup(x, y, pages):
        key = 4
        path = [4]
        for level in range(1, receivers.MAX_DEPTH+1):
            child = sum((int(v*2**level) & 1) << i for i, v in enumerate((x, y, .25)))
            path.append(child)
            if level <= 7:
                key = 8*key+child
        payload, = [data for first, last, data in pages if first <= key <= last]
        words = np.frombuffer(payload, np.uint8).reshape(4, -1).T.copy().view('<f4').ravel()
        address = 0
        for child in path:
            address = int(words[4*address+child])
            assert address
            if address < 0:
                return words[-4*address]
        raise AssertionError('Missing patch')

    pages = list(receivers.pages(leaves[5]))
    assert lookup(.403, .49, pages) == 0
    assert lookup(.42, .49, pages) == 1
    # Exercise page splitting without constructing a multi-megabyte fixture.
    limit = receivers.PAGE_WORDS
    try:
        receivers.PAGE_WORDS = 256
        split = list(receivers.pages(leaves[5]))
        assert len(split) > 1
        assert lookup(.403, .49, split) == 0
        assert lookup(.42, .49, split) == 1
    finally:
        receivers.PAGE_WORDS = limit


def check_mesh_order():
    # One batch spans distant pages. Revisit the same cell in a later
    # batch to catch overwrites or a separate trace for each cell.
    small = np.array([[0, 0, 0], [.01, 0, 0], [0, .01, 0]])
    triangles = np.array([small+[-5, 0, .25], small+[5, 0, .25], small+[-5, 0, .75]])
    calls = []
    spool = io.BytesIO()

    def render(p, n):
        if not calls:
            assert spool.tell() == 0
            assert p[:, 0].min() < -4 and p[:, 0].max() > 4
        calls.append(len(p))
        yield 0, np.where(n[:, 2] > 0, p[:, 2], 0.)

    cells = list(receivers.rendered_cells(triangles, render, np.array([[0, 0, 1]]), spool, 2))
    assert calls == [4, 2]
    assert len(cells) == 2
    by_x = {cell[0]: rows for cell, rows in cells}
    assert sorted(by_x[-5]['light'][:, 0]) == [0, 0, .25, .75]
    assert sorted(by_x[5]['light'][:, 0]) == [0, .25]

    # Put the two visits to -5 in separate render actions, then assign
    # the resulting complete sectors to independent fit workers.
    streams = []
    for shard in range(2):
        stream = io.BytesIO()
        index = receivers.survey(triangles, render, np.array([[0, 0, 1]]),
                                 stream, 2, shard, 2)
        streams.append((stream, index))
    assert calls == [4, 2, 4, 2]
    results = [list(receivers.read_cells(streams, [[0, 0, 1]], i, 2)) for i in range(2)]
    assert all(len(result) == 1 for result in results)
    assert {cell[0] for [(cell, _)] in results} == set(by_x)
    for [(cell, rows)] in results:
        assert sorted(row.tobytes() for row in rows) == sorted(row.tobytes() for row in by_x[cell[0]])


check_mesh_order()
check_receivers()
