import * as THREE from 'three';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';

export class PhysicsDebugRenderer {
  readonly lineSegments: THREE.LineSegments;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.LineBasicMaterial;
  private readonly scene: THREE.Scene;
  private enabled = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.geometry = new THREE.BufferGeometry();
    this.material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthTest: true,
    });

    this.lineSegments = new THREE.LineSegments(this.geometry, this.material);
    this.lineSegments.name = 'PhysicsDebugWireframe';
    this.lineSegments.frustumCulled = false;
    this.lineSegments.visible = false;
    this.scene.add(this.lineSegments);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.lineSegments.visible = enabled;
  }

  update(physicsWorld: PhysicsWorld): void {
    if (!this.enabled) {
      return;
    }

    const buffers = physicsWorld.debugRender();
    if (!buffers || buffers.vertices.length === 0) {
      this.geometry.setDrawRange(0, 0);
      return;
    }

    const vertexCount = buffers.vertices.length / 3;
    const positionAttr = this.geometry.getAttribute('position') as
      THREE.BufferAttribute | undefined;

    if (!positionAttr || positionAttr.array.length !== buffers.vertices.length) {
      this.geometry.setAttribute('position', new THREE.BufferAttribute(buffers.vertices, 3));
      this.geometry.setAttribute('color', new THREE.BufferAttribute(buffers.colors, 4));
    } else {
      (positionAttr.array as Float32Array).set(buffers.vertices);
      positionAttr.needsUpdate = true;

      const colorAttr = this.geometry.getAttribute('color') as THREE.BufferAttribute;
      (colorAttr.array as Float32Array).set(buffers.colors);
      colorAttr.needsUpdate = true;
    }

    this.geometry.setDrawRange(0, vertexCount);
  }

  dispose(): void {
    this.scene.remove(this.lineSegments);
    this.geometry.dispose();
    this.material.dispose();
  }
}
