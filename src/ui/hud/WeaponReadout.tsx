import { useEffect, useRef, useState } from 'react';
import type { GameEngine } from '@/game/core/GameEngine';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { useGameStore } from '@/stores/useGameStore';
import type { WeaponId } from '@/types/engine';
import { AbilityReadout } from './MechReadout';

function WeaponIcon({ id }: { id: WeaponId }) {
  return (
    <svg className="hud-weapon-icon" viewBox="0 0 80 26" fill="currentColor" aria-hidden="true">
      {id === 'cannon' ? (
        <>
          <path
            fillRule="evenodd"
            d="M2 9 8 5h20l5 4h9v9H30l-4 4H11l-3-4H2ZM10 9v2h12V9Zm0 5v2h12v-2Z"
          />
          <path d="M44 11h24v4H44zm26-2h8v8h-8zM13 2h12v2H13zm17 18h7v3h-7z" />
        </>
      ) : (
        <>
          <path
            fillRule="evenodd"
            d="M2 9h5l4-4h16l4 4v9l-5 4H10l-3-4H2Zm10 0v9h3V9Zm6 0v9h3V9Zm6 0v9h3V9Z"
          />
          <path d="M33 6h5v15h-5zm7 2h36v2H40zm0 4h38v3H40zm0 5h36v2H40zM49 6h4v15h-4zm19 0h4v15h-4zM12 1h14v2H12zm1 22h9v3h-9z" />
        </>
      )}
    </svg>
  );
}

function WeaponSlot({
  engine,
  id,
  cannonLabel,
}: {
  engine: GameEngine;
  id: WeaponId;
  cannonLabel: string;
}) {
  const cannon = id === 'cannon';
  const key = cannon ? '1' : '2';
  const name = cannon ? cannonLabel : 'Minigun';
  const meter = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(cannon);
  const [rounds, setRounds] = useState<number | null>(null);
  const [hot, setHot] = useState(false);

  useEffect(
    () =>
      engine.events.on('reticle:updated', (r) => {
        setActive(r.weapon === id);
        setRounds(cannon ? Number(r.cannonReadyRatio >= 1) : r.minigunBurstRemaining);
        setHot(!cannon && r.overheated);
        // The continuous meter can change between shots without a React render.
        if (meter.current) {
          const fill = cannon ? r.cannonReadyRatio : 1 - r.heat;
          meter.current.style.transform = 'scaleX(' + fill.toFixed(3) + ')';
        }
      }),
    [engine, id, cannon],
  );

  const state = cannon ? (rounds === 0 ? 'Reloading' : 'Loaded') : hot ? 'Cooling' : 'Burst';
  return (
    <button
      className="hud-weapon"
      type="button"
      aria-pressed={active}
      aria-keyshortcuts={key}
      data-hot={hot}
      title={
        cannon
          ? 'Loaded round · Unlimited reserves'
          : 'Shots before overheating · Unlimited reserves'
      }
      onClick={() => engine.selectWeapon(id)}
    >
      <kbd>{key}</kbd>
      <WeaponIcon id={id} />
      <span className="hud-weapon-info">
        <strong>{name}</strong>
        <span>{state}</span>
      </span>
      <span className="hud-ammo">
        <b>{rounds === null ? '–' : String(rounds).padStart(2, '0')}</b>
        <span className="hud-reserve" aria-label="Unlimited reserves">
          <svg
            viewBox="0 0 26 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            aria-hidden="true"
          >
            <path d="M13 7C10 3.4 9 1.8 6.5 1.8a5.2 5.2 0 1 0 0 10.4C11.2 12.2 14.8 1.8 19.5 1.8a5.2 5.2 0 1 1 0 10.4C17 12.2 16 10.6 13 7Z" />
          </svg>
        </span>
      </span>
      <span className="hud-weapon-meter">
        <span ref={meter} />
      </span>
    </button>
  );
}

export function WeaponReadout({ engine }: { engine: GameEngine }) {
  const mechId = useGameStore((s) => s.mechId);
  const cannonLabel = PLAYER_MECH_CATALOG[mechId]?.weapon.name ?? '57mm cannon';
  return (
    <div role="group" aria-label="Weapons" className="hud-armament">
      <AbilityReadout engine={engine} id={mechId} />
      <WeaponSlot engine={engine} id="cannon" cannonLabel={cannonLabel} />
      <WeaponSlot engine={engine} id="minigun" cannonLabel={cannonLabel} />
    </div>
  );
}
