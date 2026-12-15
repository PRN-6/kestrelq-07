import * as THREE from 'three';
import { FOG_FALLOFF } from './atmosphereChunks';

// The sun covers a 104 m square, biased forward by up to 26 m. Keep
// nearby off-screen casters (and their reflections) around the player.
export const SHADOW_RANGE = 92;
const FOG_LIMIT = 2.04; // Fog reaches the shader's 98.5% opacity cap.
const MIN_DIAMETER_PX = 1;

type FixedRegion = {
  root: THREE.Object3D;
  bounds: THREE.Box3;
  casters: THREE.Object3D[];
  sizes?: Float32Array;
};

/** Fixed terrain, structures and tree stands. Their LOD, vertex buffers,
 * material uniforms and wind can still change independently of transforms. */
export class WorldView {
  private readonly fixed: FixedRegion[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private readonly eye = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private fog = 0;
  private pixelSize = 0;

  /** Register once, after the node has reached its final world position.
   * For instanced scenery, sizes are conservative diameters, largest first. */
  addFixed(root: THREE.Object3D, sizes?: Float32Array) {
    root.updateWorldMatrix(true, true);
    const bounds = new THREE.Box3().setFromObject(root);
    const casters: THREE.Object3D[] = [];
    root.traverse((node) => {
      node.matrixAutoUpdate = false;
      node.matrixWorldAutoUpdate = false;
      if (node.castShadow) casters.push(node);
    });
    this.fixed.push({ root, bounds, casters, sizes });
  }

  update(
    camera: THREE.PerspectiveCamera,
    focus: THREE.Vector3,
    fogDensity: number,
    height: number,
  ) {
    this.frustum.setFromProjectionMatrix(
      this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    this.eye.copy(camera.position);
    this.focus.copy(focus);
    this.fog = fogDensity;
    // Projection already includes zoom. Height is in actual rendered pixels.
    this.pixelSize =
      (2 * MIN_DIAMETER_PX) / (Math.max(1, height) * camera.projectionMatrix.elements[5]);
    for (const { root, bounds, casters, sizes } of this.fixed) {
      const distance = bounds.distanceToPoint(this.eye);
      const near = casters.length > 0 && bounds.distanceToPoint(focus) < SHADOW_RANGE;
      if (casters.length && casters[0]!.castShadow !== near)
        for (const mesh of casters) mesh.castShadow = near;
      root.visible = near || !this.inFog(distance, bounds.max.y);
      if (!root.visible || !sizes || !(root instanceof THREE.InstancedMesh)) continue;
      // Trim only the tail of the draw. Matrices, colours and dirt lines
      // stay paired, and moving closer never needs a GPU buffer upload.
      const min = near ? 0 : distance * this.pixelSize;
      let lo = 0,
        hi = sizes.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sizes[mid]! >= min) lo = mid + 1;
        else hi = mid;
      }
      root.count = lo;
      root.visible = lo > 0;
    }
  }

  /** The camera position of the last update. */
  get observer(): Readonly<THREE.Vector3> {
    return this.eye;
  }

  near(point: THREE.Vector3, radius: number) {
    return this.focus.distanceToSquared(point) < (SHADOW_RANGE + radius) ** 2;
  }

  /** Reject a whole rig before visiting its joints. Nearby objects can
   * still matter to the sun or a puddle even behind the camera. */
  visible(point: THREE.Vector3, radius: number) {
    if (this.near(point, radius)) return true;
    const distance = this.eye.distanceTo(point) - radius;
    return (
      radius * 2 >= distance * this.pixelSize &&
      !this.inFog(distance, point.y + radius) &&
      this.frustum.intersectsSphere(this.sphere.set(point, radius))
    );
  }

  private inFog(distance: number, top: number) {
    if (distance * this.fog < FOG_LIMIT) return false;
    // Density falls with altitude. Sampling at mid-height underestimates
    // the integrated exponential, so high roofs and ridges survive the haze.
    const mid = Math.max(0, this.eye.y) + (top - this.eye.y) * 0.5;
    return distance * this.fog * Math.exp(-Math.max(0, mid) * FOG_FALLOFF) >= FOG_LIMIT;
  }
}

/** The game scene is an identity root. Update it once for both the main
 * pass and reflections, without walking withdrawn units or a hidden cockpit. */
export function updateWorldRoots(scene: THREE.Scene) {
  for (const root of scene.children) if (root.visible) root.updateMatrixWorld();
}
