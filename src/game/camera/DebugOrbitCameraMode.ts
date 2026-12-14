import type * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export class DebugOrbitCameraMode {
  private readonly controls: OrbitControls;
  private active = false;

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxDistance = 120;
    this.controls.minDistance = 1.5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.enabled = false;
  }

  setActive(active: boolean, focusTarget?: THREE.Vector3): void {
    this.active = active;
    this.controls.enabled = active;
    if (active && focusTarget) {
      this.controls.target.copy(focusTarget);
      this.controls.update();
    }
  }

  update(): void {
    if (!this.active) {
      return;
    }
    this.controls.update();
  }

  dispose(): void {
    this.controls.dispose();
  }
}
