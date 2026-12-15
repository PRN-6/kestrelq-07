/**
 * Hard-surface modelling kit for the enemy machines. Pure Node, no Blender.
 *
 * Every primitive is a closed shell. Shells are tessellated, optionally warped
 * onto a curved surface, shaded with area-weighted normals (so chamfers read as
 * rounded highlights) and finally baked: ambient occlusion and edge wear are
 * stored per vertex, which keeps the armour crisp without any texture maps.
 *
 * Axes match the game: +X right, +Y up, -Z forward. Units are metres.
 */
import * as THREE from 'three';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

export { MeshoptSimplifier };
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const { ShapeUtils, Vector2, Matrix4, Quaternion, Euler } = THREE;

/** colour, roughness, metalness */
export const PAINT = {
  SHELL: ['#4b5b69', 0.42, 0.24],
  SLATE: ['#7c8b95', 0.45, 0.22],
  NIGHT: ['#2a3239', 0.5, 0.4],
  BONE: ['#cfc3a8', 0.52, 0.06],
  FRAME: ['#1c2024', 0.56, 0.65],
  STEEL: ['#868e95', 0.31, 1.0],
  COPPER: ['#a4673c', 0.36, 1.0],
  RUBBER: ['#0c0d0e', 0.86, 0.0],
  TEAL: ['#2c7772', 0.48, 0.2],
  SIGNAL: ['#c66d22', 0.46, 0.18],
  CORE: ['#8ffff0', 0.2, 0.0],
};
for (const [name, [hex, rough, metal]] of Object.entries(PAINT)) {
  PAINT[name] = { name, color: new THREE.Color(hex), rough, metal, glow: name === 'CORE' };
}

export function at(x, y, z, rx = 0, ry = 0, rz = 0, s = 1) {
  return new Matrix4().compose(
    V(x, y, z),
    new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'YXZ')),
    typeof s === 'number' ? V(s, s, s) : V(...s),
  );
}
/** Matrix placing local +Y along a→b with its origin at a. */
export function along(a, b) {
  const dir = b.clone().sub(a).normalize();
  return new Matrix4().compose(a, new Quaternion().setFromUnitVectors(V(0, 1, 0), dir), V(1, 1, 1));
}

class Shell {
  v = [];
  f = []; // { i:[a,b,c], paint, edge, w }
  face(loop, paint, edge = 0) {
    let w = 0;
    const p = loop.map((i) => this.v[i]);
    for (let k = 1; k + 1 < p.length; k++)
      w +=
        p[k]
          .clone()
          .sub(p[0])
          .cross(p[k + 1].clone().sub(p[0]))
          .length() / 2;
    if (w < 1e-9) return;
    for (let k = 1; k + 1 < loop.length; k++)
      this.f.push({ i: [loop[0], loop[k], loop[k + 1]], paint, edge, w });
  }
  /** Splits every edge longer than `max`; shared edges always split together. */
  tessellate(max) {
    for (let pass = 0; pass < 7; pass++) {
      const mid = new Map();
      const cut = (a, b) => {
        const key = a < b ? a * 1e6 + b : b * 1e6 + a;
        if (mid.has(key)) return mid.get(key);
        let m = -1;
        if (this.v[a].distanceTo(this.v[b]) > max) {
          m = this.v.length;
          this.v.push(this.v[a].clone().add(this.v[b]).multiplyScalar(0.5));
        }
        mid.set(key, m);
        return m;
      };
      const out = [];
      let split = false;
      for (const f of this.f) {
        let [a, b, c] = f.i;
        let ab = cut(a, b),
          bc = cut(b, c),
          ca = cut(c, a);
        const n = (ab >= 0) + (bc >= 0) + (ca >= 0);
        const put = (...i) => out.push({ ...f, i });
        if (!n) {
          out.push(f);
          continue;
        }
        split = true;
        if (n === 3) {
          put(a, ab, ca);
          put(ab, b, bc);
          put(ca, bc, c);
          put(ab, bc, ca);
        } else {
          // Rotate so the first edge is cut (and, for two cuts, the second as well).
          while (!(ab >= 0 && (n === 1 || bc >= 0))) {
            [a, b, c] = [b, c, a];
            [ab, bc, ca] = [bc, ca, ab];
          }
          if (n === 1) {
            put(a, ab, c);
            put(ab, b, c);
          } else {
            put(ab, b, bc);
            put(a, ab, bc);
            put(a, bc, c);
          }
        }
      }
      this.f = out;
      if (!split) break;
    }
    return this;
  }
}

/** Accumulates shells for a single rigid node. */
export class Part {
  corners = []; // { p, n, paint, edge }
  stack = new Matrix4();
  /** Longest edge of a lofted face before it is split for baking. */
  tess = 0.17;
  /** Closed shells may be authored with either winding; volume decides. */
  add(shell, matrix = new Matrix4(), { crease = 48, sharpen = true } = {}) {
    const m = this.stack.clone().multiply(matrix);
    const v = shell.v.map((p) => p.clone().applyMatrix4(m));
    let volume = 0;
    for (const { i } of shell.f) volume += v[i[0]].dot(v[i[1]].clone().cross(v[i[2]]));
    const flip = volume < 0;
    const faces = shell.f
      .map((f) => ({ ...f, i: flip ? [f.i[0], f.i[2], f.i[1]] : f.i }))
      .filter((f) => {
        const [a, b, c] = f.i.map((k) => v[k]);
        f.n = b.clone().sub(a).cross(c.clone().sub(a));
        if (f.n.length() < 1e-10) return false;
        f.n.normalize();
        f.mid = a
          .clone()
          .add(b)
          .add(c)
          .multiplyScalar(1 / 3);
        return true;
      });
    const around = v.map(() => []);
    faces.forEach((f) => f.i.forEach((k) => around[k].push(f)));
    const hard = v.map((p, k) => {
      let e = 0;
      for (const f of around[k]) e = Math.max(e, f.edge);
      if (!sharpen) return e * 0.5;
      // Unflagged convex corners wear as well.
      let convex = 0;
      for (const f of around[k])
        for (const g of around[k])
          if (f !== g && f.n.dot(g.n) < 0.86 && g.mid.clone().sub(p).dot(f.n) < -1e-5)
            convex = 0.72;
      return Math.max(e * 0.52, convex);
    });
    const cos = Math.cos((crease * Math.PI) / 180);
    for (const f of faces) {
      for (let c = 0; c < 3; c++) {
        const k = f.i[c];
        const n = V();
        for (const g of around[k]) if (g.n.dot(f.n) > cos) n.addScaledVector(g.n, g.w);
        this.corners.push({
          p: v[k],
          n: n.lengthSq() > 1e-12 ? n.normalize() : f.n,
          paint: f.paint,
          edge: f.edge > 0 ? f.edge : hard[k],
        });
      }
    }
    return this;
  }
  with(matrix, fn) {
    const saved = this.stack;
    this.stack = saved.clone().multiply(matrix);
    fn(this);
    this.stack = saved;
    return this;
  }
  /** Runs twice, mirrored across the YZ plane. */
  pair(fn) {
    fn(1);
    this.with(new Matrix4().makeScale(-1, 1, 1), () => fn(-1));
    return this;
  }

  box(w, h, d, matrix, paint = PAINT.FRAME, bevel = Math.min(w, h, d) * 0.16) {
    return this.loft(
      [
        { z: d / 2, w, h },
        { z: -d / 2, w, h },
      ],
      { matrix, paint, bevel },
    );
  }

  /**
   * Chamfered cross-sections strung along Z. A station is {z,x,y,w,h,c,top,bot}:
   * `top`/`bot` scale the width of the upper/lower edge for wedge profiles.
   */
  loft(
    stations,
    { matrix, paint = PAINT.SHELL, bevel = 0.018, tess = this.tess, trim, belly } = {},
  ) {
    const s = new Shell();
    const ring = ({ z, x = 0, y = 0, w, h, top = 1, bot = 1, waist = 0.5 }, inset = 0) => {
      const a = w / 2 - inset,
        b = h / 2 - inset;
      const c = Math.max(0.0015, Math.min(bevel, a * 0.42, b * 0.42));
      const ty = -b + 2 * b * waist;
      const pts = [];
      // Right side bottom → top, then left side top → bottom. Two-step corners.
      const right = [
        [a * bot - c, -b],
        [a * bot, -b + c],
        [a, ty - Math.min(c, b * 0.2)],
        [a, ty + Math.min(c, b * 0.2)],
        [a * top, b - c],
        [a * top - c, b],
      ];
      for (const [u, v] of right) pts.push(V(x + Math.max(0.001, u), y + v, z));
      for (const [u, v] of [...right].reverse()) pts.push(V(x - Math.max(0.001, u), y + v, z));
      return pts;
    };
    const rows = [];
    const first = stations[0],
      last = stations.at(-1);
    const cap = (st, inner) => {
      const next = inner > 0 ? stations[1] : stations.at(-2);
      const dir = Math.sign(next.z - st.z) || 1;
      const c = Math.min(bevel, st.w * 0.3, st.h * 0.3);
      return [ring(st, c), ring({ ...st, z: st.z + dir * c })];
    };
    const [f0, f1] = cap(first, 1);
    rows.push(f0, f1);
    for (const st of stations.slice(1, -1)) rows.push(ring(st));
    const [l0, l1] = cap(last, -1);
    rows.push(l1, l0);
    const n = rows[0].length;
    rows.forEach((r) => s.v.push(...r));
    for (let r = 0; r + 1 < rows.length; r++) {
      const capRow = r === 0 || r === rows.length - 2;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        const corner = k === 0 || k === 4 || k === 6 || k === 10;
        const under = k === 11 || k === 0 || k === 10;
        const upper = k === 5;
        s.face(
          [r * n + k, r * n + j, (r + 1) * n + j, (r + 1) * n + k],
          under && belly ? belly : upper && trim ? trim : paint,
          capRow || corner ? 1 : 0,
        );
      }
    }
    // The two end caps look opposite ways, so one of them runs backwards.
    s.face([...Array(n).keys()].reverse(), paint);
    s.face(
      [...Array(n).keys()].map((k) => (rows.length - 1) * n + k),
      paint,
    );
    return this.add(s.tessellate(tess), matrix);
  }

  /**
   * Chamfered sheet cut from a 2D outline [[u,v]…], then mapped by
   * `warp(u, v, h)` where h runs through the thickness (outside is +).
   */
  plate(
    outline,
    {
      thick = 0.05,
      bevel = 0.014,
      matrix,
      paint = PAINT.SHELL,
      back = PAINT.FRAME,
      rim,
      warp,
      tess = 0.11,
    } = {},
  ) {
    let pts = outline.map(([x, y]) => new Vector2(x, y));
    if (ShapeUtils.area(pts) < 0) pts = pts.reverse();
    const n = pts.length;
    const inset = pts.map((p, i) => {
      const a = pts[(i + n - 1) % n],
        b = pts[(i + 1) % n];
      const d0 = p.clone().sub(a).normalize(),
        d1 = b.clone().sub(p).normalize();
      const n0 = new Vector2(-d0.y, d0.x),
        n1 = new Vector2(-d1.y, d1.x);
      const m = n0.clone().add(n1);
      const len = Math.min(2.2, 2 / Math.max(0.25, m.lengthSq()));
      return p.clone().addScaledVector(m, bevel * len * 0.5 * 1);
    });
    const s = new Shell();
    const t = thick / 2,
      c = Math.min(bevel, thick * 0.42);
    for (const p of inset) s.v.push(V(p.x, p.y, t));
    for (const p of pts) s.v.push(V(p.x, p.y, t - c));
    for (const p of pts) s.v.push(V(p.x, p.y, -t + c));
    for (const p of inset) s.v.push(V(p.x, p.y, -t));
    const tris = ShapeUtils.triangulateShape(inset, []);
    const area = Math.abs(ShapeUtils.area(inset));
    for (const tri of tris) {
      s.f.push({ i: tri, paint, edge: 0, w: area });
      s.f.push({
        i: [tri[0] + 3 * n, tri[2] + 3 * n, tri[1] + 3 * n],
        paint: back,
        edge: 0,
        w: area,
      });
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      s.face([i + n, j + n, j, i], rim ?? paint, 1);
      s.face([i + 2 * n, j + 2 * n, j + n, i + n], rim ?? paint, 0.6);
      s.face([i + 3 * n, j + 3 * n, j + 2 * n, i + 2 * n], back, 0.4);
    }
    s.tessellate(tess);
    if (warp) s.v = s.v.map((p) => warp(p.x, p.y, p.z));
    return this.add(s, matrix, { sharpen: false });
  }

  /** Revolved [radius, height] profile around local +Y. */
  lathe(profile, { matrix, paint = PAINT.FRAME, segments = 20, tess = 0.3, paints } = {}) {
    const s = new Shell();
    const rows = profile.map(([r, y]) => {
      if (r < 1e-5) {
        s.v.push(V(0, y, 0));
        return [s.v.length - 1];
      }
      const ids = [];
      for (let k = 0; k < segments; k++) {
        const a = (k / segments) * Math.PI * 2;
        s.v.push(V(Math.cos(a) * r, y, Math.sin(a) * r));
        ids.push(s.v.length - 1);
      }
      return ids;
    });
    const tone = (i) => paints?.[i] ?? paint;
    rows.forEach((row, i) => {
      const next = rows[i + 1];
      if (!next) return;
      const step = Math.hypot(profile[i + 1][0] - profile[i][0], profile[i + 1][1] - profile[i][1]);
      const edge = step < 0.02 && segments > 8 ? 0.9 : 0;
      for (let k = 0; k < segments; k++) {
        const j = (k + 1) % segments;
        if (row.length === 1 && next.length > 1) s.face([row[0], next[j], next[k]], tone(i), edge);
        else if (next.length === 1 && row.length > 1)
          s.face([row[k], row[j], next[0]], tone(i), edge);
        else if (row.length > 1) s.face([row[k], row[j], next[j], next[k]], tone(i), edge);
      }
    });
    if (rows[0].length > 1) s.face([...rows[0]].reverse(), tone(0));
    if (rows.at(-1).length > 1) s.face([...rows.at(-1)], tone(rows.length - 2));
    return this.add(s.tessellate(tess), matrix, {
      crease: segments > 10 ? 38 : 24,
      sharpen: segments > 10,
    });
  }

  rod(a, b, r, paint = PAINT.FRAME, { r2 = r, segments = 12, bevel = 0.2 } = {}) {
    const len = a.distanceTo(b),
      c = Math.min(r, r2) * bevel;
    return this.lathe(
      [
        [Math.max(1e-4, r - c), 0],
        [r, c],
        [r2, len - c],
        [Math.max(1e-4, r2 - c), len],
      ],
      { matrix: along(a, b), paint, segments, tess: 0.4 },
    );
  }

  /** Catmull-Rom tube. `r` may be a function of 0…1 for horns and talons. */
  tube(
    points,
    r,
    { paint = PAINT.RUBBER, segments = 8, steps = points.length * 5, flat = 1 } = {},
  ) {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    const s = new Shell();
    const frames = curve.computeFrenetFrames(steps, false);
    const radius = typeof r === 'function' ? r : () => r;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = curve.getPointAt(t),
        rad = Math.max(0.0015, radius(t));
      for (let k = 0; k < segments; k++) {
        const a = (k / segments) * Math.PI * 2;
        s.v.push(
          p
            .clone()
            .addScaledVector(frames.normals[i], Math.cos(a) * rad)
            .addScaledVector(frames.binormals[i], Math.sin(a) * rad * flat),
        );
      }
    }
    for (let i = 0; i < steps; i++)
      for (let k = 0; k < segments; k++) {
        const j = (k + 1) % segments;
        s.face(
          [i * segments + k, i * segments + j, (i + 1) * segments + j, (i + 1) * segments + k],
          paint,
        );
      }
    s.face([...Array(segments).keys()].reverse(), paint);
    s.face(
      [...Array(segments).keys()].map((k) => steps * segments + k),
      paint,
    );
    return this.add(s, undefined, { crease: 70, sharpen: false });
  }

  bolt(p, dir, r = 0.018, paint = PAINT.STEEL) {
    return this.lathe(
      [
        [r, -0.004],
        [r, r * 0.55],
        [r * 0.72, r * 0.8],
        [r * 0.3, r * 0.8],
        [r * 0.26, r * 0.45],
        [0, r * 0.45],
      ],
      { matrix: along(p, p.clone().add(dir)), paint, segments: 6 },
    );
  }

  /** Stacked cooling slats facing local +Z inside a recessed frame. */
  louvres(w, h, count, matrix, { paint = PAINT.FRAME, slat = PAINT.SLATE, glow = false } = {}) {
    this.with(matrix, () => {
      this.box(w, h, 0.05, at(0, 0, -0.035), glow ? PAINT.CORE : PAINT.FRAME, 0.006);
      const t = 0.028;
      this.box(w + t * 2, t, 0.09, at(0, h / 2 + t / 2, 0), paint, 0.008);
      this.box(w + t * 2, t, 0.09, at(0, -h / 2 - t / 2, 0), paint, 0.008);
      this.pair((s) => this.box(t, h, 0.09, at(w / 2 + t / 2, 0, 0), paint, 0.008));
      for (let i = 0; i < count; i++) {
        const y = ((i + 0.5) / count - 0.5) * h;
        this.box(w, (h / count) * 0.62, 0.016, at(0, y, 0.012, -0.62), slat, 0.004);
      }
    });
    return this;
  }
}

// --- Baking --------------------------------------------------------------

class BVH {
  constructor(tris) {
    this.t = tris;
    const n = tris.length / 9;
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++)
        c[i * 3 + k] = (tris[i * 9 + k] + tris[i * 9 + 3 + k] + tris[i * 9 + 6 + k]) / 3;
    this.nodes = [];
    const build = (a, b) => {
      const node = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], a, b, l: -1, r: -1 };
      const id = this.nodes.push(node) - 1;
      for (let i = a; i < b; i++)
        for (let q = 0; q < 9; q++) {
          const v = tris[this.order[i] * 9 + q],
            k = q % 3;
          if (v < node.min[k]) node.min[k] = v;
          if (v > node.max[k]) node.max[k] = v;
        }
      if (b - a > 6) {
        const ext = [0, 1, 2].map((k) => node.max[k] - node.min[k]);
        const k = ext.indexOf(Math.max(...ext));
        const sub = Array.from(this.order.subarray(a, b)).sort(
          (i, j) => c[i * 3 + k] - c[j * 3 + k],
        );
        this.order.set(sub, a);
        const m = (a + b) >> 1;
        node.l = build(a, m);
        node.r = build(m, b);
      }
      return id;
    };
    build(0, n);
    this.stack = new Int32Array(128);
  }
  /** Distance to the closest hit within `max`, or `max`. */
  cast(ox, oy, oz, dx, dy, dz, max) {
    const { t, nodes, stack, order } = this;
    const ix = 1 / (dx || 1e-12),
      iy = 1 / (dy || 1e-12),
      iz = 1 / (dz || 1e-12);
    let best = max,
      sp = 0;
    stack[sp++] = 0;
    while (sp) {
      const n = nodes[stack[--sp]];
      let a = (n.min[0] - ox) * ix,
        b = (n.max[0] - ox) * ix;
      let lo = Math.min(a, b),
        hi = Math.max(a, b);
      a = (n.min[1] - oy) * iy;
      b = (n.max[1] - oy) * iy;
      lo = Math.max(lo, Math.min(a, b));
      hi = Math.min(hi, Math.max(a, b));
      a = (n.min[2] - oz) * iz;
      b = (n.max[2] - oz) * iz;
      lo = Math.max(lo, Math.min(a, b));
      hi = Math.min(hi, Math.max(a, b));
      if (hi < Math.max(lo, 0) || lo > best) continue;
      if (n.l >= 0) {
        stack[sp++] = n.l;
        stack[sp++] = n.r;
        continue;
      }
      for (let i = n.a; i < n.b; i++) {
        const q = order[i] * 9;
        const e1x = t[q + 3] - t[q],
          e1y = t[q + 4] - t[q + 1],
          e1z = t[q + 5] - t[q + 2];
        const e2x = t[q + 6] - t[q],
          e2y = t[q + 7] - t[q + 1],
          e2z = t[q + 8] - t[q + 2];
        const px = dy * e2z - dz * e2y,
          py = dz * e2x - dx * e2z,
          pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const sx = ox - t[q],
          sy = oy - t[q + 1],
          sz = oz - t[q + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y,
          qy = sz * e1x - sx * e1z,
          qz = sx * e1y - sy * e1x;
        const w = (dx * qx + dy * qy + dz * qz) * inv;
        if (w < 0 || u + w > 1) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (d > 1e-4 && d < best) best = d;
      }
    }
    return best;
  }
}

const RAYS = 44;
const directions = Array.from({ length: RAYS }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / RAYS),
    a = i * 2.39996;
  return [Math.cos(a) * r, Math.sin(a) * r, Math.sqrt(1 - r * r)];
});

/** Rest-pose occlusion for every corner of every part. */
export function bakeOcclusion(nodes, reach) {
  const list = nodes.filter((n) => n.part);
  let total = 0;
  for (const n of list) total += n.part.corners.length;
  const tris = new Float32Array(total * 3);
  let o = 0;
  for (const n of list)
    for (const c of n.part.corners) {
      c.wp = c.p.clone().applyMatrix4(n.world);
      c.wn = c.n.clone().transformDirection(n.world);
      c.wp.toArray(tris, o);
      o += 3;
    }
  const bvh = new BVH(tris);
  const cache = new Map();
  for (const n of list)
    for (const c of n.part.corners) {
      const key =
        [c.wp.x, c.wp.y, c.wp.z].map((v) => Math.round(v * 2000)).join() +
        [c.wn.x, c.wn.y, c.wn.z].map((v) => Math.round(v * 12)).join();
      let ao = cache.get(key);
      if (ao === undefined) {
        const N = c.wn;
        const T = (Math.abs(N.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0)).cross(N).normalize();
        const B = N.clone().cross(T);
        const p = c.wp.clone().addScaledVector(N, 0.004);
        let sum = 0;
        for (const [x, y, z] of directions) {
          const d = bvh.cast(
            p.x,
            p.y,
            p.z,
            T.x * x + B.x * y + N.x * z,
            T.y * x + B.y * y + N.y * z,
            T.z * x + B.z * y + N.z * z,
            reach,
          );
          sum += Math.sqrt(d / reach);
        }
        ao = sum / RAYS;
        cache.set(key, ao);
      }
      c.ao = ao;
    }
}

// --- Scene graph and binary glTF ------------------------------------------

export class Rig {
  nodes = [];
  node(name, parent, position = V(), yaw = 0, aim) {
    // `aim` turns the node so its -Z axis points along a direction (hydraulics).
    const turn = aim
      ? new Quaternion().setFromUnitVectors(V(0, 0, -1), aim.clone().normalize())
      : new Quaternion().setFromAxisAngle(V(0, 1, 0), yaw);
    const n = { name, parent, position, turn, children: [], part: null, index: this.nodes.length };
    n.local = new Matrix4().compose(position, turn, V(1, 1, 1));
    n.world = parent ? parent.world.clone().multiply(n.local) : n.local.clone();
    parent?.children.push(n);
    this.nodes.push(n);
    return n;
  }
  part(name, parent, position, yaw, aim) {
    const n = this.node(name, parent, position, yaw, aim);
    n.part = new Part();
    return n;
  }
  /** Uniformly scales node offsets and vertex positions across the whole rig. */
  scale(factor) {
    const scaled = new Set();
    for (const n of this.nodes) {
      n.position.multiplyScalar(factor);
      n.local = new Matrix4().compose(n.position, n.turn, V(1, 1, 1));
      n.world = n.parent ? n.parent.world.clone().multiply(n.local) : n.local.clone();
      if (!n.part) continue;
      for (const c of n.part.corners) {
        if (scaled.has(c.p)) continue;
        scaled.add(c.p);
        c.p.multiplyScalar(factor);
      }
    }
    return this;
  }
}

/**
 * The baked shells are tessellated evenly so occlusion lands somewhere useful.
 * Afterwards every triangle that changes neither shape nor shading goes again.
 */
export function reduce(verts, index, error = 0.0016) {
  const n = verts.length;
  const pos = new Float32Array(n * 3),
    attr = new Float32Array(n * 8);
  verts.forEach((c, i) => {
    c.p.toArray(pos, i * 3);
    const { color } = c.paint;
    attr.set([c.n.x, c.n.y, c.n.z, c.ao, c.edge, color.r, color.g, color.b], i * 8);
  });
  const [out] = MeshoptSimplifier.simplifyWithAttributes(
    new Uint32Array(index),
    pos,
    3,
    attr,
    8,
    [0.02, 0.02, 0.02, 0.035, 0.014, 0.1, 0.1, 0.1],
    null,
    0,
    error,
    ['ErrorAbsolute', 'LockBorder'],
  );
  const ids = new Map(),
    kept = [];
  const packed = Array.from(out, (k) => {
    if (!ids.has(k)) ids.set(k, kept.push(verts[k]) - 1);
    return ids.get(k);
  });
  return { verts: kept, index: packed };
}

export async function writeGLB(rig, { reach = 0.8, error = 0.0016, extras = {} } = {}) {
  await MeshoptSimplifier.ready;
  bakeOcclusion(rig.nodes, reach);
  const chunks = [];
  let size = 0;
  const bufferViews = [],
    accessors = [],
    meshes = [];
  const view = (array, target, byteStride) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const pad = (4 - (size % 4)) % 4;
    chunks.push(Buffer.alloc(pad), bytes);
    size += pad;
    bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, target, byteStride });
    size += bytes.length;
    return bufferViews.length - 1;
  };
  const accessor = (bufferView, componentType, count, type, more = {}) =>
    accessors.push({ bufferView, componentType, count, type, ...more }) - 1;

  let triangles = 0;
  for (const node of rig.nodes) {
    if (!node.part) continue;
    const primitives = [];
    for (const glow of [false, true]) {
      const source = node.part.corners;
      const ids = new Map();
      let verts = [],
        index = [];
      for (let i = 0; i < source.length; i += 3) {
        if (source[i].paint.glow !== glow) continue;
        const tri = [];
        for (let k = 0; k < 3; k++) {
          const c = source[i + k];
          const key = [
            ...[c.p.x, c.p.y, c.p.z].map((v) => Math.round(v * 8192)),
            ...[c.n.x, c.n.y, c.n.z].map((v) => Math.round(v * 60)),
            c.paint.name,
            Math.round(c.edge * 20),
          ].join();
          let id = ids.get(key);
          if (id === undefined) {
            id = verts.push(c) - 1;
            ids.set(key, id);
          }
          tri.push(id);
        }
        if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[2] !== tri[0]) index.push(...tri);
      }
      if (!index.length) continue;
      const reduced = reduce(verts, index, error);
      verts = reduced.verts;
      index = reduced.index;
      triangles += index.length / 3;
      const n = verts.length;
      const pos = new Float32Array(n * 3),
        nor = new Int8Array(n * 4),
        col = new Uint16Array(n * 4),
        mask = new Uint8Array(n * 4);
      const min = [1e9, 1e9, 1e9],
        max = [-1e9, -1e9, -1e9];
      verts.forEach((c, i) => {
        c.p.toArray(pos, i * 3);
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], pos[i * 3 + k]);
          max[k] = Math.max(max[k], pos[i * 3 + k]);
        }
        nor.set(
          [c.n.x, c.n.y, c.n.z].map((v) => Math.round(v * 127)),
          i * 4,
        );
        const { color, rough, metal } = c.paint;
        col.set(
          [color.r, color.g, color.b, 1].map((v) => Math.round(v * 65535)),
          i * 4,
        );
        mask.set(
          [c.ao, c.edge, rough, metal].map((v) => Math.round(Math.min(1, v) * 255)),
          i * 4,
        );
      });
      const wide = n > 65535;
      primitives.push({
        attributes: {
          POSITION: accessor(view(pos, 34962), 5126, n, 'VEC3', { min, max }),
          NORMAL: accessor(view(nor, 34962, 4), 5120, n, 'VEC3', { normalized: true }),
          COLOR_0: accessor(view(col, 34962, 8), 5123, n, 'VEC4', { normalized: true }),
          _MASK: accessor(view(mask, 34962, 4), 5121, n, 'VEC4', { normalized: true }),
        },
        indices: accessor(
          view(wide ? new Uint32Array(index) : new Uint16Array(index), 34963),
          wide ? 5125 : 5123,
          index.length,
          'SCALAR',
        ),
        material: glow ? 1 : 0,
      });
    }
    if (primitives.length) node.mesh = meshes.push({ name: node.name, primitives }) - 1;
  }

  const doc = {
    asset: { version: '2.0', generator: 'Project 86 enemy forge' },
    extensionsUsed: ['KHR_mesh_quantization', 'KHR_materials_emissive_strength'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: rig.nodes.filter((n) => !n.parent).map((n) => n.index) }],
    nodes: rig.nodes.map((n) => {
      const out = { name: n.name };
      if (n.position.lengthSq() > 0) out.translation = n.position.toArray();
      if (Math.abs(n.turn.w) < 1) out.rotation = n.turn.toArray();
      if (n.children.length) out.children = n.children.map((c) => c.index);
      if (n.mesh !== undefined) out.mesh = n.mesh;
      if (!n.parent) out.extras = extras;
      return out;
    }),
    materials: [
      {
        name: 'MAT_Carapace',
        pbrMetallicRoughness: { metallicFactor: 0.45, roughnessFactor: 0.45 },
      },
      {
        name: 'MAT_Lantern',
        pbrMetallicRoughness: {
          baseColorFactor: [0.02, 0.08, 0.08, 1],
          metallicFactor: 0,
          roughnessFactor: 0.2,
        },
        emissiveFactor: [0.2, 1, 0.88],
        extensions: { KHR_materials_emissive_strength: { emissiveStrength: 4 } },
      },
    ],
    meshes,
    accessors,
    bufferViews: bufferViews.map((b) => JSON.parse(JSON.stringify(b))),
    buffers: [{ byteLength: size }],
  };
  const bin = Buffer.concat(chunks);
  let json = Buffer.from(JSON.stringify(doc));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const body = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + json.length + body.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.write('JSON', 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(body.length, 0);
  mid.write('BIN\0', 4);
  return { bytes: Buffer.concat([head, json, mid, body]), triangles };
}
