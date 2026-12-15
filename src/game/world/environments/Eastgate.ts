import { CITY, CITY_HALF } from '../Frontier';
import { randomStream, verge } from '../terrain/Valley';
import type { Scenery } from './Scenery';

// Storeys left standing, north to south. The gaps follow both ring roads.
// The offices at the heart of the city give way to low apartment blocks.
const skyline = [
  [5, 9, 12, 17, 6, 0, 4, 8],
  [0, 11, 15, 6, 13, 0, 0, 4],
  [8, 0, 21, 12, 19, 8, 0, 12],
  [11, 0, 8, 26, 16, 9, 0, 5],
  [6, 0, 18, 21, 7, 15, 0, 9],
  [0, 0, 6, 17, 23, 11, 0, 13],
  [0, 13, 9, 5, 16, 0, 8, 4],
  [7, 4, 13, 10, 6, 0, 5, 9],
] as const;

const concrete = '#958e80';
const char = '#494543';
const rust = '#743e28';
const iron = '#373737';
const walls = ['#afa593', '#75858a', '#916655', '#bca98d', '#757976', '#968572'];
const storey = 4;

export const CITY_LOTS = skyline.flatMap((row, j) =>
  row.flatMap((floors, i) => {
    if (!floors) return [];
    const x = CITY.x - CITY_HALF + (i + 0.5) * CITY.block;
    const dz = (j + 0.5) * CITY.block - CITY_HALF;
    // Give the winding avenue four more metres on each side.
    const z = CITY.z + dz + (Math.abs(dz) === CITY.block / 2 ? Math.sign(dz) * 4 : 0);
    return [{ x, z, floors, id: j * CITY.blocks + i }];
  }),
);

type Lot = (typeof CITY_LOTS)[number];

// Structural pieces share the same dimensions and rotation for rendering,
// camera rays, grapple anchors, rain cover and chassis collision.
function slab(
  s: Scenery,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: string,
  roll = 0,
  kind: 'masonry' | 'facade' | 'steel' = 'masonry',
  tilt = 0,
) {
  s.block(kind, x, y, z, w, h, d, color, 0, tilt, roll);
  s.solid(x, y, z, w, h, d, 0, tilt, roll);
}

function tower(s: Scenery, { x, z, id, floors }: Lot) {
  const rand = randomStream(3791 + id * 263);
  const w = 22 + Math.floor(rand() * 5) * 2;
  const d = 16 + Math.floor(rand() * 5) * 2;
  const paint = walls[Math.floor(rand() * walls.length)]!;
  const sign = rand() < 0.5 ? -1 : 1;
  const arcade = id % 3 === 0;
  const base = arcade ? 5 : 0;
  const width = w / 3;

  if (arcade) {
    // Recessed lift lobby with a passage under the building on either side.
    slab(s, x, 2.4, z, width, 5, d * 0.54, char);
    for (const a of [-1, 1])
      for (const b of [-1, 1])
        slab(s, x + a * (w / 2 - 1), 2.4, z + b * (d / 2 - 1), 1.1, 5, 1.1, concrete);
    slab(s, x, base - 0.35, z, w + 0.8, 0.7, d + 0.8, concrete);
  }

  // One wing has pancaked, the other has lost a corner. Break through
  // the surviving shell in places, leaving an open two-storey gash.
  const short = Math.floor(floors * (0.29 + rand() * 0.38));
  const levels = [Math.max(1, short), floors, Math.ceil(floors * (0.6 + rand() * 0.35))];
  if (id % 4 === 1) [levels[1], levels[2]] = [levels[2]!, levels[1]!];
  for (let k = 0; k < 3; k++) {
    const u = x + sign * (k - 1) * width;
    const depth = d - (k === 1 ? 0 : rand() * 2.5 + 0.3);
    const n = levels[k]!;
    const roof = base + n * storey;
    const stripped = k === 2 && n >= 5 && id % 3 !== 2;
    const bite = k !== 1 && n >= 7 && rand() < 0.65;
    const cut = base + Math.floor(n * (0.32 + 0.27 * rand())) * storey;
    const wallTop = stripped ? roof - Math.min(5, n - 2) * storey : roof;
    const wall = (bottom: number, top: number) => {
      if (top > bottom)
        slab(s, u, (top + bottom) * 0.5, z, width, top - bottom, depth, paint, 0, 'facade');
    };
    if (stripped) {
      // An entire corner is down to the frame. The slabs retreat unevenly
      // up the frame, still tied into the surviving side of the tower.
      wall(base, wallTop);
      const missing = (roof - wallTop) / storey;
      for (const a of [-1, 1]) {
        const v = z + a * (depth * 0.5 - 0.8);
        const h = roof - wallTop - (a === sign ? 4.8 : 1.2);
        slab(s, u + sign * (width * 0.5 - 0.92), wallTop + h / 2, v, 0.68, h, 0.68, char);
        s.span(
          [u, wallTop, v],
          [u - sign * width * 0.35, wallTop + storey, v],
          0.31,
          rust,
          'steel',
        );
      }
      for (let j = 0; j < missing; j++) {
        const y = wallTop + j * storey;
        const gap = j === 0 ? 0 : rand() * 0.33;
        const path = depth * (1 - gap);
        const v = z - sign * depth * gap * 0.5;
        const bank = j === missing - 1 ? -sign * 0.26 : (rand() - 0.5) * 0.07;
        slab(s, u, y + 0.18, v, width, 0.43, path, concrete, bank);
        const edge = v + (sign * path) / 2;
        s.block('steel', u, y + 0.14, edge, width, 0.47, 0.34, rust, 0, 0, bank);
        for (let t = 0; t < 5; t++) {
          const offset = (rand() - 0.5) * width;
          s.block(
            'masonry',
            u + offset,
            y + 0.22 + bank * offset,
            edge,
            0.55 + rand(),
            0.35 + rand() * 0.7,
            1 + rand() * 1.5,
            char,
            rand() * 0.3,
            rand() * 0.84,
          );
        }
      }
      s.line(
        [u - sign * 3, roof, z + depth / 2],
        [u + sign * 3, wallTop + 1, z + depth / 2],
        8,
        0.095,
      );
    } else if (bite) {
      wall(base, cut);
      wall(cut + 8, roof);
      slab(s, u, cut + 0.16, z, width, 0.32, depth + 0.4, char);
      slab(s, u, cut + 7.82, z, width, 0.36, depth + 0.4, char);
      for (const a of [-1, 1]) {
        const v = z + a * (depth / 2 - 1);
        slab(s, u + sign * (k - 1) * (width / 2 - 1), cut + 4, v, 0.65, 8, 0.65, char);
        s.span([u - 3, cut + 0.2, v], [u + 3, cut + 6, v], 0.23, rust, 'steel');
      }
      slab(s, u, cut + 3.6, z - 1, width, 0.31, depth * 0.71, concrete, sign * 0.19);
    } else wall(base, roof);

    // Fin strips give the facade real depth at street level and in silhouette.
    for (const a of [-1, 1]) {
      const v = z + (a * depth) / 2;
      s.block(
        'masonry',
        u - width / 2 + 0.2,
        (base + wallTop) * 0.5,
        v,
        0.5,
        wallTop - base,
        0.5,
        char,
      );
      if (n >= 9)
        s.block(
          'steel',
          u + width / 2 - 0.22,
          (base + wallTop) * 0.5,
          v,
          0.31,
          wallTop - base,
          0.4,
          iron,
        );
      if (!arcade) {
        s.block('steel', u, 1.65, v + 0.06 * a, width * 0.65, 3.3, 0.16, iron);
        s.block(
          'steel',
          u,
          3.38,
          v + 0.44 * a,
          width * 0.8,
          0.26,
          0.95,
          id % 2 ? '#446b69' : '#97502e',
        );
      }
    }

    if (stripped) {
      // Remnants of the uppermost floor and a hanging column.
      slab(s, u - sign * width * 0.22, roof, z, width * 0.56, 0.58, depth, concrete);
      slab(s, u - sign * width * 0.27, (wallTop + roof) * 0.5, z, 0.72, roof - wallTop, 0.84, char);
      s.span([u, roof, z], [u + sign * width * 0.5, roof - 6, z + depth * 0.5], 0.5, rust, 'steel');
      continue;
    }
    // The torn-off upper wing tilts out over the pavement on the west
    // approach and along the southern avenue. The slab below bears its weight.
    if (k === 0 && [16, 18, 34, 44, 52].includes(id)) {
      const tilt = sign * (0.29 + rand() * 0.24);
      const h = storey * (floors > 15 ? 6 : 3);
      const ux = u - h * 0.5 * Math.sin(tilt);
      const uy = roof + h * 0.5 * Math.cos(tilt);
      slab(s, ux, uy, z, width, h, depth, paint, tilt, 'facade');
      slab(
        s,
        u - h * Math.sin(tilt),
        roof + h * Math.cos(tilt),
        z,
        width + 0.75,
        0.64,
        depth + 0.6,
        char,
        tilt,
      );
      for (const a of [-1, 1]) {
        const v = z + (a * depth) / 2;
        s.span([u + sign * 3, roof, v], [u + sign * 6, roof + 5, v + 1], 0.3, rust, 'steel');
        s.span([u - sign * 3, roof, v], [u - sign * 6, roof + 2, v - 1], 0.28, iron, 'steel');
      }
      continue;
    }

    // Broken floorplates, exposed columns and rods at irregular heights.
    slab(s, u, roof + 0.16, z, width + 0.16, 0.34, depth + 0.26, char);
    const side = rand() < 0.5 ? -1 : 1;
    const open = k === 0 || rand() > 0.48;
    const span = open ? depth * (0.36 + rand() * 0.42) : 0;
    for (const a of [-1, 1]) {
      const px = u + a * (width / 2 - 0.68);
      const pz = z + side * (depth / 2 - 0.78);
      const h = open ? 4 : 0.55 + rand() * 2.6;
      slab(s, px, roof + h / 2, pz, 0.66, h, 0.66, concrete);
      if (open)
        s.block('masonry', px, roof + 2, z + side * (depth / 2 - span + 0.5), 0.48, 4, 0.48, char);
      for (const t of [-1, 1]) {
        const tip = roof + h + rand() * 2 + 1;
        s.span(
          [px + t * 0.19, roof + h, pz],
          [px + t * rand(), tip, pz + rand() * 1.7 - 0.85],
          0.083,
          rust,
        );
      }
    }
    if (open) {
      const v = z + (side * (depth - span)) / 2;
      slab(s, u, roof + 4, z + side * (depth / 2 - 0.28), width, 0.67, 0.6, char);
      slab(s, u, roof + 4.09, v, width, 0.32, span, concrete, 0, 'masonry', side * (rand() * 0.14));
      s.span(
        [u - width * 0.45, roof + 0.18, v],
        [u + width * 0.43, roof + 4, v],
        0.26,
        rust,
        'steel',
      );
    }
    if (n === floors && floors >= 15) {
      // Snapped rooftop communications mast.
      const mast = 6 + rand() * 5;
      const lean = (rand() - 0.5) * 0.8;
      slab(s, u, roof + 1.48, z - side * 3, 4.8, 2.9, 5, char);
      s.block(
        'steel',
        u + (Math.sin(lean) * mast) / 2,
        roof + 2.7 + (Math.cos(lean) * mast) / 2,
        z - side * 3,
        0.32,
        mast,
        0.32,
        iron,
        0,
        0,
        -lean,
      );
      s.block(
        'lamp',
        u + Math.sin(lean) * mast,
        roof + 2.7 + Math.cos(lean) * mast,
        z - side * 3,
        0.59,
        0.5,
        0.59,
        '#ff3915',
      );
    }
  }
}

// These blocks have collapsed down to a stairwell and a fan of slabs.
// Leave the pavement around the wreckage open on all four sides.
function collapsed(s: Scenery, { x, z, id }: Lot) {
  const dir = id % 2 ? 1 : -1;
  slab(s, x - dir * 10, 7.6, z, 7, 15.2, 18, char, 0, 'facade');
  for (let k = 0; k < 4; k++) {
    const roll = -dir * (0.16 + 0.103 * k);
    const h = k * 2.55 + 0.68;
    slab(s, x + dir * (3 - k), h, z, 21 - k, 0.78, 19 - k, concrete, roll, 'masonry', 0.037 * k);
    for (const a of [-1, 1]) {
      s.span(
        [x - dir * 9, h + 4, z + 8 * a],
        [x + dir * 12, h - 1, z + 10 * a],
        0.38,
        rust,
        'steel',
      );
    }
  }
  slab(s, x + dir * 12, 2.3, z - 3, 4, 5, 14, '#706457', -dir * 0.47, 'facade');
  s.rubble(x + dir * 8, z, 8, 78);
}

// The two skywalks cross above the main avenue. Only one still spans it.
function skywalk(s: Scenery, x: number, y: number, broken: boolean) {
  const sides = broken ? [-1, 1] : [1];
  for (const side of sides) {
    const end = side * 21;
    const start = broken ? side * (side === 1 ? 7 : 2) : -21;
    const length = Math.abs(end - start);
    const z = CITY.z + (start + end) / 2;
    slab(s, x, y, z, 5.6, 0.68, length, char);
    slab(s, x, y + 4.3, z, 5.4, 0.3, length - 2, concrete);
    for (const a of [-1, 1]) {
      const u = x + a * 2.58;
      s.block('steel', u, y + 0.44, z, 0.28, 0.64, length, rust);
      s.block('steel', u, y + 4.1, z, 0.29, 0.32, length, rust);
      const count = Math.ceil(length / 4);
      for (let k = 0; k < count; k++) {
        const v = CITY.z + start + (side * k * length) / count;
        const h = k % 2 ? 4.1 : 0.4;
        s.span([u, y + h, v], [u, y + 4.5 - h, v + (side * length) / count], 0.28, iron, 'steel');
      }
      if (broken) {
        const edge = CITY.z + start;
        s.span([u, y, edge], [u + 0.7, y - 3.6, edge - side * 2], 0.33, rust, 'steel');
        s.line([u, y + 4, edge], [u, y - 0.4, edge + side * 8], 7, 0.068);
      }
    }
  }
}

// Slumped walls, bent steel and a skirt of shattered concrete at pavement level.
function debris(s: Scenery, x: number, z: number, id: number) {
  const rand = randomStream(721 + id * 79);
  const side = id % 2 ? 1 : -1;
  const color = id % 3 === 1 ? '#976b52' : '#857f71';
  const h = 1.35 + rand() * 1.6;
  slab(s, x, h * 0.46, z, 6.8, h, 3.8, color, side * 0.24, 'masonry', 0.23);
  for (let t = 0; t < 36; t++) {
    const a = rand() * Math.PI * 2;
    const radial = Math.sqrt(rand());
    const u = x + Math.cos(a) * radial * 7.7;
    const v = z + Math.sin(a) * radial * 4.3;
    const size = (0.56 + rand() * 2.4) * (1.32 - radial * 0.88);
    const y = (1 - radial) * h;
    s.block(
      t % 3 ? 'scree' : 'masonry',
      u,
      y,
      v,
      size * 1.85,
      size,
      size * 1.24,
      t % 4 === 0 ? char : color,
      a,
      rand(),
      rand(),
    );
  }
  slab(s, x + side, h * 0.86, z, 6.9, 0.55, 3.3, concrete, 0.55 * side, 'masonry', -0.42);
  for (let j = 0; j < 4; j++)
    s.span(
      [x, 1, z],
      [x + (rand() - 0.5) * 12, rand() * 5 + 1, z + (rand() - 0.5) * 7],
      0.12 + rand() * 0.21,
      rust,
      'steel',
    );
  s.rubble(x, z, 8, 31);
}

function streetCorner(s: Scenery, lot: Lot) {
  const { x, z, id } = lot;
  const rand = randomStream(42355 + id);
  const side = id % 2 ? 1 : -1;
  for (const sign of [-1, 1]) {
    const v = z + sign * 14;
    const px = x + side * sign * 7;
    // Avoid the sloping edge of the east road, even at the pile's corners.
    if (verge(px, v) > 8 && (sign === side || id % 3 === 0)) debris(s, px, v, id * 2 + sign);
  }
  // Put debris beside a facade and keep it out of the old ring roads.
  const u = x + side * 15;
  if (verge(u, z) > 5) {
    s.rubble(u, z, 4.2, 39);
    for (let i = 0; i < 5; i++) {
      const h = 0.46 + rand() * 1.24;
      s.block(
        'masonry',
        u + rand() * 2 - 1,
        h * 0.27,
        z + rand() * 8 - 4,
        1.6,
        h,
        3.6,
        concrete,
        rand() * 0.55,
        rand() * 0.41,
        rand() * 0.85,
      );
    }
    if (id % 3 === 2) slab(s, u, 1.57, z, 1, 4.6, 4.1, char, side * 0.63);
  }
  // A few signals still have power. At night the nearest surviving lamps
  // share the point lights used by the rest of the valley.
  const px = x + 16;
  const pz = z + (z < CITY.z ? 16 : -16);
  if (verge(px, pz) < 2.5) return;
  const lean = id % 4 === 1 ? -0.49 : rand() * 0.1 - 0.05;
  const top = px - Math.sin(lean) * 7;
  const y = Math.cos(lean) * 7;
  s.span([px, 0, pz], [top, y, pz], 0.22, iron);
  s.block('steel', px, 0.64, pz, 0.48, 1.42, 0.48, iron);
  s.span([top, y, pz], [top + 4, y, pz], 0.19, iron);
  if (id % 3 === 1) {
    s.block('steel', top + 3.5, y - 0.77, pz, 0.65, 1.56, 0.55, iron);
    for (let i = 0; i < 3; i++)
      s.block(
        i === 0 ? 'lamp' : 'steel',
        top + 3.5,
        y - 0.33 - i * 0.45,
        pz,
        0.32,
        0.32,
        0.59,
        i === 0 ? '#ff511b' : '#282523',
      );
  } else if (Math.abs(lean) < 0.1) s.streetLamp(top + 3.65, y - 0.11, pz);
}

export function buildEastgate(s: Scenery) {
  for (const lot of CITY_LOTS) {
    if ([11, 36, 42, 51, 62].includes(lot.id)) collapsed(s, lot);
    else tower(s, lot);
    streetCorner(s, lot);
  }
  // Remains of the blocks severed by the two loop roads.
  for (let i = 0; i < CITY.blocks * CITY.blocks; i++) {
    const row = Math.floor(i / CITY.blocks);
    const col = i % CITY.blocks;
    if (skyline[row]![col]) continue;
    const x = CITY.x - CITY_HALF + (col + 0.5) * CITY.block;
    const z = CITY.z - CITY_HALF + (row + 0.5) * CITY.block;
    for (const a of [-10, 10])
      for (const b of [-12, 12]) {
        if (verge(x + a, z + b) > 8) debris(s, x + a, z + b, 400 + i + a + b);
      }
  }
  skywalk(s, CITY.x - CITY.block / 2, 36, true);
  skywalk(s, CITY.x - CITY.block * 1.5, 14, false);
}
