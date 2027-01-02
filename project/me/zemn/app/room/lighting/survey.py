"""Sample the complete scene before assigning work to fitting jobs."""
import zlib

import numpy as np


def surface_strips(triangles, lamps, size):
    """Sample in mesh order, independently of streaming coordinates.

    Slice across the longest edge, then along each perpendicular section.
    Cost grows with surface area for broad faces and length for narrow ones.
    Every nondegenerate triangle gets a sample, even below the initial pitch.
    """
    low, high = lamps.min(axis=0), lamps.max(axis=0)
    for start in range(0, len(triangles), size):
        t = triangles[start:start+size].astype(np.float64)
        edges = np.roll(t, -1, axis=1)-t
        normal = np.cross(edges[:, 0], edges[:, 1])
        area = np.linalg.norm(normal, axis=1)
        keep = np.flatnonzero(area > 0)
        if not len(keep):
            continue
        ids = (keep+start).astype(np.uint32)
        n = normal[keep]/area[keep, None]
        longest = (edges[keep]**2).sum(axis=2).argmax(axis=1)
        a, b, c = (t[keep, (longest+j)%3] for j in range(3))
        length = np.linalg.norm(b-a, axis=1)
        height = area[keep]/length
        tip = ((c-a)*(b-a)).sum(axis=1)/length**2
        up = np.cross(n, (b-a)/length[:, None])
        # A distant surface subtends a smaller angle at every emitter.
        gap = np.maximum(0, np.maximum(t[keep].min(axis=1)-high, low-t[keep].max(axis=1)))
        pitch = np.maximum(1/16, np.linalg.norm(gap, axis=1)/32)
        columns = np.ceil(length/pitch).astype(np.int64)
        for k, u in midpoints(columns, size):
            base = a[k]+(b[k]-a[k])*u[:, None]
            # The cross-section peaks at the third vertex's projection.
            left = u < tip[k]
            fraction = np.where(left, u, 1-u)/np.where(left, tip[k], 1-tip[k])
            span = height[k]*fraction
            # Re-evaluate distance along long terrain triangles before
            # expanding a strip into individual points.
            end = base+up[k]*span[:, None]
            gap = np.maximum(0, np.maximum(np.minimum(base, end)-high, low-np.maximum(base, end)))
            step = np.maximum(pitch[k], np.linalg.norm(gap, axis=1)/32)
            rows = np.maximum(1, np.ceil(span/step).astype(np.int64))
            for j, v in midpoints(rows, size):
                index = k[j]
                yield base[j]+up[index]*(span[j]*v)[:, None], n[index], ids[index]
        if start % (size*16) == 0:
            print("Sampled triangles", start+len(t), "of", len(triangles), flush=True)


def midpoints(counts, size):
    ends = np.cumsum(counts)
    for start in range(0, ends[-1], size):
        indices = np.arange(start, min(start+size, ends[-1]))
        k = np.searchsorted(ends, indices, side='right')
        yield k, 1-(ends[k]-indices-.5)/counts[k]


def mesh_samples(triangles, lamps, size=32768):
    pending = []
    filled = 0
    for points, directions, selected in surface_strips(triangles, lamps, size):
        pos = 0
        while pos < len(points):
            end = min(pos+size-filled, len(points))
            pending.append((points[pos:end], directions[pos:end], selected[pos:end]))
            filled += end-pos
            pos = end
            if filled == size:
                yield tuple(np.concatenate(parts) for parts in zip(*pending))
                pending, filled = [], 0
    if pending:
        yield tuple(np.concatenate(parts) for parts in zip(*pending))


def record_type(lamps):
    return np.dtype([('point', '<f8', 3), ('id', '<u4'), ('face', 'u1'),
                     ('light', '<f4', (len(lamps),))])


def survey(triangles, render, lamps, spool, size, shard=0, workers=1):
    """Only distribute sample positions. Every worker traces the entire scene."""
    record = record_type(lamps)
    sectors = {}
    for batch, (p, n, ids) in enumerate(mesh_samples(triangles, lamps, size)):
        if batch % workers != shard:
            continue
        points = np.concatenate((p, p))
        normals = np.concatenate((n, -n))
        rows = np.empty(len(points), dtype=record)
        rows['point'] = points
        rows['id'] = np.tile(ids, 2)
        axis = abs(normals).argmax(axis=1)
        rows['face'] = axis*2+(normals[np.arange(len(axis)), axis] < 0)
        seen = set()
        for lamp, values in render(points, normals):
            rows['light'][:, lamp] = values
            seen.add(lamp)
        if seen != set(range(len(lamps))):
            raise ValueError("Incomplete Cycles light groups")
        # Partition after the whole batch has been traced in the full scene.
        for sector, indices in groups(rows['point']/4):
            payload = zlib.compress(rows[indices].tobytes(), 1)
            sectors.setdefault(sector, []).append((spool.tell(), len(payload), len(indices)))
            spool.write(payload)

    return sectors


def groups(points):
    coords = np.floor(points).astype(np.int32)
    order = np.lexsort(coords.T)
    cuts = np.flatnonzero((np.diff(coords[order], axis=0) != 0).any(axis=1))+1
    for indices in np.split(order, cuts):
        yield tuple(coords[indices[0]]), indices
