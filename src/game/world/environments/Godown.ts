import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { GODOWN_SITE, randomStream, smooth, verge } from '../terrain/Valley';
import { weathered, type Point, type Scenery } from './Scenery';

/** Centre line, half width, and the two gables. The doors look north. */
const X = -28;
const HALF_WIDTH = 13.5;
const FRONT = GODOWN_SITE.hall;
const BACK = 196;
const DEPTH = BACK - FRONT;
const MIDDLE = (FRONT + BACK) / 2;
const BAYS = 8;
const BAY = DEPTH / BAYS;
const EAVES = 9.6;
const RIDGE = 12.1;
const PITCH = Math.atan((RIDGE - EAVES) / HALF_WIDTH);
const FLOOR = 0.14;
const DOOR = { half: 6.6, height: 8.6, leaf: 6.8 } as const;

const OPEN_DELAY = 1.4;
const OPEN_SECONDS = 4.6;

const SHEET = '#6b7a76';
const ROOF = '#7a4b39';
const FRAME = '#3c403d';
const CONCRETE = '#8f8a7d';
const DARK = '#4b4841';
const YELLOW = '#d39a32';
const WHITE = '#e3dabb';
const OLIVE = '#4d5840';

const roofAt = (u: number) => RIDGE - Math.abs(u) * Math.tan(PITCH);

/** Where pilots start their journey, by seat. Everyone faces the doors. */
export const GODOWN_SPAWNS = [
  [0, 178],
  [-5, 187],
  [5, 187],
  [0, 168.6],
].map(([u, z]) => ({ x: X + u!, y: FLOOR + 1.48, z: z! }));

/** Five by seven stencil letters, one number per row with the left dot as 16. */
const GLYPHS: Record<string, readonly number[]> = {
  G: [14, 17, 16, 23, 17, 17, 14],
  O: [14, 17, 17, 17, 17, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  W: [17, 17, 17, 21, 21, 27, 17],
  N: [17, 25, 25, 21, 19, 19, 17],
  '0': [14, 17, 17, 17, 17, 17, 14],
  '7': [31, 1, 2, 2, 4, 4, 4],
};

/** Calls `dash` for every painted run of a text, measured from its centre. */
function stencil(
  text: string,
  dot: number,
  dash: (u: number, v: number, width: number, height: number) => void,
): void {
  const width = (text.length * 6 - 1) * dot;
  [...text].forEach((letter, i) =>
    GLYPHS[letter]?.forEach((row, j) => {
      for (let start = 0; start < 5; start++) {
        let run = 0;
        while (start + run < 5 && row & (16 >> (start + run))) run++;
        if (!run) continue;
        dash((i * 6 + start + run / 2) * dot - width / 2, (3 - j) * dot, run * dot, dot * 1.02);
        start += run;
      }
    }),
  );
}

interface Leaf {
  readonly side: -1 | 1;
  readonly mesh: THREE.InstancedMesh;
  readonly body: RAPIER.RigidBody;
}

/**
 * Godown 07, the freight hall where free roam begins. Its two doors start shut
 * and roll aside by themselves, so the valley opens up in front of the pilot.
 */
export class Godown {
  /** Called when the doors start to move, with the place their noise comes from. */
  onOpen?: (at: THREE.Vector3) => void;
  private readonly random = randomStream(7007);
  private readonly leaves: readonly Leaf[];
  private readonly glow = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffc98a').multiplyScalar(2.6),
  });
  private readonly beacon = new THREE.MeshBasicMaterial({ color: '#3a1c08' });
  private readonly lit: THREE.Mesh[] = [];
  private readonly lamps: THREE.InstancedMesh;
  private leafMaterial?: THREE.MeshStandardMaterial;
  private clock = 0;
  private travel = 0;
  private previous = 0;

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly physics: PhysicsWorld,
    private readonly s: Scenery,
  ) {
    const { x0, x1, z0, z1 } = GODOWN_SITE;
    s.reserve((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (z1 - z0) / 2);
    this.floor();
    this.walls();
    this.roof();
    this.frames();
    this.crane();
    this.stores();
    this.office();
    this.yard();
    this.lamps = this.hangLamps();
    this.leaves = [this.leaf(-1), this.leaf(1)];
    // Outside it sits beside the painted name, not on it.
    for (const [u, z] of [
      [6.5, FRONT - 0.75],
      [0, FRONT + 0.6],
    ] as const) {
      const light = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.36, 12), this.beacon);
      light.position.set(X + u, DOOR.height + 0.72, z);
      parent.add(light);
      this.lit.push(light);
    }
    this.muster(true);
  }

  /** 0 is shut, 1 wide open. */
  get openness(): number {
    return this.travel;
  }

  /** Shuts the doors so they can open on the pilot, or leaves them standing open. */
  muster(sealed: boolean): void {
    this.clock = sealed ? 0 : OPEN_DELAY + OPEN_SECONDS;
    this.travel = this.previous = sealed ? 0 : 1;
    for (const { side, body } of this.leaves)
      body.setTranslation({ x: this.leafX(side, this.travel), y: 0, z: 0 }, true);
    this.update(1);
  }

  fixedUpdate(dt: number): void {
    this.previous = this.travel;
    if (this.travel === 1) return;
    const before = this.clock;
    this.clock += dt;
    if (before < OPEN_DELAY && this.clock >= OPEN_DELAY)
      this.onOpen?.(new THREE.Vector3(X, 4, FRONT));
    const t = Math.min(1, Math.max(0, (this.clock - OPEN_DELAY) / OPEN_SECONDS));
    this.travel = t === 1 ? 1 : smooth(t);
    for (const { side, body } of this.leaves)
      body.setNextKinematicTranslation({ x: this.leafX(side, this.travel), y: 0, z: 0 });
  }

  update(alpha: number): void {
    const travel = this.previous + (this.travel - this.previous) * alpha;
    for (const { side, mesh } of this.leaves) mesh.position.x = this.leafX(side, travel);
    const moving = this.clock > OPEN_DELAY && travel < 1;
    const flash = moving && Math.sin(this.clock * 13) > -0.2;
    this.beacon.color.set(flash ? '#ff9a2e' : '#3a1c08').multiplyScalar(flash ? 3.4 : 1);
  }

  dispose(): void {
    for (const { mesh, body } of this.leaves) {
      this.physics.removeRigidBody(body);
      this.parent.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.leafMaterial?.dispose();
    for (const mesh of [...this.lit, this.lamps]) {
      this.parent.remove(mesh);
      mesh.geometry.dispose();
    }
    this.lamps.dispose();
    this.glow.dispose();
    this.beacon.dispose();
  }

  private leafX(side: number, travel: number): number {
    return X + side * (DOOR.leaf / 2 + travel * (DOOR.half + 0.1));
  }

  /** A box placed by its distance from the centre line. */
  private put(
    kind: 'masonry' | 'steel' | 'drum' | 'beam' | 'sack' | 'roof',
    [u, y, z]: Point,
    [w, h, d]: Point,
    color: string | THREE.Color,
    [yaw, tilt, roll]: Point = [0, 0, 0],
  ): void {
    this.s.block(kind, X + u, y, z, w, h, d, color, yaw, tilt, roll);
  }

  private solid([u, y, z]: Point, [w, h, d]: Point, roll = 0): void {
    this.s.solid(X + u, y, z, w, h, d, 0, 0, roll);
  }

  private span(a: Point, b: Point, diameter: number, color: string, round = false): void {
    const from: Point = [X + a[0], a[1], a[2]];
    const to: Point = [X + b[0], b[1], b[2]];
    this.s.span(from, to, diameter, color, round ? 'beam' : 'steel');
  }

  /** The same paint, a little more or less faded from one sheet to the next. */
  private shade(color: string, range = 0.14): THREE.Color {
    return new THREE.Color(color).multiplyScalar(1 - range / 2 + this.random() * range);
  }

  private floor(): void {
    const columns = 5;
    const tile = (HALF_WIDTH * 2) / columns;
    for (let i = 0; i < columns; i++)
      for (let j = 0; j < BAYS; j++)
        this.put(
          'masonry',
          [(i + 0.5) * tile - HALF_WIDTH, FLOOR - 0.3, FRONT + (j + 0.5) * BAY],
          [tile - 0.03, 0.6, BAY - 0.03],
          this.shade('#7d786d', 0.2),
        );
    this.solid([0, FLOOR - 0.5, MIDDLE], [HALF_WIDTH * 2 + 1, 1, DEPTH + 1]);
    this.put('steel', [0, FLOOR, FRONT - 0.1], [DOOR.half * 2, 0.07, 0.9], FRAME);

    const paint = (u: number, z: number, w: number, d: number, color = YELLOW, yaw = 0) =>
      this.put('steel', [u, FLOOR + 0.006, z], [w, 0.014, d], color, [yaw, 0, 0]);
    // The lane to the doors, worn through in places.
    for (const side of [-1, 1])
      for (let z = FRONT + 1.2; z < BACK - 3; z += 2.4)
        if (this.random() > 0.12) paint(side * 8.7, z + 1.1, 0.17, 2.1);
    // A berth for every Juggernaut of the squad.
    for (const spawn of GODOWN_SPAWNS) {
      const u = spawn.x - X;
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          paint(u + a * 3.1, spawn.z + b * 3.6, 1.3, 0.15, WHITE);
          paint(u + a * 3.67, spawn.z + b * 3.1, 0.15, 1.15, WHITE);
        }
    }
    for (let i = -6; i <= 6; i++) paint(i, FRONT + 2.2, 0.42, 1.5, YELLOW, 0.6);
  }

  private walls(): void {
    for (const side of [-1, 1]) {
      const u = side * HALF_WIDTH;
      this.put('masonry', [u, 0.5, MIDDLE], [0.56, 2, DEPTH + 0.5], CONCRETE);
      this.put('masonry', [u, 1.55, MIDDLE], [0.7, 0.14, DEPTH + 0.6], DARK);
      this.solid([u, 4.7, MIDDLE], [0.6, 10.4, DEPTH + 0.6]);
      for (let i = 0; i < BAYS; i++) {
        const z = FRONT + (i + 0.5) * BAY;
        this.put('steel', [u, 4, z], [0.12, 4.9, BAY], this.shade(SHEET));
        this.put('steel', [u, 8.85, z], [0.12, 2, BAY], this.shade(SHEET));
        // A strip of windows lets the sun in. Some panes are boarded up.
        this.put('steel', [u, 6.5, z], [0.3, 0.12, BAY], FRAME);
        this.put('steel', [u, 7.82, z], [0.3, 0.12, BAY], FRAME);
        for (let k = 0; k < 4; k++) {
          const at = z + (k - 1.5) * (BAY / 4);
          this.put('steel', [u, 7.16, at - BAY / 8], [0.12, 1.3, 0.07], FRAME);
          if (this.random() < 0.24)
            this.put(
              'steel',
              [u, 7.16, at],
              [0.07, 1.28, BAY / 4],
              this.shade(this.random() < 0.5 ? '#75604a' : ROOF),
            );
        }
      }
      for (let z = FRONT + 0.3; z < BACK; z += 0.58) {
        this.put('steel', [u + side * 0.09, 4, z], [0.09, 4.85, 0.2], SHEET);
        this.put('steel', [u + side * 0.09, 8.85, z], [0.09, 1.95, 0.2], SHEET);
      }
      this.put('beam', [u + side * 0.62, EAVES + 0.02, MIDDLE], [0.26, 0.3, DEPTH], FRAME);
      for (const z of [FRONT + 0.4, MIDDLE, BACK - 0.4])
        this.put('beam', [u + side * 0.5, EAVES / 2, z], [0.2, EAVES, 0.2], FRAME);
    }

    // Both gables are clad in upright sheets, cut to the slope of the roof.
    const sheet = 0.9;
    for (const [z, out] of [
      [FRONT, -1],
      [BACK, 1],
    ] as const) {
      for (let i = 0; i < 30; i++) {
        const u = -HALF_WIDTH + (i + 0.5) * sheet;
        const overDoor = z === FRONT && Math.abs(u) < DOOR.half;
        const from = overDoor ? DOOR.height : 1.5;
        const to = roofAt(u) + 0.05;
        this.put(
          'steel',
          [u, (from + to) / 2, z + out * (i % 2 ? 0.05 : 0)],
          [sheet + 0.02, to - from, 0.12],
          this.shade(SHEET, 0.1),
        );
      }
    }
    for (const side of [-1, 1]) {
      const w = HALF_WIDTH - DOOR.half;
      const u = side * (DOOR.half + w / 2);
      this.put('masonry', [u, 0.5, FRONT], [w, 2, 0.5], CONCRETE);
      this.solid([u, 5, FRONT], [w, 11, 0.5]);
      this.put(
        'steel',
        [side * DOOR.half, DOOR.height / 2, FRONT],
        [0.5, DOOR.height, 0.62],
        FRAME,
      );
      for (let i = 0; i < 9; i++)
        this.put(
          'steel',
          [side * (DOOR.half + 0.02), 0.4 + i * 0.5, FRONT],
          [0.54, 0.24, 0.66],
          i % 2 ? '#2a2c2a' : YELLOW,
        );
    }
    this.solid(
      [0, (DOOR.height + RIDGE) / 2, FRONT],
      [HALF_WIDTH * 2, RIDGE - DOOR.height - 0.6, 0.5],
    );
    this.put('steel', [0, DOOR.height + 0.2, FRONT], [DOOR.half * 2 + 0.5, 0.5, 0.6], FRAME);
    this.put('steel', [0, DOOR.height + 0.32, FRONT - 0.42], [27.2, 0.34, 0.3], '#2f3330');
    this.put('masonry', [0, 0.5, BACK], [HALF_WIDTH * 2, 2, 0.5], CONCRETE);
    this.solid([0, 5, BACK], [HALF_WIDTH * 2, 12, 0.5]);
    // Seen from the yard, the text runs the other way along the wall.
    stencil('GODOWN 07', 0.2, (u, v, w, h) =>
      this.put('steel', [-u, 10 + v, FRONT - 0.14], [w, h, 0.05], WHITE),
    );
    stencil('07', 0.62, (u, v, w, h) =>
      this.put('steel', [-u, 5.4 + v, BACK - 0.08], [w, h, 0.05], WHITE),
    );
  }

  private roof(): void {
    const over = HALF_WIDTH + 0.7;
    const sheet = (side: number, u0: number, u1: number, z: number, d: number, lift = 0) => {
      const u = (u0 + u1) / 2;
      this.put(
        'steel',
        [side * u, roofAt(u) + 0.09 + lift, z],
        [(u1 - u0) / Math.cos(PITCH), 0.1, d],
        this.shade(ROOF),
        [0, 0, -side * PITCH],
      );
    };
    for (const side of [-1, 1]) {
      this.solid(
        [side * (over / 2), roofAt(over / 2) + 0.05, MIDDLE],
        [over / Math.cos(PITCH), 0.2, DEPTH + 1],
        -side * PITCH,
      );
      for (let i = 0; i < BAYS; i++) {
        const z = FRONT + (i + 0.5) * BAY;
        // Every other bay has a skylight that has long lost its glass.
        if (i % 2) {
          sheet(side, 0, 4.2, z, BAY);
          sheet(side, 8.4, over, z, BAY);
          for (const end of [-1, 1]) sheet(side, 4.2, 8.4, z + end * 2.2, BAY - 4.4);
        } else sheet(side, 0, over, z, BAY);
      }
      for (let z = FRONT; z <= BACK; z += 1.15)
        this.put(
          'steel',
          [side * (over / 2), roofAt(over / 2) + 0.17, z],
          [over / Math.cos(PITCH), 0.07, 0.1],
          ROOF,
          [0, 0, -side * PITCH],
        );
      for (const u of [4.2, 8.4, 12])
        this.put('steel', [side * u, roofAt(u) - 0.1, MIDDLE], [0.16, 0.24, DEPTH], FRAME);
    }
    this.put('steel', [0, RIDGE + 0.2, MIDDLE], [1.1, 0.16, DEPTH + 1], this.shade(ROOF));
    for (let i = 0; i < 4; i++) {
      const z = FRONT + (i * 2 + 1) * BAY;
      this.put('drum', [0, RIDGE + 0.75, z], [1.1, 1, 1.1], '#8d9289');
      this.put('roof', [0, RIDGE + 1.5, z], [1.7, 0.5, 1.7], FRAME);
    }
  }

  /** Columns, roof trusses and the rails for the crane. */
  private frames(): void {
    for (let i = 0; i <= BAYS; i++) {
      const z = FRONT + 0.35 + (i * (DEPTH - 0.7)) / BAYS;
      for (const side of [-1, 1]) {
        const wall = side * (HALF_WIDTH - 0.45);
        this.put('steel', [wall, EAVES / 2, z], [0.16, EAVES, 0.44], FRAME);
        for (const flange of [-0.2, 0.2])
          this.put('steel', [wall + flange, EAVES / 2, z], [0.07, EAVES, 0.46], FRAME);
        this.put('masonry', [wall, 0.3, z], [0.95, 0.9, 0.95], DARK);
        this.put('steel', [side * 12.2, 6.95, z], [1.2, 0.36, 0.3], FRAME);
        if (i === 0 || i === BAYS) continue;
        this.span([0, RIDGE - 0.25, z], [wall, roofAt(wall) - 0.25, z], 0.24, FRAME);
        this.span([wall, 7.8, z], [side * 10.6, 9.25, z], 0.16, FRAME);
        for (let k = 1; k <= 4; k++) {
          const u = side * k * 2.95;
          const inner = side * (k - 1) * 2.95;
          this.span([u, 9.3, z], [u, roofAt(u) - 0.3, z], 0.1, FRAME);
          this.span([inner, 9.3, z], [u, roofAt(u) - 0.3, z], 0.09, FRAME);
        }
        this.span([0, 9.3, z], [0, RIDGE - 0.3, z], 0.11, FRAME);
      }
      if (i > 0 && i < BAYS) this.put('steel', [0, 9.28, z], [26.1, 0.2, 0.22], FRAME);
    }
    for (const side of [-1, 1])
      this.put('steel', [side * 11.8, 7.3, MIDDLE], [0.26, 0.4, DEPTH - 1], '#5a4a3c');
  }

  /** An overhead crane, parked at the back with a load still on the hook. */
  private crane(): void {
    const z = 190.5;
    for (const end of [-0.85, 0.85]) {
      this.put('steel', [0, 7.95, z + end], [23.9, 0.75, 0.3], YELLOW);
      this.put('steel', [0, 8.34, z + end], [23.9, 0.08, 0.5], FRAME);
    }
    for (const side of [-1, 1]) this.put('steel', [side * 11.8, 7.75, z], [0.6, 0.6, 3], FRAME);
    this.put('steel', [7, 8.5, z], [1.7, 0.6, 2.3], OLIVE);
    for (const u of [6.85, 7.15]) this.span([u, 8.3, z], [u, 5, z], 0.05, '#252725', true);
    this.put('steel', [7, 4.8, z], [0.5, 0.7, 0.34], YELLOW);
    for (const a of [-1, 1])
      for (const b of [-1, 1])
        this.span([7, 4.5, z], [7 + a * 1.1, 3.5, z + b * 0.8], 0.04, '#252725', true);
    this.crate([7, 2.6, z], [2.5, 1.8, 1.9], OLIVE);
    this.solid([7, 2.6, z], [2.5, 1.8, 1.9]);
  }

  private crate([u, y, z]: Point, [w, h, d]: Point, color: string): void {
    this.put('steel', [u, y, z], [w, h, d], this.shade(color, 0.3));
    for (const a of [-1, 1]) {
      this.put('steel', [u, y + a * h * 0.46, z], [w + 0.06, h * 0.09, d + 0.06], DARK);
      this.put('steel', [u + a * w * 0.46, y, z], [w * 0.07, h, d + 0.05], DARK);
    }
  }

  /** Four rows of sacks, each row turned against the one below. */
  private sacks(u: number, z: number, rows: number): void {
    this.put('steel', [u, FLOOR + 0.09, z], [2.5, 0.16, 2.3], '#6a5638');
    for (let j = 0; j < rows; j++)
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b += 2) {
          const along = j % 2 === 0;
          this.put(
            'sack',
            [
              u + (along ? a * 0.78 : b * 0.56),
              FLOOR + 0.36 + j * 0.34,
              z + (along ? b * 0.56 : a * 0.74),
            ],
            [along ? 0.84 : 1.2, 0.44, along ? 1.18 : 0.82],
            this.shade('#cdb78c', 0.24),
            [(this.random() - 0.5) * 0.16, 0, 0],
          );
        }
    this.solid([u, FLOOR + 0.1 + rows * 0.18, z], [2.6, rows * 0.36, 2.4]);
  }

  private drums(u: number, z: number, columns: number, rows: number, color: string): void {
    for (let i = 0; i < columns; i++)
      for (let j = 0; j < rows; j++) {
        const at: Point = [u + i * 0.74, FLOOR + 0.52, z + j * 0.74];
        this.put('drum', at, [0.66, 1.04, 0.66], this.shade(color, 0.3));
        for (const y of [-0.2, 0.2, 0.5])
          this.put('drum', [at[0], at[1] + y, at[2]], [0.7, 0.05, 0.7], DARK);
      }
    this.solid(
      [u + ((columns - 1) * 0.74) / 2, FLOOR + 0.52, z + ((rows - 1) * 0.74) / 2],
      [columns * 0.74, 1.04, rows * 0.74],
    );
  }

  private container(u: number, y: number, z: number, color: string): void {
    this.put('steel', [u, y, z], [2.5, 2.5, 6], color);
    for (const side of [-1, 1]) {
      for (let k = -9; k <= 9; k++)
        this.put('steel', [u + side * 1.26, y, z + k * 0.31], [0.07, 2.3, 0.13], color);
      for (const v of [-1.22, 1.22])
        this.put('steel', [u + side * 1.2, y + v, z], [0.2, 0.16, 6.1], DARK);
      for (const end of [-1, 1])
        this.put('steel', [u + side * 1.2, y, z + end * 2.98], [0.2, 2.6, 0.18], DARK);
    }
    for (const v of [-0.6, 0.6])
      this.span([u + v, y - 1.1, z - 3.05], [u + v, y + 1.1, z - 3.05], 0.06, FRAME);
    this.solid([u, y, z], [2.6, 2.6, 6.1]);
  }

  /** Pallet racks, spare guns and whatever the last garrison left behind. */
  private stores(): void {
    const { random } = this;
    const u = -11.3;
    const levels = [0.35, 2.35, 4.35];
    for (let i = 1; i < BAYS; i++) {
      const z = FRONT + (i + 0.5) * BAY;
      for (const end of [-1, 1])
        for (const face of [-1, 1])
          this.put('steel', [u + face * 1.05, 3.1, z + end * 2.55], [0.12, 6, 0.12], '#3f5f70');
      for (const end of [-1, 1])
        this.span(
          [u - 1.05, 0.6, z + end * 2.55],
          [u + 1.05, 4.4, z + end * 2.55],
          0.06,
          '#3f5f70',
        );
      for (const y of levels) {
        for (const face of [-1, 1])
          this.put('steel', [u + face * 1.05, y, z], [0.09, 0.16, 5.1], '#b3602d');
        this.put('steel', [u, y + 0.06, z], [2, 0.06, 5], '#6a5638');
        for (let k = -1; k <= 1; k++) {
          const at = z + k * 1.66;
          const pick = random();
          if (pick < 0.14) continue;
          if (pick < 0.34) {
            for (const a of [-0.42, 0.42])
              for (const b of [-0.36, 0.36])
                this.put(
                  'drum',
                  [u + a, y + 0.6, at + b],
                  [0.62, 1, 0.62],
                  this.shade('#76492f', 0.4),
                );
            continue;
          }
          const h = 0.8 + random() * 0.72;
          const color = ['#7d6a48', OLIVE, '#5b4b39', '#8a7a58'][Math.floor(random() * 4)]!;
          this.crate([u, y + 0.1 + h / 2, at], [1.75, h, 1.4], color);
        }
      }
      this.solid([u, 3.1, z], [2.3, 6.1, 5.3]);
    }

    this.container(10.9, FLOOR + 1.3, 184.6, '#7c3d2c');
    this.container(10.9, FLOOR + 3.95, 184.9, '#4c6470');
    this.container(10.9, FLOOR + 1.3, 177.8, OLIVE);
    this.sacks(10.6, 171.8, 5);
    this.sacks(10.8, 168.9, 3);
    this.drums(9.9, 154.6, 4, 3, '#7a2f24');

    // Spare gun barrels on trestles, with shells standing next to them.
    for (const z of [159.5, 164.3]) {
      this.put('steel', [10.9, 0.95, z], [2.4, 0.14, 0.16], FRAME);
      for (const a of [-1, 1])
        this.span([10.9 + a * 1.1, 0.95, z], [10.9 + a * 1.3, FLOOR, z], 0.1, FRAME);
    }
    for (let k = -1; k <= 1; k++) {
      this.span(
        [10.9 + k * 0.7, 1.14, 158.4],
        [10.9 + k * 0.7, 1.14, 165.4],
        0.24,
        '#4d5250',
        true,
      );
      this.span([10.9 + k * 0.7, 1.14, 158.2], [10.9 + k * 0.7, 1.14, 158.9], 0.4, '#3a3d3b', true);
    }
    this.solid([10.9, 0.75, 161.9], [2.6, 1.2, 7.4]);
    for (let k = 0; k < 12; k++) {
      const at: Point = [12.1 - (k % 2) * 0.3, FLOOR + 0.4, 151.6 + (k >> 1) * 0.3];
      this.put('beam', at, [0.19, 0.78, 0.19], '#b58a3f');
      this.put('roof', [at[0], at[1] + 0.53, at[2]], [0.19, 0.3, 0.19], '#35402f');
    }
    this.sacks(-6.2, 194.2, 3);
    this.crate([-2.6, FLOOR + 0.8, 194.2], [1.9, 1.6, 1.9], '#8a7a58');
    this.crate([-2.5, FLOOR + 2.2, 194.3], [1.5, 1.2, 1.5], OLIVE);
    this.solid([-2.6, FLOOR + 1.4, 194.2], [2, 2.8, 2]);
  }

  /** The storekeeper's cabin beside the doors, with the light still on. */
  private office(): void {
    const at = { u: -10.9, z: 153 } as const;
    this.put('masonry', [at.u, 1.6, at.z], [4.4, 3, 4.6], '#8b8069');
    this.put('steel', [at.u, 3.16, at.z], [4.8, 0.16, 5], FRAME);
    this.put('steel', [at.u + 2.23, 1.2, at.z + 1.4], [0.08, 2.1, 1], '#4a5a4d');
    this.put('steel', [at.u + 2.23, 1.95, at.z - 0.8], [0.1, 1.3, 2.3], FRAME);
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.1, 2), this.glow);
    pane.position.set(X + at.u + 2.26, 1.95, at.z - 0.8);
    this.parent.add(pane);
    this.lit.push(pane);
    for (const z of [-0.35, 0.35])
      this.put('steel', [at.u + 2.31, 1.95, at.z - 0.8 + z], [0.05, 1.1, 0.06], FRAME);
    this.solid([at.u, 1.6, at.z], [4.8, 3.2, 5]);
    this.drums(at.u - 1.4, at.z + 3.5, 3, 1, '#3f5f70');
  }

  private hangLamps(): THREE.InstancedMesh {
    const places: Point[] = [];
    for (let i = 1; i < BAYS; i += 2)
      for (const u of [-5.2, 5.2]) places.push([u, 8.25, FRONT + i * BAY + 0.1]);
    const bulbs = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.36, 0.36, 0.1, 14),
      this.glow,
      places.length + 2,
    );
    const matrix = new THREE.Matrix4();
    places.forEach(([u, y, z], i) => {
      bulbs.setMatrixAt(i, matrix.makeTranslation(X + u, y, z));
      this.put('roof', [u, y + 0.36, z], [1.15, 0.62, 1.15], '#33423a');
      this.span([u, y + 0.6, z], [u, 9.3, z], 0.05, FRAME, true);
    });
    [-1, 1].forEach((side, i) => {
      const [u, y, z]: Point = [side * 10, 9.2, FRONT - 1.1];
      bulbs.setMatrixAt(places.length + i, matrix.makeTranslation(X + u, y, z));
      this.put('roof', [u, y + 0.34, z], [1, 0.56, 1], '#33423a');
      this.span([u, y + 0.5, z], [u, y + 0.5, FRONT], 0.08, FRAME, true);
    });
    bulbs.name = 'Godown • lamps';
    bulbs.computeBoundingSphere();
    this.parent.add(bulbs);
    this.s.lightHall({
      ...{ x0: X - HALF_WIDTH + 0.4, x1: X + HALF_WIDTH - 0.4, z0: FRONT, z1: BACK },
      lamps: [new THREE.Vector3(X, 7.4, FRONT + 12), new THREE.Vector3(X, 7.4, BACK - 13)],
    });
    return bulbs;
  }

  /** Cracked concrete from the doors to the road, and what stands around on it. */
  private yard(): void {
    const { x0, x1, z0 } = GODOWN_SITE;
    const tile = 3.9;
    for (let x = x0 + tile / 2; x < x1 + tile; x += tile)
      for (let z = FRONT - 0.4 - tile / 2; z > z0; z -= tile) {
        const edge = verge(x, z);
        if (edge < 2.4) continue;
        // Plates near the far edges have broken up and sunk.
        const worn = THREE.MathUtils.smoothstep(FRONT - z, 6, 22);
        if (this.random() < worn * 0.4) continue;
        const sag = worn * this.random() * 0.05;
        const lean = (): number => (this.random() - 0.5) * 0.02 * worn;
        this.s.block(
          ...(['masonry', x, 0.08 - 0.2 - sag, z] as const),
          ...([tile - 0.06, 0.4, tile - 0.06, this.shade('#837d70', 0.24)] as const),
          ...([0, lean(), lean()] as const),
        );
      }
    for (const side of [-1, 1]) {
      for (const [u, z] of [
        [DOOR.half + 0.9, FRONT - 2.2],
        [DOOR.half + 0.9, FRONT - 4.2],
      ] as const) {
        this.put('beam', [side * u, 0.6, z], [0.36, 1.3, 0.36], YELLOW);
        this.put('beam', [side * u, 0.85, z], [0.37, 0.24, 0.37], '#2a2c2a');
        this.solid([side * u, 0.6, z], [0.36, 1.3, 0.36]);
      }
    }
    this.container(-13.2, 1.38, 142.5, '#7c3d2c');
    this.crate([-12.9, 0.9, 136.6], [1.7, 1.7, 1.7], '#8a7a58');
    this.solid([-12.9, 0.9, 136.6], [1.7, 1.7, 1.7]);
    this.drums(-11.4, 138.2, 2, 2, '#3f5f70');
    this.s.rubble(X - 9, 132, 3.2, 26);

    // What is left of the fence on the hillside.
    let last: Point | undefined;
    for (let z = z0 + 1; z <= BACK + 1; z += 4.1) {
      const lean = (this.random() - 0.5) * 0.2;
      const top: Point = [x0 - X - 0.6 + lean, 2.1, z];
      this.span([x0 - X - 0.6, -0.2, z], top, 0.12, '#5b5f57');
      if (last && this.random() > 0.2)
        for (const y of [0, -0.6, -1.2])
          this.span(
            [last[0], last[1] + y, last[2]],
            [top[0], top[1] + y, z],
            0.025,
            '#55534b',
            true,
          );
      last = top;
    }
  }

  /** One rolling door: ribbed sheet in a braced frame, with half of the number on it. */
  private leaf(side: -1 | 1): Leaf {
    const parts: THREE.BufferGeometry[] = [];
    const paint = new THREE.Color();
    const box = ([x, y, z]: Point, [w, h, d]: Point, color: string, roll = 0) => {
      const part = new THREE.BoxGeometry(w, h, d);
      part.rotateZ(roll);
      part.translate(x, y, z);
      const tints = new Float32Array(part.getAttribute('position').count * 3);
      paint.set(color);
      for (let i = 0; i < tints.length; i += 3) paint.toArray(tints, i);
      part.setAttribute('color', new THREE.BufferAttribute(tints, 3));
      parts.push(part);
    };
    const { leaf: w, height } = DOOR;
    const h = height + 0.1;
    const y = h / 2 + 0.1;
    box([0, y, 0], [w - 0.1, h, 0.09], '#556560');
    for (let x = -w / 2 + 0.35; x < w / 2 - 0.2; x += 0.42)
      box([x, y, 0], [0.17, h - 0.2, 0.16], '#5f706a');
    for (const face of [-1, 1]) {
      const z = face * 0.13;
      for (const at of [0.35, h / 2 + 0.1, h - 0.1]) box([0, at, z], [w, 0.32, 0.1], FRAME);
      for (const edge of [-1, 1]) box([edge * (w / 2 - 0.15), y, z], [0.3, h, 0.11], FRAME);
      // Hazard paint along the foot.
      for (let k = 0; k < 11; k++)
        box([-w / 2 + 0.55 + k * 0.57, 0.36, face * 0.19], [0.24, 0.36, 0.02], YELLOW, 0.5);
      // Inside, west is on the left. Outside it is the other way round.
      const digit = side < 0 === face > 0 ? '0' : '7';
      stencil(digit, 0.44, (u, v, width, tall) =>
        box([u * face, 6.4 + v * 0.82, face * 0.14], [width, tall * 0.82, 0.09], WHITE),
      );
    }
    for (const x of [-w / 2 + 1, w / 2 - 1]) box([x, h + 0.22, 0], [0.2, 0.36, 0.2], FRAME);
    const geometry = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    geometry.setAttribute(
      'footing',
      new THREE.InstancedBufferAttribute(new Float32Array([FLOOR - 0.4]), 1),
    );

    const material = (this.leafMaterial ??= weathered(
      ...([this.s.field, 0.42, 0.64, 'metal', this.s.weather] as const),
    ));
    material.vertexColors = true;
    const mesh = new THREE.InstancedMesh(geometry, material, 1);
    mesh.setMatrixAt(0, new THREE.Matrix4());
    mesh.name = `Godown • ${side < 0 ? 'west' : 'east'} door`;
    mesh.position.set(0, 0, FRONT - 0.42);
    mesh.castShadow = mesh.receiveShadow = true;
    // The bounds follow the mesh, so one sphere fits every position of the door.
    mesh.computeBoundingSphere();
    this.parent.add(mesh);

    const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2, 0.16)
        .setTranslation(0, y, FRONT - 0.42)
        .setFriction(0.4)
        .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT),
      body,
    );
    return { side, mesh, body };
  }
}
