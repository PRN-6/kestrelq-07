import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { GameEngine } from '@/game/core/GameEngine';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { ReticleTelemetry } from '@/types/engine';
import { SandboxHud } from '@/ui/hud/SandboxHud';

const ready: ReticleTelemetry = {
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
