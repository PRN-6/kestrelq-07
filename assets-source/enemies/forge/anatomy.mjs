/** Shared joint and gun hardware for the Tide machines. */
import { PAINT, V, at } from './kit.mjs';

const P = PAINT;

/** Barrel along -Z from the local origin. */
export function barrel(part, { len, r, matrix, brake = true, sleeve = P.SHELL, jacket = P.NIGHT }) {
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
