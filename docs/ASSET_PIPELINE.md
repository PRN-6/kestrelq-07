# Project 86 — Mechanical Asset Pipeline & Blender Export Conventions

This document defines the exact structural, scale, naming, material, and compression standards required before importing Blender-generated mechanical combat vehicles (quadrupedal Feldreß-inspired mechs, autonomous enemy drones, and battlefield props) into `AssetManager`.

## 1. Scale & Coordinate Orientation

| Property         | Standard                                | Notes                                               |
| ---------------- | --------------------------------------- | --------------------------------------------------- |
| Unit Scale       | **1.0 Three.js unit = 1.0 meter**       | Matches Rapier3D physics world units.               |
| Up Axis          | **`+Y` Up**                             | Enable **+Y Up** in Blender glTF 2.0 exporter.      |
| Forward Axis     | **`-Z` Forward**                        | Front optical visor & primary hull nose face `-Z`.  |
| Right Axis       | **`+X` Right**                          | Standard right-handed coordinate space.             |
| Origin Pivot     | Ground contact center `(0, 0, 0)`       | Feet resting on `y = 0` plane in neutral bind pose. |
| Transform Freeze | Scale `(1, 1, 1)`, Rotation `(0, 0, 0)` | Apply All Transforms (`Ctrl+A`) before export.      |

## 2. Required Quadrupedal Mech Node Hierarchy

`bindMechRigHandles()` and `validateMechRigHierarchy()` in `src/game/entities/mech/MechRigContract.ts` enforce the following exact node names (as `Group` / `Object3D` empties or mesh parents):

```text
<MechRoot>
└── Chassis
    ├── TurretPivot                  # Y-axis azimuth rotation (independent turret)
    │   └── BarrelElevationPivot     # X-axis pitch elevation
    │       └── MuzzleAnchor         # Projectile/muzzle-flash spawn point (-Z forward)
    ├── CameraAnchor                 # Optional cockpit / OTS anchor reference
    ├── Leg_FL_Root                  # Front-Left mount frame
    │   └── Leg_FL_Hip               # Hip ball/yaw-pitch pivot
    │       └── Leg_FL_Knee          # Knee hinge pivot
    │           └── Leg_FL_Foot      # Ground contact / ankle pivot
    ├── Leg_FR_Root -> Leg_FR_Hip -> Leg_FR_Knee -> Leg_FR_Foot
    ├── Leg_RL_Root -> Leg_RL_Hip -> Leg_RL_Knee -> Leg_RL_Foot
    └── Leg_RR_Root -> Leg_RR_Hip -> Leg_RR_Knee -> Leg_RR_Foot
```

### Mechanical Pivot Placement Rules

- **Leg_XX_Hip**: Centered precisely on the mechanical ball-joint or yaw-clevis axis.
- **Leg_XX_Knee**: Centered on the primary knee hinge pin; local `-Z` or local `+X` hinge axis consistent across all four legs.
- **Leg_XX_Foot**: Centered at the lowest sole contact point (`y = 0` in neutral pose) for Phase 02 raycast/IK foot planting.
- **TurretPivot**: Centered on the dorsal turret ring rotational axis.
- **BarrelElevationPivot**: Centered on the gun trunnion pin so barrel elevation does not clip the turret roof.

## 3. Animation Clips

Export non-procedural mechanical actions as glTF animation clips using consistent naming:

- `Idle_Loop` — Subtle cooling vent / sensor micro-motion.
- `Cockpit_Open` / `Cockpit_Close` — Canopy hatch articulation.
- `Recoil_Primary` — Barrel hydraulic recoil & return stroke.
- `Destroy_Collapse` — Mechanical shutdown / leg collapse sequence.

Procedural walking, stride interpolation, and terrain adaptation (Phase 02) drive `Leg_XX_Hip`, `Leg_XX_Knee`, and `Leg_XX_Foot` directly at runtime.

## 4. Material & Texture Standards

- **Material Naming**:
  - `MAT_<Asset>_ArmorPrimary`
  - `MAT_<Asset>_ArmorSecondary`
  - `MAT_<Asset>_ChassisDark`
  - `MAT_<Asset>_JointMetal`
  - `MAT_<Asset>_OpticsEmissive`
  - `MAT_<Asset>_Decals`
- **PBR Channels**:
  - Albedo / Base Color (`sRGB`)
  - Packed ORM (`Linear` color space: **R** = Ambient Occlusion, **G** = Roughness, **B** = Metallic)
  - Tangent-space Normal Map (`Linear`, OpenGL `+Y` normal convention)
  - Emissive Map (`sRGB`) for optical sensors & status lights only
- **Resolution Budgets**:
  - Player Mech: `2048 x 2048` max (`1024 x 1024` on Medium/Low presets via mip/LOD).
  - Enemy Mechs: `1024 x 1024` max.
  - Environmental Props: `512 x 512` to `1024 x 1024`.
- **Compression**:
  - Textures: **KTX2 (Basis Universal UASTC/ETC1S)** decoded via local `/assets/decoders/basis/` transcoders.
  - Geometry: **Draco** or **Meshopt (`EXT_meshopt_compression`)** via local `/assets/decoders/draco/` and embedded `MeshoptDecoder`.

## 5. Level of Detail (LOD) Conventions

Multi-LOD exports should name sibling meshes with explicit suffixes (`_LOD0`, `_LOD1`, `_LOD2`) so `createLODGroup()` in `src/game/debug/PerformanceTools.ts` can swap detail automatically:

- `_LOD0`: Full mechanical detail (`0m – 35m`, target `<= 35k` triangles for player unit).
- `_LOD1`: Simplified pistons, cables removed (`35m – 90m`, target `<= 12k` triangles).
- `_LOD2`: Silhouette hull & limbs (`90m+`, target `<= 3.5k` triangles).
