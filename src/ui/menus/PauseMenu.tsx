import { useState } from 'react';
import { inviteUrlFor } from '@/game/net/invite';
import { HostileCount, SectorReadout } from '@/ui/hud/CombatReadout';
import { useGameStore } from '@/stores/useGameStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

export function PauseMenu() {
  const engine = useGameStore((s) => s.engineInstance);
  const room = useGameStore((s) => s.room);
  const siege = engine?.battleMode === 'siege';
  const hunt = engine?.battleMode === 'hunt';
  const arena = engine?.arenaInfo;

  const [invite, setInvite] = useState('Copy invite link');
  const copyInvite = async () => {
    if (!room.code) return;
    try {
      await navigator.clipboard.writeText(inviteUrlFor(room.code));
      setInvite('Invite copied');
    } catch {
      setInvite('Share room code ' + room.code);
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0a0c0b]/75 p-4">
      <TacticalPanel
        title={arena ? '1v1 Arena' : 'SIMULATION SUSPENDED'}
        subtitle={
          arena
            ? 'MATCH CONTINUES LIVE'
            : room.active
              ? 'CO-OP BATTLE CONTINUES LIVE'
              : 'FIXED PHYSICS & INPUT LOCKED'
        }
        badge={
          arena
            ? `${arena.score[0]} – ${arena.score[1]}`
            : room.active
              ? `CO-OP ${room.code}`
              : 'PAUSED'
        }
        onClose={() => engine?.resume()}
        className="max-h-[90dvh] w-full max-w-sm"
      >
        <div className="space-y-2.5">
          {engine && !arena && (
            <div className="flex flex-wrap justify-between gap-1 font-mono text-[10px] text-[#9fa59b] uppercase">
              <SectorReadout engine={engine} />
              <HostileCount engine={engine} />
            </div>
          )}
          {room.active && (
            <div className="space-y-2 border-b border-[#353d37] pb-3">
              {room.players.map((p) => (
                <div key={p.id} className="flex justify-between gap-2 font-mono text-xs">
                  <span className="truncate">
                    {p.name}
                    {p.id === 0 ? ' [Host]' : ''}
                  </span>
                  <span className={p.down ? 'text-[#ff9673]' : 'text-[#60dfc3]'}>
                    {p.down ? 'DOWN' : p.hull + '%'}
                  </span>
                </div>
              ))}
              {!arena && room.code && (
                <TacticalButton variant="secondary" onClick={() => void copyInvite()}>
                  {invite}
                </TacticalButton>
              )}
            </div>
          )}
          <TacticalButton variant="primary" hotkey="ESC" onClick={() => engine?.resume()}>
            {room.active || siege || hunt ? 'Resume Battle' : 'Resume Sandbox'}
          </TacticalButton>
          <TacticalButton variant="secondary" onClick={() => engine?.openSettings()}>
            System Settings
          </TacticalButton>
          {arena ? null : !room.active || room.isHost ? (
            <TacticalButton
              variant="amber"
              onClick={() => {
                engine?.resetSandbox();
                engine?.resume();
              }}
            >
              {room.active
                ? 'Reset Battle (All Pilots)'
                : hunt
                  ? 'Restart Titan hunt'
                  : siege
                    ? 'Restart Siege'
                    : 'Reset Proving Ground'}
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
  );
}
