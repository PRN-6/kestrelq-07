import * as THREE from 'three';
import { HALF, SIZE, heightAt, noise, smooth } from './Valley';

export const cell = 1.5;
export const cells = SIZE / cell;
const stride = cells + 1;

// Inclusive sample bounds. Tiles and collision patches share their edge samples.
export interface GridRegion {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

function texture(data: Float32Array | Uint8Array, type: THREE.TextureDataType) {
  return new THREE.DataTexture(data, stride, stride, THREE.RGBAFormat, type);
}

/** The same terrain feeds contact rays, distant tiles, close-up mud and vegetation. */
export class TerrainRelief {
  // Rapier stores columns along Z. Texture rows run along X.
  private readonly heights = new Float32Array(stride * stride);
  readonly samples = new Float32Array(stride * stride * 4);
  readonly grid = texture(this.samples, THREE.FloatType);
  private readonly disturbance = new Uint8Array(stride * stride * 4);
  readonly scars = texture(this.disturbance, THREE.UnsignedByteType);
  private dirty?: GridRegion;
  private readonly uploaded = new Set<THREE.Texture>();

  constructor() {
    for (const map of [this.grid, this.scars]) {
      map.onUpdate = () => {
        this.uploaded.add(map);
      };
    }
    this.scars.minFilter = this.scars.magFilter = THREE.LinearFilter;
    for (let x = 0; x <= cells; x++) {
      for (let z = 0; z <= cells; z++)
        this.heights[x * stride + z] = heightAt(x * cell - HALF, z * cell - HALF);
    }
    this.refresh({ x0: 0, z0: 0, x1: cells, z1: cells });
  }

  patch(u: number, v: number, divisions: number) {
    const side = divisions + 1;
    const result = new Float32Array(side * side);
    for (let i = 0; i < side; i++) {
      const offset = (u + i) * stride + v;
      result.set(this.heights.subarray(offset, offset + side), i * side);
    }
    return result;
  }

  /** Cut a bowl and build up its lip. Repeated hits deepen it without creating pits that trap the mech. */
  carve(at: THREE.Vector3, size: number): GridRegion | undefined {
    if (Math.max(Math.abs(at.x), Math.abs(at.z)) >= HALF || size <= 0) return;
    const radius = 3.1 * Math.sqrt(size);
    const extent = radius * 1.6;
    const lo = (v: number) => Math.max(1, Math.floor((v + HALF - extent) / cell));
    const hi = (v: number) => Math.min(cells - 1, Math.ceil((v + HALF + extent) / cell));
    const x0 = lo(at.x),
      x1 = hi(at.x),
      z0 = lo(at.z),
      z1 = hi(at.z);
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const px = x * cell - HALF,
          pz = z * cell - HALF;
        const rough = noise(px * 0.62 + 7.4, pz * 0.62 - 3.1);
        const r = (Math.hypot(px - at.x, pz - at.z) / radius) * (0.91 + 0.18 * rough);
        if (r >= 1.45) continue;
        const bowl = 1 - smooth((r - 0.09) / 0.81);
        const rim = smooth((r - 0.65) / 0.31) * (1 - smooth((r - 0.96) / 0.49));
        // Match float storage so rounding alone cannot turn a slope into an old cut.
        const pristine = Math.fround(heightAt(px, pz));
        const k = x * stride + z;
        const old = this.heights[k]! - pristine;
        // A new lip cannot fill in an adjacent, already excavated basin.
        const cut = radius * 0.29 * bowl;
        const raised = radius * (0.044 + 0.064 * rough) * rim;
        const delta = raised - cut;
        const offset =
          delta < 0
            ? Math.max(-1.4, Math.min(old, delta + Math.min(0, old) * 0.48))
            : old < 0
              ? old
              : Math.max(old, delta);
        this.heights[k] = pristine + offset;

        // Exposed soil, depth and freshly overturned clods. Rain collects in the low points.
        const m = (z * stride + x) * 4;
        this.disturbance[m] = Math.max(
          1,
          this.disturbance[m]!,
          Math.round(255 * (1 - smooth((r - 0.9) / 0.55))),
        );
        this.disturbance[m + 1] = Math.round(255 * THREE.MathUtils.clamp(-offset, 0, 1));
        this.disturbance[m + 2] = Math.round(255 * THREE.MathUtils.clamp(offset / 0.32, 0, 1));
      }
    }
    // Central differences need the neighbours on the outside of the cut.
    const area = { x0: x0 - 1, x1: x1 + 1, z0: z0 - 1, z1: z1 + 1 };
    const prev = this.dirty;
    this.dirty = prev
      ? {
          x0: Math.min(prev.x0, area.x0),
          x1: Math.max(prev.x1, area.x1),
          z0: Math.min(prev.z0, area.z0),
          z1: Math.max(prev.z1, area.z1),
        }
      : area;
    this.refresh(area);
    return area;
  }

  reset(): GridRegion | undefined {
    const area = this.dirty;
    if (!area) return;
    for (let x = area.x0; x <= area.x1; x++) {
      for (let z = area.z0; z <= area.z1; z++) {
        if (this.disturbance[(z * stride + x) * 4]) {
          this.heights[x * stride + z] = heightAt(x * cell - HALF, z * cell - HALF);
        }
      }
    }
    this.disturbance.fill(0);
    this.refresh(area);
    this.dirty = undefined;
    return area;
  }

  private refresh({ x0, x1, z0, z1 }: GridRegion) {
    const h = this.heights;
    const normal = new THREE.Vector3();
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const k = x * stride + z;
        const dx = h[x ? k - stride : k]! - h[x < cells ? k + stride : k]!;
        const dz = h[z ? k - 1 : k]! - h[z < cells ? k + 1 : k]!;
        const offset = (z * stride + x) * 4;
        this.samples[offset] = h[k]!;
        normal
          .set(dx, 2 * cell, dz)
          .normalize()
          .toArray(this.samples, offset + 1);
      }
    }
    for (const map of [this.grid, this.scars]) {
      // A texture must get its complete first upload, even after an early hit.
      if (this.uploaded.has(map) && z1 - z0 < 64) {
        for (let z = z0; z <= z1; z++) map.addUpdateRange((z * stride + x0) * 4, (x1 - x0 + 1) * 4);
      } else {
        this.uploaded.delete(map);
        map.clearUpdateRanges();
      }
      map.needsUpdate = true;
    }
  }

  dispose() {
    this.grid.dispose();
    this.scars.dispose();
  }
}
