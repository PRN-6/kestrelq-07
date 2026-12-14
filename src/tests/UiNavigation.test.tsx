import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameEngine } from '@/game/core/GameEngine';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { SandboxHud } from '@/ui/hud/SandboxHud';
import { KestrelBay } from '@/ui/menus/KestrelBay';
import { SettingsPanel } from '@/ui/menus/SettingsPanel';

afterEach(() => {
  useGameStore.getState().resetStoreForNewEngine();
  vi.unstubAllGlobals();
});

describe('UI navigation, exit controls & co-op HUD', () => {
  it('shows Pause/Menu button and Co-op squad status in SandboxHud', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const engine = new GameEngine(host, useSettingsStore.getState());
    const pauseSpy = vi.spyOn(engine, 'pause').mockImplementation(() => {});
    useGameStore.getState().setEngineInstance(engine);
    useGameStore.getState().setRoom({
      active: true,
      code: 'K7M3P',
      isHost: true,
      selfId: 0,
      inBattle: true,
      players: [
        { id: 0, name: 'Alpha', mech: 'm1a4', hull: 100, down: false },
        { id: 1, name: 'Bravo', mech: 'q07', hull: 42, down: false },
      ],
      closedReason: null,
    });

    const root = createRoot(host);
    act(() => root.render(<SandboxHud />));
    try {
      const menuBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="Pause or exit menu"]',
      )!;
      expect(menuBtn).toBeTruthy();
      menuBtn.click();
      expect(pauseSpy).toHaveBeenCalledOnce();

      expect(host.textContent).toContain('Room K7M3P · 2/4');
      expect(host.textContent).toContain('Alpha [H]');
      expect(host.textContent).toContain('Bravo');
      expect(host.textContent).toContain('42%');
    } finally {
      act(() => root.unmount());
    }
  });

  it('shows Exit to Hangar / Leave Room & Exit in SettingsPanel during battle and closes on Escape', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const engine = new GameEngine(host, useSettingsStore.getState());
    vi.spyOn(engine, 'settingsOpenedFromBattle', 'get').mockReturnValue(true);
    const closeSpy = vi.spyOn(engine, 'closeSettings').mockImplementation(() => {});
    const exitSpy = vi.spyOn(engine, 'returnToMainMenu').mockImplementation(() => {});
    useGameStore.getState().setEngineInstance(engine);

    const root = createRoot(host);
    act(() => root.render(<SettingsPanel />));
    try {
      const closeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
      expect(closeBtn).toBeTruthy();
      closeBtn.click();
      expect(closeSpy).toHaveBeenCalledTimes(1);

      const buttons = [...host.querySelectorAll('button')];
      const exitBtn = buttons.find((b) => b.textContent?.includes('Exit to Hangar'));
      expect(exitBtn).toBeTruthy();
      exitBtn!.click();
      expect(exitSpy).toHaveBeenCalledTimes(1);

      // Co-op mode labels the exit action Leave Room & Exit.
      act(() => {
        useGameStore.getState().setRoom({
          active: true,
          code: 'K7M3P',
          isHost: false,
          selfId: 1,
          inBattle: true,
          players: [],
          closedReason: null,
        });
      });
      expect(host.textContent).toContain('Leave Room & Exit');

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
      });
      expect(closeSpy).toHaveBeenCalledTimes(2);
    } finally {
      act(() => root.unmount());
    }
  });

  it('keeps the hangar header uncrowded and shows all inspection subjects cleanly', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const engine = new GameEngine(host, useSettingsStore.getState());
    const sandboxSpy = vi.spyOn(engine, 'enterSandbox').mockImplementation(() => {});
    const siegeSpy = vi.spyOn(engine, 'startSiege').mockImplementation(() => {});
    const settingsSpy = vi.spyOn(engine, 'openSettings').mockImplementation(() => {});
    useGameStore.getState().setEngineInstance(engine);

    const root = createRoot(host);
    act(() => root.render(<KestrelBay />));
    try {
      const header = host.querySelector('header')!;
      expect(header).toBeTruthy();
      expect(header.querySelector('.k-roster')).toBeNull();

      const roster = host.querySelector('.k-roster-bar .k-roster')!;
      expect(roster).toBeTruthy();
      expect(roster.textContent).toContain('01 AMEISE');
      expect(roster.textContent).toContain('03 MINE');
      expect(roster.textContent).toContain('07 PHÖNIX');

      const mineBtn = [...roster.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('03 MINE'),
      )!;
      act(() => mineBtn.click());
      expect(host.querySelector('.k-identity h1')?.textContent).toBe('SELF-PROPELLED MINE');

      host.querySelector<HTMLButtonElement>('button.k-settings')!.click();
      expect(settingsSpy).toHaveBeenCalledOnce();

      const roamBtn = [...header.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Free roam'),
      )!;
      roamBtn.click();
      expect(sandboxSpy).toHaveBeenCalledOnce();

      const defendBtn = header.querySelector<HTMLButtonElement>('button.k-launch')!;
      defendBtn.click();
      expect(siegeSpy).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
    }
  });
});
