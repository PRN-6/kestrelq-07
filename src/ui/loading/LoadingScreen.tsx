import { useGameStore } from '@/stores/useGameStore';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

export function LoadingScreen() {
  const loading = useGameStore((s) => s.loading);
  const percent = Math.round(loading.progress * 100);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0a0c0b]">
      <div className="w-full max-w-lg px-6">
        <TacticalPanel
          title="FELDREß COMBAT ARCHITECTURE"
          subtitle="PROJECT 86 // ENGINE BOOT SEQUENCE"
          badge="PHASE 02"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between font-mono text-xs uppercase">
              <span className="text-[#879974]">STAGE // {loading.stage}</span>
              <span className="text-[#d4942a]">{percent}%</span>
            </div>

            <div className="h-2 w-full border border-[#353d37] bg-[#141816] p-0.5">
              <div
                className="h-full bg-[#6a7a5a] transition-[width] duration-150"
                style={{ width: `${percent}%` }}
              />
            </div>

            <div className="border-t border-[#252b27] pt-3 font-mono text-[11px] text-[#b8b6ad]">
              <span className="text-[#7f8078]">&gt; </span>
              {loading.detail}
            </div>
          </div>
        </TacticalPanel>
      </div>
    </div>
  );
}
