import type * as THREE from 'three';

export interface EngineEntity {
  readonly id: string;
  readonly object3D: THREE.Object3D;
  fixedUpdate?(fixedDt: number): void;
  update?(dt: number, interpolationAlpha: number): void;
  dispose(): void;
}
