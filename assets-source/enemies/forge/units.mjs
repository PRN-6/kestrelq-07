/** The seven Tide classes. Ride heights and leg counts match TideCatalog. */
import { PAINT as P, Rig, V, at } from './kit.mjs';
import { barrel, drum, socket } from './anatomy.mjs';
import { antenna, beam, chevron, hatch, launcher, lens, stack, strut, visor } from './tide.mjs';

const X = Math.PI / 2;

function start(ride) {
  const rig = new Rig();
  const root = rig.node('Tide_Root');
  const chassis = rig.node('Chassis', root, V(0, ride, 0));
  const hull = rig.part('Hull_Main', chassis).part;
  // Hip sockets are leg hardware: kept out of Hull_Main so a wreck lands on its belly.
  return { rig, chassis, ride, hull, joints: rig.part('Hull_Joints', chassis).part };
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
      strut(u.rig, u.chassis, u.ride, {
        ...common,
        id: name + side,
        mount,
        yaw: yaw * s,
        femur,
        tibia,
      });
      socket(u.joints, mount, common.fw * 0.86);
    }
}
/** Low turret race: a steel bearing ring under the turning armour. */
function race(part, r, y = 0) {
  part.lathe(
    [
      [r * 0.92, y - 0.03],
      [r, y],
      [r, y + 0.05],
      [r * 0.9, y + 0.08],
    ],
    { paints: [P.FRAME, P.STEEL, P.FRAME], segments: 28 },
  );
}
/** Row of bolts along local Z on a face pointing `dir`. */
function rivets(part, x, y, z0, z1, n, dir, r = 0.012) {
  for (let i = 0; i < n; i++) {
    const z = z0 + ((z1 - z0) * i) / Math.max(1, n - 1);
    part.bolt(V(x, y, z), dir, r);
  }
}

/** 01 — Recon Scout. A light pod on four long legs under a tall sensor mast. */
function wisp() {
  const u = start(1.24),
    h = u.hull;
  h.loft(
    [
      { z: -0.86, y: -0.04, w: 0.46, h: 0.3, top: 0.62, bot: 0.8 },
      { z: -0.5, w: 0.86, h: 0.48, top: 0.7, bot: 0.82 },
      { z: 0.2, y: 0.02, w: 0.9, h: 0.5, top: 0.72, bot: 0.84 },
      { z: 0.7, y: 0.02, w: 0.66, h: 0.4, top: 0.7, bot: 0.84 },
      { z: 0.96, w: 0.4, h: 0.26, top: 0.7 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.05 },
  );
  visor(h, { matrix: at(0, 0.02, -0.86), w: 0.4, h: 0.2, d: 0.2 });
  // Dorsal spine plate with the unit band.
  h.box(0.34, 0.05, 0.86, at(0, 0.27, 0.12), P.SLATE, 0.015);
  h.box(0.35, 0.054, 0.07, at(0, 0.272, -0.18), P.SIGNAL, 0.01);
  hatch(h, at(0, 0.295, 0.2), 0.22, 0.24);
  h.pair(() => {
    h.louvres(0.3, 0.14, 4, at(0.452, -0.03, 0.24, 0, X), { glow: true });
    rivets(h, 0.44, 0.1, -0.4, 0.6, 6, V(1, 0, 0), 0.01);
    antenna(h, V(0.2, 0.18, 0.82), 0.72, 0.009);
    h.box(0.02, 0.06, 0.3, at(0.36, 0.17, -0.52, 0, 0, -0.5), P.SIGNAL, 0.004);
  });
  // Laser designator ball under the chin.
  h.lathe(
    [
      [0, -0.12],
      [0.09, -0.1],
      [0.12, -0.02],
      [0.11, 0.06],
      [0.06, 0.1],
    ],
    { matrix: at(0, -0.3, -0.56), paint: P.NIGHT, segments: 16 },
  );
  lens(h, at(0, -0.33, -0.66, 0.3), 0.04);
  // Telescoping sensor mast with a flat radar head.
  h.lathe(
    [
      [0.15, 0],
      [0.16, 0.03],
      [0.16, 0.1],
      [0.11, 0.13],
      [0.11, 0.16],
    ],
    { matrix: at(0, 0.24, 0.52), paint: P.FRAME, segments: 16 },
  );
  h.rod(V(0, 0.36, 0.52), V(0, 0.92, 0.52), 0.06, P.SHELL, { segments: 12 });
  h.rod(V(0, 0.88, 0.52), V(0, 0.93, 0.52), 0.072, P.FRAME, { segments: 12 });
  h.rod(V(0, 0.92, 0.52), V(0, 1.36, 0.52), 0.042, P.STEEL, { segments: 10 });
  h.rod(V(0, 1.33, 0.52), V(0, 1.38, 0.52), 0.054, P.FRAME, { segments: 10 });
  h.tube([V(0.07, 0.38, 0.5), V(0.08, 0.7, 0.5), V(0.05, 1.0, 0.5), V(0.05, 1.34, 0.5)], 0.012, {
    paint: P.RUBBER,
    segments: 6,
  });
  h.with(at(0, 1.47, 0.52), () => {
    h.loft(
      [
        { z: 0.16, w: 0.34, h: 0.15, top: 0.7, bot: 0.72 },
        { z: -0.06, w: 0.44, h: 0.2, top: 0.7, bot: 0.72 },
        { z: -0.2, w: 0.3, h: 0.14, top: 0.7, bot: 0.72 },
      ],
      { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.025 },
    );
    h.box(0.24, 0.03, 0.02, at(0, 0, -0.205), P.CORE, 0.004);
    h.pair(() => lens(h, at(0.19, -0.01, -0.08, 0, -0.9), 0.035));
    h.box(0.62, 0.2, 0.035, at(0, 0.03, 0.25, 0.12), P.NIGHT, 0.01);
    h.box(0.56, 0.15, 0.012, at(0, 0.03, 0.272, 0.12), P.SLATE, 0.003);
    for (const x of [-0.18, 0, 0.18])
      h.box(0.012, 0.16, 0.016, at(x, 0.03, 0.28, 0.12), P.FRAME, 0.002);
    antenna(h, V(0.12, 0.08, 0.06), 0.4, 0.007);
  });
  const { base, gun } = weapon(u, [0, 0.27, -0.3], [0, 0.1, 0], [0, 0, -1.0]);
  race(base, 0.2);
  base.loft(
    [
      { z: 0.22, y: 0.1, w: 0.34, h: 0.12, top: 0.7 },
      { z: -0.16, y: 0.1, w: 0.4, h: 0.15, top: 0.7 },
    ],
    { paint: P.SHELL, trim: P.SLATE, bevel: 0.025 },
  );
  gun.loft(
    [
      { z: 0.12, w: 0.3, h: 0.14, top: 0.75 },
      { z: -0.24, w: 0.26, h: 0.12, top: 0.75 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.02 },
  );
  gun.pair(() =>
    barrel(gun, {
      len: 0.8,
      r: 0.021,
      matrix: at(0.07, 0, -0.2),
      brake: false,
      sleeve: P.SHELL,
    }),
  );
  gun.box(0.08, 0.06, 0.18, at(0, 0.095, -0.05), P.NIGHT, 0.012);
  lens(gun, at(0, 0.095, -0.15), 0.022);
  legs(
    u,
    [
      ['F', 0.42, -0.04, -0.42, 48, [0.52, 0.86], 0.3],
      ['R', 0.42, -0.04, 0.46, 132, [0.52, 0.86], 0.3],
    ],
    { fw: 0.19, tw: 0.15, pad: 0.34 },
  );
  return u;
}

/** 02 — Brawler. A front-heavy ram with crusher arms and a short scatter cannon. */
function maul() {
  const u = start(1.32),
    h = u.hull;
  h.loft(
    [
      { z: -1.0, w: 1.06, h: 0.6, top: 0.66, bot: 0.78 },
      { z: -0.55, y: 0.08, w: 1.36, h: 0.8, top: 0.72, bot: 0.8 },
      { z: 0.25, y: 0.06, w: 1.24, h: 0.68, top: 0.74, bot: 0.82 },
      { z: 0.86, w: 0.92, h: 0.46, top: 0.72, bot: 0.84 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.06 },
  );
  // Ram prow: a wedge of layered slabs under the visor, toothed along the edge.
  h.loft(
    [
      { z: -0.86, y: -0.18, w: 1.12, h: 0.36, top: 0.9, bot: 0.6 },
      { z: -1.2, y: -0.24, w: 0.92, h: 0.26, top: 0.9, bot: 0.5 },
      { z: -1.34, y: -0.27, w: 0.52, h: 0.14, top: 0.9, bot: 0.5 },
    ],
    { paint: P.NIGHT, trim: P.SIGNAL, belly: P.FRAME, bevel: 0.04 },
  );
  for (const x of [-0.3, -0.1, 0.1, 0.3])
    h.lathe(
      [
        [0.045, 0],
        [0.04, 0.08],
        [0, 0.17],
      ],
      { matrix: at(x, -0.27, -1.2, -X), paint: P.STEEL, segments: 8 },
    );
  visor(h, { matrix: at(0, 0.16, -1.02), w: 0.62, h: 0.22, d: 0.2 });
  chevron(h, at(0, 0.36, -0.9, -0.9, Math.PI), 0.34, 0.14);
  h.pair(() => {
    // Crusher arm: shoulder drum, armoured upper arm, forearm and a two-jaw claw.
    const sh = V(0.64, 0.04, -0.6),
      el = V(0.72, -0.14, -1.12),
      wr = V(0.54, -0.3, -1.5);
    drum(h, sh, 0.15, 0.22, { face: P.SHELL });
    beam(h, sh, el, 0.22, 0.26);
    drum(h, el, 0.12, 0.2, { face: P.SLATE });
    beam(h, el, wr, 0.18, 0.2, { trim: P.SIGNAL });
    beam(h, wr, wr.clone().add(V(-0.04, 0.12, -0.34)), 0.08, 0.1, {
      paint: P.STEEL,
      trim: P.STEEL,
      taper: 0.3,
    });
    beam(h, wr, wr.clone().add(V(-0.04, -0.14, -0.3)), 0.08, 0.1, {
      paint: P.STEEL,
      trim: P.STEEL,
      taper: 0.3,
    });
    h.rod(V(0.6, 0.2, -0.5), V(0.7, 0.04, -1.04), 0.034, P.STEEL, { segments: 10 });
    h.rod(V(0.6, 0.2, -0.5), V(0.64, 0.14, -0.72), 0.05, P.NIGHT, { segments: 10 });
    // Flank skirt over the hips.
    h.box(0.05, 0.3, 0.96, at(0.68, 0.24, -0.08), P.SLATE, 0.015);
    h.box(0.052, 0.07, 0.96, at(0.685, 0.3, -0.08), P.SIGNAL, 0.008);
    rivets(h, 0.71, 0.14, -0.5, 0.34, 5, V(1, 0, 0), 0.013);
    stack(h, V(0.3, 0.32, 0.66), 0.07, 0.38);
    h.louvres(0.34, 0.16, 4, at(0.48, 0.12, 0.62, 0, X * 0.75), { glow: true });
  });
  const { base, gun } = weapon(u, [0, 0.46, -0.05], [0, 0.16, -0.12], [0, 0, -1.0]);
  race(base, 0.42);
  base.loft(
    [
      { z: 0.46, y: 0.12, w: 0.78, h: 0.24, top: 0.64 },
      { z: -0.1, y: 0.14, w: 0.92, h: 0.28, top: 0.66 },
      { z: -0.4, y: 0.1, w: 0.7, h: 0.22, top: 0.6 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.04 },
  );
  hatch(base, at(0.18, 0.28, 0.16), 0.22, 0.24);
  antenna(base, V(-0.28, 0.26, 0.34), 0.62);
  gun.loft(
    [
      { z: 0.12, w: 0.48, h: 0.36, top: 0.8 },
      { z: -0.22, w: 0.44, h: 0.34, top: 0.8 },
    ],
    { paint: P.NIGHT, trim: P.SLATE, bevel: 0.04 },
  );
  gun.loft(
    [
      { z: -0.18, w: 0.4, h: 0.32, top: 0.82 },
      { z: -0.74, w: 0.36, h: 0.3, top: 0.82 },
    ],
    { paint: P.SHELL, trim: P.SIGNAL, belly: P.FRAME, bevel: 0.035 },
  );
  gun.pair(() => gun.louvres(0.34, 0.12, 3, at(0.185, 0, -0.46, 0, X), { slat: P.FRAME }));
  for (const x of [-0.085, 0.085])
    for (const y of [-0.075, 0.075]) {
      gun.rod(V(x, y, -0.7), V(x, y, -0.98), 0.052, P.FRAME, { segments: 12 });
      gun.rod(V(x, y, -0.975), V(x, y, -0.985), 0.034, P.RUBBER, { segments: 10 });
    }
  legs(
    u,
    [
      ['F', 0.6, -0.06, -0.46, 46, [0.46, 0.8], 0.24],
      ['R', 0.58, -0.04, 0.56, 130, [0.44, 0.78], 0.28],
    ],
    { fw: 0.27, tw: 0.21, pad: 0.46 },
  );
  return u;
}

/** 03 — Sapper. A banded demolition charge walking on four short legs. */
function fuse() {
  const u = start(1.04),
    h = u.hull;
  const R = 0.42;
  // Charge canister lying along Z, banded amber with a glowing seam.
  h.lathe(
    [
      [0, -0.62],
      [R * 0.5, -0.6],
      [R * 0.86, -0.52],
      [R, -0.38],
      [R, -0.16],
      [R * 1.02, -0.14],
      [R * 1.02, -0.04],
      [R * 0.95, -0.03],
      [R * 0.95, 0.03],
      [R * 1.02, 0.04],
      [R * 1.02, 0.14],
      [R, 0.16],
      [R, 0.4],
      [R * 0.84, 0.52],
      [R * 0.4, 0.58],
      [0, 0.6],
    ],
    {
      matrix: at(0, 0.06, 0, -X),
      paints: [
        P.SHELL,
        P.SHELL,
        P.SHELL,
        P.SHELL,
        P.FRAME,
        P.SIGNAL,
        P.FRAME,
        P.CORE,
        P.FRAME,
        P.SIGNAL,
        P.FRAME,
        P.SHELL,
        P.SHELL,
        P.SLATE,
        P.SLATE,
      ],
      segments: 26,
      tess: 0.07,
    },
  );
  for (const z of [-0.3, 0.3])
    h.rod(V(0, 0.06, z - 0.025), V(0, 0.06, z + 0.025), R * 1.035, P.FRAME, { segments: 26 });
  // Shaped-charge nose and its stand-off probe.
  h.lathe(
    [
      [R * 0.66, 0],
      [R * 0.6, 0.1],
      [R * 0.24, 0.24],
      [0.05, 0.28],
      [0, 0.28],
    ],
    {
      matrix: at(0, 0.06, -0.58, -X),
      paints: [P.NIGHT, P.NIGHT, P.STEEL, P.STEEL],
      segments: 20,
    },
  );
  h.rod(V(0, 0.06, -0.84), V(0, 0.06, -1.08), 0.012, P.STEEL, { segments: 8 });
  h.rod(V(0, 0.06, -1.06), V(0, 0.06, -1.1), 0.024, P.SIGNAL, { segments: 8 });
  // Carrier cradle: a keel plate and side rails that the legs hang from.
  h.loft(
    [
      { z: -0.42, y: -0.36, w: 0.5, h: 0.1 },
      { z: 0.42, y: -0.36, w: 0.5, h: 0.1 },
    ],
    { paint: P.FRAME, bevel: 0.02 },
  );
  h.pair(() => {
    h.box(0.08, 0.1, 0.84, at(0.34, -0.27, 0), P.NIGHT, 0.015);
    for (const z of [-0.18, 0.18])
      h.tube([V(0.34, -0.22, z), V(0.4, 0.1, z), V(0.22, 0.42, z), V(0, 0.5, z)], 0.02, {
        paint: P.FRAME,
        segments: 8,
      });
    chevron(h, at(0.43, 0.06, 0.24, 0, X), 0.18, 0.1);
  });
  // Rear timer box with a pair of status lamps.
  h.box(0.26, 0.18, 0.12, at(0, 0.28, 0.42), P.NIGHT, 0.02);
  h.pair(() => lens(h, at(0.06, 0.3, 0.48, 0, Math.PI), 0.022));
  const { base, gun } = weapon(u, [0, 0.5, -0.22], [0, 0.06, 0], [0, 0, -0.26]);
  base.lathe(
    [
      [0.09, -0.04],
      [0.1, 0.02],
      [0.07, 0.06],
    ],
    { paint: P.FRAME, segments: 14 },
  );
  gun.loft(
    [
      { z: 0.12, w: 0.2, h: 0.12, top: 0.7 },
      { z: -0.12, w: 0.24, h: 0.14, top: 0.7 },
      { z: -0.2, w: 0.18, h: 0.1, top: 0.7 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.02 },
  );
  gun.box(0.14, 0.022, 0.012, at(0, 0, -0.205), P.CORE, 0.003);
  gun.pair(() => lens(gun, at(0.08, -0.03, -0.17), 0.018));
  antenna(gun, V(0.06, 0.06, 0.06), 0.32, 0.006);
  legs(
    u,
    [
      ['F', 0.36, -0.26, -0.28, 44, [0.26, 0.42], 0.16],
      ['R', 0.36, -0.26, 0.28, 136, [0.26, 0.42], 0.16],
    ],
    { fw: 0.13, tw: 0.1, pad: 0.24 },
  );
  return u;
}

/** 04 — Skirmisher. Six legs under a low hull, a long gun and two rocket pods. */
function halberd() {
  const u = start(1.28),
    h = u.hull;
  h.loft(
    [
      { z: -1.28, y: -0.04, w: 1.0, h: 0.38, top: 0.6, bot: 0.8 },
      { z: -0.86, w: 1.6, h: 0.54, top: 0.68, bot: 0.8 },
      { z: 0.4, y: 0.02, w: 1.74, h: 0.58, top: 0.7, bot: 0.82 },
      { z: 1.12, y: 0.02, w: 1.46, h: 0.5, top: 0.7, bot: 0.82 },
      { z: 1.42, w: 0.96, h: 0.36, top: 0.68 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.06 },
  );
  visor(h, { matrix: at(0, 0.02, -1.26), w: 0.6, h: 0.2, d: 0.2 });
  chevron(h, at(0, 0.2, -1.05, -1.1, Math.PI), 0.36, 0.14);
  h.louvres(0.6, 0.3, 5, at(0, 0.3, 1.1, -X), { glow: true });
  h.pair(() => {
    h.box(0.02, 0.1, 0.5, at(0.805, 0.1, -0.66), P.SIGNAL, 0.004);
    h.louvres(0.3, 0.14, 4, at(0.876, 0.0, 0.52, 0, X), { glow: true });
    rivets(h, 0.86, 0.14, -0.4, 0.9, 7, V(1, 0, 0), 0.013);
    stack(h, V(0.52, 0.26, 1.26), 0.06, 0.3);
    h.box(0.3, 0.14, 0.1, at(0.32, -0.02, -1.3), P.NIGHT, 0.02);
    lens(h, at(0.36, -0.02, -1.36), 0.035);
  });
  const { base, gun } = weapon(u, [0, 0.3, 0.05], [0, 0.22, -0.55], [0, 0, -2.98]);
  race(base, 0.62);
  base.loft(
    [
      { z: 0.95, y: 0.2, w: 0.9, h: 0.3, top: 0.62, bot: 0.9 },
      { z: 0.2, y: 0.22, w: 1.22, h: 0.36, top: 0.64, bot: 0.92 },
      { z: -0.45, y: 0.2, w: 1.08, h: 0.32, top: 0.6, bot: 0.9 },
      { z: -0.72, y: 0.16, w: 0.7, h: 0.24, top: 0.55, bot: 0.9 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.05 },
  );
  hatch(base, at(-0.24, 0.4, 0.3), 0.3, 0.34);
  antenna(base, V(0.4, 0.36, 0.72), 0.9);
  base.box(0.92, 0.18, 0.2, at(0, 0.22, 1.04), P.NIGHT, 0.03);
  base.box(0.22, 0.14, 0.26, at(0.32, 0.45, -0.1), P.NIGHT, 0.025);
  lens(base, at(0.32, 0.45, -0.24), 0.04);
  base.pair(() => base.box(0.02, 0.08, 0.5, at(0.6, 0.24, 0.3), P.SIGNAL, 0.004));
  gun.loft(
    [
      { z: 0.2, w: 0.5, h: 0.3, top: 0.8 },
      { z: -0.22, w: 0.42, h: 0.26, top: 0.8 },
    ],
    { paint: P.NIGHT, trim: P.SLATE, bevel: 0.035 },
  );
  barrel(gun, { len: 2.8, r: 0.055, matrix: at(0, 0, -0.2), sleeve: P.SHELL, jacket: P.NIGHT });
  gun.rod(V(0.16, -0.06, -0.2), V(0.16, -0.06, -0.62), 0.016, P.FRAME, { segments: 8 });
  gun.pair(() => {
    beam(gun, V(0.2, 0, 0.02), V(0.66, 0.02, 0.02), 0.12, 0.12, { up: V(0, 1, 0) });
    launcher(gun, {
      matrix: at(0.8, 0.04, -0.1),
      cols: 2,
      rows: 3,
      cell: 0.13,
      depth: 0.62,
    });
  });
  legs(
    u,
    [
      ['F', 0.76, -0.06, -0.78, 44, [0.5, 0.88], 0.3],
      ['M', 0.86, -0.06, 0.06, 90, [0.52, 0.92], 0.3],
      ['R', 0.76, -0.06, 0.9, 136, [0.5, 0.88], 0.3],
    ],
    { fw: 0.25, tw: 0.19, pad: 0.42 },
  );
  return u;
}

/** 05 — Heavy Tank. A fortress hull on six legs: one long gun, point-defence turrets, stacks. */
function colossus() {
  const u = start(1.54),
    h = u.hull;
  h.loft(
    [
      { z: -2.02, y: -0.1, w: 1.6, h: 0.56, top: 0.6, bot: 0.8 },
      { z: -1.4, y: -0.02, w: 2.5, h: 0.82, top: 0.68, bot: 0.8 },
      { z: 0.5, y: 0.02, w: 2.66, h: 0.9, top: 0.72, bot: 0.82 },
      { z: 1.66, y: 0.04, w: 2.36, h: 0.82, top: 0.7, bot: 0.82 },
      { z: 2.12, y: 0.02, w: 1.6, h: 0.6, top: 0.66 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.1, tess: 0.24 },
  );
  visor(h, { matrix: at(0, 0.02, -2.0), w: 0.96, h: 0.26, d: 0.26 });
  // Glacis armour plates with amber chevrons.
  h.loft(
    [
      { z: -1.55, y: 0.36, w: 1.9, h: 0.16, top: 0.86 },
      { z: -1.95, y: 0.2, w: 1.3, h: 0.12, top: 0.86 },
    ],
    { paint: P.SLATE, trim: P.SHELL, belly: P.FRAME, bevel: 0.03 },
  );
  h.pair(() => chevron(h, at(0.42, 0.33, -1.76, -1.2, Math.PI), 0.36, 0.16));
  // Rear casemate with engine grilles and four stacks.
  h.loft(
    [
      { z: 0.95, y: 0.56, w: 1.8, h: 0.3, top: 0.7 },
      { z: 2.0, y: 0.52, w: 1.5, h: 0.26, top: 0.7 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.05 },
  );
  h.pair(() => {
    h.louvres(0.5, 0.4, 5, at(0.36, 0.69, 1.45, -X), { glow: true });
    stack(h, V(0.64, 0.66, 1.2), 0.09, 0.66);
    stack(h, V(0.64, 0.66, 1.72), 0.09, 0.66);
    // Fender ledge over the hips.
    h.box(0.32, 0.08, 3.1, at(1.38, 0.4, 0.06), P.SLATE, 0.02);
    h.box(0.33, 0.082, 0.16, at(1.38, 0.402, -1.3), P.SIGNAL, 0.01);
    rivets(h, 1.33, 0.12, -1.0, 1.4, 9, V(1, 0, 0), 0.02);
    // Point-defence turret on the front corner.
    h.lathe(
      [
        [0.24, 0],
        [0.26, 0.04],
        [0.22, 0.16],
        [0.12, 0.22],
        [0, 0.23],
      ],
      { matrix: at(0.86, 0.44, -1.42), paint: P.SHELL, segments: 18 },
    );
    for (const x of [0.8, 0.92])
      h.rod(V(x, 0.56, -1.5), V(x, 0.56, -1.96), 0.022, P.FRAME, { segments: 8 });
    lens(h, at(0.86, 0.6, -1.56), 0.03);
    h.box(0.12, 0.3, 0.2, at(1.26, 0.06, -1.95), P.NIGHT, 0.03);
    lens(h, at(1.26, 0.06, -2.06), 0.05);
  });
  const { base, gun } = weapon(u, [0, 0.46, -0.55], [0, 0.4, -0.95], [0, 0, -3.62]);
  race(base, 1.0);
  base.loft(
    [
      { z: 1.25, y: 0.36, w: 1.5, h: 0.5, top: 0.6, bot: 0.92 },
      { z: 0.3, y: 0.4, w: 1.96, h: 0.62, top: 0.66, bot: 0.94 },
      { z: -0.6, y: 0.38, w: 1.8, h: 0.58, top: 0.62, bot: 0.92 },
      { z: -1.05, y: 0.32, w: 1.1, h: 0.42, top: 0.56, bot: 0.9 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.08 },
  );
  // Commander's cupola with vision blocks and a pintle gun.
  base.lathe(
    [
      [0.24, 0],
      [0.25, 0.06],
      [0.24, 0.16],
      [0.18, 0.22],
      [0, 0.23],
    ],
    {
      matrix: at(0.46, 0.7, 0.2),
      paints: [P.FRAME, P.SHELL, P.SLATE, P.SLATE],
      segments: 20,
    },
  );
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    base.box(
      0.08,
      0.045,
      0.03,
      at(0.46 + Math.sin(a) * 0.24, 0.81, 0.2 - Math.cos(a) * 0.24, 0, -a),
      P.CORE,
      0.006,
    );
  }
  base.rod(V(0.46, 0.93, 0.2), V(0.46, 1.0, 0.2), 0.03, P.FRAME);
  base.rod(V(0.46, 1.0, 0.24), V(0.46, 1.0, -0.36), 0.024, P.FRAME, { segments: 8 });
  hatch(base, at(-0.42, 0.71, 0.4), 0.38, 0.4);
  antenna(base, V(-0.62, 0.66, 0.95), 1.1, 0.016);
  antenna(base, V(0.66, 0.66, 1.0), 0.8, 0.014);
  base.box(1.3, 0.3, 0.3, at(0, 0.3, 1.36), P.NIGHT, 0.04);
  base.pair(() => {
    // Spaced side armour on standoff brackets.
    base.box(0.05, 0.42, 1.5, at(1.03, 0.36, 0.2), P.SLATE, 0.015);
    base.box(0.052, 0.08, 1.5, at(1.035, 0.5, 0.2), P.SIGNAL, 0.008);
    for (const z of [-0.3, 0.2, 0.7]) base.box(0.1, 0.06, 0.06, at(0.98, 0.36, z), P.FRAME, 0.01);
    // Smoke dischargers.
    for (const k of [0, 1, 2])
      base.rod(V(0.74 + k * 0.08, 0.6, -0.72), V(0.8 + k * 0.08, 0.66, -0.86), 0.035, P.NIGHT, {
        segments: 10,
      });
  });
  gun.loft(
    [
      { z: 0.3, w: 0.74, h: 0.5, top: 0.8 },
      { z: -0.3, w: 0.66, h: 0.44, top: 0.8 },
    ],
    { paint: P.NIGHT, trim: P.SLATE, bevel: 0.05 },
  );
  barrel(gun, { len: 3.2, r: 0.1, matrix: at(0, 0, -0.25), sleeve: P.SHELL, jacket: P.NIGHT });
  gun.rod(V(0.26, -0.1, -0.28), V(0.26, -0.1, -0.86), 0.028, P.FRAME, { segments: 8 });
  gun.box(0.16, 0.14, 0.32, at(-0.3, 0.2, -0.16), P.NIGHT, 0.03);
  lens(gun, at(-0.3, 0.2, -0.33), 0.05);
  legs(
    u,
    [
      ['F', 1.2, -0.06, -1.32, 40, [0.56, 1.24], 0.4],
      ['M', 1.32, -0.06, 0.06, 90, [0.6, 1.3], 0.4],
      ['R', 1.2, -0.06, 1.42, 138, [0.56, 1.24], 0.4],
    ],
    { fw: 0.4, tw: 0.3, pad: 0.68 },
  );
  const COLOSSUS_SCALE = 2.2;
  u.rig.scale(COLOSSUS_SCALE);
  return { ...u, ride: u.ride * COLOSSUS_SCALE };
}

/** 06 — Artillery. A low six-legged carrier under an elevating rocket battery and a radar. */
function squall() {
  const u = start(1.15),
    h = u.hull;
  h.loft(
    [
      { z: -1.22, y: -0.04, w: 0.96, h: 0.36, top: 0.6, bot: 0.8 },
      { z: -0.8, w: 1.46, h: 0.5, top: 0.68, bot: 0.8 },
      { z: 0.7, y: 0.02, w: 1.56, h: 0.54, top: 0.7, bot: 0.82 },
      { z: 1.3, w: 1.16, h: 0.42, top: 0.68 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.06 },
  );
  visor(h, { matrix: at(0, 0.0, -1.2), w: 0.56, h: 0.2, d: 0.2 });
  // Fire-control radar: a flat panel on a post at the nose.
  h.rod(V(0, 0.2, -1.0), V(0, 0.5, -1.0), 0.05, P.FRAME, { segments: 12 });
  h.with(at(0, 0.66, -1.02, -0.32), () => {
    h.box(0.72, 0.44, 0.06, at(0, 0, 0), P.NIGHT, 0.015);
    h.box(0.66, 0.38, 0.02, at(0, 0, -0.035), P.SLATE, 0.004);
    for (const x of [-0.22, 0, 0.22]) h.box(0.012, 0.38, 0.022, at(x, 0, -0.045), P.FRAME, 0.002);
    for (const y of [-0.1, 0.1]) h.box(0.66, 0.012, 0.022, at(0, y, -0.045), P.FRAME, 0.002);
    h.box(0.74, 0.05, 0.065, at(0, 0.245, 0), P.SIGNAL, 0.01);
  });
  h.pair(() => {
    h.louvres(0.34, 0.16, 4, at(0.79, -0.02, 0.5, 0, X), { glow: true });
    h.box(0.02, 0.1, 0.46, at(0.735, 0.12, -0.62), P.SIGNAL, 0.004);
    rivets(h, 0.78, 0.14, -0.3, 0.9, 6, V(1, 0, 0), 0.012);
    stack(h, V(0.46, 0.26, 1.16), 0.055, 0.28);
    // Ready-rack of reload canisters on the rear deck.
    for (const z of [0.9, 1.06])
      h.rod(V(0.12, 0.33, z), V(0.36, 0.33, z), 0.06, P.NIGHT, { segments: 12 });
  });
  const { base, gun } = weapon(u, [0, 0.28, 0.3], [0, 0.5, 0.35], [0, 0.39, -1.12]);
  race(base, 0.6);
  base.loft(
    [
      { z: 0.6, y: 0.08, w: 1.0, h: 0.16, top: 0.8 },
      { z: -0.5, y: 0.08, w: 1.0, h: 0.16, top: 0.8 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.03 },
  );
  base.pair(() => {
    base.loft(
      [
        { z: 0.62, y: 0.32, w: 0.08, h: 0.36, top: 0.9 },
        { z: 0.05, y: 0.38, w: 0.08, h: 0.48, top: 0.9 },
      ],
      { matrix: at(0.53, 0, 0), paint: P.SLATE, trim: P.SHELL, bevel: 0.015 },
    );
    drum(base, V(0.5, 0.5, 0.35), 0.1, 0.1);
    base.rod(V(0.5, 0.16, 0.1), V(0.47, 0.42, -0.06), 0.03, P.STEEL, { segments: 10 });
  });
  launcher(gun, {
    matrix: at(0, 0.2, -0.3, 0.26),
    cols: 4,
    rows: 3,
    cell: 0.2,
    depth: 1.5,
  });
  gun.box(0.14, 0.1, 0.24, at(-0.3, 0.6, -0.1, 0.26), P.NIGHT, 0.02);
  lens(gun, at(-0.3, 0.62, -0.23, 0.26), 0.03);
  legs(
    u,
    [
      ['F', 0.7, -0.06, -0.8, 44, [0.46, 0.84], 0.28],
      ['M', 0.78, -0.06, 0.04, 90, [0.48, 0.88], 0.28],
      ['R', 0.7, -0.06, 0.86, 136, [0.46, 0.84], 0.28],
    ],
    { fw: 0.23, tw: 0.175, pad: 0.4 },
  );
  return u;
}

/** 07 — Striker. A long dart on four swept legs, lance blades under the nose. */
function stiletto() {
  const u = start(1.2),
    h = u.hull;
  h.loft(
    [
      { z: -1.5, y: -0.06, w: 0.16, h: 0.1, top: 0.6 },
      { z: -1.0, y: -0.02, w: 0.62, h: 0.32, top: 0.6, bot: 0.78 },
      { z: -0.1, y: 0.02, w: 0.98, h: 0.46, top: 0.64, bot: 0.8 },
      { z: 0.8, y: 0.04, w: 0.86, h: 0.42, top: 0.64, bot: 0.8 },
      { z: 1.3, y: 0.06, w: 0.46, h: 0.26, top: 0.66 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.05 },
  );
  visor(h, { matrix: at(0, 0.16, -0.86, -0.14), w: 0.38, h: 0.16, d: 0.2 });
  h.box(0.06, 0.04, 0.9, at(0, 0.11, -1.0, -0.1), P.SIGNAL, 0.008);
  h.pair(() => {
    // Lance blade under each cheek.
    h.box(0.12, 0.12, 0.22, at(0.3, -0.12, -0.5), P.NIGHT, 0.02);
    beam(h, V(0.3, -0.12, -0.56), V(0.17, -0.2, -1.8), 0.05, 0.18, {
      paint: P.STEEL,
      trim: P.STEEL,
      belly: P.STEEL,
      taper: 0.08,
    });
    h.rod(V(0.3, -0.12, -0.66), V(0.29, -0.125, -0.7), 0.07, P.SIGNAL, { segments: 10 });
    // Swept dorsal fin canted outward.
    h.with(at(0.24, 0.2, 0.32, 0, 0, -0.35), () =>
      h.plate(
        [
          [0, 0],
          [0.62, 0],
          [0.84, 0.46],
          [0.68, 0.5],
          [0.2, 0.08],
        ],
        { matrix: at(0, 0, 0, 0, -X), thick: 0.04, paint: P.SHELL, back: P.SHELL, rim: P.SLATE },
      ),
    );
    h.box(0.014, 0.05, 0.3, at(0.36, 0.38, 0.7, 0, 0, -0.35), P.SIGNAL, 0.003);
    // Thruster pods with glowing throats.
    h.lathe(
      [
        [0.11, 0],
        [0.13, 0.05],
        [0.13, 0.22],
        [0.1, 0.3],
        [0.07, 0.29],
        [0, 0.26],
      ],
      {
        matrix: at(0.26, 0.02, 1.02, X),
        paints: [P.FRAME, P.NIGHT, P.FRAME, P.FRAME, P.CORE],
        segments: 16,
      },
    );
    h.louvres(0.4, 0.12, 4, at(0.47, -0.02, 0.2, 0, X * 0.92), { glow: true });
    rivets(h, 0.45, 0.12, -0.6, 0.7, 6, V(1, 0, 0), 0.01);
  });
  antenna(h, V(-0.18, 0.22, 0.9), 0.6, 0.009);
  const { base, gun } = weapon(u, [0, 0.25, -0.1], [0, 0.12, -0.12], [0, 0, -1.02]);
  race(base, 0.26);
  base.loft(
    [
      { z: 0.36, y: 0.08, w: 0.46, h: 0.14, top: 0.6 },
      { z: -0.06, y: 0.09, w: 0.6, h: 0.18, top: 0.62 },
      { z: -0.3, y: 0.07, w: 0.42, h: 0.12, top: 0.56 },
    ],
    { paint: P.SHELL, trim: P.SLATE, belly: P.FRAME, bevel: 0.03 },
  );
  gun.loft(
    [
      { z: 0.1, w: 0.34, h: 0.16, top: 0.78 },
      { z: -0.22, w: 0.3, h: 0.14, top: 0.78 },
    ],
    { paint: P.NIGHT, trim: P.SLATE, bevel: 0.025 },
  );
  gun.pair(() => {
    gun.rod(V(0.1, 0, -0.14), V(0.1, 0, -0.56), 0.045, P.NIGHT, { segments: 12 });
    for (const z of [-0.24, -0.32, -0.4, -0.48])
      gun.rod(V(0.1, 0, z), V(0.1, 0, z - 0.02), 0.055, P.FRAME, { segments: 12 });
    barrel(gun, { len: 0.86, r: 0.026, matrix: at(0.1, 0, -0.16), brake: false, sleeve: P.SHELL });
  });
  gun.box(0.1, 0.12, 0.2, at(0, -0.12, -0.02), P.FRAME, 0.02);
  legs(
    u,
    [
      ['F', 0.42, -0.06, -0.5, 36, [0.52, 0.86], 0.4],
      ['R', 0.44, -0.06, 0.6, 140, [0.52, 0.88], 0.42],
    ],
    { fw: 0.19, tw: 0.145, pad: 0.32 },
  );
  return u;
}

export const UNITS = { wisp, maul, fuse, halberd, colossus, squall, stiletto };
