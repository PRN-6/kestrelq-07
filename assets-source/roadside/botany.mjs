// Small clumps of sedge, with curved leaves and drooping seed spikes.
// Each variant is built once and shared by every placement.
import { BufferGeometry, Float32BufferAttribute, Color } from 'three';

export function sedge(random, variant) {
  const vertices = [],
    colors = [],
    faces = [];
  const dried = variant % 3 === 0;
  const base = new Color(dried ? '#67532a' : '#343d13');
  const fresh = new Color(dried ? '#ccb069' : '#93a13f');
  function ribbon(steps, angle, path, tint) {
    const start = vertices.length / 3;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const [x, y, z, width] = path(t);
      const a = angle + 0.66 * t;
      const c = tint(t);
      for (const sign of [-1, 1]) {
        vertices.push(x + sign * Math.cos(a) * width, y, z - sign * Math.sin(a) * width);
        colors.push(c.r, c.g, c.b);
      }
      if (j) {
        const k = start + 2 * j;
        faces.push(k - 2, k - 1, k, k, k - 1, k + 1);
      }
    }
  }
  for (let i = 0; i < 42; i++) {
    const a = 2.39996 * i + random() * 0.37,
      s = Math.sin(a),
      c = Math.cos(a);
    const r = 0.008 + 0.061 * random(),
      bend = 0.09 + 0.26 * random();
    const h = 0.15 + 0.25 * random() + (variant % 2) * 0.07;
    const w = 0.0024 + 0.0041 * random(),
      fall = 0.12 + 0.89 * random();
    const end = fresh
      .clone()
      .lerp(new Color('#deae65'), random() ** 3)
      .multiplyScalar(0.31 + 0.76 * random());
    ribbon(
      5,
      a,
      (t) => {
        const u = r + bend * (0.26 * t + 0.74 * t * t);
        return [s * u, h * (t * 1.66 - 0.91 * fall * t ** 3), c * u, w * (1 - 0.99 * t ** 1.45)];
      },
      (t) =>
        base
          .clone()
          .multiplyScalar(0.16)
          .lerp(end, t ** 1.4),
    );
  }
  for (let k = 0; k < (variant % 2 ? 6 : 1); k++) {
    const a = random() * 6.283,
      s = Math.sin(a),
      c = Math.cos(a);
    const h = 0.51 + 0.21 * random(),
      lean = 0.13 + 0.24 * random();
    const straw = new Color('#c99a52').multiplyScalar(0.44 + random() * 0.55);
    const stem = (t) => [s * lean * t * t, h * (t - 0.12 * t ** 3), c * lean * t * t, 0.0017];
    ribbon(5, a, stem, (t) => base.clone().lerp(straw, t * t));
    for (let j = 0; j < 9; j++) {
      const [x, y, z] = stem(0.86 + 0.016 * j);
      const pitch = a + j * 2.39996;
      const dx = 0.021 * Math.sin(pitch),
        dz = 0.021 * Math.cos(pitch);
      ribbon(
        3,
        pitch,
        (t) => [
          x + (dx + s * 0.018) * t,
          y + 0.035 * t,
          z + (dz + c * 0.018) * t,
          0.0049 * (1.01 - Math.abs(t - 0.36) * 1.51),
        ],
        (t) => straw.clone().multiplyScalar(0.69 + 0.72 * t),
      );
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}
