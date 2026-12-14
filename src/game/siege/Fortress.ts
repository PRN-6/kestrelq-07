import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { weathered, type Scenery } from '@/game/world/environments/Scenery';
import { heightAt, randomStream } from '@/game/world/terrain/Valley';
import {
  DECK_HEIGHT,
  DECKS,
  EAST,
  FORTRESS_PARTS,
  GATE,
  NORTH,
  RAMP_LENGTH,
  REPAIR_PAD,
  WEST,
  type FortressPartPlan,
} from './FortressPlan';

const CONCRETE = '#918d82';
const DARK_CONCRETE = '#6c6960';
const OLIVE = '#4d5647';
const IRON = '#3a3c38';
const HAZARD = '#b9852a';
const RED = '#84302a';
const SOOT = new THREE.Color('#2b2723');

type SkinKind = 'masonry' | 'steel';

/** One box of a part's shell. It shows only while the part is this healthy. */
interface Block {
  readonly kind: SkinKind;
  readonly matrix: THREE.Matrix4;
  readonly color: THREE.Color;
  readonly from: number;
  readonly to: number;
  readonly slot: number;
  readonly footing: number;
}

export class FortressPart {
  integrity: number;
  readonly blocks: Block[] = [];

  constructor(
    readonly plan: FortressPartPlan,
    readonly index: number,
    readonly body: RAPIER.RigidBody,
    readonly ground: number,
  ) {
    this.integrity = plan.strength;
  }

  get standing(): boolean {
    return this.integrity > 0;
  }

  get ratio(): number {
    return Math.max(0, this.integrity / this.plan.strength);
  }

  /** A point in the middle of its outer face, to aim at. */
  aimPoint(out: THREE.Vector3): THREE.Vector3 {
    const { x, z, h } = this.plan;
    return out.set(x, this.ground + Math.min(2.5, h * 0.45), z);
  }
}

const euler = new THREE.Euler();
const turn = new THREE.Quaternion();
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Strongpoint Vesper: walls, towers, gate and the command bunker behind them.
 * Every part takes damage by itself, loses its battlements on the way and
 * leaves a gap in the line when it falls.
 */
export class Fortress {
  readonly parts: readonly FortressPart[];
  readonly core: FortressPart;
  /** Called once when a part comes down, and when it stands again. */
  onBreak?: (part: FortressPart) => void;
  onRise?: (part: FortressPart) => void;
  private readonly skins: Record<SkinKind, THREE.InstancedMesh>;
  private readonly counts: Record<SkinKind, number> = { masonry: 0, steel: 0 };
  private readonly random = randomStream(86);
  private readonly tint = new THREE.Color();

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly physics: PhysicsWorld,
    scenery: Scenery,
  ) {
    this.parts = FORTRESS_PARTS.map((plan, index) => {
      const { x, z, w, h, d } = plan;
      const ground = Math.min(
        ...[-0.5, 0, 0.5].flatMap((u) => [-0.5, 0.5].map((v) => heightAt(x + u * w, z + v * d))),
      );
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(w / 2, (h + 1) / 2, d / 2)
          .setTranslation(x, ground + (h - 1) / 2, z)
          .setFriction(0.7)
          .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT),
        body,
      );
      scenery.reserve(x, z, w / 2, d / 2);
      const part = new FortressPart(plan, index, body, ground);
      if (plan.kind === 'wall') this.wall(part);
      else if (plan.kind === 'tower') this.tower(part);
      else if (plan.kind === 'gate') this.pylon(part);
      else this.bunker(part);
      this.ruins(part);
      return part;
    });
    this.core = this.parts.find((part) => part.plan.kind === 'core')!;
    this.furnish(scenery);

    const skin = (kind: SkinKind) => {
      const material =
        kind === 'masonry'
          ? weathered(scenery.field, 0.03, 0.94, 'stone', scenery.weather, true)
          : weathered(scenery.field, 0.52, 0.62, 'metal', scenery.weather, true);
      const geometry = new THREE.BoxGeometry();
      const footing = new Float32Array(this.counts[kind]);
      for (const part of this.parts)
        for (const block of part.blocks)
          if (block.kind === kind) footing[block.slot] = block.footing;
      geometry.setAttribute('footing', new THREE.InstancedBufferAttribute(footing, 1));
      const mesh = new THREE.InstancedMesh(geometry, material, this.counts[kind]);
      mesh.name = `Strongpoint • ${kind}`;
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this.skins = { masonry: skin('masonry'), steel: skin('steel') };
    for (const part of this.parts) this.dress(part);
    for (const mesh of Object.values(this.skins)) {
      // Hidden pieces sit at the origin, so measure with everything in place.
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3((WEST + EAST) / 2, 3, 103), 42);
    }
  }

  partOfBody(handle: number): FortressPart | undefined {
    return this.parts.find((part) => part.body.handle === handle);
  }

  /** Takes strength from a part. Returns true on the hit that brings it down. */
  damage(part: FortressPart, amount: number): boolean {
    if (!part.standing || amount <= 0) return false;
    this.set(part, part.integrity - amount);
    if (part.standing) return false;
    this.onBreak?.(part);
    return true;
  }

  /**
   * Engineers give every part back this share of its strength, and put up again
   * what has fallen, unless somebody is standing in the gap.
   */
  repair(share: number, occupied: (part: FortressPart) => boolean = () => false): void {
    for (const part of this.parts)
      if (part.standing || !occupied(part))
        this.set(part, part.integrity + part.plan.strength * share);
  }

  reset(): void {
    for (const part of this.parts) this.set(part, part.plan.strength);
  }

  snapshot(): number[] {
    return this.parts.map((part) => Math.round(part.integrity));
  }

  applySnapshot(values: readonly number[]): void {
    values.forEach((value, i) => {
      const part = this.parts[i];
      if (!part || Math.round(part.integrity) === value) return;
      const stood = part.standing;
      this.set(part, value);
      if (stood && !part.standing) this.onBreak?.(part);
    });
  }

  dispose(): void {
    for (const part of this.parts) this.physics.removeRigidBody(part.body);
    for (const mesh of Object.values(this.skins)) {
      this.parent.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }

  private set(part: FortressPart, value: number): void {
    const before = part.ratio;
    const stood = part.standing;
    part.integrity = Math.max(0, Math.min(part.plan.strength, value));
    if (part.ratio === before) return;
    part.body.setEnabled(part.standing);
    this.dress(part);
    if (!stood && part.standing) this.onRise?.(part);
  }

  /** Shows the pieces that are still up and blackens them as they suffer. */
  private dress(part: FortressPart): void {
    const { ratio } = part;
    const touched = new Set<THREE.InstancedMesh>();
    for (const block of part.blocks) {
      const mesh = this.skins[block.kind];
      const shown = ratio > block.from && ratio <= block.to;
      mesh.setMatrixAt(block.slot, shown ? block.matrix : hidden);
      this.tint.copy(block.color).lerp(SOOT, block.to === 0 ? 0.35 : (1 - ratio) * 0.5);
      mesh.setColorAt(block.slot, this.tint);
      touched.add(mesh);
    }
    for (const mesh of touched) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private block(
    part: FortressPart,
    kind: SkinKind,
    at: readonly [number, number, number],
    size: readonly [number, number, number],
    color: string,
    { from = 0, to = 1, yaw = 0, tilt = 0, roll = 0 } = {},
  ): void {
    turn.setFromEuler(euler.set(tilt, yaw, roll, 'YXZ'));
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(part.plan.x + at[0], part.ground + at[1], part.plan.z + at[2]),
      turn,
      new THREE.Vector3(...size),
    );
    part.blocks.push({
      ...{ kind, matrix, from, to, slot: this.counts[kind]++, footing: part.ground },
      color: new THREE.Color(color).multiplyScalar(0.92 + this.random() * 0.14),
    });
  }

  /** A block placed by distance along a wall, height and distance outward. */
  private wall(part: FortressPart): void {
    const { side, w, d, h } = part.plan;
    const along = side === 'north' || side === 'south';
    const length = along ? w : d;
    const out = side === 'north' || side === 'west' ? -1 : 1;
    const put = (
      kind: SkinKind,
      [u, y, v]: readonly [number, number, number],
      [l, t, k]: readonly [number, number, number],
      color: string,
      options?: { from?: number; to?: number; roll?: number },
    ) =>
      this.block(
        part,
        kind,
        along ? [u, y, v * out] : [v * out, y, u],
        along ? [l, t, k] : [k, t, l],
        color,
        options,
      );
    put('masonry', [0, (h - 1) / 2, 0], [length - 0.06, h + 1, 1.1], CONCRETE);
    put('masonry', [0, 0.35, 0.2], [length, 1.7, 1.5], DARK_CONCRETE);
    put('masonry', [0, h - 0.2, 0.06], [length + 0.02, 0.4, 1.62], CONCRETE, { from: 0.3 });
    const teeth = Math.max(2, Math.round(length / 2.6));
    for (let i = 0; i < teeth; i++) {
      const u = ((i + 0.5) / teeth - 0.5) * length;
      const from = 0.34 + this.random() * 0.45;
      put('masonry', [u, h + 0.28, 0.42], [(length / teeth) * 0.58, 0.62, 0.62], CONCRETE, {
        from,
      });
    }
    for (const u of [-0.5, 0.5]) {
      put('masonry', [u * (length - 0.5), 1.9, 0.48], [0.46, 4.9, 1.1], DARK_CONCRETE);
      put('steel', [u * length * 0.46, 1.95, 0.6], [length * 0.36, 1.5, 0.16], OLIVE, {
        from: 0.55 + this.random() * 0.2,
      });
    }
    put('steel', [0, h + 0.02, -0.62], [length * 0.96, 0.07, 0.07], IRON, { from: 0.6 });
  }

  private tower(part: FortressPart): void {
    const { h } = part.plan;
    this.block(part, 'masonry', [0, (h - 1.4) / 2, 0], [4.5, h + 0.4, 4.5], CONCRETE);
    this.block(part, 'masonry', [0, 0.45, 0], [5.2, 1.9, 5.2], DARK_CONCRETE);
    this.block(part, 'masonry', [0, h - 0.5, 0], [5.3, 0.6, 5.3], DARK_CONCRETE);
    for (const [x, z] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const from = 0.25 + this.random() * 0.4;
      this.block(part, 'masonry', [x * 2.2, h + 0.1, z * 2.2], [0.9, 0.95, 0.9], CONCRETE, {
        from,
      });
      this.block(part, 'masonry', [x * 2.14, 2.7, z * 2.14], [0.6, 6, 0.6], DARK_CONCRETE);
    }
    this.block(part, 'steel', [0, 4.1, -2.28], [2.3, 0.5, 0.16], IRON);
    this.block(part, 'steel', [-2.28, 4.1, 0], [0.16, 0.5, 2.3], IRON);
    this.block(part, 'steel', [2.28, 4.1, 0], [0.16, 0.5, 2.3], IRON);
    this.block(part, 'steel', [0, 5.6, -2.3], [4.2, 0.34, 0.1], RED, { from: 0.4 });
  }

  private pylon(part: FortressPart): void {
    const { h, x } = part.plan;
    const inward = x < GATE.x ? 1 : -1;
    this.block(part, 'masonry', [0, (h - 1) / 2, 0], [2.3, h + 1, 3.1], CONCRETE);
    this.block(part, 'masonry', [0, 0.4, 0], [2.4, 1.8, 3.5], DARK_CONCRETE);
    for (let i = 0; i < 5; i++)
      this.block(
        part,
        'steel',
        [0, 1.7 + i * 0.5, -1.58],
        [2.1, 0.27, 0.1],
        i % 2 ? IRON : HAZARD,
        {
          from: 0.3 + i * 0.1,
        },
      );
    // Half of the gantry over the road, high above anything that drives in.
    const reach = (GATE.east - GATE.west) / 2 + 1.2;
    this.block(part, 'steel', [(inward * reach) / 2, 7.15, 0], [reach, 0.95, 1.5], OLIVE, {
      from: 0.22,
    });
    this.block(part, 'steel', [(inward * reach) / 2, 7.15, -0.79], [reach * 0.94, 0.3, 0.06], RED, {
      from: 0.22,
    });
    this.block(part, 'masonry', [0, 6.9, 0], [2.6, 1.3, 2.4], DARK_CONCRETE, { from: 0.15 });
    // The leaf of the gate, folded back along the road.
    this.block(part, 'steel', [inward * 1.35, 2.2, 2.9], [0.22, 4.3, 3.4], OLIVE, { from: 0.1 });
    for (const y of [1, 2.2, 3.4])
      this.block(part, 'steel', [inward * 1.5, y, 2.9], [0.12, 0.2, 3.3], IRON, { from: 0.1 });
  }

  private bunker(part: FortressPart): void {
    const { w, h, d } = part.plan;
    this.block(part, 'masonry', [0, (h - 1) / 2, 0], [w, h + 1, d], CONCRETE);
    this.block(part, 'masonry', [0, 0.5, 0], [w + 1.1, 2, d + 0.9], DARK_CONCRETE);
    this.block(part, 'masonry', [0, h - 0.1, 0], [w + 0.7, 0.55, d + 0.7], DARK_CONCRETE);
    this.block(part, 'masonry', [2.1, h + 1.45, 0.6], [6.4, 2.6, 4.6], CONCRETE, { from: 0.18 });
    this.block(part, 'masonry', [2.1, h + 2.85, 0.6], [6.9, 0.4, 5.1], DARK_CONCRETE, {
      from: 0.22,
    });
    this.block(part, 'steel', [2.1, h + 1.7, -1.75], [5.6, 0.66, 0.16], IRON, { from: 0.3 });
    for (const x of [-4.6, -1.6, 4.6])
      this.block(part, 'steel', [x, 4, -d / 2 - 0.02], [1.9, 0.45, 0.16], IRON);
    this.block(part, 'steel', [1.5, 1.7, -d / 2 - 0.05], [3.2, 3.2, 0.22], OLIVE);
    this.block(part, 'steel', [1.5, 3.5, -d / 2 - 0.3], [3.9, 0.26, 0.9], HAZARD);
    this.block(part, 'steel', [0, 5.35, -d / 2 - 0.05], [w * 0.97, 0.42, 0.12], RED);
    for (const x of [-5.9, 5.9])
      this.block(part, 'masonry', [x, 2, -d / 2 - 0.3], [1.1, 5.4, 1.1], DARK_CONCRETE);
    // Radio mast: the thing the whole valley listens to.
    const mast = { from: 0.45 };
    this.block(part, 'steel', [-4, h + 5, 1], [0.24, 10, 0.24], IRON, mast);
    for (let i = 0; i < 4; i++)
      this.block(part, 'steel', [-4, h + 3 + i * 2, 1], [2.6 - i * 0.5, 0.1, 0.1], IRON, mast);
    this.block(part, 'steel', [-4, h + 10, 1], [0.34, 0.5, 0.34], RED, mast);
    this.block(part, 'steel', [4.2, h + 3.7, 0.6], [0.16, 1.4, 0.16], IRON, { from: 0.6 });
    this.block(part, 'steel', [4.2, h + 4.4, 0.4], [1.9, 1.5, 0.2], OLIVE, {
      from: 0.6,
      tilt: -0.5,
    });
    for (const x of [-5.2, -2.8])
      this.block(part, 'steel', [x, h + 0.6, -1.9], [1.5, 0.9, 1.5], OLIVE, { from: 0.5 });
  }

  /** What is left of a part once it has come down. */
  private ruins(part: FortressPart): void {
    const { w, h, d, kind } = part.plan;
    const count = kind === 'core' ? 46 : kind === 'tower' ? 20 : 13;
    const gone = { from: -1, to: 0 };
    for (let i = 0; i < count; i++) {
      const size = (kind === 'wall' ? 0.5 : 0.7) + this.random() ** 2 * (kind === 'core' ? 3 : 1.5);
      this.block(
        part,
        'masonry',
        [
          (this.random() - 0.5) * (w + 1.6),
          size * 0.16 + this.random() * 0.2,
          (this.random() - 0.5) * (d + 1.8),
        ],
        [size * 1.3, size * 0.6, size],
        i % 3 ? CONCRETE : DARK_CONCRETE,
        {
          ...gone,
          yaw: this.random() * 6.28,
          tilt: (this.random() - 0.5) * 0.9,
          roll: (this.random() - 0.5) * 0.9,
        },
      );
    }
    for (let i = 0; i < 5; i++)
      this.block(
        part,
        'steel',
        [(this.random() - 0.5) * w, 0.6 + this.random() * 0.5, (this.random() - 0.5) * d],
        [0.07, 1.6 + this.random(), 0.07],
        '#5b3a28',
        { ...gone, tilt: (this.random() - 0.5) * 1.6, roll: (this.random() - 0.5) * 1.6 },
      );
    if (kind === 'core' || kind === 'tower')
      this.block(
        part,
        'masonry',
        [-w * 0.22, h * 0.13, d * 0.2],
        [w * 0.5, h * 0.3, 0.8],
        CONCRETE,
        {
          ...gone,
          roll: 0.16,
        },
      );
  }

  /** Decks, ramps, stores and obstacles. None of it can be destroyed. */
  private furnish(s: Scenery): void {
    for (const { x0, x1, z0, z1, ramp } of DECKS) {
      const x = (x0 + x1) / 2,
        z = (z0 + z1) / 2,
        w = x1 - x0,
        d = z1 - z0;
      s.block('masonry', x, DECK_HEIGHT / 2 - 0.5, z, w, DECK_HEIGHT + 1, d, DARK_CONCRETE);
      s.block('steel', x, DECK_HEIGHT + 0.015, z, w - 0.3, 0.03, d - 0.3, OLIVE);
      s.solid(x, DECK_HEIGHT / 2 - 0.5, z, w, DECK_HEIGHT + 1, d);
      // The ramp is a slab that leans on the inner edge of the deck.
      const slope = Math.atan2(DECK_HEIGHT, RAMP_LENGTH);
      const length = Math.hypot(DECK_HEIGHT, RAMP_LENGTH);
      const thick = 1.2;
      const rampX = (ramp[0] + ramp[1]) / 2;
      const y = DECK_HEIGHT / 2 - (Math.cos(slope) * thick) / 2;
      const rz = z1 + RAMP_LENGTH / 2 - (Math.sin(slope) * thick) / 2;
      const rw = ramp[1] - ramp[0];
      s.block('masonry', rampX, y, rz, rw, thick, length, CONCRETE, 0, slope);
      s.solid(rampX, y, rz, rw, thick, length, 0, slope);
      s.reserve(rampX, z1 + RAMP_LENGTH / 2, rw / 2, RAMP_LENGTH / 2);
      for (const side of [-1, 1])
        s.block(
          ...(['steel', rampX + side * (rw / 2 - 0.12), y + thick / 2 + 0.04, rz] as const),
          ...([0.2, 0.09, length, HAZARD, 0, slope] as const),
        );
    }

    const pad = heightAt(REPAIR_PAD.x, REPAIR_PAD.z);
    s.block('drum', REPAIR_PAD.x, pad + 0.03, REPAIR_PAD.z, 7.2, 0.16, 7.2, HAZARD);
    s.block('drum', REPAIR_PAD.x, pad + 0.05, REPAIR_PAD.z, 6.5, 0.17, 6.5, IRON);
    s.reserve(REPAIR_PAD.x, REPAIR_PAD.z, 3.6, 3.6);

    // Stores along the west wall, clear of the road and the ramp.
    for (const [x, z, color] of [
      [-29.6, 111.6, OLIVE],
      [-22.7, 112.4, '#70452f'],
    ] as const) {
      const y = heightAt(x, z);
      s.block('steel', x, y + 1.3, z, 6.1, 2.6, 2.5, color);
      for (let i = -3; i <= 3; i++)
        s.block('steel', x + i * 0.86, y + 1.3, z, 0.12, 2.5, 2.62, color);
      s.solid(x, y + 1.3, z, 6.1, 2.6, 2.5);
    }
    for (const [x, z] of [
      [-32.3, 107.6],
      [-31.1, 108.3],
      [-32.2, 109.1],
      [15.9, 106.6],
      [16.4, 107.9],
    ] as const) {
      const y = heightAt(x, z);
      s.block('drum', x, y + 0.5, z, 0.72, 1.02, 0.72, RED);
      s.solid(x, y + 0.5, z, 0.7, 1, 0.7);
    }
    for (const x of [GATE.west - 0.2, GATE.east + 0.2])
      s.block('lamp', x, 5.2, NORTH - 1.5, 0.5, 0.2, 0.16, '#ffbd66');
    s.block('lamp', 9.5, 4.9, 104.9, 2.6, 0.16, 0.12, '#ffbd66');

    for (const [x, z] of [
      [-30, 79],
      [-24.5, 76.4],
      [-19, 78.6],
      [-13.4, 75.2],
      [-35, 74.6],
      [12.2, 73.4],
      [15.6, 68.2],
    ] as const)
      this.hedgehog(s, x, z);
    for (const [x, z, yaw] of [
      [-19.5, 84.4, 0.12],
      [-31, 85.2, -0.1],
      [9.7, 79.8, 0.12],
      [-10.6, 66.6, -0.5],
    ] as const)
      this.sandbags(s, x, z, yaw);
  }

  /** Welded beams that stop a tank and make good cover for a Juggernaut. */
  private hedgehog(s: Scenery, x: number, z: number): void {
    const y = heightAt(x, z) + 0.85;
    const yaw = this.random() * 3;
    for (const [tilt, roll] of [
      [0.78, 0],
      [-0.78, 0],
      [0, 1.57],
    ] as const)
      s.block('steel', x, y, z, 0.24, 2.7, 0.24, '#5a4636', yaw, tilt, roll);
    s.solid(x, y - 0.1, z, 1.5, 1.7, 1.5, yaw);
  }

  private sandbags(s: Scenery, x: number, z: number, yaw: number): void {
    const ground = heightAt(x, z);
    const c = Math.cos(yaw),
      sn = Math.sin(yaw);
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < 7 - (row % 2); i++) {
        const u = (i - 3 + (row % 2) * 0.5) * 0.92;
        s.block(
          ...(['scree', x + u * c, ground + 0.16 + row * 0.31, z - u * sn] as const),
          ...([0.98, 0.42, 0.82, '#8a7a5c', yaw + (this.random() - 0.5) * 0.16] as const),
        );
      }
    s.solid(x, ground + 0.6, z, 6.4, 1.3, 0.85, yaw);
  }
}
