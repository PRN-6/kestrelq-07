/**
 * node assets-source/cockpit/build.mjs writes the pilot's cabin.
 *
 * The origin is the resting position of the pilot's eyes. Axes match the game:
 * +X right, +Y up, -Z forward, metres. Shading and wear are baked per vertex by
 * the same kit that builds the enemy machines.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { Rig, V, at, writeGLB } from '../enemies/forge/kit.mjs';

const { Matrix4 } = THREE;
const paint = (name, hex, rough, metal) => ({
  name,
  color: new THREE.Color(hex),
  rough,
  metal,
  glow: false,
});
const C = {
  SHELL: paint('SHELL', '#6b7462', 0.58, 0.12),
  DEEP: paint('DEEP', '#3d443b', 0.62, 0.15),
  DASH: paint('DASH', '#23262a', 0.7, 0.12),
  FRAME: paint('FRAME', '#2b2f31', 0.5, 0.55),
  STEEL: paint('STEEL', '#8b9094', 0.34, 1),
  SAND: paint('SAND', '#b39a74', 0.56, 0.06),
  RUBBER: paint('RUBBER', '#0f1011', 0.9, 0),
  HIDE: paint('HIDE', '#2a231d', 0.84, 0),
  AMBER: paint('AMBER', '#c4821d', 0.5, 0.05),
  RED: paint('RED', '#8c2a1c', 0.5, 0.05),
  BONE: paint('BONE', '#d2c9b4', 0.55, 0),
  BRASS: paint('BRASS', '#a37b3c', 0.36, 1),
  VOID: paint('VOID', '#0a0b0b', 0.95, 0),
  WOOL: paint('WOOL', '#434a3c', 0.96, 0),
};

// --- The openings --------------------------------------------------------
// Corner posts of the canopy, right-hand side. The left is mirrored.
const FB = V(0.5, -0.2, -0.82);
const FT = V(0.4, 0.31, -0.62);
const BB = V(0.68, -0.18, -0.22);
const BT = V(0.53, 0.38, -0.14);
const flip = (p) => V(-p.x, p.y, p.z);
const PANES = [
  [flip(FB), FB, FT, flip(FT)],
  [FB, BB, BT, FT],
  [flip(BB), flip(FB), flip(FT), flip(BT)],
];

/** Local +Y runs a→b and local +Z faces the pilot. */
function facing(a, b, eye = V()) {
  const y = b.clone().sub(a).normalize();
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const z = eye.clone().sub(mid);
  z.addScaledVector(y, -z.dot(y)).normalize();
  return new Matrix4().makeBasis(y.clone().cross(z), y, z).setPosition(mid);
}
const move = (m, x, y, z, rx = 0, ry = 0, rz = 0) => m.clone().multiply(at(x, y, z, rx, ry, rz));
const spot = (m, x, y, z) => V(x, y, z).applyMatrix4(m);
const way = (m, x, y, z) => V(x, y, z).transformDirection(m);

function bolt(p, m, x, y, z, r = 0.0055, tone = C.STEEL) {
  p.bolt(spot(m, x, y, z), way(m, 0, 0, 1), r, tone);
}

/** Canopy member: structural box, bolted cover strip and rubber window seals. */
function member(p, a, b, w, cover = C.SHELL, bolts = 5) {
  const m = facing(a, b);
  const len = a.distanceTo(b);
  p.box(w, len + 0.05, 0.05, move(m, 0, 0, -0.026), C.FRAME, 0.007);
  p.box(w * 0.7, len + 0.02, 0.014, move(m, 0, 0, 0.004), cover, 0.004);
  for (const s of [-1, 1])
    p.box(0.012, len + 0.02, 0.02, move(m, s * (w / 2 + 0.004), 0, -0.02), C.RUBBER, 0.004);
  for (let i = 0; i < bolts; i++)
    bolt(p, m, 0, ((i + 0.5) / bolts - 0.5) * len * 0.94, 0.011, 0.0052);
}

/** Small backlit placards; the game writes the text. */
const LABELS = [];
function label(text, matrix, size = 0.0062) {
  LABELS.push({ text, size, matrix: matrix.toArray() });
}

const rig = new Rig();
const cabin = rig.part('Cabin', null);
const p = cabin.part;
// Small panels need points of their own, or edge wear spreads across them.
p.tess = 0.045;

// --- Canopy --------------------------------------------------------------
member(p, flip(FB).setX(-0.5), FB, 0.034, C.DEEP, 0);
p.pair(() => {
  member(p, FB, FT, 0.056, C.SHELL, 6);
  member(p, FB, BB, 0.04, C.SHELL, 5);
  member(p, FT, BT, 0.05, C.SHELL, 5);
  member(p, BB, BT, 0.09, C.SHELL, 6);
  // Cast gusset where the posts meet the sill.
  const m = facing(FB, FT);
  p.box(0.085, 0.07, 0.03, move(m, 0, -0.235, 0.006), C.SAND, 0.008);
  for (const s of [-1, 1]) bolt(p, m, s * 0.028, -0.235, 0.022, 0.0075);
});

// Header beam over the windscreen with the overhead switch panel behind it.
p.loft(
  [
    { z: -0.655, w: 0.84, h: 0.05 },
    { z: -0.6, w: 0.86, h: 0.07 },
    { z: -0.55, w: 0.84, h: 0.05 },
  ],
  { matrix: at(0, 0.338, 0), paint: C.SHELL, bevel: 0.01, belly: C.DEEP },
);
const roof = at(0, 0.385, -0.36, Math.PI / 2 + 0.17);
p.box(0.84, 0.46, 0.03, move(roof, 0, 0, -0.018), C.DEEP, 0.006);
p.box(0.5, 0.25, 0.018, move(roof, 0, -0.06, 0.006), C.DASH, 0.005);
for (const x of [-0.34, 0.34]) {
  p.box(0.045, 0.44, 0.034, move(roof, x, 0, 0.008), C.SHELL, 0.008);
  for (let i = 0; i < 4; i++) bolt(p, roof, x, -0.18 + i * 0.12, 0.026, 0.006);
}
// Two banks of toggles, a few under guards.
for (const side of [-1, 1])
  for (let i = 0; i < 5; i++) {
    const x = side * (0.06 + i * 0.041);
    const m = move(roof, x, -0.11, 0.016);
    p.lathe(
      [
        [0.011, 0],
        [0.011, 0.004],
        [0.0065, 0.006],
        [0.0065, 0.012],
      ],
      { matrix: move(m, 0, 0, 0, Math.PI / 2), paint: C.STEEL, segments: 10 },
    );
    const tip = (i + (side > 0 ? 1 : 0)) % 3 === 0 ? 1 : -1;
    p.rod(spot(m, 0, 0, 0.01), spot(m, 0, tip * 0.012, 0.034), 0.0032, C.STEEL, { r2: 0.0048 });
    if (i % 2 === (side > 0 ? 0 : 1)) {
      for (const s of [-1, 1])
        p.box(0.003, 0.034, 0.03, move(m, s * 0.0155, 0, 0.014), C.RED, 0.001);
      p.box(0.034, 0.003, 0.03, move(m, 0, 0.018, 0.014), C.RED, 0.001);
    }
    const name =
      side < 0
        ? ['HYD 1', 'HYD 2', 'FUEL', 'COOL', 'VENT']
        : ['ARM', 'SAFE', 'LASER', 'RADIO', 'LAMP'];
    label(name[i], move(roof, x, -0.066, 0.0165));
  }
// Breaker row further back, seen when looking up.
for (let i = 0; i < 9; i++)
  p.lathe(
    [
      [0.009, 0],
      [0.009, 0.01],
      [0.006, 0.012],
      [0.006, 0.02],
      [0, 0.02],
    ],
    {
      matrix: move(roof, -0.2 + i * 0.05, 0.02, 0.015, Math.PI / 2),
      paint: C.RUBBER,
      segments: 10,
    },
  );
label('57 MM BREECH', move(roof, 0.142, -0.048, 0.0165), 0.0075);
label('REACTOR', move(roof, -0.142, -0.048, 0.0165), 0.0075);
// Ejection handle: the one thing in here nobody wants to touch.
{
  const m = at(0.2, 0.296, -0.545);
  p.box(0.11, 0.018, 0.022, m, C.DASH, 0.004);
  label('EJECT', move(m, 0, 0, 0.0117), 0.009);
  for (const s of [-1, 1])
    p.rod(V(0.2 + s * 0.038, 0.29, -0.54), V(0.2 + s * 0.038, 0.262, -0.532), 0.004, C.STEEL);
  for (let i = 0; i < 7; i++) {
    const a = 0.2 - 0.042 + i * 0.012;
    p.rod(V(a, 0.262, -0.532), V(a + 0.012, 0.262, -0.532), 0.0075, i % 2 ? C.RUBBER : C.AMBER, {
      bevel: 0.05,
      segments: 10,
    });
  }
}

// --- Instrument panel ----------------------------------------------------
/** Padded hood that shades the screens. */
const hood = [
  [-0.5, 0.5],
  [-0.185, 0.735],
  [0.185, 0.735],
  [0.5, 0.5],
  [0.7, 0.36],
  [0.72, 0.52],
  [0.52, 0.86],
  [-0.52, 0.86],
  [-0.72, 0.52],
  [-0.7, 0.36],
];
p.plate(hood, {
  matrix: at(0, -0.222, 0, -Math.PI / 2),
  thick: 0.022,
  bevel: 0.006,
  paint: C.DASH,
  back: C.VOID,
  tess: 0.07,
});
p.tube(
  [
    V(-0.7, -0.212, -0.35),
    V(-0.5, -0.214, -0.5),
    V(-0.34, -0.214, -0.62),
    V(-0.17, -0.213, -0.728),
    V(0, -0.212, -0.738),
    V(0.17, -0.213, -0.728),
    V(0.34, -0.214, -0.62),
    V(0.5, -0.214, -0.5),
    V(0.7, -0.212, -0.35),
  ],
  0.0135,
  { paint: C.HIDE, segments: 12, steps: 60 },
);
// Defroster slots along the foot of the glass.
for (let i = 0; i < 12; i++)
  p.box(0.05, 0.006, 0.016, at(-0.363 + i * 0.066, -0.209, -0.79), C.VOID, 0.002);

const SCREENS = [];
/** Framed display. The glass itself is drawn by the game at the stored matrix. */
function display(name, m, w, h) {
  const t = 0.015;
  p.box(w + t * 2 + 0.016, h + t * 2 + 0.016, 0.01, move(m, 0, 0, 0.002), C.FRAME, 0.004);
  p.box(w + 0.004, h + 0.004, 0.004, move(m, 0, 0, 0.0075), C.VOID, 0.001);
  for (const s of [-1, 1]) {
    p.box(w + t * 2, t, 0.016, move(m, 0, s * (h / 2 + t / 2), 0.012), C.DASH, 0.004);
    p.box(t, h, 0.016, move(m, s * (w / 2 + t / 2), 0, 0.012), C.DASH, 0.004);
    for (const q of [-1, 1]) bolt(p, m, s * (w / 2 + t / 2), q * (h / 2 + t / 2), 0.0195, 0.0042);
  }
  // Soft keys under the glass.
  for (let i = 0; i < 5; i++)
    p.box(
      w / 7.5,
      0.008,
      0.006,
      move(m, ((i - 2) / 5.4) * w, -h / 2 - t / 2, 0.0205),
      C.RUBBER,
      0.002,
    );
  SCREENS.push({ name, w, h, matrix: move(m, 0, 0, 0.0105).toArray() });
}

const TILT = -0.68;
const STEEP = -0.56;
const middle = at(0, -0.322, -0.645, TILT);
p.box(0.336, 0.232, 0.03, move(middle, 0, 0, -0.017), C.DEEP, 0.006);
// Dark backing joins the three panels and carries the warning lamps.
p.pair(() => p.box(0.11, 0.25, 0.02, at(0.196, -0.323, -0.643, TILT, -0.3), C.DASH, 0.004));
display('radar', move(middle, 0, 0.012, 0), 0.262, 0.172);
p.pair((s) => {
  const wing = at(0.352, -0.314, -0.575, STEEP, -0.6);
  p.box(0.345, 0.215, 0.03, move(wing, 0, 0, -0.017), C.DEEP, 0.006);
  for (const x of [-0.15, 0.15]) for (const y of [-0.095, 0.095]) bolt(p, wing, x, y, 0, 0.006);
  if (s > 0) display('gun', move(wing, 0.002, 0.012, 0), 0.226, 0.146);
});
// The mirrored half keeps its text readable, so its display is placed by hand.
display('frame', move(at(-0.352, -0.314, -0.575, STEEP, 0.6), -0.002, 0.012, 0), 0.226, 0.146);

// Warning lamps in the joints between the panels.
const LAMPS = [];
for (const s of [-1, 1])
  for (let i = 0; i < 3; i++) {
    const m = move(at(s * 0.196, -0.318, -0.632, TILT, s * -0.3), 0, 0.075 - i * 0.05, 0.004);
    p.lathe(
      [
        [0.0125, -0.006],
        [0.0125, 0.004],
        [0.0095, 0.006],
        [0.0088, 0.001],
        [0, 0.001],
      ],
      { matrix: move(m, 0, 0, 0, Math.PI / 2), paint: C.STEEL, segments: 16 },
    );
    LAMPS.push(move(m, 0, 0, 0.0035).toArray());
    const name = s < 0 ? ['CABLE L', 'CABLE R', 'IN AIR'] : ['GUN', 'LOCK', 'ELEV'];
    label(name[i], move(m, 0, -0.0205, 0.0012), 0.0068);
  }

// Heading strip under the header beam.
{
  const m = at(0, 0.291, -0.6, 0.42);
  p.box(0.36, 0.04, 0.03, move(m, 0, 0, -0.016), C.DASH, 0.006);
  for (const s of [-1, 1]) {
    p.box(0.34, 0.005, 0.01, move(m, 0, s * 0.0165, 0.003), C.FRAME, 0.002);
    p.box(0.008, 0.038, 0.01, move(m, s * 0.168, 0, 0.003), C.FRAME, 0.002);
    p.box(0.016, 0.034, 0.014, at(s * 0.14, 0.323, -0.617), C.FRAME, 0.004);
  }
  SCREENS.push({ name: 'heading', w: 0.328, h: 0.028, matrix: move(m, 0, 0, 0.001).toArray() });
}

// Pressure gauge on the left post; its needle works.
const gaugeAt = at(-0.425, -0.135, -0.69, -0.16, 0.5);
p.lathe(
  [
    [0.03, -0.03],
    [0.041, -0.022],
    [0.041, 0.006],
    [0.037, 0.01],
    [0.034, 0.008],
    [0.034, 0.001],
    [0, 0.001],
  ],
  {
    matrix: move(gaugeAt, 0, 0, 0, Math.PI / 2),
    segments: 28,
    paints: [C.FRAME, C.FRAME, C.FRAME, C.STEEL, C.FRAME, C.VOID],
  },
);
p.box(0.03, 0.06, 0.02, move(gaugeAt, 0, -0.055, -0.02), C.FRAME, 0.005);
label('M/S', move(gaugeAt, 0, -0.016, 0.0018), 0.0075);
for (let i = 0; i <= 10; i++) {
  const a = -2.2 + (i / 10) * 4.4;
  const m = move(gaugeAt, 0, 0, 0.0016, 0, 0, -a);
  p.box(
    i % 5 ? 0.0014 : 0.0026,
    i % 5 ? 0.005 : 0.008,
    0.001,
    move(m, 0, 0.0275, 0),
    i > 7 ? C.RED : C.BONE,
    0.0003,
  );
}
const needle = rig.part('Needle', cabin, spot(gaugeAt, 0, 0, 0.0034));
needle.part.with(new Matrix4().extractRotation(gaugeAt), (q) => {
  q.plate(
    [
      [-0.0022, -0.008],
      [0.0022, -0.008],
      [0.0007, 0.027],
      [-0.0007, 0.027],
    ],
    { thick: 0.0012, bevel: 0.0002, paint: C.AMBER, back: C.AMBER },
  );
  q.lathe(
    [
      [0.005, -0.0008],
      [0.005, 0.002],
      [0, 0.0025],
    ],
    { matrix: at(0, 0, 0, Math.PI / 2), paint: C.FRAME, segments: 12 },
  );
});

// --- Below the sill ------------------------------------------------------
p.pair((s) => {
  // Side wall, ribbed and padded.
  const wall = facing(V(0.68, -0.55, -0.82), V(0.68, -0.55, 0.3), V(0, -0.55, -0.26));
  p.box(0.72, 1.2, 0.02, move(wall, 0, 0, -0.03), C.DEEP, 0.005);
  p.box(0.16, 0.5, 0.026, move(wall, 0, -0.1, 0), C.HIDE, 0.012);
  // Console with the control stick's bellows.
  p.loft(
    [
      { z: 0.28, w: 0.3, h: 0.3 },
      { z: -0.52, w: 0.3, h: 0.3 },
      { z: -0.6, w: 0.28, h: 0.22, y: -0.04 },
    ],
    { matrix: at(0.52, -0.655, 0), paint: C.SHELL, bevel: 0.014 },
  );
  p.box(0.25, 0.5, 0.012, at(0.52, -0.503, -0.2, -Math.PI / 2), C.DASH, 0.005);
  for (const x of [0.41, 0.63])
    for (const z of [-0.4, -0.2, 0.02]) p.bolt(V(x, -0.497, z), V(0, 1, 0), 0.0065, C.STEEL);
  p.lathe(
    [
      [0.052, 0],
      [0.054, 0.008],
      [0.044, 0.014],
      [0.047, 0.022],
      [0.036, 0.028],
      [0.039, 0.036],
      [0.027, 0.043],
      [0.024, 0.052],
    ],
    { matrix: at(0.44, -0.5, -0.46), paint: C.RUBBER, segments: 22 },
  );
  // Rotary selectors and a lever behind the stick.
  for (let i = 0; i < 3; i++) {
    p.lathe(
      [
        [0.018, 0],
        [0.018, 0.004],
        [0.013, 0.006],
        [0.0115, 0.02],
        [0, 0.021],
      ],
      { matrix: at(0.58, -0.497, -0.36 + i * 0.07), paint: C.RUBBER, segments: 14 },
    );
    if (s > 0) {
      label(['GAIN', 'ZERO', 'TRIM'][i], at(0.615, -0.4965, -0.36 + i * 0.07, -Math.PI / 2));
      label(['CABIN', 'PUMP', 'HEAT'][i], at(-0.615, -0.4965, -0.36 + i * 0.07, -Math.PI / 2));
    }
    p.box(
      0.0022,
      0.004,
      0.02,
      at(0.58, -0.4755, -0.36 + i * 0.07, 0, i * 0.9 - 0.6 * s),
      C.BONE,
      0.0006,
    );
  }
  p.box(0.02, 0.012, 0.15, at(0.5, -0.495, -0.12), C.VOID, 0.003);
  p.rod(V(0.5, -0.5, -0.14), V(0.5, -0.415, -0.17), 0.006, C.STEEL);
  p.lathe(
    [
      [0.006, 0],
      [0.018, 0.008],
      [0.018, 0.026],
      [0.01, 0.034],
      [0, 0.034],
    ],
    { matrix: at(0.5, -0.425, -0.167, -0.3), paint: s > 0 ? C.RED : C.RUBBER, segments: 16 },
  );
  // Wiring loom clipped to the wall, up into the post.
  p.tube(
    [
      V(0.65, -0.62, -0.1),
      V(0.64, -0.36, -0.3),
      V(0.6, -0.27, -0.56),
      V(0.545, -0.2, -0.735),
      V(0.5, -0.06, -0.742),
    ],
    0.0075,
    { paint: C.RUBBER, segments: 8, steps: 34 },
  );
  p.tube(
    [
      V(0.655, -0.6, -0.14),
      V(0.65, -0.34, -0.33),
      V(0.612, -0.25, -0.57),
      V(0.56, -0.185, -0.725),
      V(0.505, 0.02, -0.69),
    ],
    0.005,
    { paint: s > 0 ? C.AMBER : C.BRASS, segments: 8, steps: 34 },
  );
  for (const q of [V(0.643, -0.35, -0.315), V(0.607, -0.26, -0.565)])
    p.box(0.034, 0.016, 0.03, at(q.x, q.y, q.z, 0.5, 0.4), C.STEEL, 0.004);
  // Grab handle on the rear post.
  p.tube(
    [
      V(0.6, -0.08, -0.22),
      V(0.57, -0.06, -0.225),
      V(0.545, 0.04, -0.215),
      V(0.53, 0.16, -0.205),
      V(0.545, 0.19, -0.19),
    ],
    0.011,
    { paint: C.SAND, segments: 10, steps: 24 },
  );
});

// Centre pedestal between the pilot's knees.
p.loft(
  [
    { z: -0.6, w: 0.3, h: 0.26, y: -0.02 },
    { z: -0.5, w: 0.28, h: 0.2, y: -0.02 },
    { z: -0.3, w: 0.2, h: 0.12, y: -0.06 },
  ],
  { matrix: at(0, -0.56, 0), paint: C.SHELL, bevel: 0.014 },
);
for (let i = 0; i < 3; i++) {
  const m = at(-0.06 + i * 0.06, -0.474, -0.47, -1.1);
  p.box(0.034, 0.034, 0.012, m, C.RUBBER, 0.004);
  p.box(0.024, 0.005, 0.002, move(m, 0, 0.004, 0.0065), i === 1 ? C.AMBER : C.BONE, 0.0005);
}
// Ribbed kick panel closes the space under the displays.
{
  const kick = at(0, -0.6, -0.71, 0.14);
  p.box(1.3, 0.5, 0.02, kick, C.DEEP, 0.005);
  for (let i = 0; i < 9; i++)
    p.box(0.02, 0.48, 0.03, move(kick, -0.52 + i * 0.13, 0, 0.01), C.SHELL, 0.006);
  for (const [y, r, tone] of [
    [0.1, 0.012, C.BRASS],
    [0.062, 0.009, C.STEEL],
    [0.032, 0.009, C.RUBBER],
  ])
    p.tube(
      [
        spot(kick, -0.6, y, 0.04),
        spot(kick, -0.2, y, 0.045),
        spot(kick, 0.2, y, 0.045),
        spot(kick, 0.6, y, 0.04),
      ],
      r,
      {
        paint: tone,
        segments: 10,
        steps: 10,
      },
    );
  for (const x of [-0.39, -0.24, 0.24, 0.39])
    p.box(0.022, 0.12, 0.03, move(kick, x, 0.064, 0.044), C.FRAME, 0.005);
}
// Floor, bulkhead and back wall close the cabin for light and occlusion.
p.box(1.5, 0.03, 1.3, at(0, -1, -0.2), C.VOID, 0.005);
p.box(1.5, 0.8, 0.03, at(0, -0.63, -0.86), C.VOID, 0.005);
p.box(1.5, 1.5, 0.03, at(0, -0.25, 0.34), C.DEEP, 0.005);
p.box(1.3, 0.03, 0.6, at(0, 0.455, 0.06), C.DEEP, 0.005);

// --- Control sticks and the hands on them ---------------------------------
/** Gloved hand closed around an upright grip. Local +Y runs up the grip. */
function glove(q, side) {
  const x = (v) => v * side;
  // Back of the hand sits outboard, knuckles forward.
  q.loft(
    [
      { z: 0.052, w: 0.05, h: 0.062, y: -0.004 },
      { z: 0.02, w: 0.058, h: 0.084 },
      { z: -0.02, w: 0.05, h: 0.09, y: 0.002 },
      { z: -0.034, w: 0.034, h: 0.084, y: 0.002 },
    ],
    { matrix: at(x(0.026), 0.052, 0.004, 0, x(0.12)), paint: C.HIDE, bevel: 0.02, tess: 0.02 },
  );
  for (let i = 0; i < 4; i++) {
    const y = 0.086 - i * 0.0225;
    const r = [0.0105, 0.0112, 0.0108, 0.0094][i];
    const out = i === 0 ? 0.006 : 0;
    q.tube(
      [
        V(x(0.036), y, -0.016),
        V(x(0.03), y + 0.001, -0.042 - out),
        V(x(0.002), y - 0.001, -0.049 - out),
        V(x(-0.024), y - 0.004, -0.034),
        V(x(-0.028), y - 0.005, -0.01),
      ],
      (t) => r * (1 - 0.22 * t * t),
      { paint: C.HIDE, segments: 10, steps: 18 },
    );
    // Armoured knuckle plate.
    q.box(0.017, 0.017, 0.01, at(x(0.038), y, -0.036, 0, x(0.75)), C.DASH, 0.004);
  }
  q.tube(
    [
      V(x(0.018), 0.07, 0.034),
      V(x(-0.006), 0.09, 0.034),
      V(x(-0.024), 0.104, 0.016),
      V(x(-0.026), 0.112, -0.004),
    ],
    (t) => 0.0128 * (1 - 0.2 * t),
    { paint: C.HIDE, segments: 10, steps: 14 },
  );
  // Cuff and sleeve running back toward the pilot's elbow.
  const wrist = V(x(0.03), 0.044, 0.05);
  const elbow = V(x(0.1), -0.075, 0.36);
  const m = facing(wrist, elbow, V(0, 1, 0.2));
  q.box(0.062, 0.05, 0.056, move(m, 0, -0.135, 0), C.HIDE, 0.02);
  q.box(0.066, 0.014, 0.06, move(m, 0, -0.128, 0), C.DASH, 0.006);
  q.tube(
    [
      wrist.clone().lerp(elbow, 0.1),
      wrist.clone().lerp(elbow, 0.3),
      wrist.clone().lerp(elbow, 0.62),
      elbow,
    ],
    (t) => 0.034 + 0.018 * t + 0.0016 * Math.sin(t * 46),
    { paint: C.WOOL, segments: 16, steps: 46 },
  );
}

for (const side of [-1, 1]) {
  const base = V(side * 0.44, -0.447, -0.46);
  const stick = rig.part(side < 0 ? 'Stick_L' : 'Stick_R', cabin, base);
  const q = stick.part;
  q.rod(V(0, -0.02, 0), V(0, 0.05, 0.006), 0.011, C.STEEL);
  q.with(at(0, 0.046, 0.004, 0.12, side * 0.2), () => {
    q.loft(
      [
        { z: 0, w: 0.036, h: 0.044 },
        { z: -0.03, w: 0.034, h: 0.04 },
        { z: -0.08, w: 0.031, h: 0.037 },
        { z: -0.108, w: 0.036, h: 0.046 },
        { z: -0.132, w: 0.044, h: 0.056, y: -0.006 },
        { z: -0.142, w: 0.034, h: 0.042, y: -0.006 },
      ],
      { matrix: at(0, 0, 0, Math.PI / 2), paint: C.RUBBER, bevel: 0.011, tess: 0.02 },
    );
    // Thumb switches on the head of the grip.
    q.lathe(
      [
        [0.008, 0],
        [0.008, 0.005],
        [0.0055, 0.007],
        [0, 0.007],
      ],
      { matrix: at(side * -0.008, 0.141, -0.012), paint: C.RED, segments: 12 },
    );
    q.box(0.01, 0.008, 0.01, at(side * 0.01, 0.144, 0.004), C.STEEL, 0.003);
    glove(q, side);
  });
}

// --- A pair of name tags on a ball chain -----------------------------------
const tags = rig.part('Tags', cabin, V(0.315, 0.272, -0.59));
{
  const q = tags.part;
  for (let i = 0; i < 12; i++)
    for (const s of [-1, 1])
      q.lathe(
        [
          [0, -0.0016],
          [0.0015, -0.0008],
          [0.0015, 0.0008],
          [0, 0.0016],
        ],
        {
          matrix: at(s * 0.0042 * Math.sin((i / 11) * Math.PI), -i * 0.0046, 0),
          paint: C.STEEL,
          segments: 6,
        },
      );
  for (const [dx, turn, z] of [
    [-0.004, 0.16, 0],
    [0.005, -0.12, 0.0022],
  ]) {
    const outline = [];
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      outline.push([
        Math.cos(a) * 0.0105,
        Math.sin(a) * 0.0105 + Math.sign(Math.sin(a) + 1e-9) * 0.009,
      ]);
    }
    q.plate(outline, {
      matrix: at(dx, -0.07, z, 0, 0.25, turn),
      thick: 0.0016,
      bevel: 0.0005,
      paint: C.STEEL,
      back: C.STEEL,
    });
  }
}

const { bytes, triangles } = await writeGLB(rig, {
  reach: 0.34,
  extras: {
    panes: PANES.map((quad) => quad.map((v) => v.toArray())),
    screens: SCREENS,
    lamps: LAMPS,
    labels: LABELS,
    gauge: gaugeAt.toArray(),
  },
});
const out = fileURLToPath(new URL('../../public/assets/models/mech/cockpit.glb', import.meta.url));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, bytes);
console.log(`cockpit: ${triangles} triangles, ${(bytes.length / 1024).toFixed(0)} KiB`);
