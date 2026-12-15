// @vitest-environment node
import { InstancedMesh, Matrix4, Mesh, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { LEGION_DEPLOYMENTS, patrolClearance } from '@/game/entities/enemies/LegionDeployment';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ProxyMovementSystem } from '@/game/systems/movement/ProxyMovementSystem';
import { SandboxTerrain } from '@/game/world/terrain/SandboxTerrain';
import { SandboxEnvironment } from '@/game/world/environments/SandboxEnvironment';
import { CITY_LOTS } from '@/game/world/environments/Eastgate';
import {
  CITY,
  CITY_HALF,
  DISTRICTS,
  PAD_RADIUS,
  SERVICE_STOPS,
  onServicePad,
} from '@/game/world/Frontier';
import { isWithinPlayableBounds } from '@/game/systems/navigation/NavigationBounds';
import {
  BRIDGE_Z,
  heightAt,
  roadX,
  crossZ,
  HALF,
  RING_ROADS,
  ringRadius,
  RIM_START,
} from '@/game/world/terrain/Valley';

describe('Vesper Crossing', () => {
  it('allows travel across the old boundaries and stops at the new rim', () => {
    expect(HALF).toBeGreaterThanOrEqual(1152);
    expect(RING_ROADS).toHaveLength(4);
    for (const sign of [-1, 1]) {
      expect(isWithinPlayableBounds(sign * 510, sign * 510)).toBe(true);
      expect(isWithinPlayableBounds(sign * 1100, sign * 1100)).toBe(true);
      expect(isWithinPlayableBounds(sign * HALF, 0)).toBe(false);
      expect(isWithinPlayableBounds(0, sign * HALF)).toBe(false);
    }
  });

  it('keeps outlying districts in bounds with clear yards and ground-level repair stops', () => {
    expect(DISTRICTS).toHaveLength(8);
    for (const { x, z } of DISTRICTS) {
      expect(Math.max(Math.abs(x), Math.abs(z))).toBeGreaterThan(576);
      for (const dx of [-44, 0, 44])
        for (const dz of [-44, 0, 44]) {
          expect(isWithinPlayableBounds(x + dx, z + dz)).toBe(true);
          expect(heightAt(x + dx, z + dz)).toBe(0);
        }
    }
    for (const { x, z } of SERVICE_STOPS) {
      expect(onServicePad({ x, y: 1.34, z })).toBe(true);
      expect(onServicePad({ x, y: 6, z })).toBe(false);
      expect(onServicePad({ x: x + PAD_RADIUS + 0.1, y: 1.34, z })).toBe(false);
    }
  });

  it('matches the valley floor, keeps all roads clear and releases the complete map', async () => {
    const scene = new Scene();
    const physics = await PhysicsWorld.create();
    const terrain = new SandboxTerrain(scene, physics);
    const surface = (x: number, z: number, y = 6) =>
      physics.castRay({ x, y, z }, { x: 0, y: -1, z: 0 }, 40, {
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
      })?.point.y;
    physics.step(ENGINE_CONFIG.fixedTimeStepSeconds);
    // Sample mesh vertices, including craters and sloping ground at the rim.
    for (const x of [-1110, -768, -588, 576, 768, 1080]) {
      for (const z of [-1062, -768, 768, 1014]) {
        const h = heightAt(x, z);
        expect(surface(x, z, h + 10)).toBeCloseTo(h, 3);
      }
    }
    for (const x of [-565.5, -423, -192, -135, -58.5, -13.5, 0, 19.5, 81, 135, 192, 336, 564])
      for (const z of [-564, -411, -192, -114, -31.5, -18, 0, 18, 90, 132, 192, 375, 552])
        expect(surface(x, z, 34)).toBeCloseTo(heightAt(x, z), 3);

    // Check both triangles inside each cell, including the heightfield seams.
    for (const x of [-457.5, -192, 190.5, 192, 424.5]) {
      for (const z of [-369, -192, 190.5, 192, 402]) {
        const a = heightAt(x, z),
          b = heightAt(x + 1.5, z),
          c = heightAt(x, z + 1.5),
          d = heightAt(x + 1.5, z + 1.5);
        expect(surface(x + 0.375, z + 0.375, 34)).toBeCloseTo((2 * a + b + c) / 4, 3);
        expect(surface(x + 1.125, z + 1.125, 34)).toBeCloseTo((2 * d + b + c) / 4, 3);
      }
    }
    // Only the current 18 m detail patch should be missing from the base,
    // even when straddling four tiles or following the mech to a corner.
    for (const [x, z] of [
      [0, 0],
      [-192, 192],
      [341, 427],
      [573, -573],
      [768, -768],
      [HALF - 3, -HALF + 3],
      [0, 0],
    ] as const) {
      terrain.surface.follow(x, z);
      let holes = 0;
      const indices = new Set();
      for (const tile of terrain.surface.base.children) {
        if (!(tile instanceof Mesh)) continue;
        const idx = tile.geometry.index.array;
        indices.add(idx);
        for (let k = 0; k < idx.length; k += 6) if (idx[k] === idx[k + 1]) holes++;
      }
      expect(holes).toBe(12 * 12);
      expect(indices.size).toBeLessThan(32);
    }

    const environment = new SandboxEnvironment(scene, physics);
    physics.step(ENGINE_CONFIG.fixedTimeStepSeconds);
    // Eastgate's cross streets stay passable under the remaining skywalks.
    expect(CITY_LOTS.length).toBeGreaterThan(40);
    for (const { x, z } of CITY_LOTS) {
      expect(heightAt(x, z)).toBe(0);
      expect(surface(x, z, 6)).toBeGreaterThan(0);
    }
    for (let i = -CITY_HALF; i <= CITY_HALF; i += CITY.block) {
      for (let j = -CITY_HALF; j <= CITY_HALF; j += 3) {
        for (const offset of [-3, 0, 3]) {
          expect(surface(CITY.x + i + offset, CITY.z + j)).toBeCloseTo(0, 2);
          const x = CITY.x + j;
          const z = i === 0 ? crossZ(x) : CITY.z + i;
          expect(surface(x, z + offset)).toBeCloseTo(0, 2);
        }
      }
    }
    // The lift tower is over 100 m high. One bridge is broken at the
    // centre and the other can be landed on across its full span.
    expect(surface(336, 11, 118)).toBeGreaterThan(100);
    expect(surface(288, 39, 30)).toBeCloseTo(18.45, 2);
    expect(surface(336, 39, 39)).toBeCloseTo(0, 2);
    expect(surface(336, 28, 45)).toBeCloseTo(40.45, 2);
    for (const { x, z } of SERVICE_STOPS) {
      expect(surface(x, z)).toBeCloseTo(0, 2);
      expect(surface(x - 8, z - 8, 25)).toBeCloseTo(15, 2);
    }
    const rotors = scene.getObjectsByProperty('name', 'Southwind • rotor');
    expect(rotors).toHaveLength(3);
    environment.fixedUpdate();
    expect(rotors[1]!.rotation.z).toBeGreaterThan(0);
    // A grapple should reach the curved roof, above its supporting drum.
    const dome = DISTRICTS.find((site) => site.kind === 'observatory')!;
    expect(surface(dome.x - 19, dome.z - 24, 52)).toBeGreaterThan(38);
    for (let i = -RIM_START + 3; i <= RIM_START - 3; i += 1.5) {
      for (const offset of [-1.5, 0, 1.5]) {
        expect(surface(roadX(i) + offset, i), 'main road at z=' + i).toBeCloseTo(0, 2);
        expect(surface(i, crossZ(i) + offset), 'cross road at x=' + i).toBeCloseTo(0, 2);
      }
    }
    for (const radius of RING_ROADS) {
      for (let i = 0; i < 720; i++) {
        const a = (i * Math.PI) / 360;
        const r = ringRadius(a, radius);
        expect(
          surface(r * Math.cos(a), r * Math.sin(a)),
          'loop ' + radius + ' at ' + i / 2 + ' degrees',
        ).toBeCloseTo(0, 2);
      }
    }
    // The tower and the four mills are reachable grapple surfaces.
    const towerX = roadX(-180) + 27;
    expect(surface(towerX, -180, 34)).toBeGreaterThan(heightAt(towerX, -180) + 18);
    for (const [x, z] of [
      [-435, -431],
      [410, -447],
      [-423, 408],
      [428, 419],
    ] as const) {
      expect(surface(x, z, 34)).toBeCloseTo(heightAt(x, z) + 12.9, 2);
    }
    expect(surface(18, BRIDGE_Z, 12)).toBeCloseTo(10.075, 2);
    expect(surface(23, -23, 25)).toBeGreaterThan(17);
    for (const sign of [-1, 1]) {
      for (const [dx, dz] of [
        [0, sign],
        [sign, 0],
      ] as const) {
        const wall = physics.castRay(
          { x: dx * (HALF - 5), y: 40, z: dz * (HALF - 5) },
          { x: dx, y: 0, z: dz },
          8,
          { filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER },
        );
        expect(wall?.distance).toBeCloseTo(3, 2);
      }
    }
    // Nothing solid may stand where a Legion machine walks.
    for (const { unit, cfg } of LEGION_DEPLOYMENTS) {
      const stops = cfg.patrolPoints ?? [cfg.spawn];
      stops.forEach((from, i) => {
        const to = stops[(i + 1) % stops.length]!;
        for (let t = 0; t <= 1; t += 0.04) {
          for (const [dx, dz] of [
            [0, 0],
            [1.2, 0],
            [-1.2, 0],
            [0, 1.2],
            [0, -1.2],
          ] as const) {
            const x = from.x + (to.x - from.x) * t + dx;
            const z = from.z + (to.z - from.z) * t + dz;
            const ground = heightAt(x, z);
            const top = surface(x, z, ground + 12)!;
            const spot = `${unit} route at ${x.toFixed(1)}, ${z.toFixed(1)}`;
            expect(top - ground, spot).toBeLessThan(0.4);
          }
        }
      });
    }
    const placed = new Matrix4();
    let trees = 0;
    scene.traverse((node) => {
      if (!(node instanceof InstancedMesh) || !/broadleaf|spruce/.test(node.name)) return;
      for (let i = 0; i < node.count; i++, trees++) {
        node.getMatrixAt(i, placed);
        const [x, z] = [placed.elements[12], placed.elements[14]];
        // The LOD tile offset does not matter for broadleaf trees, which sit at the root.
        if (/broadleaf/.test(node.name)) expect(patrolClearance(x, z)).toBeGreaterThan(2);
      }
    });
    expect(trees).toBeGreaterThan(100);
    // Drive the actual chassis past the former wall, over the heightfield
    // seams and through all four intersections on the northern approach.
    const dt = ENGINE_CONFIG.fixedTimeStepSeconds;
    const body = physics.createQuadrupedChassisBody({ x: roadX(-125), y: 1.34, z: -125 });
    const movement = new ProxyMovementSystem(physics);
    let unsupported = 0;
    for (let step = 0; step < 75 / dt; step++) {
      const pos = body.rigidBody.translation();
      if (pos.z < -1050) break;
      const state = movement.step(
        body.rigidBody,
        body.collider,
        {
          moveX: (roadX(pos.z - 3) - pos.x) / 3,
          moveY: 1,
          boostHeld: true,
          jumpPressed: false,
          cameraYawRad: 0,
        },
        dt,
      );
      if (!state.grounded && step > 30) unsupported++;
      physics.step(dt);
    }
    expect(body.rigidBody.translation().z).toBeLessThan(-1050);
    expect(unsupported).toBe(0);
    physics.removeRigidBody(body.rigidBody);
    environment.dispose();
    terrain.dispose();
    expect(scene.children).toHaveLength(0);
    expect(physics.bodyCount).toBe(0);
    expect(physics.colliderCount).toBe(0);
    physics.dispose();
  }, 60000);
});
