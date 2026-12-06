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


def torse(group, gold, dark):
    for strand, mat in enumerate((gold, dark)):
        vertices = []
        faces = []
        rings = 164
        sides = 28
        for i in range(rings + 1):
            u = 0.0001 + 0.9998 * i / rings
            # Both strands converge to rounded end caps.
            taper = sqrt(max(0, 1 - (max(0, abs(2 * u - 1) - 0.88) / 0.12) ** 2))
            phase = 5.4 * pi * u + strand * pi
            x = 59 + 550 * u
            center_y = 632 + 15 * u + 12 * cos(phase) * taper
            center_z = 0.87 + 0.46 * sin(phase) * taper
            for j in range(sides):
                theta = 2 * pi * j / sides
                vertices.append(
                    xyz(
                        x,
                        center_y + 23 * taper * cos(theta),
                        center_z + 0.57 * taper * sin(theta),
                    )
                )
        for i in range(rings):
            for j in range(sides):
                a = i * sides + j
                b = i * sides + (j + 1) % sides
                faces.append((a, a + sides, b + sides, b))
        faces += [
            tuple(reversed(range(sides))),
            tuple(range(rings * sides, (rings + 1) * sides)),
        ]
        mesh_object(group, "Wreath • " + mat.name, vertices, faces, mat)


def castle(group, gold, shade):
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
    prism(group, "Curtain wall with open gateway", wall, -0.12, 0.85, 0.09, gold)
    for x, y in [(110, 476), (248, 480), (421, 481), (548, 477)]:
        dome(
            group,
            "Rounded tower shaft",
            [(x - 28, y), (x + 27, y), (x + 25, 622), (x - 25, 618)],
            (x - 1, 552),
            0.48,
            1.32,
            gold,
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
            1.30,
            0.10,
            gold,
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
                gold,
            )
    for x in (160, 187, 216, 280, 357, 465, 488):
        prism(
            group,
            "Parapet merlon",
            [(x, 479), (x, 453), (x + 15, 453), (x + 15, 479)],
            0.05,
            0.74,
            0.08,
            gold,
        )
    for x1, x2 in [(138, 220), (450, 520)]:
        for y in (533, 572):
            tube(
                group,
                "Masonry course",
                [xyz(x1, y, 0.85), xyz(x2, y + 1, 0.85)],
                0.060,
                shade,
            )
        for x, y0, y1 in [
            (x1 + 28, 509, 532),
            (x1 + 44, 534, 571),
            (x1 + 23, 574, 608),
        ]:
            tube(
                group,
                "Masonry joint",
                [xyz(x, y0, 0.85), xyz(x, y1, 0.85)],
                0.049,
                shade,
            )
    # The raised grille is visible only in the head of the open gateway.
    for x in (307, 323, 339, 355):
        y = 570 - 58 * sqrt(1 - ((x - 331) / 52) ** 2)
        prism(
            group,
            "Raised portcullis tooth",
            [
                (x - 2.8, y - 3),
                (x + 2.8, y - 3),
                (x + 2.5, y + 11),
                (x, y + 17),
                (x - 2.5, y + 11),
            ],
            0.16,
            0.65,
            0.035,
            shade,
        )
    door = (
        [xyz(279, 624, 1.00)]
        + [xyz(x, y, 1.00) for x, y in reversed(arch)]
        + [xyz(383, 628, 1.00)]
    )
    tube(group, "Raised arch moulding", door, 0.115, gold)


def feather(group, name, start, end, width, base, peak, mat, surface=None):
    x, y = start
    ex, ey = end
    dx = ex - x
    dy = ey - y
    length = sqrt(dx * dx + dy * dy)
    nx = -dy / length
    ny = dx / length

    def point(t, w):
        return (x + t * dx + nx * w * width, y + t * dy + ny * w * width)

    outline = [
        point(0, 0),
        point(0.18, -0.75),
        point(0.48, -1),
        point(0.77, -0.55),
        point(1, 0),
        point(0.74, 0.50),
        point(0.46, 0.85),
        point(0.18, 0.75),
    ]
    obj = dome(group, name, outline, point(0.42, 0), base, peak, mat)
    if surface is not None:
        # Seat each feather on the curved anatomy rather than a flat XY plane.
        for vertex in obj.data.vertices:
            x, y, z = vertex.co
            hit = surface.ray_cast((x, y, 10), (0, 0, -1), 15)[0]
            if hit is not None:
                vertex.co.z = hit.z + (z - base) - 0.045
        obj.data.update()


def raven(group, dark, feather_mat, bright, eye):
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
        2.43,
        dark,
    )
    dome(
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
        2.47,
        dark,
    )
    bpy.context.view_layer.update()
    body_surface = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    for i, (a, b, w) in enumerate(
        [
            ((205, 173), (186, 255), 9),
            ((226, 184), (206, 278), 10),
            ((246, 206), (235, 306), 10),
            ((242, 272), (252, 347), 9),
            ((256, 300), (282, 373), 10),
        ]
    ):
        feather(
            group,
            "Throat hackle %02d" % (i + 1),
            a,
            b,
            w,
            0,
            0.20,
            feather_mat,
            body_surface,
        )
    # Long flight feathers under the shorter, overlapping coverts.
    for i, (a, b, w) in enumerate(
        [
            ((302, 252), (409, 409), 17),
            ((323, 247), (445, 437), 17),
            ((347, 244), (473, 441), 15),
            ((373, 247), (501, 438), 13),
            ((382, 271), (505, 455), 11),
        ]
    ):
        feather(
            group,
            "Primary %02d" % (i + 1),
            a,
            b,
            w,
            1.42,
            2.15 + 0.038 * i,
            feather_mat,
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
        1.30,
        2.84,
        feather_mat,
    )
    bpy.context.view_layer.update()
    wing_surface = BVHTree.FromObject(wing, bpy.context.evaluated_depsgraph_get())
    for i, (a, b, w) in enumerate(
        [
            ((276, 208), (307, 239), 9),
            ((294, 197), (333, 234), 10),
            ((315, 193), (355, 233), 9),
            ((338, 197), (376, 238), 9),
            ((286, 234), (335, 275), 12),
            ((311, 234), (363, 280), 12),
            ((338, 237), (392, 282), 11),
            ((365, 243), (413, 290), 10),
        ]
    ):
        feather(
            group,
            "Wing covert %02d" % (i + 1),
            a,
            b,
            w,
            0,
            0.26 - 0.015 * (i % 4),
            feather_mat,
            wing_surface,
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
        1.04,
        1.68,
        dark,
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
            (175, 143),
            (139, 137),
            (101, 137),
        ],
        (151, 122),
        1.33,
        2.02,
        feather_mat,
    )
    dome(
        group,
        "Cere",
        [(163, 115), (171, 109), (182, 110), (187, 117), (182, 124), (167, 124)],
        (175, 117),
        1.86,
        2.08,
        dark,
    )
    dome(
        group,
        "Eye rim",
        [
            (202, 114),
            (211, 104),
            (223, 102),
            (234, 107),
            (238, 116),
            (231, 126),
            (218, 130),
            (208, 125),
        ],
        (220, 116),
        2.13,
        2.65,
        bright,
    )
    dome(
        group,
        "Eye",
        [
            (209, 115),
            (216, 108),
            (226, 108),
            (232, 114),
            (228, 122),
            (218, 124),
            (212, 121),
        ],
        (220, 115),
        2.48,
        2.77,
        eye,
    )
    dome(
        group,
        "Eye glint",
        [(214, 112), (216, 110), (219, 111), (219, 114), (216, 115)],
        (217, 112),
        2.68,
        2.79,
        bright,
    )


def make_crest(scene):
    gold = material("Brushed gold", (0.53, 0.292, 0.067), 0.73)
    shade = material("Antique gold", (0.38, 0.19, 0.045), 0.66)
    dark = material("Blackened bronze", (0.047, 0.057, 0.066), 0.46)
    feather_mat = material("Raven plumage", (0.085, 0.098, 0.108), 0.52)
    eye = material("Polished eye", (0.014, 0.011, 0.01), 0.28, 0.15)
    root = collection(scene, "Crest sculpture")
    groups = []
    for name in ["Wreath", "Gateway", "Key", "Raven"]:
        group = bpy.data.collections.new(name)
        root.children.link(group)
        groups.append(group)
    torse(groups[0], gold, dark)
    castle(groups[1], gold, shade)
    key = groups[2]
    tube(
        key,
        "Key • cylindrical stem",
        [xyz(69, 32, 1.18), xyz(133, 192, 1.18)],
        0.158,
        gold,
    )
    ring = [
        xyz(
            136 + 26 * cos(2 * pi * j / 72),
            206 + 16 * sin(2 * pi * j / 72) - 3 * cos(2 * pi * j / 72),
            1.18,
        )
        for j in range(72)
    ]
    tube(key, "Key • pierced bow", ring, 0.19, gold, True)
    prism(
        key,
        "Key • wards",
        [
            (69, 29),
            (25, 41),
            (31, 58),
            (42, 55),
            (40, 49),
            (59, 44),
            (63, 62),
            (47, 67),
            (52, 82),
            (69, 77),
            (72, 85),
            (51, 91),
            (54, 100),
            (81, 91),
        ],
        0.86,
        1.42,
        0.08,
        gold,
    )
    raven(groups[3], dark, feather_mat, gold, eye)
    return [o for g in groups for o in g.objects]
