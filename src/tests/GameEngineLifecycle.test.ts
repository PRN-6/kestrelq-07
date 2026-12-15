import { describe, expect, it, vi } from 'vitest';

import { parseKestrel } from './parseKestrel';
import { AssetManager } from '@/game/core/AssetManager';
vi.mock('@/game/rendering/InspectionStage', () => ({
  InspectionStage: class {
    readonly setActive = vi.fn();
    readonly dispose = vi.fn();
  },
}));
vi.mock('@/game/rendering/Renderer', () => {
  return {
    Renderer: class MockRenderer {
      readonly canvas = document.createElement('canvas');
      readonly instance = {
        getContext: () => ({}),
        getPixelRatio: () => 1,
        getSize: (v: { set: (w: number, h: number) => void }) => {
          v.set(1280, 720);
          return v;
        },
        setSize: vi.fn(),
        setPixelRatio: vi.fn(),
        render: vi.fn(),
        dispose: vi.fn(),
        info: {
          render: { calls: 12, triangles: 2400 },
          memory: { geometries: 14, textures: 2 },
        },
        shadowMap: { enabled: true, type: 1, needsUpdate: false },
      };
      width = 1280;
      height = 720;
      effectivePixelRatio = 1;

      constructor(container: HTMLElement) {
        this.canvas.setAttribute('data-testid', 'game-canvas');
        container.appendChild(this.canvas);
      }

      setExposure = vi.fn();
      applyQualityConfig = vi.fn();
      setSize = vi.fn((w: number, h: number) => {
        this.width = w;
        this.height = h;
      });
      render = vi.fn();
      getDrawStats = vi.fn(() => ({
        drawCalls: 12,
        triangles: 2400,
        geometries: 14,
        textures: 2,
      }));
      getHardwareInfo = vi.fn(() => ({
        api: 'WebGL 2.0 (Test Stub)',
        vendor: 'Vitest',
        renderer: 'MockRenderer',
        pixelRatio: 1,
        viewportWidth: 1280,
        viewportHeight: 720,
      }));
      dispose = vi.fn(() => {
        this.canvas.remove();
      });
    },
  };
});

vi.mock('@/game/rendering/PostProcessing', () => {
  return {
    PostProcessing: class MockPostProcessing {
      isEnabled = false;
      isBloomEnabled = false;
      setActiveCamera = vi.fn();
      setShockFronts = vi.fn();
      setRush = vi.fn();
      limitSamples = vi.fn();
      applyQualityConfig = vi.fn();
      setSize = vi.fn();
      render = vi.fn();
      dispose = vi.fn();
    },
  };
});

import { GameEngine, type EngineSettingsPayload } from '@/game/core/GameEngine';
import type { PlayerMechProxy } from '@/game/entities/player/PlayerMechProxy';
import { PILOT_SPAWNS } from '@/game/siege/FortressPlan';
import { GODOWN_SPAWNS } from '@/game/world/environments/Godown';

const BASE_SETTINGS: EngineSettingsPayload = {
  timeOfDay: 'day',
  weather: 'clear',
  qualityPreset: 'high',
  resolutionScale: 1,
  exposure: 1.05,
  shadowsEnabled: true,
  postProcessingEnabled: false,
  physicsDebug: false,
  mouseSensitivity: 1,
  invertY: false,
  fov: 62,
  masterVolume: 0.8,
  sfxVolume: 0.85,
  ambienceVolume: 0.6,
  uiVolume: 0.75,
  muted: false,
};

describe('GameEngine lifecycle & StrictMode cleanup', () => {
  it('initializes, transitions states, resizes, and cleans up repeatedly without leaks', async () => {
    const modelLoad = vi.spyOn(AssetManager.prototype, 'loadGLTF').mockImplementation(parseKestrel);
    const container = document.createElement('div');
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    // Cycle 1: full initialize -> enterSandbox -> pause -> resume -> resize -> dispose
    const engine1 = new GameEngine(container, BASE_SETTINGS);
    const phases: string[] = [];
    engine1.events.on('phase:changed', ({ current }) => phases.push(current));

    await engine1.initialize();
    expect(phases).toEqual(['loading', 'menu']);
    expect(container.querySelectorAll('[data-testid="game-canvas"]')).toHaveLength(1);

    // A siege begins in the fortress, free roam behind the doors of the godown.
    const pilot = () => {
      const mech = Reflect.get(engine1, 'playerMech') as PlayerMechProxy;
      const { x, z } = mech.object3D.position;
      return { x, z };
    };
    engine1.startSiege();
    expect(pilot()).toEqual({ x: PILOT_SPAWNS[0]!.x, z: PILOT_SPAWNS[0]!.z });
    engine1.returnToMainMenu();
    engine1.enterSandbox();
    expect(engine1.currentPhase).toBe('playing');
    expect(pilot()).toEqual({ x: GODOWN_SPAWNS[0]!.x, z: GODOWN_SPAWNS[0]!.z });

    engine1.openSettings();
    expect(engine1.currentPhase).toBe('settings');
    engine1.closeSettings();
    expect(engine1.currentPhase).toBe('playing');

    engine1.pause();
    expect(engine1.currentPhase).toBe('paused');

    engine1.openSettings();
    expect(engine1.currentPhase).toBe('settings');
    engine1.closeSettings();
    expect(engine1.currentPhase).toBe('paused');

    engine1.resume();
    expect(engine1.currentPhase).toBe('playing');

    // The cockpit survives a sandbox reset; the hangar always starts outside.
    const views: string[] = [];
    engine1.events.on('camera:modeChanged', ({ mode }) => views.push(mode));
    engine1.toggleCockpit();
    engine1.resetSandbox();
    engine1.toggleCockpit();
    engine1.toggleCameraMode();
    engine1.toggleCockpit();
    engine1.returnToMainMenu();
    expect(views).toEqual(['cockpit', 'third-person', 'debug-orbit', 'cockpit', 'third-person']);
    engine1.enterSandbox();

    engine1.resize(1920, 1080);
    engine1.dispose();
    expect(engine1.isDisposed).toBe(true);
    expect(container.querySelectorAll('[data-testid="game-canvas"]')).toHaveLength(0);

    // Cycle 2: simulate React StrictMode unmount mid-async-init followed by immediate remount
    const strictMount1 = new GameEngine(container, BASE_SETTINGS);
    const initPromise1 = strictMount1.initialize();
    strictMount1.dispose();
    await initPromise1;
    expect(container.querySelectorAll('[data-testid="game-canvas"]')).toHaveLength(0);

    const strictMount2 = new GameEngine(container, BASE_SETTINGS);
    await strictMount2.initialize();
    expect(strictMount2.currentPhase).toBe('menu');
    expect(container.querySelectorAll('[data-testid="game-canvas"]')).toHaveLength(1);

    strictMount2.dispose();
    expect(container.querySelectorAll('[data-testid="game-canvas"]')).toHaveLength(0);

    modelLoad.mockRestore();
    rafSpy.mockRestore();
    cancelSpy.mockRestore();
  }, 60000);
});
