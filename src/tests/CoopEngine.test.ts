import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRoomRequest, memoryStore } from '../../api/rooms';
import { AssetManager } from '@/game/core/AssetManager';
import type { PeerLink } from '@/game/net/PeerLink';
import { PILOT_SPAWNS } from '@/game/siege/FortressPlan';
import { SITES } from '@/game/hunt/HuntMission';
import { arenaSpawn, YARD_Z } from '@/game/arena/Switchyard';
import { heightAt } from '@/game/world/terrain/Valley';
import { SERVICE_STOPS } from '@/game/world/Frontier';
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
    setShockFronts = vi.fn();
    setRush = vi.fn();
    limitSamples = vi.fn();
    applyQualityConfig = vi.fn();
    setSize = vi.fn();
    render = vi.fn();
    dispose = vi.fn();
  },
}));

import { GameEngine, type EngineSettingsPayload } from '@/game/core/GameEngine';

const SETTINGS: EngineSettingsPayload = {
  timeOfDay: 'day',
  weather: 'clear',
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

/** Two engines that only lack a graphics card and a real network. */
async function twoEngines(
  guestMech: EngineSettingsPayload['mechId'] = 'q07',
): Promise<{ host: GameEngine; guest: GameEngine }> {
  vi.spyOn(AssetManager.prototype, 'loadGLTF').mockImplementation(parseKestrel);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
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
  const host = new GameEngine(document.createElement('div'), SETTINGS);
  const guest = new GameEngine(document.createElement('div'), { ...SETTINGS, mechId: guestMech });
  await Promise.all([host.initialize(), guest.initialize()]);
  return { host, guest };
}

afterEach(() => vi.restoreAllMocks());

describe('GameEngine co-op session lifecycle', () => {
  it('plays a private 1v1 through side swaps, a guest win, rematch and disconnect', async () => {
    const { host, guest } = await twoEngines();
    const inner = (engine: GameEngine) => engine as any;
    let now = 0;
    const run = async (seconds: number) => {
      for (const end = now + seconds * 1000; now < end;) {
        now += 50;
        inner(host).gameLoop.tick(now);
        inner(guest).gameLoop.tick(now);
        await Promise.resolve();
      }
    };
    try {
      const code = await host.createRoom('Alpha', true);
      host.deployRoom('arena');
      expect(host.currentPhase).toBe('menu');
      await guest.joinRoom(code, 'Bravo');
      await flush();
      expect(guest.roomState.arena).toBe(true);
      host.deployRoom('patrol');
      expect(host.currentPhase).toBe('menu');
      host.deployRoom('arena');
      await flush();
      await run(0.45);
      for (const engine of [host, guest]) {
        expect(engine.battleMode).toBe('arena');
        expect(engine.combatStatus.hostilesTotal).toBe(0);
        expect(engine.arenaInfo?.phase).toBe('countdown');
        expect(inner(engine).cameraController.yawRadians).toBe(engine === host ? 0 : Math.PI);
      }
      await run(3);
      const shoot = async (engine: GameEngine) => {
        const sign = engine === host ? 1 : -1;
        expect(
          inner(engine).artillerySystem.fire(
            new THREE.Vector3(12, 1.6, YARD_Z + sign * 9),
            new THREE.Vector3(0, 0, -sign),
          ),
        ).toBe(true);
        await run(0.95);
        expect(guest.arenaInfo).toEqual(host.arenaInfo);
      };
      for (let round = 1; round <= 3; round++) {
        expect(host.arenaInfo?.phase).toBe('live');
        for (const [seat, engine] of [host, guest].entries()) {
          const spawn = arenaSpawn(seat, round);
          expect(inner(engine).playerMech.getPositionSnapshot().z).toBeCloseTo(spawn.z);
          expect(engine.playerDefense.hull).toBe(100);
          // Move the two mechs into an open lane and exchange actual shells.
          inner(engine).playerMech.resetToSpawn(seat, {
            x: 12,
            y: 1.34,
            z: YARD_Z + (seat ? -12 : 12),
          });
        }
        await run(0.35);
        await shoot(host);
        expect(guest.playerDefense.hull).toBe(66);
        await shoot(guest);
        expect(host.playerDefense.hull).toBe(66);
        await shoot(guest);
        await shoot(guest);
        expect(host.arenaInfo?.score).toEqual([0, round]);
        if (round < 3) {
          expect(guest.arenaInfo?.phase).toBe('break');
          await run(4.65);
        }
      }
      expect(host.currentPhase).toBe('debrief');
      expect(guest.currentPhase).toBe('debrief');
      host.resetSandbox();
      host.resume();
      await run(0.4);
      expect(guest.arenaInfo).toMatchObject({
        phase: 'countdown',
        score: [0, 0],
        hull: [100, 100],
      });
      expect(guest.currentPhase).toBe('playing');
      guest.leaveRoom();
      await flush();
      expect(host.roomState).toMatchObject({
        code,
        active: true,
        inBattle: false,
        closedReason: 'opponent-left',
      });
      for (const engine of [host, guest]) {
        expect(engine.currentPhase).toBe('menu');
        expect(engine.arenaInfo).toBeNull();
        expect(inner(engine).physicsWorld.duelBodies).toBeUndefined();
        expect(inner(engine).scene.getObjectByName('Switchyard · 1v1')).toBeUndefined();
        expect(inner(engine).environment.group.visible).toBe(true);
      }
    } finally {
      host.dispose();
      guest.dispose();
    }
  }, 60000);

  it('connects host and guest engines, deploys together, keeps battle running on pause, resets, and cleans up on host leave', async () => {
    const { host, guest } = await twoEngines();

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

    // Step simulation on both engines to verify state + tide sync without errors.
    const hostLoop = (host as any).gameLoop;
    const guestLoop = (guest as any).gameLoop;
    for (let i = 1; i <= 10; i++) {
      hostLoop.tick(i * 50);
      guestLoop.tick(i * 50);
      await flush();
    }

    // Field repairs belong to the pilot on the pad, even on a guest machine.
    const at = { ...SERVICE_STOPS[1], y: 1.34 };
    const incoming = (guest as any).engagement.incoming;
    incoming.fixedUpdate(6, []);
    incoming.hurt(50, new THREE.Vector3(at.x, at.y, at.z));
    expect(guest.playerDefense.hull).toBe(50);
    (guest as any).playerMech.resetToSpawn(1, at);
    for (let i = 11; i <= 21; i++) {
      hostLoop.tick(i * 50);
      guestLoop.tick(i * 50);
      await Promise.resolve();
    }
    expect(guest.playerDefense.hull).toBeGreaterThan(55);
    expect(host.playerDefense.hull).toBe(100);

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
  }, 60000);

  it('relays the Titan grid to a remote Bastion, shares the outcome and resets the hunt', async () => {
    const { host, guest } = await twoEngines('juggernaut');
    const inner = (engine: GameEngine) => engine as any;
    let now = 0;
    const run = async (seconds: number) => {
      for (const end = now + seconds * 1000; now < end;) {
        now += 50;
        inner(host).gameLoop.tick(now);
        inner(guest).gameLoop.tick(now);
        await Promise.resolve();
      }
    };
    try {
      await guest.joinRoom(await host.createRoom('Scout'), 'Heavy');
      await flush();
      host.deployRoom('hunt');
      await flush();
      await run(0.45);
      expect(guest.huntInfo?.site).toBe(host.huntInfo!.site);
      expect(guest.huntInfo?.phase).toBe('search');
      const approach = () => {
        const site = SITES[host.huntInfo!.site]!;
        const x = site.x,
          z = site.z + 112;
        inner(host).playerMech.resetToSpawn(0, { x, z, y: heightAt(x, z) + 1.6 });
      };
      approach();
      await run(0.55);
      expect(guest.huntInfo?.phase).toBe('charging');
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG' }));
      await run(2.5);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyG' }));
      expect(guest.huntInfo).toMatchObject({
        phase: 'linked',
        canFire: true,
        scanner: 0,
        gunner: 1,
      });
      expect(host.huntInfo?.canFire).toBe(false);
      const { east, north } = guest.huntInfo!.grid!;
      guest.setHuntConsole(true);
      expect(guest.fireBastion(east, north + 1)).toBe(false);
      expect(guest.fireBastion(east, north)).toBe(true);
      await run(7.6);
      for (const engine of [host, guest]) {
        expect(engine.currentPhase).toBe('debrief');
        expect(engine.huntInfo?.phase).toBe('won');
      }
      host.resetSandbox();
      host.resume();
      await flush();
      await run(0.4);
      expect(guest.huntInfo).toMatchObject({ phase: 'search', remaining: 360, grid: null });
      approach();
      await run(0.5);
      inner(host).hunt.state.remaining = 0.05;
      await run(0.55);
      expect(guest.huntInfo?.phase).toBe('nuke');
      await run(10);
      expect(host.huntInfo?.phase).toBe('lost');
      expect(guest.huntInfo?.phase).toBe('lost');
      host.leaveRoom();
      await flush();
      for (const engine of [host, guest]) {
        expect(engine.huntInfo).toBeNull();
        expect(inner(engine).scene.getObjectByName('Tide • Titan')).toBeUndefined();
      }
    } finally {
      host.dispose();
      guest.dispose();
    }
  }, 60000);

  it('fights one and the same siege on both machines, to the end and into the next round', async () => {
    const { host, guest } = await twoEngines();
    await guest.joinRoom(await host.createRoom('Alpha'), 'Bravo');
    await flush();
    host.deployRoom('siege');
    await flush();
    for (const engine of [host, guest]) {
      expect(engine.battleMode).toBe('siege');
      expect(engine.siegeInfo).toMatchObject({ phase: 'prepare', wave: 1, core: 1 });
    }

    const inner = (engine: GameEngine) => engine as any;
    let now = 0;
    const run = async (seconds: number) => {
      for (const end = now + seconds * 1000; now < end;) {
        now += 50;
        inner(host).gameLoop.tick(now);
        inner(guest).gameLoop.tick(now);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    await run(0.5);
    // The guest must not start waves of its own accord: only the host's count matters.
    inner(guest).siege.director.seconds = 0;
    await run(1);
    expect(guest.siegeInfo?.phase).toBe('prepare');

    inner(host).siege.director.seconds = 0;
    await run(5);
    expect(host.siegeInfo?.phase).toBe('assault');
    expect(guest.siegeInfo).toMatchObject({ phase: 'assault', hostiles: host.siegeInfo!.hostiles });
    const fielded = inner(host).enemyUnits.flatMap((unit: any, i: number) =>
      unit.stationed ? [i] : [],
    );
    expect(fielded.length).toBeGreaterThan(0);
    for (const i of fielded) {
      const [ours, theirs] = [host, guest].map((engine) => inner(engine).enemyUnits[i]);
      expect(theirs.stationed).toBe(true);
      const apart = [ours.position.x - theirs.position.x, ours.position.z - theirs.position.z];
      expect(Math.hypot(...apart)).toBeLessThan(3);
    }

    // A shell seen by one player is seen by all, and so is the damage it does.
    inner(host).siege.bombard(
      inner(host).enemyUnits[fielded[0]],
      new THREE.Vector3(PILOT_SPAWNS[0]!.x, 0, PILOT_SPAWNS[0]!.z - 40),
    );
    await run(0.1);
    expect(inner(guest).siege.barrage.inFlight).toBe(1);
    const { fortress } = inner(host).environment;
    fortress.damage(fortress.core, 1200);
    await run(0.6);
    expect(guest.siegeInfo?.core).toBeCloseTo(0.6, 1);

    fortress.damage(fortress.core, 9000);
    await run(6.5);
    expect(host.currentPhase).toBe('debrief');
    expect(guest.currentPhase).toBe('debrief');
    expect(guest.siegeInfo).toMatchObject({ phase: 'lost', core: 0 });

    host.resetSandbox();
    host.resume();
    await run(0.6);
    for (const engine of [host, guest]) {
      expect(engine.currentPhase).toBe('playing');
      expect(engine.siegeInfo).toMatchObject({ phase: 'prepare', wave: 1, core: 1 });
    }
    expect(inner(guest).enemyUnits.some((unit: any) => unit.stationed)).toBe(false);

    host.dispose();
    guest.dispose();
  }, 60000);
});
