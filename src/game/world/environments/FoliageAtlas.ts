import * as THREE from 'three';
import { randomStream } from '../terrain/Valley';

/** Pixel rectangles inside the shared cutout sheet: x, y, width, height. */
export const TILES = {
  grass: [0, 0, 512, 512],
  flowers: [512, 0, 512, 512],
  oak: [1024, 0, 512, 512],
  birch: [1536, 0, 512, 512],
  bough: [0, 512, 512, 512],
  firA: [512, 512, 256, 512],
  firB: [768, 512, 256, 512],
  firC: [1024, 512, 256, 512],
  solid: [1280, 512, 256, 512],
  sedge: [1536, 512, 512, 512],
} as const satisfies Record<string, readonly [number, number, number, number]>;
export type TileName = keyof typeof TILES;
type Pixel = readonly [number, number, number];

const WIDTH = 2048;
const HEIGHT = 1024;
const LEVELS = 8;
export const ALPHA_CUT = 0.42;

/** Texture rectangle of a tile, inset so neighbours never bleed in. */
export function tileUv(tile: TileName) {
  const [x, y, w, h] = TILES[tile];
  const inset = 2.5;
  return {
    u: (x + inset) / WIDTH,
    v: (y + inset) / HEIGHT,
    w: (w - inset * 2) / WIDTH,
    h: (h - inset * 2) / HEIGHT,
  };
}

/** Painted at twice the final resolution, then filtered down for clean edges. */
class Sheet {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;

  constructor(w: number, h: number) {
    this.width = w * 2;
    this.height = h * 2;
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
  }

  put(i: number, j: number, r: number, g: number, b: number) {
    if (i < 8 || j < 4 || i >= this.width - 8 || j >= this.height - 8) return;
    const k = 4 * (j * this.width + i);
    this.data[k] = r;
    this.data[k + 1] = g;
    this.data[k + 2] = b;
    this.data[k + 3] = 255;
  }

  /** Tapered stem, needle or blade segment. Coordinates are final pixels. */
  stroke(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    w0: number,
    w1: number,
    from: Pixel,
    to: Pixel = from,
  ) {
    const ax = x0 * 2,
      ay = y0 * 2,
      dx = (x1 - x0) * 2,
      dy = (y1 - y0) * 2;
    const reach = Math.max(w0, w1) * 2 + 1;
    const span = dx * dx + dy * dy || 1;
    const iEnd = Math.ceil(Math.max(ax, ax + dx) + reach);
    const jEnd = Math.ceil(Math.max(ay, ay + dy) + reach);
    for (let j = Math.floor(Math.min(ay, ay + dy) - reach); j <= jEnd; j++)
      for (let i = Math.floor(Math.min(ax, ax + dx) - reach); i <= iEnd; i++) {
        const t = Math.max(0, Math.min(1, ((i - ax) * dx + (j - ay) * dy) / span));
        const r = (w0 + (w1 - w0) * t) * 2;
        if ((i - ax - dx * t) ** 2 + (j - ay - dy * t) ** 2 > r * r) continue;
        this.put(
          i,
          j,
          from[0] + (to[0] - from[0]) * t,
          from[1] + (to[1] - from[1]) * t,
          from[2] + (to[2] - from[2]) * t,
        );
      }
  }

  /** One leaf with a midrib, a lit and a shaded half, and optional lobes. */
  leaf(
    x: number,
    y: number,
    angle: number,
    length: number,
    width: number,
    color: Pixel,
    lobes = 0,
  ) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const cx = x * 2,
      cy = y * 2,
      l = length * 2,
      w = width * 2;
    const reach = l + w;
    for (let j = Math.floor(cy - reach); j <= cy + reach; j++)
      for (let i = Math.floor(cx - reach); i <= cx + reach; i++) {
        const u = ((i - cx) * c + (j - cy) * s) / l;
        if (u < 0 || u > 1) continue;
        const v = (-(i - cx) * s + (j - cy) * c) / w;
        const edge =
          0.5 * Math.sin(Math.PI * u ** 0.72) * (1 + lobes * Math.cos(u * 21 + 0.9)) + 0.012;
        if (Math.abs(v) > edge) continue;
        const rib = 1 - 0.3 * Math.exp(-((v * 19) ** 2));
        const veins = 0.95 + 0.05 * Math.cos((u * 1.4 - Math.abs(v)) * 46);
        const f = (v > 0 ? 1.08 : 0.86) * rib * veins * (0.84 + 0.24 * u);
        this.put(i, j, color[0] * f, color[1] * f, color[2] * f);
      }
  }
}

const grey = (v: number): Pixel => [v, v, v];
const TWIG: Pixel = [62, 50, 41];

/** Blades at the rim of a tuft root a little higher, which rounds off its base. */
const rootHeight = (x: number, rng: () => number) => 2 + rng() * 16 + ((x - 256) / 150) ** 2 * 44;

function paintGrass(s: Sheet, rng: () => number) {
  for (let i = 0; i < 190; i++) {
    const depth = i / 190;
    const x = 256 + (rng() + rng() - 1) * 178;
    const h = 130 + rng() ** 1.3 * 345 * (1 - Math.abs(x - 256) / 520);
    const bow = (x - 256) * 0.42 + (rng() - 0.5) * 92;
    const tone = (0.5 + 0.5 * depth) * (0.8 + rng() * 0.36);
    const root = rootHeight(x, rng);
    let px = x,
      py = root;
    for (let k = 1; k <= 8; k++) {
      const t = k / 8;
      const nx = x + bow * t * t,
        ny = root * (1 - t) + h * t - Math.abs(bow) * 0.24 * t ** 3;
      const w = 3.4 * (1 - t) ** 0.7 + 0.35;
      s.stroke(px, py, nx, ny, 3.4 * (1 - t + 0.125) ** 0.7 + 0.35, w, grey((92 + 132 * t) * tone));
      px = nx;
      py = ny;
    }
  }
}

/** Tall seeding grass: thin stems with feathered heads. */
function paintSedge(s: Sheet, rng: () => number) {
  for (let i = 0; i < 88; i++) {
    const x = 256 + (rng() + rng() - 1) * 150;
    const h = 120 + rng() * 190;
    const bow = (x - 256) * 0.7 + (rng() - 0.5) * 80;
    const tone = 0.62 + rng() * 0.3;
    const root = rootHeight(x, rng);
    s.stroke(x, root, x + bow * 0.3, h * 0.55, 2.8, 2, grey(98 * tone), grey(150 * tone));
    s.stroke(x + bow * 0.3, h * 0.55, x + bow, h, 2, 0.4, grey(150 * tone), grey(206 * tone));
  }
  for (let i = 0; i < 34; i++) {
    const x = 256 + (rng() + rng() - 1) * 138;
    const h = 265 + rng() * 205;
    const bow = (x - 256) * 0.34 + (rng() - 0.5) * 66;
    const tone = 0.78 + rng() * 0.22;
    const root = rootHeight(x, rng);
    let px = x,
      py = root;
    for (let k = 1; k <= 7; k++) {
      const t = k / 7;
      const nx = x + bow * t * t,
        ny = root + (h - root) * t;
      s.stroke(px, py, nx, ny, 1.5, 1.1, grey(138 * tone), grey(190 * tone));
      px = nx;
      py = ny;
    }
    for (let k = 0; k < 26; k++) {
      const t = 0.74 + 0.27 * (k / 26);
      const bx = x + bow * t * t,
        by = h * t;
      const side = k % 2 ? 1 : -1;
      const len = 12 * (1.05 - (k / 26) * 0.7);
      s.stroke(bx, by, bx + side * len * 0.6, by + len, 2.1, 0.7, [
        228 * tone,
        206 * tone,
        158 * tone,
      ]);
    }
  }
}

function paintFlowers(s: Sheet, rng: () => number) {
  const heads: [number, number, number][] = [];
  for (let i = 0; i < 15; i++) {
    const x = 256 + (rng() + rng() - 1) * 150;
    const h = 180 + rng() * 270;
    const lean = (x - 256) * 0.36 + (rng() - 0.5) * 34;
    s.stroke(x, 2, x + lean * 0.4, h * 0.6, 2, 1.7, [52, 66, 28], [74, 92, 38]);
    s.stroke(x + lean * 0.4, h * 0.6, x + lean, h, 1.7, 1.3, [74, 92, 38], [92, 108, 48]);
    for (let k = 0; k < 4; k++) {
      const t = 0.12 + rng() * 0.5;
      s.leaf(
        x + lean * 0.4 * t,
        h * t,
        Math.PI / 2 + (rng() < 0.5 ? -1 : 1) * (0.5 + rng() * 0.5),
        58 + rng() * 34,
        12,
        [86, 108, 48],
      );
    }
    heads.push([x + lean, h, 15 + rng() * 13]);
  }
  for (const [x, y, r] of heads) {
    const tone = 0.82 + rng() * 0.2;
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + rng() * 0.4;
      s.leaf(x, y, a, r * (0.95 + rng() * 0.3), r * 0.94, [244 * tone, 58 * tone, 36 * tone]);
    }
    s.stroke(x, y, x + 0.1, y, r * 0.27, r * 0.27, [42, 18, 12]);
    s.stroke(x + 1.4, y + 1.6, x + 1.5, y + 1.6, r * 0.1, r * 0.1, [236, 170, 62]);
  }
}

/** A leafing twig growing upward from the bottom centre of the tile. */
function paintSpray(s: Sheet, rng: () => number, oak: boolean) {
  const twigs: [number, number, number][] = [];
  const grow = (x: number, y: number, a: number, length: number, w: number, depth: number) => {
    let px = x,
      py = y,
      angle = a;
    const steps = 7;
    for (let k = 1; k <= steps; k++) {
      angle += (rng() - 0.5) * 0.2;
      const nx = px + (Math.cos(angle) * length) / steps,
        ny = py + (Math.sin(angle) * length) / steps;
      s.stroke(px, py, nx, ny, w * (1 - (k - 1) / steps) + 0.7, w * (1 - k / steps) + 0.7, TWIG);
      px = nx;
      py = ny;
      if (depth || k > 2) twigs.push([px, py, angle]);
      if (!depth && k > 0 && k < steps)
        for (const side of [-1, 1])
          if (rng() < 0.94)
            grow(
              px,
              py,
              angle + side * (0.62 + rng() * 0.42),
              length * (0.5 - 0.045 * k),
              w * 0.5,
              1,
            );
    }
  };
  grow(256, 4, Math.PI / 2, 400, 4.4, 0);
  // Shaded leaves first. The brighter top layer overlaps them.
  const layers = oak ? 6 : 5;
  for (let layer = 0; layer < layers; layer++)
    for (const [x, y, angle] of twigs) {
      if (rng() < 0.2) continue;
      const a = angle + (rng() < 0.5 ? -1 : 1) * (0.22 + rng() * 1.15);
      const length = (oak ? 25 + rng() * 15 : 19 + rng() * 12) * (1 - 0.04 * layer);
      const v = (104 + 122 * (layer / (layers - 1))) * (0.78 + rng() * 0.3);
      const warm = 0.92 + rng() * 0.14;
      s.leaf(
        x + (rng() - 0.5) * 34,
        y + (rng() - 0.5) * 34,
        a,
        length,
        length * (oak ? 0.62 : 0.74),
        [v, v * warm, v * (warm - 0.04)],
        oak ? 0.2 : 0.03,
      );
    }
}

/** Spruce branch from above: forward-swept twigs covered in single needles. */
function paintBough(s: Sheet, rng: () => number) {
  const needles = (x0: number, y0: number, a: number, length: number, tone: number) => {
    const count = Math.ceil(length / 3.1);
    for (let k = 0; k <= count; k++) {
      const t = k / count;
      const x = x0 + Math.cos(a) * length * t,
        y = y0 + Math.sin(a) * length * t;
      for (const side of [-1, 1]) {
        const b = a + side * (0.62 + rng() * 0.36);
        const l = (19 - 8 * t) * (0.8 + rng() * 0.4);
        const v = (96 + 94 * t + rng() * 44) * tone;
        s.stroke(
          x,
          y,
          x + Math.cos(b) * l,
          y + Math.sin(b) * l,
          1.75,
          0.55,
          grey(v * 0.72),
          grey(v),
        );
      }
    }
    s.stroke(
      x0,
      y0,
      x0 + Math.cos(a) * length,
      y0 + Math.sin(a) * length,
      1.9,
      0.8,
      TWIG,
      grey(130),
    );
  };
  s.stroke(256, 2, 256, 470, 6, 1.5, TWIG);
  for (let k = 0; k < 21; k++) {
    const t = 0.03 + (k / 21) * 0.93;
    const reach = 236 * (1 - t) ** 0.62 * (0.62 + 0.38 * Math.min(1, t * 5));
    for (const side of [-1, 1]) {
      const a = Math.PI / 2 - side * (1.02 - 0.28 * t + (rng() - 0.5) * 0.16);
      needles(256, t * 470, a, reach * (0.82 + rng() * 0.28), 0.78 + rng() * 0.3);
    }
  }
  needles(256, 250, Math.PI / 2, 236, 1.05);
}

/** Triangles of a modelled tree, in metres, ready for drawing into a tile. */
export interface TreeShape {
  readonly height: number;
  readonly position: readonly number[];
  readonly uv: readonly number[];
  readonly color: readonly number[];
  /** Bark flag, wind weight and occlusion per vertex. */
  readonly limb: readonly number[];
  readonly index: readonly number[];
}

/** Builds the cutout sheet on the CPU, so it also works without a canvas. */
export class FoliagePainter {
  private readonly pixels = new Uint8Array(WIDTH * HEIGHT * 4);

  constructor() {
    const rng = randomStream(7717);
    this.paint('grass', (s) => paintGrass(s, rng));
    this.paint('sedge', (s) => paintSedge(s, rng));
    this.paint('flowers', (s) => paintFlowers(s, rng));
    this.paint('oak', (s) => paintSpray(s, rng, true));
    this.paint('birch', (s) => paintSpray(s, rng, false));
    this.paint('bough', (s) => paintBough(s, rng));
    const [x, y, w, h] = TILES.solid;
    for (let j = 0; j < h; j++)
      this.pixels.fill(255, 4 * ((y + j) * WIDTH + x), 4 * ((y + j) * WIDTH + x + w));
  }

  private paint(tile: TileName, draw: (sheet: Sheet) => void) {
    const [x, y, w, h] = TILES[tile];
    const sheet = new Sheet(w, h);
    draw(sheet);
    const { data, width } = sheet;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        let r = 0,
          g = 0,
          b = 0,
          n = 0;
        for (const k of [0, 4, width * 4, width * 4 + 4]) {
          const at = 4 * (j * 2 * width + i * 2) + k;
          if (!data[at + 3]) continue;
          r += data[at]!;
          g += data[at + 1]!;
          b += data[at + 2]!;
          n++;
        }
        if (!n) continue;
        const to = 4 * ((y + j) * WIDTH + x + i);
        this.pixels[to] = r / n;
        this.pixels[to + 1] = g / n;
        this.pixels[to + 2] = b / n;
        this.pixels[to + 3] = (n * 255) / 4;
      }
  }

  /** Draws a modelled tree side-on. Distant firs are pictures of the real ones. */
  portrait(tile: TileName, tree: TreeShape, yaw: number) {
    const { pixels } = this;
    this.paint(tile, (sheet) => {
      const { width, height } = sheet;
      const depths = new Float32Array(width * height).fill(-Infinity);
      const scale = (height - 24) / tree.height;
      const c = Math.cos(yaw),
        s = Math.sin(yaw);
      const at = (n: number) => {
        const x = tree.position[n * 3]!,
          z = tree.position[n * 3 + 2]!;
        return [
          width / 2 + (x * c + z * s) * scale,
          6 + tree.position[n * 3 + 1]! * scale,
          z * c - x * s,
        ] as const;
      };
      for (let t = 0; t < tree.index.length; t += 3) {
        const ia = tree.index[t]!,
          ib = tree.index[t + 1]!,
          ic = tree.index[t + 2]!;
        const a = at(ia),
          b = at(ib),
          d = at(ic);
        const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
        if (Math.abs(area) < 0.5) continue;
        const bark = tree.limb[ia * 3]! > 0.5;
        const i1 = Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], d[0])));
        const j1 = Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], d[1])));
        for (let j = Math.max(0, Math.floor(Math.min(a[1], b[1], d[1]))); j <= j1; j++)
          for (let i = Math.max(0, Math.floor(Math.min(a[0], b[0], d[0]))); i <= i1; i++) {
            const wb = ((i - a[0]) * (d[1] - a[1]) - (j - a[1]) * (d[0] - a[0])) / area;
            const wc = ((b[0] - a[0]) * (j - a[1]) - (b[1] - a[1]) * (i - a[0])) / area;
            const wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            const depth = wa * a[2] + wb * b[2] + wc * d[2];
            const k = j * width + i;
            if (depth <= depths[k]!) continue;
            const lerp = (list: readonly number[], size: number, o: number) =>
              wa * list[ia * size + o]! + wb * list[ib * size + o]! + wc * list[ic * size + o]!;
            let r = 74,
              g = 60,
              v = 50;
            if (!bark) {
              const x = Math.min(WIDTH - 1, Math.round(lerp(tree.uv, 2, 0) * WIDTH));
              const y = Math.min(HEIGHT - 1, Math.round(lerp(tree.uv, 2, 1) * HEIGHT));
              const from = 4 * (y * WIDTH + x);
              if (pixels[from + 3]! < 110) continue;
              r = pixels[from]!;
              g = pixels[from + 1]!;
              v = pixels[from + 2]!;
            }
            const shade = bark ? 1 : lerp(tree.color, 3, 1);
            const relief = 0.72 + 0.34 * Math.max(-0.6, depth / (tree.height * 0.2));
            depths[k] = depth;
            sheet.put(i, j, r * shade * relief, g * shade * relief, v * shade * relief);
          }
      }
    });
  }

  /** Mip levels keep each tile's leaf cover, so trees do not thin out far away. */
  bake(): { data: Uint8Array; width: number; height: number }[] {
    const levels = [{ data: this.pixels, width: WIDTH, height: HEIGHT }];
    for (let level = 1; level < LEVELS; level++) {
      const from = levels[level - 1]!;
      const width = from.width / 2,
        height = from.height / 2;
      const data = new Uint8Array(width * height * 4);
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
          let r = 0,
            g = 0,
            b = 0,
            a = 0;
          for (const k of [0, 4, from.width * 4, from.width * 4 + 4]) {
            const at = 4 * (j * 2 * from.width + i * 2) + k;
            const alpha = from.data[at + 3]!;
            r += from.data[at]! * alpha;
            g += from.data[at + 1]! * alpha;
            b += from.data[at + 2]! * alpha;
            a += alpha;
          }
          const to = 4 * (j * width + i);
          if (!a) continue;
          data[to] = r / a;
          data[to + 1] = g / a;
          data[to + 2] = b / a;
          data[to + 3] = a / 4;
        }
      levels.push({ data, width, height });
    }
    // Spread colour into the clear texels, otherwise filtering rims leaves in black.
    for (let level = LEVELS - 2; level >= 0; level--) {
      const { data, width, height } = levels[level]!;
      const coarse = levels[level + 1]!;
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
          const to = 4 * (j * width + i);
          if (data[to + 3]) continue;
          const from = 4 * ((j >> 1) * coarse.width + (i >> 1));
          data[to] = coarse.data[from]!;
          data[to + 1] = coarse.data[from + 1]!;
          data[to + 2] = coarse.data[from + 2]!;
        }
    }
    const cut = ALPHA_CUT * 255;
    for (const [x, y, w, h] of Object.values(TILES)) {
      const cover = (level: number, gain: number) => {
        const { data, width } = levels[level]!;
        let n = 0;
        for (let j = y >> level; j < (y + h) >> level; j++)
          for (let i = x >> level; i < (x + w) >> level; i++)
            if (data[4 * (j * width + i) + 3]! * gain > cut) n++;
        return (n * 4 ** level) / (w * h);
      };
      const wanted = cover(0, 1);
      for (let level = 1; level < LEVELS; level++) {
        let low = 0.4,
          high = 5;
        for (let k = 0; k < 9; k++) {
          const gain = (low + high) / 2;
          if (cover(level, gain) < wanted) low = gain;
          else high = gain;
        }
        const { data, width } = levels[level]!;
        for (let j = y >> level; j < (y + h) >> level; j++)
          for (let i = x >> level; i < (x + w) >> level; i++) {
            const at = 4 * (j * width + i) + 3;
            data[at] = Math.min(255, data[at]! * high);
          }
      }
    }
    return levels;
  }
}

export function foliageTexture(levels: ReturnType<FoliagePainter['bake']>) {
  const texture = new THREE.DataTexture(levels[0]!.data, WIDTH, HEIGHT);
  texture.mipmaps = levels;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
