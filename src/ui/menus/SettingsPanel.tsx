import { QUALITY_PRESET_ORDER, QUALITY_PRESETS } from '@/config/qualityPresets';
import { ACTION_LABELS, DEFAULT_KEY_BINDINGS, type InputAction } from '@/game/input/KeyBindings';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';
import { TacticalSlider } from '@/ui/components/TacticalSlider';

export function SettingsPanel() {
  const engine = useGameStore((s) => s.engineInstance);
  const settings = useSettingsStore();

  const toggleRow = (label: string, checked: boolean, onToggle: () => void) => (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full cursor-pointer items-center justify-between border border-[#2d342f] bg-[#141816] px-3 py-2 font-mono text-[11px] uppercase hover:border-[#556348]"
    >
      <span className="text-[#b8b6ad]">{label}</span>
      <span className={checked ? 'text-[#879974]' : 'text-[#7f8078]'}>
        {checked ? '[ENABLED]' : '[DISABLED]'}
      </span>
    </button>
  );

  const actions = Object.keys(DEFAULT_KEY_BINDINGS) as InputAction[];

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0a0c0b]/85 p-4">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto">
        <TacticalPanel
          title="SYSTEM CONFIGURATION"
          subtitle="RENDERER // CAMERA // AUDIO // INPUT MATRIX"
          badge="SETTINGS"
        >
          <div className="grid gap-6 md:grid-cols-2">
            {/* Rendering & Quality */}
            <div className="space-y-3">
              <div className="border-b border-[#252b27] pb-1 font-mono text-[11px] tracking-[0.15em] text-[#879974] uppercase">
                GRAPHICS PIPELINE
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {QUALITY_PRESET_ORDER.map((presetId) => {
                  const active = settings.qualityPreset === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      onClick={() => settings.setQualityPreset(presetId)}
                      className={`cursor-pointer border py-2 font-mono text-[11px] uppercase transition-colors ${
                        active
                          ? 'border-[#879974] bg-[#283225] text-[#e6e4dc]'
                          : 'border-[#2d342f] bg-[#141816] text-[#7f8078] hover:text-[#b8b6ad]'
                      }`}
                    >
                      {QUALITY_PRESETS[presetId].label}
                    </button>
                  );
                })}
              </div>

              <TacticalSlider
                label="Resolution Scale"
                value={settings.resolutionScale}
                min={0.5}
                max={1.0}
                step={0.05}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(resolutionScale) => settings.updateSettings({ resolutionScale })}
              />

              <TacticalSlider
                label="Tone Exposure"
                value={settings.exposure}
                min={0.6}
                max={1.6}
                step={0.05}
                onChange={(exposure) => settings.updateSettings({ exposure })}
              />

              {toggleRow('Dynamic Shadows', settings.shadowsEnabled, () =>
                settings.updateSettings({ shadowsEnabled: !settings.shadowsEnabled }),
              )}

              {toggleRow('Post-Processing Pass', settings.postProcessingEnabled, () =>
                settings.updateSettings({
                  postProcessingEnabled: !settings.postProcessingEnabled,
                }),
              )}

              {toggleRow('Rapier Physics Wireframe', settings.physicsDebug, () =>
                settings.updateSettings({ physicsDebug: !settings.physicsDebug }),
              )}
            </div>

            {/* Camera, Controls & Audio */}
            <div className="space-y-3">
              <div className="border-b border-[#252b27] pb-1 font-mono text-[11px] tracking-[0.15em] text-[#879974] uppercase">
                CAMERA &amp; AUDIO
              </div>

              <TacticalSlider
                label="Mouse Sensitivity"
                value={settings.mouseSensitivity}
                min={0.2}
                max={2.5}
                step={0.05}
                onChange={(mouseSensitivity) => settings.updateSettings({ mouseSensitivity })}
              />

              <TacticalSlider
                label="Field Of View"
                value={settings.fov}
                min={50}
                max={90}
                step={1}
                formatValue={(v) => `${Math.round(v)} DEG`}
                onChange={(fov) => settings.updateSettings({ fov })}
              />

              {toggleRow('Invert Look Y-Axis', settings.invertY, () =>
                settings.updateSettings({ invertY: !settings.invertY }),
              )}

              <TacticalSlider
                label="Master Audio Gain"
                value={settings.masterVolume}
                min={0}
                max={1}
                step={0.05}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(masterVolume) => settings.updateSettings({ masterVolume })}
              />

              {toggleRow('Audio Output Mute', settings.muted, () =>
                settings.updateSettings({ muted: !settings.muted }),
              )}

              <div className="border-t border-[#252b27] pt-2">
                <div className="mb-1.5 font-mono text-[10px] tracking-[0.14em] text-[#7f8078] uppercase">
                  RESERVED BINDINGS
                </div>
                <div className="max-h-32 space-y-1 overflow-y-auto border border-[#252b27] bg-[#0d0f0e] p-2 font-mono text-[10px]">
                  {actions.map((action) => (
                    <div key={action} className="flex items-center justify-between gap-2">
                      <span className="text-[#7f8078]">{ACTION_LABELS[action]}</span>
                      <span className="text-[#b8b6ad]">
                        {DEFAULT_KEY_BINDINGS[action].join(' / ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-2 border-t border-[#252b27] pt-4 sm:flex-row">
            <TacticalButton variant="amber" onClick={() => settings.resetDefaults()}>
              Restore Defaults
            </TacticalButton>
            <TacticalButton variant="primary" onClick={() => engine?.closeSettings()}>
              Apply &amp; Return
            </TacticalButton>
          </div>
        </TacticalPanel>
      </div>
    </div>
  );
}
