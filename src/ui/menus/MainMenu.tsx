import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

export function MainMenu() {
  const engine = useGameStore((s) => s.engineInstance);
  const qualityPreset = useSettingsStore((s) => s.qualityPreset);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-start bg-[#0a0c0b]/78 px-8 md:px-16">
      <div className="w-full max-w-md space-y-5">
        <div className="border-l-2 border-[#d4942a] pl-4">
          <div className="font-mono text-[11px] tracking-[0.26em] text-[#879974] uppercase">
            EIGHTY-SIX // QUADRUPEDAL COMBAT FOUNDATION
          </div>
          <h1 className="mt-1 font-mono text-3xl font-bold tracking-[0.12em] text-[#e6e4dc] uppercase">
            PROJECT 86
          </h1>
          <p className="mt-1.5 font-mono text-xs text-[#7f8078]">
            PHASE 01 — ENGINEERING SANDBOX &amp; CORE ENGINE HARNESS
          </p>
        </div>

        <TacticalPanel title="OPERATIONS TERMINAL" badge="STANDBY">
          <div className="space-y-2.5">
            <TacticalButton
              variant="primary"
              hotkey="LAUNCH"
              onClick={() => engine?.enterSandbox()}
            >
              Enter Development Sandbox
            </TacticalButton>

            <TacticalButton variant="secondary" hotkey="CFG" onClick={() => engine?.openSettings()}>
              System Settings
            </TacticalButton>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2 border-t border-[#252b27] pt-3 font-mono text-[10px] tracking-[0.1em] uppercase">
            <div>
              <div className="text-[#7f8078]">PHYSICS CORE</div>
              <div className="text-[#b8b6ad]">RAPIER3D // 60HZ</div>
            </div>
            <div>
              <div className="text-[#7f8078]">RENDER PRESET</div>
              <div className="text-[#d4942a]">{qualityPreset.toUpperCase()}</div>
            </div>
            <div>
              <div className="text-[#7f8078]">RIG CONTRACT</div>
              <div className="text-[#b8b6ad]">QUAD-PROXY V1</div>
            </div>
            <div>
              <div className="text-[#7f8078]">TELEMETRY</div>
              <div className="text-[#879974]">F3 // F4 READY</div>
            </div>
          </div>
        </TacticalPanel>
      </div>
    </div>
  );
}
