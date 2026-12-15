import { at, PAINT, Rig, V } from '../../enemies/forge/kit.mjs';
import { createPalette } from './exporter.mjs';

const DEG = Math.PI / 180;
/** Lathe axis turned onto X (hips, knees, ankles, axles). */
const ACROSS = at(0, 0, 0, 0, 0, Math.PI / 2);

/** Revolved joint drum lying across X, with steel hub caps when `hub` is given. */
function drum(part, r, halfW, matrix, paint, hub) {
  part.with(matrix, () => {
    part.lathe(
      [
        [r * 0.84, -halfW],
        [r, -halfW + r * 0.16],
        [r, halfW - r * 0.16],
        [r * 0.84, halfW],
      ],
      { matrix: ACROSS, paint, segments: 18 },
    );
    if (hub) {
      part.lathe(
        [
          [r * 0.4, -halfW - 0.035],
          [r * 0.5, -halfW - 0.008],
          [r * 0.5, halfW + 0.008],
          [r * 0.4, halfW + 0.035],
        ],
        { matrix: ACROSS, paint: hub, segments: 12 },
      );
    }
  });
}

/** Bezelled optic looking along -Z, its glass face at `z`. */
function lens(part, p, x, y, z, r) {
  part.rod(V(x, y, z + 0.05), V(x, y, z - 0.012), r * 1.3, p.FRAME, { segments: 14 });
  part.rod(V(x, y, z), V(x, y, z - 0.03), r, p.OPTIC, { segments: 14 });
}

/** Three smoke dischargers angled up and out. */
function smokeRack(part, p, matrix) {
  part.with(matrix, () => {
    part.box(0.34, 0.08, 0.22, at(0, 0, 0), p.FRAME, 0.015);
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.105;
      part.rod(V(x, 0.02, 0.04), V(x, 0.15, -0.15), 0.044, p.STEEL, { segments: 10 });
    }
  });
}

/** Exhaust stack with a flared steel cap. */
function stack(part, p, x, y, z, h, r) {
  part.rod(V(x, y, z), V(x, y + h, z + 0.07), r, p.FRAME, { segments: 12 });
  part.rod(V(x, y + h - 0.05, z + 0.064), V(x, y + h + 0.06, z + 0.08), r * 1.2, p.STEEL, {
    segments: 12,
  });
}

/** A loft's cross-section at `z`, interpolated between its authored stations. */
function stationAt(stations, z) {
  const s = [...stations].sort((a, b) => a.z - b.z);
  if (z <= s[0].z) return { ...s[0], z };
  for (let i = 0; i + 1 < s.length; i++) {
    const a = s[i],
      b = s[i + 1];
    if (z > b.z) continue;
    const t = (z - a.z) / (b.z - a.z);
    const mix = (k, d) => (a[k] ?? d) + ((b[k] ?? d) - (a[k] ?? d)) * t;
    return {
      z,
      x: mix('x', 0),
      y: mix('y', 0),
      w: mix('w', 0),
      h: mix('h', 0),
      top: mix('top', 1),
      bot: mix('bot', 1),
    };
  }
  return { ...s.at(-1), z };
}

const spanOf = (stations) => {
  const zs = stations.map((st) => st.z);
  return [Math.min(...zs), Math.max(...zs)];
};

/** Panel seams: thin dark rings hugging a loft at fractions of its length. */
function seams(part, stations, { matrix, paint, at: fractions, grow = 0.006, width = 0.014 }) {
  const [z0, z1] = spanOf(stations);
  for (const f of fractions) {
    const st = stationAt(stations, z0 + (z1 - z0) * f);
    const ring = (dz) => ({ ...st, z: st.z + dz, w: st.w + grow * 2, h: st.h + grow * 2 });
    part.loft([ring(width / 2), ring(-width / 2)], { matrix, paint, bevel: width * 0.42 });
  }
}

/**
 * Line riding a loft from end to end: `side` ±1 runs along a flank at its
 * widest line (a pinstripe), `side` 0 runs down the spine (a dorsal seam).
 */
function runner(
  part,
  stations,
  { matrix, paint, side, lift = 0, h = 0.026, from = 0.06, to = 0.94 },
) {
  const [z0, z1] = spanOf(stations);
  const rows = [];
  for (let i = 0; i <= 8; i++) {
    const st = stationAt(stations, z0 + (z1 - z0) * (from + ((to - from) * i) / 8));
    rows.push(
      side
        ? { z: st.z, x: st.x + side * (st.w / 2 + 0.005), y: st.y + lift, w: 0.012, h }
        : { z: st.z, x: st.x, y: st.y + st.h / 2 + 0.004, w: h, h: 0.012 },
    );
  }
  part.loft(rows, { matrix, paint, bevel: 0.004 });
}

/** Armour loft dressed like the Q-07: panel seams, a seam down the roof and pinstriped flanks. */
function armour(part, p, stations, opts) {
  part.loft(stations, opts);
  const { matrix } = opts;
  seams(part, stations, { matrix, paint: p.FRAME, at: [0.3, 0.66] });
  runner(part, stations, { matrix, paint: p.FRAME, side: 0, from: 0.1, to: 0.9 });
  part.pair(() =>
    runner(part, stations, { matrix, paint: p.TRIM, side: 1, lift: 0.03, from: 0.12, to: 0.8 }),
  );
  return part;
}

const BASE_LEGS = {
  rideHeight: 1.385,
  hipX: 0.935,
  hipY: -0.025,
  hipZ: 0.855,
  frontYawDeg: 58,
  rearYawDeg: 138,
  kneeY: 0.48,
  kneeZ: -1.34,
  footZ: -0.985,
  soleOffset: 0.22,
  femurW: 0.3,
  femurH: 0.25,
  tibiaW: 0.27,
  tibiaH: 0.23,
  shoeW: 0.46,
  shoeLen: 0.7,
  /** Forward toes on each foot (2 or 3). */
  toes: 3,
  toeLen: 1,
  spadeSpur: false,
  kneeSpike: false,
  kneeBlade: false,
  hullW: 1.56,
  hullLen: 2.35,
  noseW: 1.04,
  /** Height scale of the upper hull. */
  hullH: 1,
  deckY: 0.24,
};

const legs = (overrides) => ({ ...BASE_LEGS, ...overrides });

/** Top of the upper hull where the turret race sits. */
const turretSeat = (spec) => spec.deckY + 0.26 * spec.hullH;

/**
 * Shared 4-legged walker skeleton conforming to KestrelRig, MechRigContract,
 * MinigunRig's chin mount, and fitGrappleMount hull anchors.
 */
function buildFrameAndLegs(spec, p) {
  const rig = new Rig();
  const root = rig.node('Mech_Root');
  const chassis = rig.node('Chassis', root, V(0, spec.rideHeight, 0));
  const { hullW, hullLen: L, noseW, deckY, hullH: hh } = spec;

  // Main_Frame & Cockpit_Armor stay single-material so fitGrappleMount reads one mesh Box3.
  const mainFrame = rig.part('Main_Frame', chassis).part;
  mainFrame.loft(
    [
      { z: L * 0.56, y: -0.04, w: hullW * 0.74, h: 0.46, top: 0.9, bot: 0.72 },
      { z: L * 0.26, y: -0.08, w: hullW * 0.98, h: 0.56, top: 0.96, bot: 0.74 },
      { z: -L * 0.18, y: -0.1, w: hullW * 0.96, h: 0.56, top: 0.92, bot: 0.76 },
      { z: -L * 0.5, y: -0.1, w: noseW * 1.12, h: 0.46, top: 0.86, bot: 0.7 },
    ],
    { paint: p.FRAME, bevel: 0.034 },
  );
  mainFrame.pair(() => {
    for (const z of [spec.hipZ, -spec.hipZ]) {
      mainFrame.box(0.34, 0.34, 0.42, at(spec.hipX * 0.78, spec.hipY, z), p.FRAME, 0.035);
    }
  });
  // Chin mount: the nose minigun's yoke (MinigunRig PIVOT 0,-0.62,-1.56) bolts to its underside.
  mainFrame.loft(
    [
      { z: -L * 0.4, y: -0.2, w: 0.7, h: 0.4, top: 0.9, bot: 0.8 },
      { z: -1.48, y: -0.3, w: 0.52, h: 0.3, top: 0.9, bot: 0.86 },
      { z: -1.72, y: -0.27, w: 0.4, h: 0.2, top: 0.8, bot: 0.84 },
    ],
    { paint: p.FRAME, bevel: 0.03 },
  );
  // Rear power-pack bay.
  const packBack = L * 0.47 + 0.28;
  mainFrame.box(hullW * 0.62, 0.4, 0.56, at(0, 0.1, L * 0.47), p.FRAME, 0.035);

  const cockpit = rig.part('Cockpit_Armor', chassis).part;
  const hull = [
    { z: L * 0.42, y: deckY - 0.05, w: hullW * 0.8, h: 0.42 * hh, top: 0.8, bot: 0.96 },
    { z: L * 0.08, y: deckY + 0.03 * hh, w: hullW * 0.9, h: 0.52 * hh, top: 0.78, bot: 0.98 },
    { z: -L * 0.32, y: deckY + 0.02 * hh, w: noseW * 1.2, h: 0.48 * hh, top: 0.66, bot: 0.95 },
    { z: -L * 0.6, y: deckY - 0.08, w: noseW * 0.88, h: 0.32 * hh, top: 0.54, bot: 0.9 },
    { z: -L * 0.7, y: deckY - 0.15, w: noseW * 0.62, h: 0.16 * hh, top: 0.5, bot: 0.86 },
  ];
  cockpit.loft(hull, { paint: p.ARMOR, bevel: 0.03 });
  // Flank sponsons between the hips; the grapple pods seat just outboard of them.
  cockpit.pair(() => {
    cockpit.loft(
      [
        { z: L * 0.3, y: 0, w: 0.22, h: 0.3 * hh, top: 0.62, bot: 1 },
        { z: 0, y: 0.01, w: 0.26, h: 0.36 * hh, top: 0.6, bot: 1 },
        { z: -L * 0.28, y: 0, w: 0.22, h: 0.3 * hh, top: 0.6, bot: 1 },
      ],
      { matrix: at(hullW * 0.46, deckY - 0.12, 0, 0, 0, -0.14), paint: p.ARMOR, bevel: 0.024 },
    );
  });

  // Pilot view sits inside the forward upper cowl looking along -Z.
  rig.node('CameraAnchor', chassis, V(0, deckY + 0.32 * hh, -0.88));

  const trim = rig.part('Hull_Detail', chassis).part;
  // Panel seams and the roof seam live here, so Cockpit_Armor stays one material.
  seams(trim, hull, { paint: p.FRAME, at: [0.22, 0.5, 0.76] });
  runner(trim, hull, { paint: p.FRAME, side: 0, from: 0.04, to: 0.62 });
  // Visor strip across the prow face and paired headlamps.
  trim.box(noseW * 0.44, 0.05, 0.04, at(0, deckY - 0.15, -L * 0.7 - 0.012), p.OPTIC, 0.008);
  trim.pair(() => {
    lens(trim, p, noseW * 0.3, deckY - 0.17, -L * 0.62 - 0.03, 0.04);
    // Sponson cooling louvres and a painted unit stripe.
    trim.louvres(
      0.36,
      0.13,
      4,
      at(hullW * 0.46 + 0.125, deckY - 0.1, L * 0.12, 0, Math.PI / 2, 0.14),
      { paint: p.TRIM, slat: p.STEEL },
    );
    trim.box(
      0.04,
      0.07,
      L * 0.26,
      at(hullW * 0.46 + 0.13, deckY + 0.04, -L * 0.14, 0, 0, -0.14),
      p.TRIM,
      0.01,
    );
  });
  // Rear radiator and twin thruster nozzles on the power-pack bay.
  trim.louvres(hullW * 0.4, 0.2, 5, at(0, 0.14, packBack + 0.01), {
    paint: p.FRAME,
    slat: p.STEEL,
  });
  trim.pair(() => {
    trim.lathe(
      [
        [0.12, 0],
        [0.14, 0.04],
        [0.1, 0.16],
        [0.06, 0.14],
      ],
      {
        matrix: at(hullW * 0.26, -0.02, packBack - 0.04, Math.PI / 2),
        paint: p.STEEL,
        segments: 12,
      },
    );
    trim.lathe(
      [
        [0.06, 0.08],
        [0.07, 0.15],
        [0.0, 0.15],
      ],
      {
        matrix: at(hullW * 0.26, -0.02, packBack - 0.04, Math.PI / 2),
        paint: p.OPTIC,
        segments: 10,
      },
    );
  });

  // Leg linkage: exact calibration keeps Leg_Contact and the bottom of Leg_Shoe on y = 0.
  const { hipX, hipY, hipZ, frontYawDeg, rearYawDeg, kneeY, kneeZ, footZ, soleOffset: so } = spec;
  const { femurW: fw, femurH: fh, tibiaW: tw, tibiaH: th } = spec;
  const footY = -(spec.rideHeight + hipY + kneeY - so);
  const femurLen = Math.hypot(kneeY, kneeZ);
  const shinLen = Math.hypot(footY, footZ);
  const femurPitch = Math.atan2(kneeY, -kneeZ);
  const shinPitch = Math.atan2(footY, -footZ);
  const onShin = (t) => V(0, footY * t, footZ * t);
  const hipR = Math.max(0.15, fw * 0.62);
  const kneeR = Math.max(0.13, tw * 0.6);
  const sleeveR = Math.max(0.058, fw * 0.22);

  const sleeveLocal = V(0, 0.015, kneeZ * 0.42);
  const rodInKnee = V(0, footY * 0.45, footZ * 0.26);
  const rodInHip = V(0, kneeY + rodInKnee.y, kneeZ + rodInKnee.z);
  const aimSleeveToRod = rodInHip.clone().sub(sleeveLocal);
  const aimRodToSleeve = sleeveLocal.clone().sub(rodInHip);
  const strokeMid = aimSleeveToRod.length();

  const legCorners = [
    ['FL', -hipX, -hipZ, frontYawDeg * DEG],
    ['FR', hipX, -hipZ, -frontYawDeg * DEG],
    ['RL', -hipX, hipZ, rearYawDeg * DEG],
    ['RR', hipX, hipZ, -rearYawDeg * DEG],
  ];

  let sharedUpper, sharedSleeve, sharedLower, sharedRod, sharedShoe;

  for (const [id, lx, lz, yaw] of legCorners) {
    const isTemplate = id === 'FL';
    const legRoot = rig.node(`Leg_${id}_Root`, chassis, V(lx, hipY, lz), yaw);
    const hip = rig.node(`Leg_${id}_Hip`, legRoot);

    // Thigh: hip actuator drum and a full-length armored beam, dark underneath.
    const upperNode = isTemplate
      ? rig.part(`Leg_${id}_Upper`, hip)
      : rig.node(`Leg_${id}_Upper`, hip);
    if (isTemplate) {
      sharedUpper = upperNode;
      const u = upperNode.part;
      drum(u, hipR, fw * 0.64, at(0, 0, 0), p.FRAME, p.STEEL);
      const F = femurLen;
      const thigh = [
        { z: F * 0.4, y: 0.02, w: fw, h: fh * 1.04, top: 0.74, bot: 0.9 },
        { z: F * 0.12, y: 0.05, w: fw * 1.14, h: fh * 1.2, top: 0.76, bot: 0.9 },
        { z: -F * 0.2, y: 0.04, w: fw * 1.02, h: fh * 1.08, top: 0.72, bot: 0.9 },
        { z: -F * 0.42, y: 0.02, w: fw * 0.8, h: fh * 0.86, top: 0.66, bot: 0.86 },
      ];
      const thighAt = at(0, kneeY * 0.5, kneeZ * 0.5, femurPitch);
      armour(u, p, thigh, {
        matrix: thighAt,
        paint: p.ARMOR,
        trim: p.TRIM,
        belly: p.FRAME,
        bevel: 0.024,
      });
      // Bolt rows along the lower edge of the thigh plates.
      u.with(thighAt, () =>
        u.pair(() => {
          for (const t of [0.26, 0.08, -0.1, -0.28]) {
            const st = stationAt(thigh, F * t);
            u.bolt(V(st.w / 2 - 0.006, st.y - st.h * 0.22, st.z), V(1, 0, 0), 0.014);
          }
        }),
      );
    } else {
      upperNode.sharedFrom = sharedUpper;
    }

    // Telescopic hydraulic cylinder sleeve (aligned along local -Z toward Rod).
    const sleeveNode = isTemplate
      ? rig.part(`Leg_${id}_Sleeve`, hip, sleeveLocal, 0, aimSleeveToRod)
      : rig.node(`Leg_${id}_Sleeve`, hip, sleeveLocal, 0, aimSleeveToRod);
    if (isTemplate) {
      sharedSleeve = sleeveNode;
      const sleeveLen = Math.min(0.68, strokeMid * 0.6);
      sleeveNode.part.rod(V(0, 0, 0.05), V(0, 0, -sleeveLen), sleeveR, p.TRIM, { segments: 12 });
      sleeveNode.part.rod(
        V(0, 0, -sleeveLen + 0.06),
        V(0, 0, -sleeveLen - 0.01),
        sleeveR * 1.18,
        p.FRAME,
        { segments: 12 },
      );
    } else {
      sleeveNode.sharedFrom = sharedSleeve;
    }

    // Knee drum, armored cap and the shin greave.
    const knee = rig.node(`Leg_${id}_Knee`, hip, V(0, kneeY, kneeZ));
    const lowerNode = isTemplate
      ? rig.part(`Leg_${id}_Lower`, knee)
      : rig.node(`Leg_${id}_Lower`, knee);
    if (isTemplate) {
      sharedLower = lowerNode;
      const l = lowerNode.part;
      drum(l, kneeR, tw * 0.6, at(0, 0, 0), p.FRAME, p.STEEL);
      l.loft(
        [
          { z: 0.26, y: kneeR * 0.48, w: tw * 1.06, h: 0.12, top: 0.7 },
          { z: 0.02, y: kneeR * 0.9, w: tw * 1.3, h: 0.18, top: 0.72 },
          { z: -0.26, y: kneeR * 0.46, w: tw * 1.1, h: 0.14, top: 0.66 },
        ],
        { paint: p.ARMOR, trim: p.TRIM, bevel: 0.024 },
      );
      if (spec.kneeSpike) {
        // Ramming spike pointing up and out over the knee.
        l.lathe(
          [
            [0.085, 0],
            [0.074, 0.1],
            [0.0, 0.4],
          ],
          { matrix: at(0, kneeR * 0.92, -0.04, -0.62), paint: p.STEEL, segments: 10 },
        );
      }
      if (spec.kneeBlade) {
        // Swept blade rising off the knee cap.
        l.plate(
          [
            [0.12, 0],
            [-0.14, 0],
            [-0.5, 0.36],
            [-0.42, 0.4],
            [0.02, 0.16],
          ],
          {
            matrix: at(0, kneeR * 0.86, 0, 0, -Math.PI / 2, 0),
            paint: p.TRIM,
            back: p.TRIM,
            rim: p.STEEL,
            thick: 0.036,
          },
        );
      }
      const S = shinLen;
      const mid = onShin(0.5);
      armour(
        l,
        p,
        [
          { z: S * 0.42, y: 0.03, w: tw * 1.02, h: th * 1.08, top: 0.72, bot: 0.92 },
          { z: S * 0.16, y: 0.06, w: tw * 1.16, h: th * 1.22, top: 0.74, bot: 0.9 },
          { z: -S * 0.16, y: 0.05, w: tw * 0.98, h: th * 1.06, top: 0.7, bot: 0.88 },
          { z: -S * 0.4, y: 0.02, w: tw * 0.72, h: th * 0.78, top: 0.64, bot: 0.86 },
        ],
        {
          matrix: at(mid.x, mid.y, mid.z, shinPitch),
          paint: p.ARMOR,
          trim: p.TRIM,
          belly: p.FRAME,
          bevel: 0.022,
        },
      );
      // Hydraulic hose from the knee down the back of the shin.
      l.tube(
        [
          V(0, -kneeR * 0.7, 0.06),
          onShin(0.3).add(V(0, 0, th * 0.62)),
          onShin(0.78).add(V(0, 0, th * 0.4)),
        ],
        0.022,
        {
          paint: p.RUBBER,
          segments: 7,
        },
      );
      // Ankle collar where the greave meets the foot.
      l.rod(onShin(0.86), onShin(0.96), Math.max(0.075, tw * 0.36), p.FRAME, { segments: 12 });
    } else {
      lowerNode.sharedFrom = sharedLower;
    }

    // Chrome telescopic rod (aligned along local -Z toward Sleeve).
    const rodNode = isTemplate
      ? rig.part(`Leg_${id}_Rod`, knee, rodInKnee, 0, aimRodToSleeve)
      : rig.node(`Leg_${id}_Rod`, knee, rodInKnee, 0, aimRodToSleeve);
    if (isTemplate) {
      sharedRod = rodNode;
      const rodLen = Math.min(0.7, strokeMid * 0.64);
      rodNode.part.rod(V(0, 0, 0.03), V(0, 0, -rodLen), sleeveR * 0.6, p.STEEL, { segments: 12 });
    } else {
      rodNode.sharedFrom = sharedRod;
    }

    // Foot pivot, grounded Shoe (nothing below -soleOffset) and the exact Contact node.
    const foot = rig.node(`Leg_${id}_Foot`, knee, V(0, footY, footZ));
    const shoeNode = isTemplate
      ? rig.part(`Leg_${id}_Shoe`, foot)
      : rig.node(`Leg_${id}_Shoe`, foot);
    if (isTemplate) {
      sharedShoe = shoeNode;
      const sh = shoeNode.part;
      const { shoeW: sw, shoeLen: sl } = spec;
      const hs = so * 0.56;
      // Flat sole, every station's underside exactly on -soleOffset.
      sh.loft(
        [
          { z: sl * 0.42, y: -so + hs * 0.5, w: sw * 0.78, h: hs, top: 0.8 },
          { z: 0, y: -so + hs * 0.5, w: sw, h: hs, top: 0.86 },
          { z: -sl * 0.42, y: -so + hs * 0.5, w: sw * 0.84, h: hs, top: 0.8 },
        ],
        { paint: p.FRAME, bevel: 0.02 },
      );
      // Armored instep with the ankle drum seated in it.
      sh.loft(
        [
          { z: sl * 0.32, y: -so + hs + 0.04, w: sw * 0.6, h: 0.1, top: 0.7 },
          { z: -sl * 0.06, y: -so + hs + 0.07, w: sw * 0.78, h: 0.16, top: 0.66 },
          { z: -sl * 0.36, y: -so + hs + 0.03, w: sw * 0.62, h: 0.08, top: 0.6 },
        ],
        { paint: p.ARMOR, trim: p.TRIM, bevel: 0.02 },
      );
      drum(sh, Math.min(so * 0.55, 0.13), sw * 0.3, at(0, 0, 0), p.FRAME, p.STEEL);
      // Toes splay forward; steel claw tips.
      const toeYaws = spec.toes === 2 ? [-0.22, 0.22] : [-0.4, 0, 0.4];
      const tl = 0.28 * spec.toeLen;
      for (const toeYaw of toeYaws) {
        sh.with(at(0, 0, -sl * 0.3, 0, toeYaw, 0), () => {
          sh.loft(
            [
              { z: 0, y: -so + hs * 0.46, w: sw * 0.26, h: hs * 0.92, top: 0.7 },
              { z: -tl, y: -so + hs * 0.34, w: sw * 0.2, h: hs * 0.68, top: 0.62 },
            ],
            { paint: p.FRAME, bevel: 0.016 },
          );
          sh.loft(
            [
              { z: -tl + 0.02, y: -so + hs * 0.32, w: sw * 0.19, h: hs * 0.64, top: 0.6 },
              { z: -tl - 0.12, y: -so + hs * 0.14, w: sw * 0.08, h: hs * 0.28, top: 0.5 },
            ],
            { paint: p.STEEL, bevel: 0.01 },
          );
        });
      }
      // Heel spur, or a long bracing spade for the long-range rigs.
      const spade = spec.spadeSpur;
      sh.loft(
        [
          { z: sl * 0.36, y: -so + hs * 0.45, w: sw * 0.22, h: hs * 0.9, top: 0.7 },
          {
            z: sl * (spade ? 0.95 : 0.66),
            y: -so + hs * (spade ? 0.3 : 0.24),
            w: sw * (spade ? 0.3 : 0.12),
            h: hs * (spade ? 0.6 : 0.48),
            top: 0.6,
          },
        ],
        { paint: spade ? p.STEEL : p.FRAME, bevel: 0.014 },
      );
    } else {
      shoeNode.sharedFrom = sharedShoe;
    }

    rig.node(`Leg_${id}_Contact`, foot, V(0, -so, 0));
  }

  return { rig, chassis, mainFrame, cockpit, trim, spec };
}

/** Shared cylindrical dual-chamber cannon barrel helper along -Z. */
function addCannonBarrel(part, p, { len, radius, jacketLen = len * 0.42, brakeW, brakeH }) {
  part.rod(V(0, 0, 0.16), V(0, 0, -jacketLen), radius * 1.45, p.ARMOR, { segments: 14 });
  part.rod(V(0, 0, -jacketLen * 0.9), V(0, 0, -len), radius, p.STEEL, { segments: 14 });
  // Bore evacuator collar.
  part.rod(V(0, 0, -len * 0.52), V(0, 0, -len * 0.65), radius * 1.32, p.FRAME, { segments: 14 });
  // Multi-slotted compensator muzzle brake.
  part.box(brakeW, brakeH, radius * 2.8, at(0, 0, -len - radius * 0.8), p.FRAME, 0.016);
  part.box(
    brakeW * 1.06,
    brakeH * 0.72,
    radius * 1.1,
    at(0, 0, -len - radius * 1.9),
    p.STEEL,
    0.012,
  );
}

/** Fixed bearing race on the deck plus the turning ring the housing is built on. */
function attachTurretBase(rig, chassis, trim, p, { y, z, r }) {
  trim.lathe(
    [
      [r * 1.16, -0.07],
      [r * 1.2, -0.03],
      [r * 1.16, 0.0],
      [r * 1.0, 0.01],
    ],
    { matrix: at(0, y, z), paint: p.STEEL, segments: 28 },
  );
  const turretPivot = rig.node('TurretPivot', chassis, V(0, y, z));
  const housing = rig.part('Turret_Housing', turretPivot).part;
  housing.lathe(
    [
      [r * 1.04, -0.02],
      [r * 1.1, 0.03],
      [r * 1.06, 0.1],
      [r * 0.92, 0.16],
    ],
    { paint: p.FRAME, segments: 24 },
  );
  return { turretPivot, housing };
}

function attachWeaponRig(rig, turretPivot, p, elevPos, muzzleZ) {
  const elev = rig.node('BarrelElevationPivot', turretPivot, elevPos);
  const cradle = rig.part('Weapon_Cradle', elev).part;
  const recoil = rig.node('Weapon_Recoil', elev);
  const gun = rig.part('Weapon_Barrels', recoil).part;
  const muzzle = rig.node('MuzzleAnchor', recoil, V(0, 0, muzzleZ));
  // Pivot trunnion pins.
  cradle.lathe(
    [
      [0.14, -0.26],
      [0.16, -0.22],
      [0.16, 0.22],
      [0.14, 0.26],
    ],
    { matrix: ACROSS, paint: p.STEEL, segments: 14 },
  );
  return { elev, cradle, recoil, gun, muzzle };
}

/** BR-01 WOLFHOUND — Brawler: wide and low, V ram prow, spiked knees, stubby 4-bore scatter gun. */
export function buildBrawler() {
  const p = createPalette({ armor: '#56604a', trim: '#d9702a', optic: '#ffab3d' });
  const spec = legs({
    rideHeight: 1.36,
    hipX: 1.0,
    hipZ: 0.88,
    kneeY: 0.42,
    kneeZ: -1.3,
    footZ: -0.94,
    femurW: 0.38,
    femurH: 0.3,
    tibiaW: 0.34,
    tibiaH: 0.28,
    shoeW: 0.56,
    shoeLen: 0.78,
    kneeSpike: true,
    hullW: 1.78,
    hullLen: 2.4,
    noseW: 1.18,
    hullH: 1.08,
  });
  const { rig, chassis, trim } = buildFrameAndLegs(spec, p);
  const { hullW, hullLen: L, deckY } = spec;
  const nose = -L * 0.7;

  trim.pair(() => {
    // V ram prow ahead of the nose; its lower edge stays above the minigun's arc.
    trim.plate(
      [
        [0, -0.3],
        [0.9, -0.2],
        [0.96, 0.14],
        [0.82, 0.32],
        [0, 0.38],
      ],
      {
        matrix: at(0, 0.04, nose - 0.22, 0.34, -0.46, 0),
        paint: p.ARMOR,
        back: p.ARMOR,
        rim: p.TRIM,
        thick: 0.1,
        bevel: 0.022,
      },
    );
    // Orange crash bar and hazard chevrons on the ram face.
    trim.with(at(0, 0.04, nose - 0.22, 0.34, -0.46, 0), () => {
      trim.box(0.86, 0.08, 0.15, at(0.42, 0.35, 0, 0, 0, -0.07), p.TRIM, 0.016);
      for (const u of [0.2, 0.52]) {
        trim.box(0.09, 0.42, 0.02, at(u, 0.0, -0.058, 0, 0, -0.55), p.TRIM, 0.006);
      }
    });
    // Tusks at the prow's lower corners and braces back to the hull.
    trim.lathe(
      [
        [0.09, 0],
        [0.08, 0.12],
        [0.0, 0.56],
      ],
      {
        matrix: at(0.66, -0.17, nose - 0.04, -Math.PI / 2 + 0.12, 0, 0),
        paint: p.STEEL,
        segments: 10,
      },
    );
    trim.rod(V(0.46, -0.1, nose - 0.1), V(0.4, -0.14, nose + 0.46), 0.05, p.FRAME, {
      segments: 10,
    });
    stack(trim, p, hullW * 0.3, deckY + 0.06, L * 0.52, 0.42, 0.075);
  });

  const { turretPivot, housing } = attachTurretBase(rig, chassis, trim, p, {
    y: turretSeat(spec),
    z: 0.34,
    r: 0.54,
  });
  armour(
    housing,
    p,
    [
      { z: 0.64, y: 0.28, w: 1.22, h: 0.44, top: 0.8, bot: 0.96 },
      { z: 0.04, y: 0.32, w: 1.44, h: 0.52, top: 0.82, bot: 1.0 },
      { z: -0.46, y: 0.3, w: 1.32, h: 0.48, top: 0.74, bot: 0.96 },
      { z: -0.7, y: 0.26, w: 1.0, h: 0.34, top: 0.62, bot: 0.9 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.032 },
  );
  housing.pair(() => {
    housing.box(0.18, 0.36, 0.84, at(0.73, 0.3, 0.02, 0, 0, -0.24), p.ARMOR, 0.026);
    smokeRack(housing, p, at(0.42, 0.6, -0.34, 0, -0.5, 0));
  });
  housing.box(0.26, 0.16, 0.3, at(-0.3, 0.62, 0.24), p.FRAME, 0.02);
  lens(housing, p, -0.3, 0.63, 0.09, 0.05);

  const { cradle, gun } = attachWeaponRig(rig, turretPivot, p, V(0, 0.32, -0.62), -1.84);
  cradle.loft(
    [
      { z: 0.2, y: 0, w: 0.8, h: 0.52, top: 0.86, bot: 0.9 },
      { z: -0.2, y: 0, w: 0.74, h: 0.46, top: 0.78, bot: 0.86 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.03 },
  );
  // Four short bores in a 2 × 2 cluster, a clamp band and a heavy choke cage.
  gun.box(0.52, 0.46, 0.7, at(0, 0, -0.42), p.FRAME, 0.03);
  for (const x of [-0.12, 0.12]) {
    for (const y of [-0.11, 0.11]) {
      gun.rod(V(x, y, -0.7), V(x, y, -1.5), 0.088, p.ARMOR, { segments: 12 });
      gun.rod(V(x, y, -1.45), V(x, y, -1.79), 0.07, p.STEEL, { segments: 12 });
    }
  }
  gun.box(0.5, 0.46, 0.14, at(0, 0, -1.18), p.TRIM, 0.016);
  gun.box(0.56, 0.52, 0.2, at(0, 0, -1.6), p.FRAME, 0.02);
  return { rig, p };
}

/** SN-02 LONGBOW — Sniper: long low hull, canted tail fins, sensor head, 4.7 m twin-rail coilgun. */
export function buildSniper() {
  const p = createPalette({ armor: '#36434d', trim: '#2e8a85', optic: '#5efcf2' });
  const spec = legs({
    hipX: 0.9,
    hipZ: 0.92,
    kneeY: 0.56,
    kneeZ: -1.42,
    footZ: -1.0,
    femurW: 0.24,
    femurH: 0.21,
    tibiaW: 0.22,
    tibiaH: 0.19,
    shoeW: 0.42,
    shoeLen: 0.7,
    spadeSpur: true,
    toes: 2,
    hullW: 1.36,
    hullLen: 2.6,
    noseW: 0.8,
    hullH: 0.92,
  });
  const { rig, chassis, trim } = buildFrameAndLegs(spec, p);
  const { hullLen: L, deckY } = spec;

  // Canted tail stabilisers, outboard of the barrel when the turret faces aft.
  trim.pair(() => {
    trim.with(at(0.46, deckY + 0.08, L * 0.42, 0, 0, -0.62), () => {
      trim.plate(
        [
          [0, 0],
          [0.4, 0.06],
          [0.7, 0.58],
          [0.5, 0.6],
          [0.06, 0.2],
        ],
        {
          matrix: at(0, 0, 0, 0, -Math.PI / 2, 0),
          paint: p.ARMOR,
          back: p.ARMOR,
          rim: p.TRIM,
          thick: 0.045,
        },
      );
    });
  });

  const { turretPivot, housing } = attachTurretBase(rig, chassis, trim, p, {
    y: turretSeat(spec),
    z: 0.2,
    r: 0.46,
  });
  armour(
    housing,
    p,
    [
      { z: 0.76, y: 0.26, w: 0.8, h: 0.34, top: 0.76, bot: 0.92 },
      { z: 0.2, y: 0.28, w: 1.0, h: 0.42, top: 0.74, bot: 0.96 },
      { z: -0.36, y: 0.28, w: 0.94, h: 0.4, top: 0.7, bot: 0.94 },
      { z: -0.7, y: 0.24, w: 0.58, h: 0.26, top: 0.6, bot: 0.86 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.026 },
  );
  // Capacitor bank across the bustle with glowing charge bands.
  for (const z of [0.36, 0.58]) {
    housing.rod(V(-0.32, 0.54, z), V(0.32, 0.54, z), 0.075, p.FRAME, { segments: 12 });
    for (const x of [-0.2, 0, 0.2]) {
      housing.rod(V(x - 0.025, 0.54, z), V(x + 0.025, 0.54, z), 0.084, p.OPTIC, { segments: 12 });
    }
  }
  // Ranging sensor head on the left cheek: one wide lens over a narrow one.
  housing.loft(
    [
      { z: 0.12, y: 0, w: 0.26, h: 0.36, top: 0.8 },
      { z: -0.36, y: 0, w: 0.28, h: 0.4, top: 0.8 },
    ],
    { matrix: at(-0.6, 0.44, -0.12), paint: p.ARMOR, trim: p.TRIM, bevel: 0.022 },
  );
  lens(housing, p, -0.6, 0.5, -0.49, 0.085);
  lens(housing, p, -0.6, 0.34, -0.49, 0.045);
  housing.rod(V(-0.6, 0.6, 0.02), V(-0.64, 1.2, 0.14), 0.012, p.FRAME, { segments: 6 });

  const { cradle, gun } = attachWeaponRig(rig, turretPivot, p, V(0, 0.3, -0.56), -4.74);
  cradle.loft(
    [
      { z: 0.24, y: 0, w: 0.5, h: 0.4, top: 0.8 },
      { z: -0.2, y: 0, w: 0.46, h: 0.36, top: 0.74 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.024 },
  );
  // Breech capacitor block, twin accelerator rails, glowing core and copper coils.
  gun.box(0.36, 0.32, 0.9, at(0, 0, -0.3), p.FRAME, 0.024);
  for (const y of [0.1, -0.1]) {
    gun.box(0.14, 0.09, 4.1, at(0, y, -2.6), p.ARMOR, 0.016);
    gun.box(0.06, 0.04, 4.2, at(0, y * 0.55, -2.65), p.STEEL, 0.008);
  }
  gun.box(0.04, 0.05, 4.0, at(0, 0, -2.6), p.OPTIC, 0.004);
  for (let i = 0; i < 6; i++) {
    gun.box(0.2, 0.3, 0.07, at(0, 0, -0.95 - i * 0.6), p.BRASS, 0.01);
  }
  gun.box(0.24, 0.34, 0.26, at(0, 0, -4.6), p.FRAME, 0.02);
  return { rig, p };
}

/** JG-03 BASTION — Juggernaut: tall slab hull, skirts with reactive bricks, 88 mm howitzer. */
export function buildJuggernaut() {
  const p = createPalette({ armor: '#4f5c68', trim: '#c9b98f', optic: '#ff9a38' });
  const spec = legs({
    rideHeight: 1.42,
    hipX: 1.04,
    hipZ: 0.94,
    kneeY: 0.42,
    kneeZ: -1.36,
    footZ: -1.0,
    soleOffset: 0.24,
    femurW: 0.44,
    femurH: 0.34,
    tibiaW: 0.4,
    tibiaH: 0.32,
    shoeW: 0.64,
    shoeLen: 0.86,
    hullW: 1.92,
    hullLen: 2.56,
    noseW: 1.26,
    hullH: 1.22,
  });
  const { rig, chassis, trim } = buildFrameAndLegs(spec, p);
  const { hullW, hullLen: L, deckY } = spec;

  trim.pair(() => {
    // Side skirt between the hips, faced with reactive armor bricks.
    const skirt = at(hullW * 0.5 + 0.1, deckY - 0.2, 0, 0, 0, -0.08);
    trim.loft(
      [
        { z: 0.56, y: 0, w: 0.12, h: 0.64, top: 0.9, bot: 1 },
        { z: -0.56, y: 0, w: 0.12, h: 0.64, top: 0.9, bot: 1 },
      ],
      { matrix: skirt, paint: p.ARMOR, bevel: 0.02 },
    );
    trim.with(skirt, () => {
      for (const z of [-0.35, 0, 0.35]) {
        for (const y of [0.13, -0.13]) trim.box(0.08, 0.22, 0.3, at(0.08, y, z), p.TRIM, 0.016);
      }
    });
    stack(trim, p, hullW * 0.32, deckY + 0.16, L * 0.52, 0.58, 0.09);
  });

  const { turretPivot, housing } = attachTurretBase(rig, chassis, trim, p, {
    y: turretSeat(spec),
    z: 0.36,
    r: 0.6,
  });
  armour(
    housing,
    p,
    [
      { z: 0.92, y: 0.34, w: 1.4, h: 0.58, top: 0.84, bot: 0.96 },
      { z: 0.1, y: 0.4, w: 1.62, h: 0.66, top: 0.84, bot: 1.0 },
      { z: -0.56, y: 0.36, w: 1.52, h: 0.6, top: 0.76, bot: 0.98 },
      { z: -0.84, y: 0.3, w: 1.14, h: 0.42, top: 0.62, bot: 0.92 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.034 },
  );
  housing.pair(() => {
    for (const z of [-0.4, 0.0, 0.4]) {
      housing.box(0.1, 0.24, 0.34, at(0.82, 0.38, z, 0, 0, -0.2), p.TRIM, 0.016);
    }
    smokeRack(housing, p, at(0.5, 0.75, -0.5, 0, -0.4, 0));
  });
  // Commander's cupola with vision blocks.
  housing.lathe(
    [
      [0.22, 0],
      [0.22, 0.12],
      [0.18, 0.18],
      [0, 0.2],
    ],
    { matrix: at(-0.36, 0.72, 0.32), paint: p.ARMOR, segments: 16 },
  );
  for (let i = 0; i < 4; i++) {
    const a = i * (Math.PI / 2) + Math.PI / 4;
    housing.box(
      0.09,
      0.05,
      0.03,
      at(-0.36 + Math.sin(a) * 0.21, 0.8, 0.32 + Math.cos(a) * 0.21, 0, a, 0),
      p.OPTIC,
      0.006,
    );
  }

  const { cradle, gun } = attachWeaponRig(rig, turretPivot, p, V(0, 0.38, -0.82), -2.96);
  cradle.loft(
    [
      { z: 0.26, y: 0, w: 0.86, h: 0.6, top: 0.86, bot: 0.92 },
      { z: -0.22, y: 0, w: 0.8, h: 0.54, top: 0.76, bot: 0.86 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.034 },
  );
  addCannonBarrel(gun, p, { len: 2.62, radius: 0.13, brakeW: 0.42, brakeH: 0.32 });
  gun.rod(V(0, 0, -1.2), V(0, 0, -1.62), 0.19, p.ARMOR, { segments: 16 });
  gun.pair(() => {
    gun.rod(V(0.18, -0.12, 0.1), V(0.18, -0.12, -0.9), 0.05, p.STEEL, { segments: 10 });
  });
  return { rig, p };
}

/** SC-04 SWIFT — Scout: small high-riding body, long runner legs, rotodome, 30 mm autocannon. */
export function buildScout() {
  const p = createPalette({ armor: '#c2b496', trim: '#2d4b4f', optic: '#7bf7e6' });
  const spec = legs({
    rideHeight: 1.46,
    hipX: 0.84,
    hipZ: 0.82,
    frontYawDeg: 54,
    rearYawDeg: 134,
    kneeY: 0.62,
    kneeZ: -1.46,
    footZ: -1.04,
    soleOffset: 0.2,
    femurW: 0.2,
    femurH: 0.18,
    tibiaW: 0.18,
    tibiaH: 0.16,
    shoeW: 0.34,
    shoeLen: 0.6,
    toeLen: 1.3,
    hullW: 1.24,
    hullLen: 2.16,
    noseW: 0.74,
    hullH: 0.9,
  });
  const { rig, chassis, trim } = buildFrameAndLegs(spec, p);
  const { hullLen: L, deckY } = spec;

  // Compound sensor eye on the prow.
  lens(trim, p, 0, deckY - 0.12, -L * 0.66, 0.08);
  trim.pair(() => {
    lens(trim, p, 0.15, deckY - 0.16, -L * 0.65, 0.04);
    // Whip antennas raked back off the tail.
    trim.tube(
      [
        V(0.5, deckY + 0.12, L * 0.48),
        V(0.56, deckY + 0.8, L * 0.56),
        V(0.62, deckY + 1.5, L * 0.7),
      ],
      (t) => 0.022 * (1 - t * 0.7),
      { paint: p.FRAME, segments: 6 },
    );
  });

  const { turretPivot, housing } = attachTurretBase(rig, chassis, trim, p, {
    y: turretSeat(spec),
    z: 0.4,
    r: 0.4,
  });
  armour(
    housing,
    p,
    [
      { z: 0.56, y: 0.22, w: 0.74, h: 0.32, top: 0.74, bot: 0.92 },
      { z: 0.0, y: 0.25, w: 0.88, h: 0.38, top: 0.72, bot: 0.95 },
      { z: -0.5, y: 0.22, w: 0.6, h: 0.28, top: 0.62, bot: 0.88 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.022 },
  );
  // Recon rotodome on twin struts.
  housing.pair(() => {
    housing.rod(V(0.16, 0.38, 0.26), V(0.1, 0.98, 0.34), 0.03, p.FRAME, { segments: 8 });
  });
  housing.lathe(
    [
      [0.0, -0.05],
      [0.5, -0.03],
      [0.54, 0.0],
      [0.5, 0.045],
      [0.0, 0.08],
    ],
    {
      matrix: at(0, 1.02, 0.34),
      paints: [p.ARMOR, p.TRIM, p.TRIM, p.ARMOR],
      segments: 30,
    },
  );

  const { cradle, gun } = attachWeaponRig(rig, turretPivot, p, V(0, 0.24, -0.46), -2.3);
  cradle.box(0.4, 0.3, 0.5, at(0, 0, -0.02), p.ARMOR, 0.02);
  gun.box(0.24, 0.22, 0.7, at(0, 0, -0.3), p.FRAME, 0.02);
  gun.box(0.16, 0.24, 0.36, at(0.2, -0.02, -0.2), p.TRIM, 0.016);
  gun.rod(V(0, 0, -0.6), V(0, 0, -1.2), 0.07, p.ARMOR, { segments: 12 });
  gun.rod(V(0, 0, -0.6), V(0, 0, -2.1), 0.045, p.STEEL, { segments: 12 });
  gun.rod(V(0, 0, -2.05), V(0, 0, -2.28), 0.065, p.FRAME, { segments: 12 });
  return { rig, p };
}

/** ST-05 WRAITH — Striker: low faceted hull, blade fins, vector thrusters, twin pulse cannons. */
export function buildStriker() {
  const p = createPalette({ armor: '#262a31', trim: '#c23b2e', optic: '#ff4a3a' });
  const spec = legs({
    hipX: 0.9,
    hipZ: 0.84,
    kneeY: 0.54,
    kneeZ: -1.38,
    footZ: -0.98,
    femurW: 0.26,
    femurH: 0.21,
    tibiaW: 0.23,
    tibiaH: 0.19,
    shoeW: 0.4,
    shoeLen: 0.62,
    toes: 2,
    kneeBlade: true,
    hullW: 1.46,
    hullLen: 2.44,
    noseW: 0.82,
    hullH: 0.84,
  });
  const { rig, chassis, trim } = buildFrameAndLegs(spec, p);
  const { hullW, hullLen: L, deckY } = spec;

  trim.pair(() => {
    // Swept blade strake along each flank, above the hips.
    trim.with(at(hullW * 0.5 + 0.08, deckY + 0.04, 0.1, 0, 0, -0.5), () => {
      trim.plate(
        [
          [-0.6, 0],
          [0.6, 0],
          [0.86, 0.18],
          [-0.3, 0.3],
        ],
        {
          matrix: at(0, 0, 0, 0, -Math.PI / 2, 0),
          paint: p.ARMOR,
          back: p.ARMOR,
          rim: p.TRIM,
          thick: 0.04,
        },
      );
    });
    // Vector thruster pods at the tail with glowing cores.
    const pod = at(hullW * 0.36, deckY + 0.02, L * 0.44, 0.2);
    trim.loft(
      [
        { z: 0.42, y: 0, w: 0.32, h: 0.3, top: 0.8, bot: 0.8 },
        { z: -0.3, y: 0, w: 0.36, h: 0.34, top: 0.74, bot: 0.84 },
      ],
      { matrix: pod, paint: p.FRAME, trim: p.TRIM, bevel: 0.024 },
    );
    trim.with(pod, () => {
      trim.lathe(
        [
          [0.15, 0],
          [0.16, 0.06],
          [0.12, 0.16],
        ],
        { matrix: at(0, 0, 0.4, Math.PI / 2), paint: p.STEEL, segments: 14 },
      );
      trim.lathe(
        [
          [0.1, 0.02],
          [0.0, 0.1],
        ],
        { matrix: at(0, 0, 0.4, Math.PI / 2), paint: p.OPTIC, segments: 12 },
      );
    });
  });

  const { turretPivot, housing } = attachTurretBase(rig, chassis, trim, p, {
    y: turretSeat(spec),
    z: 0.42,
    r: 0.44,
  });
  armour(
    housing,
    p,
    [
      { z: 0.72, y: 0.22, w: 0.9, h: 0.3, top: 0.66, bot: 0.96 },
      { z: 0.04, y: 0.26, w: 1.16, h: 0.38, top: 0.62, bot: 0.96 },
      { z: -0.5, y: 0.24, w: 1.06, h: 0.34, top: 0.54, bot: 0.92 },
      { z: -0.78, y: 0.2, w: 0.66, h: 0.22, top: 0.46, bot: 0.86 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.022 },
  );
  housing.pair(() => {
    housing.with(at(0.4, 0.38, 0.42, 0, 0, -0.55), () => {
      housing.plate(
        [
          [-0.1, 0],
          [0.4, 0],
          [0.52, 0.3],
          [0.22, 0.32],
        ],
        {
          matrix: at(0, 0, 0, 0, -Math.PI / 2, 0),
          paint: p.ARMOR,
          back: p.ARMOR,
          rim: p.TRIM,
          thick: 0.035,
        },
      );
    });
  });
  housing.box(0.46, 0.04, 0.03, at(0, 0.22, -0.795), p.OPTIC, 0.006);

  const { cradle, gun } = attachWeaponRig(rig, turretPivot, p, V(0, 0.24, -0.6), -2.32);
  cradle.box(0.62, 0.3, 0.4, at(0, 0, 0), p.ARMOR, 0.024);
  // Twin pulse cannons with glowing accelerator coils.
  for (const x of [-0.17, 0.17]) {
    gun.loft(
      [
        { z: 0.1, y: 0, w: 0.18, h: 0.2, top: 0.7 },
        { z: -1.0, y: 0, w: 0.14, h: 0.16, top: 0.66 },
      ],
      { matrix: at(x, 0, -0.1), paint: p.ARMOR, trim: p.TRIM, bevel: 0.016 },
    );
    gun.rod(V(x, 0, -1.0), V(x, 0, -2.2), 0.045, p.STEEL, { segments: 12 });
    for (let i = 0; i < 3; i++) {
      gun.rod(V(x, 0, -1.25 - i * 0.28), V(x, 0, -1.31 - i * 0.28), 0.07, p.OPTIC, {
        segments: 12,
      });
    }
    gun.box(0.12, 0.12, 0.16, at(x, 0, -2.2), p.FRAME, 0.014);
  }
  return { rig, p };
}

/** MB-06 TEMPEST — Missile Boat: broad platform, shoulder rocket pods, VLS bustle, designator. */
export function buildMissile() {
  const p = createPalette({ armor: '#434a3c', trim: '#d9a432', optic: '#66e6d4' });
  const spec = legs({
    hipX: 1.02,
    hipZ: 0.9,
    kneeY: 0.44,
    kneeZ: -1.38,
    footZ: -1.0,
    soleOffset: 0.23,
    femurW: 0.34,
    femurH: 0.27,
    tibiaW: 0.3,
    tibiaH: 0.25,
    shoeW: 0.54,
    shoeLen: 0.78,
    spadeSpur: true,
    hullW: 1.86,
    hullLen: 2.46,
    noseW: 1.08,
  });
  const { rig, chassis, trim } = buildFrameAndLegs(spec, p);
  const { hullW, hullLen: L, deckY } = spec;
  trim.pair(() => {
    trim.box(0.5, 0.14, 0.5, at(hullW * 0.28, deckY + 0.16, -L * 0.36, -0.1), p.TRIM, 0.018);
  });

  const { turretPivot, housing } = attachTurretBase(rig, chassis, trim, p, {
    y: turretSeat(spec),
    z: 0.3,
    r: 0.5,
  });
  armour(
    housing,
    p,
    [
      { z: 0.8, y: 0.24, w: 1.06, h: 0.38, top: 0.84, bot: 0.96 },
      { z: 0.0, y: 0.28, w: 1.16, h: 0.44, top: 0.84, bot: 1.0 },
      { z: -0.56, y: 0.26, w: 1.0, h: 0.38, top: 0.78, bot: 0.96 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.028 },
  );
  // Vertical launch hatches in the bustle and a datalink whip.
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      housing.box(0.22, 0.04, 0.17, at((c - 1) * 0.26, 0.5, 0.36 + r * 0.22), p.TRIM, 0.01);
    }
  }
  housing.rod(V(-0.36, 0.5, 0.66), V(-0.4, 1.3, 0.8), 0.014, p.FRAME, { segments: 6 });
  // Pylons carrying the pod axle.
  housing.pair(() => {
    housing.box(0.12, 0.3, 0.36, at(0.6, 0.42, -0.04), p.FRAME, 0.02);
  });

  const { cradle, gun } = attachWeaponRig(rig, turretPivot, p, V(0, 0.46, -0.04), -1.6);
  cradle.rod(V(-0.68, 0, 0), V(0.68, 0, 0), 0.075, p.STEEL, { segments: 12 });
  cradle.box(0.3, 0.3, 0.52, at(0, 0.18, -0.14), p.ARMOR, 0.02);
  lens(cradle, p, 0, 0.2, -0.41, 0.07);
  // Twin 12-cell rocket pods riding the elevation axle beside the turret.
  for (const xPod of [-0.98, 0.98]) {
    gun.loft(
      [
        { z: 0.62, y: 0, w: 0.68, h: 0.6, top: 0.92, bot: 0.96 },
        { z: -0.56, y: 0, w: 0.7, h: 0.62, top: 0.9, bot: 0.96 },
      ],
      { matrix: at(xPod, 0.04, -0.32), paint: p.ARMOR, trim: p.TRIM, bevel: 0.03 },
    );
    gun.box(0.6, 0.52, 0.04, at(xPod, 0.04, -0.89), p.FRAME, 0.01);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        const cx = xPod + (col - 1.5) * 0.14;
        const cy = 0.04 + (row - 1) * 0.155;
        gun.rod(V(cx, cy, -0.88), V(cx, cy, -0.94), 0.05, p.FRAME, { segments: 10 });
        gun.rod(V(cx, cy, -0.88), V(cx, cy, -0.925), 0.034, p.TRIM, { segments: 8 });
      }
    }
  }
  return { rig, p };
}

/** SK-07 VALKYRIE — Skirmisher: balanced white rig, 60 mm gun plus shoulder rocket pod. */
export function buildSkirmisher() {
  const p = createPalette({
    armor: '#cdc8bb',
    trim: '#46586b',
    optic: '#62f5ef',
    frame: '#20262c',
  });
  const spec = legs({ hullW: 1.6, hullLen: 2.4, noseW: 1.0 });
  const { rig, chassis, trim } = buildFrameAndLegs(spec, p);
  const { hullW, hullLen: L, deckY } = spec;
  trim.pair(() => {
    trim.box(0.36, 0.1, 0.62, at(hullW * 0.26, deckY + 0.2, -L * 0.36, -0.12), p.TRIM, 0.018);
  });

  const { turretPivot, housing } = attachTurretBase(rig, chassis, trim, p, {
    y: turretSeat(spec),
    z: 0.4,
    r: 0.48,
  });
  armour(
    housing,
    p,
    [
      { z: 0.74, y: 0.26, w: 1.0, h: 0.38, top: 0.78, bot: 0.94 },
      { z: 0.06, y: 0.3, w: 1.18, h: 0.44, top: 0.76, bot: 0.96 },
      { z: -0.5, y: 0.28, w: 1.06, h: 0.4, top: 0.68, bot: 0.92 },
      { z: -0.74, y: 0.24, w: 0.74, h: 0.28, top: 0.58, bot: 0.88 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.026 },
  );
  // Right shoulder: 2 × 2 rocket pod. Left: smoke dischargers and a sight.
  housing.loft(
    [
      { z: 0.3, y: 0, w: 0.4, h: 0.36, top: 0.9 },
      { z: -0.36, y: 0, w: 0.42, h: 0.38, top: 0.88 },
    ],
    { matrix: at(0.72, 0.42, -0.04), paint: p.ARMOR, trim: p.TRIM, bevel: 0.022 },
  );
  for (const x of [0.62, 0.82]) {
    for (const y of [0.34, 0.5]) {
      launchTube(housing, p, x, y, -0.41);
    }
  }
  smokeRack(housing, p, at(-0.52, 0.56, -0.3, 0, 0.5, 0));
  housing.box(0.18, 0.18, 0.3, at(-0.3, 0.6, 0.1), p.FRAME, 0.016);
  lens(housing, p, -0.3, 0.61, -0.05, 0.05);

  const { cradle, gun } = attachWeaponRig(rig, turretPivot, p, V(0, 0.3, -0.62), -3.2);
  cradle.loft(
    [
      { z: 0.22, y: 0, w: 0.6, h: 0.42, top: 0.84 },
      { z: -0.2, y: 0, w: 0.56, h: 0.38, top: 0.76 },
    ],
    { paint: p.ARMOR, trim: p.TRIM, bevel: 0.026 },
  );
  addCannonBarrel(gun, p, { len: 2.95, radius: 0.08, brakeW: 0.24, brakeH: 0.2 });
  gun.rod(V(0.2, -0.1, 0.0), V(0.2, -0.1, -0.7), 0.03, p.STEEL, { segments: 10 });
  return { rig, p };
}

/** Short launch tube with a capped warhead, facing -Z. */
function launchTube(part, p, x, y, z) {
  part.rod(V(x, y, z + 0.06), V(x, y, z - 0.03), 0.07, p.FRAME, { segments: 12 });
  part.rod(V(x, y, z), V(x, y, z - 0.02), 0.05, p.TRIM, { segments: 10 });
}

export const PLAYER_FORGE_UNITS = {
  brawler: buildBrawler,
  sniper: buildSniper,
  juggernaut: buildJuggernaut,
  scout: buildScout,
  striker: buildStriker,
  missile: buildMissile,
  skirmisher: buildSkirmisher,
};

export { PAINT, at, V };
