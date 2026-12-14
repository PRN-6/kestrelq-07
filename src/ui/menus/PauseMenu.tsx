import { useGameStore } from '@/stores/useGameStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

export function PauseMenu() {
  const engine = useGameStore((s) => s.engineInstance);
  const room = useGameStore((s) => s.room);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0a0c0b]/75 px-4">
      <div className="w-full max-w-sm">
        <TacticalPanel
          title="SIMULATION SUSPENDED"
          subtitle={room.active ? 'CO-OP BATTLE CONTINUES LIVE' : 'FIXED PHYSICS & INPUT LOCKED'}
          badge={room.active ? `CO-OP ${room.code}` : 'PAUSED'}
        >
          <div className="space-y-2.5">
            <TacticalButton variant="primary" hotkey="ESC" onClick={() => engine?.resume()}>
              {room.active ? 'Resume Battle' : 'Resume Sandbox'}
            </TacticalButton>
            <TacticalButton variant="secondary" onClick={() => engine?.openSettings()}>
              System Settings
            </TacticalButton>
            {!room.active || room.isHost ? (
              <TacticalButton
                variant="amber"
                onClick={() => {
                  engine?.resetSandbox();
                  engine?.resume();
                }}
              >
                {room.active ? 'Reset Battle (All Pilots)' : 'Reset Proving Ground'}
              </TacticalButton>
            ) : (
              <div className="border border-[#252b27] bg-[#0d0f0e]/80 px-3 py-2 text-center font-mono text-[10px] text-[#7f8078] uppercase">
                Host controls battle reset
              </div>
            )}
            <TacticalButton variant="danger" onClick={() => engine?.returnToMainMenu()}>
              {room.active ? 'Leave Room & Exit' : 'Return to Inspection'}
            </TacticalButton>
          </div>
        </TacticalPanel>
      </div>
    </div>
  );
}
