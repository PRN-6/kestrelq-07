"""Shared Blender 5.3 modeling, PBR atlas, KTX2/Meshopt export, and Cycles render toolkit for Legion units."""
import json
from math import atan2, cos, pi, radians, sin
from pathlib import Path
import struct

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

X = Vector((1, 0, 0))
Y = Vector((0, 1, 0))
Z = Vector((0, 0, 1))
V = Vector

(
    SILVER_HI,
    SILVER_MID,
    STEEL_BLUE,
    SLATE_METAL,
    DARK_FRAME,
    GUNMETAL,
    CHROME,
    BLACK_STEEL,
    RUBBER,
    TITANIUM,
    OLIVE_DRAB,
    BRONZE_PIN,
    HAZARD_DARK,
    EDGE_WEAR,
    VOID_RECESS,
    WHITE_MARK,
) = range(16)

LEGION_TILES = [
    ("c6d7eb", 0.27, 0.80),  # 0 SILVER_HI
    ("96aec8", 0.33, 0.76),  # 1 SILVER_MID
    ("5d728c", 0.40, 0.74),  # 2 STEEL_BLUE
    ("3f4c5e", 0.44, 0.78),  # 3 SLATE_METAL
    ("1f252e", 0.50, 0.72),  # 4 DARK_FRAME
    ("2c333e", 0.42, 0.84),  # 5 GUNMETAL
    ("c4cfd9", 0.18, 0.94),  # 6 CHROME
    ("14181e", 0.58, 0.45),  # 7 BLACK_STEEL
    ("191c22", 0.82, 0.05),  # 8 RUBBER
    ("7b8999", 0.36, 0.86),  # 9 TITANIUM
    ("4f5948", 0.56, 0.36),  # 10 OLIVE_DRAB
    ("8f7352", 0.38, 0.82),  # 11 BRONZE_PIN
    ("6c422c", 0.52, 0.35),  # 12 HAZARD_DARK
    ("d8e3f0", 0.24, 0.88),  # 13 EDGE_WEAR
    ("0b0e13", 0.78, 0.15),  # 14 VOID_RECESS
    ("e0e7ef", 0.44, 0.22),  # 15 WHITE_MARK
]


def create_legion_materials(atlas_size=512, seed=8601):
    """Creates procedural brushed metallic Legion PBR atlas and subtle crimson optic material."""
    n = atlas_size // 4
    color = np.ones((atlas_size, atlas_size, 4), dtype=np.float32)
    orm = np.ones((atlas_size, atlas_size, 4), dtype=np.float32)
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n] / n
    edges = np.minimum.reduce([x, y, 1 - x, 1 - y])

    for i, (hexcode, rough, metal) in enumerate(LEGION_TILES):
        c = np.array(list(bytes.fromhex(hexcode)), dtype=np.float32) / 255.0
        noise = rng.normal(0, 0.008, x.shape)
        # Subtle anisotropic metallic grain + soft edge ambient occlusion without repeating stripes
        grain = np.sin(y * 420 * pi + rng.random() * 6) * 0.004 + np.cos(x * 7 * pi) * 0.004
        grime = np.clip(0.09 - edges + grain, 0, 0.07) * (1.5 if i in (DARK_FRAME, GUNMETAL) else 0.7)
        wear = np.where((edges < 0.045) & (grain + noise > 0.006), 0.08, 0)
        sub = np.s_[i // 4 * n : (i // 4 + 1) * n, i % 4 * n : (i % 4 + 1) * n]
        color[sub][:, :, :3] = np.clip(c * (1 - grime + grain + noise + wear)[:, :, None], 0, 1)
        orm[sub][:, :, 0] = 1 - grime * 1.15
        orm[sub][:, :, 1] = np.clip(rough + grain * 1.1 + noise + grime - wear, 0.14, 0.96)
        orm[sub][:, :, 2] = np.clip(metal + wear * 0.4, 0.0, 1.0)

    mat = bpy.data.materials.new("MAT_Legion_Alloy")
    mat.use_backface_culling = True
    tree = mat.node_tree
    shader = tree.nodes.get("Principled BSDF")

    for data, name, srgb, ypos in ((color, "LegionCoatings", True, 300), (orm, "LegionORM", False, -60)):
        img = bpy.data.images.new(name, width=atlas_size, height=atlas_size, alpha=False)
        if not srgb:
            img.colorspace_settings.name = "Non-Color"
        img.pixels.foreach_set(data.ravel())
        img.update()
        img.pack()
        tex = tree.nodes.new("ShaderNodeTexImage")
        tex.location = (-780, ypos)
        tex.image = img
        if srgb:
            tree.links.new(tex.outputs[0], shader.inputs["Base Color"])
        else:
            sep = tree.nodes.new("ShaderNodeSeparateColor")
            sep.location = (-420, ypos)
            tree.links.new(tex.outputs[0], sep.inputs[0])
            tree.links.new(sep.outputs[1], shader.inputs["Roughness"])
            tree.links.new(sep.outputs[2], shader.inputs["Metallic"])
            group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
            group.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
            output = tree.nodes.new("ShaderNodeGroup")
            output.node_tree = group
            output.location = (-190, -520)
            tree.links.new(sep.outputs[0], output.inputs[0])

    optic = bpy.data.materials.new("MAT_Legion_Optic")
    bsdf = optic.node_tree.nodes.get("Principled BSDF")
    for k, v in [
        ("Base Color", (0.28, 0.008, 0.006, 1.0)),
        ("Metallic", 0.42),
        ("Roughness", 0.15),
        ("Emission Color", (0.95, 0.04, 0.02, 1.0)),
        ("Emission Strength", 1.9),
    ]:
        bsdf.inputs[k].default_value = v

    return mat, optic


def node(name, parent=None, pos=(0, 0, 0), data=None):
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    obj.location = pos
    if not data:
        obj.empty_display_type = "ARROWS"
        obj.empty_display_size = 0.10
    return obj


class Part:
    """BMesh rigid mechanical part builder with beveled armor plating and atlas UVs."""

    def __init__(self, name, parent, mat, optic_mat=None, pos=(0, 0, 0), is_optic=False):
        self.mesh = bpy.data.meshes.new(name)
        self.obj = node(name, parent, pos, self.mesh)
        self.mesh.materials.append(optic_mat if (is_optic and optic_mat) else mat)
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new()

    def shell(self, rings, tile=SILVER_HI, bevel=0.0, smooth=False, closed=False):
        bm = self.bm
        n = len(rings[0])
        rows = [[bm.verts.new(v) for v in row] for row in rings]
        faces = []
        if not closed:
            for row in (rows[0], rows[-1]):
                faces.append(bm.faces.new(row))
        for a, b in zip(rows, rows[1:] + ([rows[0]] if closed else [])):
            for j in range(n):
                f = bm.faces.new((a[j - 1], a[j], b[j], b[j - 1]))
                f.smooth = smooth
                faces.append(f)
        for f in faces:
            f.material_index = tile
        bmesh.ops.recalc_face_normals(bm, faces=faces)
        if bevel > 0:
            edges = list({e for f in faces for e in f.edges if e.calc_face_angle(0) > 0.25})
            if edges:
                bmesh.ops.bevel(
                    bm,
                    geom=edges,
                    offset=bevel,
                    segments=2 if bevel >= 0.015 else 1,
                    affect="EDGES",
                    material=tile,
                    clamp_overlap=True,
                    profile=0.55,
                )

    def box(self, p, size, tile=GUNMETAL, bevel=0.008, rot=None):
        center = V(p)
        a, b, c = [s * 0.5 for s in size]
        r = rot if rot is not None else Matrix.Identity(3)
        self.shell(
            [[center + r @ V((x, y, z)) for x, z in [(-a, -c), (a, -c), (a, c), (-a, c)]] for y in (-b, b)],
            tile,
            bevel,
        )

    def plate(self, x, width, profile, tile=SILVER_HI, bevel=0.010):
        self.shell([[(x + side, y, z) for y, z in profile] for side in (-width / 2, width / 2)], tile, bevel)

    def loft(self, stations, tile=SILVER_HI, bevel=0.014, cut=0.25):
        rings = []
        for y, x, z, w, h in stations:
            a, b = w * 0.5, h * 0.5
            d = min(a, b) * cut
            if cut == 0:
                path = [(-a, -b), (a, -b), (a, b), (-a, b)]
            else:
                path = [
                    (-a + d, -b),
                    (a - d, -b),
                    (a, -b + d),
                    (a, b - d),
                    (a - d, b),
                    (-a + d, b),
                    (-a, b - d),
                    (-a, -b + d),
                ]
            rings.append([(x + u, y, z + v) for u, v in path])
        self.shell(rings, tile, bevel)

    def pin(self, a, b, r, tile=GUNMETAL, n=16, r2=None, bevel=0.0):
        a, b = V(a), V(b)
        d = (b - a).normalized()
        i = d.orthogonal().normalized()
        j = d.cross(i)
        angles = [cos(t * 2 * pi / n) * i + sin(t * 2 * pi / n) * j for t in range(n)]
        self.shell(
            [[p + v * rad for v in angles] for p, rad in ((a, r), (b, r if r2 is None else r2))],
            tile,
            bevel,
            n > 9,
        )

    def disc(self, p, axis, r, length, tile=GUNMETAL, n=20, bevel=0.0):
        self.pin(V(p) - axis * length * 0.5, V(p) + axis * length * 0.5, r, tile, n, bevel=bevel)

    def hose(self, points, r=0.022, tile=RUBBER):
        points = [V(p) for p in points]
        path = []
        steps = 4
        for k in range(len(points) - 1):
            a, b, c, d = points[max(0, k - 1)], points[k], points[k + 1], points[min(k + 2, len(points) - 1)]
            for t in (q / steps for q in range(steps)):
                path.append(0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t ** 3))
        path.append(points[-1])
        rings = []
        u = (path[1] - path[0]).orthogonal().normalized()
        count = 8
        for k, p in enumerate(path):
            d = (path[min(len(path) - 1, k + 1)] - path[max(0, k - 1)]).normalized()
            v = d.cross(u).normalized()
            u = v.cross(d)
            rings.append([p + r * (u * cos(t * 2 * pi / count) + v * sin(t * 2 * pi / count)) for t in range(count)])
        self.shell(rings, tile, smooth=True)

    def bolt(self, p, d, r=0.018):
        p = V(p)
        self.pin(p - d * 0.002, p + d * 0.006, r * 1.4, DARK_FRAME, 8)
        self.pin(p + d * 0.005, p + d * 0.014, r, TITANIUM, 6)

    def finish(self):
        for f in self.bm.faces:
            tile = f.material_index
            f.material_index = 0
            f.normal_update()
            axes = sorted(range(3), key=lambda j: abs(f.normal[j]))[:2]
            a, b = axes
            uv = [(l.vert.co[a], l.vert.co[b]) for l in f.loops]
            x0, y0 = min(u for u, _ in uv), min(v for _, v in uv)
            x1, y1 = max(u for u, _ in uv), max(v for _, v in uv)
            for l, (u, v) in zip(f.loops, uv):
                l[self.uv].uv = (
                    (tile % 4 + 0.065 + 0.87 * (u - x0) / max(0.10, x1 - x0)) / 4,
                    (tile // 4 + 0.065 + 0.87 * (v - y0) / max(0.10, y1 - y0)) / 4,
                )
        self.bm.to_mesh(self.mesh)
        self.bm.free()
        self.mesh.update()


def add_hip_drum(part, pos, radius, width, armor_tile=SILVER_MID):
    p = V(pos)
    part.disc(p, X, radius, width, DARK_FRAME, 24, 0.006)
    for s in (-1, 1):
        face = p + X * (s * width * 0.5)
        part.disc(face + X * (s * 0.022), X, radius * 0.86, 0.036, armor_tile, 20, 0.005)
        part.disc(face + X * (s * 0.045), X, radius * 0.56, 0.024, GUNMETAL, 16)
        part.disc(face + X * (s * 0.060), X, radius * 0.30, 0.020, TITANIUM, 12)
        for k in range(6):
            th = k * pi / 3
            part.bolt(face + X * (s * 0.038) + (Y * cos(th) + Z * sin(th)) * radius * 0.72, X * s, radius * 0.065)


def add_leg(
    chassis,
    mat,
    parts_list,
    code,
    mount_pos,
    yaw_deg,
    femur_vec,
    tibia_vec,
    armor_tile=SILVER_HI,
    sub_tile=STEEL_BLUE,
    femur_w=0.22,
    tibia_w=0.18,
    foot_len=0.58,
    foot_w=0.30,
    crest_h=0.22,
    add_piston=True,
):
    """Builds a rigid articulated Legion leg with hip drum, faceted shin armor, piston, and skid foot."""
    base = f"Leg_{code}_"
    root = node(base + "Root", chassis, mount_pos)
    root.rotation_euler = (0, 0, radians(yaw_deg))
    hip = node(base + "Hip", root)

    fv = V(femur_vec)
    tv = V(tibia_vec)
    ankle_clearance = max(0.125, tibia_w * 0.46 + 0.045)
    world_foot_z = chassis.location.z + mount_pos[2] + fv.z + tv.z
    if world_foot_z < ankle_clearance:
        tv = V((tv.x, tv.y, tv.z + (ankle_clearance - world_foot_z)))
        world_foot_z = ankle_clearance
    sole_drop = world_foot_z

    knee = node(base + "Knee", hip, fv)
    foot = node(base + "Foot", knee, tv)

    # Upper leg (Hip -> Knee)
    upper = Part(base + "Upper", hip, mat)
    parts_list.append(upper)
    add_hip_drum(upper, (0, 0, 0), femur_w * 0.82, femur_w * 1.15, sub_tile)
    f_dir = fv.normalized()
    # Structural dark femur beam + tapered upper armor fairing
    upper.pin(f_dir * 0.05, fv - f_dir * 0.04, femur_w * 0.36, DARK_FRAME, 10)
    upper.loft(
        [
            (0.12, 0, fv.z * 0.10 + 0.05, femur_w * 0.96, femur_w * 0.78),
            (fv.y * 0.52, 0, fv.z * 0.52 + 0.06, femur_w * 0.90, femur_w * 0.70),
            (fv.y - 0.08, 0, fv.z + 0.04, femur_w * 0.72, femur_w * 0.54),
        ],
        armor_tile,
        0.012,
        0.28,
    )
    # Knee joint drum
    add_hip_drum(upper, fv, tibia_w * 0.92, femur_w * 1.05, armor_tile)

    # Lower leg (Knee -> Foot) with sharp faceted outer armor blade integrated smoothly over knee drum
    lower = Part(base + "Lower", knee, mat)
    parts_list.append(lower)
    lower.pin((0, 0, 0), tv, tibia_w * 0.30, DARK_FRAME, 10)
    # Tapered wedge-profile shin plate: wider at knee joint, razor-tapered at ankle
    p_top = V((0, 0.02, crest_h * 0.62))
    p_knee = V((0, 0.14, 0.06))
    p_mid = tv * 0.36 + V((0, 0.11, 0.04))
    p_low = tv * 0.84 + V((0, 0.05, 0.02))
    p_ank = tv + V((0, 0.0, 0.04))
    lower.loft(
        [
            (p_top.y, 0, p_top.z, tibia_w * 0.92, 0.10),
            (p_knee.y, 0, p_knee.z, tibia_w * 1.24, 0.22),
            (p_mid.y, 0, p_mid.z, tibia_w * 1.12, 0.23),
            (p_low.y, 0, p_low.z, tibia_w * 0.64, 0.14),
            (p_ank.y, 0, p_ank.z, tibia_w * 0.42, 0.08),
        ],
        armor_tile,
        0.011,
        0.26,
    )
    # Inner dark truss strut + hydraulic lines
    lower.pin(V((0, -0.07, -0.03)), tv * 0.88 + V((0, -0.06, 0.02)), tibia_w * 0.22, GUNMETAL, 8)
    lower.hose([V((tibia_w * 0.36, 0.02, 0.04)), tv * 0.45 + V((tibia_w * 0.40, -0.05, 0.0)), tv * 0.85], 0.016)

    # Skid foot resting flat at exact Z = 0 in world coordinates
    shoe = Part(base + "Shoe", foot, mat)
    parts_list.append(shoe)
    shoe.disc((0, 0, 0), X, tibia_w * 0.42, tibia_w * 0.88, DARK_FRAME, 14)
    shoe.pin((0, 0, 0), (0, 0, -sole_drop * 0.62), tibia_w * 0.26, GUNMETAL, 10)
    # Sleek tapered skid pad sole (bottom flat at -sole_drop -> world Z = 0)
    pad_h = 0.075
    shoe.loft(
        [
            (-foot_len * 0.42, 0, -sole_drop + pad_h * 0.5, foot_w * 0.65, pad_h),
            (0, 0, -sole_drop + pad_h * 1.15 * 0.5, foot_w, pad_h * 1.15),
            (foot_len * 0.55, 0, -sole_drop + pad_h * 0.90 * 0.5, foot_w * 0.52, pad_h * 0.90),
        ],
        GUNMETAL,
        0.008,
        0.25,
    )
    shoe.box((0, 0, -sole_drop + pad_h + 0.015), (foot_w * 0.62, foot_len * 0.45, 0.05), sub_tile, 0.006)
    node(base + "Contact", foot, (0, 0, -sole_drop))

    # Coaxial piston linkage scaled to actual joint span
    if add_piston:
        sleeve_pt = fv * 0.52 + V((0, 0, -0.10))
        rod_pt = tv * 0.34 + V((0, -0.06, 0.03))
        sleeve = node(base + "Sleeve", hip, sleeve_pt)
        rod = node(base + "Rod", knee, rod_pt)
        upin = node(base + "UpperPin", hip, sleeve_pt)
        lpin = node(base + "LowerPin", knee, rod_pt)
        for pnode, target in ((sleeve, lpin), (rod, upin)):
            c = pnode.constraints.new("TRACK_TO")
            c.target = target
            c.track_axis = "TRACK_Y"
            c.up_axis = "UP_Z"
        span = (fv + rod_pt - sleeve_pt).length
        cyl_len = max(0.18, span * 0.56)
        rod_len = max(0.20, span * 0.62)
        p_cyl = Part(base + "Cylinder", sleeve, mat)
        p_rod = Part(base + "Piston", rod, mat)
        parts_list.extend([p_cyl, p_rod])
        p_cyl.pin((0, 0, 0), (0, cyl_len, 0), 0.040, GUNMETAL, 12)
        p_cyl.disc((0, cyl_len, 0), Y, 0.048, 0.035, TITANIUM, 12)
        p_rod.pin((0, 0, 0), (0, rod_len, 0), 0.022, CHROME, 12)

    return root, hip, knee, foot


def compact_glb(path: Path):
    """Strip PNG fallbacks left by Blender 5.3 when combining KTX2 and Meshopt."""
    blob = path.read_bytes()
    limit = 20 + struct.unpack_from("<I", blob, 12)[0]
    doc = json.loads(blob[20:limit])
    binary = memoryview(blob)[limit + 8 :]
    ext = "KHR_texture_basisu"
    if "textures" in doc and doc["textures"]:
        images = []
        for t in doc["textures"]:
            t.pop("source", None)
            ref = t["extensions"][ext]
            image = doc["images"][ref["source"]]
            assert image["mimeType"] == "image/ktx2"
            ref["source"] = len(images)
            images.append(image)
        doc["images"] = images
        if ext not in doc.get("extensionsRequired", []):
            doc.setdefault("extensionsRequired", []).append(ext)
    packed = bytearray()

    def copy(view):
        start = view.get("byteOffset", 0)
        view["byteOffset"] = len(packed)
        packed.extend(binary[start : start + view["byteLength"]])
        packed.extend(bytes(-len(packed) % 4))

    views = doc["bufferViews"]
    keep = set(a["bufferView"] for a in doc.get("accessors", []) + doc.get("images", []))
    idx = {}
    for k, view in enumerate(views):
        if k not in keep:
            continue
        idx[k] = len(idx)
        copy(view if view["buffer"] == 0 else view["extensions"]["EXT_meshopt_compression"])
    for a in doc.get("accessors", []) + doc.get("images", []):
        a["bufferView"] = idx[a["bufferView"]]
    doc["bufferViews"] = [views[k] for k in idx]
    doc["buffers"][0]["byteLength"] = len(packed)
    metadata = json.dumps(doc, separators=(",", ":")).encode()
    metadata += b" " * (-len(metadata) % 4)
    path.write_bytes(
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(metadata) + len(packed), len(metadata), b"JSON")
        + metadata
        + struct.pack("<I4s", len(packed), b"BIN\0")
        + packed
    )


def export_glb(filepath: Path):
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        export_yup=True,
        export_animations=False,
        export_meshopt_compression_enable=True,
        export_meshopt_extension="EXT_meshopt_compression",
        export_image_add_compressed_images=True,
        export_compressed_images_type="KTX2",
        export_compressed_images_fallback=False,
        export_use_ktx_compression=True,
    )
    compact_glb(filepath)


def render_studio_plate(scene, out_path: Path, cam_loc=(-5.8, 7.6, 4.2), target=(0, 0, 1.15), lens=48):
    """Renders a clean Cycles OptiX/CPU verification plate matching the reference aesthetic."""
    w = bpy.data.worlds.new("LegionStudio")
    scene.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.14, 0.16, 0.20, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.45

    def aim(o, tgt):
        o.rotation_euler = (V(tgt) - o.location).to_track_quat("-Z", "Y").to_euler()

    for pos, power, size, rgb in [
        ((-5, 6, 8), 1400, 5, (0.94, 0.97, 1.0)),
        ((5, 2, 5), 900, 4, (0.72, 0.84, 1.0)),
        ((0, -6, 6), 1100, 4, (0.98, 0.95, 0.90)),
    ]:
        light = bpy.data.lights.new("StudioBox", "AREA")
        light.energy = power
        light.size = size
        light.color = rgb
        aim(node("StudioBox", pos=pos, data=light), target)

    bpy.ops.mesh.primitive_plane_add(size=120, location=(0, 0, -0.002))
    floor = bpy.context.object
    fmat = bpy.data.materials.new("SlateFloor")
    fmat.diffuse_color = (0.045, 0.055, 0.068, 1)
    floor.data.materials.append(fmat)

    cam = node("Cam", data=bpy.data.cameras.new("Cam"))
    scene.camera = cam
    cam.location = cam_loc
    aim(cam, target)
    cam.data.type = "PERSP"
    cam.data.lens = lens

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for dev_type in ("OPTIX", "CUDA", "HIP"):
            prefs.compute_device_type = dev_type
            prefs.get_devices()
            if any(d.type == dev_type for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == dev_type
                scene.cycles.device = "GPU"
                break
    except (TypeError, RuntimeError, KeyError):
        pass

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 680
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)
