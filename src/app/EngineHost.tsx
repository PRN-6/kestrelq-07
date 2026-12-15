import { useEffect, useRef } from 'react';
import { GameEngine, type EngineSettingsPayload } from '@/game/core/GameEngine';
import { attachPilotRecorder } from '@/game/profile/PilotRecorder';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';

interface EngineHostProps {
  rebootToken: number;
}

function selectEngineSettings(
  state: ReturnType<typeof useSettingsStore.getState>,
): EngineSettingsPayload {
  return {
    timeOfDay: state.timeOfDay,
    weather: state.weather,
    mechId: state.mechId ?? 'q07',
    gpuPreference: state.gpuPreference ?? 'high-performance',
    qualityPreset: state.qualityPreset,
    resolutionScale: state.resolutionScale,
    exposure: state.exposure,
    shadowsEnabled: state.shadowsEnabled,
    postProcessingEnabled: state.postProcessingEnabled,
    physicsDebug: state.physicsDebug,
    mouseSensitivity: state.mouseSensitivity,
    invertY: state.invertY,
    fov: state.fov,
    masterVolume: state.masterVolume,
    sfxVolume: state.sfxVolume,
    ambienceVolume: state.ambienceVolume,
    uiVolume: state.uiVolume,
    muted: state.muted,
  };
}

export function EngineHost({ rebootToken }: EngineHostProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const store = useGameStore.getState();
    store.resetStoreForNewEngine();

    const engine = new GameEngine(container, selectEngineSettings(useSettingsStore.getState()));
    engineRef.current = engine;
    store.setEngineInstance(engine);

    const unsubscribers = [
      engine.events.on('phase:changed', ({ current }) => {
        useGameStore.getState().setPhase(current);
      }),
      engine.events.on('loading:progress', (loading) => {
        useGameStore.getState().setLoading(loading);
      }),
      engine.events.on('stats:updated', (stats) => {
        useGameStore.getState().setStats(stats);
      }),
      engine.events.on('camera:modeChanged', ({ mode }) => {
        useGameStore.getState().setCameraMode(mode);
      }),
      engine.events.on('pointerLock:changed', ({ locked }) => {
        useGameStore.getState().setPointerLocked(locked);
      }),
      engine.events.on('physicsDebug:changed', ({ enabled }) => {
        useSettingsStore.getState().updateSettings({ physicsDebug: enabled });
      }),
      engine.events.on('world:changed', (modes) => {
        useSettingsStore.getState().updateSettings(modes);
      }),
      engine.events.on('room:changed', (room) => {
        const store = useGameStore.getState();
        store.setRoom(room);
        if (room.closedReason === 'host-left' || room.closedReason === 'opponent-left') {
          store.setCoopPanelOpen(true);
        } else if (room.inBattle && store.coopPanelOpen) store.setCoopPanelOpen(false);
      }),
      engine.events.on('mech:changed', ({ mechId }) => {
        useGameStore.getState().setMechId(mechId);
        useSettingsStore.getState().updateSettings({ mechId });
      }),
      engine.events.on('engine:error', (err) => {
        useGameStore.getState().setError(err);
      }),
    ];

    unsubscribers.push(
      attachPilotRecorder(engine.events, () => useSettingsStore.getState().mechId ?? 'q07'),
    );

    const unsubscribeSettings = useSettingsStore.subscribe((state) => {
      engine.applySettings(selectEngineSettings(state));
    });

    const handleDebugToggleEvent = (): void => {
      useGameStore.getState().toggleDebugVisible();
    };
    window.addEventListener('p86:toggle-debug', handleDebugToggleEvent);

    void engine.initialize();

    return () => {
      window.removeEventListener('p86:toggle-debug', handleDebugToggleEvent);
      unsubscribeSettings();
      for (const unsub of unsubscribers) {
        unsub();
      }
      engine.dispose();
      if (engineRef.current === engine) {
        engineRef.current = null;
      }
      useGameStore.getState().setEngineInstance(null);
    };
  }, [rebootToken]);

  return (
    <div
      ref={containerRef}
      data-testid="engine-viewport"
      className="fixed inset-0 h-full w-full overflow-hidden bg-[#0a0c0b]"
    />
  );
}
