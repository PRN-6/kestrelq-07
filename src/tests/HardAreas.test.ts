// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { LEGION_CATALOG } from '@/game/entities/enemies/LegionCatalog';
import { LEGION_DEPLOYMENTS, resolveCombatSector } from '@/game/entities/enemies/LegionDeployment';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EngagementSystem } from '@/game/systems/combat/EngagementSystem';
import type { CombatHitInfo } from '@/types/engine';
import { parseKestrel } from './parseKestrel';
import { DISTRICTS } from '@/game/world/Frontier';

const DT = 1 / 60;

describe('Hard-level area deployments & threat scaling', () => {
  it('populates distinct outer areas with hard-tier garrisons and unique IDs', () => {
    const ids = new Set(LEGION_DEPLOYMENTS.map((d) => d.cfg.instanceId));
    expect(ids.size).toBe(LEGION_DEPLOYMENTS.length);
    expect(LEGION_DEPLOYMENTS.length).toBeGreaterThanOrEqual(24);

    const hardAreas = new Set(
      LEGION_DEPLOYMENTS.filter((d) => d.threat === 'hard').map((d) => d.area),
    );
    expect(hardAreas).toEqual(
      new Set([
        'Northern Works',
        'Western Crossing',
        'Eastern Silos',
        'Ring Road Checkpoints',
        'Upland Mills',
        ...DISTRICTS.map((p) => p.name),
      ]),
    );
    expect(LEGION_DEPLOYMENTS.some((d) => d.threat === 'standard')).toBe(true);

    const mockUnits = LEGION_DEPLOYMENTS.map((d) => ({
      area: d.area,
      threat: d.threat,
      isDestroyed: false,
      object3D: { position: { x: d.cfg.spawn.x, y: 0, z: d.cfg.spawn.z } },
    }));

    expect(resolveCombatSector({ x: 0, y: 0, z: -20 }, mockUnits)).toEqual({
      area: 'Central Crossing',
      threat: 'standard',
      remaining: 7,
      total: 7,
    });
    expect(resolveCombatSector({ x: -24, y: 0, z: -78 }, mockUnits)).toEqual({
      area: 'Northern Works',
      threat: 'hard',
      remaining: 4,
      total: 4,
    });
    expect(resolveCombatSector({ x: 420, y: 0, z: 398 }, mockUnits)).toEqual({
      area: 'Upland Mills',
      threat: 'hard',
      remaining: 5,
      total: 5,
    });
    expect(resolveCombatSector({ x: 320, y: 0, z: -320 }, mockUnits)).toBeNull();
    for (const { name, x, z } of DISTRICTS) {
      const here = { x, y: 0, z };
      const guards = mockUnits.filter((u) => u.area === name);
      expect(resolveCombatSector(here, mockUnits)).toEqual({
        area: name,
        threat: 'hard',
        remaining: 2,
        total: 2,
      });
      for (const guard of guards) guard.isDestroyed = true;
      expect(resolveCombatSector(here, mockUnits)?.remaining).toBe(0);
    }
  });

  it('scales hard-level armor, sensor range, pulse speed, damage, finish, and patrol speed', async () => {
    const physics = await PhysicsWorld.create();
    physics.createStaticGround(180, 180, 2, 0);
    const scene = new THREE.Scene();
    const artillery = new ArtillerySystem(scene, physics);
    const hits: CombatHitInfo[] = [];
    const damageTaken: number[] = [];
    const engagement = new EngagementSystem(
      scene,
      physics,
      artillery.effects,
      new THREE.Vector3(0, 1, 0),
      {
        onHit: (hit) => hits.push(hit),
        onIncomingImpact: (_at, amount) => {
          if (amount > 0) damageTaken.push(amount);
        },
      },
    );

    const spec = LEGION_CATALOG.ameise;
    const gltf = await parseKestrel(spec.url);
    const player = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 20 }).rigidBody;
    player.setGravityScale(0, true);

    const hardUnit = new EnemyUnit(
      scene,
      physics,
      gltf.scene.clone(),
      {
        instanceId: 'hard-ameise-test',
        spec,
        threat: 'hard',
        area: 'Northern Works',
        spawn: { x: 0, y: 0, z: 0 },
        initialYawRad: 0,
        patrolPoints: [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: -24 },
        ],
      },
      () => player.translation(),
    );
    const stdUnit = new EnemyUnit(
      scene,
      physics,
      gltf.scene.clone(),
      {
        instanceId: 'std-ameise-test',
        spec,
        threat: 'standard',
        area: 'Central Crossing',
        spawn: { x: -16, y: 0, z: 0 },
        initialYawRad: 0,
        patrolPoints: [
          { x: -16, y: 0, z: 0 },
          { x: -16, y: 0, z: -24 },
        ],
      },
      () => player.translation(),
    );
    engagement.register(hardUnit);
    physics.step(DT);

    // Elite shader flag, faster awareness & harder hits, plus 1.5x armor integrity (240 vs 160).
    expect(hardUnit.finish.uniforms.uElite.value).toBe(1);
    expect(stdUnit.finish.uniforms.uElite.value).toBe(0);
    expect(hardUnit.awareness.profile.sight).toBeGreaterThan(stdUnit.awareness.profile.sight);
    expect(hardUnit.awareness.profile.windup).toBeLessThan(stdUnit.awareness.profile.windup);
    expect(hardUnit.awareness.profile.recovery).toBeLessThan(stdUnit.awareness.profile.recovery);
    expect(hardUnit.awareness.profile.damage).toBe(6);
    expect(hardUnit.awareness.pulseSpeed).toBeGreaterThan(stdUnit.awareness.pulseSpeed);

    // At 20m behind the unit, hard proximity (22m) senses the player while standard (15m) does not.
    hardUnit.fixedUpdate(DT);
    stdUnit.fixedUpdate(DT);
    expect(hardUnit.awarenessState).not.toBe('patrol');
    expect(stdUnit.awarenessState).toBe('patrol');

    // Hard patrol speed outpaces standard patrol speed along identical routes when unalerted.
    hardUnit.resetToSpawn();
    stdUnit.resetToSpawn();
    player.setTranslation({ x: 0, y: 1.48, z: 200 }, true);
    for (let f = 0; f < 45; f++) {
      hardUnit.fixedUpdate(DT);
      stdUnit.fixedUpdate(DT);
      physics.step(DT);
    }
    expect(hardUnit.rigidBody.translation().z).toBeLessThan(
      stdUnit.rigidBody.translation().z - 0.5,
    );

    // Expire 5s spawn shield, place player in front, and verify hard pulse deals 6 damage.
    hardUnit.resetToSpawn();
    for (let f = 0; f < 320; f++) {
      engagement.fixedUpdate(DT);
      physics.step(DT);
    }
    player.setTranslation({ x: 0, y: 1.48, z: -25 }, true);
    for (let f = 0; f < 160; f++) {
      hardUnit.fixedUpdate(DT);
      engagement.fixedUpdate(DT);
      physics.step(DT);
    }
    expect(damageTaken[0]).toBe(6);

    // Hard ameise survives 2 direct hits (200 < 240) and falls on the 3rd.
    const push = new THREE.Vector3(0, 0, -1);
    expect(hardUnit.takeDamage(100, push)).toBe(false);
    expect(hardUnit.integrityRatio).toBeCloseTo(140 / 240, 3);
    expect(hardUnit.takeDamage(100, push)).toBe(false);
    expect(hardUnit.isDestroyed).toBe(false);
    expect(hardUnit.takeDamage(100, push)).toBe(true);
    expect(hardUnit.isDestroyed).toBe(true);

    // Impact info includes hard threat & area.
    hardUnit.resetToSpawn();
    engagement.resolveImpact({
      point: new THREE.Vector3(0, spec.chassisRideHeight, 0),
      normal: new THREE.Vector3(0, 1, 0),
      direction: new THREE.Vector3(0, 0, -1),
      hitDynamic: true,
      bodyHandle: hardUnit.rigidBody.handle,
    });
    expect(hits.at(-1)).toMatchObject({
      threat: 'hard',
      area: 'Northern Works',
      destroyed: false,
    });

    hardUnit.dispose();
    stdUnit.dispose();
    engagement.dispose();
    artillery.dispose();
    physics.dispose();
  }, 30000);
});
