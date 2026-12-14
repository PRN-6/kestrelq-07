import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Pool } from './Pool';
import type { Weather } from '@/game/rendering/Weather';
import { detailLevels, detailReady } from '@/game/rendering/detailLevels';
import { applyFoliageWindAndCrushShader, detailRatios, loadRoadsideBank } from './RoadsideAssets';

export const placement = { x: 5, z: -3, width: 10, depth: 12 };
// Local X, Z, radius and height in metres. Leave the full width of the lane free.
export const bankColliders = [
  [1.37, 0.45, 0.52, 0.73],
  [3.32, 1.68, 0.86, 0.54],
  [0.51, -2.47, 0.55, 0.43],
] as const;
type Surface = (x: number, z: number) => number;
type Dressing = { x: number; z: number; width: number; plant: boolean };
type PatchOptions = {
  weather?: Weather;
  x?: number;
  z?: number;
  url?: string;
  heightAt?: Surface;
  tracks?: { map: THREE.Texture; center: THREE.Vector2; span?: number };
  bankPromise?: Promise<GLTF>;
};
type Batch = { source: THREE.Mesh; matrices: THREE.Matrix4[] };

// Paint soft contact shadows once in patch coordinates. The host's ground
// detail, wetness and footprint relief show through the translucent layer.
function contacts(heightAt: Surface, objects: Dressing[]) {
  const w = 320,
    h = 384;
  const pixels = new Uint8Array(w * h * 4);
  for (const { x, z, width, plant } of objects) {
    const radius = Math.min(1.58, width * (plant ? 0.56 : 0.66));
    const cx = (x + 5) * 32,
      cy = (6 - z) * 32,
      r = radius * 32;
    for (let j = Math.max(0, Math.floor(cy - r)); j < Math.min(h, cy + r); j++)
      for (let i = Math.max(0, Math.floor(cx - r)); i < Math.min(w, cx + r); i++) {
        const d = ((i - cx) ** 2 + (j - cy) ** 2) / (r * r);
        if (d >= 1) continue;
        const k = (j * w + i) * 4 + 3;
        const alpha = (plant ? 0.52 : 0.87) * (1 - d) ** 2;
        pixels[k] = Math.min(216, pixels[k]! + (255 - pixels[k]!) * alpha);
      }
  }
  const texture = new THREE.DataTexture(pixels, w, h);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(10, 12, 50, 60);
  geometry.rotateX(-Math.PI / 2);
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)) + 0.021);
  const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = 'Alder Bend • ground contact';
  mesh.renderOrder = 2;
  return mesh;
}

function isMesh(node: THREE.Object3D): node is THREE.Mesh {
  return node instanceof THREE.Mesh;
}

function release(root: THREE.Object3D) {
  const meshes = new Set<THREE.BufferGeometry>(),
    mats = new Set<THREE.Material>(),
    textures = new Set<THREE.Texture>();
  root.traverse((node) => {
    if (!isMesh(node)) return;
    meshes.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material])
      mats.add(material);
    if (node instanceof THREE.InstancedMesh) node.dispose();
  });
  for (const g of meshes) g.dispose();
  for (const m of mats) {
    for (const v of Object.values(m) as unknown[]) {
      if (v instanceof THREE.Texture) textures.add(v as THREE.Texture);
    }
    m.dispose();
  }
  for (const tex of textures) tex.dispose();
}

export class AlderBend {
  readonly root = new THREE.Group();
  readonly ready: Promise<void>;
  private readonly pool: Pool;
  private readonly foliage = new THREE.Group();
  private readonly wind = { value: 0 };
  private disposed = false;
  constructor(options: PatchOptions = {}) {
    const {
      x = placement.x,
      z = placement.z,
      heightAt = () => 0,
      url = '/assets/roadside/bank.glb',
    } = options;
    this.root.name = 'Alder Bend • 10 by 12 metres';
    this.root.position.set(x, 0, z);
    const local: Surface = (u, v) => heightAt(u + x, v + z);
    this.pool = new Pool(local(-1.74, -0.18), { weather: options.weather });
    this.foliage.name = 'Alder Bend • undergrowth';
    this.root.add(this.pool.mesh, this.foliage);
    this.ready = (options.bankPromise ?? loadRoadsideBank(url))
      .then(async ({ scene: loadedScene }) => {
        await detailReady();
        const scene = options.bankPromise ? loadedScene.clone() : loadedScene;
        if (this.disposed) {
          release(scene);
          return;
        }
        const batches = new Map<THREE.BufferGeometry, Batch>();
        const shadows: Dressing[] = [];
        scene.traverse((node) => {
          if (!isMesh(node)) return;
          const item = node.userData as Dressing;
          shadows.push(item);
          node.position.y += local(item.x, item.z);
          node.updateMatrix();
          let batch = batches.get(node.geometry);
          if (!batch) {
            batch = { source: node, matrices: [] };
            batches.set(node.geometry, batch);
          }
          batch.matrices.push(node.matrix.clone());
        });
        this.root.add(contacts(local, shadows));
        for (const { source, matrices } of batches.values()) {
          const baseMat = source.material as THREE.MeshStandardMaterial;
          let mat: THREE.MeshStandardMaterial;
          if (source.userData.plant) {
            mat = applyFoliageWindAndCrushShader(baseMat, this.wind, options.tracks);
          } else {
            mat = baseMat.clone();
            if (mat.map) mat.map.anisotropy = 8;
            if (mat.normalMap) mat.normalMap.anisotropy = 4;
          }
          // The first reduced level is indistinguishable even from a metre away.
          const plant = Boolean(source.userData.plant);
          const levels = detailLevels(source.geometry, detailRatios(plant).slice(0, 1));
          const cluster = new THREE.InstancedMesh(levels.at(-1)!.geometry, mat, matrices.length);
          cluster.name = source.name + ' • bank';
          matrices.forEach((matrix, i) => cluster.setMatrixAt(i, matrix));
          cluster.castShadow = Boolean(mat.map);
          cluster.receiveShadow = true;
          if (source.userData.plant) this.foliage.add(cluster);
          else this.root.add(cluster);
        }
      })
      .catch((error) => {
        if (!this.disposed) console.warn('Alder Bend asset load failed', error);
      });
  }
  update(observer: { x: number; z: number }, dt: number) {
    const distance = Math.hypot(
      observer.x - this.root.position.x,
      observer.z - this.root.position.z,
    );
    this.root.visible = distance < 48;
    this.foliage.visible = distance < 25;
    this.pool.mesh.visible = distance < 18;
    this.pool.advance(dt);
    this.wind.value += dt;
  }
  plant(contact: { x: number; z: number; pressure: number }) {
    this.pool.disturb(
      contact.x - this.root.position.x,
      contact.z - this.root.position.z,
      contact.pressure,
    );
  }
  reset() {
    this.pool.reset();
  }
  dispose() {
    this.disposed = true;
    this.root.removeFromParent();
    this.pool.dispose();
    release(this.root);
  }
}
