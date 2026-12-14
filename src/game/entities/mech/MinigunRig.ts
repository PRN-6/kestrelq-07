import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, damp, dampAngleRadians, degToRad, wrapAngleRadians } from '@/utils/math';

export const MINIGUN_BARRELS = 6;
export const MINIGUN_LIMITS = { traverse: 64, down: -16, up: 34 } as const;

const YOKE = 'Minigun_Yoke';
const CRADLE = 'Minigun_Cradle';
const ROTOR = 'Minigun_Rotor';
const MUZZLE = 'Minigun_Muzzle';
/** Under the chin, just ahead of the optical sensor. */
const PIVOT = new THREE.Vector3(0, -0.62, -1.56);
const CRADLE_DROP = -0.19;
const BARREL_REACH = 1.14;

const DARK = new THREE.Color('#23262a');
const STEEL = new THREE.Color('#5b6064');
const PAINT = new THREE.Color('#55603c');
const BRASS = new THREE.Color('#8a6a34');

type At = readonly [number, number, number];

function painted(geometry: THREE.BufferGeometry, color: THREE.Color, at: At, turn?: At) {
  if (turn) geometry.rotateX(turn[0]).rotateY(turn[1]).rotateZ(turn[2]);
  geometry.translate(...at);
  const tint = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < tint.length; i += 3) color.toArray(tint, i);
  geometry.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  geometry.deleteAttribute('uv');
  return geometry;
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const whole = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return whole;
}

const box = (w: number, h: number, d: number, color: THREE.Color, at: At, turn?: At) =>
  painted(new THREE.BoxGeometry(w, h, d), color, at, turn);
/** A drum lying along the line of fire. */
const tube = (r: number, length: number, sides: number, color: THREE.Color, at: At, end = r) =>
  painted(new THREE.CylinderGeometry(r, end, length, sides).rotateX(Math.PI / 2), color, at);
const post = (r: number, h: number, sides: number, color: THREE.Color, at: At) =>
  painted(new THREE.CylinderGeometry(r, r, h, sides), color, at);

function yokeGeometry() {
  const parts = [
    box(0.36, 0.07, 0.34, PAINT, [0, 0.13, 0.08]),
    post(0.075, 0.12, 12, DARK, [0, 0.06, 0]),
    post(0.15, 0.05, 18, STEEL, [0, 0, 0]),
    // Ammunition drum on the left, balanced by the sight on the right.
    tube(0.135, 0.25, 18, PAINT, [-0.315, -0.13, 0.06]),
    tube(0.142, 0.03, 18, DARK, [-0.315, -0.13, -0.05]),
    tube(0.142, 0.03, 18, DARK, [-0.315, -0.13, 0.17]),
    box(0.075, 0.09, 0.2, DARK, [0.225, -0.06, -0.02]),
    tube(0.028, 0.02, 10, BRASS, [0.225, -0.06, -0.125]),
  ];
  for (const side of [-1, 1]) parts.push(box(0.035, 0.28, 0.15, PAINT, [side * 0.165, -0.13, 0]));
  return merged(parts);
}

function cradleGeometry() {
  const parts = [
    box(0.19, 0.17, 0.36, DARK, [0, 0, 0.06]),
    box(0.2, 0.05, 0.3, PAINT, [0, 0.1, 0.05]),
    tube(0.098, 0.12, 16, STEEL, [0, 0, -0.17]),
    tube(0.052, 0.24, 12, STEEL, [0.06, 0.13, 0.02]),
    tube(0.06, 0.05, 12, DARK, [0.06, 0.13, 0.15]),
    tube(0.07, 0.07, 12, PAINT, [0, 0, 0.27], 0.045),
    tube(0.035, 0.34, 10, DARK, [0, 0, 0], 0.035),
  ];
  for (const side of [-1, 1]) parts.push(box(0.05, 0.07, 0.07, STEEL, [side * 0.12, 0, 0]));
  // Feed chute arching over from the drum.
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI * 0.9;
    parts.push(
      box(
        ...([0.04, 0.058, 0.1, BRASS] as const),
        [-0.2 - Math.cos(a) * 0.085, -0.01 + Math.sin(a) * 0.09, 0.05],
        [0, 0, Math.PI / 2 - a],
      ),
    );
  }
  return merged(parts);
}

function rotorGeometry() {
  const parts = [tube(0.03, 0.9, 10, DARK, [0, 0, -0.62])];
  for (let i = 0; i < MINIGUN_BARRELS; i++) {
    const a = (i * Math.PI * 2) / MINIGUN_BARRELS;
    const [x, y] = [Math.cos(a) * 0.058, Math.sin(a) * 0.058];
    parts.push(
      tube(0.0165, 0.92, 8, STEEL, [x, y, -0.66]),
      tube(0.021, 0.07, 8, DARK, [x, y, -1.1]),
    );
  }
  for (const z of [-0.24, -0.56, -0.84, -1.03])
    parts.push(tube(0.086, z === -1.03 ? 0.045 : 0.026, 18, z === -0.56 ? PAINT : DARK, [0, 0, z]));
  return merged(parts);
}

// One set of buffers serves every mech in the scene.
let shapes: Record<'yoke' | 'cradle' | 'rotor', THREE.BufferGeometry> | undefined;
let steel: THREE.MeshStandardMaterial | undefined;

function fittings() {
  shapes ??= { yoke: yokeGeometry(), cradle: cradleGeometry(), rotor: rotorGeometry() };
  steel ??= new THREE.MeshStandardMaterial({
    name: 'Minigun',
    vertexColors: true,
    metalness: 0.72,
    roughness: 0.46,
  });
  return { shapes, steel };
}

interface Mount {
  readonly yoke: THREE.Object3D;
  readonly cradle: THREE.Object3D;
  readonly rotor: THREE.Mesh;
  readonly muzzle: THREE.Object3D;
}

function mountOn(chassis: THREE.Object3D, hot: THREE.Material): Mount {
  const { shapes, steel } = fittings();
  // A duplicated mech already carries a copy of its gun.
  chassis.getObjectByName(YOKE)?.removeFromParent();
  const part = (name: string, shape: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(shape, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
  const yoke = part(YOKE, shapes.yoke, steel);
  yoke.position.copy(PIVOT);
  const cradle = part(CRADLE, shapes.cradle, steel);
  cradle.position.y = CRADLE_DROP;
  const rotor = part(ROTOR, shapes.rotor, hot);
  const muzzle = new THREE.Object3D();
  muzzle.name = MUZZLE;
  muzzle.position.z = -BARREL_REACH;
  cradle.add(rotor, muzzle);
  yoke.add(cradle);
  chassis.add(yoke);
  return { yoke, cradle, rotor, muzzle };
}

export interface MinigunAim {
  readonly muzzle: THREE.Vector3;
  readonly direction: THREE.Vector3;
  readonly right: THREE.Vector3;
}

/** The six-barrelled gun under the nose, fitted to every detail level of a mech. */
export class MinigunRig {
  /** Degrees from straight ahead. Positive traverse is left, like the main turret. */
  traverse = 0;
  elevation = 0;
  readonly aim: MinigunAim = {
    muzzle: new THREE.Vector3(),
    direction: new THREE.Vector3(0, 0, -1),
    right: new THREE.Vector3(1, 0, 0),
  };
  private readonly mounts: Mount[];
  private readonly barrels: THREE.MeshStandardMaterial;
  private readonly target = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private roll = 0;

  constructor(private readonly chassis: readonly THREE.Object3D[]) {
    this.barrels = fittings().steel.clone();
    this.barrels.name = 'Minigun barrels';
    this.barrels.emissive.set('#ff4a12');
    this.barrels.emissiveIntensity = 0;
    this.mounts = chassis.map((hull) => mountOn(hull, this.barrels));
  }

  /**
   * Swings towards a point in the world and returns how far the barrels are
   * off it, in radians.
   */
  aimAt(point: THREE.Vector3, lod: number, dt: number, speed = 20): number {
    const { chassis } = this;
    const hull = chassis[lod] ?? chassis[0]!;
    this.target.copy(point);
    hull.worldToLocal(this.target).sub(PIVOT);
    this.target.y -= CRADLE_DROP;
    const wantYaw = Math.atan2(-this.target.x, -this.target.z);
    const wantPitch = Math.atan2(this.target.y, Math.hypot(this.target.x, this.target.z));
    const limit = degToRad(MINIGUN_LIMITS.traverse);
    const yaw = clamp(wantYaw, -limit, limit);
    const pitch = clamp(wantPitch, degToRad(MINIGUN_LIMITS.down), degToRad(MINIGUN_LIMITS.up));
    this.traverse = THREE.MathUtils.radToDeg(
      dampAngleRadians(degToRad(this.traverse), yaw, speed, dt),
    );
    this.elevation = THREE.MathUtils.radToDeg(damp(degToRad(this.elevation), pitch, speed, dt));
    return Math.hypot(
      wrapAngleRadians(wantYaw - degToRad(this.traverse)),
      wantPitch - degToRad(this.elevation),
    );
  }

  /** Folds back to straight ahead. */
  rest(dt: number): void {
    this.traverse = damp(this.traverse, 0, 7, dt);
    this.elevation = damp(this.elevation, 2, 7, dt);
  }

  /** `spin` turns the barrels, `heat` makes them glow. */
  pose(lod: number, spin: number, heat: number, dt: number): void {
    const { yoke, cradle, rotor, muzzle } = this.mounts[lod] ?? this.mounts[0]!;
    this.roll = (this.roll + spin * 23 * dt) % (Math.PI * 2);
    yoke.rotation.y = degToRad(this.traverse);
    cradle.rotation.x = degToRad(this.elevation);
    rotor.rotation.z = this.roll;
    this.barrels.emissiveIntensity = clamp((heat - 0.35) / 0.65, 0, 1) ** 2 * 1.5;
    yoke.updateWorldMatrix(true, true);
    muzzle.getWorldPosition(this.aim.muzzle);
    muzzle.getWorldQuaternion(this.turn);
    this.aim.direction.set(0, 0, -1).applyQuaternion(this.turn);
    this.aim.right.set(1, 0, 0).applyQuaternion(this.turn);
  }

  dispose(): void {
    for (const { yoke } of this.mounts) yoke.removeFromParent();
    this.barrels.dispose();
  }
}
