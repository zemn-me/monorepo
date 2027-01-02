"""Adaptive direct-light charts on the actual mesh, independent of scene names.

A metre cell has six oriented charts. The dominant normal selects the projection;
the third coordinate separates sheets that overlap in UV. Each octree leaf holds
an affine patch in local UV. The browser uses the same implicit unwrap, including
for instanced meshes whose draw order differs from the export.
"""
import zlib

import numpy as np

ERROR = .025
MAX_DEPTH = 11  # 0.49 mm, also the shader's traversal bound
PAGE_WORDS = 19 * 4096


from survey import groups, record_type, survey


def rendered_cells(triangles, render, lamps, spool, size):
    yield from read_cells([(spool, survey(triangles, render, lamps, spool, size))], lamps)


def read_cells(inputs, lamps, shard=0, workers=1):
    """Assign complete sectors after rendering. Balance by sample count."""
    record = record_type(lamps)
    sectors = {}
    for stream, index in inputs:
        for sector, blocks in index.items():
            sectors.setdefault(sector, []).extend((stream, *b) for b in blocks)
    loads = [0]*workers
    selected = []
    counts = {key: sum(b[-1] for b in blocks) for key, blocks in sectors.items()}
    for key in sorted(sectors, key=lambda k: (-counts[k], k)):
        owner = loads.index(min(loads))
        loads[owner] += counts[key]
        if owner == shard:
            selected.append(key)
    print("Fitting", len(selected), "rendered sectors", loads[shard], "samples", flush=True)
    for sector in selected:
        blocks = sectors[sector]
        rows = np.empty(counts[sector], dtype=record)
        cursor = 0
        for spool, offset, length, count in blocks:
            spool.seek(offset)
            rows[cursor:cursor+count] = np.frombuffer(zlib.decompress(spool.read(length)), dtype=record)
            cursor += count
        for cell, indices in groups(rows['point']):
            samples = rows[indices]
            if samples['light'].any():
                yield np.array(cell), samples


def intersect(t, centre, half):
    """Triangle/box separating axes. Return true hits and their unit normals."""
    v = t-centre[:, None, :]
    hit = ((v.min(axis=1) < half) & (v.max(axis=1) >= -half)).all(axis=1)
    ids = np.flatnonzero(hit)
    v = v[ids]
    e = np.roll(v, -1, axis=1)-v
    n = np.cross(e[:, 0], e[:, 1])
    length = np.linalg.norm(n, axis=1)
    ok = (length > 0) & (abs((n*v[:, 0]).sum(axis=1)) <= half*abs(n).sum(axis=1))
    for a, b in ((0, 1), (1, 2), (2, 0)):
        p = e[:, :, a]*v[:, :, b]-e[:, :, b]*v[:, :, a]
        opposite = np.roll(v, 1, axis=1)
        q = e[:, :, a]*opposite[:, :, b]-e[:, :, b]*opposite[:, :, a]
        r = half*(abs(e[:, :, a])+abs(e[:, :, b]))
        ok &= ((np.minimum(p, q) <= r) & (np.maximum(p, q) >= -r)).all(axis=1)
    return ids[ok], n[ok]/length[ok, None]


def fit(points, parent, depth):
    """Fit slopes on one subset and reserve independent samples for validation."""
    axis = (parent >> (3*depth))//2
    local = points*(2**depth)
    uv = np.take_along_axis(local-np.floor(local)-.5,
                            (axis[:, None]+np.array([1, 2]))%3, axis=1)
    design = np.column_stack((np.ones(len(points)), uv))
    starts = np.flatnonzero(np.r_[True, np.diff(parent) != 0])
    rows = np.repeat(np.arange(len(starts)), np.diff(np.r_[starts, len(points)]))
    train = np.ones(len(rows))
    train[starts] = 0
    gram = np.add.reduceat(design[:, :, None]*design[:, None, :]*train[:, None, None], starts)
    inverse = np.linalg.inv(gram+np.diag([1e-10, 1e-7, 1e-7]))
    weights = np.einsum('nij,nj->ni', inverse[rows], design)*train[:, None]
    def reconstruct(values, distance2):
        noise_floor = .0001 if distance2 is None else .5/(np.pi*np.maximum(.0001, np.minimum.reduceat(distance2, starts)))
        coeff = np.add.reduceat(weights*values[:, None], starts)
        maximum = np.maximum.reduceat(values, starts)
        minimum = np.minimum.reduceat(values, starts)
        constant = maximum == minimum
        coeff[constant] = np.column_stack((maximum[constant], np.zeros((constant.sum(), 2))))
        predicted = (coeff[rows]*design).sum(axis=1)
        residual = np.maximum.reduceat(abs(predicted-values), starts)
        # Reject extrapolation as well as interpolation error. Small projected
        # slivers with too few samples otherwise generate extreme gradients.
        extent = .5*abs(coeff[:, 1:]).sum(axis=1)
        error = np.maximum(residual, np.maximum(-coeff[:, 0]+extent, coeff[:, 0]+extent-2*maximum))
        refine = error > ERROR*np.maximum(maximum, noise_floor)
        if depth == MAX_DEPTH:
            coeff[refine, 0] = (np.add.reduceat(values, starts)/np.diff(np.r_[starts, len(values)]))[refine]
            coeff[refine, 1:] = 0
            refine[:] = False
        return np.column_stack((coeff, maximum)), refine
    return parent[starts], reconstruct


def roots(triangles):
    indices, n = intersect(triangles, np.full((len(triangles), 3), .5), .5)
    triangles = triangles[indices]
    axes = np.argmax(abs(n), axis=1)
    n *= np.where(n[np.arange(len(n)), axes] < 0, -1, 1)[:, None]
    return triangles, n


def shadow_probes(triangles, normals, lamps):
    """Project narrow triangles onto other surfaces sharing this metre.

    Test inside the projected silhouette even if it falls between all the
    regular samples. Cycles determines visibility, including transmission,
    extended bulbs and other blockers. These points never impose a shadow.
    """
    edges = np.roll(triangles, -1, axis=1)-triangles
    length = np.linalg.norm(edges, axis=2).max(axis=1)
    area2 = np.linalg.norm(np.cross(edges[:, 0], edges[:, 1]), axis=1)
    pitch = 1/16
    narrow = (area2 < pitch*length) & (length >= pitch)
    if not narrow.any() or not len(lamps):
        return None
    # Sample the line from the short edge to the opposite vertex.
    lines = triangles[narrow]
    i = np.argmin(np.linalg.norm(edges[narrow], axis=2), axis=1)
    tip = lines[np.arange(len(lines)), (i+2)%3]
    start = (lines.sum(axis=1)-tip)/2
    spacing = pitch/4
    count = np.ceil(length[narrow]/spacing).astype(int)
    idx = np.repeat(np.arange(len(lines)), count)
    u = 1-(np.cumsum(count)[idx]-np.arange(len(idx))-.5)/count[idx]
    points = start[idx]+(tip-start)[idx]*u[:, None]
    points = points[((points >= 0) & (points < 1)).all(axis=1)]
    # Co-located slivers (e.g. seam triangles) need one silhouette test.
    _, representatives = np.unique(np.floor(points*64), axis=0, return_index=True)
    points = points[representatives]
    lamps = np.unique(lamps, axis=0)
    result = []
    for j in np.flatnonzero(area2 >= pitch**2):
        a = triangles[j, 0]
        n = normals[j]
        h = ((lamps-a)*n).sum(axis=1)
        d = ((points-a)*n).sum(axis=1)
        inward = np.cross(n, edges[j])*np.sign(np.cross(edges[j, 0], edges[j, 1])@n)
        # Only bulbs beyond the intervening feature can project onto it.
        for first in range(0, len(points), 512):
            section = d[first:first+512, None]
            k, l = np.nonzero((abs(section) > .0002) & (section*(h-section) > 0))
            if not len(k):
                continue
            k += first
            q = points[k]+(points[k]-lamps[l])*(d[k]/(h[l]-d[k]))[:, None]
            inside = ((q >= 0) & (q < 1)).all(axis=1)
            for b, edge_normal in zip(triangles[j], inward):
                inside &= ((q-b)*edge_normal).sum(axis=1) >= 0
            if inside.any():
                result.append(np.column_stack((q[inside], np.sign(h[l[inside]])[:, None]*n)))
    if not result:
        return None
    probes = np.concatenate(result)
    _, keep = np.unique(np.floor(probes*32), axis=0, return_index=True)
    return probes[keep, :3], probes[keep, 3:]


def address(q, face, depth):
    key = face.astype(np.int64)
    for level in range(1, depth+1):
        key = key*8+((q*2**level).astype(int) & 1)@np.array([1, 2, 4])
    return key


def refine(cells, triangles, render, lamps):
    """Subdivide the measured field, never the entire volume of a failed fit.

    Use one extra pass for sub-grid silhouettes. Reuse its observations at
    every level. Empty octants retain the spherical Cycles lookup.
    """
    guides = []
    for cell, samples in cells:
        tri, n = roots(triangles[np.unique(samples['id'])].astype(np.float64)-cell)
        if not len(tri):
            raise ValueError("Rendered sample outside mesh")
        guide = shadow_probes(tri, n, lamps[samples['light'].any(axis=0)]-cell)
        if guide is None:
            guide = (np.empty((0, 3)), np.empty((0, 3)))
        guides.append(guide)
    count = sum(len(q) for q, _ in guides)
    extra = np.empty((count, len(lamps)), np.float32)
    if count:
        points = np.concatenate([q+cell for (cell, _), (q, _) in zip(cells, guides)])
        seen = set()
        for lamp, values in render(points, np.concatenate([n for _, n in guides])):
            extra[:, lamp] = values
            seen.add(lamp)
        if seen != set(range(len(lamps))):
            raise ValueError("Incomplete silhouette light groups")
    offset = 0
    for (cell, samples), (q, directions) in zip(cells, guides):
        p = np.vstack((samples['point']-cell, q))
        light = np.vstack((samples['light'], extra[offset:offset+len(q)]))
        offset += len(q)
        axis = np.argmax(abs(directions), axis=1)
        face = axis*2+(directions[np.arange(len(axis)), axis] < 0)
        keys = address(p, np.concatenate((samples['face'], face)), MAX_DEPTH)
        order = np.argsort(keys, kind="stable")
        p, keys = p[order], keys[order]
        active = {lamp: None for lamp in np.flatnonzero(light.any(axis=0))}
        for depth in range(2, MAX_DEPTH+1):
            if not active:
                break
            codes = keys >> (3*(MAX_DEPTH-depth))
            parents, reconstruct = fit(p, codes, depth)
            following = {}
            for lamp, wanted in active.items():
                values = light[order, lamp]
                distance2 = ((p+cell-lamps[lamp])**2).sum(axis=1)
                coeff, split = reconstruct(values, distance2)
                if wanted is None:
                    keep = np.ones(len(parents), bool)
                else:
                    keep = np.isin(parents >> 3, wanted)
                if (split & keep).any():
                    following[lamp] = parents[split & keep]
                done = keep & ~split
                if done.any():
                    yield tuple(cell), int(lamp), depth, parents[done], coeff[done]
            active = following


def bake(triangles, render, lamps, spool, size=32768):
    lamps = np.asarray(lamps, dtype=np.float64)
    yield from fit_cells(rendered_cells(triangles, render, lamps, spool, size), triangles, render, lamps, size)


def fit_cells(cells, triangles, render, lamps, size=196608):
    batch = []
    count = 0
    for cell, samples in cells:
        batch.append((cell, samples))
        count += len(samples)
        if count >= size or len(batch) >= 2048:
            yield list(refine(batch, triangles, render, lamps))
            batch, count = [], 0
    if batch:
        yield list(refine(batch, triangles, render, lamps))


def pages(leaves):
    """Encode sparse branches as two RGBA texels, leaves as one affine texel.

    Positive references point to branches, negative to leaves. A zero word
    means absent, distinct from fully shadowed (a real leaf with zero flux).
    The top seven octants fit exactly in a float directory key with face.
    """
    tree = {}
    for depth, codes, values in leaves:
        for code, patch in zip(codes.tolist(), values):
            node = tree
            for shift in range(depth*3, 0, -3):
                node = node.setdefault(code >> shift & 7, {})
            node[code & 7] = patch

    def emit(root, prefix, level):
        words = []
        def write(branch):
            start = len(words)
            words.extend([0.]*8)
            for index, value in sorted(branch.items()):
                if isinstance(value, dict):
                    words[start+index] = write(value)
                else:
                    words[start+index] = -len(words)//4
                    words.extend(value)
            return start//4

        write(root)
        if len(words) <= PAGE_WORDS:
            shift = (7-level)*3
            # Byte planes compress repeated indices and float exponents.
            data = np.asarray(words, dtype="<f4").reshape(-1, 1).view(np.uint8)
            yield prefix << shift, ((prefix+1) << shift)-1, data.T.tobytes()
            return
        if level >= 7:
            raise ValueError("Receiver subtree exceeds page capacity")
        branch = root
        for shift in range(level*3, -1, -3):
            branch = branch[prefix >> shift & 7]
        for key in branch:
            path = prefix*8+key
            nested = branch[key]
            for shift in range(0, (level+2)*3, 3):
                nested = {path >> shift & 7: nested}
            yield from emit(nested, path, level+1)

    yield from emit(tree, 0, -1)
