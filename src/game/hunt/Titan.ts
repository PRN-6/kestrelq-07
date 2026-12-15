import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { PhysicsWorld, CreatedPhysicsBody } from '@/game/physics/PhysicsWorld';
import { heightAt } from '@/game/world/terrain/Valley';
import { BASE, CHARGE_SECONDS, SITES, type HuntSnapshot } from './HuntMission';

const steel = 0x414b54,
  plate = 0x829094,
  black = 0x182029,
  red = 0xa53725,
  brass = 0xe99a37;
const up = new THREE.Vector3(0, 1, 0);
type Part = [THREE.Matrix4, number];

// Batch the armour by shape. Only the dorsal mount and its lamps need to move.
class Armour {
  private boxes: Part[] = [];
  private pipes: Part[] = [];
  private pose = new THREE.Object3D();
  box(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    pitch = 0,
    roll = 0,
  ) {
    this.pose.position.set(x, y, z);
    this.pose.scale.set(w, h, d);
    this.pose.rotation.set(pitch, 0, roll);
    this.pose.updateMatrix();
    this.boxes.push([this.pose.matrix.clone(), color]);
  }
  strut(color: number, r: number, a: THREE.Vector3, b: THREE.Vector3) {
    this.pose.position.lerpVectors(a, b, 0.5);
    this.pose.scale.set(r, a.distanceTo(b), r);
    this.pose.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
    this.pose.updateMatrix();
    this.pipes.push([this.pose.matrix.clone(), color]);
  }
  build(parent: THREE.Group, material: THREE.Material) {
    const batch = (parts: Part[], geo: THREE.BufferGeometry) => {
      const mesh = new THREE.InstancedMesh(geo, material, parts.length);
      parts.forEach(([matrix, color], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, new THREE.Color(color));
      });
      mesh.receiveShadow = mesh.castShadow = true;
      parent.add(mesh);
    };
    batch(this.boxes, new RoundedBoxGeometry(1, 1, 1, 1, 0.075));
    batch(this.pipes, new THREE.CylinderGeometry(1, 1, 1, 10));
  }
}

export class Titan {
  readonly root = new THREE.Group();
  readonly mount = new THREE.Group();
  readonly core = new THREE.Vector3();
  private hull = new THREE.Group();
  private lights = new THREE.MeshBasicMaterial({ color: 0x50170b });
  private coils = new THREE.MeshBasicMaterial({ color: 0x452012 });
  private spark = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), this.coils);
  private bodies: CreatedPhysicsBody[] = [];
  private idle = 0;

  constructor(
    index: number,
    private physics: PhysicsWorld,
  ) {
    const { x, z } = SITES[index]!;
    const y = heightAt(x, z);
    this.root.name = 'Tide • Titan';
    this.root.position.set(x, y, z);
    this.root.rotation.y = Math.atan2(BASE.x - x, BASE.z - z);
    this.root.add(this.hull);
    this.hull.add(this.mount);
    this.mount.position.set(0, 50, 0);
    this.core.set(x, y + 34, z);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.67, metalness: 0.43 });
    const legs = new Armour(),
      deck = new Armour(),
      cannon = new Armour();
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const solid = (position: THREE.Vector3, halfExtents: THREE.Vector3) => {
      const body = physics.createBoxBody({ position, halfExtents, dynamic: false });
      body.rigidBody.setRotation(this.root.quaternion, false);
      this.bodies.push(body);
    };
    solid(this.core, v(25, 12, 30));
    const light = (x: number, y: number, z: number, w: number, h: number, d: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.lights);
      mesh.position.set(x, y, z);
      this.hull.add(mesh);
    };
    deck.box(black, 0, 30, 0, 46, 15, 58);
    deck.box(steel, 0, 39, -2, 52, 9, 62);
    deck.box(plate, 0, 29, 28, 29, 12, 9, -0.36);
    deck.box(black, 0, 36, 31, 33, 6, 6);
    light(0, 36, 34, 27, 2.4, 0.65);
    for (let i = -3; i <= 3; i++) {
      deck.box(black, i * 4, 28, 33, 2.6, 9, 1.3, -0.36);
      deck.box(steel, i * 4, 22, 12, 3.4, 4, 24);
    }
    deck.strut(black, 18, v(0, 43, 0), v(0, 47, 0));
    deck.strut(red, 16, v(0, 47, 0), v(0, 50, 0));
    for (const side of [-1, 1]) {
      for (const row of [-1, 0, 1]) {
        const knee = v(41 * side, 35, row * 29);
        const ankle = v(50 * side, 0, row * 38);
        const ground = this.root.localToWorld(ankle.clone());
        ground.y = heightAt(ground.x, ground.z);
        ankle.y = ground.y - y + 4;
        solid(ground.clone().add(v(0, 3, 0)), v(7, 5, 8));
        const hip = v(19 * side, 28, row * 20);
        legs.strut(black, 5.7, hip, knee);
        legs.strut(steel, 5, knee, ankle);
        legs.strut(plate, 2, knee.clone().add(v(0, 0, 5)), ankle.clone().add(v(0, 0, 5)));
        legs.box(black, ankle.x, ankle.y - 2, ankle.z, 15, 7, 17);
        legs.box(plate, ankle.x, ankle.y + 2, ankle.z, 12, 4, 13);
        legs.box(steel, knee.x, 35, knee.z, 13, 13, 15, 0, -side * 0.24);
        legs.box(red, knee.x, 40, knee.z, 14, 5, 16, 0, -side * 0.24);
        legs.box(brass, knee.x, 41, knee.z, 15, 1, 16.2, 0, -side * 0.24);
        // Locking collars, hinge bosses and parallel rams make the legs read at ground level.
        const along = (t: number) => knee.clone().lerp(ankle, t);
        legs.strut(black, 5.7, along(0.18), along(0.33));
        legs.strut(plate, 5.95, along(0.23), along(0.29));
        legs.strut(black, 5.7, along(0.64), along(0.85));
        legs.strut(brass, 5.85, along(0.67), along(0.7));
        for (const zSign of [-1, 1]) {
          const offset = v(3 * side, 0, zSign * 4.7);
          legs.strut(plate, 1.1, along(0.1).add(offset), along(0.9).add(offset));
          legs.strut(black, 1.65, along(0.12).add(offset), along(0.48).add(offset));
          const hinge = (d: number) => knee.clone().add(v(0, 0, d * zSign));
          legs.strut(black, 5, hinge(6), hinge(8.6));
          legs.strut(plate, 3.6, hinge(8.6), hinge(9.1));
          legs.strut(red, 2.2, hinge(9.1), hinge(9.6));
          for (const dx of [-4, 0, 4])
            legs.box(steel, ankle.x + dx, ankle.y - 2, ankle.z + 8 * zSign, 3, 6, 5, 0.45 * zSign);
        }
        legs.box(black, knee.x + 6.5 * side, 35, knee.z, 2.5, 8, 11, 0, -side * 0.24);
        for (let j = -2; j <= 2; j++)
          legs.box(plate, knee.x + 8 * side, 35, knee.z + 1.8 * j, 1, 6, 0.7, 0.25, -side * 0.24);
        for (const t of [0.6, 0.78, 0.93])
          legs.strut(steel, 6.1, hip.clone().lerp(knee, t - 0.045), hip.clone().lerp(knee, t));
        deck.box(plate, side * 25, 35, row * 20, 11, 16, 18, 0, side * 0.23);
        deck.box(red, side * 26, 42, row * 20, 11, 3, 18, 0, side * 0.23);
        for (let j = -1; j <= 1; j++) light(side * 31, 33 + j * 2.3, row * 20, 1, 0.9, 12);
      }
      deck.box(steel, side * 19, 47, -21, 9, 15, 16);
      deck.box(black, side * 23.5, 48, -21, 1, 10, 14);
      for (let j = 0; j < 5; j++) {
        deck.box(plate, side * 24, 45 + j * 1.6, -21, 1.3, 0.72, 12);
        deck.box(steel, side * 17, 44, 5 + j * 4, 10, 2, 3.5);
      }
      deck.strut(plate, 1.3, v(side * 15, 44, -24), v(side * 15, 58, -24));
      deck.strut(black, 1.8, v(side * 15, 53, -24), v(side * 15, 55, -24));
      for (let j = 0; j < 6; j++) deck.box(black, side * 19, 55, -27 + 2.4 * j, 8, 2, 1.1);
      deck.strut(black, 0.6, v(side * 20, 50, -25), v(side * 20, 66, -25));
      light(side * 20, 66, -25, 1.6, 1.6, 1.6);
      cannon.box(steel, side * 5, 0, 24, 5, 8, 88);
      cannon.box(plate, side * 6, 3.8, 29, 4, 1.5, 78);
      cannon.box(red, side * 5, 0, 65, 6, 11, 10);
      cannon.box(black, side * 5, 0, 70, 5.5, 9.5, 2);
      cannon.box(plate, side * 5, 0, 71, 3.4, 6.4, 1);
      for (const z of [62, 65, 68]) cannon.box(black, side * 8, 0, z, 1, 7, 1.2, 0.25);
      cannon.strut(steel, 7, v(side * 10, 0, -6), v(side * 13, 0, -6));
      cannon.strut(black, 5.8, v(side * 13, 0, -6), v(side * 14, 0, -6));
      cannon.strut(brass, 3.6, v(side * 14, 0, -6), v(side * 14.5, 0, -6));
      for (let i = 0; i < 6; i++) cannon.box(steel, side * 8.8, 0, 11 + i * 9, 3.5, 5.8, 2.9);
      cannon.strut(black, 2, v(side * 9, 0, -10), v(side * 9, 0, 39));
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 62), this.coils);
      strip.position.set(side * 2.35, 0, 38);
      this.mount.add(strip);
    }
    cannon.box(black, 0, 0, -10, 21, 18, 32);
    cannon.box(steel, 0, 6, -12, 23, 10, 27);
    for (let i = 0; i < 8; i++)
      cannon.box(i % 3 === 0 ? brass : plate, 0, 10, -22 + i * 3, 24, 4, 1.5);
    for (let i = 0; i < 6; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(9.7, 0.62, 6, 12), this.coils);
      ring.position.z = 11 + 9 * i;
      this.mount.add(ring);
      cannon.box(black, 0, -5, ring.position.z, 19, 3, 3);
    }
    this.spark.position.z = 70;
    this.mount.add(this.spark);
    legs.build(this.root, material);
    deck.build(this.hull, material);
    cannon.build(this.mount, material);
  }

  update(s: HuntSnapshot, dt: number, collapse: number) {
    this.idle += dt;
    const awake = s.phase !== 'search';
    const charge = 1 - s.remaining / CHARGE_SECONDS;
    const pulse = 0.5 + 0.5 * Math.sin(this.idle * (3 + charge * 7));
    const tilt = Math.atan2(
      this.core.y + 16 - BASE.y,
      Math.hypot(this.core.x - BASE.x, this.core.z - BASE.z),
    );
    this.mount.rotation.x =
      THREE.MathUtils.lerp(-0.27, tilt, Math.min(1, charge * 1.5)) + collapse * 0.75;
    this.mount.position.z =
      s.phase === 'nuke' && s.flight >= 0.85 ? -8 * Math.exp(-(s.flight - 0.85) * 4) : 0;
    this.lights.color
      .setHex(awake ? 0xff3721 : 0x411717)
      .multiplyScalar(awake ? (2 + pulse * 2) * (1 - collapse) : 1);
    this.coils.color
      .setRGB(1, 0.08 + charge * 0.45, 0.025 + charge * 0.17)
      .multiplyScalar(awake ? (1 + charge * 3 + pulse) * (1 - collapse) : 0.07);
    this.spark.visible = awake && !collapse && s.remaining > 0;
    this.spark.scale.setScalar((1.5 + charge * 5) * (0.8 + 0.2 * pulse));
    this.hull.position.y = -21 * collapse;
    this.hull.rotation.z = 0.36 * collapse;
    if (collapse > 0 && this.bodies.length === 7)
      this.physics.removeRigidBody(this.bodies.shift()!.rigidBody);
  }

  dispose() {
    this.bodies.forEach((b) => this.physics.removeRigidBody(b.rigidBody));
    const materials = new Set<THREE.Material>();
    this.root.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o instanceof THREE.Mesh) {
        const mesh = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
        mesh.geometry.dispose();
        materials.add(mesh.material);
      }
    });
    materials.forEach((m) => m.dispose());
    this.root.removeFromParent();
  }
}
