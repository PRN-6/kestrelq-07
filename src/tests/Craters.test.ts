// @vitest-environment node
import { Mesh, Scene, Vector3, type BufferGeometry } from 'three';
import { expect, it } from 'vitest';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { SandboxTerrain } from '@/game/world/terrain/SandboxTerrain';
import { cell, cells } from '@/game/world/terrain/TerrainRelief';
import { HALF, heightAt } from '@/game/world/terrain/Valley';

it('cuts the valley floor at a shell contact and restores the rendered and physical surface on reset', async () => {
  const scene = new Scene();
  const physics = await PhysicsWorld.create();
  const terrain = new SandboxTerrain(scene, physics);
  const artillery = new ArtillerySystem(scene, physics);
  artillery.effects.onCrater = (point, size) => terrain.crater(point, size);
  const dt = 1 / 60;
  const down = new Vector3(0, -1, 0);
  const up = new Vector3(0, 1, 0);
  const sample = (x: number, z: number) => physics.castRay({ x, y: 36, z }, down, 60)?.point.y;
  const texel = (x: number, z: number) =>
    (((z + HALF) / cell) * (cells + 1) + (x + HALF) / cell) * 4;
  const grid = terrain.surface.grid.image.data!;
  const scars = terrain.surface.scars.image.data!;
  const at = new Vector3(0, 0, 0);
  const initialColliders = physics.colliderCount;
  try {
    physics.step(dt);
    artillery.effects.impact(at, up, 1, 'concrete');
    artillery.effects.impact(at, up, 1, 'steel');
    artillery.effects.impact(at, up);
    artillery.effects.pulseHit(at, 1);
    expect(grid[texel(0, 0)]).toBe(0);
    expect(scars[texel(0, 0)]).toBe(0);

    artillery.fire(new Vector3(0, 5, 0), down);
    for (let step = 0; step < 5; step++) {
      artillery.fixedUpdate(dt);
      physics.step(dt);
    }
    const floor = sample(0, 0)!;
    expect(floor).toBeLessThan(-0.6);
    expect(sample(3, 0)).toBeGreaterThan(0.08);
    expect(sample(6, 0)).toBeCloseTo(heightAt(6, 0), 4);
    expect(grid[texel(0, 0)]).toBeCloseTo(floor, 4);
    expect(scars[texel(0, 0)]).toBe(255);
    expect(scars[texel(0, 0) + 1]).toBeGreaterThan(100);
    for (let i = 0; i < 10; i++) terrain.crater(at, 1);
    physics.step(dt);
    expect(sample(0, 0)).toBeLessThan(floor);
    expect(sample(0, 0)).toBeGreaterThan(-1.5);

    // The center is shared by four physical patches and four rendered tiles.
    const x = 192,
      z = -192;
    const before = heightAt(x, z);
    artillery.effects.impact(new Vector3(x, before, z), up, 1.7, 'earth');
    physics.step(dt);
    const bottom = sample(x, z)!;
    expect(bottom).toBeLessThan(before + floor);
    for (const dx of [-0.04, 0.04])
      for (const dz of [-0.04, 0.04]) {
        expect(sample(x + dx, z + dz)).toBeCloseTo(bottom, 1);
      }
    const corners: number[] = [];
    for (const tile of terrain.surface.base.children) {
      if (!(tile instanceof Mesh)) continue;
      const geometry: BufferGeometry = tile.geometry;
      const positions = geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        if (positions.getX(i) === x && positions.getZ(i) === z) corners.push(positions.getY(i));
      }
    }
    expect(corners).toHaveLength(4);
    for (const y of corners) expect(y).toBeCloseTo(bottom, 4);
    terrain.surface.follow(x, z);
    expect(grid[texel(x, z)]).toBeCloseTo(bottom, 4);
    terrain.reset();
    physics.step(dt);
    expect(grid[texel(x, z)]).toBeCloseTo(before, 4);
    expect(sample(x, z)).toBeCloseTo(before, 4);
    expect(sample(0, 0)).toBeCloseTo(0, 4);
    expect(sample(3, 0)).toBeCloseTo(0, 4);
    expect(scars.some(Boolean)).toBe(false);
    expect(physics.colliderCount).toBe(initialColliders);
  } finally {
    artillery.dispose();
    terrain.dispose();
    physics.dispose();
  }
}, 20000);
