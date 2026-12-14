import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { patrolClearance } from '@/game/entities/enemies/LegionDeployment';
import {
  BRIDGE_Z,
  HALF,
  RIM_START,
  RING_ROADS,
  ringRadius,
  crossZ,
  heightAt as defaultHeightAt,
  hollows,
  meadow,
  noise,
  randomStream,
  roadX,
  verge,
} from '@/game/world/terrain/Valley';
import {
  detailLevels,
  detailReady,
  GROUND_COVER_LAYER,
  pickLevel,
  type DetailLevel,
} from '@/game/rendering/detailLevels';
import { Pool } from './Pool';
import type { Weather } from '@/game/rendering/Weather';
import {
  applyFoliageWindAndCrushShader,
  detailRatios,
  extractRoadsidePrototypes,
  loadRoadsideBank,
  type RoadsideMeshPrototype,
  type RoadsidePropKind,
} from './RoadsideAssets';

export type SurfaceSampler = (x: number, z: number) => number;
export type ClearanceChecker = (x: number, z: number, radius: number) => boolean;
export type RoadsideBiome = 'ns_verge' | 'ew_verge' | 'hollow' | 'ruin_edge' | 'valley';

export interface RoadsidePlacement {
  readonly kind: RoadsidePropKind;
  readonly variantIndex: number;
  readonly x: number;
  readonly groundY: number;
  readonly minFootprintY: number;
  readonly z: number;
  readonly size: number;
  readonly yaw: number;
  readonly slopeNormalX: number;
  readonly slopeNormalZ: number;
  readonly conform: number;
  readonly sink: number;
  readonly solidRadius: number;
  readonly biome: RoadsideBiome;
}

export interface RoadsidePoolPlacement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly yaw: number;
}

export interface FullMapRoadsideLayout {
  readonly placements: readonly RoadsidePlacement[];
  readonly pools: readonly RoadsidePoolPlacement[];
}

export interface RoadsideEcosystemOptions {
  readonly weather?: Weather;
  readonly heightAt?: SurfaceSampler;
  readonly isClearOfScenery?: ClearanceChecker;
  readonly physicsWorld: PhysicsWorld;
  readonly tracks?: { map: THREE.Texture; center: THREE.Vector2; span?: number };
  readonly url?: string;
  readonly bankPromise?: Promise<GLTF>;
}

interface ScatterItem {
  readonly x: number;
  readonly z: number;
  readonly matrix: THREE.Matrix4;
  readonly scale: number;
  readonly reach: number;
}

/** Every placement of one prop model, plus one instanced mesh per detail level. */
interface Scatter {
  readonly proto: RoadsideMeshPrototype;
  readonly items: ScatterItem[];
  levels: DetailLevel[];
  meshes: THREE.InstancedMesh[];
}

/** Draw distances in metres. */
const PROP_REACH = 124;
const FLORA_REACH = 74;

const HERO_PATCH_BOUNDS = { minX: -0.6, maxX: 10.6, minZ: -9.6, maxZ: 3.6 };

const RESERVED_PADS: ReadonlyArray<readonly [number, number, number]> = [
  // Player spawn
  [0, 0, 4.6],
  // Dynamic crate stacks
  [-19, -15, 3.8],
  [33, -28, 3.8],
  [-65, 6, 3.8],
  [24, 71, 3.8],
  // Legion squadron initial spawns
  [-11, -18, 3.4],
  [11, -20, 3.4],
  [-4.5, -14, 2.8],
  [0, -28, 3.8],
  [0, -42, 4.2],
  [22, -38, 3.6],
  [-21, -24, 3.4],
];

const UP = new THREE.Vector3(0, 1, 0);

function sampleFootprint(heightAt: SurfaceSampler, x: number, z: number, radius: number) {
  const r = Math.max(0.28, radius);
  const yc = heightAt(x, z);
  const ypx = heightAt(x + r, z);
  const ymx = heightAt(x - r, z);
  const ypz = heightAt(x, z + r);
  const ymz = heightAt(x, z - r);
  const minY = Math.min(yc, ypx, ymx, ypz, ymz);
  const maxY = Math.max(yc, ypx, ymx, ypz, ymz);
  const dxSlope = (ypx - ymx) / (2 * r);
  const dzSlope = (ypz - ymz) / (2 * r);
  const slopeMag = Math.hypot(dxSlope, dzSlope);
  return { yc, minY, maxY, dxSlope, dzSlope, slopeMag };
}

/**
 * Generates deterministic, slope-grounded placements for all 6 Poly Haven roadside sets
 * and shallow rainwater pools across the Vesper Crossing valley.
 */
export function generateFullMapRoadsideLayout(
  heightAt: SurfaceSampler = defaultHeightAt,
  isClearOfScenery: ClearanceChecker = () => true,
): FullMapRoadsideLayout {
  const rng = randomStream(86042);
  const placements: RoadsidePlacement[] = [];
  const pools: RoadsidePoolPlacement[] = [];
  const solidColliders: Array<{ x: number; z: number; r: number }> = [];

  // 1. Place shallow rainwater pools across low muddy hollows and crossing drainage dips
  // Spaced >= 28m apart and clear of main road centerlines so at most one mirror runs per frame.
  const poolCandidates: Array<{ id: string; x: number; z: number; scale: number; yaw: number }> = [
    { id: 'south-west-verge', x: roadX(18) - 8.2, z: 18, scale: 0.9, yaw: 0.22 },
    { id: 'hollow-nw-crater', x: -13, z: -18, scale: 0.94, yaw: -0.45 },
    { id: 'hollow-ne-crater', x: 19, z: -32, scale: 1.05, yaw: 0.62 },
    { id: 'hollow-west-ruin', x: -58, z: 18, scale: 1.12, yaw: 1.1 },
    { id: 'hollow-south-crossing', x: -23, z: 64, scale: 0.92, yaw: -0.22 },
    { id: 'hollow-se-basin', x: 40, z: 70, scale: 1.15, yaw: 0.78 },
  ];

  for (const cand of poolCandidates) {
    if (
      cand.x >= HERO_PATCH_BOUNDS.minX &&
      cand.x <= HERO_PATCH_BOUNDS.maxX &&
      cand.z >= HERO_PATCH_BOUNDS.minZ &&
      cand.z <= HERO_PATCH_BOUNDS.maxZ
    ) {
      continue;
    }
    if (!isClearOfScenery(cand.x, cand.z, 2.2 * cand.scale)) continue;
    if (pools.some((p) => Math.hypot(p.x - cand.x, p.z - cand.z) < 28)) continue;

    const foot = sampleFootprint(heightAt, cand.x, cand.z, 1.4 * cand.scale);
    if (foot.slopeMag > 0.24) continue;
    // Anchor slightly above local basin floor so water edge recedes cleanly into mud bank.
    const waterY = foot.minY + 0.035;
    pools.push({
      id: cand.id,
      x: cand.x,
      y: waterY,
      z: cand.z,
      scale: cand.scale,
      yaw: cand.yaw,
    });
  }

  const isFree = (
    x: number,
    z: number,
    solidRadius: number,
    footprintRadius: number,
    allowRoadEdge: boolean,
  ): boolean => {
    if (Math.max(Math.abs(x), Math.abs(z)) > HALF - 16) return false;
    if (
      x >= HERO_PATCH_BOUNDS.minX - footprintRadius &&
      x <= HERO_PATCH_BOUNDS.maxX + footprintRadius &&
      z >= HERO_PATCH_BOUNDS.minZ - footprintRadius &&
      z <= HERO_PATCH_BOUNDS.maxZ + footprintRadius
    ) {
      return false;
    }

    const v = verge(x, z);
    if (solidRadius > 0) {
      if (v < 0.8 + solidRadius) return false;
    } else if (v < (allowRoadEdge ? -0.1 : 0.28)) {
      return false;
    }

    // Keep viaduct crossing opening unobstructed cleanly beneath broken span
    if (Math.abs(z - BRIDGE_Z) < 4.5 && Math.abs(x - roadX(BRIDGE_Z)) < 11) {
      return false;
    }

    for (const [rx, rz, rr] of RESERVED_PADS) {
      if (Math.hypot(x - rx, z - rz) < rr + Math.max(solidRadius, footprintRadius * 0.5)) {
        return false;
      }
    }

    if (solidRadius > 0 && patrolClearance(x, z) < solidRadius + 2.2) {
      return false;
    }

    if (!isClearOfScenery(x, z, Math.max(solidRadius, 0.25) + 0.35)) {
      return false;
    }

    for (const p of pools) {
      const dist = Math.hypot(x - p.x, z - p.z);
      if (dist < (solidRadius > 0 ? 2.5 * p.scale : 1.7 * p.scale)) {
        return false;
      }
    }

    if (solidRadius > 0) {
      for (const s of solidColliders) {
        if (Math.hypot(x - s.x, z - s.z) < solidRadius + s.r + 0.35) {
          return false;
        }
      }
    }
    return true;
  };

  const tryAdd = (
    kind: RoadsidePropKind,
    variantIndex: number,
    x: number,
    z: number,
    size: number,
    yaw: number,
    biome: RoadsideBiome,
    options: { allowRoadEdge?: boolean; solidRadius?: number; maxSlope?: number } = {},
  ): boolean => {
    const isSolidProp = kind === 'tree_stump_01' || kind === 'dead_tree_trunk' || size >= 0.98;
    const solidRadius =
      options.solidRadius ??
      (kind === 'tree_stump_01'
        ? size * 0.24
        : kind === 'dead_tree_trunk'
          ? size * 0.16
          : isSolidProp && kind === 'rock_moss_set_01'
            ? size * 0.36
            : 0);

    if (!isFree(x, z, solidRadius, size * 0.45, options.allowRoadEdge ?? false)) {
      return false;
    }

    const sampleR =
      kind === 'dead_tree_trunk'
        ? size * 0.44
        : kind === 'rock_moss_set_01'
          ? size * 0.44
          : size * 0.34;
    const foot = sampleFootprint(heightAt, x, z, sampleR);
    const maxSlope =
      options.maxSlope ??
      (kind === 'tree_stump_01' ? 0.32 : kind === 'dead_tree_trunk' ? 0.42 : 0.68);
    if (foot.slopeMag > maxSlope) {
      return false;
    }

    let conform = 0.25;
    let sink = 0.032 + foot.slopeMag * size * 0.14;
    if (kind === 'rock_moss_set_01') {
      conform = 0.58;
      sink = size * 0.14 + foot.slopeMag * size * 0.22;
    } else if (kind === 'dead_tree_trunk') {
      conform = 0.88;
      sink = size * 0.045 + foot.slopeMag * size * 0.12;
    } else if (kind === 'tree_stump_01') {
      conform = 0.14;
      sink = size * 0.09 + foot.slopeMag * size * 0.34;
    }

    const groundY = foot.yc;
    const minFootprintY =
      kind === 'rock_moss_set_01' || kind === 'tree_stump_01' || kind === 'dead_tree_trunk'
        ? foot.minY
        : Math.min(foot.yc, foot.minY + 0.015);

    if (solidRadius > 0) {
      solidColliders.push({ x, z, r: solidRadius });
    }

    placements.push({
      kind,
      variantIndex,
      x,
      groundY,
      minFootprintY,
      z,
      size,
      yaw,
      slopeNormalX: -foot.dxSlope,
      slopeNormalZ: -foot.dzSlope,
      conform,
      sink,
      solidRadius,
      biome,
    });
    return true;
  };

  const scatterClusterFlora = (
    cx: number,
    cz: number,
    spread: number,
    biome: RoadsideBiome,
    count: number,
    allowEdge = false,
  ) => {
    for (let k = 0; k < count; k += 1) {
      const a = rng() * Math.PI * 2;
      const d = (0.35 + rng() * 0.85) * spread;
      const px = cx + Math.cos(a) * d;
      const pz = cz + Math.sin(a) * d;
      const roll = rng();
      if (roll < 0.42) {
        // Favor lightest fern variants 0..2 most frequently
        tryAdd('fern_02', Math.floor(rng() * 4), px, pz, 0.78 + rng() * 0.72, rng() * 6.28, biome, {
          allowRoadEdge: allowEdge,
        });
      } else if (roll < 0.7) {
        // Favor lightweight periwinkle variants 0..3
        tryAdd(
          'periwinkle_plant',
          Math.floor(rng() * 4),
          px,
          pz,
          0.18 + rng() * 0.24,
          rng() * 6.28,
          biome,
          { allowRoadEdge: allowEdge },
        );
      } else {
        tryAdd(
          'weed_plant_02',
          Math.floor(rng() * 5),
          px,
          pz,
          0.26 + rng() * 0.36,
          rng() * 6.28,
          biome,
          { allowRoadEdge: allowEdge },
        );
      }
    }
  };

  // Keep the original dense shoulders through town, with wider spacing
  // between clusters on the longer approaches and around both loops.
  const reach = RIM_START - 6;
  // 2. North-South Road Shoulders
  let nsPocketIndex = 0;
  for (let z = -reach; z <= reach; z += z < -120 || z >= 120 ? 12 : 4) {
    const center = roadX(z);
    for (const side of [-1, 1] as const) {
      const offset = 6.2 + rng() * 3.9;
      const x = center + side * offset;
      const jitterZ = z + (rng() - 0.5) * 2.2;

      if (nsPocketIndex % 5 === 0) {
        const heroSize = rng() < 0.52 ? 2.25 + rng() * 0.55 : 3.25 + rng() * 0.85;
        const heroKind: RoadsidePropKind = heroSize < 2.9 ? 'tree_stump_01' : 'dead_tree_trunk';
        if (tryAdd(heroKind, 0, x + side * 1.1, jitterZ, heroSize, rng() * 6.28, 'ns_verge')) {
          scatterClusterFlora(x + side * 1.1, jitterZ, 2.2, 'ns_verge', 7, true);
        }
      }

      if (rng() < 0.78) {
        const rockSize = 0.65 + rng() * 1.08;
        tryAdd(
          'rock_moss_set_01',
          Math.floor(rng() * 6),
          x,
          jitterZ,
          rockSize,
          rng() * 6.28,
          'ns_verge',
          { allowRoadEdge: rockSize < 0.75 },
        );
      }

      scatterClusterFlora(x - side * 0.45, jitterZ, 1.5, 'ns_verge', 4, true);
      nsPocketIndex += 1;
    }
  }

  // 3. East-West Cross-Road Shoulders
  let ewPocketIndex = 0;
  for (let x = -reach; x <= reach; x += x < -120 || x >= 120 ? 12 : 4.8) {
    const centerZ = crossZ(x);
    for (const side of [-1, 1] as const) {
      const z = centerZ + side * (4.3 + rng() * 3.7);
      const jitterX = x + (rng() - 0.5) * 2.3;

      if (ewPocketIndex % 7 === 0 && Math.abs(x) > 12) {
        const isLog = ewPocketIndex % 2 === 0;
        if (
          tryAdd(
            isLog ? 'dead_tree_trunk' : 'tree_stump_01',
            0,
            jitterX,
            z + side * 0.9,
            isLog ? 3.45 + rng() * 0.6 : 2.15 + rng() * 0.45,
            rng() * 6.28,
            'ew_verge',
          )
        ) {
          scatterClusterFlora(jitterX, z + side * 0.9, 2.0, 'ew_verge', 6, true);
        }
      }

      if (rng() < 0.72) {
        tryAdd(
          'rock_moss_set_01',
          Math.floor(rng() * 6),
          jitterX,
          z,
          0.55 + rng() * 0.95,
          rng() * 6.28,
          'ew_verge',
          { allowRoadEdge: true },
        );
      }

      scatterClusterFlora(jitterX, z - side * 0.4, 1.4, 'ew_verge', 4, true);
      ewPocketIndex += 1;
    }
  }

  // 4. All 10 Hollows / Crater Rim Dressing (boulders, fallen logs, ferns, weeds)
  hollows.forEach(([hx, hz, hr], idx) => {
    const rimBoulders = Math.max(6, Math.round(hr * 0.85));
    for (let i = 0; i < rimBoulders; i += 1) {
      const ang = (i / rimBoulders) * Math.PI * 2 + rng() * 0.4;
      const rad = hr * (0.76 + rng() * 0.42);
      const px = hx + Math.cos(ang) * rad;
      const pz = hz + Math.sin(ang) * rad;
      const rSize = 0.72 + rng() * 1.15;
      tryAdd('rock_moss_set_01', (idx + i) % 6, px, pz, rSize, rng() * 6.28, 'hollow');
      scatterClusterFlora(px, pz, 1.5, 'hollow', 2);
    }

    if (idx % 2 === 0) {
      const logAng = rng() * Math.PI * 2;
      tryAdd(
        idx % 4 === 0 ? 'dead_tree_trunk' : 'tree_stump_01',
        0,
        hx + Math.cos(logAng) * (hr * 0.95),
        hz + Math.sin(logAng) * (hr * 0.95),
        idx % 4 === 0 ? 3.45 : 2.3,
        logAng + 1.2,
        'hollow',
      );
    }
  });

  // 5. Ruins, Viaduct Piers & Water Tower Perimeter Overgrowth
  for (let gx = -114; gx <= 114; gx += 6) {
    for (let gz = -114; gz <= 114; gz += 6) {
      const px = gx + (rng() - 0.5) * 4.5;
      const pz = gz + (rng() - 0.5) * 4.5;
      const nearStructure = !isClearOfScenery(px, pz, 2.2) && isClearOfScenery(px, pz, 0.35);
      if (!nearStructure) continue;

      if (rng() < 0.48) {
        tryAdd(
          'rock_moss_set_01',
          Math.floor(rng() * 6),
          px,
          pz,
          0.45 + rng() * 0.55,
          rng() * 6.28,
          'ruin_edge',
          {
            solidRadius: 0,
          },
        );
      }
      scatterClusterFlora(px, pz, 1.15, 'ruin_edge', 3);
    }
  }

  for (const radius of RING_ROADS) {
    const count = Math.ceil((Math.PI * 2 * radius) / 14);
    for (let i = 0; i < count; i++) {
      const angle = ((i + rng() * 0.75) * Math.PI * 2) / count;
      const r = ringRadius(angle, radius) + (i % 2 ? 1 : -1) * (6.2 + rng() * 3.4);
      const x = r * Math.cos(angle),
        z = r * Math.sin(angle);
      if (i % 6 === 0) tryAdd('tree_stump_01', 0, x, z, 2.2, rng() * 6.28, 'valley');
      else
        tryAdd(
          'rock_moss_set_01',
          Math.floor(rng() * 6),
          x,
          z,
          0.48 + rng(),
          rng() * 6.28,
          'valley',
        );
      scatterClusterFlora(x, z, 1.5, 'valley', 4, true);
    }
  }

  // 6. Open valley meadows and woodland clearings
  const pockets = Math.floor(RIM_START / 22);
  for (let ix = -pockets; ix <= pockets; ix++) {
    for (let iz = -pockets; iz <= pockets; iz++) {
      if (Math.max(Math.abs(ix), Math.abs(iz)) > 5 && (ix % 3 || iz % 3)) continue;
      const cellCx = ix * 22 + (rng() - 0.5) * 14;
      const cellCz = iz * 22 + (rng() - 0.5) * 14;
      const cover = meadow(cellCx, cellCz);
      const ridgeBias = noise(cellCx * 0.04, cellCz * 0.04);

      if (ridgeBias > 0.42 && rng() < 0.72) {
        const rockN = 1 + Math.floor(rng() * 3);
        for (let r = 0; r < rockN; r += 1) {
          const rx = cellCx + (rng() - 0.5) * 3.2;
          const rz = cellCz + (rng() - 0.5) * 3.2;
          tryAdd(
            'rock_moss_set_01',
            Math.floor(rng() * 6),
            rx,
            rz,
            0.85 + rng() * 1.1,
            rng() * 6.28,
            'valley',
          );
        }
      }

      // Limit high-poly stumps & logs cleanly (~14 logs + ~16 stumps total valley-wide)
      if ((Math.abs(ix) + Math.abs(iz)) % 3 === 1 && rng() < 0.52) {
        const isLog = (ix + iz) % 2 === 0;
        if (
          tryAdd(
            isLog ? 'dead_tree_trunk' : 'tree_stump_01',
            0,
            cellCx + 1.4,
            cellCz - 1.1,
            isLog ? 3.2 + rng() * 0.9 : 2.15 + rng() * 0.55,
            rng() * 6.28,
            'valley',
          )
        ) {
          scatterClusterFlora(cellCx + 1.4, cellCz - 1.1, 2.1, 'valley', 5);
        }
      }

      if (cover > 0.34) {
        scatterClusterFlora(cellCx, cellCz, 2.8, 'valley', cover > 0.58 ? 6 : 3);
      }
    }
  }

  // 7. Sprinkle low pebbles / weeds subtly along the shoreline around each shallow pool
  for (const pool of pools) {
    for (let k = 0; k < 8; k += 1) {
      const a = (k / 8) * Math.PI * 2 + rng() * 0.3;
      const px = pool.x + Math.cos(a) * (1.75 * pool.scale + rng() * 0.9);
      const pz = pool.z + Math.sin(a) * (2.6 * pool.scale + rng() * 0.9);
      if (verge(px, pz) < 0.2 || !isClearOfScenery(px, pz, 0.6)) continue;
      if (k % 2 === 0) {
        tryAdd('rock_moss_set_01', 2, px, pz, 0.25 + rng() * 0.42, rng() * 6.28, 'hollow', {
          solidRadius: 0,
        });
      }
      tryAdd('weed_plant_02', k % 5, px, pz, 0.24 + rng() * 0.28, rng() * 6.28, 'hollow');
    }
  }

  return { placements, pools };
}

/**
 * Computes the grounded 4x4 transform matrix aligning a Poly Haven prototype to slope terrain.
 */
export function buildRoadsideInstanceMatrix(
  item: RoadsidePlacement,
  proto: RoadsideMeshPrototype,
): THREE.Matrix4 {
  const scale = item.size / proto.footprintSpan;
  const normal = new THREE.Vector3(
    item.slopeNormalX * item.conform,
    1,
    item.slopeNormalZ * item.conform,
  ).normalize();
  const qSlope = new THREE.Quaternion().setFromUnitVectors(UP, normal);
  const qYaw = new THREE.Quaternion().setFromAxisAngle(UP, item.yaw);
  const rotation = qSlope.multiply(qYaw);

  const anchor = new THREE.Vector3(proto.center.x, proto.minY, proto.center.z)
    .multiplyScalar(scale)
    .applyQuaternion(rotation);

  const pos = new THREE.Vector3(
    item.x - anchor.x,
    item.minFootprintY - anchor.y - item.sink,
    item.z - anchor.z,
  );
  return new THREE.Matrix4().compose(pos, rotation, new THREE.Vector3(scale, scale, scale));
}

export class RoadsideEcosystem {
  readonly root = new THREE.Group();
  readonly layout: FullMapRoadsideLayout;
  readonly ready: Promise<void>;

  private readonly physicsWorld: PhysicsWorld;
  private readonly body: RAPIER.RigidBody;
  private readonly pools: Array<{ pool: Pool; x: number; z: number }> = [];
  private readonly scatters: Scatter[] = [];
  private readonly sortedAt = new THREE.Vector2(Infinity, Infinity);
  private readonly createdMaterials: THREE.Material[] = [];
  private readonly wind = { value: 0 };
  private disposed = false;

  constructor(options: RoadsideEcosystemOptions) {
    const {
      heightAt = defaultHeightAt,
      isClearOfScenery = () => true,
      physicsWorld,
      tracks,
      url = '/assets/roadside/bank.glb',
      bankPromise,
    } = options;

    this.physicsWorld = physicsWorld;
    this.root.name = 'Vesper Crossing • map-wide roadside props';

    this.layout = generateFullMapRoadsideLayout(heightAt, isClearOfScenery);

    // Static Rapier colliders for stumps, fallen logs, and large boulders
    this.body = physicsWorld.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const item of this.layout.placements) {
      if (item.solidRadius <= 0) continue;
      if (item.kind === 'dead_tree_trunk') {
        const q = new THREE.Quaternion().setFromAxisAngle(UP, item.yaw);
        const collider = RAPIER.ColliderDesc.cuboid(
          item.solidRadius * 0.55,
          item.solidRadius * 0.52,
          item.size * 0.44,
        )
          .setTranslation(item.x, item.minFootprintY + item.solidRadius * 0.35, item.z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setFriction(0.75)
          .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT);
        physicsWorld.world.createCollider(collider, this.body);
      } else {
        const height = item.kind === 'tree_stump_01' ? item.size * 0.38 : item.size * 0.46;
        const collider = RAPIER.ColliderDesc.cylinder(height * 0.5, item.solidRadius)
          .setTranslation(item.x, item.minFootprintY + height * 0.42, item.z)
          .setFriction(0.75)
          .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT);
        physicsWorld.world.createCollider(collider, this.body);
      }
    }

    // Create map-wide shallow footfall pools (mirror pass stays disabled until observer nears)
    for (const p of this.layout.pools) {
      const pool = new Pool(p.y, {
        weather: options.weather,
        x: p.x,
        z: p.z,
        scale: p.scale,
        yaw: p.yaw,
        name: `Roadside Pool • ${p.id}`,
      });
      pool.mesh.visible = false;
      this.root.add(pool.mesh);
      this.pools.push({ pool, x: p.x, z: p.z });
    }

    const loaderPromise = bankPromise ?? loadRoadsideBank(url);
    this.ready = loaderPromise
      .then(async (gltf) => {
        await detailReady();
        if (this.disposed) return;
        this.populate(gltf.scene, tracks);
      })
      .catch((error) => {
        if (!this.disposed) {
          console.warn('Map-wide roadside dressing load failed', error);
        }
      });
  }

  private populate(
    bankScene: THREE.Group,
    tracks?: { map: THREE.Texture; center: THREE.Vector2; span?: number },
  ): void {
    const prototypes = extractRoadsidePrototypes(bankScene);
    const sharedMatMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const getMaterial = (proto: RoadsideMeshPrototype): THREE.MeshStandardMaterial => {
      let mat = sharedMatMap.get(proto.material);
      if (!mat) {
        if (proto.plant) {
          mat = applyFoliageWindAndCrushShader(proto.material, this.wind, tracks);
        } else {
          mat = proto.material.clone();
          if (mat.map) mat.map.anisotropy = 8;
          if (mat.normalMap) mat.normalMap.anisotropy = 4;
        }
        sharedMatMap.set(proto.material, mat);
        this.createdMaterials.push(mat);
      }
      return mat;
    };

    const scatters = new Map<RoadsideMeshPrototype, Scatter>();
    const scale = new THREE.Vector3();
    for (const item of this.layout.placements) {
      const list = prototypes[item.kind];
      if (!list || list.length === 0) continue;
      const proto = list[item.variantIndex % list.length]!;
      let scatter = scatters.get(proto);
      if (!scatter) {
        scatter = { proto, items: [], levels: [], meshes: [] };
        scatters.set(proto, scatter);
      }
      const matrix = buildRoadsideInstanceMatrix(item, proto);
      scatter.items.push({
        x: item.x,
        z: item.z,
        matrix,
        scale: scale.setFromMatrixScale(matrix).x,
        // Small plants vanish into the grass long before a fallen log does.
        reach: proto.plant ? Math.min(FLORA_REACH, item.size * 105) : PROP_REACH,
      });
    }

    for (const scatter of scatters.values()) {
      const { proto, items } = scatter;
      const mat = getMaterial(proto);
      scatter.levels = detailLevels(proto.geometry, detailRatios(proto.plant));
      scatter.meshes = scatter.levels.map(({ geometry }, level) => {
        const inst = new THREE.InstancedMesh(geometry, mat, items.length);
        inst.name = `Roadside • ${proto.kind} • detail ${level}`;
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        inst.count = 0;
        // Instances surround the observer, so a bounding sphere would never cull them.
        inst.frustumCulled = false;
        inst.visible = false;
        inst.receiveShadow = true;
        inst.castShadow = !proto.plant && Boolean(mat.map);
        // Puddles mirror the sky and whatever stands tall, not stones and herbs.
        inst.layers.set(GROUND_COVER_LAYER);
        this.root.add(inst);
        return inst;
      });
      this.scatters.push(scatter);
    }
    this.sortedAt.set(Infinity, Infinity);
  }

  /** Hands every prop within reach to the cheapest mesh that still looks right. */
  private sortByDistance(observer: { x: number; z: number }): void {
    this.sortedAt.set(observer.x, observer.z);
    for (const { items, levels, meshes } of this.scatters) {
      for (const mesh of meshes) mesh.count = 0;
      for (const item of items) {
        const distance = Math.hypot(observer.x - item.x, observer.z - item.z);
        if (distance > item.reach) continue;
        const mesh = meshes[pickLevel(levels, Math.max(1, distance - 2), item.scale)]!;
        mesh.setMatrixAt(mesh.count++, item.matrix);
      }
      for (const mesh of meshes) {
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = mesh.visible;
      }
    }
  }

  update(observer: { x: number; z: number }, dt: number): void {
    if (this.disposed) return;

    this.wind.value += dt;
    if (Math.hypot(observer.x - this.sortedAt.x, observer.z - this.sortedAt.y) > 1.5)
      this.sortByDistance(observer);

    // Activate mirror reflection strictly on the single closest shallow pool within 19m
    let bestPool: Pool | null = null;
    let bestDist = 19;
    for (const entry of this.pools) {
      entry.pool.advance(dt);
      const d = Math.hypot(observer.x - entry.x, observer.z - entry.z);
      if (d < bestDist) {
        bestDist = d;
        bestPool = entry.pool;
      }
      entry.pool.mesh.visible = false;
    }
    if (bestPool) {
      bestPool.mesh.visible = true;
    }
  }

  plant(contact: { x: number; z: number; pressure: number }): void {
    for (const entry of this.pools) {
      if (Math.hypot(contact.x - entry.x, contact.z - entry.z) < 7.5) {
        entry.pool.disturb(contact.x, contact.z, contact.pressure);
      }
    }
  }

  reset(): void {
    for (const entry of this.pools) {
      entry.pool.reset();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    this.physicsWorld.removeRigidBody(this.body);

    for (const entry of this.pools) {
      entry.pool.dispose();
    }
    this.pools.length = 0;

    for (const { levels, meshes } of this.scatters) {
      for (const mesh of meshes) mesh.dispose();
      // Level 0 is the shared source model, which its loader releases.
      for (const { geometry } of levels.slice(1)) geometry.dispose();
    }
    this.scatters.length = 0;

    for (const mat of this.createdMaterials) {
      mat.dispose();
    }
    this.createdMaterials.length = 0;
  }
}
