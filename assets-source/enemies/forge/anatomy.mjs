/** Shared anatomy: what makes every machine read as the same faction. */
import { PAINT, V, at } from './kit.mjs';

const P = PAINT;
const rad = (d) => (d * Math.PI) / 180;
const pow = (v, e) => Math.sign(v) * Math.abs(v) ** e;

/**
 * One overlapping dorsal plate. `z` is the front edge, `len` runs to the rear,
 * `w`/`h` are the half width and height of the arch it is bent over.
 */
export function band(part, o) {
  const {
    z,
    len,
    w,
    h,
    y = 0,
    x = 0,
    phi = 1.28,
    nose = 0.08,
    tail = 0.12,
    lift = 0.05,
    sink = 0.06,
    taper = 0,
    thick = 0.045,
    bevel = 0.013,
    square = 0.72,
    paint = P.SHELL,
    rim,
    matrix,
    tess = 0.1,
    keel,
    studs = 0,
  } = o;
  const S = phi * w;
  const surface = (s, t) => {
    const u = t / len;
    const k = 1 - taper * u;
    const a = s / w;
    return V(
      x + pow(Math.sin(a), square) * w * k,
      y +
        pow(Math.cos(a), square) * h * k +
        lift * Math.max(0, u) ** 1.6 -
        // The front edge dives under the plate ahead of it.
        sink * Math.max(0, 1 - Math.max(0, u + nose / len) / 0.5) ** 2,
      z + t,
    );
  };
  const warp = (s, t, d) => {
    const p = surface(s, t),
      e = 0.004;
    const n = surface(s + e, t)
      .sub(surface(s - e, t))
      .cross(surface(s, t + e).sub(surface(s, t - e)))
      .normalize();
    if (n.dot(V(p.x - x, p.y - y, 0)) < 0) n.negate();
    return p.addScaledVector(n, d);
  };
  const half = [
    [0, -nose],
    [S * 0.42, -nose * 0.45],
    [S * 0.86, len * 0.06],
    [S, len * 0.22],
    [S * 0.97, len * 0.72],
    [S * 0.78, len * 0.98],
    [S * 0.4, len + tail * 0.42],
    [0, len + tail],
  ];
  const outline = [
    ...half,
    ...half
      .slice(1, -1)
      .reverse()
      .map(([a, b]) => [-a, b]),
  ];
  part.plate(outline, { thick, bevel, warp, paint, rim, matrix, tess });
  if (keel) {
    // A raised strip down the middle, flanked by two access panels.
    const raise = (s, t, d) => warp(s, t, d + thick * 0.5);
    const strip = { thick: thick * 0.5, bevel: bevel * 0.7, matrix, tess, warp: raise };
    const k = w * 0.1;
    part.plate(
      [
        [-k, len * 0.2],
        [0, len * 0.1],
        [k, len * 0.2],
        [k * 1.25, len * 0.96],
        [0, len + tail * 0.72],
        [-k * 1.25, len * 0.96],
      ],
      { ...strip, paint: keel, back: keel },
    );
    for (const s of [-1, 1])
      part.plate(
        [
          [s * S * 0.3, len * 0.4],
          [s * S * 0.6, len * 0.44],
          [s * S * 0.6, len * 0.76],
          [s * S * 0.47, len * 0.88],
          [s * S * 0.3, len * 0.88],
        ],
        { ...strip, paint, back: paint },
      );
  }
  if (studs)
    part.with(matrix ?? at(0, 0, 0), () => {
      for (const s of [-1, 1])
        for (let i = 0; i < studs; i++) {
          const a = s * S * (0.36 + (i / Math.max(1, studs - 1)) * 0.46),
            t = len * 0.95 - Math.abs(a / S) * len * 0.12;
          const p = warp(a, t, thick * 0.5);
          part.bolt(p, warp(a, t, thick).sub(p).normalize(), 0.014 + thick * 0.08, P.STEEL);
        }
    });
  return part;
}

/** Bone face, split down the middle and across the eyes by lantern light. */
export function mask(
  part,
  { matrix, s = 1, horn = 0.06, jaw = 0.3, curve = 0.9, eyes = true, paint = P.BONE },
) {
  const bend = (x, y, d) => V(x, y, curve * x * x + 0.28 * y * y - 0.16 * y - d);
  const face = { thick: 0.05, bevel: 0.012, warp: bend, paint, rim: paint, tess: 0.07 };
  part.with(matrix, () => {
    part.with(at(0, 0, 0, 0, 0, 0, s), () => {
      part.pair(() => {
        part.plate(
          [
            [0.022, 0.1],
            [0.03, 0.235],
            [0.12, 0.3 + horn],
            [0.2, 0.25],
            [0.31, 0.2 + horn * 0.7],
            [0.3, 0.1],
            [0.17, 0.06],
            [0.06, 0.02],
          ],
          face,
        );
        part.plate(
          [
            [0.022, 0.055],
            [0.07, -0.03],
            [0.18, 0.012],
            [0.285, 0.05],
            [0.25, -0.09],
            [0.15, -jaw * 0.72],
            [0.06, -jaw],
            [0.022, -jaw * 0.8],
          ],
          face,
        );
        if (eyes) {
          // A thin angled lamp recessed between brow and cheek.
          part.plate(
            [
              [0.07, 0.0],
              [0.17, 0.035],
              [0.275, 0.075],
              [0.275, 0.092],
              [0.16, 0.055],
              [0.075, 0.015],
            ],
            {
              thick: 0.02,
              bevel: 0.003,
              paint: P.CORE,
              back: P.CORE,
              tess: 0.08,
              warp: (x, y, d) => bend(x, y, d - 0.006),
            },
          );
        }
      });
      // The dark skull that seats both halves, and the lit slit between them.
      part.loft(
        [
          { z: 0.02, w: 0.5, h: 0.44, y: -0.01, top: 0.8, bot: 0.5 },
          { z: 0.16, w: 0.56, h: 0.5, y: 0.0, top: 0.85, bot: 0.6 },
        ],
        { matrix: at(0, 0, 0.015), paint: P.FRAME, bevel: 0.03 },
      );
      part.box(0.024, 0.3, 0.02, at(0, 0.02, 0.012, 0.1), P.CORE, 0.004);
    });
  });
  return part;
}

/** Caged reactor. Goes dark when the machine dies. Local +Y is the axis. */
export function lantern(part, { matrix, r, h, ribs = 6, cap = P.BONE }) {
  part.with(matrix, () => {
    const g = r * 0.72;
    part.lathe(
      [
        [g * 0.82, 0.02],
        [g, h * 0.16],
        [g, h * 0.84],
        [g * 0.82, h - 0.02],
      ],
      { paint: P.CORE, segments: 18 },
    );
    for (const y of [0.34, 0.62]) {
      part.lathe(
        [
          [g, h * y],
          [g * 1.06, h * y + 0.006],
          [g * 1.06, h * y + 0.022],
          [g, h * y + 0.028],
        ],
        { paint: P.FRAME, segments: 18 },
      );
    }
    const end = (flip, paint) =>
      part.lathe(
        [
          [r * 0.2, -0.05],
          [r * 0.82, -0.05],
          [r * 0.98, -0.034],
          [r, 0.02],
          [r * 0.9, 0.04],
          [r * 0.4, 0.04],
        ],
        {
          matrix: flip ? at(0, h, 0, Math.PI) : undefined,
          paint: P.FRAME,
          paints: [paint, paint],
          segments: 18,
        },
      );
    end(false, P.FRAME);
    end(true, cap);
    for (let i = 0; i < ribs; i++) {
      const a = ((i + 0.5) / ribs) * Math.PI * 2;
      const c = Math.cos(a) * r * 0.9,
        s = Math.sin(a) * r * 0.9;
      part.tube(
        [V(c * 0.95, 0, s * 0.95), V(c * 1.14, h * 0.5, s * 1.14), V(c * 0.95, h, s * 0.95)],
        r * 0.085,
        { paint: P.SHELL, segments: 6, steps: 5 },
      );
    }
  });
  return part;
}

/** Barrel along -Z from the local origin. */
export function barrel(part, { len, r, matrix, brake = true, sleeve = P.BONE, jacket = P.NIGHT }) {
  part.with(matrix, () => {
    part.lathe(
      [
        [r * 1.75, 0],
        [r * 1.9, 0.03],
        [r * 1.9, len * 0.1],
        [r * 1.5, len * 0.12],
        [r * 1.5, len * 0.3],
        [r * 1.22, len * 0.32],
        [r * 1.14, len * 0.46],
        [r * 1.42, len * 0.47],
        [r * 1.5, len * 0.485],
        [r * 1.5, len * 0.6],
        [r * 1.4, len * 0.612],
        [r * 1.06, len * 0.622],
        [r, len * 0.93],
        [r * 0.55, len * 0.93],
      ],
      {
        matrix: at(0, 0, 0, -Math.PI / 2),
        segments: 18,
        tess: 0.35,
        paints: [
          P.FRAME,
          P.FRAME,
          P.FRAME,
          jacket,
          jacket,
          P.STEEL,
          P.STEEL,
          sleeve,
          sleeve,
          sleeve,
          P.STEEL,
          P.STEEL,
          P.STEEL,
        ],
      },
    );
    for (let i = 0; i < 4; i++)
      part.lathe(
        [
          [r * 1.52, 0],
          [r * 1.62, 0.006],
          [r * 1.62, 0.022],
          [r * 1.52, 0.028],
        ],
        { matrix: at(0, 0, -len * (0.15 + i * 0.038), -Math.PI / 2), paint: P.FRAME, segments: 16 },
      );
    if (brake) {
      const b = len * 0.9;
      for (const z of [0, 0.4, 0.8])
        part.loft(
          [
            { z: -b - r * z * 4.2, w: r * 3.7, h: r * 2.5 },
            { z: -b - r * (z * 4.2 + 0.95), w: r * 3.4, h: r * 2.35 },
          ],
          { paint: z ? P.FRAME : P.NIGHT, bevel: r * 0.36 },
        );
      part.rod(V(0, 0, -b), V(0, 0, -b - r * 4.6), r * 1.12, P.FRAME, { segments: 14 });
      part.rod(V(0, 0, -b - r * 4.45), V(0, 0, -b - r * 4.64), r * 0.62, P.RUBBER);
    } else {
      part.rod(V(0, 0, -len * 0.92), V(0, 0, -len), r * 1.28, P.NIGHT, { segments: 14 });
      part.rod(V(0, 0, -len * 0.99), V(0, 0, -len - 0.004), r * 0.66, P.RUBBER);
    }
  });
  return part;
}

/** Joint drum along X, with a recessed hub and studs. */
export function drum(part, p, r, width, { face = P.SLATE, studs = 7 } = {}) {
  const h = width / 2;
  const side = [
    [0, -h],
    [r * 0.3, -h],
    [r * 0.34, -h - 0.012],
    [r * 0.5, -h - 0.012],
    [r * 0.54, -h + 0.016],
    [r * 0.8, -h + 0.016],
    [r * 0.84, -h - 0.006],
    [r * 0.95, -h - 0.006],
    [r, -h + 0.014],
    [r, -h * 0.34],
    [r * 0.92, -h * 0.3],
  ];
  const tones = [P.COPPER, P.STEEL, P.STEEL, P.FRAME, P.FRAME, P.STEEL, face, face, face, P.FRAME];
  part.lathe([...side, ...side.map(([a, b]) => [a, -b]).reverse()], {
    matrix: at(p.x, p.y, p.z, 0, 0, Math.PI / 2),
    segments: 22,
    paints: [...tones, P.STEEL, ...tones.slice().reverse()],
  });
  for (const s of [-1, 1])
    for (let i = 0; i < studs; i++) {
      const a = (i / studs) * Math.PI * 2;
      part.bolt(
        V(p.x + s * (h - 0.016), p.y + Math.cos(a) * r * 0.67, p.z + Math.sin(a) * r * 0.67),
        V(s, 0, 0),
        r * 0.07,
      );
    }
}

/** Articulated blade leg with hip, knee, ankle and a three-toed talon. */
export function leg(rig, chassis, ride, o) {
  const { id, mount, yaw, femur, tibia, fw, tw, foot, spur = 0.3, piston = true } = o;
  const { guard = P.BONE, plates = P.SHELL } = o;
  const base = `Leg_${id}_`;
  const root = rig.node(base + 'Root', chassis, V(...mount), rad(yaw));
  const hip = rig.node(base + 'Hip', root);
  const fv = V(0, femur[0], -femur[1]);
  const clear = Math.max(0.15, tw * 0.95);
  const ground = -(ride + mount[1] + fv.y);
  const tv = V(0, ground + clear, -tibia);
  const knee = rig.node(base + 'Knee', hip, fv);
  const ankle = rig.node(base + 'Foot', knee, tv);

  // --- Thigh
  const upper = rig.part(base + 'Upper', hip).part;
  const fa = Math.atan2(fv.y, -fv.z),
    fl = fv.length();
  drum(upper, V(), fw * 0.8, fw * 1.2);
  upper.rod(V(0, 0, 0), fv, fw * 0.3, P.FRAME);
  upper.with(at(0, 0, 0, fa), () => {
    upper.loft(
      [
        { z: -fw * 0.45, y: 0, w: fw * 0.62, h: fw * 0.6 },
        { z: -fl * 0.45, y: 0.01, w: fw * 0.72, h: fw * 0.66 },
        { z: -fl + tw * 0.7, y: 0, w: fw * 0.5, h: fw * 0.46 },
      ],
      { paint: P.NIGHT, bevel: 0.022, belly: P.FRAME },
    );
    upper.pair(() =>
      upper.rod(
        V(fw * 0.43, -fw * 0.1, -fw * 0.3),
        V(fw * 0.4, -fw * 0.1, -fl + tw * 0.4),
        fw * 0.07,
        P.STEEL,
        { segments: 8 },
      ),
    );
    // Overlapping thigh scales, shingled toward the knee.
    const n = fl > 1.15 ? 3 : 2;
    for (let i = n - 1; i >= 0; i--) {
      const len = (fl * 0.9) / n;
      const u = i / n;
      band(upper, {
        z: -fl * 0.97 + len * i + (i ? -0.03 : 0.05),
        len: len * 1.02,
        w: fw * (0.5 + 0.14 * Math.sin((u + 0.22) * Math.PI)),
        h: fw * (0.5 + 0.12 * u) + 0.014,
        y: fw * 0.06,
        phi: 1.4,
        nose: Math.min(0.05, len * 0.16),
        tail: fw * 0.35,
        lift: 0.028,
        sink: i ? 0.045 : 0.01,
        thick: 0.034,
        bevel: 0.01,
        paint: i === 0 ? guard : plates,
        tess: 0.08,
      });
    }
  });
  drum(upper, fv, tw * 0.94, fw * 1.02, { face: plates });
  // Knee spur: the tall blade in every silhouette.
  upper.plate(
    [
      [-tw * 0.75, 0.02],
      [-tw * 0.2, tw * 0.95],
      [tw * 0.3, spur],
      [tw * 0.36, spur * 0.97],
      [tw * 0.42, tw * 0.7],
      [tw * 0.9, -tw * 0.1],
      [tw * 0.2, -tw * 0.2],
    ],
    {
      matrix: at(fv.x, fv.y, fv.z),
      thick: tw * 0.26,
      bevel: tw * 0.085,
      paint: guard,
      back: guard,
      tess: 0.09,
      warp: (u, v, d) => V(d, v, -u + v * 0.1),
    },
  );

  // --- Shin
  const lower = rig.part(base + 'Lower', knee).part;
  const ta = Math.atan2(tv.y, -tv.z),
    tl = tv.length();
  lower.rod(V(), tv, tw * 0.26, P.FRAME);
  lower.with(at(0, 0, 0, ta), () => {
    lower.loft(
      [
        { z: tw * 0.35, y: tw * 0.28, w: tw * 0.5, h: tw * 0.5 },
        { z: -tl * 0.1, y: tw * 0.2, w: tw * 0.98, h: tw * 1.05 },
        { z: -tl * 0.3, y: tw * 0.2, w: tw * 0.94, h: tw * 1.15 },
        { z: -tl * 0.62, y: tw * 0.12, w: tw * 0.66, h: tw * 0.82 },
        { z: -tl * 0.93, y: tw * 0.02, w: tw * 0.4, h: tw * 0.46 },
      ],
      { paint: plates, bevel: 0.026, trim: P.SLATE, belly: P.NIGHT, tess: 0.14 },
    );
    // Shin guard stands proud of the casing so it throws its own shadow line.
    band(lower, {
      z: -tl * 0.5,
      len: tl * 0.46,
      w: tw * 0.58,
      h: tw * 0.42,
      y: tw * 0.5,
      phi: 1.12,
      nose: tl * 0.14,
      tail: 0.03,
      lift: 0.02,
      sink: 0,
      thick: 0.03,
      bevel: 0.009,
      paint: guard,
      tess: 0.08,
    });
    lower.pair(() => {
      lower.box(0.016, tw * 0.5, tl * 0.26, at(tw * 0.43, tw * 0.1, -tl * 0.45), P.FRAME, 0.004);
      for (const z of [0.36, 0.45, 0.54])
        lower.bolt(V(tw * 0.45, tw * 0.1, -tl * z), V(1, 0, 0), 0.013);
    });
    for (const [side, r, paint] of [
      [1, 0.017, P.RUBBER],
      [-1, 0.013, P.COPPER],
    ])
      lower.tube(
        [
          V(side * tw * 0.3, -tw * 0.48, 0),
          V(side * tw * 0.34, -tw * 0.76, -tl * 0.21),
          V(side * tw * 0.2, -tw * 0.53, -tl * 0.53),
          V(0, -tw * 0.2, -tl * 0.8),
        ],
        r,
        { paint, segments: 6, steps: 12 },
      );
  });

  // --- Talon. The toes rest exactly on the neutral ground plane.
  const shoe = rig.part(base + 'Shoe', ankle).part;
  drum(shoe, V(), tw * 0.46, tw * 0.86, { studs: 0 });
  shoe.lathe(
    [
      [tw * 0.36, 0],
      [tw * 0.44, -clear * 0.3],
      [tw * 0.6, -clear * 0.72],
      [tw * 0.6, -clear * 0.98],
    ],
    { paint: P.FRAME, segments: 12 },
  );
  const toe = (yawDeg, len, w) =>
    shoe.with(at(0, 0, 0, 0, rad(yawDeg)), () => {
      const s = (z, width, h) => ({ z: -z, y: -clear + h / 2, w: width, h, top: 0.62 });
      shoe.loft(
        [
          s(0, w * 0.72, clear * 0.66),
          s(len * 0.34, w, clear * 0.74),
          s(len * 0.7, w * 0.66, clear * 0.42),
        ],
        { paint: P.NIGHT, trim: plates, bevel: 0.014 },
      );
      shoe.loft(
        [
          s(len * 0.62, w * 0.56, clear * 0.46),
          s(len * 0.86, w * 0.36, clear * 0.24),
          s(len, w * 0.06, 0.018),
        ],
        { paint: P.STEEL, bevel: 0.01 },
      );
    });
  toe(0, foot[0], foot[1]);
  toe(138, foot[0] * 0.62, foot[1] * 0.74);
  toe(-138, foot[0] * 0.62, foot[1] * 0.74);
  rig.node(base + 'Contact', ankle, V(0, -clear, 0));

  if (piston) {
    const sp = fv
      .clone()
      .multiplyScalar(0.46)
      .add(V(0, -fw * 0.5, 0));
    const rp = tv
      .clone()
      .multiplyScalar(0.3)
      .add(V(0, 0.03, tw * 0.5));
    const line = fv.clone().add(rp).sub(sp);
    const sleeve = rig.node(base + 'Sleeve', hip, sp, 0, line);
    const rod = rig.node(base + 'Rod', knee, rp, 0, line.clone().negate());
    const span = line.length();
    const cyl = rig.part(base + 'Cylinder', sleeve).part;
    cyl.rod(V(), V(0, 0, -span * 0.56), fw * 0.19, P.NIGHT);
    cyl.rod(V(0, 0, -span * 0.52), V(0, 0, -span * 0.6), fw * 0.23, P.COPPER);
    cyl.rod(V(-fw * 0.24, 0, 0), V(fw * 0.24, 0, 0), fw * 0.15, P.STEEL, { segments: 10 });
    const ram = rig.part(base + 'Piston', rod).part;
    ram.rod(V(), V(0, 0, -span * 0.64), fw * 0.095, P.STEEL, { segments: 10 });
    ram.rod(V(-tw * 0.28, 0, 0), V(tw * 0.28, 0, 0), fw * 0.14, P.FRAME, { segments: 10 });
  }
}

/** Fixed shoulder the hip drum turns in. */
export function socket(part, [x, y, z], r) {
  part.lathe(
    [
      [r * 0.7, -r * 0.95],
      [r, -r * 0.8],
      [r * 1.06, -r * 0.1],
      [r * 0.96, 0],
      [r * 1.06, r * 0.1],
      [r, r * 0.8],
      [r * 0.72, r * 0.95],
      [0, r * 0.95],
    ],
    {
      matrix: at(x, y, z),
      paints: [P.FRAME, P.NIGHT, P.FRAME, P.FRAME, P.NIGHT, P.SLATE, P.SLATE],
      segments: 18,
    },
  );
}

/** Swept horn, blade tip or antenna. */
export function horn(part, points, r, paint = P.BONE, flat = 0.5) {
  part.tube(points, (t) => r * (1 - t) ** 0.72 + 0.004, { paint, segments: 8, steps: 12, flat });
}
