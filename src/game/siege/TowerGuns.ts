import * as THREE from 'three';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { MinigunAim } from '@/game/entities/mech/MinigunRig';
import { heightAt } from '@/game/world/terrain/Valley';
import { dampAngleRadians, wrapAngleRadians } from '@/utils/math';
import type { Fortress, FortressPart } from './Fortress';

const RANGE = 74;
const ROUNDS_PER_BURST = 6;
const ROUND_GAP = 0.075;
const PAUSE = 3.4;
const SPREAD = 0.05;
const PARKED_PITCH = 0.06;

interface TowerGun {
  readonly part: FortressPart;
  readonly mount: THREE.Group;
  readonly cradle: THREE.Group;
  readonly muzzles: readonly THREE.Object3D[];
  target: EnemyUnit | null;
  yaw: number;
  pitch: number;
  rest: number;
  left: number;
  beat: number;
  scan: number;
}

/**
 * The garrison's own twin guns on the two north towers. They thin out light
 * machines and keep heads down, but they cannot hold the line by themselves.
 */
export class TowerGuns {
  readonly group = new THREE.Group();
  enabled = false;
  private readonly guns: TowerGun[];
  private readonly steel = new THREE.MeshStandardMaterial({
    color: '#4a5045',
    roughness: 0.58,
    metalness: 0.55,
  });
  private readonly dark = new THREE.MeshStandardMaterial({
    color: '#23252a',
    roughness: 0.42,
    metalness: 0.8,
  });
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly aim: MinigunAim = {
    muzzle: new THREE.Vector3(),
    direction: new THREE.Vector3(),
    right: new THREE.Vector3(),
  };

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly physics: PhysicsWorld,
    fortress: Fortress,
    private readonly shoot: (aim: MinigunAim, beat: number, spread: number) => void,
  ) {
    this.group.name = 'Tower guns';
    this.guns = fortress.parts
      .filter((part) => part.plan.kind === 'tower')
      .map((part, i) => this.build(part, i));
    parent.add(this.group);
  }

  fixedUpdate(dt: number, units: readonly EnemyUnit[]): void {
    for (const gun of this.guns) {
      gun.mount.visible = gun.part.standing;
      if (!this.enabled || !gun.part.standing) continue;
      gun.scan -= dt;
      if (gun.scan <= 0 || (gun.target && !gun.target.active)) {
        gun.scan = 0.7;
        gun.target = this.choose(gun, units);
      }
      this.track(gun, dt);
    }
  }

  reset(): void {
    for (const gun of this.guns) {
      Object.assign(gun, { target: null, rest: 1, left: ROUNDS_PER_BURST, pitch: PARKED_PITCH });
      gun.mount.visible = true;
      gun.mount.rotation.y = gun.yaw = 0;
      gun.cradle.rotation.x = gun.pitch;
    }
  }

  dispose(): void {
    this.parent.remove(this.group);
    for (const geometry of this.geometries) geometry.dispose();
    this.steel.dispose();
    this.dark.dispose();
  }

  /** The closest machine in sight, light ones first. */
  private choose(gun: TowerGun, units: readonly EnemyUnit[]): EnemyUnit | null {
    let best: EnemyUnit | null = null;
    let score = Infinity;
    gun.cradle.getWorldPosition(this.from);
    for (const unit of units) {
      if (!unit.active) continue;
      unit.getCorePosition(this.to);
      const distance = this.to.distanceTo(this.from);
      const rank = distance + (unit.spec.massKg > 2500 ? 45 : 0);
      if (distance > RANGE || rank >= score || !this.sees(unit, distance)) continue;
      best = unit;
      score = rank;
    }
    return best;
  }

  private sees(unit: EnemyUnit, distance: number): boolean {
    const ray = this.to.clone().sub(this.from).divideScalar(distance);
    const hit = this.physics.castRay(this.from, ray, distance, {
      filterGroups: COLLISION_GROUPS.PROJECTILE_RAY_FILTER,
    });
    const body = hit?.collider.parent();
    return !hit || (body != null && unit.ownsBody(body.handle));
  }

  private track(gun: TowerGun, dt: number): void {
    gun.cradle.getWorldPosition(this.from);
    let yaw = 0;
    let pitch = PARKED_PITCH;
    if (gun.target) {
      gun.target.getCorePosition(this.to).sub(this.from);
      yaw = Math.atan2(-this.to.x, -this.to.z);
      pitch = Math.atan2(this.to.y, Math.hypot(this.to.x, this.to.z));
    }
    gun.yaw = dampAngleRadians(gun.yaw, yaw, 3.4, dt);
    gun.pitch = THREE.MathUtils.damp(gun.pitch, Math.max(-0.42, pitch), 4, dt);
    gun.mount.rotation.y = gun.yaw;
    gun.cradle.rotation.x = gun.pitch;
    gun.rest -= dt;
    if (!gun.target || gun.rest > 0) return;
    if (Math.abs(wrapAngleRadians(yaw - gun.yaw)) > 0.05 || Math.abs(pitch - gun.pitch) > 0.05)
      return;
    const muzzle = gun.muzzles[gun.beat % gun.muzzles.length]!;
    muzzle.getWorldPosition(this.aim.muzzle);
    muzzle.getWorldDirection(this.aim.direction).negate();
    this.aim.right.set(Math.cos(gun.yaw), 0, -Math.sin(gun.yaw));
    this.shoot(this.aim, gun.beat, SPREAD);
    gun.beat += 1;
    gun.left -= 1;
    gun.rest = gun.left > 0 ? ROUND_GAP : PAUSE;
    if (gun.left <= 0) gun.left = ROUNDS_PER_BURST;
  }

  private build(part: FortressPart, index: number): TowerGun {
    const { x, z, h } = part.plan;
    const mount = new THREE.Group();
    mount.position.set(x, heightAt(x, z) + h - 0.2, z);
    const cradle = new THREE.Group();
    cradle.position.set(0, 1.35, 0);
    mount.add(cradle);
    const add = (
      to: THREE.Object3D,
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      at: readonly [number, number, number],
    ) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...at);
      mesh.castShadow = mesh.receiveShadow = true;
      this.geometries.push(geometry);
      to.add(mesh);
      return mesh;
    };
    add(mount, new THREE.CylinderGeometry(1.05, 1.25, 0.42, 20), this.dark, [0, 0.2, 0]);
    add(mount, new THREE.BoxGeometry(0.26, 1.1, 0.9), this.steel, [-0.92, 0.95, 0]);
    add(mount, new THREE.BoxGeometry(0.26, 1.1, 0.9), this.steel, [0.92, 0.95, 0]);
    add(mount, new THREE.BoxGeometry(2.1, 0.3, 1.5), this.steel, [0, 0.52, 0.3]);
    add(cradle, new THREE.BoxGeometry(1.5, 0.62, 1.7), this.steel, [0, 0, 0.35]);
    add(cradle, new THREE.BoxGeometry(2.5, 1.3, 0.12), this.steel, [0, 0.16, -0.62]);
    add(cradle, new THREE.BoxGeometry(0.5, 0.5, 0.9), this.dark, [0, 0.42, 0.75]);
    const muzzles = [-0.44, 0.44].map((side) => {
      const barrel = new THREE.CylinderGeometry(0.06, 0.09, 2.7, 10).rotateX(Math.PI / 2);
      add(cradle, barrel, this.dark, [side, 0, -1.9]);
      const brake = new THREE.CylinderGeometry(0.11, 0.11, 0.34, 10).rotateX(Math.PI / 2);
      add(cradle, brake, this.dark, [side, 0, -3.2]);
      const tip = new THREE.Object3D();
      tip.position.set(side, 0, -3.45);
      cradle.add(tip);
      return tip;
    });
    this.group.add(mount);
    return {
      ...{ part, mount, cradle, muzzles, target: null, yaw: 0, pitch: PARKED_PITCH },
      ...{ rest: 1, left: ROUNDS_PER_BURST, beat: index, scan: index * 0.35 },
    };
  }
}
