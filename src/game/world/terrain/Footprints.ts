import * as THREE from 'three';
import type { FootPlant } from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import { randomStream, siteDistance, smooth, verge } from './Valley';

const span = 32,
  ppm = 48,
  resolution = span * ppm;
const recentLimit = 512;
const radius = 0.88;
const side = Math.ceil(radius * ppm) * 2;

export const TRACK_GLSL = /*glsl*/ `
  uniform sampler2D tracks;
  uniform vec2 tracksCenter;
  vec4 imprint(vec2 p){
    vec2 q=(p-tracksCenter)/${span}.;
    float margin=max(abs(q.x),abs(q.y));
    return texture2D(tracks,q+.5)*(1.-smoothstep(.445,.5,margin));
  }
`;

// Rain has washed a section of the old road out around the crossing.
export function groundSoftness(x: number, z: number) {
  const washout = smooth((34 - Math.abs(z + 8)) / 9);
  const shoulder = smooth((verge(x, z) + 0.75) / 1.36);
  // Concrete takes no prints.
  return Math.max(shoulder, washout) * smooth(siteDistance(x, z) / 2);
}

interface Stamp {
  x: number;
  z: number;
  mask: Uint8Array;
}

/** A rolling surface map with world-aligned history. R = tread depth, G = displaced
 * earth, B = contact stain and A = bent vegetation. Only changed rows are uploaded. */
export class Footprints {
  readonly center = new THREE.Vector2();
  readonly pixels = new Uint8Array(resolution * resolution * 4);
  readonly map = new THREE.DataTexture(this.pixels, resolution, resolution);
  private readonly history: Stamp[] = [];
  private fullUpload = true;
  private cursor = 0;
  constructor() {
    this.map.name = 'Wet tread and displaced soil';
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
    this.map.onUpdate = () => {
      this.fullUpload = false;
    };
    this.map.needsUpdate = true;
  }
  get count() {
    return this.history.length;
  }
  private rebuild() {
    this.pixels.fill(0);
    this.fullUpload = true;
    this.map.clearUpdateRanges();
    for (let i = 0; i < this.history.length; i++)
      this.blit(this.history[(this.cursor + i) % this.history.length]!);
    this.map.needsUpdate = true;
  }
  follow(x: number, z: number) {
    if (Math.max(Math.abs(x - this.center.x), Math.abs(z - this.center.y)) > 5) {
      this.center.set(Math.round(x / 6) * 6, Math.round(z / 6) * 6);
      this.rebuild();
    }
  }
  reset() {
    this.history.length = 0;
    this.cursor = 0;
    this.center.set(0, 0);
    this.rebuild();
  }
  add(foot: FootPlant) {
    const { x, z, width, length, yaw, pressure } = foot;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const soft = groundSoftness(x, z);
    const left = Math.floor(x * ppm) - side / 2,
      top = Math.floor(z * ppm) - side / 2;
    const old = this.history[this.cursor];
    const mask = old?.mask ?? new Uint8Array(side * side * 4);
    const stamp = { x: left, z: top, mask };
    const evictedHere = old && this.visible(old);
    this.history[this.cursor] = stamp;
    this.cursor = (this.cursor + 1) % recentLimit;
    const rng = randomStream((left * 39193) ^ (top * 7507));
    const w = width * 0.5 + 0.041,
      l = length * 0.5 + 0.05;
    for (let j = 0; j < side; j++)
      for (let i = 0; i < side; i++) {
        const dx = (i + left + 0.5) / ppm - x,
          dz = (j + top + 0.5) / ppm - z;
        const u = c * dx - s * dz,
          v = s * dx + c * dz;
        const a = Math.abs(u),
          b = Math.abs(v);
        const grain = rng();
        // Clipped corners, split sole, staggered transverse lugs and a torn lip.
        const d = Math.max(a - w, b - l, (a + b - w - l + 0.068) * 0.707) + (grain - 0.5) * 0.029;
        const pad = 1 - smooth((d + 0.033) / 0.055);
        const rib = Math.abs(Math.sin(((v + a * 0.32) * Math.PI) / 0.116));
        const grooves =
          1 -
          0.44 * (1 - smooth((rib - 0.16) / 0.54)) * smooth((-d - 0.006) / 0.027) -
          0.3 * (1 - smooth(a / 0.039));
        const ridge = 1 - smooth(Math.abs(d - 0.048) / (0.058 + 0.046 * grain));
        const spray = d > 0.06 && grain > 0.976 && d < 0.28 ? 0.25 * grain : 0;
        const k = (j * side + i) * 4;
        mask[k] = Math.min(255, pad * grooves * (0.87 + 0.13 * grain) * pressure * 255 * soft);
        mask[k + 1] = Math.min(
          255,
          (ridge * (0.48 + 0.52 * grain) + spray) * pressure * 255 * soft,
        );
        mask[k + 2] = Math.min(
          255,
          (pad * (0.49 + 0.51 * grooves) + 0.28 * ridge + spray) * 230 * pressure,
        );
        mask[k + 3] = 255 * (1 - smooth((d - 0.03) / 0.26));
      }
    if (evictedHere) this.rebuild();
    else this.blit(stamp);
  }
  private visible(stamp: Stamp) {
    return (
      Math.abs(stamp.x + side / 2 - this.center.x * ppm) < (resolution + side) / 2 &&
      Math.abs(stamp.z + side / 2 - this.center.y * ppm) < (resolution + side) / 2
    );
  }
  private blit(stamp: Stamp) {
    if (!this.visible(stamp)) return;
    const x = stamp.x + resolution / 2 - this.center.x * ppm;
    const z = stamp.z + resolution / 2 - this.center.y * ppm;
    const start = Math.max(0, -x),
      end = Math.min(side, resolution - x);
    for (let j = Math.max(0, -z); j < Math.min(side, resolution - z); j++) {
      const row = 4 * ((j + z) * resolution + x);
      for (let i = start; i < end; i++) {
        const k = row + i * 4,
          b = (j * side + i) * 4;
        const indent = stamp.mask[b]!;
        const k0 = Math.max(this.pixels[k]!, indent);
        this.pixels[k] = k0;
        this.pixels[k + 1] = Math.max(this.pixels[k + 1]!, stamp.mask[b + 1]!) * (1 - k0 / 255);
        this.pixels[k + 2] = Math.max(this.pixels[k + 2]!, stamp.mask[b + 2]!);
        this.pixels[k + 3] = Math.max(this.pixels[k + 3]!, stamp.mask[b + 3]!);
      }
      if (!this.fullUpload) this.map.addUpdateRange(row + 4 * start, 4 * (end - start));
    }
    this.map.needsUpdate = true;
  }
  dispose() {
    this.map.dispose();
    this.history.length = 0;
  }
}

const pool = 144;
export class MudSpray {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1),
    new THREE.MeshStandardMaterial({ color: '#493325', roughness: 0.66 }),
    pool,
  );
  private readonly rng = randomStream(161);
  private readonly transform = new THREE.Object3D();
  private readonly clods = Array.from({ length: pool }, () => ({
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    y: 0,
    size: 0,
  }));
  private cursor = 0;
  constructor() {
    this.mesh.name = 'Loose earth';
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
  }
  spawn(f: FootPlant) {
    if (groundSoftness(f.x, f.z) < 0.45) return;
    for (let j = 0; j < Math.round(13 * f.pressure); j++) {
      const t = this.rng() * Math.PI * 2;
      const p = this.clods[this.cursor]!;
      this.cursor = (this.cursor + 1) % pool;
      const speed = (0.5 + this.rng() * 1.83) * f.pressure;
      p.p.set(f.x + Math.sin(t) * 0.19, f.y + 0.038, f.z + Math.cos(t) * 0.19);
      p.y = f.y;
      p.v.set(Math.sin(t) * speed, (0.6 + this.rng() * 2.13) * f.pressure, Math.cos(t) * speed);
      p.size = 0.012 + 0.046 * this.rng() ** 2;
    }
  }
  update(dt: number) {
    let count = 0;
    for (const p of this.clods) {
      if (p.size === 0) continue;
      p.v.y -= 9.81 * dt;
      p.p.addScaledVector(p.v, dt);
      if (p.p.y < p.y) {
        p.size = 0;
        continue;
      }
      const o = this.transform;
      o.position.copy(p.p);
      o.scale.set(p.size, p.size * 0.68, p.size * 1.29);
      o.rotation.set(p.v.y * 2, p.p.x, p.v.x);
      o.updateMatrix();
      this.mesh.setMatrixAt(count++, o.matrix);
    }
    this.mesh.count = count;
    if (count) this.mesh.instanceMatrix.needsUpdate = true;
  }
  reset() {
    for (const p of this.clods) p.size = 0;
    this.mesh.count = 0;
  }
}
