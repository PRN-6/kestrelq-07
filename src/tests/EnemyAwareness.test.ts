// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { TIDE_DEPLOYMENTS } from '@/game/entities/enemies/TideDeployment';
import { TIDE_CATALOG, type TideUnitId } from '@/game/entities/enemies/TideCatalog';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EngagementSystem } from '@/game/systems/combat/EngagementSystem';
import { parseKestrel } from './parseKestrel';

const dt = 1 / 60;

async function encounter(
  id: TideUnitId = 'wisp',
  threat: 'standard' | 'hard' = 'standard',
  instanceId = 'sentry',
) {
  const scene = new THREE.Scene();
  const physics = await PhysicsWorld.create();
  physics.createStaticGround(180, 180, 2, 0);
  const artillery = new ArtillerySystem(scene, physics);
  let respawns = 0;
  let frame = 0;
  const shots: number[] = [];
  const damage: number[] = [];
  const engagement = new EngagementSystem(
    scene,
    physics,
    artillery.effects,
    new THREE.Vector3(0, 1, 0),
    {
      onRespawn: () => respawns++,
      onEnemyShot: () => shots.push(frame),
      onIncomingImpact: (_at, amount) => damage.push(amount),
    },
  );
  const spec = TIDE_CATALOG[id];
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
      instanceId,
      threat,
      spec,
      spawn: { x: 0, y: 0, z: 0 },
      initialYawRad: 0,
    },
    () => player.translation(),
  );
  engagement.register(unit);
  artillery.setExcludeBody(player);
  artillery.onShot = (origin, direction) => engagement.reactToShot(origin, direction);
  artillery.onImpact = (hit) => engagement.resolveImpact(hit);
  physics.step(dt);
  const tick = (frames: number) => {
    for (let i = 0; i < frames; i++) {
      frame++;
      artillery.fixedUpdate(dt);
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
    shots,
    artillery,
    engagement,
    respawns: () => respawns,
    dispose,
    status: () => engagement.incoming.status,
  };
}

describe('Tide awareness and incoming attacks', () => {
  it('starts moving patrols facing their route, while the nearby runner senses spawn', async () => {
    const scene = new THREE.Scene();
    const physics = await PhysicsWorld.create();
    physics.createStaticGround(120, 120, 2, 0);
    const player = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 0 }).rigidBody;
    const units: EnemyUnit[] = [];
    for (const { unit, cfg } of TIDE_DEPLOYMENTS) {
      const spec = TIDE_CATALOG[unit];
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
    expect(detected).toContain('fuse');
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
    const f = await encounter('colossus');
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
    const f = await encounter('fuse');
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

describe('Tide bursts and dodging', () => {
  it('warns before a Squall ripple, splits damage between rockets and then reloads', async () => {
    const f = await encounter('squall');
    try {
      f.tick(310);
      f.place(-20);
      f.tick(60);
      expect(f.shots).toHaveLength(0);
      expect(f.status().charging).toBe(1);
      f.tick(200);
      expect(f.shots).toHaveLength(3);
      expect(f.shots[2]! - f.shots[0]!).toBe(24);
      expect(f.damage).toEqual([5, 5, 5]);
    } finally {
      f.dispose();
    }
  });
  it.each([
    ['maul', 'standard', 3],
    ['stiletto', 'standard', 4],
    ['maul', 'hard', 4],
    ['stiletto', 'hard', 5],
  ] as const)(
    'gives %s on %s a short volley followed by a real pause',
    async (id, threat, count) => {
      const f = await encounter(id, threat);
      try {
        f.tick(310);
        f.place(-18);
        // Allow time for the initial turn, the whole volley and the last pulse's flight.
        f.tick(145);
        expect(f.shots).toHaveLength(count);
        const gaps = f.shots.slice(1).map((frame, i) => frame - f.shots[i]!);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(6);
        expect(Math.max(...gaps)).toBeLessThanOrEqual(10);
        expect(f.status().charging).toBe(0);
        expect(f.damage).toHaveLength(count);
        const single = f.unit.awareness.profile.damage;
        const total = f.damage.reduce((sum, damage) => sum + damage, 0);
        expect(total).toBeGreaterThan(single);
        expect(total).toBeLessThan(single * 2);
      } finally {
        f.dispose();
      }
    },
  );

  it('lets a scout switch from its opening shot to a pair on sustained contact', async () => {
    const f = await encounter();
    try {
      f.place(-20);
      f.tick(140);
      expect(f.shots).toHaveLength(1);
      f.tick(160);
      expect(f.shots).toHaveLength(3);
      expect(f.shots[2]! - f.shots[1]!).toBeLessThan(13);
    } finally {
      f.dispose();
    }
  });

  it('cancels the rest of a burst as soon as cover breaks sight', async () => {
    const f = await encounter('maul');
    try {
      f.place(-30);
      for (let i = 0; i < 100 && !f.shots.length; i++) f.tick(1);
      expect(f.status()).toMatchObject({ charging: 1, incoming: 1 });
      const wall = f.wall(-12);
      f.tick(3);
      expect(f.status().charging).toBe(0);
      f.physics.removeRigidBody(wall);
      f.tick(65);
      expect(f.shots).toHaveLength(1);
    } finally {
      f.dispose();
    }
  });

  it('moves out of the actual shot path, takes normal damage and cannot dodge again immediately', async () => {
    const f = await encounter('stiletto');
    try {
      f.place(-53);
      f.tick(20);
      const from = new THREE.Vector3(0, 1.58, -50);
      const dir = new THREE.Vector3(0, 0, 1);
      expect(f.artillery.fire(from, dir)).toBe(true);
      expect(f.unit.position.x).toBeCloseTo(0);
      expect(f.unit.canDodge).toBe(false);
      f.tick(22);
      expect(Math.abs(f.unit.position.x)).toBeGreaterThan(f.unit.spec.hullRadius);
      expect(f.unit.integrityRatio).toBe(1);
      f.tick(42);
      expect(f.unit.canDodge).toBe(false);
      from.x = f.unit.position.x;
      expect(f.artillery.fire(from, dir)).toBe(true);
      f.tick(22);
      expect(f.unit.currentIntegrity).toBe(f.unit.spec.integrity - 100);
      f.unit.resetToSpawn();
      expect(f.unit.canDodge).toBe(true);
    } finally {
      f.dispose();
    }
  });

  it('can sidestep a minigun stream after taking the first hits, choosing the unobstructed side', async () => {
    const f = await encounter('stiletto');
    try {
      f.physics.createBoxBody({
        position: { x: -3, y: 2, z: 0 },
        halfExtents: { x: 0.3, y: 2, z: 4 },
        dynamic: false,
      });
      f.tick(1);
      f.engagement.resolveBullet({
        point: new THREE.Vector3(0, 1.5, -1),
        direction: new THREE.Vector3(0, 0, 1),
        bodyHandle: f.unit.rigidBody.handle,
        surface: 'steel',
      });
      f.tick(30);
      expect(f.unit.currentIntegrity).toBe(f.unit.spec.integrity - 4);
      expect(f.unit.position.x).toBeGreaterThan(2);
    } finally {
      f.dispose();
    }
  });

  it('can decline a dodge and never rerolls every frame, even under continuous fire', async () => {
    const f = await encounter('stiletto', 'standard', 'guard');
    try {
      const dir = new THREE.Vector3(0, 0, 1);
      for (let frame = 0; frame < 100; frame++) {
        f.unit.tryDodge(dir);
        f.tick(1);
      }
      expect(f.unit.canDodge).toBe(false);
      expect(f.unit.position.x).toBeCloseTo(0);
      f.tick(160);
      expect(f.unit.canDodge).toBe(true);
      f.unit.setRemoteControlled(true);
      expect(f.unit.canDodge).toBe(false);
    } finally {
      f.dispose();
    }
  });

  it('reuses a short pulse for a heavy co-op shot without carrying over its length', async () => {
    const f = await encounter();
    try {
      const incoming = f.engagement.incoming;
      const origin = new THREE.Vector3(8, 2, 0);
      const dir = new THREE.Vector3(0, 0, -1);
      incoming.spawnRemotePulse(origin, dir, 0.2, undefined, 29, 0.2);
      const pulse = f.engagement.group.getObjectByName('Tide pulse')!;
      expect(pulse.scale.z).toBeLessThan(1);
      f.tick(1);
      expect(pulse.parent).toBeNull();
      incoming.spawnRemotePulse(origin, dir, 10, undefined, 29, 1);
      expect(f.engagement.group.getObjectByName('Tide pulse')).toBe(pulse);
      expect(pulse.scale.z).toBeGreaterThan(1);
      expect(pulse.children).toHaveLength(1);
      f.engagement.reset();
      expect(pulse.parent).toBeNull();
    } finally {
      f.dispose();
    }
  });

  it('stays put with no safe side and cannot see an incoming shot through a wall', async () => {
    const f = await encounter('stiletto');
    try {
      f.place(-35);
      f.tick(10);
      const cover = f.wall(-8);
      const at = new THREE.Vector3(0, 1.5, -32);
      const dir = new THREE.Vector3(0, 0, 1);
      f.engagement.reactToShot(at, dir);
      expect(f.unit.canDodge).toBe(true);
      f.physics.removeRigidBody(cover);
      for (const x of [-3, 3]) {
        f.physics.createBoxBody({
          position: { x, y: 2, z: 0 },
          halfExtents: { x: 0.3, y: 2, z: 4 },
          dynamic: false,
        });
      }
      f.tick(1);
      f.engagement.reactToShot(at, dir);
      expect(f.unit.canDodge).toBe(false);
      f.tick(25);
      expect(f.unit.position.x).toBeCloseTo(0);
    } finally {
      f.dispose();
    }
  });
});
