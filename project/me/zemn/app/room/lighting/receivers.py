"""Enumerate fixed receivers in survey coordinates, independently of light position."""
import numpy as np

DENSITY = 80
PAGE = 32768


def receivers(triangles):
    # Bisect the longest edge until every triangle fits within a
    # texel. Stream batches to avoid materialising the house at once.
    for start in range(0, len(triangles), 8192):
        stack = [triangles[start:start + 8192]]
        while stack:
            tri = stack.pop()
            edges = np.roll(tri, -1, axis=1) - tri
            lengths = (edges * edges).sum(axis=2)
            split = lengths.max(axis=1) > (0.85 / DENSITY)**2
            small = tri[~split]
            if len(small):
                normal = np.cross(small[:, 1]-small[:, 0], small[:, 2]-small[:, 0])
                length = np.linalg.norm(normal, axis=1)
                valid = length > 0
                yield small[valid].mean(axis=1), normal[valid] / length[valid, None]
            if split.any():
                rows = np.flatnonzero(split)
                i = lengths[rows].argmax(axis=1)
                a, b, c = (tri[rows, (i+j) % 3] for j in range(3))
                mid = (a+b)*.5
                for end in range(0, len(rows), 32768):
                    s = slice(end, end+32768)
                    stack.extend([np.stack([a[s], mid[s], c[s]], axis=1),
                                  np.stack([mid[s], b[s], c[s]], axis=1)])


def addresses(points, normals):
    grid = np.floor(points * DENSITY).astype(np.int32)
    x, y, z = (grid % DENSITY).T
    axis = np.argmax(abs(normals), axis=1)
    side = 2*axis + (normals[np.arange(len(axis)), axis] < 0)
    key = x + DENSITY*(y + DENSITY*(z + DENSITY*side))
    return grid // DENSITY, key


def collect(triangles, directory):
    # Spool by metre before deduplication. The two faces of thin joinery
    # own separate samples, even when they occupy the same spatial cell.
    pending = []
    size = 0
    def flush():
        p, n = (np.concatenate(v) for v in zip(*pending))
        pending.clear()
        # Keep only the most central representative per oriented voxel
        # within a batch as well as across batches.
        cells, keys = addresses(p, n)
        residual = ((p*DENSITY % 1 - .5)**2).sum(axis=1)
        order = np.lexsort((residual, keys, *cells.T))
        cuts = np.flatnonzero(np.any(np.diff(cells[order], axis=0), axis=1))+1
        for group in np.split(order, cuts):
            if not len(group):
                continue
            pick = group[np.r_[True, np.diff(keys[group]) != 0]]
            name = '_'.join(map(str, cells[group[0]]))
            with (directory / name).open('ab') as f:
                np.column_stack((p[pick], n[pick])).astype('<f4').tofile(f)

    for p, n in receivers(triangles):
        pending.append((p,n))
        size += len(p)
        if size >= 250000:
            flush()
            size = 0
    if pending:
        flush()

def samples(path):
    raw = np.fromfile(path, dtype='<f4').reshape(-1, 6)
    p, n = raw[:, :3], raw[:, 3:]
    # Survey axes interchange X and Z. Trace both orientations so thin
    # sheets, reversed winding and the insides of arches remain addressable.
    p = np.tile(p, (2, 1))
    n = np.concatenate((n, -n))
    _, keys = addresses(p, n)
    residual = ((p*DENSITY % 1 - .5)**2).sum(axis=1)
    order = np.lexsort((residual, keys))
    pick = order[np.r_[True, np.diff(keys[order]) != 0]]
    return keys[pick], p[pick], n[pick]
