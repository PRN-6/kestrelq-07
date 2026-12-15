import * as THREE from 'three';
import { DISTRICTS, PAD_RADIUS, SERVICE_STOPS } from '../Frontier';
import { barrier, boxcar, chimney, ruin, silo } from './RailDistrict';
import type { Point, Scenery } from './Scenery';

const iron = '#414749',
  ivory = '#d3cbb8',
  rust = '#92452e',
  ochre = '#cc892e';
const slate = '#516673',
  concrete = '#95897a',
  signal = '#ff4328',
  mint = '#4affcb';

// Each yard has a level foundation. Keep the two crossing lanes open at ground level.
function deck(
  s: Scenery,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: string,
) {
  s.block('masonry', x, y, z, w, h, d, color);
  s.solid(x, y, z, w, h, d);
}

function dish(s: Scenery, x: number, z: number, h: number, yaw: number) {
  deck(s, x, 1, z, 9, 2.2, 9, concrete);
  s.block('drum', x, h / 2, z, 4, h, 4, ivory);
  s.solid(x, h / 2, z, 3.7, h, 3.7);
  for (const y of [3, h - 2, h]) s.block('drum', x, y, z, 5, 0.8, 5, y === 3 ? rust : iron);
  const tilt = 0.82;
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ'));
  const point = (a: number, r: number, y: number): Point =>
    new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
      .applyQuaternion(rotation)
      .add(new THREE.Vector3(x, h, z))
      .toArray();
  s.shell('dish', [x, h, z], [22, 4, 22], ivory, rotation);
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12;
    s.span(point(a, 11, 4), point(a + Math.PI / 12, 11, 4), 0.29, rust);
    if (i % 2 === 0) {
      s.span([x, h, z], point(a, 7, 1.48), 0.23, iron);
      s.span(point(a, 7, 1.48), point(a, 11, 4), 0.23, iron);
    }
    if (i % 6 === 0) s.span(point(a, 9, 2.7), point(0, 0, 9), 0.18, iron);
  }
  s.place('drum', point(0, 0, 9), [1.3, 2, 1.3], rust, rotation);
  s.block('lamp', ...point(0, 0, 10), 0.6, 0.6, 0.6, signal);
}

function observatory(s: Scenery, x: number, z: number, r: number) {
  const h = r * 1.6;
  s.block('drum', x, h / 2, z, r * 2, h, r * 2, concrete);
  s.solidDrum(x, h / 2, z, r, h);
  s.block('drum', x, h - 1.6, z, r * 2.04, 2.2, r * 2.04, '#252f36');
  s.block('drum', x, h, z, r * 2.21, 0.66, r * 2.21, slate);
  s.solidDrum(x, h, z, r * 1.105, 0.66);
  s.shell('dome', [x, h, z], [2 * r, 2 * r, 2 * r], ivory);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    s.block('steel', x + r * Math.sin(a), h / 2, z + r * Math.cos(a), 0.47, h, 0.42, slate, a);
  }
  // A dark meridian slot between the sliding shutters.
  for (let i = 0; i < 18; i++) {
    const a = ((i + 0.5) * Math.PI) / 18;
    const y = h + r * Math.sin(a),
      v = z + r * Math.cos(a);
    s.block('steel', x, y, v, r * 0.36, 0.24, r * 0.19, '#20272e', 0, a - Math.PI / 2);
    for (const side of [-1, 1])
      s.block('steel', x + r * 0.2 * side, y, v, 0.44, 0.64, r * 0.19, slate, 0, a - Math.PI / 2);
  }
  s.span([x, h + 3, z], [x, h + r * 0.96, z + r * 1.22], r * 0.28, iron);
}

function gantry(s: Scenery, x: number, z: number, h: number, color: string) {
  for (const side of [-1, 1]) {
    const u = x + 32 * side;
    deck(s, u, 1, z, 6, 2.4, 8, concrete);
    s.block('steel', u, h / 2, z, 2, h, 3, color);
    s.solid(u, h / 2, z, 2, h, 3);
    s.span([u, h - 8, z], [u - side * 10, h, z], 1.1, color, 'steel');
    s.block('lamp', u, h + 4, z, 0.5, 0.5, 0.5, signal);
    for (let i = -36; i < 36; i += 4)
      s.span([x + i, h, z + side * 1.7], [x + i + 4, h + 3, z + side * 1.7], 0.4, color, 'steel');
  }
  for (const y of [h, h + 3]) {
    s.block('steel', x, y, z, 72, 0.82, 4, color);
    s.solid(x, y, z, 72, 0.82, 4);
  }
  deck(s, x - 13, h - 2.1, z, 6, 3.4, 5, iron);
  s.block('steel', x - 13, h - 1.8, z, 6.2, 1.5, 5.2, slate);
  for (const side of [-1, 1]) s.span([x - 13 + side * 2, h - 3, z], [x - 13, h - 9, z], 0.16, iron);
  s.block('steel', x - 13, h - 9, z, 1.6, 1.7, 1.3, ochre);
}

function quarry(s: Scenery, x: number, z: number) {
  gantry(s, x, z - 27, 26, ochre);
  // Benches fractured along the seams of the stone, with loose scree below.
  for (const side of [-1, 1]) {
    for (let n = 0; n < 4; n++) {
      const u = x + side * (18 + n * 6);
      const start = z + 14 + s.random() * 9;
      for (let v = start; v < z + 38; v += 6) {
        const h = 1.8 + n * 3.2 + s.random() * 2.7;
        deck(s, u, h / 2, v + 3, 6.1, h, 6.2, n % 2 ? '#907969' : '#ad9680');
        for (let j = 0; j < 9; j++) {
          const w = 1 + s.random() * 3;
          s.block(
            'scree',
            u + s.random() * 5 - 2.5,
            h - 0.24,
            v + s.random() * 6,
            w,
            w * 0.45,
            w * 0.85,
            j % 2 ? '#90826d' : '#b2a184',
            s.random(),
            0.12,
            0.3,
          );
        }
      }
      s.rubble(u, start - 1, 4.6, 55);
    }
  }
  for (let i = 0; i < 3; i++) boxcar(s, x - 8, 2.36, z - 19 - i * 5, '#735349');
}

function coolingTower(s: Scenery, x: number, z: number, h: number) {
  s.shell('cooler', [x, 0, z], [23, h, 23], '#afac9c');
  s.solidDrum(x, h, z, 7.8, 1.1);
  for (const y of [h - 5, h - 2, h]) {
    const width = 46 * (0.3 + 0.4 * (y / h - 0.7) ** 2) + 0.3;
    s.block('drum', x, y, z, width, 1.1, width, y === h ? iron : rust);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    s.block(
      'lamp',
      x + 7.3 * Math.sin(a),
      h + 0.68,
      z + 7.3 * Math.cos(a),
      0.43,
      0.43,
      0.43,
      signal,
    );
  }
}

function turbines(s: Scenery, x: number, z: number) {
  const blade = new THREE.Shape();
  blade.moveTo(-0.38, 0);
  blade.lineTo(-1.2, 5);
  blade.lineTo(0.32, 18);
  blade.lineTo(0.64, 18);
  blade.lineTo(0.68, 4);
  blade.lineTo(0.38, 0);
  const geometry = new THREE.ExtrudeGeometry(blade, { depth: 0.26, bevelEnabled: false });
  const paint = new THREE.MeshStandardMaterial({ color: ivory, roughness: 0.67 });
  return [-1, 0, 1].map((i) => {
    const u = x + i * 34,
      v = z + (i ? -25 : 25),
      h = 42 + i * 5;
    s.block('drum', u, h / 2, v, 2.7, h, 2.7, ivory);
    s.solid(u, h / 2, v, 2.5, h, 2.5);
    for (const y of [2, 6, h - 4]) s.block('drum', u, y, v, 2.8, 1.3, 2.8, rust);
    s.block('steel', u, h, v, 4, 3.2, 7, ivory);
    s.solid(u, h, v, 4, 3.2, 7);
    s.block('lamp', u, h + 1.8, v - 2, 0.46, 0.44, 0.46, signal);
    s.block('drum', u, h, v + 4, 2.8, 2.7, 2.8, rust, 0, Math.PI / 2);
    const rotor = new THREE.Group();
    rotor.name = 'Southwind • rotor';
    for (let j = 0; j < 3; j++) {
      const mesh = new THREE.Mesh(geometry, paint);
      mesh.rotation.z = (j * 2 * Math.PI) / 3;
      mesh.castShadow = mesh.receiveShadow = true;
      rotor.add(mesh);
    }
    rotor.position.set(u, h, v + 4.3);
    rotor.rotation.z = i * 0.72;
    s.group.add(rotor);
    return rotor;
  });
}

function substation(s: Scenery, x: number, z: number) {
  for (const side of [-1, 1]) {
    const v = z + side * 26;
    for (const u of [x - 29, x + 29]) {
      for (const dir of [-1, 1]) {
        for (const depth of [-1, 1]) {
          const foot = u + dir * 4,
            row = v + depth * 3;
          s.span([foot, 0, row], [u + dir, 42, v + depth], 0.77, iron, 'steel');
          deck(s, foot, 1, row, 2, 2.5, 2, concrete);
          for (let j = 0; j < 7; j++) {
            const w = 4 - (3 * j) / 7,
              d = 3 - (2 * j) / 7;
            s.span(
              [u + dir * w, j * 6, v + depth * d],
              [u - dir * (w - 3 / 7), j * 6 + 6, v + depth * (d - 2 / 7)],
              0.23,
              iron,
            );
          }
        }
      }
      s.solid(u, 21, v, 6, 42, 5);
      for (const y of [25, 32, 39]) {
        s.block('steel', u, y, v, 18, 0.73, 1.3, rust);
        for (const d of [-1, 1]) {
          s.span([u + d * 8, y, v], [u, y - 4, v], 0.42, iron);
          s.block('drum', u + d * 8, y - 1, v, 0.7, 2, 0.7, ivory);
          if (side < 0) s.line([u + d * 8, y - 2, v], [u + d * 8, y - 2, z + 26], 4, 0.11);
        }
      }
      s.block('lamp', u, 42.2, v, 0.69, 0.57, 0.69, signal);
    }
    for (const u of [x - 12, x]) {
      deck(s, u, 3, v, 8, 6, 10, slate);
      for (let k = -3; k <= 3; k++) s.block('steel', u + k, 3, v, 0.29, 5.8, 11, iron);
      for (const d of [-2, 0, 2]) s.block('drum', u + d, 7, v, 0.6, 2.4, 0.6, ivory);
    }
  }
}

/** Lit green crosses face all four approaches. The pad remains open on both axes. */
function serviceStop(s: Scenery, x: number, z: number) {
  const width = 2 * PAD_RADIUS;
  s.block('drum', x, 0.015, z, width, 0.16, width, ochre);
  s.block('drum', x, 0.04, z, width - 1, 0.16, width - 1, iron);
  for (const yaw of [0, Math.PI / 2]) {
    s.block('lamp', x, 0.14, z, 6.4, 0.04, 1.5, mint, yaw);
    s.block('lamp', x - 8, 17, z - 8, 5, 1.16, 1.16, mint, yaw);
  }
  s.block('lamp', x - 8, 17, z - 8, 1.17, 5, 1.17, mint);
  for (const i of [-1, 1]) {
    for (const j of [-1, 1]) {
      const u = x + i * 8,
        v = z + j * 8;
      const h = i + j === -2 ? 15 : 3;
      deck(s, u, h / 2, v, 1.2, h, 1.2, iron);
      s.block('lamp', u, 2.7, v, 1.24, 0.44, 1.24, mint);
      s.block('steel', u, 1, v, 1.28, 1.6, 1.28, ochre);
    }
  }
}

export function buildFrontier(s: Scenery) {
  const rotors: THREE.Group[] = [];
  for (const { x, z } of SERVICE_STOPS) serviceStop(s, x, z);
  for (const { kind, x, z } of DISTRICTS) {
    // Striped gates and paired amber lamps pick out the drive-through lanes at night.
    for (const side of [-1, 1]) {
      const u = x + side * 42;
      for (const v of [z - 3, z + 14]) {
        barrier(s, u, v, Math.PI / 2);
        s.block('steel', u, 2.15, v, 0.24, 2.2, 0.24, iron);
        s.block('lamp', u, 3.3, v, 0.45, 0.37, 0.45, '#ffad43');
      }
    }
    switch (kind) {
      case 'array':
        dish(s, x - 25, z - 24, 22, 0.62);
        dish(s, x + 27, z - 24, 17, -0.33);
        dish(s, x + 24, z + 28, 27, 2.1);
        ruin(s, x - 22, z + 26, 7, 3, slate);
        break;
      case 'quarry':
        quarry(s, x, z);
        break;
      case 'freight':
        for (const side of [-1, 1]) {
          gantry(s, x, z + side * 24, side < 0 ? 19 : 23, rust);
          for (let j = 0; j < 3; j++) {
            const v = z + side * (18 + j * 8);
            for (const u of [x - 18, x + 20]) boxcar(s, u, 2.36, v, j === 1 ? ochre : slate);
            for (const d of [-1, 1]) s.block('steel', x, 0.07, v + d, 87, 0.16, 0.14, iron);
          }
        }
        break;
      case 'plant':
        coolingTower(s, x - 25, z + 26, 54);
        coolingTower(s, x + 21, z + 26, 45);
        for (const u of [x - 31, x - 18, x - 5]) silo(s, u, z - 24);
        for (const u of [x + 23, x + 33]) chimney(s, u, z - 25, u - x + 27);
        for (const d of [-1, 1])
          s.span([x - 25, 9, z + 26 + d * 1.6], [x + 21, 9, z + 26 + d * 1.6], 2.4, rust);
        s.solid(x - 2, 9, z + 26, 46, 2.4, 5.6);
        break;
      case 'wind':
        rotors.push(...turbines(s, x, z));
        for (const u of [x - 30, x + 30]) silo(s, u, z + 27);
        break;
      case 'estate':
        for (const side of [-1, 1]) {
          ruin(s, x - 24, z + side * 25, 8, side < 0 ? 9 : 5, '#957260');
          ruin(s, x + 28, z + side * 25, 7, side < 0 ? 5 : 8, '#9c9383');
        }
        ruin(s, x - 2, z + 19, 3, 2, '#ab967c');
        break;
      case 'power':
        substation(s, x, z);
        break;
      case 'observatory':
        observatory(s, x - 22, z - 24, 15);
        observatory(s, x + 26, z - 23, 9);
        dish(s, x - 28, z + 28, 15, -0.72);
        ruin(s, x + 18, z + 29, 8, 4, slate);
        break;
    }
  }
  return rotors;
}
