import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import {
  LEGION_CATALOG,
  LEGION_UNIT_IDS,
  type LegionUnitId,
} from '@/game/entities/enemies/LegionCatalog';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EngagementSystem, SHELL_DIRECT_DAMAGE } from '@/game/systems/combat/EngagementSystem';
import type { CombatHitInfo, CombatStatusInfo } from '@/types/engine';
import { parseKestrel } from './parseKestrel';

const DT = 1 / 60;

async function battlefield(unitId: LegionUnitId, patrol = false) {
  const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
  physics.createStaticGround(120, 120, 2, 0);
  const scene = new THREE.Scene();
  const artillery = new ArtillerySystem(scene, physics);
  const hits: CombatHitInfo[] = [];
  const statuses: CombatStatusInfo[] = [];
  let crashes = 0;
  const engagement = new EngagementSystem(
    scene,
    physics,
    artillery.effects,
    new THREE.Vector3(0.4, 0.5, -0.7),
    {
      onHit: (hit) => hits.push(hit),
      onStatus: (status) => statuses.push(status),
      onCrash: () => crashes++,
    },
  );
  artillery.onImpact = (impact) => engagement.resolveImpact(impact);
  const spec = LEGION_CATALOG[unitId];
  const unit = new EnemyUnit(
    scene,
    physics,
    (await parseKestrel(spec.url)).scene,
    {
      instanceId: `test-${unitId}`,
      spec,
      spawn: { x: 0, y: 0, z: -20 },
      patrolPoints: patrol
        ? [
            { x: 0, y: 0, z: -20 },
            { x: 8, y: 0, z: -20 },
          ]
        : undefined,
    },
    () => ({ x: 0, y: 1, z: 0 }),
  );
  engagement.register(unit);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) {
      artillery.fixedUpdate(DT);
      unit.fixedUpdate(DT);
      physics.step(DT);
      unit.update(DT, 1);
      engagement.update(DT);
    }
  };
  const shoot = () => {
    const target = unit.object3D.position;
    const muzzle = new THREE.Vector3(target.x, spec.chassisRideHeight + 0.15, target.z + 12);
    expect(artillery.fire(muzzle, new THREE.Vector3(0, 0, -1))).toBe(true);
    run(1);
  };
  const dispose = () => {
    unit.dispose();
    engagement.dispose();
    artillery.dispose();
    physics.dispose();
  };
  return {
    ...{ physics, scene, engagement, unit, spec, hits, statuses, run, shoot, dispose },
    crashes: () => crashes,
  };
}

describe('attacking the machines', () => {
  it('takes several shells, then falls where it stands and keeps smoking', async () => {
    const field = await battlefield('ameise', true);
    const { unit, hits, run, shoot, spec, statuses, engagement, scene } = field;
    run(0.5);

    shoot();
    expect(hits.at(-1)).toMatchObject({ direct: true, destroyed: false, damage: 100 });
    expect(unit.integrityRatio).toBeCloseTo(1 - SHELL_DIRECT_DAMAGE / spec.integrity, 3);
    expect(unit.active).toBe(true);

    shoot();
    expect(hits.at(-1)!.destroyed).toBe(true);
    expect(unit.isDestroyed).toBe(true);
    expect(unit.active).toBe(false);
    expect(statuses.at(-1)).toEqual({ hostilesRemaining: 0, hostilesTotal: 1 });

    const fell = unit.object3D.position.clone();
    run(8);
    expect(unit.object3D.parent).toBe(scene);
    expect(unit.object3D.position.distanceTo(fell)).toBeLessThan(0.01);
    expect(unit.finish.uniforms.uPower.value).toBe(0);
    expect(unit.finish.uniforms.uChar.value).toBeGreaterThan(0.9);
    expect(field.crashes()).toBe(1);
    expect(engagement.debris.count).toBeGreaterThan(6);

    // Minutes later the wreck is still there and still smoking.
    run(60);
    expect(engagement.smoke.livePuffs).toBeGreaterThan(8);
    expect(unit.object3D.position.distanceTo(fell)).toBeLessThan(0.01);
    field.dispose();
  }, 60000);

  it.each(LEGION_UNIT_IDS)(
    '%s lies on the ground once destroyed',
    async (unitId) => {
      const field = await battlefield(unitId);
      const { unit, spec, run } = field;
      run(0.3);
      const standing = unit.getCorePosition(new THREE.Vector3()).y;
      expect(unit.takeDamage(spec.integrity, new THREE.Vector3(0.5, 0, -0.8).normalize())).toBe(
        true,
      );
      expect(unit.takeDamage(50, new THREE.Vector3(0, 0, -1))).toBe(false);
      run(5);
      const lying = unit.getCorePosition(new THREE.Vector3()).y;
      expect(lying).toBeLessThan(standing - 0.55);

      // Jaw tips and spikes dig in. The hull neither hovers nor sinks away.
      const hull = unit.object3D.getObjectByName('Hull_Main')!;
      const belly = new THREE.Box3().setFromObject(hull, true).min.y;
      expect(belly).toBeLessThan(0.01);
      expect(belly).toBeGreaterThan(unitId === 'mine' ? -0.5 : -0.3);
      const muzzle = unit.rig.muzzleAnchor!.getWorldPosition(new THREE.Vector3());
      expect(muzzle.y).toBeGreaterThan(0);
      unit.object3D.traverse((node) => {
        const { x, y, z } = node.getWorldPosition(new THREE.Vector3());
        expect(Number.isFinite(x + y + z)).toBe(true);
      });
      field.dispose();
    },
    60000,
  );

  it('hurts nearby machines less than the one it strikes', async () => {
    const field = await battlefield('lowe');
    const { unit, hits, engagement, run } = field;
    run(0.2);
    engagement.resolveImpact({
      point: new THREE.Vector3(3.4, 0, -20),
      normal: new THREE.Vector3(0, 1, 0),
      direction: new THREE.Vector3(0, -0.2, -1).normalize(),
      hitDynamic: false,
      bodyHandle: null,
    });
    expect(hits.at(-1)!.direct).toBe(false);
    expect(hits.at(-1)!.damage).toBeGreaterThan(6);
    expect(hits.at(-1)!.damage).toBeLessThan(SHELL_DIRECT_DAMAGE);
    const ratio = unit.integrityRatio;
    engagement.resolveImpact({
      point: new THREE.Vector3(30, 0, -20),
      normal: new THREE.Vector3(0, 1, 0),
      direction: new THREE.Vector3(0, -0.2, -1).normalize(),
      hitDynamic: false,
      bodyHandle: null,
    });
    expect(unit.integrityRatio).toBe(ratio);
    field.dispose();
  }, 30000);

  it('restores a destroyed machine completely on reset', async () => {
    const field = await battlefield('grauwolf', true);
    const { unit, engagement, run, physics, spec } = field;
    run(0.4);
    unit.takeDamage(spec.integrity, new THREE.Vector3(1, 0, 0));
    run(3);
    const bodies = physics.bodyCount;

    unit.resetToSpawn();
    engagement.reset();
    expect(unit.integrityRatio).toBe(1);
    expect(unit.active).toBe(true);
    expect(unit.finish.uniforms.uChar.value).toBe(0);
    expect(engagement.smoke.livePuffs).toBe(0);
    expect(engagement.debris.count).toBe(0);
    expect(engagement.status).toEqual({ hostilesRemaining: 1, hostilesTotal: 1 });
    expect(physics.bodyCount).toBe(bodies);

    const start = unit.object3D.position.clone();
    run(1.5);
    expect(unit.object3D.position.distanceTo(start)).toBeGreaterThan(1.5);
    expect(unit.getCorePosition(new THREE.Vector3()).y).toBeGreaterThan(
      spec.chassisRideHeight - 0.15,
    );
    field.dispose();
  }, 60000);
});
