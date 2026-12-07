"""Editable model of the Shadwell crest. Scene lengths are millimetres."""

from math import cos, pi, sin, sqrt

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# Landmarks are measured on the College artist's preparatory sketch.
SCALE = 30 / 660


def xyz(x, y, z):
    return ((x - 315) * SCALE, (352 - y) * SCALE, z)


def material(name, rgb, metallic=0, roughness=0.42):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    return mat


def collection(scene, name):
    group = bpy.data.collections.new(name)
    scene.collection.children.link(group)
    return group


def mesh_object(group, name, vertices, faces, mat, smooth=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    group.objects.link(obj)
    mesh.materials.append(mat)
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    return obj


def round_outline(points, steps=5):
    pts = [Vector(p) for p in points]
    result = []
    for i in range(len(pts)):
        a, b, c, d = [pts[j % len(pts)] for j in range(i - 1, i + 3)]
        for k in range(steps):
            t = k / steps
            result.append(
                0.5
                * (
                    (2 * b)
                    + (-a + c) * t
                    + (2 * a - 5 * b + 4 * c - d) * t * t
                    + (-a + 3 * b - 3 * c + d) * t**3
                )
            )
    return result


def dome(group, name, outline, center, base, peak, mat, rounded=True):
    """A closed lenticular solid with an independently positioned high point."""
    edge = round_outline(outline) if rounded else [Vector(p) for p in outline]
    cx, cy = center
    n = len(edge)
    verts = []
    faces = []
    for ring in range(13):
        angle = (pi / 2) * ring / 13
        radius = cos(angle)
        for x, y in edge:
            verts.append(
                xyz(
                    cx + (x - cx) * radius,
                    cy + (y - cy) * radius,
                    base + (peak - base) * sin(angle),
                )
            )
    tip = len(verts)
    verts.append(xyz(cx, cy, peak))
    bottom = len(verts)
    verts.append(xyz(cx, cy, base - 0.09))
    for i in range(n):
        j = (i + 1) % n
        faces.append((bottom, i, j))
        for k in range(12):
            a = k * n
            faces.append((a + j, a + i, a + n + i, a + n + j))
        faces.append((12 * n + j, 12 * n + i, tip))
    # Normalise winding for both clockwise and counterclockwise outlines.
    area = sum(
        edge[i].x * edge[(i + 1) % n].y - edge[(i + 1) % n].x * edge[i].y
        for i in range(n)
    )
    if area < 0:
        faces = [tuple(reversed(f)) for f in faces]
    return mesh_object(group, name, verts, faces, mat)


def tube(group, name, coords, radius, mat, cyclic=False):
    """A solid round wire swept along a three-dimensional centreline."""
    path = bpy.data.curves.new(name, "CURVE")
    path.dimensions = "3D"
    path.resolution_u = 5
    path.bevel_depth = radius
    path.bevel_resolution = 4
    path.use_fill_caps = True
    spline = path.splines.new("POLY")
    spline.points.add(len(coords) - 1)
    for p, co in zip(spline.points, coords):
        p.co = (*co, 1)
    spline.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, path)
    group.objects.link(obj)
    path.materials.append(mat)
    return obj


def prism(group, name, outline, back, front, bevel, mat):
    n = len(outline)
    verts = [xyz(x, y, z) for z in (back, front) for x, y in outline]
    area = sum(
        outline[i][0] * outline[(i + 1) % n][1]
        - outline[(i + 1) % n][0] * outline[i][1]
        for i in range(n)
    )
    faces = [tuple(range(n)), tuple(reversed(range(n, 2 * n)))]
    faces += [(j, i, i + n, j + n) for i in range(n) for j in [(i + 1) % n]]
    if area < 0:
        faces = [tuple(reversed(f)) for f in faces]
    obj = mesh_object(group, name, verts, faces, mat, False)
    if bevel:
        mod = obj.modifiers.new("Rounded cut edges", "BEVEL")
        mod.width = bevel
        mod.segments = 4
        obj.modifiers.new("Face normals", "WEIGHTED_NORMAL")
    return obj


def torse(group, mat):
    for strand in range(2):
        vertices = []
        faces = []
        rings = 168
        sides = 28
        for i in range(rings + 1):
            u = 0.0001 + 0.9998 * i / rings
            # Both strands converge to rounded end caps.
            taper = sqrt(max(0, 1 - (max(0, abs(2 * u - 1) - 0.88) / 0.12) ** 2))
            # Three full turns place six lower scallops between the rounded tips.
            phase = 6 * pi * u - pi / 2 + strand * pi
            x = 59 + 550 * u
            center_y = 639.5 + 12 * cos(phase) * taper
            center_z = 0.96 + 0.67 * sin(phase) * taper
            for j in range(sides):
                theta = 2 * pi * j / sides
                vertices.append(
                    xyz(
                        x,
                        center_y + 23 * taper * cos(theta),
                        center_z + 0.67 * taper * sin(theta),
                    )
                )
        for i in range(rings):
            for j in range(sides):
                a = i * sides + j
                b = i * sides + (j + 1) % sides
                faces.append((a, a + sides, b + sides, b))
        faces += [
            tuple(range(sides)),
            tuple(reversed(range(rings * sides, (rings + 1) * sides))),
        ]
        mesh_object(
            group, f"Wreath • twisted strand {strand + 1}", vertices, faces, mat
        )


def castle(group, mat):
    # Side walls frame a pierced arch; the empty opening continues through the sculpt.
    arch = [
        (331 + 52 * cos(t * pi / 48), 570 - 58 * sin(t * pi / 48)) for t in range(49)
    ]
    wall = [
        (88, 473),
        (576, 470),
        (566, 633),
        (383, 631),
        *arch,
        (279, 627),
        (100, 613),
    ]
    prism(group, "Curtain wall with open gateway", wall, -0.12, 0.65, 0.09, mat)
    for x, y in [(110, 476), (248, 480), (421, 481), (548, 477)]:
        dome(
            group,
            "Rounded tower shaft",
            [(x - 28, y), (x + 27, y), (x + 25, 622), (x - 25, 618)],
            (x - 1, 552),
            0.48,
            1.52,
            mat,
            False,
        )
        prism(
            group,
            "Tower corbel",
            [
                (x - 42, y - 3),
                (x + 42, y - 3),
                (x + 33, y + 17),
                (x + 24, y + 25),
                (x - 23, y + 25),
                (x - 39, y + 13),
            ],
            0.42,
            1.57,
            0.10,
            mat,
        )
        for delta in (-30, 0, 30):
            left = x + delta - 8
            prism(
                group,
                "Tower merlon",
                [
                    (left, y + 1),
                    (left, y - 22),
                    (left + 17, y - 22),
                    (left + 17, y + 1),
                ],
                0.31,
                1.28,
                0.09,
                mat,
            )
    for x in (160, 187, 216, 280, 357, 465, 488):
        prism(
            group,
            "Parapet merlon",
            [(x, 479), (x, 453), (x + 15, 453), (x + 15, 479)],
            0.05,
            0.74,
            0.08,
            mat,
        )
    # Slightly pillowed stone faces leave broad mortar joints in the impression.
    for left, right in [(135, 221), (449, 523)]:
        for row, (top, bottom) in enumerate([(506, 534), (540, 572), (578, 610)]):
            seam = left + (right - left) * (0.36 if row % 2 == 0 else 0.68)
            for a, b in [(left, seam - 3), (seam + 3, right)]:
                prism(
                    group,
                    "Curtain wall • ashlar",
                    [
                        (a, top),
                        (b, top + 1),
                        (b, bottom),
                        (a, bottom - 1),
                    ],
                    0.60,
                    1.24,
                    0.19,
                    mat,
                )

    # Voussoirs trace the arch around an open passage. The crown stone projects.
    def arch_point(t, outside, keystone):
        return (
            331 + (66 if outside else 52) * cos(t),
            570 - (78 + 4 * keystone if outside else 58) * sin(t),
        )

    for i in range(7):
        a, b = (i + 0.065) * pi / 7, (i + 0.935) * pi / 7
        angles = [a + (b - a) * k / 6 for k in range(7)]
        crown = i == 3
        outline = [arch_point(t, True, crown) for t in angles]
        outline += [arch_point(t, False, crown) for t in reversed(angles)]
        prism(
            group,
            "Arch • keystone" if crown else "Arch • voussoir",
            outline,
            0.62,
            1.85 if crown else 1.47,
            0.105,
            mat,
        )
    for left in (265, 383):
        for top, bottom in [(571, 594), (600, 627)]:
            prism(
                group,
                "Arch • jamb stone",
                [(left, top), (left + 14, top), (left + 14, bottom), (left, bottom)],
                0.62,
                1.43,
                0.12,
                mat,
            )
    # The raised grille is visible only in the head of the open gateway.
    for x in (307, 323, 339, 355):
        y = 570 - 58 * sqrt(1 - ((x - 331) / 52) ** 2)
        prism(
            group,
            "Raised portcullis tooth",
            [
                (x - 4.3, y - 4),
                (x + 4.3, y - 4),
                (x + 3.8, y + 12),
                (x, y + 20),
                (x - 3.8, y + 12),
            ],
            0.16,
            0.97,
            0.065,
            mat,
        )


def feather(group, name, start, end, width, height, mat, surface, bend=0.12):
    """Sweep a curved vane over the anatomy, with one rolled edge and a tapered tip."""
    x, y = start
    dx, dy = end[0] - x, end[1] - y
    length = sqrt(dx * dx + dy * dy)
    nx, ny = -dy / length, dx / length
    vertices = []
    faces = []
    rings, sides = 28, 20
    for i in range(rings + 1):
        t = i / rings
        # Nearly pointed ends leave small air gaps between neighbouring tips.
        shape = max(0.008, sin(pi * t) ** 0.72) * (1.32 - 0.64 * t)
        bend_at_t = 4 * t * (1 - t) * bend * length
        for j in range(sides):
            angle = 2 * pi * j / sides
            across = cos(angle)
            offset = bend_at_t + width * shape * across
            px, py, _ = xyz(x + t * dx + nx * offset, y + t * dy + ny * offset, 0)
            hit = surface.ray_cast((px, py, 10), (0, 0, -1), 15)[0]
            base = hit.z if hit is not None else 0.10
            crown = height * shape * sin(angle) * (1 - 0.42 * across)
            vertices.append((px, py, base - 0.065 + crown))
    for i in range(rings):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            faces.append((a, a + sides, b + sides, b))
    faces += [
        tuple(range(sides)),
        tuple(reversed(range(rings * sides, (rings + 1) * sides))),
    ]
    return mesh_object(group, name, vertices, faces, mat)


def raven(group, mat):
    body = dome(
        group,
        "Raven • breast, body and tail",
        [
            (178, 112),
            (181, 88),
            (204, 69),
            (234, 62),
            (270, 73),
            (299, 96),
            (320, 129),
            (341, 159),
            (375, 190),
            (411, 243),
            (454, 322),
            (491, 397),
            (508, 452),
            (499, 473),
            (451, 462),
            (401, 471),
            (352, 482),
            (329, 475),
            (304, 447),
            (276, 410),
            (248, 388),
            (230, 360),
            (211, 323),
            (199, 277),
            (183, 244),
            (176, 208),
            (184, 160),
        ],
        (282, 248),
        0.06,
        1.66,
        mat,
    )
    head = dome(
        group,
        "Head and cheek",
        [
            (171, 120),
            (182, 93),
            (203, 73),
            (231, 64),
            (260, 71),
            (285, 88),
            (306, 117),
            (315, 145),
            (312, 177),
            (298, 189),
            (271, 189),
            (236, 176),
            (207, 158),
            (177, 151),
        ],
        (235, 120),
        0.62,
        1.94,
        mat,
    )
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    body_surface = BVHTree.FromObject(body, graph)
    head_surface = BVHTree.FromObject(head, graph)
    for name, a, b, w, h, bend in [
        ("Crown sweep", (192, 94), (269, 86), 9, 0.55, -0.14),
        ("Nape contour", (254, 83), (296, 129), 8, 0.46, -0.14),
        ("Auricular plume", (245, 122), (282, 158), 9, 0.57, 0.10),
        ("Lower cheek plume", (232, 134), (259, 159), 7, 0.52, 0.14),
    ]:
        feather(group, name, a, b, w, h, mat, head_surface, bend=bend)
    for i, (a, b, w) in enumerate(
        [
            ((206, 166), (184, 250), 11),
            ((221, 174), (199, 282), 12),
            ((236, 189), (219, 306), 12),
            ((246, 222), (237, 328), 11),
            ((238, 295), (259, 358), 10),
            ((252, 309), (282, 378), 10),
            ((262, 335), (299, 395), 9),
        ]
    ):
        feather(
            group,
            f"Throat hackle {i + 1:02}",
            a,
            b,
            w,
            0.82 if i < 4 else 0.62,
            mat,
            body_surface,
            bend=0.065,
        )
    for i, (a, b, w) in enumerate(
        [
            ((287, 273), (396, 427), 14),
            ((310, 276), (431, 445), 12),
            ((335, 273), (463, 453), 11),
            ((359, 269), (487, 448), 10),
            ((382, 275), (501, 438), 9),
        ]
    ):
        feather(
            group,
            f"Folded wing • primary {i + 1:02}",
            a,
            b,
            w,
            1.05 - 0.035 * i,
            mat,
            body_surface,
            bend=0.068,
        )
    for i, (a, b) in enumerate(
        [
            ((261, 320), (317, 389)),
            ((287, 342), (345, 420)),
            ((288, 375), (350, 463)),
            ((322, 387), (385, 460)),
            ((367, 401), (422, 459)),
            ((401, 411), (468, 457)),
        ]
    ):
        feather(
            group,
            f"Tail and flank plume {i + 1:02}",
            a,
            b,
            9.5,
            0.62,
            mat,
            body_surface,
            bend=0.08,
        )
    wing = dome(
        group,
        "Folded wing • shoulder",
        [
            (263, 208),
            (273, 184),
            (299, 169),
            (331, 173),
            (357, 184),
            (381, 207),
            (401, 238),
            (416, 267),
            (435, 303),
            (445, 336),
            (427, 332),
            (413, 326),
            (411, 334),
            (388, 324),
            (374, 316),
            (369, 322),
            (346, 311),
            (321, 297),
            (298, 280),
            (280, 257),
            (269, 234),
        ],
        (319, 220),
        1.08,
        2.26,
        mat,
    )
    bpy.context.view_layer.update()
    wing_surface = BVHTree.FromObject(wing, bpy.context.evaluated_depsgraph_get())
    for i, (a, b, w) in enumerate(
        [
            ((280, 198), (299, 234), 10),
            ((299, 189), (326, 230), 12),
            ((322, 188), (348, 222), 10),
            ((342, 196), (377, 240), 10),
            ((281, 227), (322, 286), 15),
            ((306, 232), (353, 286), 14),
            ((335, 230), (380, 277), 12),
            ((363, 239), (414, 296), 12),
        ]
    ):
        feather(
            group,
            f"Wing covert {i + 1:02}",
            a,
            b,
            w,
            0.88 if i < 4 else 0.98,
            mat,
            wing_surface,
            bend=0.20,
        )
    dome(
        group,
        "Lower mandible",
        [
            (59, 147),
            (97, 132),
            (163, 126),
            (200, 135),
            (205, 146),
            (181, 154),
            (120, 148),
            (81, 150),
        ],
        (154, 141),
        0.87,
        1.99,
        mat,
    )
    dome(
        group,
        "Upper mandible",
        [
            (57, 147),
            (78, 128),
            (115, 114),
            (153, 106),
            (179, 104),
            (194, 112),
            (203, 126),
            (198, 137),
            (175, 138),
            (139, 132),
            (101, 134),
        ],
        (151, 122),
        0.73,
        2.46,
        mat,
    )
    # An eyelid and pupil read by changes of level on plain paper.
    orbital_rim = []
    for j in range(80):
        theta = 2 * pi * j / 80
        sn, co = sin(theta), cos(theta)
        orbital_rim.append(
            xyz(220 + 17.5 * co, 116 + 12.3 * sn - 2.2 * co, 2.34 - 0.20 * sn)
        )
    tube(group, "Eye • orbital rim", orbital_rim, 0.18, mat, True)
    dome(
        group,
        "Eye • rounded pupil",
        [
            (211, 115),
            (214, 109),
            (222, 107),
            (227, 112),
            (227, 119),
            (222, 124),
            (214, 122),
        ],
        (219, 115),
        1.84,
        3.01,
        mat,
    )
    nostril = [
        xyz(170 + 8 * cos(t * pi / 32), 118 + 4.4 * sin(t * pi / 32), 2.35)
        for t in range(64)
    ]
    tube(group, "Bill • naris rim", nostril, 0.115, mat, True)


def make_key(group, mat):
    """Model the shank, two-tooth bit and pierced bow as one continuous relief."""
    # u follows the shank towards the bow. v points out towards the teeth.
    dx = 0.36
    dy = sqrt(1 - dx * dx)

    def xy(u, v):
        return xyz(68 + dx * u - dy * v, 31 + dy * u + dx * v, 0)[:2]

    # The silhouette and aperture are editable closed splines. The shared
    # perimeter gives the thin web between the teeth the same face as the stem.
    profile = bpy.data.curves.new("Key profile with pierced bow", "CURVE")
    profile.dimensions = "2D"
    profile.fill_mode = "BOTH"
    profile.extrude = 0.045
    profile.bevel_depth = 0.095
    profile.bevel_resolution = 5

    def contour(points):
        spline = profile.splines.new("POLY")
        spline.points.add(len(points) - 1)
        for point, (u, v) in zip(spline.points, points):
            point.co = (*xy(u, v), 0, 1)
        spline.use_cyclic_u = True

    # Start on the right edge of the stem, walk around the bit, and join
    # the bow just off its crown. The opening between the teeth faces left.
    join = 0.19
    outer = [
        (-0.5, -4.8),
        (-2, -3.5),
        (-2, 3.5),
        (0, 5.2),
        (2, 5.2),
        (2, 40),
        (3.5, 41.5),
        (13.5, 41.5),
        (15, 40),
        (15, 17),
        (43, 17),
        (43, 38.5),
        (44.5, 40),
        (54, 40),
        (55.5, 38.5),
        (55.5, 5.2),
    ]

    def bow_point(angle, along, across):
        # The artist drew the long axis of the bow closer to horizontal than
        # the teeth. Both its inner and outer edges share that cant.
        v = across * sin(angle)
        return (187 - along * cos(angle) - 0.22 * v, v)

    for j in range(121):
        angle = join + (2 * pi - 2 * join) * j / 120
        outer.append(bow_point(angle, 21.8, 28.8))
    contour(outer)
    # Winding opposite the outer spline cuts the handhold out of the key.
    contour([bow_point(-t * 2 * pi / 96, 13.6, 20.5) for t in range(96)])

    obj = bpy.data.objects.new("Key • two-tooth bit, shank and oval bow", profile)
    group.objects.link(obj)
    profile.materials.append(mat)
    # Form a low, rolled shoulder instead of a wire floating above the datum.
    # The beak sits in front of the shank at the grip.
    obj.scale.z = 5.35
    obj.location.z = 0.69


def make_crest(scene):
    mat = material("Plain sculpting plaster", (0.74, 0.74, 0.74), roughness=0.82)
    root = collection(scene, "Crest sculpture")
    groups = []
    for name in ["Wreath", "Gateway", "Key", "Raven"]:
        group = bpy.data.collections.new(name)
        root.children.link(group)
        groups.append(group)
    torse(groups[0], mat)
    castle(groups[1], mat)
    make_key(groups[2], mat)
    raven(groups[3], mat)
    return [o for g in groups for o in g.objects]
