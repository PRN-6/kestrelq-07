import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { createGameContext, describeGraphicsDevice } from '@/game/rendering/GraphicsDevice';
import type { EngineStats } from '@/types/engine';
import { useGameStore } from '@/stores/useGameStore';
import { SettingsPanel } from '@/ui/menus/SettingsPanel';

const arc =
  'ANGLE (Intel, Intel(R) Arc(TM) 130V GPU (8GB) (0x000064A0) Direct3D11 vs_5_0 ps_5_0, D3D11)';

describe('WebGL device selection', () => {
  it('asks for high performance on the game canvas before accepting a slower context', () => {
    const canvas = document.createElement('canvas');
    const context = {} as WebGL2RenderingContext;
    const request = vi.spyOn(canvas, 'getContext').mockReturnValue(context);
    expect(createGameContext(canvas)).toEqual({ context, fallback: false });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: true,
      }),
    );
  });

  it('retains the high-performance request when the strict attempt fails', () => {
    const canvas = document.createElement('canvas');
    const context = {} as WebGL2RenderingContext;
    const request = vi
      .spyOn(canvas, 'getContext')
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(context);
    expect(createGameContext(canvas)).toEqual({ context, fallback: true });
    expect(request).toHaveBeenNthCalledWith(
      2,
      'webgl2',
      expect.objectContaining({
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: false,
      }),
    );
    expect(describeGraphicsDevice(arc, true).graphicsMode).toBe('compatibility');
    request.mockReturnValue(null);
    expect(() => createGameContext(canvas)).toThrow('WebGL 2 is unavailable');
  });

  it('uses the reported GPU model and respects hidden adapter names', () => {
    expect(describeGraphicsDevice(arc, false)).toEqual({
      gpuName: 'Intel Arc 130V GPU (8GB)',
      graphicsMode: 'standard',
    });
    expect(describeGraphicsDevice('WebKit WebGL', false).gpuName).toBeNull();
    expect(describeGraphicsDevice('NVIDIA GeForce RTX 4060 Laptop GPU', false).gpuName).toBe(
      'NVIDIA GeForce RTX 4060 Laptop GPU',
    );
    expect(
      describeGraphicsDevice(
        'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)',
        false,
      ).gpuName,
    ).toBe('Apple M3');
  });

  it('warns about software rendering and clears the warning when the adapter changes', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const report = (renderer: string) =>
      useGameStore.getState().setStats({
        rendererInfo: { renderer, ...describeGraphicsDevice(renderer, false) },
      } as EngineStats);
    try {
      report('Google SwiftShader');
      act(() => root.render(<SettingsPanel />));
      expect(host.textContent).toContain('rendering on the CPU');
      act(() => report(arc));
      expect(host.textContent).toContain('Intel Arc 130V GPU (8GB)');
      expect(host.textContent).not.toContain('rendering on the CPU');
    } finally {
      act(() => root.unmount());
      useGameStore.getState().resetStoreForNewEngine();
      vi.unstubAllGlobals();
    }
  });
});
