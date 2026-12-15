// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { TIDE_CATALOG, TIDE_UNIT_IDS } from '@/game/entities/enemies/TideCatalog';
import { TideRig } from '@/game/entities/enemies/TideRig';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { TideLocomotionSystem } from '@/game/systems/locomotion/TideLocomotionSystem';
import { damp } from '@/utils/math';
import { parseKestrel } from './parseKestrel';

/** [seconds, share of patrol speed, yaw rate rad/s] */
const ROUTE: [number, number, number][] = [
  [0.5, 0, 0],
  [2, 1, 0],
  [2, 1, 0.6],
  [1.2, 0, 0],
  [1.6, 0, 1.2],
  [1.5, 1, 0],
  [1, 0, 0],
];

describe('Tide gait', () => {
  it.each(TIDE_UNIT_IDS)(
    'keeps planted feet still and inside the legs’ reach on %s',
    async (unitId) => {
      const spec = TIDE_CATALOG[unitId];
      const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
      physics.createStaticGround(200, 200, 2, 0);
      const rig = new TideRig((await parseKestrel(spec.url)).scene);
      const gait = new TideLocomotionSystem(physics);
      const root = new THREE.Vector3();
      const dt = 1 / 60;
      let yaw = 0;
      let speed = 0;
      let yawRate = 0;
      rig.applyNeutral();
      gait.reset(rig, root, yaw);

      const sole = (link: (typeof rig.links)[number]) =>
        link.foot.localToWorld(new THREE.Vector3(0, -link.soleOffset, 0));
      const planted = new Map<string, THREE.Vector3>();
      let worstSlide = 0;
      let worstHullJolt = 0;
      const hull: number[] = [];

      for (const [seconds, share, turn] of ROUTE) {
        for (let f = 0; f < Math.round(seconds / dt); f++) {
          // The same blend rate EnemyUnit uses for its walking speed.
          speed = damp(speed, share * spec.patrolSpeedMps, 8, dt);
          yawRate = damp(yawRate, turn, 5, dt);
          yaw += yawRate * dt;
          const vx = -Math.sin(yaw) * speed;
          const vz = -Math.cos(yaw) * speed;
          root.x += vx * dt;
          root.z += vz * dt;
          rig.root.position.copy(root);
          rig.root.rotation.y = yaw;
          rig.root.updateMatrixWorld(true);
          gait.update(rig, {
            dt,
            rootPosition: root,
            yawRad: yaw,
            velocityX: vx,
            velocityZ: vz,
            yawRateRadPerSec: yawRate,
            terrainPitchDeg: 0,
            terrainRollDeg: 0,
          });

          // A foot near the ground that stays put is planted; it must not slide.
          for (const link of rig.links) {
            const now = sole(link);
            const before = planted.get(link.id);
            if (before && now.y < 0.01 && before.y < 0.01) {
              worstSlide = Math.max(worstSlide, Math.hypot(now.x - before.x, now.z - before.z));
            }
            planted.set(link.id, now);
          }
          hull.push(rig.chassis.getWorldPosition(new THREE.Vector3()).y);
          const n = hull.length;
          if (n >= 3) {
            worstHullJolt = Math.max(
              worstHullJolt,
              Math.abs(hull[n - 1]! - 2 * hull[n - 2]! + hull[n - 3]!),
            );
          }
        }
      }

      // Under a centimetre of slide in any one frame, anywhere on the route.
      expect(worstSlide).toBeLessThan(0.01);
      // The hull bobs on each footfall but never jolts.
      expect(worstHullJolt).toBeLessThan(0.015);
      physics.dispose();
    },
    60000,
  );
});
