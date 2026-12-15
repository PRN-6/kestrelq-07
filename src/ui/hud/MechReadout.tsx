import { useEffect, useState } from 'react';
import type { GameEngine } from '@/game/core/GameEngine';
import { MECH_ABILITIES, type RadarContact } from '@/game/systems/combat/MechAbilities';
import type { PlayerMechId } from '@/types/mech';

export function ScopeOverlay({ zoom, thermal }: { zoom: number; thermal: boolean }) {
  return (
    <div className="hud-scope" data-thermal={thermal}>
      <svg viewBox="-200 -200 400 400" fill="none" stroke="currentColor" aria-hidden="true">
        <circle r="184" strokeOpacity=".45" strokeWidth=".65" />
        <circle r="178" strokeDasharray="1 8.32" strokeWidth="3" strokeOpacity=".62" />
        <path d="M-182 0H-64 M64 0H182 M0 -182V-138 M0 138V182" strokeWidth="1.5" />
        <path d="M-64 0H-4 M4 0H64 M0 -28V-4 M0 4V16 M0 38V99" strokeWidth=".55" />
        {[-1, 1].flatMap((side) =>
          Array.from({ length: 7 }, (_, i) => {
            const x = side * (i + 1) * 8;
            const h = i % 2 ? 3 : 1.7;
            return <path key={x} d={`M${x} -${h}V${h}`} strokeWidth=".65" />;
          }),
        )}
        {[44, 56, 68, 80, 92].map((y, i) => (
          <path key={y} d={`M-${4 + i * 2} ${y}H${4 + i * 2}`} strokeWidth=".7" />
        ))}
        <circle r="1.3" stroke="none" fill="#ffb84d" />
      </svg>
      <div className="hud-scope-mode">
        <b>{zoom}×</b> {thermal ? 'Thermal' : 'Optical'}
      </div>
      <div className="hud-scope-controls">
        Wheel · Zoom &nbsp; T · {thermal ? 'Optical' : 'Thermal'}
      </div>
    </div>
  );
}

function Radar({ engine }: { engine: GameEngine }) {
  const [contacts, setContacts] = useState<RadarContact[]>([]);
  useEffect(() => engine.events.on('combat:radar', setContacts), [engine]);
  return (
    <div className="hud-radar" aria-label="Scout radar">
      <svg viewBox="-54 -54 108 108">
        <circle r="50" fill="#021419ce" stroke="currentColor" strokeWidth=".6" />
        <g fill="none" stroke="currentColor" opacity=".45" strokeWidth=".5">
          <circle r="25" strokeDasharray="2 2" />
          <path d="M-50 0H50M0 -50V50M-32 -38L0 0L32 -38" />
        </g>
        <path d="M0 -5L3 3L0 2L-3 3Z" fill="currentColor" />
        {contacts.map(({ x, y, artillery }, i) => (
          <path
            key={i}
            transform={`translate(${x * 50} ${y * 50})`}
            fill={artillery ? '#ffcc68' : '#ff7358'}
            d={artillery ? 'M0 -4L4 0L0 4L-4 0Z' : 'M-2 -2H2V2H-2Z'}
          />
        ))}
      </svg>
      {contacts.length} contacts · {engine.currentMechSpec.optics.sensorRangeMeters} m
    </div>
  );
}

export function AbilityReadout({ engine, id }: { engine: GameEngine; id: PlayerMechId }) {
  const ability = MECH_ABILITIES[id];
  const [state, setState] = useState('Ready');
  const [active, setActive] = useState(false);
  useEffect(
    () =>
      engine.events.on('reticle:updated', ({ ability: a, weapon, scopeZoom }) => {
        if (id === 'sniper') {
          setActive(!!scopeZoom);
          setState(weapon === 'minigun' ? '1 · Rail' : scopeZoom ? scopeZoom + '×' : 'Hold');
          return;
        }
        const running = a.activeSeconds > 1e-6;
        setActive(a.armed || running);
        const remaining = running ? a.activeSeconds : a.cooldownSeconds;
        const seconds = Math.ceil(remaining * 10 - 1e-5) / 10;
        setState(
          a.armed
            ? 'Armed'
            : running
              ? 'On · ' + seconds.toFixed(1) + ' s'
              : seconds > 0
                ? Math.ceil(seconds) + ' s'
                : 'Ready',
        );
      }),
    [engine, id],
  );
  return (
    <>
      <div
        className="hud-ability"
        data-active={active}
        data-ready={state === 'Ready'}
        title={ability.hint}
      >
        <kbd>{id === 'sniper' ? 'RMB' : 'R'}</kbd>
        {ability.name}
        <b>{state}</b>
      </div>
      {id === 'scout' && active && <Radar engine={engine} />}
    </>
  );
}
