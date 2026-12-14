import { describe, expect, it, vi } from 'vitest';
import { handleRoomRequest, memoryStore } from '../../api/rooms';
import { AssetManager } from '@/game/core/AssetManager';
import type { PeerLink } from '@/game/net/PeerLink';
import { parseKestrel } from './parseKestrel';

const store = memoryStore();
const links = new Map<string, { offerer: PeerLink; answerer?: PeerLink }>();

function makeLinkedPair(id: string): { offerer: PeerLink; answerer: PeerLink } {
  const offerer: PeerLink = {
    onMessage: null,
    onClose: null,
    send(text) {
      queueMicrotask(() => answerer.onMessage?.(text));
    },
    close() {
      answerer.onClose?.();
    },
  };
  const answerer: PeerLink = {
    onMessage: null,
    onClose: null,
    send(text) {
      queueMicrotask(() => offerer.onMessage?.(text));
    },
    close() {
      offerer.onClose?.();
    },
  };
  links.set(id, { offerer, answerer });
  return { offerer, answerer };
}

vi.mock('@/game/net/PeerLink', () => ({
  offerLink: async (_ice: unknown, getAnswer: (offer: string) => Promise<string>) => {
    const token = `link-${Math.random().toString(36).slice(2)}`;
    const { offerer } = makeLinkedPair(token);
    await getAnswer(token);
    return offerer;
  },
  answerLink: (_ice: unknown, offer: string) => {
    const pair = links.get(offer);
    if (!pair) return Promise.reject(new Error('missing offer'));
    return Promise.resolve({
      description: offer,
      ready: Promise.resolve(pair.answerer!),
      cancel: () => pair.answerer?.close(),
    });
  },
}));

vi.mock('@/game/rendering/InspectionStage', () => ({
  InspectionStage: class {
    readonly setActive = vi.fn();
    readonly dispose = vi.fn();
  },
}));

vi.mock('@/game/rendering/Renderer', () => ({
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
        render: { calls: 10, triangles: 1200 },
        memory: { geometries: 10, textures: 2 },
      },
      shadowMap: { enabled: true, type: 1, needsUpdate: false },
    };
    width = 1280;
    height = 720;
    effectivePixelRatio = 1;
    constructor(container: HTMLElement) {
      container.appendChild(this.canvas);
    }
    setExposure = vi.fn();
    applyQualityConfig = vi.fn();
    setSize = vi.fn();
    render = vi.fn();
    getDrawStats = vi.fn(() => ({ drawCalls: 10, triangles: 1200, geometries: 10, textures: 2 }));
    getHardwareInfo = vi.fn(() => ({
      api: 'WebGL 2.0 (Test)',
      vendor: 'Vitest',
      renderer: 'Mock',
      pixelRatio: 1,
      viewportWidth: 1280,
      viewportHeight: 720,
    }));
    dispose = vi.fn(() => this.canvas.remove());
  },
}));

vi.mock('@/game/rendering/PostProcessing', () => ({
  PostProcessing: class {
    isEnabled = false;
    isBloomEnabled = false;
    setActiveCamera = vi.fn();
    applyQualityConfig = vi.fn();
    setSize = vi.fn();
    render = vi.fn();
    dispose = vi.fn();
  },
}));

import { GameEngine, type EngineSettingsPayload } from '@/game/core/GameEngine';

const SETTINGS: EngineSettingsPayload = {
  qualityPreset: 'high',
  resolutionScale: 1,
  exposure: 1,
  shadowsEnabled: false,
  postProcessingEnabled: false,
  physicsDebug: false,
  mouseSensitivity: 1,
  invertY: false,
  fov: 62,
  masterVolume: 0.8,
  sfxVolume: 0.8,
  ambienceVolume: 0.6,
  uiVolume: 0.7,
  muted: true,
};

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

describe('GameEngine co-op session lifecycle', () => {
  it('connects host and guest engines, deploys together, keeps battle running on pause, resets, and cleans up on host leave', async () => {
    const modelLoad = vi.spyOn(AssetManager.prototype, 'loadGLTF').mockImplementation(parseKestrel);
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const rawBody = typeof init?.body === 'string' ? init.body : '{}';
      const parsed = JSON.parse(rawBody);
      try {
        const result = await handleRoomRequest(parsed, store);
        return new Response(JSON.stringify(result), { status: 200 });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.code ?? 'failed' }), {
          status: err.status ?? 400,
        });
      }
    });

    const hostContainer = document.createElement('div');
    const guestContainer = document.createElement('div');
    const host = new GameEngine(hostContainer, SETTINGS);
    const guest = new GameEngine(guestContainer, SETTINGS);

    await Promise.all([host.initialize(), guest.initialize()]);

    const code = await host.createRoom('Alpha');
    expect(code).toHaveLength(5);
    expect(host.roomState).toMatchObject({ active: true, isHost: true, code });

    await guest.joinRoom(code, 'Bravo');
    await flush();

    expect(host.roomState.players.map((p) => p.name)).toEqual(['Alpha', 'Bravo']);
    expect(guest.roomState.players.map((p) => p.name)).toEqual(['Alpha', 'Bravo']);

    // Host deploys squad -> both engines enter 'playing'.
    host.deployRoom();
    await flush();
    expect(host.currentPhase).toBe('playing');
    expect(guest.currentPhase).toBe('playing');
    expect(host.roomState.inBattle).toBe(true);
    expect(guest.roomState.inBattle).toBe(true);

    // Step simulation on both engines to verify state + legion sync without errors.
    const hostLoop = (host as any).gameLoop;
    const guestLoop = (guest as any).gameLoop;
    for (let i = 1; i <= 10; i++) {
      hostLoop.tick(i * 50);
      guestLoop.tick(i * 50);
      await flush();
    }

    // Guest pausing in co-op must keep GameLoop running so battle doesn't freeze.
    guest.pause();
    expect(guest.currentPhase).toBe('paused');
    expect(guestLoop.isPaused).toBe(false);
    guest.resume();
    expect(guest.currentPhase).toBe('playing');

    // Host pause also keeps GameLoop running in co-op.
    host.pause();
    expect(host.currentPhase).toBe('paused');
    expect(hostLoop.isPaused).toBe(false);
    host.resume();

    // Host reset propagates cleanly to guest.
    host.resetSandbox();
    await flush();
    expect(guest.currentPhase).toBe('playing');

    // Host leaving returns guest to menu with closedReason === 'host-left'.
    host.leaveRoom();
    await flush();
    expect(host.roomState.active).toBe(false);
    expect(guest.roomState.active).toBe(false);
    expect(guest.roomState.closedReason).toBe('host-left');
    expect(guest.currentPhase).toBe('menu');

    host.dispose();
    guest.dispose();
    fetchSpy.mockRestore();
    modelLoad.mockRestore();
    rafSpy.mockRestore();
    cancelSpy.mockRestore();
  }, 30000);
});
