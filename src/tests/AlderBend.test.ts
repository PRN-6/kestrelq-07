// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Box3, Mesh, type ShaderMaterial, type Vector4 } from 'three';
import { parseKestrel } from './parseKestrel';
import { Pool } from '@/game/world/roadside/Pool';

describe('Alder Bend', () => {
  it('keeps all meshes inside the patch and away from the traffic lane', async () => {
    const { scene } = await parseKestrel('/assets/roadside/bank.glb');
    const box = new Box3().setFromObject(scene, true);
    expect(box.min.x).toBeGreaterThan(-3);
    expect(box.max.x).toBeLessThanOrEqual(5);
    expect(box.min.z).toBeGreaterThanOrEqual(-6);
    expect(box.max.z).toBeLessThanOrEqual(6);
    const meshes = scene.children.flatMap((g) => g.children).filter((o) => o instanceof Mesh);
    expect(meshes.length).toBeGreaterThan(300);
    expect(new Set(meshes.map((m) => m.geometry)).size).toBeLessThan(35);
    for (const m of meshes) {
      expect(Number.isFinite(m.userData.x + m.userData.z)).toBe(true);
      expect(m.userData.width).toBeGreaterThan(0);
      expect(typeof m.userData.plant).toBe('boolean');
    }
  });

  it('keeps ripples local and clears them on reset', () => {
    const a = new Pool(0),
      b = new Pool(0);
    const waves = (p: Pool) =>
      (p.mesh.material as ShaderMaterial).uniforms.rings!.value as Vector4[];
    const active = (p: Pool) => waves(p).filter((w) => w.w > 0);
    a.advance(0.5);
    a.disturb(24, 20, 1);
    expect(active(a)).toHaveLength(0);
    a.disturb(a.mesh.position.x, a.mesh.position.z, 0.8);
    expect(active(a)[0]?.toArray()).toEqual([0, 0, 0.5, 0.8]);
    expect(active(b)).toHaveLength(0);
    a.reset();
    expect(active(a)).toHaveLength(0);
    a.dispose();
    b.dispose();
  });
});
