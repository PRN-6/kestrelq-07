import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { GameEngine } from '@/game/core/GameEngine';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { ReticleTelemetry } from '@/types/engine';
import { SandboxHud } from '@/ui/hud/SandboxHud';
import { CITY, DISTRICTS, SERVICE_STOPS } from '@/game/world/Frontier';

const ready: ReticleTelemetry = {
  scopeZoom: 0,
  thermal: false,
  ability: { activeSeconds: 0, cooldownSeconds: 0, armed: false },
  weapon: 'cannon',
  cannonReadyRatio: 1,
  minigunBurstRemaining: 124,
  heat: 0,
  spin: 0,
  overheated: false,
  grappleLeft: 'ready',
  grappleRight: 'ready',
  visible: true,
  aiming: false,
  aligned: true,
  outOfElevationLimits: false,
  rangeMeters: 25,
  gunOffsetPxX: 0,
  gunOffsetPxY: 0,
};

afterEach(() => {
  useGameStore.getState().resetStoreForNewEngine();
  vi.unstubAllGlobals();
});

it('shows the selected scope mode and removes it when aim is released', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const engine = new GameEngine(host, useSettingsStore.getState());
  useGameStore.setState({ engineInstance: engine, mechId: 'sniper' });
  const root = createRoot(host);
  act(() => root.render(<SandboxHud />));
  try {
    const scoped = { ...ready, aiming: true, scopeZoom: 8, thermal: true };
    act(() => engine.events.emit('reticle:updated', scoped));
    expect(host.querySelector('.hud-scope-mode')?.textContent).toContain('8× Thermal');
    act(() => engine.events.emit('reticle:updated', { ...scoped, thermal: false }));
    expect(host.querySelector('.hud-scope-mode')?.textContent).toContain('8× Optical');
    act(() => engine.events.emit('reticle:updated', ready));
    expect(host.querySelector('.hud-scope')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it('tracks cleared districts and repair pads on the live free roam map', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const engine = new GameEngine(host, useSettingsStore.getState());
  useGameStore.getState().setEngineInstance(engine);
  const root = createRoot(host);
  const info = {
    occupied: new Set(DISTRICTS.map((d) => d.name)),
    position: { ...SERVICE_STOPS[0], y: 1.3 },
    allies: [],
    heading: -90,
    sector: null,
    repairing: true,
  };
  act(() => root.render(<SandboxHud />));
  try {
    act(() => engine.events.emit('patrol:map', info));
    expect(host.textContent).toContain('W 270°');
    expect(host.textContent).toContain('Repairing');
    act(() => engine.events.emit('patrol:toggleMap', undefined));
    expect(host.textContent).toContain('0 / 8 districts cleared');
    expect(host.textContent).toContain(CITY.name);
    for (const { name } of DISTRICTS) expect(host.textContent).toContain(name);
    act(() => engine.events.emit('patrol:map', { ...info, occupied: new Set() }));
    expect(host.textContent).toContain('8 / 8 districts cleared');
    act(() => engine.events.emit('sandbox:reset', { timestamp: 0 }));
    expect(host.querySelector('[aria-label="Free roam map"]')).toBeNull();
    act(() =>
      engine.events.emit('patrol:map', { ...info, position: { x: CITY.x, y: 1.3, z: CITY.z } }),
    );
    expect(host.textContent).toContain(CITY.name);
  } finally {
    act(() => root.unmount());
  }
});

it('keeps hull, grapple and ammo in sync and releases all subscriptions when play ends', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const engine = new GameEngine(host, useSettingsStore.getState());
  const settings = vi.spyOn(engine, 'openSettings').mockImplementation(() => {});
  const select = vi.spyOn(engine, 'selectWeapon').mockImplementation(() => {});
  useGameStore.getState().setEngineInstance(engine);
  const root = createRoot(host);
  const { events } = engine;
  const listeners = events.listenerCount();
  act(() => root.render(<SandboxHud />));
  try {
    const gear = host.querySelector<HTMLButtonElement>('button[aria-label="System settings"]')!;
    const cannon = host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="1"]')!;
    const minigun = host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="2"]')!;
    gear.click();
    expect(settings).toHaveBeenCalledOnce();
    minigun.click();
    expect(select).toHaveBeenCalledWith('minigun');

    act(() => events.emit('reticle:updated', ready));
    expect(cannon.getAttribute('aria-pressed')).toBe('true');
    expect(cannon.textContent).toContain('Loaded01');
    expect(minigun.textContent).toContain('Burst124');

    act(() => {
      events.emit('combat:defense', {
        ...engine.playerDefense,
        hull: 23,
        incoming: 1,
        shieldSeconds: 0,
      });
      events.emit('reticle:updated', {
        ...ready,
        cannonReadyRatio: 0.4,
        weapon: 'minigun',
        minigunBurstRemaining: 90,
        grappleLeft: 'attached',
      });
    });
    expect(host.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('23');
    expect(host.textContent).toContain('Incoming');
    expect(host.textContent).toContain('Latched');
    expect(cannon.textContent).toContain('Reloading00');
    expect(minigun.getAttribute('aria-pressed')).toBe('true');
    expect(minigun.textContent).toContain('Burst90');

    act(() =>
      events.emit('reticle:updated', {
        ...ready,
        weapon: 'minigun',
        minigunBurstRemaining: 0,
        overheated: true,
        heat: 1,
      }),
    );
    expect(minigun.textContent).toContain('Cooling00');
    expect(cannon.textContent).toContain('Loaded01');
  } finally {
    act(() => root.unmount());
    expect(events.listenerCount()).toBe(listeners);
  }
});
