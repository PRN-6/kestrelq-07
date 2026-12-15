import { ENGINE_CONFIG } from '@/config/engineConfig';
import { WorldView } from '@/game/rendering/WorldView';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Scenery, weathered } from './Scenery';
import type { SandboxTerrain } from '../terrain/SandboxTerrain';
import { vegetation } from './Vegetation';
import { buildRailDistrict } from './RailDistrict';
import { buildFrontier } from './FrontierDistricts';
import { buildEastgate } from './Eastgate';
import { Godown } from './Godown';
import { addSmoke } from './Atmosphere';
import { Fortress } from '@/game/siege/Fortress';
import { heightAt } from '../terrain/Valley';
import * as THREE from 'three';
import type { CreatedPhysicsBody, PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { Vector3Snapshot } from '@/types/engine';
import { disposeObject3D } from '@/utils/dispose';

interface DynamicPropEntry {
  readonly mesh: THREE.Mesh;
  readonly body: CreatedPhysicsBody;
  readonly initialPos: Vector3Snapshot;
  readonly prevPos: THREE.Vector3;
  readonly currPos: THREE.Vector3;
  readonly prevQuat: THREE.Quaternion;
  readonly currQuat: THREE.Quaternion;
}

/** Transport case: recessed ribbed panels inside a protective steel frame. */
function crateGeometry(size: number, heavy: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  const paint = new THREE.Color(heavy ? '#4b5a4b' : '#8a7a58');
  const frame = new THREE.Color(heavy ? '#2c332f' : '#4d4638');
  const box = (w: number, h: number, d: number, at: THREE.Vector3Tuple, color: THREE.Color) => {
    const part = new THREE.BoxGeometry(w * size, h * size, d * size);
    part.translate(at[0] * size, at[1] * size, at[2] * size);
    const tints = new Float32Array(part.getAttribute('position').count * 3);
    for (let i = 0; i < tints.length; i += 3) color.toArray(tints, i);
    part.setAttribute('color', new THREE.BufferAttribute(tints, 3));
    parts.push(part);
  };
  const turned = (axis: number, u: number, v: number, n: number): THREE.Vector3Tuple =>
    axis === 0 ? [n, u, v] : axis === 1 ? [u, n, v] : [u, v, n];
  box(0.95, 0.95, 0.95, [0, 0, 0], paint);
  for (let axis = 0; axis < 3; axis++)
    for (const s of [-1, 1]) {
      for (const t of [-1, 1]) {
        const rail = turned(axis, 0.09, 0.09, 1);
        box(...rail, turned(axis, s * 0.455, t * 0.455, 0), frame);
      }
      for (const u of [-0.25, 0, 0.25]) {
        const rib = turned(axis, 0.045, 0.82, 0.02);
        box(...rib, turned(axis, u, 0, s * 0.483), paint.clone().multiplyScalar(0.82));
      }
    }
  const stencil = new THREE.Color(heavy ? '#c98a35' : '#c9bd9a');
  for (const s of [-1, 1]) {
    box(0.22, 0.11, 0.012, [-0.2, 0.22, s * 0.497], stencil);
    box(0.12, 0.2, 0.05, [0.3, 0.4, s * 0.49], frame);
    box(0.12, 0.2, 0.05, [-0.3, 0.4, s * 0.49], frame);
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  // Cases are carried about, so they take no dirt line from the ground.
  merged.setAttribute('footing', new THREE.InstancedBufferAttribute(new Float32Array([-99]), 1));
  return merged;
}

export class SandboxEnvironment {
  readonly view = new WorldView();
  readonly group = new THREE.Group();
  readonly fortress: Fortress;
  readonly godown: Godown;
  private readonly scenery: Scenery;
  private readonly turbines: THREE.Group[];
  private readonly time: { value: number };
  private readonly dynamicProps: DynamicPropEntry[] = [];
  private readonly scene: THREE.Scene;
  private readonly physicsWorld: PhysicsWorld;

  constructor(scene: THREE.Scene, physicsWorld: PhysicsWorld, terrain?: SandboxTerrain) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.group.name = 'SandboxEnvironment';

    this.scenery = new Scenery(physicsWorld, terrain?.weather, terrain?.cover);
    buildRailDistrict(this.scenery);
    this.turbines = buildFrontier(this.scenery);
    buildEastgate(this.scenery);
    this.fortress = new Fortress(this.group, physicsWorld, this.scenery);
    this.godown = new Godown(this.group, physicsWorld, this.scenery);
    this.time = vegetation(this.scenery, terrain);
    terrain?.attachRoadsideEcosystem((x, z, r) => this.scenery.clear(x, z, r));
    addSmoke(this.scenery, this.time);
    this.scenery.finish(this.view);
    if (terrain) {
      for (const tile of terrain.surface.base.children) this.view.addFixed(tile);
    }
    this.group.add(this.scenery.group);
    this.buildDynamicPhysicsProps();

    this.scene.add(this.group);
  }

  fixedUpdate(): void {
    this.time.value += ENGINE_CONFIG.fixedTimeStepSeconds;
    this.turbines.forEach((rotor, i) => {
      rotor.rotation.z += (0.72 + i * 0.055) * ENGINE_CONFIG.fixedTimeStepSeconds;
    });
    this.godown.fixedUpdate(ENGINE_CONFIG.fixedTimeStepSeconds);
    for (const prop of this.dynamicProps) {
      const pos = prop.body.rigidBody.translation();
      const rot = prop.body.rigidBody.rotation();
      prop.prevPos.copy(prop.currPos);
      prop.prevQuat.copy(prop.currQuat);
      prop.currPos.set(pos.x, pos.y, pos.z);
      prop.currQuat.set(rot.x, rot.y, rot.z, rot.w);
    }
  }

  update(interpolationAlpha: number, observer: THREE.Vector3): void {
    this.scenery.updateLamps(observer);
    this.godown.update(interpolationAlpha);
    for (const prop of this.dynamicProps) {
      prop.mesh.position.lerpVectors(prop.prevPos, prop.currPos, interpolationAlpha);
      prop.mesh.quaternion.slerpQuaternions(prop.prevQuat, prop.currQuat, interpolationAlpha);
    }
  }

  resetDynamicProps(): void {
    for (const prop of this.dynamicProps) {
      prop.body.rigidBody.setTranslation(prop.initialPos, true);
      prop.body.rigidBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      prop.body.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      prop.body.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      prop.prevPos.set(prop.initialPos.x, prop.initialPos.y, prop.initialPos.z);
      prop.currPos.copy(prop.prevPos);
      prop.prevQuat.identity();
      prop.currQuat.identity();
      prop.mesh.position.copy(prop.currPos);
      prop.mesh.quaternion.identity();
    }
  }

  private buildDynamicPhysicsProps(): void {
    const casing = weathered(this.scenery.field, 0.35, 0.6, 'metal', this.scenery.weather);
    casing.vertexColors = true;
    const upright = new THREE.Matrix4();

    // Cargo beside the warehouse, away from the spawn and main routes.
    const stacks = [
      [-19, -15],
      [33, -28],
      [-65, 6],
      [24, 71],
    ] as const;
    const crates = stacks.flatMap(([x, z], i) => {
      const y = heightAt(x, z);
      return [
        { pos: { x, y: y + 0.93, z }, size: 1.6, mass: 180, heavy: i % 2 === 0 },
        { pos: { x, y: y + 2.54, z }, size: 1.43, mass: 104, heavy: i % 2 !== 0 },
      ];
    });

    for (const crate of crates) {
      const half = crate.size * 0.5;
      const mesh = new THREE.InstancedMesh(crateGeometry(crate.size, crate.heavy), casing, 1);
      mesh.setMatrixAt(0, upright);
      mesh.name = crate.heavy ? 'Ammunition case' : 'Supply case';
      mesh.position.set(crate.pos.x, crate.pos.y, crate.pos.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);

      const body = this.physicsWorld.createBoxBody({
        position: crate.pos,
        halfExtents: { x: half, y: half, z: half },
        dynamic: true,
        mass: crate.mass,
        friction: 0.65,
        restitution: 0.08,
        linearDamping: 0.4,
        angularDamping: 0.5,
      });

      this.dynamicProps.push({
        mesh,
        body,
        initialPos: crate.pos,
        prevPos: new THREE.Vector3(crate.pos.x, crate.pos.y, crate.pos.z),
        currPos: new THREE.Vector3(crate.pos.x, crate.pos.y, crate.pos.z),
        prevQuat: new THREE.Quaternion(),
        currQuat: new THREE.Quaternion(),
      });
    }
  }

  dispose(): void {
    this.godown.dispose();
    this.fortress.dispose();
    this.scenery.dispose();
    for (const prop of this.dynamicProps) {
      this.physicsWorld.removeRigidBody(prop.body.rigidBody);
    }
    for (const prop of this.dynamicProps) (prop.mesh as THREE.InstancedMesh).dispose();
    this.dynamicProps.length = 0;

    this.scene.remove(this.group);
    disposeObject3D(this.group);
  }
}
