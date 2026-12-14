import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { buildRailDistrict } from '@/game/world/environments/RailDistrict';
import { Scenery } from '@/game/world/environments/Scenery';
import { extractRoadsidePrototypes } from '@/game/world/roadside/RoadsideAssets';
import {
  buildRoadsideInstanceMatrix,
  generateFullMapRoadsideLayout,
  RoadsideEcosystem,
} from '@/game/world/roadside/RoadsideEcosystem';
import { HALF, heightAt, verge } from '@/game/world/terrain/Valley';

async function loadBankHeadless(): Promise<GLTF> {
  const bytes = new Uint8Array(readFileSync('public/assets/roadside/bank.glb'));
  const loader = new GLTFLoader();
  loader.register(() => ({
    name: 'CPU_MATERIALS',
    loadMaterial: () => Promise.resolve(new THREE.MeshStandardMaterial()),
  }));
  return loader.parseAsync(bytes.buffer, '');
}

describe('Map-wide Poly Haven roadside ecosystem & pools', () => {
  it('populates all map quadrants and biomes while respecting roads, ruins, and spawn clearings', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(HALF, HALF, 2, 0);
    const scenery = new Scenery(physics);
    buildRailDistrict(scenery);
    scenery.finish();

    const layout = generateFullMapRoadsideLayout(heightAt, (x, z, r) => scenery.clear(x, z, r));
    expect(layout.placements.length).toBeGreaterThan(450);
    expect(layout.pools.length).toBeGreaterThanOrEqual(4);

    // Every map quadrant (NW, NE, SW, SE) and all 5 biome types must be covered
    const quadrants = new Set<string>();
    const biomes = new Set<string>();
    const kinds = new Set<string>();

    for (const p of layout.placements) {
      if (Math.abs(p.x) > 300 && Math.abs(p.z) > 300)
        quadrants.add(`${p.x >= 0 ? 'E' : 'W'}${p.z >= 0 ? 'S' : 'N'}`);
      biomes.add(p.biome);
      kinds.add(p.kind);

      // Zero solid obstacles anywhere inside drivable lanes
      if (p.solidRadius > 0) {
        expect(verge(p.x, p.z)).toBeGreaterThanOrEqual(0.75);
      } else {
        expect(verge(p.x, p.z)).toBeGreaterThanOrEqual(-0.11);
      }

      // Clear player spawn
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(4.0);
    }

    expect(quadrants.size).toBe(4);
    expect(biomes.size).toBe(5);
    expect(kinds.size).toBe(6);

    // Pools are separated far enough that at most 1 mirror renders per frame
    for (let i = 0; i < layout.pools.length; i += 1) {
      for (let j = i + 1; j < layout.pools.length; j += 1) {
        const a = layout.pools[i]!;
        const b = layout.pools[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(28);
      }
    }

    scenery.dispose();
    physics.dispose();
  });

  it('grounds all 23 shared Poly Haven prototypes cleanly onto sloped terrain with zero floating gaps', async () => {
    const gltf = await loadBankHeadless();
    const prototypes = extractRoadsidePrototypes(gltf.scene);

    let totalProtos = 0;
    for (const list of Object.values(prototypes)) {
      totalProtos += list.length;
    }
    expect(totalProtos).toBe(23);

    const layout = generateFullMapRoadsideLayout(heightAt);
    const corner = new THREE.Vector3();

    for (const item of layout.placements) {
      const list = prototypes[item.kind];
      const proto = list[item.variantIndex % list.length]!;
      const matrix = buildRoadsideInstanceMatrix(item, proto);

      // Transform bottom anchor center into world space and confirm base embeds cleanly below minFootprintY
      corner.set(proto.center.x, proto.minY, proto.center.z).applyMatrix4(matrix);
      expect(Number.isFinite(corner.y)).toBe(true);
      expect(corner.y).toBeLessThanOrEqual(item.minFootprintY - item.sink * 0.5 + 0.005);
    }
  }, 30000);

  it('constructs instanced sectors, culls mirrors exclusively, creates colliders, and disposes cleanly', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    const gltf = await loadBankHeadless();
    const bodiesBefore = physics.bodyCount;

    const ecosystem = new RoadsideEcosystem({
      heightAt,
      physicsWorld: physics,
      bankPromise: Promise.resolve(gltf),
    });
    await ecosystem.ready;

    expect(physics.bodyCount).toBe(bodiesBefore + 1);

    // Move near first pool and verify strictly <= 1 pool mesh activates mirror rendering
    const firstPool = ecosystem.layout.pools[0]!;
    ecosystem.update({ x: firstPool.x + 1, z: firstPool.z + 1 }, 0.016);
    const visiblePools = ecosystem.root.children.filter(
      (c) => c.name.startsWith('Roadside Pool') && c.visible,
    );
    expect(visiblePools).toHaveLength(1);

    ecosystem.plant({ x: firstPool.x, z: firstPool.z, pressure: 1.0 });
    ecosystem.reset();

    ecosystem.dispose();
    expect(physics.bodyCount).toBe(bodiesBefore);
    physics.dispose();
  }, 30000);
});
