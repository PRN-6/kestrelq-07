import {
  BRIDGE_Z,
  crossZ,
  heightAt,
  RIM_START,
  RING_ROADS,
  ringRadius,
  roadX,
  verge,
} from '../terrain/Valley';
import type { Point, Scenery } from './Scenery';
import { CITY, CITY_HALF, DISTRICTS, SERVICE_STOPS } from '../Frontier';

const rust = '#86412d',
  iron = '#373837',
  pale = '#b7ab90',
  cement = '#948978',
  dark = '#574e42',
  yellow = '#d18a34';
const white = '#e3dabb';

// Painted identification on buildings and the surviving viaduct piers.
// Flat strokes, so these marks work offline without rasterising fonts.
function numberMark(s: Scenery, x: number, y: number, z: number, h: number) {
  const stroke = (u: number, v: number, w: number, a: number) =>
    s.block('steel', x + u * h, y + v * h, z, w * h, a * h, 0.016, white);
  stroke(-0.31, 0.44, 0.42, 0.105);
  stroke(-0.31, -0.44, 0.42, 0.105);
  stroke(-0.514, 0, 0.106, 0.78);
  stroke(-0.107, 0, 0.106, 0.78);
  stroke(0.29, 0.44, 0.46, 0.105);
  stroke(0.466, 0.254, 0.108, 0.275);
  s.block('steel', x + 0.285 * h, y - 0.16 * h, z, h * 0.11, h * 0.71, 0.016, white, 0, 0, -0.48);
}

// Ribbed boxcars frame the breach. Each body uses a single collision shape.
export function boxcar(
  s: Scenery,
  x: number,
  y: number,
  z: number,
  paint: string,
  yaw = 0,
  roll = 0,
) {
  const c = Math.cos(yaw),
    t = Math.sin(yaw);
  const local = (u: number, v: number, w: number): Point => {
    const dx = u * Math.cos(roll) - v * Math.sin(roll);
    return [x + c * dx + t * w, y + u * Math.sin(roll) + v * Math.cos(roll), z - t * dx + c * w];
  };
  const panel = (u: number, v: number, w: number, a: number, b: number, d: number, color: string) =>
    s.block('steel', ...local(u, v, w), a, b, d, color, yaw, 0, roll);
  panel(0, 0, 0, 11.92, 3.08, 2.96, paint);
  panel(0, 1.59, 0, 12.14, 0.16, 3.1, dark);
  panel(0, -1.66, 0, 12.35, 0.35, 2.91, iron);
  s.solid(...local(0, -0.18, 0), 12.18, 3.74, 3, yaw, 0, roll);
  for (const side of [-1, 1]) {
    for (let i = -8; i <= 8; i++) panel(i * 0.727, 0, 1.5 * side, 0.098, 3.1, 0.094, paint);
    panel(0.34, 0.02, 1.57 * side, 3.28, 3.08, 0.11, dark);
    panel(0.34, 0.02, 1.65 * side, 3.06, 2.87, 0.09, paint);
    for (let i = -3; i <= 3; i++) panel(0.34, i * 0.39, 1.71 * side, 3, 0.072, 0.057, dark);
    panel(-4.22, 0.51, 1.56 * side, 1.57, 0.46, 0.038, pale);
    panel(4.41, -1.29, 1.56 * side, 1.92, 0.14, 0.038, yellow);
    for (const u of [-4.81, -3.43, 3.43, 4.81]) {
      const a = local(u, -2.08, side * 0.8),
        b = local(u, -2.08, side * 1.23);
      s.span(a, b, 0.88, iron);
    }
  }
}

function viaduct(s: Scenery) {
  const z = BRIDGE_Z;
  for (const side of [-1, 1]) {
    const start = side < 0 ? -27 : 10;
    for (let k = 0; k < 6; k++) {
      const x = start + side * 24 * k;
      const foot = heightAt(x, z) - 1.8;
      if (foot < 9) {
        s.block('masonry', x, (foot + 9) * 0.5, z, 3.65, 9 - foot, 6.3, cement);
        s.block('masonry', x, foot + 1.79, z, 4.72, 3.58, 7.24, dark);
        s.block('masonry', x, 8.41, z, 5.34, 1.18, 7.74, pale);
        s.solid(x, (9 + foot) * 0.5, z, 4.24, 9 - foot, 7);
        for (const dir of [-1, 1]) {
          s.block('masonry', x, 4, z + dir * 3.16, 3.67, 0.68, 0.09, '#913f2f');
          s.block('masonry', x + dir * 1.61, 4, z, 0.36, 7.87, 6.67, '#706657');
        }
        if (k === 0) numberMark(s, x, 5.89, z + 3.18, 1.99);
        s.rubble(x, z + 3.44, 4, 44);
      }
      const mid = x + side * 12;
      s.block('masonry', mid, 9.49, z, 24, 1.05, 7.34, cement);
      s.solid(mid, 9.5, z, 24, 1.15, 7.4);
      for (const dir of [-1, 1]) {
        const vz = z + dir * 3.52;
        s.block('steel', mid, 9.2, vz, 23.96, 1.04, 0.51, iron);
        s.block('steel', mid, 9.97, vz, 23.96, 0.23, 0.73, rust);
        s.block('steel', mid, 14.03, vz, 23.96, 0.39, 0.45, rust);
        for (let j = 0; j < 6; j++) {
          const u = x + side * j * 4;
          s.block('steel', u, 11.9, vz, 0.235, 4.2, 0.346, rust);
          s.span([u, 10.08, vz], [u + side * 4, 13.96, vz], 0.267, '#934b35', 'steel');
          s.block('steel', u, 9.14, vz, 0.34, 1.45, 0.658, dark);
          if (j % 2 === 0) s.block('steel', u, 13.96, z, 0.267, 0.23, 7.45, iron);
        }
        s.block('steel', mid, 10.17, z + dir * 0.94, 24, 0.19, 0.17, iron);
      }
      for (let j = 0; j < 24; j++)
        s.block('masonry', x + side * j, 10.05, z, 0.29, 0.24, 3.78, dark);
      if (k % 2 === 0) {
        s.block('lamp', x, 17.84, z - 2, 0.29, 0.3, 0.29, '#ff3922');
        s.block('steel', x, 13.92, z - 2, 0.217, 7.93, 0.22, iron);
        s.block('steel', x, 17.6, z, 0.22, 0.19, 5.8, iron);
        if (k < 4) s.line([x, 17.56, z], [x + side * 48, 17.56, z], 1.48);
      }
    }
    // Jagged ends of the broken span. Leave a wide opening above the western lane.
    for (let j = 0; j < 11; j++) {
      const len = 1.3 + s.random() * 4.38,
        v = z - 3 + j * 0.59;
      s.block(
        'masonry',
        start - side * len * 0.5,
        9.41,
        v,
        len + 0.22,
        0.71,
        0.65,
        cement,
        0,
        0,
        side * s.random() * 0.23,
      );
      s.span(
        [start - side * len * 0.68, 9.35, v],
        [start - side * (len + 1.6), 8 - s.random() * 2.4, v],
        0.068,
        iron,
      );
    }
    for (const dir of [-1, 1]) {
      const v = z + dir * 3.49;
      s.span([start, 14, v], [start - side * 5.3, 12.28, v], 0.355, rust, 'steel');
      s.span([start - side * 5.3, 12.28, v], [start - side * 3.51, 9.5, v], 0.27, rust, 'steel');
      s.line([start - side * 5.1, 12.2, v], [start - side * 6.9, 4.5, v], 2.4, 0.067);
    }
  }
  s.line([-27, 17.59, z], [10, 17.59, z], 9.4, 0.065);
  const l = 11.42;
  s.block('masonry', 4.5, 4.68, z, l, 1.28, 6.04, cement, 0, 0, 0.85);
  s.solid(4.5, 4.68, z, l, 1.28, 6.04, 0, 0, 0.85);
  for (const d of [-1, 1])
    s.block('steel', 4.51, 4.73, z + d * 3.03, l, 0.79, 0.42, rust, 0, 0, 0.85);
  s.rubble(0.5, z, 7, 180);
  boxcar(s, 26.5, 12.78, z, '#874a32');
  boxcar(s, 39.24, 12.78, z, '#525f56');
  boxcar(s, -31.6, 12.48, z, '#694535', -0.052, -0.068);
  boxcar(s, -44.26, 12.78, z, '#986439');
  boxcar(s, 7.6, 1.74, z - 7, '#734331', 0.39, 0.157);
  s.rubble(3.1, z - 4.7, 3.8, 41);
}

export function ruin(
  s: Scenery,
  x: number,
  z: number,
  cols: number,
  floors: number,
  paint: string,
) {
  const ground = heightAt(x, z),
    width = cols * 3.75,
    depth = 9.8;
  const left = x - width / 2,
    base = ground - 0.12;
  // Ground-anchored heavy foundation plinth + shadowed interior partition core so rooms don't read hollow.
  s.block('masonry', x, base - 1.175, z, width + 0.48, 4, depth + 0.48, '#464038');
  s.solid(x, base - 1.5, z, width + 0.48, 3, depth + 0.48);
  const coreCols = Math.max(2, Math.floor(cols * 0.65));
  s.block(
    'masonry',
    x - width * 0.15,
    base + Math.max(1, floors - 1) * 1.65,
    z,
    coreCols * 3.2,
    Math.max(1, floors - 1) * 3.3,
    depth * 0.36,
    '#2a2623',
  );
  const limits = Array.from({ length: cols }, (_, i) =>
    Math.max(1, floors - Math.floor((i / cols) * floors * 0.83 + s.random() * 1.6)),
  );
  limits[0] = floors;
  for (let j = 0; j < floors; j++) {
    const y = base + j * 3.45;
    for (let k = 0; k < cols; k++) {
      const cx = left + (k + 0.5) * 3.75;
      if (limits[k]! <= j) continue;
      if (j > 0 || k !== cols - 1) {
        s.block('masonry', cx, y - 0.11, z, 3.72, 0.36, depth + 0.39, j === 0 ? dark : cement);
        if (j > 0) s.solid(cx, y - 0.11, z, 3.75, 0.36, depth + 0.4);
      }
      for (const side of [-1, 1]) {
        const vz = z + side * depth * 0.5;
        const broken = j === limits[k]! - 1 && s.random() > 0.41;
        const color = s.random() < 0.15 ? cement : paint;
        const door = j === 0 && k === 1;
        const h = broken ? 1.98 + s.random() : 3.47;
        s.block('masonry', cx - 1.53, y + h / 2, vz, 0.69, h, 0.59, color);
        if (!door) {
          const sill = broken ? s.random() * 0.79 + 0.21 : 1.15;
          s.block('masonry', cx + 0.335, y + sill * 0.5, vz, 3.04, sill, 0.52, color);
          s.block('masonry', cx + 0.335, y + sill + 0.015, vz, 3.07, 0.128, 0.66, cement);
        }
        if (!broken) {
          s.block('masonry', cx + 0.333, y + 3.07, vz, 3.08, 0.623, 0.48, color);
          s.block('steel', cx + 1.48, y + 1.85, vz, 0.09, 2.08, 0.22, iron);
          if (s.random() < 0.58 && !door) {
            s.block('steel', cx + 0.1, y + 2.14, vz, 0.068, 1.64, 0.115, iron);
            s.block('steel', cx + 0.23, y + 2.37, vz, 2.88, 0.064, 0.133, iron);
          }
        } else {
          for (let m = 0; m < 4; m++) {
            const off = s.random() * 0.32;
            s.span(
              [cx - 1.6 + off, y + h - 0.16, vz],
              [cx - 1.45 + off, y + h + s.random() * 1.73, vz + 0.32 * s.random()],
              0.041,
              iron,
            );
          }
        }
        if (door) {
          s.solid(cx - 1.53, y + 1.65, vz, 0.69, 3.7, 0.59);
          s.solid(cx + 0.335, y + 3.07, vz, 3.04, 0.62, 0.59);
        } else s.solid(cx, y + h * 0.5 - 0.21, vz, 3.74, h + 0.46, 0.6);
        if (!j) {
          s.rubble(cx, vz + side, 2.85, 25);
          if (!door) s.block('masonry', cx, y - 0.36, vz, 3.74, 1.04, 0.62, dark);
        }
      }
      if (j === limits[k]! - 1 && j > 0) {
        s.block('masonry', cx + 0.33, y + 0.58, z - 2.65, 2.9, 1.8, 0.46, paint, 0, 0, -0.29);
        if (s.random() < 0.6)
          s.span(
            [cx - 1.5, y + 2.45, z + 4.8],
            [cx + 1.36, y + 0.18, z + 1.89],
            0.19,
            iron,
            'steel',
          );
      }
    }
    s.block('masonry', left, y + 1.65, z, 0.45, 3.48, depth, paint);
    s.solid(left, y + 1.65, z, 0.45, 3.48, depth);
    if (j < limits[cols - 1]!) {
      s.block('masonry', x + width / 2, y + 1.66, z, 0.47, 3.56, depth, cement);
      s.solid(x + width / 2, y + 1.66, z, 0.47, 3.56, depth);
    }
  }
  // Poured stairwell, parapet, utility chase and flaking service stripe.
  const cx = left + 1.55;
  const h = floors * 3.45 + 1.16;
  s.block('masonry', cx, base + h * 0.5 - 0.38, z + 2.3, 3.6, h + 1.12, 6.01, '#796e60');
  s.solid(cx, base + h * 0.5 - 0.38, z + 2.3, 3.6, h + 1.12, 6.01);
  s.block('masonry', cx, base + h - 0.82, z + 5.34, 3.65, 0.75, 0.15, rust);
  s.block('masonry', cx, base + h + 0.12, z + 2.3, 3.84, 0.29, 6.35, pale);
  numberMark(s, cx, base + h - 2.76, z + 5.33, 2.01);
  s.block('steel', cx, base + h - 1.32, z + 5.47, 1.14, 0.19, 0.46, iron);
  s.block('lamp', cx, base + h - 1.47, z + 5.54, 0.92, 0.13, 0.23, '#ffce84');
  for (let k = 0; k < 3; k++)
    s.block(
      'beam',
      left - 0.38 - 0.13 * k,
      base + h * 0.5,
      z + 3.7 - k * 0.41,
      0.17,
      h,
      0.17,
      iron,
    );
  for (let k = 0; k < 12; k++) {
    const u = x + width * 0.48 + s.random() * 4 - 2,
      v = z + s.random() * 8 - 4;
    s.block(
      'masonry',
      u,
      ground + s.random() * 0.69,
      v,
      1.2 + s.random() * 2,
      0.41,
      1.49,
      cement,
      s.random() * 1.4,
      s.random() * 0.71,
      s.random() * 0.8,
    );
  }
  s.rubble(x + width / 2, z, 6.1, 100);
}

function waterTower(s: Scenery, x: number, z: number) {
  const y = heightAt(x, z);
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const u = x + i * 2.65,
        v = z + j * 2.65;
      s.block('masonry', u, y - 0.65, v, 1.31, 3.59, 1.31, cement);
      s.block('steel', u, y + 6.94, v, 0.48, 13.9, 0.48, iron);
      s.solid(u, y + 6.43, v, 0.86, 15, 0.86);
      for (let k = 0; k < 3; k++) {
        const h = y + 0.9 + k * 4.08;
        s.span([u, h, v], [x - i * 2.65, h + 4, v], 0.175, rust, 'steel');
        s.span([u, h, v], [u, h + 4, z - j * 2.65], 0.175, rust, 'steel');
        s.block('steel', u, h + 4, z, 0.17, 0.21, 5.44, iron);
      }
    }
  s.block('drum', x, y + 16.28, z, 8.72, 5.89, 8.72, '#8a4c37');
  s.solid(x, y + 16.28, z, 8.1, 6.14, 8.1);
  s.block('drum', x, y + 17.48, z, 8.75, 1.12, 8.75, pale);
  for (let i = 0; i < 6; i++) s.block('drum', x, y + 13.35 + 1.16 * i, z, 8.93, 0.123, 8.93, iron);
  s.block('roof', x, y + 20.12, z, 9.66, 1.92, 9.66, '#4f504b');
  s.block('lamp', x, y + 21.17, z, 0.25, 0.36, 0.25, '#ff3922');
  s.block('drum', x, y + 13.32, z, 10, 0.24, 10, iron);
  for (let j = 0; j < 24; j++) {
    const a = (j * Math.PI) / 12,
      b = a + Math.PI / 12;
    const u = x + 4.94 * Math.sin(a),
      v = z + 4.94 * Math.cos(a);
    s.span([u, y + 13.34, v], [u, y + 14.38, v], 0.061, iron);
    s.span(
      [u, y + 14.38, v],
      [x + 4.94 * Math.sin(b), y + 14.38, z + 4.94 * Math.cos(b)],
      0.061,
      iron,
    );
  }
  for (const i of [-1, 1]) s.block('beam', x + 0.36 * i, y + 7, z + 4.76, 0.062, 14, 0.062, iron);
  for (let j = 0; j < 33; j++)
    s.block('steel', x, y + 1 + j * 0.39, z + 4.76, 0.814, 0.04, 0.08, iron);
}

export function barrier(s: Scenery, x: number, z: number, yaw: number) {
  const y = heightAt(x, z);
  s.block('masonry', x, y + 0.235, z, 4.65, 0.72, 1.08, cement, yaw);
  s.block('masonry', x, y + 0.81, z, 4.54, 1.19, 0.63, pale, yaw);
  s.solid(x, y + 0.63, z, 4.64, 1.57, 0.95, yaw);
  for (const sign of [-1, 1]) {
    const c = Math.cos(yaw),
      t = Math.sin(yaw);
    s.block(
      'steel',
      x + t * 0.322 * sign,
      y + 1.01,
      z + c * 0.322 * sign,
      4.47,
      0.68,
      0.044,
      iron,
      yaw,
    );
    for (let k = -3; k <= 3; k++) {
      const off = 0.611 * k;
      s.block(
        'steel',
        x + off * c + t * 0.357 * sign,
        y + 1.01,
        z - off * t + c * 0.357 * sign,
        0.257,
        0.719,
        0.022,
        yellow,
        yaw,
        0,
        -0.507,
      );
    }
  }
  s.rubble(x, z, 3.4, 25);
}

function linePoles(s: Scenery) {
  let prev: Point | undefined;
  for (let i = Math.ceil((122 - RIM_START) / 22); i <= (122 + RIM_START) / 22; i++) {
    const z = -122 + i * 22,
      x = roadX(z) + 8.8,
      y = heightAt(x, z);
    if (i === 3 || i === 8 || verge(x, z) < 1.5) {
      prev = undefined;
      continue;
    }
    const lean = i === 5 ? -0.226 : i === 6 ? 0.092 : 0.026;
    const top: Point = [x + lean * 8, y + 8, z];
    s.span([x, y - 0.6, z], top, 0.35, dark, 'bark');
    s.solid(x + lean * 3.8, y + 3.7, z, 0.344, 8.5, 0.344, 0, 0, -lean);
    s.block('steel', top[0], y + 7.56, z, 3.21, 0.18, 0.23, iron, 0, 0, -lean);
    const armX = x + lean * 5.7;
    s.span([armX, y + 5.7, z], [armX - 2.4, y + 6.21, z], 0.12, iron);
    s.span([armX - 2.4, y + 6.21, z], [armX - 3.12, y + 6.21, z], 0.12, iron);
    s.streetLamp(armX - 3.12, y + 6, z);
    for (const j of [-1, 0, 1]) {
      const end: Point = [top[0] + j * 1.282, y + 7.89 - lean * j * 1.29, z];
      s.block('beam', end[0], end[1] - 0.13, z, 0.164, 0.39, 0.164, '#473a31');
      if (prev)
        s.line(
          [prev[0] + j * 1.282, prev[1] - 0.1, prev[2]],
          end,
          1.23 + Math.abs(j) * 0.31,
          0.035,
        );
    }
    prev = top;
  }
}

export function chimney(s: Scenery, x: number, z: number, h: number) {
  const y = heightAt(x, z);
  s.block('drum', x, y + h * 0.5, z, 4.9, h, 4.9, '#754639');
  s.solid(x, y + h * 0.5, z, 4.44, h, 4.44);
  for (let i = 0; i < 3; i++)
    s.block('drum', x, y + h - 2 - i * 4.6, z, 4.93, 1.67, 4.93, '#b9ab91');
  s.block('drum', x, y + h, z, 5.51, 0.79, 5.51, iron);
  for (const sign of [-1, 1])
    s.block('lamp', x + sign * 2, y + h + 0.54, z, 0.38, 0.39, 0.38, '#ff3922');
  for (let i = 0; i < 4; i++) s.block('drum', x, y + h - 4.1 - i * 6, z, 5.16, 0.26, 5.16, iron);
  s.block('drum', x, y - 0.6, z, 5.6, 3, 5.6, dark);
}

export function silo(s: Scenery, x: number, z: number) {
  const y = heightAt(x, z);
  s.block('drum', x, y + 5, z, 10.8, 11.46, 10.8, '#777b72');
  s.block('drum', x, y + 8.9, z, 10.89, 1.22, 10.89, rust);
  s.block('roof', x, y + 11.46, z, 11.1, 1.57, 11.1, '#555451');
  s.solid(x, y + 5, z, 9.93, 11.97, 9.93);
  for (let i = 0; i < 7; i++) s.block('drum', x, y + 0.97 + i * 1.53, z, 11.01, 0.106, 11.01, dark);
  s.block('drum', x, y - 1.3, z, 11.2, 3.6, 11.2, dark);
}

function works(s: Scenery) {
  for (const [x, z, h] of [
    [-69, -97, 36],
    [-85, -114, 29],
    [103, 78, 41],
  ] as const) {
    chimney(s, x, z, h);
  }
  for (const [x, z] of [
    [-69, -77],
    [-56, -77],
    [77, 100],
    [89, 100],
    [100, 100],
  ] as const) {
    silo(s, x, z);
  }
}

// The four upland mills are visible from the outer loop. Their roof decks,
// catwalks and stacks give the grapples several different approach heights.
function mill(s: Scenery, x: number, z: number, paint: string, h: number) {
  const y = heightAt(x, z);
  s.block('masonry', x, y + 3, z, 22, 14, 14, cement);
  s.solid(x, y + 3, z, 22, 14, 14);
  for (const side of [-1, 1]) {
    s.block('steel', x, y + 8.1, z + side * 7.02, 22, 2.1, 0.13, iron);
    for (let i = -5; i <= 5; i++)
      s.block('steel', x + i * 2, y + 8.1, z + side * 7.12, 0.14, 2.2, 0.13, pale);
    s.block('steel', x + 5, y + 3.1, z + side * 7.05, 7, 6.2, 0.2, paint);
    for (let i = 1; i <= 5; i++)
      s.block('steel', x + 5, y + i, z + side * 7.16, 7, 0.08, 0.1, dark);
    silo(s, x + side * 6.4, z + 19);
  }
  s.block('steel', x, y + 10.16, z, 23, 0.32, 15, paint);
  s.block('steel', x, y + 11.6, z, 14, 2.6, 4, iron);
  s.solid(x, y + 11.45, z, 14, 2.9, 4);
  s.block('steel', x, y + 10, z + 10.5, 2.4, 0.42, 7, iron);
  s.solid(x, y + 10, z + 10.5, 2.4, 0.42, 7);
  chimney(s, x + 18, z - 4, h);
  chimney(s, x + 24, z + 4, h - 8);
}

function outerDistricts(s: Scenery) {
  s.reserve(CITY.x, CITY.z, CITY_HALF + 7, CITY_HALF + 7);
  for (const { x, z } of DISTRICTS) s.reserve(x, z, 47, 47);
  for (const { x, z } of SERVICE_STOPS) s.reserve(x, z, 16, 16);
  // Leave the main roads and their intersections unobstructed.
  for (const sign of [-1, 1]) {
    waterTower(s, roadX(sign * 180) + 27, sign * 180);
    ruin(s, roadX(sign * 326) - 29, sign * 326, 5, 5, '#927c69');
    chimney(s, roadX(sign * 390) + 23, sign * 390, 34);
    // The eastern approach now leads into the city street grid.
    if (sign > 0) continue;
    waterTower(s, sign * 322, crossZ(sign * 322) - 24);
    ruin(s, sign * 180, crossZ(sign * 180) + 29, 4, 4, '#ad9576');
    silo(s, sign * 397, crossZ(sign * 397) + 26);
    silo(s, sign * 409, crossZ(sign * 409) + 26);
  }
  for (const radius of RING_ROADS) {
    const count =
      radius === RING_ROADS[0] ? 16 : radius === RING_ROADS[1] ? 32 : Math.round(radius / 22);
    for (let i = 0; i < count; i++) {
      const a = ((i + 0.5) * Math.PI * 2) / count;
      const r = ringRadius(a, radius) + (i % 2 ? -28 : 28);
      const x = r * Math.cos(a),
        z = r * Math.sin(a);
      if (Math.max(Math.abs(x), Math.abs(z)) < 158 || verge(x, z) < 17 || !s.clear(x, z, 20))
        continue;
      switch (i % 5) {
        case 0:
          ruin(s, x, z, 4 + (i % 3), 3 + (i % 4), i % 2 ? '#ab977b' : '#8e6f5c');
          break;
        case 1:
          waterTower(s, x, z);
          break;
        case 2:
          silo(s, x - 6, z);
          silo(s, x + 6, z);
          break;
        case 3:
          chimney(s, x, z, 31 + (i % 4) * 5);
          if (verge(x + 10, z + 9) > 8) silo(s, x + 10, z + 9);
          break;
        default:
          // A small freight siding behind the roadside barriers.
          for (const side of [-1, 1]) {
            boxcar(
              s,
              x,
              heightAt(x, z + side * 3) + 2.48,
              z + side * 3,
              side > 0 ? rust : '#626452',
            );
            barrier(s, x + side * 10, z, Math.PI / 2);
          }
      }
    }
  }
  mill(s, -435, -431, '#6b796b', 53);
  mill(s, 410, -447, rust, 42);
  mill(s, -423, 408, '#a17439', 46);
  mill(s, 428, 419, '#536770', 58);
}

export function buildRailDistrict(s: Scenery) {
  viaduct(s);
  ruin(s, -25, -24, 5, 4, '#948573');
  ruin(s, 40, -38, 5, 3, '#b09d80');
  ruin(s, 56, -85, 7, 5, '#887566');
  ruin(s, -41, -102, 5, 3, '#977a61');
  ruin(s, -78, -3, 7, 4, '#846451');
  ruin(s, -88, 63, 4, 2, '#9e8768');
  ruin(s, -41, 82, 5, 4, '#8d7e6c');
  ruin(s, 22, 81, 5, 2, '#ac9c80');
  ruin(s, 88, 9, 6, 3, '#8e7761');
  ruin(s, 102, -20, 4, 4, '#9b866d');
  ruin(s, 59, 58, 6, 3, '#947457');
  waterTower(s, 23, -23);
  waterTower(s, -70, 87);
  works(s);
  linePoles(s);
  for (const [x, z, yaw] of [
    [-8.5, -8, -0.31],
    [-13.4, -9.28, -0.22],
    [12, -16, 0.28],
    [16.7, -17.37, 0.28],
    [-33, -46, 0.7],
    [21, 25, -0.45],
    [-19, 24, 0.4],
    [17, -60, 0.02],
    [-29, 57, 0.54],
    [73, 25, 0.36],
    [-88, -29, -0.46],
    [-84, -27, -0.46],
    [-53, 18, 0.4],
    [52, -69, 0.81],
    [39, 16, 0.13],
  ] as const)
    barrier(s, x, z, yaw);
  outerDistricts(s);
  for (let z = -RIM_START + 2; z < RIM_START; z += 6) {
    const x = roadX(z) - 6.04;
    if (verge(x, z) < 0.4 || s.random() < 0.26 || !s.clear(x, z, 0.45)) continue;
    const y = heightAt(x, z);
    s.block('masonry', x, y + 0.41, z, 0.19, 1.04, 0.193, pale);
    s.block('steel', x, y + 0.689, z, 0.211, 0.305, 0.212, iron);
    s.block('steel', x, y + 0.681, z + 0.108, 0.092, 0.162, 0.028, yellow);
  }
}
