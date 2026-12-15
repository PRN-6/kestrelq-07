import { useEffect, useState } from 'react';
import { ARENA_WINS, roundNumber } from '@/game/arena/ArenaMatch';
import type { GameEngine } from '@/game/core/GameEngine';
import { useGameStore } from '@/stores/useGameStore';

export function ArenaHud({ engine }: { engine: GameEngine }) {
  const room = useGameStore((s) => s.room);
  const [info, setInfo] = useState(() => engine.arenaInfo);
  useEffect(() => engine.events.on('arena:changed', setInfo), [engine]);
  if (!info) return null;
  const self = room.isHost ? 0 : 1;
  const rival = self === 0 ? 1 : 0;
  return (
    <section
      className="absolute inset-x-0 top-[3vh] flex flex-col items-center font-mono max-sm:top-16"
      aria-label="Arena score"
    >
      <div className="flex items-stretch border border-white/20 bg-[#071018]/90 shadow-lg">
        {[self, rival].map((seat, index) => (
          <div
            key={seat}
            className={`flex items-center ${index ? 'flex-row-reverse text-[#ff9d79]' : 'text-[#86f4de]'}`}
          >
            <div className="relative flex w-[min(22vw,160px)] flex-col gap-1 px-3 py-2">
              <span className="truncate text-[11px] font-bold">{room.players[seat]?.name}</span>
              <span className="text-[9px] text-white/80">
                {index ? 'Rival' : 'You'} · {info.hull[seat]}%
              </span>
              <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
                <div className="h-full bg-current" style={{ width: `${info.hull[seat]}%` }} />
              </div>
            </div>
            <strong className="px-3 text-2xl">{info.score[seat]}</strong>
            {!index && (
              <div className="border-x border-white/15 px-3 py-2 text-center text-[10px] leading-4 text-white">
                Round {roundNumber(info)}
                <br />
                <span className="text-[#ffc166]">First to {ARENA_WINS}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      {info.phase !== 'live' && (
        <div
          role="status"
          className="mt-[8vh] border-y border-white/20 bg-[#081118]/85 px-8 py-3 text-center shadow-lg"
        >
          <div className="text-[10px] tracking-[.25em] text-[#ffc166]">Switchyard · Normal 1v1</div>
          <strong className="mt-1 block text-xl tracking-[.12em]">
            {info.phase === 'countdown'
              ? `Ready in ${info.seconds}`
              : info.hull[self]
                ? 'Round won'
                : 'Round lost'}
          </strong>
        </div>
      )}
    </section>
  );
}
