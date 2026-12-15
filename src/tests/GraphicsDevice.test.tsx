import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import {
  createGameContext,
  describeGraphicsDevice,
  discoverGraphicsAdapters,
} from '@/game/rendering/GraphicsDevice';
import type { EngineStats } from '@/types/engine';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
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

  it('forwards selected powerPreference to createGameContext and discovers multi-GPU adapters', async () => {
    const canvas = document.createElement('canvas');
    const ctx = {} as WebGL2RenderingContext;
    const request = vi.spyOn(canvas, 'getContext').mockReturnValue(ctx);
    expect(createGameContext(canvas, 'low-power')).toEqual({ context: ctx, fallback: false });
    expect(request).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ powerPreference: 'low-power' }),
    );
    request.mockRestore();

    const loseCalls: number[] = [];
    const createEl = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = createEl(tag);
      if (tag === 'canvas') {
        vi.spyOn(el as HTMLCanvasElement, 'getContext').mockImplementation(((
          _kind: string,
          attrs?: WebGLContextAttributes,
        ) => {
          const pref = attrs?.powerPreference ?? 'default';
          const rendererName =
            pref === 'high-performance'
              ? 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)'
              : pref === 'low-power'
                ? arc
                : 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
          return {
            RENDERER: 0x1f01,
            getExtension: (name: string) => {
              if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
              if (name === 'WEBGL_lose_context') return { loseContext: () => loseCalls.push(1) };
              return null;
            },
            getParameter: () => rendererName,
          } as unknown as WebGL2RenderingContext;
        }) as HTMLCanvasElement['getContext']);
      }
      return el;
    });

    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: vi.fn((opts?: { powerPreference?: string }) =>
          Promise.resolve({
            info: {
              description:
                opts?.powerPreference === 'high-performance'
                  ? 'NVIDIA GeForce RTX 4060 Laptop GPU'
                  : 'Intel Arc 130V GPU (8GB)',
            },
          }),
        ),
      },
    });

    try {
      const result = await discoverGraphicsAdapters();
      expect(result.distinctWebglGpus).toEqual([
        'NVIDIA GeForce RTX 4060 Laptop GPU',
        'Intel UHD Graphics',
        'Intel Arc 130V GPU (8GB)',
      ]);
      expect(result.webgpuAdapters).toEqual([
        'NVIDIA GeForce RTX 4060 Laptop GPU',
        'Intel Arc 130V GPU (8GB)',
      ]);
      expect(loseCalls).toHaveLength(3);
    } finally {
      createSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('lets the user select a GPU adapter in SettingsPanel and reboots the engine to apply it', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const rebootBefore = useGameStore.getState().rebootToken;

    useSettingsStore.getState().resetDefaults();
    useGameStore.getState().setStats({
      rendererInfo: {
        api: 'WebGL 2.0',
        vendor: 'Intel',
        renderer: arc,
        gpuName: 'Intel Arc 130V GPU (8GB)',
        graphicsMode: 'standard',
        powerPreference: 'high-performance',
        pixelRatio: 1,
        viewportWidth: 1280,
        viewportHeight: 720,
      },
    } as EngineStats);

    try {
      act(() => root.render(<SettingsPanel />));
      const select = host.querySelector<HTMLSelectElement>(
        'select[aria-label="Select GPU Adapter"]',
      )!;
      expect(select).toBeTruthy();
      expect(select.value).toBe('high-performance');

      act(() => {
        select.value = 'low-power';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });

      expect(useSettingsStore.getState().gpuPreference).toBe('low-power');
      expect(host.textContent).toContain('Restart engine to switch WebGL adapter.');

      const switchBtn = [...host.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Switch & Restart'),
      )!;
      expect(switchBtn).toBeTruthy();
      act(() => switchBtn.click());
      expect(useGameStore.getState().rebootToken).toBe(rebootBefore + 1);
    } finally {
      act(() => root.unmount());
      useSettingsStore.getState().resetDefaults();
      useGameStore.getState().resetStoreForNewEngine();
      vi.unstubAllGlobals();
    }
  });
});
