import * as THREE from 'three';
import {
  DISTANT_LAYER,
  detailLevels,
  detailReady,
  pickLevel,
  type DetailLevel,
} from '@/game/rendering/detailLevels';

/** Parts narrower than this share of their distance cover a few pixels at most. */
const UNSEEN = 0.0015;
/** Beyond this a machine is only a speck in a puddle, so mirrors skip it. */
const MIRRORED = 50;

/** Triangles kept by each simpler version of a part. */
const RATIOS = [0.4, 0.16, 0.06] as const;

/** Machines of one type share their parts, so each part is only simplified once. */
const shared = new WeakMap<THREE.BufferGeometry, readonly DetailLevel[]>();

function levelsOf(source: THREE.BufferGeometry): readonly DetailLevel[] {
  let levels = shared.get(source);
  if (!levels) {
    levels = detailLevels(source, RATIOS);
    shared.set(source, levels);
    const simpler = levels.slice(1);
    source.addEventListener('dispose', () => {
      for (const { geometry } of simpler) geometry.dispose();
      shared.delete(source);
    });
  }
  return levels;
}

interface Part {
  readonly mesh: THREE.Mesh;
  readonly levels: readonly DetailLevel[];
  readonly size: number;
  readonly radius: number;
  readonly layers: number;
}

/** Machines still waiting for the simpler versions of their parts. */
const waiting = new Set<LegionDetail>();
let simplifierReady = false;
void detailReady().then(() => (simplifierReady = true));

/**
 * Simplifies waiting parts for a few milliseconds. A whole squadron takes
 * over a second, so it is spread over many frames instead of freezing one.
 */
export function simplifyWaitingParts(budgetMs = 2): void {
  if (!simplifierReady) return;
  const end = performance.now() + budgetMs;
  for (const detail of waiting) {
    if (!detail.prepareUntil(end)) return;
    waiting.delete(detail);
  }
}

/** Draws a machine with fewer triangles the further away it stands. */
export class LegionDetail {
  private readonly parts: Part[] = [];
  private readonly casters: THREE.Mesh[];
  private shadows = true;
  private released = false;

  constructor(private readonly meshes: readonly THREE.Mesh[]) {
    this.casters = meshes.filter((mesh) => mesh.castShadow);
    waiting.add(this);
  }

  setShadows(enabled: boolean) {
    if (enabled === this.shadows) return;
    this.shadows = enabled;
    for (const mesh of this.casters) mesh.castShadow = enabled;
  }

  /** Prepares parts until the given time. True once every part is ready. */
  prepareUntil(end: number): boolean {
    const scale = new THREE.Vector3();
    while (!this.released && this.parts.length < this.meshes.length) {
      if (performance.now() >= end) return false;
      const mesh = this.meshes[this.parts.length]!;
      const size = mesh.getWorldScale(scale).x;
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const radius = (mesh.geometry.boundingSphere?.radius ?? 1) * size;
      this.parts.push({
        mesh,
        levels: levelsOf(mesh.geometry),
        size,
        radius,
        layers: mesh.layers.mask,
      });
    }
    return true;
  }

  /** Prepares every part at once. Until then the full model is drawn. */
  async prepare(): Promise<void> {
    await detailReady();
    this.prepareUntil(Infinity);
    waiting.delete(this);
  }

  view(distance: number): void {
    for (const { mesh, levels, size, radius, layers } of this.parts) {
      mesh.geometry = levels[pickLevel(levels, distance, size)]!.geometry;
      // Bolts and rods of a distant machine are not worth a draw call each.
      mesh.visible = radius > distance * UNSEEN;
      if (layers === 1) mesh.layers.mask = distance > MIRRORED ? 1 << DISTANT_LAYER : layers;
    }
  }

  /** Back to the full model, for example before it breaks apart. */
  restore(): void {
    for (const { mesh, levels, layers } of this.parts) {
      mesh.geometry = levels[0]!.geometry;
      mesh.visible = true;
      mesh.layers.mask = layers;
    }
  }

  dispose(): void {
    this.setShadows(true);
    this.restore();
    this.released = true;
    this.parts.length = 0;
    waiting.delete(this);
  }
}
