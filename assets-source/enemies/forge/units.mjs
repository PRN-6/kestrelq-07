/** The seven machines. Ride heights and foot layouts match LegionCatalog. */
import { PAINT as P, Rig, V, at } from './kit.mjs';
import { band, barrel, drum, horn, lantern, leg, mask, socket } from './anatomy.mjs';

const QUARTER = Math.PI / 2;

function start(ride) {
  const rig = new Rig();
  const root = rig.node('Legion_Root');
  const chassis = rig.node('Chassis', root, V(0, ride, 0));
  return { rig, chassis, ride, hull: rig.part('Hull_Main', chassis).part };
}
function weapon(u, yawAt, pitchAt, muzzle) {
  const yaw = u.rig.node('Turret_Yaw', u.chassis, V(...yawAt));
  const pitch = u.rig.node('Turret_Pitch', yaw, V(...pitchAt));
  u.rig.node('Muzzle_Anchor', pitch, V(...muzzle));
  return {
    base: u.rig.part('Turret_Base', yaw).part,
    gun: u.rig.part('Weapon_Assembly', pitch).part,
  };
}
/** Front-to-rear leg pairs: name, x, y, z, yaw toward the left flank, femur, tibia. */
function legs(u, rows, common) {
  for (const [name, x, y, z, yaw, femur, tibia] of rows)
    for (const [side, s] of [
      ['L', 1],
      ['R', -1],
    ]) {
      const mount = [-x * s, y, z];
      leg(u.rig, u.chassis, u.ride, {
        ...common,
        id: name + side,
        mount,
        yaw: yaw * s,
        femur,
        tibia,
      });
      socket(u.hull, mount, common.fw * 0.86);
    }
}
/** Dorsal plates, rear first so each one tucks under the next. */
function carapace(part, rows, common) {
  for (const [z, len, w, h, paint] of rows)
    band(part, {
      ...{ z, len, w, h, paint, studs: 3, keel: paint === P.SLATE ? P.TEAL : P.SLATE },
      ...common,
    });
}

/** 01 — Scout. Wasp-waisted, two tall sensor horns, lantern slung at the tail. */
function ameise() {
  const u = start(1.24),
    h = u.hull;
  h.loft(
    [
      { z: -0.98, y: -0.02, w: 0.36, h: 0.3 },
      { z: -0.5, w: 0.78, h: 0.4 },
      { z: 0.02, w: 0.7, h: 0.36 },
      { z: 0.6, y: 0.02, w: 0.76, h: 0.38 },
      { z: 1.02, y: 0.06, w: 0.42, h: 0.28 },
    ],
    { paint: P.NIGHT, bevel: 0.05, belly: P.FRAME },
  );
  carapace(
    h,
    [
      [0.72, 0.5, 0.3, 0.2, P.SHELL],
      [0.38, 0.48, 0.4, 0.27, P.SHELL],
      [0.02, 0.48, 0.46, 0.33, P.SHELL],
      [-0.36, 0.5, 0.47, 0.34, P.SLATE],
      [-0.76, 0.52, 0.4, 0.29, P.SHELL],
    ],
    { y: 0.02, lift: 0.085, tail: 0.17, nose: 0.1, phi: 1.3 },
  );
  mask(h, { matrix: at(0, 0.05, -1.2, 0.12), s: 1.04, horn: 0.14, jaw: 0.34 });
  lantern(h, { matrix: at(0, 0.02, 1.0, QUARTER - 0.22), r: 0.2, h: 0.46 });
  h.pair(() => {
    horn(
      h,
      [V(0.2, 0.28, -0.5), V(0.28, 0.74, -0.26), V(0.36, 1.24, 0.26), V(0.4, 1.62, 1.0)],
      0.07,
      P.BONE,
      0.42,
    );
    horn(
      h,
      [V(0.25, 0.26, -0.34), V(0.36, 0.56, 0.02), V(0.46, 0.8, 0.5), V(0.54, 0.9, 0.98)],
      0.05,
      P.SLATE,
      0.45,
    );
    h.tube(
      [V(0.3, -0.06, -0.8), V(0.44, -0.2, -0.36), V(0.4, -0.2, 0.2), V(0.28, -0.06, 0.8)],
      0.024,
      { paint: P.COPPER, steps: 14 },
    );
    h.louvres(0.34, 0.12, 4, at(0.39, -0.02, 0.28, 0, QUARTER), { glow: true });
  });
  h.loft(
    [
      { z: -0.7, y: -0.28, w: 0.3, h: 0.16 },
      { z: 0.5, y: -0.26, w: 0.36, h: 0.2 },
    ],
    { paint: P.FRAME, bevel: 0.03 },
  );
  const { base, gun } = weapon(u, [0, 0.24, -0.38], [0, 0.02, -0.08], [0, -0.02, -1.54]);
  base.lathe(
    [
      [0.15, -0.04],
      [0.2, 0],
      [0.2, 0.05],
      [0.14, 0.08],
    ],
    { paint: P.FRAME, segments: 16 },
  );
  gun.pair(() => {
    gun.loft(
      [
        { z: 0.2, w: 0.1, h: 0.12 },
        { z: -0.2, w: 0.14, h: 0.17 },
        { z: -0.62, w: 0.1, h: 0.12 },
      ],
      { matrix: at(0.5, -0.04, 0), paint: P.SHELL, trim: P.BONE, bevel: 0.02 },
    );
    barrel(gun, { len: 0.92, r: 0.027, matrix: at(0.5, -0.04, -0.56), brake: false });
    gun.rod(V(0.1, 0.02, 0), V(0.5, -0.04, 0), 0.045, P.FRAME);
  });
  legs(
    u,
    [
      ['F', 0.5, -0.04, -0.6, 40, [0.46, 0.92], 0.7],
      ['M', 0.54, -0.02, 0.04, 88, [0.52, 0.98], 0.76],
      ['R', 0.5, 0.0, 0.64, 132, [0.48, 0.96], 0.74],
    ],
    { fw: 0.2, tw: 0.15, foot: [0.4, 0.17], spur: 0.34 },
  );
  return u;
}

/** 02 — Dragoon. Low hunting wedge with a pair of folding scythes. */
function grauwolf() {
  const u = start(1.32),
    h = u.hull;
  h.loft(
    [
      { z: -1.26, y: -0.08, w: 0.6, h: 0.3 },
      { z: -0.7, y: -0.02, w: 1.14, h: 0.46 },
      { z: 0.1, w: 1.22, h: 0.5 },
      { z: 0.86, y: 0.04, w: 1.0, h: 0.46 },
      { z: 1.3, y: 0.08, w: 0.6, h: 0.32 },
    ],
    { paint: P.NIGHT, bevel: 0.07, belly: P.FRAME },
  );
  carapace(
    h,
    [
      [0.92, 0.6, 0.44, 0.28, P.SLATE],
      [0.46, 0.64, 0.58, 0.36, P.SHELL],
      [-0.04, 0.64, 0.66, 0.4, P.SHELL],
      [-0.56, 0.66, 0.64, 0.38, P.SHELL],
      [-1.1, 0.68, 0.5, 0.3, P.SLATE],
    ],
    { y: 0.02, lift: 0.1, tail: 0.2, nose: 0.14, phi: 1.3, thick: 0.055 },
  );
  mask(h, { matrix: at(0, -0.02, -1.5, 0.3), s: 1.3, horn: 0.1, jaw: 0.26 });
  h.pair(() => {
    h.plate(
      [
        [0.0, 0.1],
        [0.46, 0.16],
        [0.82, 0.02],
        [0.62, -0.2],
        [0.1, -0.16],
      ],
      { matrix: at(0.58, -0.04, -1.28, 0, -1.2, 0), thick: 0.06, paint: P.SHELL, back: P.SHELL },
    );
    h.louvres(0.5, 0.18, 5, at(0.61, 0.04, 0.36, 0, QUARTER), { glow: true });
    h.tube(
      [V(0.48, -0.1, -0.9), V(0.66, -0.26, -0.3), V(0.64, -0.24, 0.4), V(0.42, -0.06, 1.04)],
      0.032,
      { paint: P.COPPER, steps: 14 },
    );
    // Scythe arm: shoulder, boom, blade.
    const a = V(0.5, 0.18, -0.92),
      b = V(0.74, 0.92, -1.2);
    drum(h, a, 0.15, 0.2);
    h.rod(a, b, 0.07, P.FRAME);
    h.loft(
      [
        { z: 0.06, w: 0.16, h: 0.14 },
        { z: -0.36, w: 0.2, h: 0.2 },
        { z: -0.74, w: 0.13, h: 0.13 },
      ],
      {
        matrix: at(a.x, a.y, a.z, Math.atan2(b.y - a.y, a.z - b.z), -0.42),
        paint: P.SHELL,
        trim: P.BONE,
        bevel: 0.03,
      },
    );
    drum(h, b, 0.115, 0.17);
    h.plate(
      [
        [0, 0.07],
        [0.5, 0.17],
        [1.05, 0.06],
        [1.52, -0.3],
        [1.0, -0.06],
        [0.5, -0.02],
        [0, -0.08],
      ],
      {
        thick: 0.05,
        bevel: 0.02,
        paint: P.BONE,
        back: P.BONE,
        rim: P.STEEL,
        tess: 0.1,
        warp: (s, v, d) => V(b.x + d - s * 0.1, b.y + v - s * 0.02, b.z - s),
      },
    );
    h.rod(V(b.x + 0.04, b.y - 0.02, b.z), V(b.x - 0.04, b.y - 0.06, b.z - 0.7), 0.026, P.STEEL);
  });
  lantern(h, { matrix: at(0, 0.18, 1.18, QUARTER - 0.4), r: 0.25, h: 0.5, ribs: 8 });
  const { base, gun } = weapon(u, [0, 0.42, 0.22], [0, 0.3, 0], [0, 0.08, -0.72]);
  base.lathe(
    [
      [0.3, -0.06],
      [0.36, 0],
      [0.36, 0.06],
      [0.28, 0.1],
      [0, 0.1],
    ],
    { paint: P.FRAME, segments: 22 },
  );
  base.pair(() =>
    base.plate(
      [
        [-0.2, 0.04],
        [-0.1, 0.42],
        [0.1, 0.42],
        [0.24, 0.04],
      ],
      { thick: 0.07, matrix: at(0.35, 0, 0, 0, QUARTER), paint: P.SLATE, back: P.SLATE },
    ),
  );
  // Honeycomb rocket hive under a bone hood.
  gun.loft(
    [
      { z: 0.48, y: 0.06, w: 0.5, h: 0.34 },
      { z: 0.1, y: 0.08, w: 0.6, h: 0.44 },
      { z: -0.56, y: 0.08, w: 0.58, h: 0.42 },
    ],
    { paint: P.SHELL, trim: P.SLATE, bevel: 0.07 },
  );
  band(gun, {
    z: -0.42,
    len: 0.72,
    w: 0.32,
    h: 0.17,
    y: 0.16,
    phi: 1.1,
    nose: 0.06,
    tail: 0.1,
    paint: P.BONE,
    thick: 0.04,
  });
  for (let r = -1; r <= 1; r++)
    for (let c = 0; c < (r ? 3 : 4); c++) {
      const x = (c - (r ? 1 : 1.5)) * 0.128,
        y = 0.08 + r * 0.112;
      gun.lathe(
        [
          [0.034, 0],
          [0.056, 0],
          [0.056, 0.05],
          [0.044, 0.05],
          [0.04, -0.02],
          [0, -0.02],
        ],
        {
          matrix: at(x, y, -0.55, -QUARTER),
          paints: [P.STEEL, P.FRAME, P.STEEL, P.RUBBER, P.COPPER],
          segments: 12,
        },
      );
    }
  legs(
    u,
    [
      ['F', 0.66, -0.04, -0.62, 42, [0.56, 1.0], 0.76],
      ['M', 0.72, -0.02, 0.1, 92, [0.6, 1.04], 0.8],
      ['R', 0.6, 0.02, 0.8, 136, [0.56, 1.02], 0.78],
    ],
    { fw: 0.25, tw: 0.185, foot: [0.46, 0.2], spur: 0.4 },
  );
  return u;
}

/** 03 — Walking mine. A hunched porter carrying its own bomb. */
function mine() {
  const u = start(0.96),
    h = u.hull;
  h.loft(
    [
      { z: 0.14, w: 0.3, h: 0.2 },
      { z: -0.14, w: 0.34, h: 0.22 },
    ],
    { paint: P.NIGHT, bevel: 0.04 },
  );
  h.rod(V(0, 0.06, 0.02), V(0, 0.54, -0.06), 0.075, P.FRAME);
  h.loft(
    [
      { z: 0.14, y: 0.36, w: 0.4, h: 0.4, bot: 0.66 },
      { z: -0.04, y: 0.37, w: 0.5, h: 0.46, bot: 0.6 },
      { z: -0.2, y: 0.38, w: 0.34, h: 0.34, bot: 0.6 },
    ],
    { paint: P.NIGHT, bevel: 0.05 },
  );
  for (let i = 0; i < 3; i++)
    band(h, {
      z: 0,
      len: 0.17,
      w: 0.27 - i * 0.026,
      h: 0.2,
      phi: 1.3,
      nose: 0.02,
      tail: 0.04,
      lift: 0.02,
      thick: 0.026,
      bevel: 0.008,
      paint: i ? P.SHELL : P.SLATE,
      matrix: at(0, 0.39 - i * 0.14, -0.08, -QUARTER + 0.12),
      sink: 0.02,
      tess: 0.06,
    });
  // The payload: an oversized lantern in a spiked cradle.
  lantern(h, { matrix: at(0, 0.16, 0.36, -0.12), r: 0.25, h: 0.52, ribs: 8 });
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * (0.16 + i * 0.17),
      c = Math.cos(a),
      s = Math.sin(a);
    horn(
      h,
      [
        V(c * 0.24, 0.42, 0.4 + s * 0.2),
        V(c * 0.38, 0.5, 0.42 + s * 0.36),
        V(c * 0.46, 0.66, 0.44 + s * 0.46),
      ],
      0.032,
      P.STEEL,
      0.9,
    );
  }
  h.box(0.42, 0.05, 0.36, at(0, 0.12, 0.22), P.FRAME, 0.014);
  h.pair(() => {
    const a = V(0.29, 0.48, -0.06),
      b = V(0.45, 0.2, -0.2),
      c = V(0.34, 0.04, -0.62);
    drum(h, a, 0.078, 0.1, { studs: 5 });
    band(h, {
      z: -0.12,
      len: 0.24,
      w: 0.12,
      h: 0.1,
      phi: 1.3,
      nose: 0.02,
      tail: 0.04,
      thick: 0.024,
      bevel: 0.008,
      matrix: at(0.33, 0.47, -0.05, 0, 0, -0.5),
      tess: 0.06,
    });
    h.rod(a, b, 0.036, P.FRAME);
    drum(h, b, 0.05, 0.075, { studs: 0 });
    h.rod(b, c, 0.032, P.STEEL, { r2: 0.022 });
    for (const [x, y] of [
      [0.05, 0.04],
      [0, -0.05],
      [-0.05, 0.03],
    ])
      horn(
        h,
        [c, V(c.x + x, c.y + y, c.z - 0.14), V(c.x + x * 0.5, c.y + y - 0.05, c.z - 0.32)],
        0.018,
        P.BONE,
        0.7,
      );
    h.tube([V(0.12, 0.2, 0.2), V(0.26, 0.28, 0.08), V(0.2, 0.42, -0.06)], 0.015, {
      paint: P.COPPER,
      steps: 8,
    });
  });
  const { base, gun } = weapon(u, [0, 0.64, -0.12], [0, 0.05, -0.03], [0, 0.08, -0.24]);
  base.lathe(
    [
      [0.09, -0.06],
      [0.1, 0],
      [0.085, 0.03],
      [0, 0.03],
    ],
    { paint: P.FRAME, segments: 14 },
  );
  mask(gun, { matrix: at(0, 0.08, -0.16, 0.12), s: 0.5, horn: 0.16, jaw: 0.34 });
  gun.loft(
    [
      { z: 0.12, y: 0.09, w: 0.14, h: 0.14 },
      { z: -0.12, y: 0.08, w: 0.24, h: 0.22 },
    ],
    { paint: P.NIGHT, bevel: 0.04 },
  );
  band(gun, {
    z: -0.12,
    len: 0.26,
    w: 0.14,
    h: 0.12,
    y: 0.1,
    phi: 1.2,
    nose: 0.02,
    tail: 0.08,
    lift: 0.05,
    thick: 0.024,
    bevel: 0.008,
    tess: 0.06,
  });
  legs(u, [['F', 0.2, -0.04, -0.02, 8, [-0.24, 0.26], -0.12]], {
    fw: 0.125,
    tw: 0.092,
    foot: [0.25, 0.12],
    spur: 0.1,
    piston: false,
  });
  return u;
}

/** 04 — Tank. A broad crab shell with the gun slung low between the plates. */
function lowe() {
  const u = start(1.28),
    h = u.hull;
  h.loft(
    [
      { z: -1.56, y: -0.08, w: 1.3, h: 0.36 },
      { z: -0.96, y: -0.02, w: 2.0, h: 0.54 },
      { z: 0.3, w: 2.12, h: 0.58 },
      { z: 1.2, y: 0.02, w: 1.86, h: 0.54 },
      { z: 1.62, y: 0.06, w: 1.2, h: 0.38 },
    ],
    { paint: P.NIGHT, bevel: 0.09, belly: P.FRAME, tess: 0.2 },
  );
  h.loft(
    [
      { z: -1.1, y: -0.34, w: 1.1, h: 0.2 },
      { z: 1.2, y: -0.32, w: 1.2, h: 0.22 },
    ],
    { paint: P.FRAME, bevel: 0.04 },
  );
  h.pair(() => {
    // Skirts shingle along each flank above the legs.
    for (let i = 0; i < 4; i++)
      h.plate(
        [
          [-0.42, 0.2],
          [0.4, 0.22],
          [0.46, -0.06],
          [0.2, -0.22],
          [-0.16, -0.24],
          [-0.42, -0.08],
        ],
        {
          matrix: at(1.08 - (i % 3 ? 0 : 0.07), 0.17, -1.08 + i * 0.72, 0, QUARTER).multiply(
            at(0, 0, 0, -0.42, 0.06),
          ),
          thick: 0.07,
          bevel: 0.02,
          paint: i % 2 ? P.SHELL : P.SLATE,
        },
      );
    h.louvres(0.62, 0.2, 6, at(0.52, 0.16, 1.5, -0.2, 0.22), { glow: true });
    h.tube(
      [V(0.9, -0.2, -1.1), V(1.06, -0.3, -0.3), V(1.06, -0.3, 0.5), V(0.84, -0.16, 1.3)],
      0.04,
      { paint: P.COPPER, steps: 14 },
    );
    h.plate(
      [
        [0, 0.14],
        [0.5, 0.2],
        [0.94, 0.02],
        [0.7, -0.2],
        [0.06, -0.18],
      ],
      {
        matrix: at(0.4, -0.02, -1.82, 0, -0.7),
        thick: 0.08,
        bevel: 0.022,
        paint: P.SHELL,
        back: P.SHELL,
      },
    );
  });
  mask(h, { matrix: at(0, -0.08, -1.78, 0.24), s: 1.42, horn: 0.04, jaw: 0.22 });
  for (const s of [-1, 1])
    lantern(h, { matrix: at(s * 0.3, 0.12, 1.5, QUARTER - 0.35), r: 0.19, h: 0.36 });
  const { base, gun } = weapon(u, [0, 0.36, 0.02], [0, 0.28, -0.74], [0, 0, -3.5]);
  base.lathe(
    [
      [0.74, -0.08],
      [0.84, -0.04],
      [0.84, 0.05],
      [0.7, 0.08],
      [0, 0.08],
    ],
    { paint: P.FRAME, segments: 32 },
  );
  base.loft(
    [
      { z: -0.78, y: 0.27, w: 0.92, h: 0.36, top: 0.7 },
      { z: -0.1, y: 0.3, w: 1.5, h: 0.46, top: 0.7 },
      { z: 0.8, y: 0.3, w: 1.36, h: 0.42, top: 0.7 },
      { z: 1.12, y: 0.3, w: 0.8, h: 0.3, top: 0.7 },
    ],
    { paint: P.NIGHT, bevel: 0.07 },
  );
  carapace(
    base,
    [
      [0.62, 0.7, 0.6, 0.28, P.SLATE],
      [0.1, 0.74, 0.74, 0.35, P.SHELL],
      [-0.48, 0.76, 0.76, 0.35, P.SHELL],
    ],
    { y: 0.24, lift: 0.1, tail: 0.22, nose: 0.16, phi: 1.26, thick: 0.07, bevel: 0.02 },
  );
  base.pair(() => {
    base.plate(
      [
        [0, 0],
        [0.34, 0.13],
        [0.86, 0.1],
        [0.98, -0.12],
        [0.4, -0.2],
        [0.04, -0.16],
      ],
      {
        matrix: at(0.4, 0.3, -0.86, 0, -0.88, 0.1),
        thick: 0.09,
        bevel: 0.026,
        paint: P.BONE,
        back: P.BONE,
      },
    );
    horn(base, [V(0.46, 0.5, 0.5), V(0.58, 0.76, 0.76), V(0.62, 1.06, 1.24)], 0.045, P.BONE, 0.5);
    base.rod(V(0.36, 0.5, 0.3), V(0.36, 1.3, 0.46), 0.011, P.FRAME, { segments: 6 });
  });
  base.lathe(
    [
      [0.15, 0],
      [0.17, 0.02],
      [0.17, 0.08],
      [0.12, 0.12],
      [0, 0.12],
    ],
    { matrix: at(0.26, 0.63, 0.06, 0.06), paint: P.SLATE, segments: 16 },
  );
  gun.loft(
    [
      { z: 0.26, w: 0.44, h: 0.3 },
      { z: -0.16, w: 0.5, h: 0.36 },
      { z: -0.44, w: 0.32, h: 0.26 },
    ],
    { paint: P.SHELL, trim: P.BONE, bevel: 0.05 },
  );
  barrel(gun, { len: 2.9, r: 0.078, matrix: at(0, 0, -0.34) });
  gun.rod(V(0.2, 0.06, -0.1), V(0.2, 0.06, -0.72), 0.034, P.FRAME);
  legs(
    u,
    [
      ['F', 0.98, -0.04, -1.1, 34, [0.42, 1.08], 0.78],
      ['M', 1.08, -0.04, -0.38, 72, [0.46, 1.12], 0.84],
      ['N', 1.08, -0.04, 0.36, 106, [0.46, 1.12], 0.84],
      ['R', 0.96, -0.04, 1.08, 142, [0.42, 1.08], 0.78],
    ],
    { fw: 0.3, tw: 0.22, foot: [0.52, 0.25], spur: 0.36 },
  );
  return u;
}

/** 05 — Heavy. Cathedral-backed siege walker: twin guns and a lit furnace spine. */
function dinosauria() {
  const u = start(1.54),
    h = u.hull;
  h.loft(
    [
      { z: -1.96, y: -0.1, w: 1.5, h: 0.5 },
      { z: -1.2, y: -0.02, w: 2.46, h: 0.7 },
      { z: 0.3, y: 0.02, w: 2.6, h: 0.78 },
      { z: 1.5, y: 0.06, w: 2.3, h: 0.72 },
      { z: 2.05, y: 0.1, w: 1.5, h: 0.5 },
    ],
    { paint: P.NIGHT, bevel: 0.11, belly: P.FRAME, tess: 0.24 },
  );
  h.loft(
    [
      { z: -1.5, y: -0.44, w: 1.4, h: 0.26 },
      { z: 1.6, y: -0.42, w: 1.5, h: 0.28 },
    ],
    { paint: P.FRAME, bevel: 0.05 },
  );
  h.pair(() => {
    for (let i = 0; i < 5; i++)
      h.plate(
        [
          [-0.44, 0.28],
          [0.42, 0.32],
          [0.5, -0.06],
          [0.22, -0.32],
          [-0.18, -0.34],
          [-0.44, -0.1],
        ],
        {
          matrix: at(1.33 - (i % 4 ? 0 : 0.12), 0.24, -1.4 + i * 0.72, 0, QUARTER).multiply(
            at(0, 0, 0, -0.36, 0.06),
          ),
          thick: 0.1,
          bevel: 0.028,
          paint: i % 2 ? P.SHELL : P.SLATE,
        },
      );
    h.plate(
      [
        [0, 0.2],
        [0.6, 0.28],
        [1.18, 0.04],
        [0.9, -0.26],
        [0.08, -0.24],
      ],
      {
        matrix: at(0.52, 0, -2.3, 0, -0.72),
        thick: 0.11,
        bevel: 0.03,
        paint: P.SHELL,
        back: P.SHELL,
      },
    );
    h.louvres(0.7, 0.28, 6, at(0.62, 0.2, 1.94, -0.2, 0.26), { glow: true });
    h.tube([V(1.1, -0.28, -1.4), V(1.3, -0.4, -0.4), V(1.3, -0.4, 0.6), V(1.04, -0.2, 1.7)], 0.05, {
      paint: P.COPPER,
      steps: 14,
    });
  });
  mask(h, { matrix: at(0, -0.02, -2.2, 0.26), s: 1.9, horn: 0.1, jaw: 0.26 });
  const { base, gun } = weapon(u, [0, 0.5, 0.06], [0, 0.5, -0.92], [0, 0, -4.1]);
  base.lathe(
    [
      [0.94, -0.1],
      [1.06, -0.05],
      [1.06, 0.07],
      [0.9, 0.11],
      [0, 0.11],
    ],
    { paint: P.FRAME, segments: 36 },
  );
  base.loft(
    [
      { z: -1.0, y: 0.46, w: 1.2, h: 0.62, top: 0.74 },
      { z: -0.2, y: 0.5, w: 1.8, h: 0.74, top: 0.72 },
      { z: 0.9, y: 0.5, w: 1.7, h: 0.72, top: 0.7 },
      { z: 1.4, y: 0.48, w: 1.1, h: 0.5, top: 0.7 },
    ],
    { paint: P.NIGHT, bevel: 0.09, tess: 0.2 },
  );
  carapace(
    base,
    [
      [0.86, 0.8, 0.72, 0.46, P.SLATE],
      [0.3, 0.84, 0.88, 0.56, P.SHELL],
      [-0.3, 0.84, 0.95, 0.58, P.SHELL],
      [-0.92, 0.84, 0.86, 0.5, P.SLATE],
    ],
    { y: 0.4, lift: 0.16, tail: 0.3, nose: 0.2, thick: 0.095, bevel: 0.026, tess: 0.13 },
  );
  // Furnace spine: a row of lanterns under arched ribs.
  for (let i = 0; i < 3; i++)
    lantern(base, {
      matrix: at(0, 1.04 + i * 0.05, -0.16 + i * 0.52, -0.16),
      r: 0.2,
      h: 0.36 + i * 0.07,
    });
  base.pair(() => {
    for (let i = 0; i < 3; i++)
      horn(
        base,
        [
          V(0.46, 0.86, -0.1 + i * 0.5),
          V(0.62, 1.36, 0.06 + i * 0.52),
          V(0.4, 1.78 + i * 0.1, 0.46 + i * 0.56),
          V(0.16, 1.9 + i * 0.16, 0.92 + i * 0.6),
        ],
        0.1,
        P.BONE,
        0.46,
      );
    base.plate(
      [
        [0, 0.06],
        [0.5, 0.26],
        [1.16, 0.2],
        [1.3, -0.16],
        [0.6, -0.34],
        [0.06, -0.26],
      ],
      {
        matrix: at(0.5, 0.5, -1.08, 0, -0.92, 0.08),
        thick: 0.12,
        bevel: 0.034,
        paint: P.BONE,
        back: P.BONE,
      },
    );
    base.rod(V(0.7, 0.7, 0.9), V(0.74, 2.0, 1.1), 0.014, P.FRAME, { segments: 6 });
  });
  gun.loft(
    [
      { z: 0.34, w: 0.96, h: 0.4 },
      { z: -0.2, w: 1.06, h: 0.48 },
      { z: -0.56, w: 0.78, h: 0.36 },
    ],
    { paint: P.SHELL, trim: P.BONE, bevel: 0.07 },
  );
  gun.pair(() => barrel(gun, { len: 3.45, r: 0.094, matrix: at(0.25, 0, -0.42) }));
  gun.box(0.14, 0.12, 1.1, at(0, -0.02, -0.9), P.FRAME, 0.03);
  legs(
    u,
    [
      ['F', 1.18, -0.06, -1.38, 34, [0.52, 1.28], 0.9],
      ['M', 1.3, -0.06, -0.48, 72, [0.56, 1.32], 0.96],
      ['N', 1.3, -0.06, 0.46, 106, [0.56, 1.32], 0.96],
      ['R', 1.16, -0.06, 1.36, 142, [0.52, 1.28], 0.9],
    ],
    { fw: 0.39, tw: 0.285, foot: [0.64, 0.32], spur: 0.5 },
  );
  const DINOSAURIA_SCALE = 2.2;
  u.rig.scale(DINOSAURIA_SCALE);
  return { ...u, ride: u.ride * DINOSAURIA_SCALE };
}

/** 06 — Artillery. An armoured tail arches over the back and carries the rail gun. */
function skorpion() {
  const u = start(1.15),
    h = u.hull;
  h.loft(
    [
      { z: -1.12, y: -0.04, w: 0.62, h: 0.34 },
      { z: -0.6, w: 1.08, h: 0.46 },
      { z: 0.3, y: 0.02, w: 1.1, h: 0.5 },
      { z: 1.0, y: 0.06, w: 0.8, h: 0.44 },
      { z: 1.4, y: 0.1, w: 0.46, h: 0.32 },
    ],
    { paint: P.NIGHT, bevel: 0.07, belly: P.FRAME },
  );
  carapace(
    h,
    [
      [0.86, 0.6, 0.42, 0.3, P.SLATE],
      [0.42, 0.6, 0.54, 0.36, P.SHELL],
      [-0.04, 0.6, 0.58, 0.37, P.SHELL],
      [-0.52, 0.62, 0.55, 0.34, P.SLATE],
      [-1.0, 0.62, 0.42, 0.27, P.SHELL],
    ],
    { y: 0.02, lift: 0.08, tail: 0.18, nose: 0.12, phi: 1.3, thick: 0.055 },
  );
  mask(h, { matrix: at(0, 0, -1.34, 0.16), s: 1.12, horn: 0.06, jaw: 0.3 });
  h.pair(() => {
    // Pincers double as recoil spades.
    const a = V(0.42, -0.02, -0.98),
      b = V(0.86, 0.12, -1.5);
    drum(h, a, 0.12, 0.16);
    h.rod(a, b, 0.07, P.FRAME);
    h.loft(
      [
        { z: 0.02, w: 0.16, h: 0.14 },
        { z: -0.36, w: 0.2, h: 0.2 },
        { z: -0.62, w: 0.14, h: 0.14 },
      ],
      { matrix: at(a.x, a.y, a.z, 0.2, -0.7), paint: P.SHELL, trim: P.BONE, bevel: 0.03 },
    );
    drum(h, b, 0.1, 0.15);
    for (const s of [-1, 1]) {
      const paint = s > 0 ? P.BONE : P.SLATE;
      h.plate(
        [
          [0, 0.02],
          [0.2, 0.16 * s],
          [0.52, 0.17 * s],
          [0.84, 0.0],
          [0.5, 0.06 * s],
          [0.2, 0.04 * s],
          [0, -0.05 * s],
        ],
        {
          thick: 0.08,
          bevel: 0.022,
          paint,
          back: paint,
          matrix: at(b.x, b.y, b.z, -0.1, QUARTER + 0.25),
        },
      );
    }
    h.louvres(0.42, 0.15, 5, at(0.54, 0.04, 0.4, 0, QUARTER), { glow: true });
  });
  const { base, gun } = weapon(u, [0, 0.3, 0.2], [0, 1.24, 0.42], [0, 0.04, -3.6]);
  base.lathe(
    [
      [0.34, -0.06],
      [0.42, 0],
      [0.42, 0.07],
      [0.32, 0.11],
      [0, 0.11],
    ],
    { paint: P.FRAME, segments: 22 },
  );
  // Tail segments climb back and over, each with its own scale.
  const spine = [
    V(0, 0.04, 0.22),
    V(0, 0.18, 0.78),
    V(0, 0.52, 1.14),
    V(0, 0.94, 1.16),
    V(0, 1.2, 0.84),
    V(0, 1.26, 0.46),
  ];
  base.tube(spine, 0.12, { paint: P.FRAME, segments: 10, steps: 18 });
  for (let i = 0; i + 1 < spine.length; i++) {
    const a = spine[i],
      d = spine[i + 1].clone().sub(a),
      len = d.length(),
      slim = i * 0.02;
    base.with(at(a.x, a.y, a.z, Math.atan2(-d.y, d.z)), () => {
      base.loft(
        [
          { z: 0.02, w: 0.36 - slim, h: 0.28 },
          { z: len * 0.5, w: 0.42 - slim, h: 0.34 },
          { z: len * 0.96, w: 0.34 - slim, h: 0.27 },
        ],
        { paint: P.NIGHT, bevel: 0.05 },
      );
      band(base, {
        z: -0.04,
        len: len * 1.12,
        w: 0.27 - i * 0.012,
        h: 0.24,
        y: 0.02,
        phi: 1.4,
        nose: 0.05,
        tail: 0.13,
        thick: 0.045,
        paint: i % 2 ? P.BONE : P.SHELL,
      });
    });
  }
  base.pair(() =>
    base.tube(
      [V(0.16, 0.06, 0.4), V(0.26, 0.3, 1.0), V(0.26, 0.86, 1.32), V(0.2, 1.22, 0.86)],
      0.026,
      { paint: P.COPPER, steps: 16 },
    ),
  );
  drum(gun, V(), 0.2, 0.44);
  gun.loft(
    [
      { z: 0.56, y: 0.04, w: 0.3, h: 0.3 },
      { z: 0.1, y: 0.05, w: 0.44, h: 0.42 },
      { z: -0.5, y: 0.04, w: 0.36, h: 0.36 },
      { z: -0.84, y: 0.04, w: 0.22, h: 0.26 },
    ],
    { paint: P.SHELL, trim: P.SLATE, bevel: 0.05 },
  );
  lantern(gun, { matrix: at(0, 0.05, 0.5, QUARTER), r: 0.18, h: 0.38 });
  // Split rails with a lit seam between them.
  for (const s of [-1, 1])
    gun.loft(
      [
        { z: -0.7, y: 0.04 + s * 0.12, w: 0.17, h: 0.13 },
        { z: -2.2, y: 0.04 + s * 0.1, w: 0.13, h: 0.11 },
        { z: -3.5, y: 0.04 + s * 0.078, w: 0.08, h: 0.07 },
      ],
      {
        paint: s > 0 ? P.SHELL : P.NIGHT,
        trim: s > 0 ? P.BONE : undefined,
        bevel: 0.02,
        tess: 0.3,
      },
    );
  for (let i = 0; i < 7; i++)
    gun.box(
      0.2 - i * 0.013,
      0.34 - i * 0.022,
      0.07,
      at(0, 0.04, -0.92 - i * 0.38),
      i % 2 ? P.STEEL : P.FRAME,
      0.016,
    );
  gun.box(0.03, 0.05, 2.5, at(0, 0.04, -1.95), P.CORE, 0.006);
  legs(
    u,
    [
      ['F', 0.5, -0.02, -0.66, 48, [0.44, 1.26], 0.94],
      ['R', 0.5, -0.02, 0.76, 134, [0.44, 1.26], 0.94],
    ],
    { fw: 0.26, tw: 0.185, foot: [0.5, 0.21], spur: 0.38 },
  );
  return u;
}

/** 07 — Hunter. Slim, with a fan of chain blades folded like wings. */
function phonix() {
  const u = start(1.2),
    h = u.hull;
  h.loft(
    [
      { z: -1.1, y: -0.02, w: 0.34, h: 0.26 },
      { z: -0.6, w: 0.74, h: 0.4 },
      { z: 0, w: 0.62, h: 0.36 },
      { z: 0.6, y: 0.02, w: 0.7, h: 0.38 },
      { z: 1.1, y: 0.08, w: 0.32, h: 0.24 },
    ],
    { paint: P.NIGHT, bevel: 0.05, belly: P.FRAME },
  );
  carapace(
    h,
    [
      [0.76, 0.5, 0.28, 0.22, P.BONE],
      [0.4, 0.48, 0.37, 0.28, P.SHELL],
      [0.04, 0.48, 0.4, 0.31, P.SHELL],
      [-0.36, 0.5, 0.43, 0.33, P.SHELL],
      [-0.8, 0.54, 0.36, 0.27, P.SLATE],
    ],
    { y: 0.02, lift: 0.1, tail: 0.22, nose: 0.12, thick: 0.042 },
  );
  mask(h, { matrix: at(0, 0.04, -1.32, 0.34), s: 0.98, horn: 0.24, jaw: 0.4 });
  h.pair(() => {
    horn(
      h,
      [V(0.14, 0.2, -1.1), V(0.3, 0.46, -0.9), V(0.4, 0.66, -0.34), V(0.36, 0.72, 0.3)],
      0.052,
      P.BONE,
      0.45,
    );
    h.louvres(0.34, 0.13, 4, at(0.36, 0, -0.1, 0, QUARTER), { glow: true });
    h.tube(
      [V(0.28, -0.08, -0.8), V(0.4, -0.2, -0.2), V(0.36, -0.18, 0.4), V(0.18, 0, 1.0)],
      0.024,
      { paint: P.COPPER, steps: 14 },
    );
  });
  // Tail lash.
  h.tube(
    [V(0, 0.08, 1.0), V(0, 0.2, 1.5), V(0, 0.52, 1.98), V(0, 1.0, 2.26)],
    (t) => 0.075 * (1 - t * 0.7),
    { paint: P.FRAME, steps: 20 },
  );
  for (let i = 0; i < 5; i++) {
    const t = i / 5;
    h.plate(
      [
        [-0.1 + t * 0.03, 0],
        [0, 0.17 - t * 0.04],
        [0.1 - t * 0.03, 0],
        [0, -0.06],
      ],
      {
        thick: 0.035,
        paint: i % 2 ? P.SHELL : P.BONE,
        matrix: at(0, 0.2 + t * t * 0.95, 1.24 + t * 0.98, -1.15 + t * 0.7),
      },
    );
  }
  h.plate(
    [
      [-0.07, 0],
      [-0.1, 0.22],
      [0, 0.66],
      [0.1, 0.22],
      [0.07, 0],
    ],
    {
      thick: 0.04,
      bevel: 0.018,
      paint: P.BONE,
      rim: P.STEEL,
      back: P.BONE,
      matrix: at(0, 0.94, 2.24, 0.34),
    },
  );
  const { base, gun } = weapon(u, [0, 0.3, 0.16], [0, 0.12, 0], [0, 0.6, -1.25]);
  base.lathe(
    [
      [0.17, -0.06],
      [0.22, 0],
      [0.22, 0.06],
      [0.15, 0.1],
      [0, 0.1],
    ],
    { paint: P.FRAME, segments: 18 },
  );
  lantern(gun, { matrix: at(0, 0.02, 0, 0.1), r: 0.17, h: 0.4 });
  // Blades: three per side, longest on top, each on its own arm.
  gun.pair(() => {
    for (const [i, len, rise, out] of [
      [0, 1.95, 1.0, 0.3],
      [1, 1.75, 0.62, 0.56],
      [2, 1.4, 0.26, 0.76],
    ]) {
      const root = V(0.14, 0.14 + i * 0.1, 0.02),
        elbow = V(out * 0.86, rise * 0.9, 0.62 - i * 0.08);
      const reach = root.distanceTo(elbow);
      const dir = elbow.clone().sub(root).normalize();
      gun.rod(root, elbow, 0.04, P.FRAME);
      gun.loft(
        [
          { z: -reach * 0.12, w: 0.09, h: 0.1 },
          { z: -reach * 0.5, w: 0.12, h: 0.13 },
          { z: -reach * 0.86, w: 0.08, h: 0.09 },
        ],
        {
          matrix: at(root.x, root.y, root.z, Math.asin(dir.y), Math.atan2(-dir.x, -dir.z)),
          paint: P.SHELL,
          bevel: 0.02,
        },
      );
      drum(gun, elbow, 0.085, 0.1, { studs: 5 });
      const paint = i === 1 ? P.SLATE : P.BONE;
      gun.plate(
        [
          [-0.1, -0.04],
          [-0.06, 0.07],
          [len * 0.36, 0.17],
          [len * 0.74, 0.13],
          [len, -0.1],
          [len * 0.7, 0.0],
          [len * 0.36, -0.02],
        ],
        {
          thick: 0.036,
          bevel: 0.015,
          paint,
          back: paint,
          rim: P.STEEL,
          tess: 0.11,
          warp: (s, v, d) =>
            V(
              elbow.x + d + s * 0.05 * (1 + i),
              elbow.y + v * 1.15 - s * 0.06 - i * 0.02,
              elbow.z - s,
            ),
        },
      );
    }
  });
  legs(
    u,
    [
      ['F', 0.46, -0.02, -0.62, 40, [0.6, 0.98], 0.8],
      ['M', 0.46, 0, 0.02, 92, [0.64, 1.02], 0.84],
      ['R', 0.46, 0.02, 0.64, 136, [0.6, 0.98], 0.8],
    ],
    { fw: 0.19, tw: 0.145, foot: [0.42, 0.16], spur: 0.46 },
  );
  return u;
}

export const UNITS = { ameise, grauwolf, mine, lowe, dinosauria, skorpion, phonix };
