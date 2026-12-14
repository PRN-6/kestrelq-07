import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AssetManager, MODEL_CONVENTIONS } from '@/game/core/AssetManager';

describe('AssetManager', () => {
  it('defines Blender-ready model conventions and deduplicates/disposes texture loads', async () => {
    const manager = new AssetManager();
    expect(MODEL_CONVENTIONS.unitsPerMeter).toBe(1);
    expect(MODEL_CONVENTIONS.upAxis).toBe('+Y');
    expect(MODEL_CONVENTIONS.forwardAxis).toBe('-Z');

    const fakeTex: THREE.Texture<HTMLImageElement> = new THREE.Texture<HTMLImageElement>();
    const disposeSpy = vi.spyOn(fakeTex, 'dispose');

    // Mock underlying textureLoader.load to test caching + disposal lifecycle deterministically
    const loader = (manager as unknown as { textureLoader: THREE.TextureLoader }).textureLoader;
    const loadSpy = vi.spyOn(loader, 'load').mockImplementation((_url, onLoad) => {
      setTimeout(() => onLoad?.(fakeTex), 0);
      return fakeTex;
    });

    const [t1, t2] = await Promise.all([
      manager.loadTexture('/assets/textures/test.png'),
      manager.loadTexture('/assets/textures/test.png'),
    ]);

    expect(t1).toBe(t2);
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(manager.hasCached('/assets/textures/test.png')).toBe(true);
    expect(manager.loadedCount).toBe(1);

    manager.releaseAsset('/assets/textures/test.png');
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(manager.loadedCount).toBe(0);

    manager.dispose();
  });
});
