import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { QUALITY_PRESETS } from '@/config/qualityPresets';
import type { EngineSettingsPayload } from '@/game/core/GameEngine';
import type { QualityPresetName } from '@/types/engine';

export interface SettingsStoreState extends EngineSettingsPayload {
  setQualityPreset: (preset: QualityPresetName) => void;
  updateSettings: (partial: Partial<EngineSettingsPayload>) => void;
  resetDefaults: () => void;
}

const DEFAULT_SETTINGS: EngineSettingsPayload = {
  timeOfDay: 'day',
  weather: 'clear',
  mechId: 'q07',
  gpuPreference: 'high-performance',
  qualityPreset: 'high',
  resolutionScale: QUALITY_PRESETS.high.resolutionScale,
  exposure: 1.05,
  shadowsEnabled: QUALITY_PRESETS.high.shadowsEnabled,
  postProcessingEnabled: QUALITY_PRESETS.high.postProcessingEnabled,
  physicsDebug: false,
  mouseSensitivity: 1.0,
  invertY: false,
  fov: 62,
  masterVolume: 0.8,
  sfxVolume: 0.85,
  ambienceVolume: 0.6,
  uiVolume: 0.75,
  muted: false,
};

export const useSettingsStore = create<SettingsStoreState>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      setQualityPreset: (qualityPreset) => {
        const preset = QUALITY_PRESETS[qualityPreset];
        set({
          qualityPreset,
          resolutionScale: preset.resolutionScale,
          shadowsEnabled: preset.shadowsEnabled,
          postProcessingEnabled: preset.postProcessingEnabled,
        });
      },
      updateSettings: (partial) => set((state) => ({ ...state, ...partial })),
      resetDefaults: () => set({ ...DEFAULT_SETTINGS }),
    }),
    {
      name: 'project86-settings-v1',
    },
  ),
);
