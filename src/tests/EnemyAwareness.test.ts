// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { LEGION_DEPLOYMENTS } from '@/game/entities/enemies/LegionDeployment';
import { LEGION_CATALOG, type LegionUnitId } from '@/game/entities/enemies/LegionCatalog';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EngagementSystem } from '@/game/systems/combat/EngagementSystem';
import { parseKestrel } from './parseKestrel';

const dt = 1 / 60;

async function encounter(id: LegionUnitId = 'ameise') {
  const scene = new THREE.Scene();
  const physics = await PhysicsWorld.create();
  physics.createStaticGround(180, 180, 2, 0);
  const artillery = new ArtillerySystem(scene, physics);
  let respawns = 0;
  const damage: number[] = [];
  const engagement = new EngagementSystem(
    scene,
    physics,
    artillery.effects,
    new THREE.Vector3(0, 1, 0),
    {
      onRespawn: () => respawns++,
      onIncomingImpact: (_at, amount) => damage.push(amount),
    },
  );
  const spec = LEGION_CATALOG[id];
  const player = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 45 }).rigidBody;
  player.setGravityScale(0, true);
  const place = (z: number, x = 0, y = 1.48) => {
    player.setTranslation({ x, y, z }, true);
    player.setLinvel({ x: 0, y: 0, z: 0 }, true);
    physics.step(dt);
  };
  const wall = (z: number) => {
    const obstacle = physics.createBoxBody({
      position: { x: 0, y: 3, z },
      halfExtents: { x: 6, y: 3, z: 0.5 },
      dynamic: false,
    });
    physics.step(dt);
    return obstacle.rigidBody;
  };
  const unit = new EnemyUnit(
    scene,
    physics,
    (await parseKestrel(spec.url)).scene,
    {
      instanceId: 'sentry',
      spec,
      spawn: { x: 0, y: 0, z: 0 },
      initialYawRad: 0,
    },
    () => player.translation(),
  );
  engagement.register(unit);
  physics.step(dt);
  const tick = (frames: number) => {
    for (let frame = 0; frame < frames; frame++) {
      if (!engagement.incoming.disabled) unit.fixedUpdate(dt);
      engagement.fixedUpdate(dt);
      physics.step(dt);
    }
  };
  const dispose = () => {
    engagement.dispose();
    unit.dispose();
    artillery.dispose();
    physics.dispose();
  };
  return {
    physics,
    unit,
    place,
    tick,
    wall,
    damage,
    engagement,
    respawns: () => respawns,
    dispose,
    status: () => engagement.incoming.status,
  };
}

describe('Legion awareness and incoming attacks', () => {
  it('starts moving patrols facing their route, while the nearby runner senses spawn', async () => {
    const scene = new THREE.Scene();
    const physics = await PhysicsWorld.create();
    physics.createStaticGround(120, 120, 2, 0);
    const player = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 0 }).rigidBody;
    const units: EnemyUnit[] = [];
    for (const { unit, cfg } of LEGION_DEPLOYMENTS) {
      const spec = LEGION_CATALOG[unit];
      units.push(
        new EnemyUnit(scene, physics, (await parseKestrel(spec.url)).scene, { ...cfg, spec }, () =>
          player.translation(),
        ),
      );
    }
    physics.step(dt);
    for (const unit of units) unit.fixedUpdate(dt);
    const detected = units
      .filter((unit) => unit.awareness.state !== 'patrol')
      .map((unit) => unit.spec.id);
    expect(detected).toContain('mine');
    expect(detected.length).toBeLessThanOrEqual(3);
    for (const unit of units) unit.dispose();
    physics.dispose();
  });

  it('sees forward at a distance, hears close contact behind, and forgets a lost target', async () => {
    const f = await encounter();
    f.tick(330);
    expect(f.status().alerted).toBe(0);
    f.place(-130);
    f.tick(15);
    expect(f.status().alerted).toBe(0);
    f.place(-65);
    f.tick(1);
    expect(f.unit.awareness.state).toBe('tracking');
    f.tick(29);
    expect(f.status().charging).toBe(1);
    const cover = f.wall(-20);
    f.tick(5);
    expect(f.unit.awareness.state).toBe('search');
    expect(f.status().charging).toBe(0);
    f.tick(195);
    expect(f.unit.awareness.state).toBe('patrol');
    expect(f.damage).toHaveLength(0);
    f.physics.removeRigidBody(cover);
    f.place(10);
    f.tick(1);
    expect(f.status().alerted).toBe(1);
    f.tick(120);
    expect(f.status().hull).toBeLessThan(100);
    f.dispose();
  });

  it('notices a nearby player through cover but cannot attack until the path is clear', async () => {
    const f = await encounter();
    const cover = f.wall(-5);
    f.place(-10);
    f.tick(480);
    expect(f.status()).toMatchObject({ alerted: 1, incoming: 0, charging: 0, hull: 100 });
    expect(f.damage).toHaveLength(0);
    f.physics.removeRigidBody(cover);
    f.tick(90);
    expect(f.damage).toEqual([4]);
    f.tick(45);
    expect(f.damage).toEqual([4]);
    f.unit.takeDamage(999, new THREE.Vector3(0, 0, 1));
    f.tick(300);
    expect(f.status().alerted).toBe(0);
    expect(f.damage).toEqual([4]);
    f.dispose();
  });

  it('lets the player dodge or put cover in the path of a pulse already in flight', async () => {
    for (const dodge of [true, false]) {
      const f = await encounter();
      f.tick(306);
      f.place(-45);
      f.tick(85);
      expect(f.status().incoming).toBe(1);
      if (dodge) f.place(-45, 15);
      else f.wall(-26);
      f.tick(105);
      expect(f.status().incoming).toBe(0);
      expect(f.status().hull).toBe(100);
      expect(f.damage.filter(Boolean)).toHaveLength(0);
      if (!dodge) expect(f.damage).toEqual([0]);
      f.engagement.reset();
      expect(f.status()).toMatchObject({ incoming: 0, hull: 100, shieldSeconds: 5 });
      f.dispose();
    }
  });

  it('protects the spawn, disables a depleted hull and restores the player on a timer', async () => {
    const f = await encounter('dinosauria');
    f.place(-25);
    f.tick(180);
    expect(f.damage).toEqual([0]);
    expect(f.status().hull).toBe(100);
    for (let i = 0; i < 3800 && !f.engagement.incoming.disabled; i++) f.tick(1);
    expect(f.status()).toMatchObject({ hull: 0, respawnSeconds: 3, incoming: 0 });
    f.tick(179);
    expect(f.respawns()).toBe(0);
    f.tick(1);
    expect(f.respawns()).toBe(1);
    expect(f.status()).toMatchObject({ hull: 100, shieldSeconds: 5 });
    f.dispose();
  });

  it('makes the small runner close the gap before its short-range attack', async () => {
    const f = await encounter('mine');
    f.tick(315);
    f.place(-14);
    f.tick(90);
    f.unit.update(dt, 1);
    expect(f.unit.object3D.position.z).toBeLessThan(-3);
    expect(f.status().hull).toBe(100);
    f.tick(160);
    expect(f.status().hull).toBe(88);
    f.dispose();
  });
});
