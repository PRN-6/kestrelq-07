import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LegionDetail } from '@/game/entities/enemies/LegionDetail';
import { SUN_OFFSET } from '@/game/rendering/atmosphereChunks';
import { DISTANT_LAYER } from '@/game/rendering/detailLevels';
import { paintCanopyShade } from '@/game/world/environments/CanopyShade';
import { HALF, SIZE } from '@/game/world/terrain/Valley';

function shadeAt(texture: THREE.DataTexture, x: number, z: number) {
  const { width, data } = texture.image as { width: number; data: Uint8Array };
  const texel = SIZE / width;
  const i = Math.floor((x + HALF) / texel);
  const j = Math.floor((z + HALF) / texel);
  return data[j * width + i]! / 255;
}

describe('canopy shade', () => {
  it('falls away from the sun and leaves open ground lit', () => {
    const shade = paintCanopyShade([{ x: 0, z: 0, h: 12 }]);
    const away = new THREE.Vector2(-SUN_OFFSET.x, -SUN_OFFSET.z).normalize();
    expect(shadeAt(shade, away.x * 10, away.y * 10)).toBeGreaterThan(0.4);
    expect(shadeAt(shade, -away.x * 10, -away.y * 10)).toBe(0);
    expect(shadeAt(shade, 80, -80)).toBe(0);
    shade.dispose();
  });
});

describe('distant machines', () => {
  it('drop parts too small to see and stay out of puddle mirrors', async () => {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1));
    const detail = new LegionDetail([hull, bolt]);
    await detail.prepare();

    detail.view(10);
    expect(bolt.visible).toBe(true);
    expect(hull.layers.mask).toBe(1);

    detail.view(220);
    expect(bolt.visible).toBe(false);
    expect(hull.visible).toBe(true);
    expect(hull.layers.isEnabled(DISTANT_LAYER)).toBe(true);
    expect(hull.layers.isEnabled(0)).toBe(false);

    // A machine that breaks apart shows every piece again.
    detail.restore();
    expect(bolt.visible).toBe(true);
    expect(hull.layers.mask).toBe(1);
    detail.dispose();
  });
});
