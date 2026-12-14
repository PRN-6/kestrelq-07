// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { KestrelRig, M1A4_URLS, KESTREL_URLS } from '@/game/entities/mech/KestrelRig';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { QuadrupedLocomotionSystem } from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import { ProxyMovementSystem } from '@/game/systems/movement/ProxyMovementSystem';
import { MechEffects } from '@/game/systems/animation/MechEffects';
import { parseKestrel } from './parseKestrel';

describe('Mech movement and presentation', () => {
  it.each([30, 60, 120])(
    'holds the Q-07 treads fixed between alternating steps at %i FPS',
    async (fps) => {
      const rig = new KestrelRig((await parseKestrel(KESTREL_URLS[0]!)).scene);
      const world = await PhysicsWorld.create();
      world.createStaticGround(150, 150);
      world.step(1 / 60);
      const root = rig.root.position;
      const gait = new QuadrupedLocomotionSystem(world);
      gait.reset(rig, root, 0);
      const standing = {
        dt: 1 / fps,
        rootPosition: root,
        chassisYawRad: 0,
        velocityX: 0,
        velocityZ: 0,
        yawRateRadPerSec: 0,
        grounded: true,
        boosting: false,
        suspensionCompressionMeters: 0,
        terrainPitchDeg: 0,
        terrainRollDeg: 0,
        forwardAccel: 0,
        lateralTurnAccel: 0,
        landingImpactIntensity: 0,
      };
      for (const running of [false, true]) {
        const speed = running ? 17.5 : 9.2;
        const lifts: string[] = [];
        const feet = rig.links.map(() => ({
          planted: false,
          point: new THREE.Vector3(),
          orientation: new THREE.Quaternion(),
        }));
        let contacts = 0,
          drift = 0,
          twist = 0;
        gait.onStepLift = ({ leg }) => lifts.push(leg);
        for (let frame = 0; frame < fps * 2; frame++) {
          root.z -= speed / fps;
          gait.update(rig, {
            ...standing,
            boosting: running,
            velocityZ: -speed,
            suspensionCompressionMeters: running ? -0.17 : 0,
          });
          if (frame < fps / 2) continue;
          for (const [i, { leg, soleOffset }] of rig.links.entries()) {
            const foot = feet[i]!;
            const grounded = gait.getFootWorldPosition(leg.id).y < 1e-5;
            if (grounded) {
              // Check the solved mesh, not just the planner's contact point.
              const point = leg.foot.localToWorld(new THREE.Vector3(0, -soleOffset, 0));
              const orientation = leg.foot.getWorldQuaternion(new THREE.Quaternion());
              if (foot.planted) {
                contacts++;
                drift = Math.max(drift, point.distanceTo(foot.point));
                twist = Math.max(twist, orientation.angleTo(foot.orientation));
              } else {
                foot.point.copy(point);
                foot.orientation.copy(orientation);
              }
            }
            foot.planted = grounded;
          }
        }
        expect(contacts).toBeGreaterThan(10);
        expect(drift).toBeLessThan(0.02);
        expect(twist).toBeLessThan(0.01);
        const pairs = ['FLRR', 'FRRL'];
        expect(lifts.length).toBeGreaterThan(20);
        for (let i = 0; i < lifts.length; i += 2) {
          const pair = lifts.slice(i, i + 2).join('');
          expect(pairs).toContain(pair);
          if (i) expect(pair).not.toBe(lifts.slice(i - 2, i).join(''));
        }
      }
      for (let i = 0; i < fps * 2; i++) gait.update(rig, standing);
      expect(gait.getSteppingLegsCount()).toBe(0);
      for (const { leg, restSoleLocal } of rig.links) {
        expect(gait.getFootWorldPosition(leg.id).sub(root).distanceTo(restSoleLocal)).toBeLessThan(
          0.06,
        );
      }
      world.dispose();
    },
  );
  it.each([M1A4_URLS[0]!, KESTREL_URLS[0]!])(
    'keeps soles above mud and holds a low stationary brace on %s',
    async (url) => {
      const rig = new KestrelRig((await parseKestrel(url)).scene);
      const world = await PhysicsWorld.create();
      world.createStaticGround(160, 160, 2, 0);
      world.step(1 / 60);
      const gait = new QuadrupedLocomotionSystem(world);
      const root = rig.root.position;
      gait.reset(rig, root, 0);
      const height = rig.handles.chassis.position.y;
      const stance = {
        rootPosition: root,
        dt: 1 / 60,
        grounded: true,
        chassisYawRad: 0,
        velocityX: 0,
        velocityZ: 0,
        yawRateRadPerSec: 0,
        boosting: false,
        suspensionCompressionMeters: 0,
        terrainPitchDeg: 0,
        terrainRollDeg: 0,
        forwardAccel: 0,
        lateralTurnAccel: 0,
        landingImpactIntensity: 0,
      };
      let low = 0,
        high = 0;
      for (let n = 0; n < 120; n++) {
        const run = n > 59;
        const speed = run ? 17.5 : 9.2;
        root.z -= speed / 60;
        gait.update(rig, {
          ...stance,
          velocityZ: -speed,
          boosting: run,
          suspensionCompressionMeters: run ? -0.17 : 0,
        });
        for (const link of rig.links) {
          const y = new THREE.Box3().setFromObject(link.sole, true).min.y;
          low = Math.min(low, y);
          if (Math.abs(gait.getFootWorldPosition(link.leg.id).y) < 0.005) high = Math.max(high, y);
        }
      }
      for (let i = 0; i < 80; i++) gait.update(rig, { ...stance, brace: true });
      const feet = rig.links.map((l) => new THREE.Box3().setFromObject(l.sole, true).min.y);

      expect(rig.handles.chassis.position.y).toBeLessThan(height - 0.15);
      expect(gait.getSteppingLegsCount()).toBe(0);
      expect(low).toBeGreaterThan(-0.055);
      expect(high).toBeLessThan(0.06);
      for (const y of feet) expect(Math.abs(y)).toBeLessThan(0.04);
      for (let i = 0; i < 60; i++) gait.update(rig, stance);
      expect(rig.handles.chassis.position.y).toBeCloseTo(height, 2);
      world.dispose();
    },
  );
  it('skids to a halt on four braced feet and slides back from its own recoil', async () => {
    const world = await PhysicsWorld.create();
    world.createStaticGround(200, 200);
    world.step(1 / 60);
    const rig = new KestrelRig((await parseKestrel(M1A4_URLS[0]!)).scene);
    const { rigidBody, collider } = world.createQuadrupedChassisBody({ x: 0, y: 1.34, z: 0 });
    const move = new ProxyMovementSystem(world);
    const gait = new QuadrupedLocomotionSystem(world, rigidBody);
    const root = rig.root.position;
    gait.reset(rig, root, 0);
    let scrapes = 0;
    gait.onFootSlide = () => scrapes++;
    const run = (seconds: number, moveY: number, boostHeld: boolean) => {
      let last = null as ReturnType<typeof move.step> | null;
      let peak = 0;
      for (let i = 0; i < seconds * 60; i++) {
        last = move.step(
          rigidBody,
          collider,
          { moveX: 0, moveY, boostHeld, jumpPressed: false, cameraYawRad: 0 },
          1 / 60,
        );
        world.step(1 / 60);
        const p = rigidBody.translation();
        root.set(p.x, last.supportGroundY, p.z);
        gait.update(rig, {
          ...{ dt: 1 / 60, rootPosition: root, chassisYawRad: 0, grounded: last.grounded },
          ...{ velocityX: last.velocityX, velocityZ: last.velocityZ, boosting: last.boosting },
          ...{ yawRateRadPerSec: 0, terrainPitchDeg: 0, terrainRollDeg: 0, skid: last.skid },
          ...{ forwardAccel: last.forwardAccel, lateralTurnAccel: last.lateralTurnAccel },
          ...{ suspensionCompressionMeters: p.y - 1.34, landingImpactIntensity: 0 },
        });
        if (last.skid > 0.25) expect(gait.getFootWorldPosition('FL').y).toBeLessThan(0.5);
        peak = Math.max(peak, last.skid);
      }
      return { speed: last!.planarSpeed, skid: peak };
    };
    expect(run(1.2, 1, true)).toMatchObject({ skid: 0 });
    const released = root.z;
    const stop = run(1.4, 0, false);
    expect(stop.skid).toBeGreaterThan(0.8);
    expect(stop.speed).toBeLessThan(0.3);
    // Far enough to read as a slide, short enough to stay in control.
    expect(released - root.z).toBeGreaterThan(2.5);
    expect(released - root.z).toBeLessThan(7);
    expect(scrapes).toBeGreaterThan(12);
    expect(gait.getSteppingLegsCount()).toBe(0);

    const before = root.z;
    move.applyRecoilImpulse(rigidBody, 0, 0, -1);
    const kick = run(1, 0, false);
    expect(kick.skid).toBeGreaterThan(0.3);
    expect(root.z - before).toBeGreaterThan(0.4);
    expect(root.z - before).toBeLessThan(1.4);
    world.dispose();
  });
  it('keeps a fast airborne fold synchronized with the chassis', async () => {
    const world = await PhysicsWorld.create();
    const rig = new KestrelRig((await parseKestrel(M1A4_URLS[0]!)).scene);
    const root = rig.root.position;
    const gait = new QuadrupedLocomotionSystem(world);
    gait.reset(rig, root, 0);
    for (let i = 0; i < 30; i++) {
      root.z -= 0.55;
      gait.update(rig, {
        rootPosition: root,
        dt: 1 / 30,
        grounded: false,
        chassisYawRad: 0,
        velocityX: 0,
        velocityZ: -16.5,
        yawRateRadPerSec: 0,
        boosting: true,
        suspensionCompressionMeters: 0,
        terrainPitchDeg: 0,
        terrainRollDeg: 0,
        forwardAccel: 0,
        lateralTurnAccel: 0,
        landingImpactIntensity: 0,
        jumpPhase: 'apex',
      });
    }
    const front = gait.getFootWorldPosition('FL'),
      back = gait.getFootWorldPosition('RL');
    expect((front.z + back.z) / 2 - root.z).toBeCloseTo(
      (rig.links[0]!.restSoleLocal.z + rig.links.find((l) => l.leg.id === 'RL')!.restSoleLocal.z) *
        0.42 +
        0.01,
      1,
    );
    world.dispose();
  });
  it('clears the flare before smoke and releases pooled effects', () => {
    const group = new THREE.Group(),
      fx = new MechEffects(group);
    const [smoke, shine] = group.children;
    const haze = group.getObjectByName('Gun smoke and blast dust');
    const p = new THREE.Vector3();
    fx.burst(p, new THREE.Vector3(0, 0, -1));
    expect(shine!.visible).toBe(true);
    fx.update(0.3);
    expect(shine!.visible).toBe(false);
    // Gun smoke hangs about long after the flash, then clears completely.
    expect(haze!.visible).toBe(true);
    fx.update(1);
    expect(haze!.visible).toBe(true);
    for (let i = 0; i < 20; i++) fx.update(1);
    expect(haze!.visible).toBe(false);
    fx.footfall(p, 0, 0, 0.88);
    expect(smoke!.visible).toBe(true);
    fx.reset();
    expect(smoke!.visible).toBe(false);
    fx.dispose();
    expect(group.children).toHaveLength(0);
  });
});
