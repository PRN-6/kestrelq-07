import * as THREE from 'three';
import { cityDistance, yardDistance } from '../Frontier';

// All placement and collision samples are in metres. The centre road serves
// as a flat calibration strip, even with the chassis suspension disabled.
export const HALF = 1152;
export const SIZE = HALF * 2;
export const BRIDGE_Z = -52;
export const PERIMETER = 1000;
export const CORNER_REACH = 215;
export const RING_ROADS = [234, 465, 740, PERIMETER] as const;
export const RIM_START = HALF - 54;

export function randomStream(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function hash(x: number, z: number) {
  let h = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const mix = THREE.MathUtils.lerp;
export function smooth(t: number) {
  const v = Math.max(0, Math.min(t, 1));
  return v * v * (3 - 2 * v);
}

export function noise(x: number, z: number, period = 65536) {
  const ix = Math.floor(x),
    iz = Math.floor(z);
  const u = smooth(x - ix),
    v = smooth(z - iz);
  const x0 = ix & (period - 1),
    z0 = iz & (period - 1),
    x1 = (ix + 1) & (period - 1),
    z1 = (iz + 1) & (period - 1);
  return mix(mix(hash(x0, z0), hash(x1, z0), u), mix(hash(x0, z1), hash(x1, z1), u), v);
}

export function meadow(x: number, z: number) {
  return noise(x * 0.109, z * 0.109) * 0.72 + noise(x * 0.218, z * 0.218) * 0.28;
}

export function roadX(z: number) {
  return smooth((Math.abs(z) - 12) / 55) * Math.sin(z * 0.039) * 14;
}
export function crossZ(x: number) {
  return 39 + 10 * Math.sin(x * 0.046);
}
// The last loop bows into the corners to serve all eight outlying districts.
export function ringRadius(angle: number, radius: number) {
  const extension = radius === PERIMETER ? CORNER_REACH * Math.sin(2 * angle) ** 2 : 0;
  return radius + extension + 18 * Math.sin(3 * angle) + 12 * Math.cos(5 * angle);
}
export function verge(x: number, z: number) {
  const through = Math.min(Math.abs(x - roadX(z)) - 5.3, Math.abs(z - crossZ(x)) - 3.4);
  const r = Math.hypot(x, z);
  if (r < 160) return through;
  const angle = Math.atan2(z, x);
  const radial = r - ringRadius(angle, 0);
  if (radial > 600)
    return Math.min(
      through,
      Math.abs(radial - RING_ROADS[2]) - 4.5,
      Math.abs(radial - PERIMETER - CORNER_REACH * Math.sin(2 * angle) ** 2) - 4.5,
    );
  return Math.min(
    through,
    Math.abs(radial - RING_ROADS[0]) - 4.5,
    Math.abs(radial - RING_ROADS[1]) - 4.5,
  );
}
/**
 * Level ground cut into the slope beside the south road: the godown where free
 * roam begins, and the concrete yard between its doors and the road.
 */
export const GODOWN_SITE = { x0: -43.5, x1: -12.5, z0: 130, hall: 150, z1: 198 } as const;
/** Metres from that site, or from the hall on it. 0 inside. */
export function siteDistance(x: number, z: number, z0: number = GODOWN_SITE.z0) {
  const { x0, x1, z1 } = GODOWN_SITE;
  return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
}
export const hollows = [
  [-13, -18, 5.7],
  [19, -32, 7],
  [43, -4, 9],
  [-58, 18, 11],
  [-23, 64, 6],
  [40, 70, 12],
  [12, -91, 7.5],
  [-83, -78, 13],
  [80, -113, 10],
  [65, 22, 7],
] as const;
const hollowExtent = Math.max(
  ...hollows.map(([x, z, r]) => Math.max(Math.abs(x), Math.abs(z)) + 1.5 * r),
);
export function heightAt(x: number, z: number) {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  const shoulder = verge(x, z);
  const field = smooth(shoulder / 14);
  const rolling =
    (noise(x * 0.032, z * 0.032) - 0.5) * 1.24 + (noise(x * 0.074, z * 0.074) - 0.5) * 0.44;
  let h =
    field *
    (rolling + (noise(x * 0.012 + 4, z * 0.012) - 0.4) * 7 * smooth((Math.abs(x) - 24) / 60));
  if (edge < hollowExtent) {
    for (const [cx, cz, r] of hollows) {
      const dd = (x - cx) ** 2 + (z - cz) ** 2;
      if (dd > 2.25 * r * r) continue;
      const t = Math.sqrt(dd) / r;
      h += field * (0.48 * Math.exp(-(((t - 0.93) * 5) ** 2)) - 1.26 * smooth((1 - t) * 1.5));
    }
  }
  // The uplands rise gradually away from the roads. Leave the junctions
  // level so the mech can cross them at full speed.
  if (edge > 112) {
    const hills = noise(x * 0.008, z * 0.008) * 16 + noise(x * 0.021, z * 0.021) * 4;
    h += smooth((edge - 112) / 88) * smooth(shoulder / 56) * (hills - 4);
    h *= smooth(siteDistance(x, z) / 14);
  }
  if (edge > 520) {
    // A northern highland of folded ridges, easing into open pasture in the south.
    const rise = smooth((edge - 520) / 155) * smooth(shoulder / 87);
    const crest = 1 - Math.abs(2 * noise(x * 0.0046 + 17, z * 0.0046) - 1);
    h += rise * (crest * crest * (7 + 19 * smooth((320 - z) / 840)) - 2);
    h *= smooth(yardDistance(x, z) / 58);
  }
  h *= smooth((cityDistance(x, z) - 8) / 44);
  return (
    h + smooth((edge - RIM_START) / (HALF - RIM_START)) * (9 + noise(x * 0.044, z * 0.044) * 9)
  );
}

/** Distance beyond the square rim measured along a ray from the centre. */
export function ridgeHeight(x: number, z: number) {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  const ratio = HALF / edge;
  const r = Math.hypot(x, z) * (1 - ratio);
  const relief =
    (noise(x * 0.018, z * 0.018) - 0.48) * 1.14 +
    (noise(x * 0.052, z * 0.052) - 0.5) * 0.52 +
    (noise(x * 0.143, z * 0.143) - 0.5) * 0.18;
  const near = heightAt(x * ratio, z * ratio);
  const foothill = 17 + 8 * Math.sin(r * 0.073) + relief * 19;
  const peak = 38 + 13 * Math.sin(r * 0.056 + 1.64) + relief * 39 + 33 * smooth((r - 126) / 48);
  // Folded noise leaves sharp crests and gullies on the upper slopes.
  const fold = (s: number, o: number) => 1 - Math.abs(noise(x * s + o, z * s - o) * 2 - 1);
  const crest = fold(0.021, 31) ** 2 * 25 + fold(0.047, 7) ** 2 * 11 + fold(0.11, 3) * 3.4 - 14;
  const upper = peak + crest * smooth((r - 52) / 60);
  return mix(near, mix(foothill, upper, smooth((r - 41) / 64)), smooth(r / 21));
}

// The first three channels tile in world space. Alpha spans the entire valley
// and follows the actual meadow distribution, with bare soil inside each hollow.
const fieldSize = 1024;
function fieldPixels() {
  const size = fieldSize;
  const data = new Uint8Array(size * size * 4);
  const rng = randomStream(931);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let f = 0;
      for (let k = 4; k <= 256; k *= 2) f += (noise((i * k) / size, (j * k) / size, k) * 2) / k;
      const n = 4 * (j * size + i);
      data[n] = Math.floor(f * 255);
      data[n + 1] = Math.floor(noise(i / 8, j / 8, 64) * 255);
      data[n + 2] = Math.floor(rng() * 255);
      const x = ((i + 0.5) / size - 0.5) * SIZE,
        z = ((j + 0.5) / size - 0.5) * SIZE;
      let cover = meadow(x, z);
      cover *= smooth((cityDistance(x, z) - 5) / 10);
      cover *= smooth((yardDistance(x, z) + 7) / 14);
      if (Math.max(Math.abs(x), Math.abs(z)) < hollowExtent) {
        for (const [cx, cz, r] of hollows) {
          const d = ((cx - x) ** 2 + (cz - z) ** 2) / (r * r);
          if (d < 1.25) cover *= smooth(d / 1.25);
        }
      }
      // Nothing grows under the roof of the godown, and only weeds in its yard.
      cover *= smooth((siteDistance(x, z, GODOWN_SITE.hall) - 1) / 4);
      if (siteDistance(x, z) === 0) cover *= 0.5;
      data[n + 3] = Math.round(cover * 255);
    }
  }
  return data;
}

// Each owner can dispose its sampler independently. The immutable CPU data is shared.
let pixels: Uint8Array<ArrayBuffer> | undefined;
export function fieldMap() {
  pixels ??= fieldPixels();
  const texture = new THREE.DataTexture(pixels, fieldSize, fieldSize);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
