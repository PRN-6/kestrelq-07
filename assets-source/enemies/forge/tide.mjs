/**
 * The Tide's shared look: blue-grey armour with amber unit markings, a glowing
 * slit visor, boxed girder legs on telescoping struts and round pad feet.
 */
import * as THREE from 'three';
import { PAINT as P, V, at } from './kit.mjs';
import { drum } from './anatomy.mjs';

const rad = (d) => (d * Math.PI) / 180;
const X = Math.PI / 2;

/** Matrix at `a` whose -Z axis points at `b`. */
export function toward(a, b, up = V(0, 1, 0)) {
  const m = new THREE.Matrix4().lookAt(a, b, up);
  return m.setPosition(a);
}

/** Tapered armoured box from `a` to `b`. */
export function beam(part, a, b, w, h, o = {}) {
  const { paint = P.SHELL, trim = P.SLATE, belly = P.FRAME, taper = 0.85, up } = o;
  const len = a.distanceTo(b);
  return part.loft(
    [
      { z: 0, w, h, top: 0.8, bot: 0.86 },
      { z: -len, w: w * taper, h: h * taper, top: 0.8, bot: 0.86 },
    ],
    { matrix: toward(a, b, up), paint, trim, belly, bevel: Math.min(w, h) * 0.14 },
  );
}

/** Glass lens in a steel bezel, looking along local -Z. */
export function lens(part, matrix, r) {
  part.with(matrix, () =>
    part.lathe(
      [
        [r * 1.25, -0.01],
        [r * 1.25, r * 0.35],
        [r, r * 0.5],
        [r * 0.9, r * 0.38],
        [0, r * 0.52],
      ],
      { matrix: at(0, 0, 0, -X), paints: [P.FRAME, P.FRAME, P.FRAME, P.CORE], segments: 14 },
    ),
  );
}

/** Hooded brow with one glowing slit and two lenses under it, facing local -Z. */
export function visor(part, { matrix, w, h, d = h * 0.9, armour = P.SHELL }) {
  part.with(matrix, () => {
    part.loft(
      [
        { z: d * 0.5, w: w * 1.02, h, top: 0.84, bot: 0.92 },
        { z: -d * 0.42, y: h * 0.04, w, h: h * 0.92, top: 0.8, bot: 0.9 },
      ],
      { paint: armour, trim: P.SLATE, belly: P.FRAME, bevel: Math.min(0.03, h * 0.12) },
    );
    part.box(w * 0.88, h * 0.4, 0.04, at(0, -h * 0.02, -d * 0.44), P.FRAME, 0.008);
    part.box(w * 0.78, h * 0.15, 0.03, at(0, -h * 0.02, -d * 0.46 - 0.006), P.CORE, 0.004);
    // The brow overhangs the slit so it reads as a hooded eye.
    part.box(w * 0.96, h * 0.12, d * 0.26, at(0, h * 0.3, -d * 0.5, -0.28), armour, 0.01);
    part.pair(() => lens(part, at(w * 0.33, -h * 0.34, -d * 0.44), h * 0.11));
  });
}

/** Whip antenna rising along +Y from `p`, with an amber tip. */
export function antenna(part, p, height, r = 0.012) {
  part.rod(p, p.clone().add(V(0, height * 0.08, 0)), r * 3.2, P.FRAME, { segments: 10 });
  part.rod(p, p.clone().add(V(0, height, 0)), r, P.STEEL, { r2: r * 0.5, segments: 6 });
  part.lathe(
    [
      [0, 0],
      [r * 1.8, r * 0.6],
      [r * 1.8, r * 2.2],
      [0, r * 3],
    ],
    { matrix: at(p.x, p.y + height, p.z), paint: P.SIGNAL, segments: 8 },
  );
}

/** Bolted hatch lying in local XZ, facing +Y. */
export function hatch(part, matrix, w, d) {
  part.with(matrix, () => {
    part.box(w, 0.035, d, at(0, 0, 0), P.SLATE, 0.01);
    part.box(w * 0.7, 0.02, d * 0.7, at(0, 0.024, 0), P.SHELL, 0.006);
    part.rod(V(-w * 0.36, 0.024, d * 0.5), V(w * 0.36, 0.024, d * 0.5), 0.016, P.FRAME, {
      segments: 8,
    });
    for (const [x, z] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ])
      part.bolt(V(x * w * 0.42, 0.017, z * d * 0.42), V(0, 1, 0), 0.012);
  });
}

/** Amber chevron on a thin plate in local XY, pointing +Y and facing +Z. */
export function chevron(part, matrix, w, h) {
  part.plate(
    [
      [-w / 2, -h / 2],
      [0, h * 0.1],
      [w / 2, -h / 2],
      [w / 2, -h * 0.1],
      [0, h / 2],
      [-w / 2, -h * 0.1],
    ],
    { matrix, thick: 0.014, bevel: 0.003, paint: P.SIGNAL, back: P.SIGNAL, tess: 0.2 },
  );
}

/** Exhaust stack rising along +Y from `p`, with a glowing throat. */
export function stack(part, p, r, h) {
  part.lathe(
    [
      [r * 1.3, 0],
      [r * 1.3, 0.04],
      [r, 0.07],
      [r, h * 0.84],
      [r * 1.14, h * 0.86],
      [r * 1.14, h],
      [r * 0.86, h],
      [r * 0.86, h - 0.03],
      [0, h - 0.03],
    ],
    {
      matrix: at(p.x, p.y, p.z),
      paints: [P.FRAME, P.FRAME, P.NIGHT, P.FRAME, P.FRAME, P.FRAME, P.FRAME, P.CORE],
      segments: 16,
    },
  );
  for (const t of [0.3, 0.55])
    part.rod(V(p.x, p.y + h * t, p.z), V(p.x, p.y + h * t + 0.025, p.z), r * 1.12, P.STEEL, {
      segments: 16,
    });
}

/** Box of launch tubes facing local -Z, loaded with amber-tipped rockets. */
export function launcher(part, { matrix, cols, rows, cell, depth, paint = P.SHELL }) {
  part.with(matrix, () => {
    const w = cols * cell + cell * 0.36,
      h = rows * cell + cell * 0.36;
    part.loft(
      [
        { z: depth / 2, w, h, top: 0.94 },
        { z: -depth / 2, w, h, top: 0.96 },
      ],
      { paint, trim: P.SLATE, belly: P.FRAME, bevel: cell * 0.12 },
    );
    part.box(w * 1.02, h * 1.02, 0.05, at(0, 0, -depth / 2 + 0.06), P.FRAME, 0.01);
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const x = (i - (cols - 1) / 2) * cell,
          y = (j - (rows - 1) / 2) * cell;
        const face = -depth / 2;
        part.rod(V(x, y, face + 0.02), V(x, y, face - 0.03), cell * 0.42, P.FRAME, {
          segments: 12,
        });
        part.rod(V(x, y, face - 0.026), V(x, y, face - 0.032), cell * 0.32, P.RUBBER, {
          segments: 12,
        });
        part.lathe(
          [
            [cell * 0.26, 0],
            [cell * 0.2, cell * 0.16],
            [cell * 0.08, cell * 0.26],
            [0, cell * 0.28],
          ],
          { matrix: at(x, y, face - 0.03, -X), paint: P.SIGNAL, segments: 10 },
        );
      }
    // Stiffening ribs and a stencil band down each side.
    part.pair(() => {
      for (const z of [-0.3, 0.3])
        part.box(0.03, h * 1.04, 0.05, at(w / 2 + 0.01, 0, z * depth), P.FRAME, 0.008);
      part.box(0.012, h * 0.22, depth * 0.4, at(w / 2 + 0.008, h * 0.2, 0), P.SIGNAL, 0.003);
    });
  });
}

/**
 * Articulated strut leg: a boxed thigh girder, a telescoping shin and a round
 * pad foot. Hip, knee and ankle names match what TideRig binds. The pad sole
 * rests exactly on the neutral ground plane.
 */
export function strut(rig, chassis, ride, o) {
  const { id, mount, yaw, femur, tibia, fw, tw, pad } = o;
  const { armour = P.SHELL, accent = P.SIGNAL } = o;
  const base = `Leg_${id}_`;
  const root = rig.node(base + 'Root', chassis, V(...mount), rad(yaw));
  const hip = rig.node(base + 'Hip', root);
  const fv = V(0, femur[0], -femur[1]);
  const clear = Math.max(0.15, pad * 0.5);
  const ground = -(ride + mount[1] + fv.y);
  const tv = V(0, ground + clear, -tibia);
  const knee = rig.node(base + 'Knee', hip, fv);
  const ankle = rig.node(base + 'Foot', knee, tv);

  // --- Thigh girder
  const upper = rig.part(base + 'Upper', hip).part;
  const fa = Math.atan2(fv.y, -fv.z),
    fl = fv.length();
  drum(upper, V(), fw * 0.78, fw * 1.25, { face: armour });
  upper.with(at(0, 0, 0, fa), () => {
    upper.loft(
      [
        { z: -fw * 0.2, w: fw * 0.86, h: fw * 0.8, top: 0.78, bot: 0.9 },
        { z: -fl * 0.42, w: fw, h: fw * 0.98, top: 0.76, bot: 0.86 },
        { z: -fl * 0.78, w: fw * 0.9, h: fw * 0.86, top: 0.76, bot: 0.86 },
        { z: -fl + tw * 0.55, w: fw * 0.72, h: fw * 0.7, top: 0.8, bot: 0.9 },
      ],
      { paint: armour, trim: P.SLATE, belly: P.FRAME, bevel: fw * 0.1 },
    );
    upper.pair(() => {
      upper.box(0.014, fw * 0.4, fl * 0.42, at(fw * 0.5, -fw * 0.06, -fl * 0.5), P.FRAME, 0.004);
      upper.box(0.012, fw * 0.12, fl * 0.3, at(fw * 0.505, fw * 0.24, -fl * 0.46), accent, 0.003);
      for (const t of [0.3, 0.5, 0.7])
        upper.bolt(V(fw * 0.5, -fw * 0.32, -fl * t), V(1, 0, 0), fw * 0.05);
    });
    upper.tube(
      [
        V(fw * 0.2, -fw * 0.44, -fw * 0.1),
        V(fw * 0.26, -fw * 0.62, -fl * 0.45),
        V(fw * 0.14, -fw * 0.42, -fl + tw * 0.45),
      ],
      fw * 0.07,
      { paint: P.RUBBER, segments: 6, steps: 12 },
    );
  });
  drum(upper, fv, tw * 0.98, fw * 1.1, { face: armour });

  // --- Telescoping shin
  const lower = rig.part(base + 'Lower', knee).part;
  const ta = Math.atan2(tv.y, -tv.z),
    tl = tv.length();
  lower.with(at(0, 0, 0, ta), () => {
    lower.loft(
      [
        { z: tw * 0.3, w: tw * 0.9, h: tw * 0.9, top: 0.8, bot: 0.86 },
        { z: -tl * 0.18, w: tw * 1.1, h: tw * 1.12, top: 0.78, bot: 0.86 },
        { z: -tl * 0.54, w: tw * 0.92, h: tw * 0.94, top: 0.8, bot: 0.86 },
        { z: -tl * 0.6, w: tw * 0.8, h: tw * 0.8, top: 0.86, bot: 0.9 },
      ],
      { paint: armour, trim: P.SLATE, belly: P.FRAME, bevel: tw * 0.1 },
    );
    // Outer greave standing proud of the casing, with the unit band across it.
    lower.box(tw * 0.8, 0.032, tl * 0.34, at(0, tw * 0.58, -tl * 0.3), P.SLATE, 0.01);
    lower.box(tw * 0.82, 0.014, tl * 0.05, at(0, tw * 0.6, -tl * 0.42), accent, 0.004);
    lower.lathe(
      [
        [tw * 0.42, 0],
        [tw * 0.46, 0.015],
        [tw * 0.46, tw * 0.22],
        [tw * 0.36, tw * 0.26],
      ],
      { matrix: at(0, 0, -tl * 0.58, -X), paint: P.FRAME, segments: 14 },
    );
    lower.rod(V(0, 0, -tl * 0.6), V(0, 0, -tl + tw * 0.3), tw * 0.24, P.STEEL, { segments: 12 });
    lower.rod(V(0, 0, -tl * 0.78), V(0, 0, -tl * 0.8), tw * 0.27, P.FRAME, { segments: 12 });
    lower.tube(
      [
        V(tw * 0.36, -tw * 0.3, 0),
        V(tw * 0.44, -tw * 0.5, -tl * 0.3),
        V(tw * 0.3, -tw * 0.2, -tl * 0.62),
      ],
      tw * 0.06,
      { paint: P.RUBBER, segments: 6, steps: 10 },
    );
  });

  // --- Pad foot on a gimbal yoke
  const shoe = rig.part(base + 'Shoe', ankle).part;
  drum(shoe, V(), tw * 0.44, tw * 0.94, { studs: 0, face: P.FRAME });
  const R = pad / 2;
  shoe.pair(() =>
    shoe.box(tw * 0.12, clear * 0.62, tw * 0.56, at(tw * 0.53, -clear * 0.26, 0), P.FRAME, 0.01),
  );
  shoe.lathe(
    [
      [0, -clear * 0.42],
      [R * 0.5, -clear * 0.46],
      [R * 0.86, -clear * 0.6],
      [R, -clear * 0.7],
      [R, -clear * 0.78],
      [R * 1.02, -clear * 0.82],
      [R * 1.02, -clear * 0.96],
      [R * 0.96, -clear],
      [0, -clear],
    ],
    {
      paints: [armour, armour, P.SLATE, accent, P.FRAME, P.RUBBER, P.RUBBER, P.RUBBER],
      segments: 22,
    },
  );
  for (const a of [0, 120, 240])
    shoe.with(at(0, 0, 0, 0, rad(a)), () =>
      shoe.box(R * 0.3, clear * 0.3, R * 0.5, at(0, -clear * 0.85, -R * 0.86), P.STEEL, 0.01),
    );
  rig.node(base + 'Contact', ankle, V(0, -clear, 0));

  // --- Lift ram along the top of the thigh: hip lug to a lever above the knee.
  const sp = V(0, fw * 0.86, -fw * 0.1);
  const rp = V(0, tw * 0.86, tw * 0.3);
  upper.rod(V(), sp, fw * 0.16, P.FRAME, { segments: 10 });
  lower.rod(V(), rp, tw * 0.17, P.FRAME, { segments: 10 });
  const line = fv.clone().add(rp).sub(sp);
  const sleeve = rig.node(base + 'Sleeve', hip, sp, 0, line);
  const rod = rig.node(base + 'Rod', knee, rp, 0, line.clone().negate());
  const span = line.length();
  const cyl = rig.part(base + 'Cylinder', sleeve).part;
  cyl.rod(V(0, 0, -0.02), V(0, 0, -span * 0.58), fw * 0.17, P.NIGHT, { segments: 12 });
  cyl.rod(V(0, 0, -span * 0.54), V(0, 0, -span * 0.6), fw * 0.2, P.STEEL, { segments: 12 });
  cyl.rod(V(-fw * 0.2, 0, 0), V(fw * 0.2, 0, 0), fw * 0.12, P.STEEL, { segments: 10 });
  const ram = rig.part(base + 'Piston', rod).part;
  ram.rod(V(), V(0, 0, -span * 0.6), fw * 0.09, P.STEEL, { segments: 10 });
  ram.rod(V(-tw * 0.2, 0, 0), V(tw * 0.2, 0, 0), tw * 0.13, P.FRAME, { segments: 10 });
}
