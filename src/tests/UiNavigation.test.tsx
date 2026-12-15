import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TITAN_MISSION_ENABLED } from '@/config/features';
import { GameEngine } from '@/game/core/GameEngine';
import { FIRST_ROUND } from '@/game/arena/ArenaMatch';
import { inviteUrlFor, parseRoomCode } from '@/game/net/invite';
import { DebriefScreen } from '@/ui/menus/DebriefScreen';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { SandboxHud } from '@/ui/hud/SandboxHud';
import { HuntHud } from '@/ui/hud/HuntHud';
import { KestrelBay } from '@/ui/menus/KestrelBay';
import { SettingsPanel } from '@/ui/menus/SettingsPanel';
import { WeaponReadout } from '@/ui/hud/WeaponReadout';

afterEach(() => {
  useGameStore.getState().resetStoreForNewEngine();
  vi.unstubAllGlobals();
});

describe('UI navigation, exit controls & co-op HUD', () => {
  it('opens a two-seat arena, gates deployment and shows the duel HUD and rematch', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const engine = new GameEngine(host, useSettingsStore.getState());
    const deploy = vi.spyOn(engine, 'deployRoom');
    const store = useGameStore.getState();
    store.setEngineInstance(engine);
    const root = createRoot(host);
    const button = (text: string) =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
    const link = inviteUrlFor('K7M3P', true);
    expect(parseRoomCode(link)).toBe('K7M3P');
    expect(new URL(link).searchParams.get('mode')).toBe('arena');
    try {
      act(() => root.render(<KestrelBay />));
      act(() => button('1v1 Arena').click());
      expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Switchyard');
      const pilots = [
        { id: 0, name: 'Alpha', mech: 'q07' as const, hull: 100, down: false },
        { id: 1, name: 'Bravo', mech: 'sniper' as const, hull: 100, down: false },
      ];
      const room = {
        ...store.room,
        active: true,
        arena: true,
        code: 'K7M3P',
        isHost: true,
        selfId: 0,
      };
      act(() => store.setRoom({ ...room, players: pilots.slice(0, 1) }));
      expect(button('Waiting for friend').disabled).toBe(true);
      const copied = Promise.resolve();
      const writeText = vi.fn(() => copied);
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      await act(async () => {
        button('Copy Invite Link').click();
        await copied;
      });
      expect(writeText).toHaveBeenCalledWith(link);
      expect(button('Invite Link Copied')).toBeTruthy();
      act(() => store.setRoom({ ...room, players: pilots }));
      act(() => button('Start 1v1').click());
      expect(deploy).toHaveBeenCalledWith('arena');
      vi.spyOn(engine, 'battleMode', 'get').mockReturnValue('arena');
      const score = vi.spyOn(engine, 'arenaInfo', 'get').mockReturnValue(FIRST_ROUND);
      act(() => root.render(<SandboxHud />));
      expect(host.textContent).toContain('Ready in 3');
      expect(host.querySelector('[aria-label="Squad status"]')).toBeNull();
      expect(host.querySelector('[aria-label="Arena score"]')?.textContent).toContain('Bravo');
      score.mockReturnValue({ phase: 'finished', seconds: 0, score: [3, 1], hull: [24, 0] });
      act(() => root.render(<DebriefScreen />));
      expect(host.textContent).toContain('Duel won');
      expect(button('Rematch')).toBeTruthy();
    } finally {
      act(() => root.unmount());
      store.setCoopPanelOpen(false);
    }
  });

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
        { id: 0, name: 'Alpha', mech: 'q07', hull: 100, down: false },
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

  it('exposes and updates all audio channel settings and resets defaults cleanly', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useSettingsStore.getState().resetDefaults();
    const host = document.createElement('div');
    const engine = new GameEngine(host, useSettingsStore.getState());
    useGameStore.getState().setEngineInstance(engine);

    const root = createRoot(host);
    act(() => root.render(<SettingsPanel />));
    try {
      const setSlider = (labelText: string, value: string) => {
        const label = [...host.querySelectorAll('label')].find((el) =>
          el.textContent?.includes(labelText),
        );
        expect(label, labelText).toBeTruthy();
        const input = label!.querySelector('input[type="range"]') as HTMLInputElement;
        expect(input).toBeTruthy();
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        expect(typeof descriptor?.set).toBe('function');
        act(() => {
          descriptor!.set!.call(input, value);
          input.dispatchEvent(new Event('change', { bubbles: true }));
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
      };

      setSlider('Master Audio Gain', '0.5');
      setSlider('Combat & Mech SFX', '0.4');
      setSlider('Rain & Valley Ambience', '0.9');
      setSlider('HUD & Alert Volume', '0.25');

      const muteBtn = [...host.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Audio Output Mute'),
      );
      expect(muteBtn).toBeTruthy();
      act(() => muteBtn!.click());

      expect(useSettingsStore.getState()).toMatchObject({
        masterVolume: 0.5,
        sfxVolume: 0.4,
        ambienceVolume: 0.9,
        uiVolume: 0.25,
        muted: true,
      });

      const restoreBtn = [...host.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Restore Defaults'),
      )!;
      act(() => restoreBtn.click());

      expect(useSettingsStore.getState()).toMatchObject({
        masterVolume: 0.8,
        sfxVolume: 0.85,
        ambienceVolume: 0.6,
        uiVolume: 0.75,
        muted: false,
      });
    } finally {
      act(() => root.unmount());
      useSettingsStore.getState().resetDefaults();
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
      expect(header.querySelector('.k-logo')?.textContent).toContain('KESTREL');
      expect(header.querySelector('.k-roster')).toBeNull();

      const roster = host.querySelector('.k-roster-bar .k-roster')!;
      expect(roster).toBeTruthy();
      expect(roster.textContent).toContain('BR-01');
      expect(roster.textContent).toContain('SN-02');
      expect(roster.textContent).toContain('MB-06');
      expect(roster.textContent).toContain('01 WISP');
      expect(roster.textContent).toContain('03 FUSE');
      expect(roster.textContent).toContain('07 STILETTO');

      const sniperBtn = [...roster.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('SN-02'),
      )!;
      act(() => sniperBtn.click());
      expect(useGameStore.getState().mechId).toBe('sniper');
      expect(host.querySelector('.k-identity h1')?.textContent).toBe('LONGBOW');

      const fuseBtn = [...roster.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('03 FUSE'),
      )!;
      act(() => fuseBtn.click());
      expect(host.querySelector('.k-identity h1')?.textContent).toBe('FUSE');

      host.querySelector<HTMLButtonElement>('button.k-settings')!.click();
      expect(settingsSpy).toHaveBeenCalledOnce();

      const roamBtn = [...header.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Free roam'),
      )!;
      roamBtn.click();
      expect(sandboxSpy).toHaveBeenCalledOnce();

      const defendBtn = [...header.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Defend'),
      )!;
      defendBtn.click();
      expect(siegeSpy).toHaveBeenCalledOnce();
      const huntSpy = vi.spyOn(engine, 'startHunt').mockImplementation(() => {});
      const mission = header.querySelector<HTMLButtonElement>('button.k-launch');
      if (TITAN_MISSION_ENABLED) {
        expect(mission!.textContent).toContain('Main mission');
        mission!.click();
        expect(huntSpy).toHaveBeenCalledOnce();
      } else {
        // The Titan mission is hidden, not removed.
        expect(mission).toBeNull();
        expect(header.textContent).not.toContain('Titan');
      }
    } finally {
      act(() => root.unmount());
      useGameStore.getState().setMechId('q07');
    }
  });

  it('displays class-specific weapon labels in WeaponReadout', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const engine = new GameEngine(host, useSettingsStore.getState());
    useGameStore.getState().setEngineInstance(engine);
    useGameStore.getState().setMechId('missile');

    const root = createRoot(host);
    act(() => root.render(<WeaponReadout engine={engine} />));
    try {
      expect(host.textContent).toContain('3-Cell Rocket Pod');
    } finally {
      act(() => root.unmount());
    }
  });

  it('tracks Main mission states and opens/closes Bastion fire control cleanly', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const engine = new GameEngine(host, useSettingsStore.getState());
    const consoleSpy = vi.spyOn(engine, 'setHuntConsole').mockImplementation(() => {});
    const fireSpy = vi.spyOn(engine, 'fireBastion').mockImplementation((east, north) => {
      return east === 767 && north === 1624;
    });
    const baseHunt = {
      site: 0,
      phase: 'search' as const,
      remaining: 360,
      scanner: -1,
      scan: 0,
      gunner: -1,
      flight: 0,
      origin: { x: -18, y: 5, z: 139 },
      bearing: 342,
      distance: 620,
      grid: null,
      canFire: false,
      online: true,
      consoleOpen: false,
    };
    vi.spyOn(engine, 'huntInfo', 'get').mockReturnValue(baseHunt);
    useGameStore.getState().setEngineInstance(engine);

    const root = createRoot(host);
    act(() => root.render(<HuntHud engine={engine} />));
    try {
      expect(host.textContent).toContain('01 / Find the Titan');

      act(() =>
        engine.events.emit('hunt:changed', {
          ...baseHunt,
          phase: 'linked',
          remaining: 245,
          scan: 2,
          distance: 140,
          grid: { east: 767, north: 1624 },
          canFire: true,
        }),
      );
      expect(host.textContent).toContain('03 / Grid transmitted');
      expect(host.textContent).toContain('E 0767');
      expect(host.textContent).toContain('N 1624');

      const openBtn = [...host.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Call allied Bastion'),
      )!;
      openBtn.click();
      expect(consoleSpy).toHaveBeenCalledWith(true);

      act(() =>
        engine.events.emit('hunt:changed', {
          ...baseHunt,
          phase: 'linked',
          remaining: 245,
          scan: 2,
          distance: 140,
          grid: { east: 767, north: 1624 },
          canFire: true,
          consoleOpen: true,
        }),
      );

      const eastInput = host.querySelector<HTMLInputElement>('input[name="east"]')!;
      const northInput = host.querySelector<HTMLInputElement>('input[name="north"]')!;
      eastInput.value = '0767';
      northInput.value = '0000';
      const form = host.querySelector('form[aria-label="Bastion fire control"]')!;
      act(() => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(fireSpy).toHaveBeenCalledWith(767, 0);
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Grid mismatch');

      northInput.value = '1624';
      act(() => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(fireSpy).toHaveBeenCalledWith(767, 1624);

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(consoleSpy).toHaveBeenCalledWith(false);
    } finally {
      act(() => root.unmount());
    }
  });
});
