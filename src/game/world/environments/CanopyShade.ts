import * as THREE from 'three';
import { SUN_OFFSET } from '@/game/rendering/atmosphereChunks';
import { HALF, SIZE } from '../terrain/Valley';

/** Two metres per texel is plenty for shadows seen from beyond the shadow map. */
const RES = SIZE / 2;

/** A tree as the shade map sees it: where it stands and how tall it is. */
export interface ShadeCaster {
  readonly x: number;
  readonly z: number;
  readonly h: number;
  /** Crown radius as a share of the height. */
  readonly crown?: number;
}

/**
 * Paints the long afternoon shadow of every tree once. The ground shader uses
 * it where the real shadow map no longer reaches, so distant woods stand on
 * their own shade instead of floating on a lit field.
 */
export function paintCanopyShade(trees: readonly ShadeCaster[]): THREE.DataTexture {
  const shade = new Float32Array(RES * RES);
  const away = new THREE.Vector2(-SUN_OFFSET.x, -SUN_OFFSET.z).normalize();
  const slope = SUN_OFFSET.y / Math.hypot(SUN_OFFSET.x, SUN_OFFSET.z);
  const texel = SIZE / RES;
  for (const { x, z, h, crown = 0.25 } of trees) {
    const length = Math.min(h / slope, 60);
    const radius = Math.max(texel * 0.6, h * crown);
    const reach = length + radius;
    const i0 = Math.max(0, Math.floor((Math.min(x, x + away.x * length) - radius + HALF) / texel));
    const i1 = Math.min(
      RES - 1,
      Math.ceil((Math.max(x, x + away.x * length) + radius + HALF) / texel),
    );
    const j0 = Math.max(0, Math.floor((Math.min(z, z + away.y * length) - radius + HALF) / texel));
    const j1 = Math.min(
      RES - 1,
      Math.ceil((Math.max(z, z + away.y * length) + radius + HALF) / texel),
    );
    if (i0 > i1 || j0 > j1 || reach <= 0) continue;
    for (let j = j0; j <= j1; j++) {
      const dz = (j + 0.5) * texel - HALF - z;
      for (let i = i0; i <= i1; i++) {
        const dx = (i + 0.5) * texel - HALF - x;
        // Distance along the shadow and away from its centre line.
        const along = THREE.MathUtils.clamp(dx * away.x + dz * away.y, 0, length);
        const side = Math.hypot(dx - away.x * along, dz - away.y * along);
        // The crown's shadow narrows toward the tip and softens with distance.
        const t = along / length;
        const width = radius * (1 - 0.75 * t) + texel * 0.5;
        const dark = (1 - THREE.MathUtils.smoothstep(side, width * 0.55, width)) * (0.95 - 0.4 * t);
        const k = j * RES + i;
        // Overlapping crowns block more light, but never all of the sky.
        shade[k] = shade[k]! + dark * (1 - shade[k]!);
      }
    }
  }
  const bytes = new Uint8Array(RES * RES);
  for (let k = 0; k < bytes.length; k++) bytes[k] = Math.round(Math.min(0.92, shade[k]!) * 255);
  const texture = new THREE.DataTexture(bytes, RES, RES, THREE.RedFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
