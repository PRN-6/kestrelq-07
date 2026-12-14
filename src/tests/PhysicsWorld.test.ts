import { describe, expect, it } from 'vitest';
import {
  COLLISION_GROUPS,
  CollisionLayer,
  packInteractionGroups,
} from '@/game/physics/CollisionGroups';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';

describe('PhysicsWorld (Rapier3D)', () => {
  it('packs collision group masks correctly', () => {
    const packed = packInteractionGroups(CollisionLayer.MECH_BODY, CollisionLayer.TERRAIN);
    expect((packed >>> 16) & 0xffff).toBe(CollisionLayer.MECH_BODY);
    expect(packed & 0xffff).toBe(CollisionLayer.TERRAIN);
  });

  it('simulates gravity, static ground collision, and raycasting cleanly', async () => {
    const physics = await PhysicsWorld.create({ x: 0, y: -9.81, z: 0 });
    physics.createStaticGround(50, 50, 2, 0);

    const box = physics.createBoxBody({
      position: { x: 0, y: 3, z: 0 },
      halfExtents: { x: 0.5, y: 0.5, z: 0.5 },
      dynamic: true,
      mass: 20,
    });

    expect(physics.bodyCount).toBe(2);

    for (let i = 0; i < 120; i += 1) {
      physics.step(1 / 60);
    }

    const restingY = box.rigidBody.translation().y;
    expect(restingY).toBeGreaterThan(0.45);
    expect(restingY).toBeLessThan(0.6);

    const groundHit = physics.castRay({ x: 10, y: 5, z: 10 }, { x: 0, y: -1, z: 0 }, 10, {
      filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER,
    });

    expect(groundHit).not.toBeNull();
    expect(groundHit!.distance).toBeCloseTo(5, 2);
    expect(groundHit!.normal.y).toBeCloseTo(1, 2);

    const dynamicHit = physics.castRay({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, 10, {
      filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
    });
    expect(dynamicHit).not.toBeNull();
    expect(dynamicHit!.distance).toBeLessThan(4.1);

    physics.dispose();
    expect(physics.bodyCount).toBe(0);
  });
});
