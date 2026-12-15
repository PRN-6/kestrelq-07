import { useEffect, useMemo, useState } from 'react';
import { QUALITY_PRESET_ORDER, QUALITY_PRESETS } from '@/config/qualityPresets';
import { ACTION_LABELS, DEFAULT_KEY_BINDINGS, type InputAction } from '@/game/input/KeyBindings';
import {
  discoverWebGLAdapters,
  GRAPHICS_PREFERENCE_LABELS,
  probeWebGPUAdapters,
} from '@/game/rendering/GraphicsDevice';
import type { GraphicsPowerPreference } from '@/types/engine';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';
import { TacticalSlider } from '@/ui/components/TacticalSlider';

const KEY_LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  ShiftLeft: 'Shift',
  ShiftRight: 'R-Shift',
  Space: 'Space',
  Escape: 'Esc',
  Mouse0: 'LMB',
  Mouse2: 'RMB',
};

function formatKeyCode(code: string): string {
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

function formatBindingList(codes: readonly string[]): string {
  return [...new Set(codes.map(formatKeyCode))].join(' / ');
}

function ModeSelector<T extends string>({
  label,
  shortcut,
  options,
  value,
  onSelect,
}: {
  label: string;
  shortcut: string;
  options: readonly T[];
  value: T;
  onSelect: (mode: T) => void;
}) {
  return (
    <fieldset className="min-w-0 font-mono text-[11px] uppercase">
      <legend className="mb-1.5 tracking-[0.14em] text-[#a7b998]">
        {label} <span className="text-[#d4942a]">[{shortcut}]</span>
      </legend>
      <div className="grid grid-cols-3 gap-1.5">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            onClick={() => onSelect(option)}
            className="cursor-pointer border border-[#353d37] bg-[#141816] py-1.5 text-[#b8b6ad] uppercase transition-colors hover:border-[#879974] aria-pressed:border-[#a4b98a] aria-pressed:bg-[#283225] aria-pressed:text-[#f3f1e7]"
          >
            {option}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function GraphicsDevice() {
  const device = useGameStore((s) => s.stats?.rendererInfo);
  const engine = useGameStore((s) => s.engineInstance);
  const room = useGameStore((s) => s.room);
  const requestEngineReboot = useGameStore((s) => s.requestEngineReboot);
  const gpuPreference = useSettingsStore((s) => s.gpuPreference ?? 'high-performance');
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const [scanTick, setScanTick] = useState(0);
  const webglProbe = useMemo(() => {
    void scanTick;
    return discoverWebGLAdapters(device);
  }, [device, scanTick]);
  const [webgpuAdapters, setWebgpuAdapters] = useState<readonly string[]>([]);

  useEffect(() => {
    const hasGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
    if (!hasGpu) return;
    let cancelled = false;
    void probeWebGPUAdapters().then((adapters) => {
      if (!cancelled) setWebgpuAdapters(adapters);
    });
    return () => {
      cancelled = true;
    };
  }, [scanTick]);

  const activePreference = device?.powerPreference ?? engine?.activeGpuPreference ?? null;
  const pendingRestart = activePreference !== null && gpuPreference !== activePreference;
  const extraAdapters = webgpuAdapters.filter(
    (name) => !webglProbe.distinctWebglGpus.includes(name),
  );

  return (
    <div className="space-y-2 border-l-2 border-[#556348] pl-3 text-xs leading-relaxed text-[#b8b6ad]">
      {device && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="font-mono text-[10px] tracking-widest text-[#9ba58f]">ACTIVE GPU</span>
            <strong className="break-words text-[#e6e4dc]" title={device.renderer}>
              {device.gpuName ?? 'Browser hides adapter name'}
            </strong>
          </div>
          {device.graphicsMode !== 'standard' && (
            <p role="status" className="text-[#efb353]">
              {device.graphicsMode === 'software'
                ? 'The browser is rendering on the CPU.'
                : 'The browser only accepted a compatibility context.'}{' '}
              Check browser graphics acceleration and restart the browser.
            </p>
          )}
        </>
      )}

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="gpu-adapter-select"
            className="font-mono text-[10px] tracking-widest text-[#9ba58f] uppercase"
          >
            Select GPU Adapter
          </label>
          <button
            type="button"
            onClick={() => setScanTick((n) => n + 1)}
            className="cursor-pointer font-mono text-[10px] tracking-wider text-[#879974] uppercase hover:text-[#e6e4dc]"
          >
            Rescan
          </button>
        </div>
        <select
          id="gpu-adapter-select"
          aria-label="Select GPU Adapter"
          value={gpuPreference}
          onChange={(e) =>
            updateSettings({ gpuPreference: e.target.value as GraphicsPowerPreference })
          }
          className="w-full cursor-pointer border border-[#353d37] bg-[#141816] px-2.5 py-1.5 font-mono text-[11px] text-[#e6e4dc] outline-none hover:border-[#556348] focus:border-[#879974]"
        >
          {webglProbe.options.map((opt) => (
            <option key={opt.preference} value={opt.preference}>
              {opt.gpuName
                ? `${GRAPHICS_PREFERENCE_LABELS[opt.preference]} — ${opt.gpuName}`
                : !opt.available
                  ? `${GRAPHICS_PREFERENCE_LABELS[opt.preference]} (Unavailable)`
                  : GRAPHICS_PREFERENCE_LABELS[opt.preference]}
            </option>
          ))}
        </select>
        {extraAdapters.length > 0 ? (
          <p className="text-[11px] text-[#8d948d]">
            System also reports: {extraAdapters.join(', ')}. If WebGL uses one GPU for all modes,
            assign your browser to High Performance in OS Graphics Settings.
          </p>
        ) : (
          webglProbe.distinctWebglGpus.length === 1 && (
            <p className="text-[11px] text-[#8d948d]">
              Browser exposes only {webglProbe.distinctWebglGpus[0]} for all modes. On dual-GPU
              laptops, set your browser to High Performance in Windows Display → Graphics Settings
              and restart the browser to use a dedicated NVIDIA/AMD GPU.
            </p>
          )
        )}
        {pendingRestart && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border border-[#9c6c25]/60 bg-[#241c12]/80 px-2.5 py-1.5 text-[11px] text-[#efb353]"
          >
            <span>
              {room.active
                ? 'Saved. Leave co-op room and restart to switch GPU.'
                : 'Restart engine to switch WebGL adapter.'}
            </span>
            {!room.active && (
              <button
                type="button"
                onClick={requestEngineReboot}
                className="cursor-pointer border border-[#efb353]/70 bg-[#362918] px-2 py-0.5 font-mono text-[10px] text-[#f7d89c] uppercase hover:bg-[#493720]"
              >
                Switch &amp; Restart
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function SettingsPanel() {
  const engine = useGameStore((s) => s.engineInstance);
  const room = useGameStore((s) => s.room);
  const activeGpuPreference = useGameStore(
    (s) => s.stats?.rendererInfo.powerPreference ?? s.engineInstance?.activeGpuPreference ?? null,
  );
  const requestEngineReboot = useGameStore((s) => s.requestEngineReboot);
  const settings = useSettingsStore();
  const inBattle = engine?.settingsOpenedFromBattle ?? false;
  const arena = engine?.battleMode === 'arena';
  const gpuChangePending =
    activeGpuPreference !== null &&
    (settings.gpuPreference ?? 'high-performance') !== activeGpuPreference;

  const applyAndReturn = () => {
    if (gpuChangePending && !room.active) {
      requestEngineReboot();
      return;
    }
    engine?.closeSettings();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape') {
        event.preventDefault();
        engine?.closeSettings();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine]);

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

  const footer = (
    <div className="flex flex-col gap-2 sm:flex-row">
      <TacticalButton variant="amber" onClick={() => settings.resetDefaults()}>
        Restore Defaults
      </TacticalButton>
      {inBattle && (
        <TacticalButton variant="danger" onClick={() => engine?.returnToMainMenu()}>
          {room.active ? 'Leave Room & Exit' : 'Exit to Hangar'}
        </TacticalButton>
      )}
      <TacticalButton variant="primary" hotkey="ESC" onClick={applyAndReturn}>
        {gpuChangePending && !room.active ? 'Apply, Restart & Return' : 'Apply & Return'}
      </TacticalButton>
    </div>
  );

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0a0c0b]/85 p-3 sm:p-5">
      <TacticalPanel
        title="SYSTEM CONFIGURATION"
        subtitle="BATTLEFIELD // GRAPHICS // CAMERA // AUDIO"
        badge="SETTINGS"
        onClose={() => engine?.closeSettings()}
        footer={footer}
        className="max-h-[90dvh] w-full max-w-4xl"
      >
        {arena ? (
          <p className="mb-4 border-b border-[#252b27] pb-4 font-mono text-xs text-[#efb353]">
            Both pilots play in clear daylight. The duel continues while settings are open.
          </p>
        ) : (
          <div className="mb-4 grid gap-3 border-b border-[#252b27] pb-4 sm:grid-cols-2 sm:gap-6">
            <ModeSelector
              label="Time of day"
              shortcut="N"
              options={['day', 'night', 'cycle'] as const}
              value={settings.timeOfDay}
              onSelect={(timeOfDay) => settings.updateSettings({ timeOfDay })}
            />
            <ModeSelector
              label="Weather"
              shortcut="P"
              options={['clear', 'rain', 'dynamic'] as const}
              value={settings.weather}
              onSelect={(weather) => settings.updateSettings({ weather })}
            />
          </div>
        )}
        <div className="grid gap-5 md:grid-cols-2">
          {/* Rendering & Quality */}
          <div className="space-y-2.5">
            <div className="border-b border-[#252b27] pb-1 font-mono text-[11px] tracking-[0.15em] text-[#879974] uppercase">
              GRAPHICS PIPELINE
            </div>
            <GraphicsDevice />

            <div className="grid grid-cols-4 gap-1.5">
              {QUALITY_PRESET_ORDER.map((presetId) => {
                const active = settings.qualityPreset === presetId;
                return (
                  <button
                    key={presetId}
                    type="button"
                    onClick={() => settings.setQualityPreset(presetId)}
                    className={`cursor-pointer border py-1.5 font-mono text-[11px] uppercase transition-colors ${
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

            {!arena &&
              toggleRow('Rapier Physics Wireframe', settings.physicsDebug, () =>
                settings.updateSettings({ physicsDebug: !settings.physicsDebug }),
              )}
          </div>

          {/* Camera, Controls & Audio */}
          <div className="space-y-4">
            <div className="space-y-2.5">
              <div className="border-b border-[#252b27] pb-1 font-mono text-[11px] tracking-[0.15em] text-[#879974] uppercase">
                CAMERA &amp; CONTROLS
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
            </div>

            <div className="space-y-2.5">
              <div className="border-b border-[#252b27] pb-1 font-mono text-[11px] tracking-[0.15em] text-[#879974] uppercase">
                AUDIO
              </div>

              <TacticalSlider
                label="Master Audio Gain"
                value={settings.masterVolume ?? 0.8}
                min={0}
                max={1}
                step={0.05}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(masterVolume) => settings.updateSettings({ masterVolume })}
              />

              <TacticalSlider
                label="Combat & Mech SFX"
                value={settings.sfxVolume ?? 0.85}
                min={0}
                max={1}
                step={0.05}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(sfxVolume) => settings.updateSettings({ sfxVolume })}
              />

              <TacticalSlider
                label="Rain & Valley Ambience"
                value={settings.ambienceVolume ?? 0.6}
                min={0}
                max={1}
                step={0.05}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(ambienceVolume) => settings.updateSettings({ ambienceVolume })}
              />

              <TacticalSlider
                label="HUD & Alert Volume"
                value={settings.uiVolume ?? 0.75}
                min={0}
                max={1}
                step={0.05}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(uiVolume) => settings.updateSettings({ uiVolume })}
              />

              {toggleRow('Audio Output Mute', settings.muted, () =>
                settings.updateSettings({ muted: !settings.muted }),
              )}
            </div>
          </div>
        </div>

        <div className="mt-5 border-t border-[#252b27] pt-3">
          <div className="mb-2 font-mono text-[11px] tracking-[0.15em] text-[#879974] uppercase">
            KEY BINDINGS
          </div>
          <div className="grid gap-x-5 gap-y-1 border border-[#252b27] bg-[#0d0f0e] p-3 font-mono text-[10px] sm:grid-cols-2 lg:grid-cols-3">
            {actions.map((action) => (
              <div
                key={action}
                className="flex items-center justify-between gap-2 border-b border-[#191e1b] py-1 last:border-none"
              >
                <span className="truncate text-[#8d948d]">{ACTION_LABELS[action]}</span>
                <span className="shrink-0 text-[#e8aa42]">
                  {formatBindingList(DEFAULT_KEY_BINDINGS[action])}
                </span>
              </div>
            ))}
          </div>
        </div>
      </TacticalPanel>
    </div>
  );
}
