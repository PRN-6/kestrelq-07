import * as THREE from 'three';
import {
  detailLevels,
  detailReady,
  pickLevel,
  type DetailLevel,
} from '@/game/rendering/detailLevels';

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

/** Draws a machine with fewer triangles the further away it stands. */
export class LegionDetail {
  private parts: readonly { mesh: THREE.Mesh; levels: readonly DetailLevel[]; size: number }[] = [];
  private requested = false;
  private released = false;

  constructor(private readonly meshes: readonly THREE.Mesh[]) {}

  /** Builds the simpler versions. Until they are there the full model is drawn. */
  async prepare(): Promise<void> {
    if (this.requested) return;
    this.requested = true;
    await detailReady();
    if (this.released) return;
    const scale = new THREE.Vector3();
    this.parts = this.meshes.map((mesh) => ({
      mesh,
      levels: levelsOf(mesh.geometry),
      size: mesh.getWorldScale(scale).x,
    }));
  }

  view(distance: number): void {
    void this.prepare();
    for (const { mesh, levels, size } of this.parts)
      mesh.geometry = levels[pickLevel(levels, distance, size)]!.geometry;
  }

  /** Back to the full model, for example before it breaks apart. */
  restore(): void {
    for (const { mesh, levels } of this.parts) mesh.geometry = levels[0]!.geometry;
  }

  dispose(): void {
    this.restore();
    this.released = true;
    this.parts = [];
  }
}
