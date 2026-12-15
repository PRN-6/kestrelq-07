// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { KestrelModels, KestrelRig, KESTREL_URLS } from '@/game/entities/mech/KestrelRig';
import { MINIGUN_LIMITS } from '@/game/entities/mech/MinigunRig';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { MechEffects } from '@/game/systems/animation/MechEffects';
import {
  BulletStream,
  MinigunDrive,
  ROUNDS_PER_SECOND,
  type BulletImpact,
} from '@/game/systems/combat/Minigun';
import { parseKestrel } from './parseKestrel';

const dt = 1 / 60;

describe('Nose minigun', () => {
  it('spins up before firing, keeps its rate, seizes when hot and recovers', () => {
    const drive = new MinigunDrive();
    const capacity = drive.burstRemaining;
    expect(capacity).toBeGreaterThan(0);
    let overheats = 0;
    drive.onOverheat = () => overheats++;
    expect(drive.step(dt, true)).toBe(0);
    expect(drive.firing).toBe(false);
    for (let i = 0; i < 30; i++) drive.step(dt, true);
    expect(drive.firing).toBe(true);

    let rounds = 0;
    for (let i = 0; i < 120; i++) rounds += drive.step(dt, true);
    expect(rounds).toBeGreaterThanOrEqual(ROUNDS_PER_SECOND * 2 - 1);
    expect(rounds).toBeLessThanOrEqual(ROUNDS_PER_SECOND * 2 + 1);
    expect(drive.burstRemaining).toBe(capacity - drive.roundsFired);

    for (let i = 0; i < 360 && !drive.overheated; i++) drive.step(dt, true);
    expect(overheats).toBe(1);
    expect(drive.overheated).toBe(true);
    expect(drive.burstRemaining).toBe(0);
    expect(drive.step(dt, true)).toBe(0);
    for (let i = 0; i < 60; i++) drive.step(dt, false);
    expect(drive.burstRemaining).toBe(0);

    for (let i = 0; i < 240; i++) drive.step(dt, false);
    expect(drive.overheated).toBe(false);
    expect(drive.spin).toBe(0);
    expect(drive.heat).toBe(0);
    expect(drive.burstRemaining).toBe(capacity);
  });

  it('sits under the nose on every detail level and points where it is told', async () => {
    const { scene } = await parseKestrel(KESTREL_URLS[0]!);
    const models = new KestrelModels([new KestrelRig(scene), new KestrelRig(scene.clone())]);
    models.object.updateMatrixWorld(true);
    const gun = models.minigun;
    for (const lod of [0, 1]) {
      models.select(lod);
      gun.traverse = gun.elevation = 0;
      gun.pose(lod, 0, 0, dt);
      const at = gun.aim.muzzle;
      expect(at.z).toBeLessThan(-2.2);
      expect(at.y).toBeGreaterThan(0.25);
      expect(at.y).toBeLessThan(0.9);
      const target = new THREE.Vector3(9, 4, -24);
      let error = 1;
      for (let i = 0; i < 90; i++) error = gun.aimAt(target, lod, dt);
      gun.pose(lod, 0, 0, dt);
      expect(error).toBeLessThan(0.01);
      const ideal = target.clone().sub(gun.aim.muzzle).normalize();
      expect(gun.aim.direction.angleTo(ideal)).toBeLessThan(0.03);
      // It cannot shoot through its own hull.
      for (let i = 0; i < 90; i++) error = gun.aimAt(new THREE.Vector3(0, 1, 30), lod, dt);
      expect(error).toBeGreaterThan(1);
      expect(Math.abs(gun.traverse)).toBeLessThanOrEqual(MINIGUN_LIMITS.traverse + 0.01);
    }
    // A copy for the hangar carries exactly one gun of its own.
    const copy = models.duplicate();
    let yokes = 0;
    copy.levels[0]!.root.traverse((node) => (yokes += node.name === 'Minigun_Yoke' ? 1 : 0));
    expect(yokes).toBe(1);
  });

  it('sweeps its bullets, so a thin target cannot be skipped', async () => {
    const physics = await PhysicsWorld.create();
    const plate = physics.createBoxBody({
      position: { x: 0, y: 1, z: -61 },
      halfExtents: { x: 3, y: 1, z: 0.03 },
      dynamic: false,
    });
    physics.step(dt);
    const group = new THREE.Group();
    const effects = new MechEffects(group, undefined, () => 0);
    const stream = new BulletStream(group, physics, effects);
    const impacts: BulletImpact[] = [];
    stream.onImpact = (impact) => impacts.push(impact);
    const aim = {
      muzzle: new THREE.Vector3(0, 1, 0),
      direction: new THREE.Vector3(0, 0, -1),
      right: new THREE.Vector3(1, 0, 0),
    };
    for (let i = 0; i < 10; i++) stream.fire(aim, i, 0.01, 2);
    expect(stream.inFlight).toBe(10);
    for (let i = 0; i < 12; i++) stream.fixedUpdate(dt);
    expect(impacts).toHaveLength(10);
    for (const hit of impacts) {
      expect(hit.bodyHandle).toBe(plate.rigidBody.handle);
      expect(hit.pilot).toBe(2);
      expect(hit.point.z).toBeCloseTo(-60.97, 1);
      expect(hit.direction.length()).toBeCloseTo(1, 5);
    }
    // Rounds that hit nothing disappear on their own.
    aim.direction.set(0, 1, 0);
    stream.fire(aim, 0, 0, undefined);
    for (let i = 0; i < 60; i++) stream.fixedUpdate(dt);
    expect(stream.inFlight).toBe(0);
    expect(impacts).toHaveLength(10);
    stream.dispose();
    effects.dispose();
    physics.dispose();
    expect(group.children).toHaveLength(0);
  });
});
