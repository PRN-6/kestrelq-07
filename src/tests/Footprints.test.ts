// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Footprints } from '@/game/world/terrain/Footprints';
import { roadX } from '@/game/world/terrain/Valley';
import { KestrelRig, KESTREL_URLS, M1A4_URLS } from '@/game/entities/mech/KestrelRig';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import {
  QuadrupedLocomotionSystem,
  type FootPlant,
} from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import { parseKestrel } from './parseKestrel';

const foot: FootPlant = {
  leg: 'FL',
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  length: 0.72,
  width: 0.42,
  pressure: 1,
};
function at(t: Footprints, x: number, z: number) {
  const n = t.map.image.width;
  const i = Math.floor((0.5 + (x - t.center.x) / 32) * n);
  const j = Math.floor((0.5 + (z - t.center.y) / 32) * n);
  const k = (j * n + i) * 4;
  return Array.from(t.pixels.slice(k, k + 4));
}
describe('Foot contacts and deformable ground', () => {
  it('raises a lip, rotates with the sole, crushes grass and keeps the stamp in world space', () => {
    const t = new Footprints();
    t.add(foot);
    expect(at(t, 0, 0.28)[0]).toBeGreaterThan(70);
    expect(at(t, 0.3, 0)[1]).toBeGreaterThan(65);
    expect(at(t, 0.19, 0.09)[3]).toBe(255);
    const sample = at(t, 0.15, 0.12);
    t.follow(30, 0);
    expect(at(t, 30, 0)).toEqual([0, 0, 0, 0]);
    t.follow(0, 0);
    expect(at(t, 0.15, 0.12)).toEqual(sample);
    t.reset();
    expect(t.count).toBe(0);
    expect(at(t, 0, 0)).toEqual([0, 0, 0, 0]);
    t.add({ ...foot, yaw: Math.PI / 2 });
    expect(at(t, 0.28, 0)[0]).toBeGreaterThan(70);
    t.dispose();
  });
  it('stains surviving asphalt without deforming it', () => {
    const t = new Footprints();
    const x = roadX(-70),
      z = -70;
    t.follow(x, z);
    t.add({ ...foot, x, z });
    const [depth, rim, stain] = at(t, x, z);
    expect(depth).toBe(0);
    expect(rim).toBe(0);
    expect(stain).toBeGreaterThan(60);
    t.dispose();
  });
  it.each([M1A4_URLS[0]!, KESTREL_URLS[0]!])(
    'stamps only new terrain contacts with %s',
    async (url) => {
      const { scene } = await parseKestrel(url);
      const rig = new KestrelRig(scene);
      const world = await PhysicsWorld.create();
      world.createStaticGround(80, 80, 1, 0);
      world.step(1 / 60);
      const gait = new QuadrupedLocomotionSystem(world);
      const plants: FootPlant[] = [];
      gait.onPlant = (p) => plants.push(p);
      const root = new THREE.Vector3();
      function tick(grounded: boolean, speed = 0) {
        root.z -= speed / 60;
        rig.root.position.copy(root);
        gait.update(rig, {
          rootPosition: root,
          dt: 1 / 60,
          grounded,
          boosting: false,
          velocityX: 0,
          velocityZ: -speed,
          chassisYawRad: 0,
          yawRateRadPerSec: 0,
          terrainPitchDeg: 0,
          terrainRollDeg: 0,
          forwardAccel: 0,
          lateralTurnAccel: 0,
          landingImpactIntensity: 0,
          suspensionCompressionMeters: 0,
        });
      }
      for (let i = 0; i < 30; i++) tick(true);
      expect(plants).toHaveLength(0);
      for (let i = 0; i < 90; i++) tick(true, 4);
      expect(new Set(plants.map((p) => p.leg)).size).toBe(4);
      expect(plants.every((p) => Math.abs(p.y) < 0.001 && p.width > 0 && p.length > 0)).toBe(true);
      plants.length = 0;
      for (let i = 0; i < 18; i++) tick(false, 3);
      expect(plants).toHaveLength(0);
      tick(true);
      expect(plants).toHaveLength(4);
      world.createBoxBody({
        dynamic: false,
        position: { x: 0, y: 0.19, z: root.z },
        halfExtents: { x: 6, y: 0.19, z: 6 },
      });
      world.step(1 / 60);
      plants.length = 0;
      tick(false);
      tick(true);
      expect(plants).toHaveLength(0);
      world.dispose();
    },
  );
});
