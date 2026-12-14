import * as THREE from 'three';
import { randomStream } from '../terrain/Valley';
import { tileUv, type TileName, type TreeShape } from './FoliageAtlas';

const UP = new THREE.Vector3(0, 1, 0);
const V = THREE.Vector3;

/** Collects the bark tubes and leaf cards of one tree, in metres. */
class TreeBuilder implements TreeShape {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly color: number[] = [];
  readonly limb: number[] = [];
  readonly index: number[] = [];

  constructor(readonly height: number) {}

  private vertex(
    p: THREE.Vector3,
    n: THREE.Vector3,
    u: number,
    v: number,
    tint: readonly [number, number, number],
    limb: readonly [number, number, number],
  ) {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.color.push(...tint);
    this.limb.push(...limb);
    return this.position.length / 3 - 1;
  }

  tube(path: readonly THREE.Vector3[], radii: readonly number[], sides: number, sway = 0) {
    const solid = tileUv('solid');
    const u = solid.u + solid.w / 2,
      v = solid.v + solid.h / 2;
    const tangent = new V(),
      side = new V(),
      other = new V(),
      out = new V();
    let first = -1;
    path.forEach((p, i) => {
      tangent
        .subVectors(path[Math.min(i + 1, path.length - 1)]!, path[Math.max(i - 1, 0)]!)
        .normalize();
      side.crossVectors(tangent, Math.abs(tangent.x) > 0.8 ? UP : new V(1, 0, 0)).normalize();
      other.crossVectors(tangent, side);
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        out.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a));
        const ao = 0.5 + 0.5 * Math.min(1, p.y / (this.height * 0.12));
        const n = this.vertex(
          p.clone().addScaledVector(out, radii[i]!),
          out,
          u,
          v,
          [1, 1, 1],
          [1, (sway * i) / (path.length - 1), ao],
        );
        if (first < 0) first = n;
        if (i === 0) continue;
        const below = first + (i - 1) * sides + k,
          next = first + (i - 1) * sides + ((k + 1) % sides);
        this.index.push(below, next, n, next, next + sides, n);
      }
    });
  }

  /** A spruce branch folded along its spine, so it keeps body from every side. */
  bough(
    root: THREE.Vector3,
    azimuth: number,
    length: number,
    lift: number,
    droop: number,
    shade: number,
    segments: number,
  ) {
    const { u, v, w, h } = tileUv('bough');
    const out = new V(Math.cos(azimuth), 0, Math.sin(azimuth));
    const side = new V(-out.z, 0, out.x);
    const half = length * 0.43;
    const start = this.position.length / 3;
    const n = new V(),
      p = new V();
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const y = lift * length * t - droop * length * t * t;
      for (const edge of [-1, 0, 1]) {
        p.copy(root)
          .addScaledVector(out, length * t)
          .addScaledVector(side, half * edge);
        p.y += y - Math.abs(edge) * half * 0.42;
        n.copy(out)
          .multiplyScalar(0.5 + 0.2 * t)
          .addScaledVector(UP, 0.72)
          .addScaledVector(side, edge * 0.46)
          .normalize();
        const f = shade * (0.34 + 0.72 * t ** 0.7) * (edge ? 1 : 0.94);
        this.vertex(
          p,
          n,
          u + w * (0.5 + 0.5 * edge),
          v + h * t,
          [f * 0.98, f, f * 0.95],
          [0, 0.4 * t * (root.y / this.height), 1],
        );
      }
      if (!i) continue;
      const a = start + (i - 1) * 3;
      for (const k of [0, 1])
        this.index.push(a + k, a + k + 1, a + k + 3, a + k + 1, a + k + 4, a + k + 3);
    }
  }

  /** A leafing twig, slightly cupped. Normals follow the crown for soft shading. */
  spray(
    tile: TileName,
    root: THREE.Vector3,
    direction: THREE.Vector3,
    size: number,
    roll: number,
    crown: THREE.Vector3,
    tint: readonly [number, number, number],
  ) {
    const { u, v, w, h } = tileUv(tile);
    const side = new V().crossVectors(direction, UP);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize().applyAxisAngle(direction, roll);
    const face = new V().crossVectors(side, direction).normalize();
    const start = this.position.length / 3;
    const p = new V(),
      n = new V();
    for (const [x, y] of [
      [-0.5, 0],
      [0.5, 0],
      [-0.5, 1],
      [0.5, 1],
    ] as const) {
      p.copy(root)
        .addScaledVector(direction, size * y)
        .addScaledVector(side, size * x)
        .addScaledVector(face, -size * 0.16 * y * y);
      n.subVectors(p, crown).normalize().addScaledVector(UP, 0.28);
      n.addScaledVector(face, face.dot(n) > 0 ? 0.3 : -0.3).normalize();
      // Leaves deep inside the crown sit in its own shade.
      const reach = p.distanceTo(crown) / (this.height * 0.35);
      const f = THREE.MathUtils.clamp(0.22 + 0.72 * reach ** 1.3, 0.24, 1.08);
      this.vertex(
        p,
        n,
        u + w * (x + 0.5),
        v + h * y,
        [tint[0] * f, tint[1] * f, tint[2] * f],
        [0, 0.55 + 0.45 * y, 1],
      );
    }
    this.index.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    g.setAttribute('limb', new THREE.Float32BufferAttribute(this.limb, 3));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}
export type TreeModel = TreeBuilder;

export const CONIFER_HEIGHT = 12;

/** Spruce with whorls of hanging branches and a bare lower trunk. */
export function conifer(seed: number, slender: number): TreeModel {
  const rng = randomStream(seed);
  const height = CONIFER_HEIGHT;
  const tree = new TreeBuilder(height);
  const lean = (rng() - 0.5) * 0.5;
  const axis = (y: number) => new V(lean * (y / height) ** 2, y, 0);
  const rings = [-0.9, 0, 0.5, 4, 8, height - 0.15];
  const thick = [0.46, 0.32, 0.22, 0.165, 0.09, 0.012];
  tree.tube(rings.map(axis), thick, 7);
  const whorls = 19;
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1);
    const y = height * (0.1 + 0.85 * t ** 0.94);
    const reach = height * slender * (1 - t) ** 0.8 * (i < 2 ? 0.72 : 1) + 0.28;
    const count = t > 0.8 ? 4 : t > 0.45 ? 5 : 6;
    const turn = rng() * Math.PI * 2;
    for (let k = 0; k < count; k++) {
      // Old trees lose a branch here and there, which breaks the cone shape.
      if (i < whorls - 4 && rng() < 0.1) continue;
      const a = turn + ((k + (rng() - 0.5) * 0.5) / count) * Math.PI * 2;
      const length = reach * (0.74 + rng() * 0.42);
      tree.bough(
        axis(y + (rng() - 0.5) * 0.36),
        a,
        length,
        -0.16 + 0.75 * t,
        0.34 * (1 - t) + 0.06,
        (0.62 + 0.4 * t) * (0.86 + rng() * 0.24),
        t < 0.62 ? 2 : 1,
      );
    }
  }
  for (let k = 0; k < 2; k++) tree.bough(axis(height - 1.05), k * 1.6 + 0.4, 0.42, 2.4, 0, 1.02, 1);
  return tree;
}

export const BROADLEAF_HEIGHT = 10;

/** Broadleaf tree grown limb by limb. Without a leaf tile it stands bare. */
export function broadleaf(
  seed: number,
  leaves: TileName | undefined,
  habit: { spread: number; fork: number; rise: number },
): TreeModel {
  const rng = randomStream(seed);
  const height = BROADLEAF_HEIGHT;
  const tree = new TreeBuilder(height);
  const crown = new V(0, height * (0.66 + habit.rise * 0.05), 0);
  const scatter = (d: THREE.Vector3, angle: number, azimuth: number) => {
    const side = new V().crossVectors(d, Math.abs(d.y) > 0.95 ? new V(1, 0, 0) : UP).normalize();
    return d.clone().applyAxisAngle(side, angle).applyAxisAngle(d, azimuth).normalize();
  };
  const grow = (
    root: THREE.Vector3,
    heading: THREE.Vector3,
    length: number,
    radius: number,
    depth: number,
  ) => {
    const path = [root.clone()],
      radii = [radius];
    const steps = depth === 0 ? 5 : depth === 1 ? 4 : 3;
    const d = heading.clone(),
      p = root.clone();
    const forks: [THREE.Vector3, THREE.Vector3, number][] = [];
    const taper = depth === 0 ? 0.44 : 0.62;
    for (let i = 1; i <= steps; i++) {
      d.x += (rng() - 0.5) * (depth ? 0.34 : 0.16);
      d.z += (rng() - 0.5) * (depth ? 0.34 : 0.16);
      d.y += depth ? 0.07 * habit.rise + 0.02 : 0.05;
      d.normalize();
      p.addScaledVector(d, length / steps);
      path.push(p.clone());
      radii.push(radius * (1 - taper * (i / steps)));
      forks.push([p.clone(), d.clone(), radii[i]!]);
    }
    if (depth === 0) radii[0] = radius * 1.5;
    tree.tube(path, radii, [9, 6, 4, 3][depth]!, depth * 0.12);
    if (depth === 3) {
      if (!leaves) return;
      for (const [at, dir] of forks)
        for (let k = 0; k < 2; k++) {
          const out = scatter(dir, 0.35 + rng() * 0.85, rng() * Math.PI * 2);
          out.addScaledVector(new V().subVectors(at, crown).normalize(), 0.55).normalize();
          const hue = rng();
          const f = 0.82 + rng() * 0.36;
          tree.spray(
            leaves,
            at,
            out,
            height * (0.125 + rng() * 0.055),
            (rng() - 0.5) * 1.9,
            crown,
            [f * (0.92 + 0.2 * hue), f * (1.06 - 0.16 * hue), f * (1.02 - 0.2 * hue)],
          );
        }
      return;
    }
    const count = depth === 0 ? 6 : 4;
    for (let k = 0; k < count; k++) {
      const pick = depth === 0 ? Math.min(steps - 1, 2 + (k >> 1)) : k % steps;
      const [at, dir, r] = forks[pick]!;
      const lead = k === count - 1;
      const angle = lead ? 0.16 : habit.spread * (0.72 + rng() * 0.5);
      const next = scatter(dir, angle, k * 2.4 + rng() * 0.8);
      const rise = depth === 0 ? 0.3 : 0.1;
      if (next.y < rise) next.y = rise + rng() * 0.2;
      grow(
        at,
        next.normalize(),
        length * (depth === 0 ? 0.6 + rng() * 0.16 : 0.58 + rng() * 0.2),
        r * (lead ? 0.86 : 0.6),
        depth + 1,
      );
    }
  };
  grow(new V(0, -0.5, 0), new V(0.06, 1, 0.02).normalize(), height * habit.fork, 0.36, 0);
  return tree;
}
