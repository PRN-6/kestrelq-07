import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import {
  LEGION_CATALOG,
  LEGION_UNIT_IDS,
  type LegionUnitId,
} from '@/game/entities/enemies/LegionCatalog';
import { LegionRig } from '@/game/entities/enemies/LegionRig';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { LegionLocomotionSystem } from '@/game/systems/locomotion/LegionLocomotionSystem';
import { parseKestrel } from './parseKestrel';

const worldPos = (obj: THREE.Object3D) => obj.getWorldPosition(new THREE.Vector3());
const worldBounds = (obj: THREE.Object3D) => new THREE.Box3().setFromObject(obj, true);

describe('Legion enemy GLB contracts & multi-leg articulation', () => {
  describe.each(LEGION_UNIT_IDS)('Legion unit %s', (unitId: LegionUnitId) => {
    const spec = LEGION_CATALOG[unitId];
    let rig: LegionRig;

    beforeAll(async () => {
      const gltf = await parseKestrel(spec.url);
      rig = new LegionRig(gltf.scene);
    }, 30000);

    it('loads expected leg hierarchy, alternating gait groups, and neutral deck contact', () => {
      expect(rig.links).toHaveLength(spec.legCount);
      expect(rig.triangles).toBeGreaterThan(2000);

      rig.applyNeutral();

      let group0 = 0;
      let group1 = 0;
      for (const link of rig.links) {
        if (link.gaitGroup === 0) group0 += 1;
        else group1 += 1;

        const minY = worldBounds(link.shoe).min.y;
        expect(Math.abs(minY), `${unitId}:${link.id} sole Y`).toBeLessThan(0.03);

        if (link.sleeve && link.rod) {
          const delta = worldPos(link.rod).sub(worldPos(link.sleeve)).normalize();
          const sleeveDir = new THREE.Vector3(0, 0, -1).applyQuaternion(
            link.sleeve.getWorldQuaternion(new THREE.Quaternion()),
          );
          const rodDir = new THREE.Vector3(0, 0, -1).applyQuaternion(
            link.rod.getWorldQuaternion(new THREE.Quaternion()),
          );
          expect(sleeveDir.dot(delta)).toBeCloseTo(1, 4);
          expect(rodDir.dot(delta)).toBeCloseTo(-1, 4);
        }
      }

      expect(group0).toBe(spec.legCount / 2);
      expect(group1).toBe(spec.legCount / 2);
      expect(rig.restChassisHeight).toBeCloseTo(spec.chassisRideHeight, 2);
      if (unitId === 'dinosauria') {
        const size = worldBounds(rig.root).getSize(new THREE.Vector3());
        expect(size.y).toBeGreaterThan(7);
        expect(size.z).toBeGreaterThan(10);
      }
    });

    it('clamps turret yaw and pitch angles cleanly', () => {
      rig.setTurret(500, 90);
      if (rig.turretYaw) {
        expect(THREE.MathUtils.radToDeg(rig.turretYaw.rotation.y)).toBeCloseTo(180, 3);
      }
      if (rig.turretPitch) {
        expect(THREE.MathUtils.radToDeg(rig.turretPitch.rotation.x)).toBeCloseTo(28, 3);
      }

      rig.setTurret(-500, -90);
      if (rig.turretYaw) {
        expect(THREE.MathUtils.radToDeg(rig.turretYaw.rotation.y)).toBeCloseTo(-180, 3);
      }
      if (rig.turretPitch) {
        expect(THREE.MathUtils.radToDeg(rig.turretPitch.rotation.x)).toBeCloseTo(-10, 3);
      }
    });
  });
});

describe('LegionLocomotionSystem multi-gait walking & coaxial hydraulics', () => {
  const gaitSamples: readonly LegionUnitId[] = ['ameise', 'mine', 'lowe', 'dinosauria', 'skorpion'];

  it.each(gaitSamples)(
    'drives alternating gait steps and maintains piston alignment on %s',
    async (unitId) => {
      const spec = LEGION_CATALOG[unitId];
      const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
      physics.createStaticGround(60, 60, 2, 0);

      const gltf = await parseKestrel(spec.url);
      const rig = new LegionRig(gltf.scene);
      const locomotion = new LegionLocomotionSystem(physics);

      const rootPos = new THREE.Vector3(0, 0, 0);
      let yaw = 0;
      const dt = 1 / 60;
      const speed = spec.patrolSpeedMps;

      rig.root.position.copy(rootPos);
      rig.root.rotation.y = yaw;
      rig.applyNeutral();
      locomotion.reset(rig, rootPos, yaw);

      let sawStepping = false;
      let maxSimultaneousSwings = 0;

      for (let i = 0; i < 90; i += 1) {
        const yawRate = 0.25;
        yaw += yawRate * dt;
        const vx = -Math.sin(yaw) * speed;
        const vz = -Math.cos(yaw) * speed;
        rootPos.x += vx * dt;
        rootPos.z += vz * dt;

        rig.root.position.copy(rootPos);
        rig.root.rotation.y = yaw;
        rig.root.updateMatrixWorld(true);

        locomotion.update(rig, {
          dt,
          rootPosition: rootPos,
          yawRad: yaw,
          velocityX: vx,
          velocityZ: vz,
          yawRateRadPerSec: yawRate,
          terrainPitchDeg: 0,
          terrainRollDeg: 0,
        });

        const stepping = locomotion.getSteppingLegsCount();
        if (stepping > 0) sawStepping = true;
        maxSimultaneousSwings = Math.max(maxSimultaneousSwings, stepping);

        for (const link of rig.links) {
          const footPos = worldPos(link.foot);
          expect(Number.isFinite(footPos.x)).toBe(true);
          expect(Number.isFinite(footPos.y)).toBe(true);
          expect(Number.isFinite(footPos.z)).toBe(true);

          if (link.sleeve && link.rod) {
            const delta = worldPos(link.rod).sub(worldPos(link.sleeve)).normalize();
            const sleeveDir = new THREE.Vector3(0, 0, -1).applyQuaternion(
              link.sleeve.getWorldQuaternion(new THREE.Quaternion()),
            );
            const rodDir = new THREE.Vector3(0, 0, -1).applyQuaternion(
              link.rod.getWorldQuaternion(new THREE.Quaternion()),
            );
            expect(sleeveDir.dot(delta)).toBeCloseTo(1, 4);
            expect(rodDir.dot(delta)).toBeCloseTo(-1, 4);
          }
        }
      }

      expect(sawStepping).toBe(true);
      // Alternating group constraint prevents all legs from leaving ground simultaneously.
      expect(maxSimultaneousSwings).toBeLessThanOrEqual(spec.legCount / 2);

      physics.dispose();
    },
    30000,
  );
});

describe('EnemyUnit patrol, turret tracking & lifecycle', () => {
  it('spawns onto terrain physics, walks patrol route, tracks player, and cleans up on dispose', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(60, 60, 2, 0);
    const scene = new THREE.Scene();

    const spec = LEGION_CATALOG.ameise;
    const gltf = await parseKestrel(spec.url);
    const bodiesBefore = physics.bodyCount;

    const unit = new EnemyUnit(
      scene,
      physics,
      gltf.scene,
      {
        instanceId: 'test-ameise-1',
        spec,
        spawn: { x: 0, y: 0, z: -8 },
        initialYawRad: 0,
        patrolPoints: [
          { x: 0, y: 0, z: -8 },
          { x: 0, y: 0, z: -22 },
        ],
      },
      () => ({ x: 14, y: 1.4, z: -12 }),
    );

    expect(physics.bodyCount).toBe(bodiesBefore + 1);
    expect(unit.object3D.parent).toBe(scene);

    const startZ = unit.object3D.position.z;
    const dt = 1 / 60;
    for (let i = 0; i < 90; i += 1) {
      unit.fixedUpdate(dt);
      physics.step(dt);
      unit.update(dt, 1);
    }

    expect(unit.object3D.position.z).toBeLessThan(startZ - 2.0);
    expect(Math.abs(unit.object3D.position.y)).toBeLessThan(0.15);
    expect(unit.rig.turretYaw).not.toBeNull();
    expect(Math.abs(unit.rig.turretYaw!.rotation.y)).toBeGreaterThan(0.15);

    unit.dispose();
    expect(physics.bodyCount).toBe(bodiesBefore);
    expect(unit.object3D.parent).toBeNull();

    physics.dispose();
  }, 30000);
});
