import * as THREE from 'three';

/**
 * Reusable generic object pool for future projectiles, impact decals, and particle bursts.
 */
export class ObjectPool<T> {
  private readonly freeList: T[] = [];
  private readonly activeSet = new Set<T>();
  private readonly factory: () => T;
  private readonly resetFn?: (item: T) => void;

  constructor(factory: () => T, initialSize = 0, resetFn?: (item: T) => void) {
    this.factory = factory;
    this.resetFn = resetFn;
    for (let i = 0; i < initialSize; i += 1) {
      this.freeList.push(this.factory());
    }
  }

  get activeCount(): number {
    return this.activeSet.size;
  }

  get pooledCount(): number {
    return this.freeList.length;
  }

  acquire(): T {
    const item = this.freeList.pop() ?? this.factory();
    this.activeSet.add(item);
    return item;
  }

  release(item: T): void {
    if (!this.activeSet.delete(item)) {
      return;
    }
    this.resetFn?.(item);
    this.freeList.push(item);
  }

  clear(): void {
    this.activeSet.clear();
    this.freeList.length = 0;
  }
}

/**
 * Helper to scaffold LOD levels for future multi-LOD Blender mech/environment assets.
 */
export function createLODGroup(
  levels: ReadonlyArray<{ object: THREE.Object3D; distance: number }>,
): THREE.LOD {
  const lod = new THREE.LOD();
  for (const level of levels) {
    lod.addLevel(level.object, level.distance);
  }
  return lod;
}
