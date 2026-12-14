// @vitest-environment node
import { Scene, type Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { LEGION_DEPLOYMENTS } from '@/game/entities/enemies/LegionDeployment';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ProxyMovementSystem } from '@/game/systems/movement/ProxyMovementSystem';
import { GODOWN_SPAWNS } from '@/game/world/environments/Godown';
import { SandboxEnvironment } from '@/game/world/environments/SandboxEnvironment';
import { SandboxTerrain } from '@/game/world/terrain/SandboxTerrain';
import { GODOWN_SITE, heightAt, roadX, verge } from '@/game/world/terrain/Valley';

const DT = ENGINE_CONFIG.fixedTimeStepSeconds;

describe('Godown 07, where free roam begins', () => {
  let scene: Scene;
  let physics: PhysicsWorld;
  let terrain: SandboxTerrain;
  let environment: SandboxEnvironment;

  beforeAll(async () => {
    scene = new Scene();
    physics = await PhysicsWorld.create();
    terrain = new SandboxTerrain(scene, physics);
    environment = new SandboxEnvironment(scene, physics, terrain);
    physics.step(DT);
  }, 30000);

  afterAll(() => {
    environment.dispose();
    terrain.dispose();
    expect(physics.bodyCount).toBe(0);
    expect(physics.colliderCount).toBe(0);
    expect(scene.children).toHaveLength(0);
    physics.dispose();
  });

  const ray = (from: [number, number, number], to: [number, number, number], length: number) =>
    physics.castRay(
      { x: from[0], y: from[1], z: from[2] },
      { x: to[0], y: to[1], z: to[2] },
      length,
      { filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER },
    );
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += DT) {
      environment.fixedUpdate();
      physics.step(DT);
    }
  };

  it('stands on level ground, off the road and far from any enemy', () => {
    const { x0, x1, z0, z1 } = GODOWN_SITE;
    for (let x = x0; x <= x1; x += 1.5)
      for (let z = z0; z <= z1; z += 1.5) expect(heightAt(x, z)).toBeCloseTo(0, 5);
    for (let z = GODOWN_SITE.hall; z <= z1; z += 2) expect(verge(x1, z)).toBeGreaterThan(1);
    for (const { cfg } of LEGION_DEPLOYMENTS)
      for (const stop of cfg.patrolPoints ?? [cfg.spawn])
        for (const { x, z } of GODOWN_SPAWNS)
          expect(Math.hypot(stop.x - x, stop.z - z)).toBeGreaterThan(40);
  });

  it('gives every pilot a clear berth under the roof', () => {
    expect(GODOWN_SPAWNS).toHaveLength(4);
    GODOWN_SPAWNS.forEach(({ x, y, z }, i) => {
      const floor = ray([x, 3, z], [0, -1, 0], 5)!.point.y;
      expect(y - floor).toBeCloseTo(ENGINE_CONFIG.playerProxy.spawnPosition.y, 2);
      expect(ray([x, 3, z], [0, 1, 0], 20)!.distance).toBeGreaterThan(6);
      for (let a = 0; a < 12; a++) {
        const [dx, dz] = [Math.cos((a * Math.PI) / 6), Math.sin((a * Math.PI) / 6)];
        expect(ray([x, 1.5, z], [dx, 0, dz], 3.4), `berth ${i}`).toBeNull();
      }
      for (const other of GODOWN_SPAWNS.slice(i + 1))
        expect(Math.hypot(other.x - x, other.z - z)).toBeGreaterThan(6);
      // Room for the follow camera behind the mech.
      expect(ray([x, 4, z], [0, 0, 1], 7.8), `camera ${i}`).toBeNull();
    });
  });

  it('opens its doors by itself, and a mech can walk from its berth to the road', () => {
    const { godown } = environment;
    const heard: Vector3[] = [];
    godown.onOpen = (at) => heard.push(at);
    const { x, z } = GODOWN_SPAWNS[0]!;
    const gap = (side: number) => ray([x + side, 2, z], [0, 0, -1], 40);

    godown.muster(true);
    run(1);
    expect(godown.openness).toBe(0);
    expect(heard).toHaveLength(0);
    for (const side of [-5.5, 0.4, 5.5]) expect(gap(side)).not.toBeNull();
    run(2.6);
    expect(godown.openness).toBeGreaterThan(0.2);
    expect(godown.openness).toBeLessThan(0.8);
    run(3);
    expect(godown.openness).toBe(1);
    expect(heard).toHaveLength(1);
    for (const side of [-5.5, 0.4, 5.5]) expect(gap(side)).toBeNull();

    for (const spawn of GODOWN_SPAWNS) {
      const body = physics.createQuadrupedChassisBody(spawn);
      const movement = new ProxyMovementSystem(physics);
      let arrived = false;
      for (let t = 0; t < 22 && !arrived; t += DT) {
        const at = body.rigidBody.translation();
        // Straight out of the doors, then across the yard to the road.
        const outside = at.z < GODOWN_SITE.hall - 5;
        const goal = outside ? { x: roadX(126), z: 126 } : { x, z: GODOWN_SITE.hall - 8 };
        const reach = Math.hypot(goal.x - at.x, goal.z - at.z);
        arrived = outside && verge(at.x, at.z) < 0;
        movement.step(
          body.rigidBody,
          body.collider,
          {
            ...{ moveX: (goal.x - at.x) / reach, moveY: (at.z - goal.z) / reach },
            ...{ boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
          },
          DT,
        );
        physics.step(DT);
      }
      const { x: endX, z: endZ } = body.rigidBody.translation();
      physics.removeRigidBody(body.rigidBody);
      expect(arrived, `stopped at ${endX.toFixed(1)}, ${endZ.toFixed(1)}`).toBe(true);
    }
  }, 30000);

  it('can be left standing open, or shut again for the next journey', () => {
    const { godown } = environment;
    const { x } = GODOWN_SPAWNS[0]!;
    const blocked = () => {
      physics.step(DT);
      return ray([x + 0.4, 2, 160], [0, 0, -1], 14) !== null;
    };
    let opened = 0;
    godown.onOpen = () => (opened += 1);
    godown.muster(false);
    run(3);
    expect([opened, blocked()]).toEqual([0, false]);
    godown.muster(true);
    expect(blocked()).toBe(true);
  });
});
