// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ArenaMatch } from '@/game/arena/ArenaMatch';
import { arenaSpawn, Switchyard, YARD_Z } from '@/game/arena/Switchyard';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import { ProxyMovementSystem } from '@/game/systems/movement/ProxyMovementSystem';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { MechAbility } from '@/game/systems/combat/MechAbilities';

const dt = 1 / 60;
const forward = new THREE.Vector3(0, 0, -1);

describe('Switchyard', () => {
  it('screens both spawns, permits walking up all four ramps and removes its colliders on exit', async () => {
    const physics = await PhysicsWorld.create();
    const scene = new THREE.Scene();
    const yard = new Switchyard(scene, physics);
    physics.step(dt);
    for (const seat of [0, 1]) {
      const spawn = arenaSpawn(seat, 1);
      const side = seat ? -1 : 1;
      const sight = physics.castRay(spawn, forward.clone().multiplyScalar(side), 120, {
        filterGroups: COLLISION_GROUPS.PROJECTILE_RAY_FILTER,
      });
      expect(sight?.distance).toBeCloseTo(19.3, 1);
      for (const x of [-39, 39]) {
        const { rigidBody, collider } = physics.createQuadrupedChassisBody({
          ...spawn,
          x,
          z: YARD_Z + side * 49,
        });
        const movement = new ProxyMovementSystem(physics);
        movement.reset(spawn.yaw);
        physics.step(dt);
        for (let i = 0; i < 260 && (rigidBody.translation().z - YARD_Z) * side > 12; i++) {
          movement.step(
            rigidBody,
            collider,
            { moveX: 0, moveY: 1, boostHeld: false, jumpPressed: false, cameraYawRad: spawn.yaw },
            dt,
          );
          physics.step(dt);
        }
        expect(rigidBody.translation().y).toBeCloseTo(7.34, 1);
        expect(Math.abs(rigidBody.translation().z - YARD_Z)).toBeLessThanOrEqual(12);
        physics.removeRigidBody(rigidBody);
      }
    }
    yard.dispose();
    expect(physics.colliderCount).toBe(0);
    expect(scene.children).toHaveLength(0);
    physics.dispose();
  });

  it('stops close-range shots and splash at cover, then hits only the rival in an open lane', async () => {
    const physics = await PhysicsWorld.create({ x: 0, y: 0, z: 0 });
    const scene = new THREE.Scene();
    const yard = new Switchyard(scene, physics);
    const at = (x: number, z: number) => new THREE.Vector3(x, 1.4, YARD_Z + z);
    const local = physics.createQuadrupedChassisBody(at(0, 42.2)).rigidBody;
    const opponent = physics.createQuadrupedChassisBody(at(0, 35.8)).rigidBody;
    physics.duelBodies = { local, opponent };
    physics.step(dt);
    const match = new ArenaMatch(new MechAbility('q07'), 'q07');
    match.step(4, false);
    expect(match.info.phase).toBe('countdown');
    match.step(3, true);
    const artillery = new ArtillerySystem(scene, physics, local);
    artillery.onImpact = (hit) => match.impact(hit, opponent, physics);
    artillery.bullets.onImpact = (hit) =>
      match.impact(hit, hit.pilot === undefined ? opponent : local, physics);
    const round = (muzzle: THREE.Vector3, direction = forward, pilot?: number) => {
      artillery.bullets.fire({ muzzle, direction, right: new THREE.Vector3(1, 0, 0) }, 0, 0, pilot);
    };
    const advance = () => {
      for (let i = 0; i < 75; i++) artillery.fixedUpdate(dt);
    };
    // The muzzle extends through the wall and the rival is inside the splash radius.
    artillery.fire(at(0, 37), forward, undefined, undefined, PLAYER_MECH_CATALOG.juggernaut.weapon);
    round(at(0, 37));
    advance();
    expect(match.info.hull).toEqual([100, 100]);
    local.setTranslation(at(12, 12), true);
    opponent.setTranslation(at(12, -12), true);
    physics.step(dt);
    artillery.fire(at(12, 9), forward);
    round(at(12, 9));
    round(at(12, -9), forward.clone().negate(), 1);
    advance();
    expect(match.info.hull).toEqual([99, 65]);
    artillery.dispose();
    yard.dispose();
    physics.dispose();
  });
});
