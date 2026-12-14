import { useState } from 'react';
import { useGameStore } from '@/stores/useGameStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

/** How the siege went, over the battlefield it left behind. */
export function DebriefScreen() {
  const engine = useGameStore((s) => s.engineInstance);
  const room = useGameStore((s) => s.room);
  const [info] = useState(() => engine?.siegeInfo ?? null);
  if (!engine || !info) return null;

  const won = info.phase === 'won';
  const minutes = Math.floor(info.elapsed / 60);
  const rows = [
    ['Waves repelled', `${won ? info.waves : info.wave - 1} of ${info.waves}`],
    ['Legion machines destroyed', String(info.kills)],
    ['Command bunker', won ? `${Math.ceil(info.core * 100)}% intact` : 'Destroyed'],
    ['Time held', `${minutes}:${String(info.elapsed % 60).padStart(2, '0')}`],
  ];
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0a0c0b]/55 px-4">
      <div className="w-full max-w-md">
        <TacticalPanel
          title={won ? 'Strongpoint held' : 'Strongpoint lost'}
          subtitle={
            won
              ? 'The Legion is in retreat'
              : `The line broke in wave ${info.wave}: ${info.waveName}`
          }
          badge={won ? 'Victory' : 'Defeat'}
        >
          <dl className="mb-4 divide-y divide-[#252b27] font-mono text-xs">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 py-2">
                <dt className="text-[#9fa59b]">{label}</dt>
                <dd className={won ? 'text-[#b7d19b]' : 'text-[#ffc166]'}>{value}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-2.5">
            {!room.active || room.isHost ? (
              <TacticalButton
                variant="primary"
                onClick={() => {
                  engine.resetSandbox();
                  engine.resume();
                }}
              >
                Defend again
              </TacticalButton>
            ) : (
              <div className="border border-[#252b27] bg-[#0d0f0e]/80 px-3 py-2 text-center font-mono text-[11px] text-[#9fa59b]">
                Waiting for the host to start another round
              </div>
            )}
            <TacticalButton variant="danger" onClick={() => engine.returnToMainMenu()}>
              {room.active ? 'Leave room' : 'Back to the hangar'}
            </TacticalButton>
          </div>
        </TacticalPanel>
      </div>
    </div>
  );
}
