"""Build, export (Meshopt + KTX2 GLB), and Cycles-render all 7 Legion enemy machines from LEGION:LIST."""
import json
from math import cos, pi, radians, sin
from pathlib import Path
import struct
import sys

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from legion_kit import (
    BLACK_STEEL,
    CHROME,
    DARK_FRAME,
    EDGE_WEAR,
    GUNMETAL,
    OLIVE_DRAB,
    RUBBER,
    SILVER_HI,
    SILVER_MID,
    SLATE_METAL,
    STEEL_BLUE,
    TITANIUM,
    VOID_RECESS,
    Part,
    V,
    X,
    Y,
    Z,
    add_hip_drum,
    add_leg,
    create_legion_materials,
    export_glb,
    node,
    render_studio_plate,
)

ROOT = HERE.parents[1]
EXPORT_DIR = ROOT / "public/assets/models/enemies"
RENDER_DIR = ROOT / "docs/enemies"
ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []


def make_radiator_comb(part, base_pos, end_pos, count, fin_len, fin_h, tile=GUNMETAL):
    p0, p1 = V(base_pos), V(end_pos)
    for i in range(count):
        t = i / max(1, count - 1)
        p = p0.lerp(p1, t)
        # Sharp swept-back metallic heat radiator spike
        part.plate(
            p.x,
            0.032,
            [
                (p.y + 0.08, p.z + fin_h * 0.45),
                (p.y - fin_len, p.z + fin_h * 0.12),
                (p.y - fin_len * 0.88, p.z - fin_h * 0.32),
                (p.y + 0.06, p.z - fin_h * 0.45),
            ],
            tile,
            0.004,
        )


def build_ameise(mat, optic, parts):
    """01 Scout Type: AMEISE — razor-tapered dorsal sail, rear radiator spikes, sharp beak prow, 6 legs."""
    root = node("Legion_Root")
    root["unitId"] = "ameise"
    root["unitName"] = "01 AMEISE // SCOUT TYPE"
    chassis = node("Chassis", root, (0, 0, 1.24))
    node("CameraAnchor", chassis, (0, 0.3, 0.85))

    hull = Part("Hull_Main", chassis, mat)
    parts.append(hull)

    # Sharp angular bird-beak prow & dark recessed mechanical chest bay
    hull.shell(
        [
            [(-0.34, -0.85, -0.18), (0.34, -0.85, -0.18), (0.48, -0.85, 0.08), (-0.48, -0.85, 0.08)],
            [(-0.46, 0.25, -0.22), (0.46, 0.25, -0.22), (0.58, 0.25, 0.14), (-0.58, 0.25, 0.14)],
            [(-0.32, 0.96, -0.20), (0.32, 0.96, -0.20), (0.42, 0.96, 0.08), (-0.42, 0.96, 0.08)],
            [(-0.10, 1.56, -0.12), (0.10, 1.56, -0.12), (0.16, 1.56, 0.02), (-0.16, 1.56, 0.02)],
            [(-0.02, 1.82, -0.09), (0.02, 1.82, -0.09), (0.04, 1.82, -0.04), (-0.04, 1.82, -0.04)],
        ],
        SILVER_MID,
        0.014,
    )
    # Recessed dark mechanical belly & sensor shroud beneath beak
    hull.loft(
        [
            (-0.92, 0, -0.32, 0.64, 0.26),
            (0.45, 0, -0.30, 0.72, 0.28),
            (1.12, 0, -0.36, 0.44, 0.22),
            (1.48, 0, -0.28, 0.18, 0.12),
        ],
        DARK_FRAME,
        0.008,
        0.22,
    )
    eye = Part("Front_Optical_Sensor", chassis, mat, optic, is_optic=True)
    parts.append(eye)
    eye.box((0, 1.38, -0.26), (0.18, 0.10, 0.07), 0, 0.003)

    # Razor-tapered triangular dorsal sail carapace matching media_1797226416705_b3ca45ac.jpg
    hull.shell(
        [
            [(-0.46, 0.85, 0.02), (0.46, 0.85, 0.02), (0.18, 0.85, 0.24), (-0.18, 0.85, 0.24)],
            [(-0.42, 0.10, 0.06), (0.42, 0.10, 0.06), (0.12, 0.10, 0.62), (-0.12, 0.10, 0.62)],
            [(-0.32, -0.68, 0.04), (0.32, -0.68, 0.04), (0.08, -0.68, 1.18), (-0.08, -0.68, 1.18)],
            [(-0.16, -1.35, 0.06), (0.16, -1.35, 0.06), (0.04, -1.58, 1.72), (-0.04, -1.58, 1.72)],
        ],
        SILVER_HI,
        0.014,
    )
    # Dark recessed spine trim tucked cleanly inside dorsal sail trailing edge
    hull.box((0, -1.26, 0.84), (0.09, 0.24, 1.38), DARK_FRAME, 0.005, Matrix.Rotation(radians(-14), 3, "X"))
    make_radiator_comb(hull, (0, -1.22, 0.16), (0, -1.52, 1.54), 12, 0.48, 0.082, GUNMETAL)

    for s in (-1, 1):
        hull.box((s * 0.48, -0.05, 0.04), (0.24, 1.32, 0.30), DARK_FRAME, 0.008)
        hull.hose([(s * 0.44, 0.68, -0.06), (s * 0.58, 0.12, -0.22), (s * 0.46, -0.58, 0.05)], 0.020)

    # Twin forward chamfered gun/sensor pods flanking brow
    yaw = node("Turret_Yaw", chassis, (0, 0.38, 0.24))
    pitch = node("Turret_Pitch", yaw, (0, 0.08, 0.02))
    pods = Part("Weapon_Assembly", pitch, mat)
    parts.append(pods)
    for s in (-1, 1):
        pods.loft(
            [
                (-0.28, s * 0.38, 0.02, 0.20, 0.18),
                (0.45, s * 0.37, 0.03, 0.22, 0.20),
                (1.18, s * 0.36, 0.00, 0.16, 0.15),
                (1.36, s * 0.36, -0.02, 0.11, 0.10),
            ],
            SILVER_HI,
            0.010,
            0.22,
        )
        pods.pin((s * 0.36, 1.26, -0.02), (s * 0.36, 1.52, -0.02), 0.042, GUNMETAL, 14)
        pods.disc((s * 0.36, 1.525, -0.02), Y, 0.024, 0.02, VOID_RECESS, 12)
        pods.box((s * 0.38, 0.12, 0.12), (0.10, 0.68, 0.05), SLATE_METAL, 0.004)
    node("Muzzle_Anchor", pitch, (0, 1.54, -0.02))

    # 6 articulated legs (3 per side)
    specs = [
        ("FL", (-0.60, 0.62, -0.04), 40, (0, 0.90, 0.42), (0, 0.70, -1.62)),
        ("FR", (0.60, 0.62, -0.04), -40, (0, 0.90, 0.42), (0, 0.70, -1.62)),
        ("ML", (-0.66, -0.04, 0.02), 88, (0, 0.96, 0.48), (0, 0.76, -1.74)),
        ("MR", (0.66, -0.04, 0.02), -88, (0, 0.96, 0.48), (0, 0.76, -1.74)),
        ("RL", (-0.60, -0.74, 0.06), 130, (0, 0.94, 0.44), (0, 0.74, -1.74)),
        ("RR", (0.60, -0.74, 0.06), -130, (0, 0.94, 0.44), (0, 0.74, -1.74)),
    ]
    for code, mpos, ydeg, fv, tv in specs:
        add_leg(chassis, mat, parts, code, mpos, ydeg, fv, tv, SILVER_HI, STEEL_BLUE, 0.19, 0.15, 0.56, 0.26, 0.22)

    return root, (-4.9, 5.8, 3.3), (0, 0, 1.15)


def build_grauwolf(mat, optic, parts):
    """02 Dragoon Type: GRAUWOLF — wedge cowl, elevated missile pod, twin rear wing blades, 6 legs."""
    root = node("Legion_Root")
    root["unitId"] = "grauwolf"
    root["unitName"] = "02 GRAUWOLF // DRAGOON TYPE"
    chassis = node("Chassis", root, (0, 0, 1.32))
    node("CameraAnchor", chassis, (0, 0.1, 0.85))

    hull = Part("Hull_Main", chassis, mat)
    parts.append(hull)

    # Broad angular arrowhead cowl
    hull.loft(
        [
            (-1.35, 0, 0.02, 1.25, 0.56),
            (-0.35, 0, 0.04, 1.68, 0.68),
            (0.65, 0, -0.02, 1.54, 0.58),
            (1.42, 0, -0.10, 0.92, 0.36),
            (1.78, 0, -0.16, 0.32, 0.18),
        ],
        SILVER_MID,
        0.015,
        0.28,
    )
    hull.box((0, 0.10, -0.24), (1.05, 1.80, 0.26), DARK_FRAME, 0.010)
    # Recessed crimson visor bar
    eye = Part("Front_Optical_Sensor", chassis, mat, optic, is_optic=True)
    parts.append(eye)
    eye.box((0, 1.48, -0.06), (0.62, 0.06, 0.07), 0, 0.003)

    # Twin swept-up rear close-combat high-frequency wing blades
    for s in (-1, 1):
        hull.plate(
            s * 0.72,
            0.12,
            [(-0.65, 0.18), (-1.95, 1.15), (-2.15, 1.02), (-1.05, 0.06), (-0.45, 0.04)],
            SILVER_HI,
            0.010,
        )
        hull.plate(s * 0.72, 0.05, [(-0.78, 0.14), (-1.98, 1.08), (-2.08, 1.01), (-0.95, 0.07)], EDGE_WEAR, 0.004)

    # Elevated dorsal multi-tube missile launcher turret
    yaw = node("Turret_Yaw", chassis, (0, -0.18, 0.38))
    turret_base = Part("Turret_Base", yaw, mat)
    parts.append(turret_base)
    turret_base.disc((0, 0, 0.04), Z, 0.44, 0.12, DARK_FRAME, 24)
    for s in (-1, 1):
        turret_base.plate(s * 0.26, 0.11, [(-0.28, 0.06), (-0.10, 0.48), (0.20, 0.48), (0.12, 0.06)], SLATE_METAL, 0.010)

    pitch = node("Turret_Pitch", yaw, (0, 0.05, 0.52))
    pod = Part("Weapon_Assembly", pitch, mat)
    parts.append(pod)
    pod.loft(
        [
            (-0.88, 0, 0.06, 0.68, 0.46),
            (0.0, 0, 0.08, 0.78, 0.52),
            (0.84, 0, 0.05, 0.74, 0.48),
        ],
        OLIVE_DRAB,
        0.016,
        0.24,
    )
    pod.box((0, 0.02, 0.32), (0.54, 1.15, 0.10), DARK_FRAME, 0.008)
    for row_z in (-0.04, 0.14):
        for col_x in (-0.20, 0.0, 0.20):
            pod.disc((col_x, 0.85, row_z), Y, 0.072, 0.04, VOID_RECESS, 12)
    node("Muzzle_Anchor", pitch, (0, 0.88, 0.05))

    specs = [
        ("FL", (-0.74, 0.70, -0.02), 38, (0, 0.96, 0.52), (0, 0.76, -1.82)),
        ("FR", (0.74, 0.70, -0.02), -38, (0, 0.96, 0.52), (0, 0.76, -1.82)),
        ("ML", (-0.82, -0.05, 0.02), 90, (0, 1.00, 0.54), (0, 0.80, -1.88)),
        ("MR", (0.82, -0.05, 0.02), -90, (0, 1.00, 0.54), (0, 0.80, -1.88)),
        ("RL", (-0.72, -0.82, 0.04), 132, (0, 0.98, 0.50), (0, 0.78, -1.86)),
        ("RR", (0.72, -0.82, 0.04), -132, (0, 0.98, 0.50), (0, 0.78, -1.86)),
    ]
    for code, mpos, ydeg, fv, tv in specs:
        add_leg(chassis, mat, parts, code, mpos, ydeg, fv, tv, SILVER_MID, SLATE_METAL, 0.22, 0.18, 0.54, 0.24, 0.26)

    return root, (-5.6, 6.8, 3.8), (0, 0, 1.25)


def build_mine(mat, optic, parts):
    """03 Antipersonnel Special Weapon: SELF-PROPELLED MINE — humanoid-scale skeletal unit."""
    root = node("Legion_Root")
    root["unitId"] = "mine"
    root["unitName"] = "03 SELF-PROPELLED MINE // ANTIPERSONNEL"
    chassis = node("Chassis", root, (0, 0, 0.96))
    node("CameraAnchor", chassis, (0, 0.15, 0.72))

    torso = Part("Hull_Main", chassis, mat)
    parts.append(torso)
    # Pelvis & spinal frame
    torso.box((0, 0, 0.0), (0.34, 0.24, 0.18), DARK_FRAME, 0.010)
    torso.pin((0, -0.04, 0.08), (0, -0.04, 0.58), 0.07, GUNMETAL, 12)
    # Ribbed chest shell
    torso.loft(
        [
            (-0.14, 0, 0.34, 0.44, 0.46),
            (0.0, 0, 0.38, 0.52, 0.52),
            (0.16, 0, 0.34, 0.36, 0.40),
        ],
        SILVER_MID,
        0.012,
        0.30,
    )
    for kz in (0.20, 0.32, 0.44):
        torso.box((0, 0.06, kz), (0.56, 0.34, 0.045), SLATE_METAL, 0.005)

    # Head turret + single creepy crimson sensor eye + twin blade arms
    yaw = node("Turret_Yaw", chassis, (0, 0, 0.62))
    pitch = node("Turret_Pitch", yaw, (0, 0.02, 0.04))
    head = Part("Weapon_Assembly", pitch, mat)
    parts.append(head)
    head.loft([(-0.14, 0, 0.08, 0.26, 0.26), (0.04, 0, 0.10, 0.30, 0.28), (0.18, 0, 0.08, 0.22, 0.22)], SILVER_HI, 0.014, 0.38)
    eye = Part("Front_Optical_Sensor", pitch, mat, optic, is_optic=True)
    parts.append(eye)
    eye.disc((0, 0.18, 0.08), Y, 0.065, 0.03, 0, 16)

    # Articulated skeletal blade arms mounted on chassis shoulders
    for s in (-1, 1):
        torso.disc((s * 0.32, 0, 0.50), X, 0.09, 0.10, DARK_FRAME, 14)
        torso.pin((s * 0.34, 0, 0.50), (s * 0.48, 0.38, 0.24), 0.036, GUNMETAL, 10)
        torso.pin((s * 0.48, 0.38, 0.24), (s * 0.38, 0.84, 0.08), 0.028, TITANIUM, 8)
        torso.plate(s * 0.38, 0.025, [(0.80, 0.09), (1.16, -0.04), (0.86, -0.02)], EDGE_WEAR, 0.003)
    node("Muzzle_Anchor", pitch, (0, 0.24, 0.08))

    # 2 bipedal digitigrade legs (left / right)
    add_leg(chassis, mat, parts, "FL", (-0.22, 0.04, -0.04), 8, (0, 0.28, -0.26), (0, -0.14, -0.66), SILVER_HI, DARK_FRAME, 0.12, 0.09, 0.36, 0.16, 0.10, add_piston=False)
    add_leg(chassis, mat, parts, "FR", (0.22, 0.04, -0.04), -8, (0, 0.28, -0.26), (0, -0.14, -0.66), SILVER_HI, DARK_FRAME, 0.12, 0.09, 0.36, 0.16, 0.10, add_piston=False)

    return root, (-2.8, 3.4, 2.0), (0, 0, 0.95)


def build_lowe(mat, optic, parts):
    """04 Tank Type: LÖWE — low wide octagonal hull, broad flat 120mm cannon turret, 8 legs."""
    root = node("Legion_Root")
    root["unitId"] = "lowe"
    root["unitName"] = "04 LÖWE // TANK TYPE"
    chassis = node("Chassis", root, (0, 0, 1.28))
    node("CameraAnchor", chassis, (0, 0.2, 1.15))

    hull = Part("Hull_Main", chassis, mat)
    parts.append(hull)
    hull.loft(
        [
            (-1.62, 0, -0.04, 2.15, 0.56),
            (-0.85, 0, 0.0, 2.58, 0.66),
            (0.85, 0, 0.0, 2.58, 0.66),
            (1.62, 0, -0.06, 2.05, 0.52),
            (1.96, 0, -0.12, 1.35, 0.34),
        ],
        STEEL_BLUE,
        0.016,
        0.24,
    )
    hull.box((0, 0, -0.34), (1.75, 2.65, 0.26), DARK_FRAME, 0.010)

    # Broad flat octagonal MBT turret + 120mm smoothbore barrel
    yaw = node("Turret_Yaw", chassis, (0, 0.05, 0.36))
    turret_ring = Part("Turret_Ring", yaw, mat)
    parts.append(turret_ring)
    turret_ring.disc((0, 0, 0.05), Z, 0.92, 0.14, DARK_FRAME, 32)
    turret_ring.loft(
        [
            (-1.55, 0, 0.32, 2.05, 0.50),
            (-0.65, 0, 0.36, 2.48, 0.58),
            (0.65, 0, 0.34, 2.38, 0.54),
            (1.42, 0, 0.28, 1.55, 0.42),
        ],
        SILVER_HI,
        0.018,
        0.28,
    )
    # Side reactive armor cheeks, dorsal cupola, & turret optics
    for s in (-1, 1):
        turret_ring.box((s * 1.26, 0.05, 0.30), (0.24, 1.95, 0.36), SILVER_MID, 0.010)
        turret_ring.box((s * 0.75, -0.82, 0.64), (0.42, 0.68, 0.09), SLATE_METAL, 0.006)
    turret_ring.disc((-0.42, -0.22, 0.68), Z, 0.28, 0.12, SLATE_METAL, 18)
    turret_ring.disc((-0.42, -0.22, 0.76), Z, 0.16, 0.06, GUNMETAL, 14)
    eye = Part("Front_Optical_Sensor", yaw, mat, optic, is_optic=True)
    parts.append(eye)
    eye.box((0.46, 1.34, 0.44), (0.24, 0.12, 0.10), 0, 0.004)

    pitch = node("Turret_Pitch", yaw, (0, 1.28, 0.32))
    mantlet = Part("Weapon_Assembly", pitch, mat)
    parts.append(mantlet)
    mantlet.box((0, 0.10, 0), (0.68, 0.52, 0.40), SLATE_METAL, 0.015)

    recoil = node("Weapon_Recoil", pitch)
    gun = Part("Barrel_120mm", recoil, mat)
    parts.append(gun)
    gun.pin((0, 0.25, 0), (0, 3.65, 0), 0.105, GUNMETAL, 20, 0.088)
    gun.pin((0, 1.55, 0), (0, 2.15, 0), 0.135, SILVER_MID, 18)  # Bore evacuator
    gun.box((0, 3.68, 0), (0.24, 0.34, 0.22), SLATE_METAL, 0.010)  # Muzzle brake
    gun.disc((0, 3.86, 0), Y, 0.082, 0.02, VOID_RECESS, 16)
    node("Muzzle_Anchor", recoil, (0, 3.88, 0))

    # 8 heavy tank legs (4 per side)
    y_stations = [1.14, 0.40, -0.40, -1.14]
    codes_l = ["FL", "FML", "RML", "RL"]
    codes_r = ["FR", "FMR", "RMR", "RR"]
    yaws = [36, 74, 106, 144]
    for code, yy, ydeg in zip(codes_l, y_stations, yaws):
        add_leg(chassis, mat, parts, code, (-1.18, yy, -0.04), ydeg, (0, 1.05, 0.34), (0, 0.85, -1.58), SILVER_MID, STEEL_BLUE, 0.26, 0.22, 0.68, 0.34, 0.24)
    for code, yy, ydeg in zip(codes_r, y_stations, yaws):
        add_leg(chassis, mat, parts, code, (1.18, yy, -0.04), -ydeg, (0, 1.05, 0.34), (0, 0.85, -1.58), SILVER_MID, STEEL_BLUE, 0.26, 0.22, 0.68, 0.34, 0.24)

    return root, (-7.4, 8.8, 4.4), (0, 0.35, 1.3)


def build_dinosauria(mat, optic, parts):
    """05 Heavy Tank Type: DINOSAURIA — massive 8-legged juggernaut with 155mm cannon & radiator wings."""
    root = node("Legion_Root")
    root["unitId"] = "dinosauria"
    root["unitName"] = "05 DINOSAURIA // HEAVY TANK TYPE"
    chassis = node("Chassis", root, (0, 0, 1.54))
    node("CameraAnchor", chassis, (0, 0.2, 1.45))

    hull = Part("Hull_Main", chassis, mat)
    parts.append(hull)
    hull.loft(
        [
            (-1.95, 0, -0.06, 2.55, 0.78),
            (-0.75, 0, 0.0, 3.10, 0.92),
            (0.95, 0, 0.0, 2.95, 0.88),
            (1.98, 0, -0.10, 2.05, 0.56),
        ],
        STEEL_BLUE,
        0.020,
        0.24,
    )
    # Broad swept armored shoulder wings + radiator spike fins
    for s in (-1, 1):
        hull.plate(
            s * 1.95,
            0.28,
            [(-1.65, 0.45), (-0.45, 0.68), (1.15, 0.55), (1.35, 0.24), (-1.45, 0.14)],
            SILVER_HI,
            0.016,
        )
        make_radiator_comb(hull, (s * 1.45, -1.15, 0.68), (s * 1.75, 0.85, 0.72), 9, 0.32, 0.22, GUNMETAL)
    eye = Part("Front_Optical_Sensor", chassis, mat, optic, is_optic=True)
    parts.append(eye)
    eye.box((0, 1.96, -0.06), (0.72, 0.10, 0.10), 0, 0.004)

    # Massive 155mm twin-shroud main turret
    yaw = node("Turret_Yaw", chassis, (0, -0.05, 0.48))
    turret = Part("Turret_Base", yaw, mat)
    parts.append(turret)
    turret.disc((0, 0, 0.08), Z, 1.12, 0.18, DARK_FRAME, 32)
    turret.loft(
        [
            (-1.88, 0, 0.44, 2.35, 0.72),
            (-0.65, 0, 0.50, 2.75, 0.82),
            (0.85, 0, 0.46, 2.45, 0.74),
            (1.68, 0, 0.36, 1.72, 0.54),
        ],
        SILVER_HI,
        0.022,
        0.28,
    )
    turret.box((0, -0.65, 0.94), (1.35, 1.35, 0.16), SLATE_METAL, 0.012)
    for s in (-1, 1):
        turret.disc((s * 1.05, 0.35, 0.56), X, 0.24, 0.28, GUNMETAL, 16)
        turret.pin((s * 1.05, 0.35, 0.56), (s * 1.05, 1.45, 0.56), 0.052, DARK_FRAME, 10)

    pitch = node("Turret_Pitch", yaw, (0, 1.35, 0.42))
    shroud = Part("Weapon_Assembly", pitch, mat)
    parts.append(shroud)
    shroud.loft(
        [
            (-0.25, 0, 0, 1.15, 0.64),
            (1.45, 0, 0, 0.92, 0.52),
            (2.45, 0, 0, 0.64, 0.40),
        ],
        SILVER_MID,
        0.018,
        0.24,
    )
    recoil = node("Weapon_Recoil", pitch)
    gun = Part("Barrel_155mm", recoil, mat)
    parts.append(gun)
    gun.pin((0, 1.6, 0), (0, 4.45, 0), 0.145, GUNMETAL, 22, 0.12)
    gun.box((0, 4.48, 0), (0.34, 0.46, 0.30), SLATE_METAL, 0.012)
    gun.disc((0, 4.72, 0), Y, 0.115, 0.02, VOID_RECESS, 16)
    node("Muzzle_Anchor", recoil, (0, 4.74, 0))

    y_stations = [1.35, 0.48, -0.45, -1.35]
    for code, yy, ydeg in zip(["FL", "FML", "RML", "RL"], y_stations, [36, 74, 106, 142]):
        add_leg(chassis, mat, parts, code, (-1.42, yy, -0.06), ydeg, (0, 1.25, 0.42), (0, 0.98, -1.90), SILVER_HI, SLATE_METAL, 0.34, 0.28, 0.80, 0.42, 0.32)
    for code, yy, ydeg in zip(["FR", "FMR", "RMR", "RR"], y_stations, [36, 74, 106, 142]):
        add_leg(chassis, mat, parts, code, (1.42, yy, -0.06), -ydeg, (0, 1.25, 0.42), (0, 0.98, -1.90), SILVER_HI, SLATE_METAL, 0.34, 0.28, 0.80, 0.42, 0.32)

    return root, (-9.2, 10.6, 5.2), (0, 0.5, 1.55)


def build_skorpion(mat, optic, parts):
    """06 Long-Range Gunner Type: SKORPION — vertical magazine shield, ultra-long 155mm gun, rear tail, 4 legs."""
    root = node("Legion_Root")
    root["unitId"] = "skorpion"
    root["unitName"] = "06 SKORPION // LONG-RANGE GUNNER"
    chassis = node("Chassis", root, (0, 0, 1.15))
    node("CameraAnchor", chassis, (0, 0.0, 1.05))

    hull = Part("Hull_Main", chassis, mat)
    parts.append(hull)
    hull.loft(
        [
            (-1.25, 0, 0.02, 0.92, 0.44),
            (0.0, 0, 0.0, 1.26, 0.52),
            (1.18, 0, -0.06, 0.86, 0.40),
            (1.62, 0, -0.10, 0.42, 0.24),
        ],
        STEEL_BLUE,
        0.014,
        0.24,
    )
    # Iconic long rear scorpion recoil-stabilizer tail
    hull.loft(
        [
            (-3.45, 0, 0.48, 0.24, 0.22),
            (-2.35, 0, 0.26, 0.36, 0.28),
            (-1.15, 0, 0.04, 0.52, 0.34),
        ],
        SILVER_MID,
        0.012,
        0.20,
    )
    hull.box((0, -3.48, 0.42), (0.62, 0.36, 0.28), GUNMETAL, 0.010)
    eye = Part("Front_Optical_Sensor", chassis, mat, optic, is_optic=True)
    parts.append(eye)
    eye.box((0, 1.62, -0.08), (0.24, 0.08, 0.07), 0, 0.004)

    # Tall rectangular vertical magazine/shield housing turret + ultra-long 155mm barrel
    yaw = node("Turret_Yaw", chassis, (0, 0.05, 0.26))
    pedestal = Part("Turret_Ring", yaw, mat)
    parts.append(pedestal)
    pedestal.disc((0, 0, 0.06), Z, 0.52, 0.14, DARK_FRAME, 24)

    pitch = node("Turret_Pitch", yaw, (0, 0.0, 0.32))
    breech = Part("Weapon_Assembly", pitch, mat)
    parts.append(breech)
    # Tall flat rectangular ammo shield with armored ribs & side autoloader drums
    breech.box((0, -0.12, 0.58), (0.52, 1.52, 1.26), SILVER_HI, 0.018)
    breech.box((0, -0.12, 1.26), (0.42, 1.35, 0.12), SLATE_METAL, 0.008)
    for s in (-1, 1):
        breech.box((s * 0.29, -0.12, 0.62), (0.06, 1.25, 0.96), SILVER_MID, 0.008)
        breech.box((s * 0.32, -0.62, 0.62), (0.08, 0.18, 0.84), DARK_FRAME, 0.005)
        breech.disc((s * 0.32, 0.18, 0.28), X, 0.20, 0.14, GUNMETAL, 18)
    breech.pin((0, 0.45, 0.02), (0, 2.25, 0.02), 0.11, DARK_FRAME, 14)

    recoil = node("Weapon_Recoil", pitch)
    gun = Part("Barrel_Artillery", recoil, mat)
    parts.append(gun)
    gun.pin((0, 0.55, 0.18), (0, 4.75, 0.18), 0.115, GUNMETAL, 20, 0.092)
    gun.box((0, 4.78, 0.18), (0.28, 0.42, 0.24), SLATE_METAL, 0.010)
    gun.disc((0, 5.00, 0.18), Y, 0.085, 0.02, VOID_RECESS, 16)
    node("Muzzle_Anchor", recoil, (0, 5.02, 0.18))

    # 4 long splayed outrigger stabilizer legs
    specs = [
        ("FL", (-0.58, 0.72, -0.02), 46, (0, 1.24, 0.32), (0, 0.94, -1.45)),
        ("FR", (0.58, 0.72, -0.02), -46, (0, 1.24, 0.32), (0, 0.94, -1.45)),
        ("RL", (-0.56, -0.78, -0.02), 132, (0, 1.24, 0.32), (0, 0.94, -1.45)),
        ("RR", (0.56, -0.78, -0.02), -132, (0, 1.24, 0.32), (0, 0.94, -1.45)),
    ]
    for code, mpos, ydeg, fv, tv in specs:
        add_leg(chassis, mat, parts, code, mpos, ydeg, fv, tv, SILVER_MID, GUNMETAL, 0.22, 0.17, 0.64, 0.28, 0.18)

    return root, (-7.8, 9.2, 4.4), (0, 0.3, 1.35)


def build_phonix(mat, optic, parts):
    """07 High-Mobility Type: PHÖNIX — crescent twin chain-blade wings, rear whips, 6 agile legs."""
    root = node("Legion_Root")
    root["unitId"] = "phonix"
    root["unitName"] = "07 PHÖNIX // HIGH-MOBILITY TYPE"
    chassis = node("Chassis", root, (0, 0, 1.20))
    node("CameraAnchor", chassis, (0, 0.15, 0.95))

    hull = Part("Hull_Main", chassis, mat)
    parts.append(hull)
    hull.loft(
        [
            (-1.25, 0, 0.04, 0.68, 0.42),
            (0.0, 0, 0.0, 0.98, 0.56),
            (1.15, 0, -0.06, 0.64, 0.40),
            (1.78, 0, -0.14, 0.18, 0.16),
        ],
        SILVER_HI,
        0.014,
        0.30,
    )
    # Twin long whip tails curving upward at rear
    for s in (-1, 1):
        hull.hose([(s * 0.24, -1.15, 0.06), (s * 0.48, -1.95, 0.45), (s * 0.62, -2.55, 1.15), (s * 0.52, -2.15, 1.75)], 0.026, GUNMETAL)
    eye = Part("Front_Optical_Sensor", chassis, mat, optic, is_optic=True)
    parts.append(eye)
    eye.box((0, 1.62, -0.08), (0.24, 0.10, 0.07), 0, 0.004)

    # Crescent high-frequency chain-blade wings mounted on upper pivot
    yaw = node("Turret_Yaw", chassis, (0, -0.10, 0.24))
    pitch = node("Turret_Pitch", yaw, (0, 0.0, 0.12))
    blades = Part("Weapon_Assembly", pitch, mat)
    parts.append(blades)
    for s in (-1, 1):
        add_hip_drum(blades, (s * 0.44, 0, 0.06), 0.20, 0.22, DARK_FRAME)
        # Sleek splayed crescent chain-blade wing tapering to a razor tip
        spine_pts = [
            (s * 0.48, -0.05, 0.08, 0.18, 0.26),
            (s * 0.72, -0.68, 0.62, 0.13, 0.36),
            (s * 0.94, -0.58, 1.38, 0.09, 0.42),
            (s * 1.05, 0.18, 1.88, 0.07, 0.34),
            (s * 0.96, 0.92, 1.72, 0.045, 0.18),
            (s * 0.78, 1.35, 1.24, 0.025, 0.05),
        ]
        rings = []
        for wx, wy, wz, thick, chord in spine_pts:
            rings.append([
                (wx - thick * 0.5, wy - chord * 0.5, wz),
                (wx + thick * 0.5, wy - chord * 0.5, wz),
                (wx + thick * 0.3, wy + chord * 0.5, wz + chord * 0.18),
                (wx - thick * 0.3, wy + chord * 0.5, wz + chord * 0.18),
            ])
        blades.shell(rings, SILVER_HI, 0.008)
    node("Muzzle_Anchor", pitch, (0, 1.25, 1.45))

    specs = [
        ("FL", (-0.54, 0.62, -0.02), 38, (0, 0.96, 0.58), (0, 0.80, -1.76)),
        ("FR", (0.54, 0.62, -0.02), -38, (0, 0.96, 0.58), (0, 0.80, -1.76)),
        ("ML", (-0.60, -0.05, 0.02), 92, (0, 1.00, 0.60), (0, 0.84, -1.82)),
        ("MR", (0.60, -0.05, 0.02), -92, (0, 1.00, 0.60), (0, 0.84, -1.82)),
        ("RL", (-0.52, -0.76, 0.04), 132, (0, 0.96, 0.56), (0, 0.80, -1.78)),
        ("RR", (0.52, -0.76, 0.04), -132, (0, 0.96, 0.56), (0, 0.80, -1.78)),
    ]
    for code, mpos, ydeg, fv, tv in specs:
        add_leg(chassis, mat, parts, code, mpos, ydeg, fv, tv, SILVER_HI, STEEL_BLUE, 0.19, 0.14, 0.58, 0.22, 0.28)

    return root, (-5.8, 6.8, 4.0), (0, 0, 1.35)


BUILDERS = {
    "ameise": build_ameise,
    "grauwolf": build_grauwolf,
    "mine": build_mine,
    "lowe": build_lowe,
    "dinosauria": build_dinosauria,
    "skorpion": build_skorpion,
    "phonix": build_phonix,
}


def build_unit(unit_id: str, do_render: bool):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    bpy.context.preferences.filepaths.save_version = 0
    bpy.context.preferences.filepaths.file_preview_type = "NONE"

    parts = []
    mat, optic = create_legion_materials(512, seed=8601 + list(BUILDERS).index(unit_id))
    _, cam_loc, target = BUILDERS[unit_id](mat, optic, parts)
    for p in parts:
        p.finish()

    bpy.context.view_layer.update()
    tris = sum(len(o.data.loop_triangles) for o in scene.objects if o.type == "MESH")

    blend_path = HERE / f"{unit_id}.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path), compress=True)

    glb_path = EXPORT_DIR / f"{unit_id}.glb"
    export_glb(glb_path)
    raw = glb_path.read_bytes()
    doc = json.loads(raw[20 : 20 + struct.unpack_from("<I", raw, 12)[0]])
    print(
        f"[LEGION:{unit_id.upper()}] tris={tris:,} glb={len(raw):,}B exts={doc.get('extensionsUsed')}",
        flush=True,
    )

    if do_render:
        render_studio_plate(scene, RENDER_DIR / f"{unit_id}-quarter.png", cam_loc=cam_loc, target=target)


if __name__ == "__main__":
    only = [a for a in ARGS if a in BUILDERS]
    targets = only if only else list(BUILDERS.keys())
    do_render = "--no-render" not in ARGS
    for uid in targets:
        build_unit(uid, do_render)
