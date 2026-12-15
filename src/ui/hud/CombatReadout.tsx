import { useEffect, useRef, useState } from 'react';
import type { GameEngine } from '@/game/core/GameEngine';
import { useGameStore } from '@/stores/useGameStore';
import type {
  CombatSectorInfo,
  CombatStatusInfo,
  EnemyThreatLevel,
  GrappleState,
} from '@/types/engine';

const HIT = '#e6e4dc';
const KILL = '#e2603a';

const grappleLabels: Record<GrappleState, string> = {
  ready: 'Ready',
  flying: 'Firing',
  attached: 'Latched',
  pulling: 'Pulling',
  miss: 'Miss',
};

function GrappleStatus({ engine }: { engine: GameEngine }) {
  const [left, setLeft] = useState<GrappleState>('ready');
  const [right, setRight] = useState<GrappleState>('ready');
  useEffect(
    () =>
      engine.events.on('reticle:updated', (r) => {
        setLeft(r.grappleLeft);
        setRight(r.grappleRight);
      }),
    [engine],
  );

  return (
    <div className="hud-cables" role="group" aria-label="Grapples">
      <span data-state={left}>
        <kbd>Q</kbd>
        {grappleLabels[left]}
      </span>
      <svg viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" aria-hidden="true">
        <path
          d="M9 8H7a5 5 0 0 0 0 10h4l2-2m2 0h2a5 5 0 0 0 0-10h-4l-2 2M7 12h10"
          transform="rotate(-42 12 12)"
        />
      </svg>
      <span data-state={right}>
        <kbd>E</kbd>
        {grappleLabels[right]}
      </span>
      {(left === 'attached' || right === 'attached') && (
        <strong className="hud-pull">Space · Pull</strong>
      )}
    </div>
  );
}

function Speed() {
  const speed = useGameStore((s) => Math.round(s.stats?.playerSpeedMps ?? 0));
  return (
    <span className="hud-speed">
      <svg viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" aria-hidden="true">
        <path d="M4 19a10 10 0 1 1 16 0H4ZM12 14l5-6" />
        <circle cx="12" cy="14" r="1.3" />
      </svg>
      <b>{speed}</b> m/s
    </span>
  );
}

export function DefenseReadout({ engine }: { engine: GameEngine }) {
  const [status, setStatus] = useState(() => engine.playerDefense);
  const flash = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let lastHull = engine.playerDefense.hull;
    return engine.events.on('combat:defense', (next) => {
      if (next.hull < lastHull) {
        flash.current?.animate?.([{ opacity: 0.85 }, { opacity: 0 }], {
          duration: 440,
          easing: 'ease-out',
        });
      }
      lastHull = next.hull;
      setStatus(next);
    });
  }, [engine]);
  const { hull, alerted, charging, incoming, shieldSeconds, respawnSeconds } = status;
  const warning = incoming ? 'Incoming' : charging ? 'Locked on' : alerted ? 'Alert' : null;
  return (
    <>
      <div
        ref={flash}
        className="pointer-events-none fixed inset-0 opacity-0"
        style={{ background: 'radial-gradient(ellipse, transparent 37%, rgba(197,49,23,0.84))' }}
      />
      {hull === 0 && engine.battleMode !== 'arena' && (
        <div
          role="status"
          className="pointer-events-none fixed inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-[#130908]/70 font-mono uppercase"
        >
          <strong className="text-xl tracking-[0.18em] text-[#ff9673]">Hull disabled</strong>
          <span className="text-sm tracking-widest text-[#f3e5cd]">
            Respawning in {respawnSeconds}s
          </span>
        </div>
      )}
      <section
        className="hud-defense"
        aria-label="Mech status"
        data-health={hull <= 25 ? 'critical' : hull <= 55 ? 'damaged' : 'normal'}
      >
        <div className="hud-hull">
          <svg viewBox="0 0 32 36" fill="none" aria-hidden="true">
            <path
              d="M16 2 30 7v11q0 9-14 16Q2 27 2 18V7Z"
              stroke="currentColor"
              strokeWidth="2.5"
              fill="currentColor"
              fillOpacity=".13"
            />
            <path d="M13.5 10h5v5H24v5h-5.5v5h-5v-5H8v-5h5.5Z" fill="currentColor" />
          </svg>
          <b>{hull}</b>
          <span>Hull</span>
          {shieldSeconds > 0 ? (
            <strong className="hud-shield">Shield {shieldSeconds}s</strong>
          ) : (
            warning &&
            hull > 0 && (
              <strong className="hud-warning" data-urgent={!!(incoming || charging)}>
                <svg
                  viewBox="0 0 20 18"
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M10 2 19 17H1ZM10 7v5m0 1.5v1.5" />
                </svg>
                {warning}
              </strong>
            )
          )}
        </div>
        <div
          className="hud-health-meter"
          role="meter"
          aria-label="Hull health"
          aria-valuenow={hull}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span className="hud-health-trail" style={{ transform: 'scaleX(' + hull / 100 + ')' }} />
          <span className="hud-health-fill" style={{ transform: 'scaleX(' + hull / 100 + ')' }} />
        </div>
        <div className="hud-aux">
          <Speed />
          <GrappleStatus engine={engine} />
        </div>
      </section>
    </>
  );
}

/**
 * Feedback for the main gun: hit marker on the crosshair, the target's
 * remaining integrity above it, and a line when a machine goes down. Fast
 * updates write to the DOM directly, so React never re-renders mid-fight.
 */
export function CombatReadout({ engine }: { engine: GameEngine }) {
  const markerRef = useRef<SVGSVGElement>(null);
  const plateRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const valueRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const trailRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let hideTimer = 0;
    let aimed = false;
    const setPlate = (name: string, ratio: number, threat?: EnemyThreatLevel) => {
      const percent = Math.ceil(ratio * 100);
      const isHard = threat === 'hard';
      if (nameRef.current) {
        nameRef.current.textContent = isHard ? `[HARD] ${name}` : name;
        nameRef.current.style.color = isHard ? '#ff9b7b' : '#e6e4dc';
      }
      if (valueRef.current) valueRef.current.textContent = percent ? `${percent}%` : 'DESTROYED';
      for (const bar of [barRef.current, trailRef.current])
        if (bar) bar.style.transform = `scaleX(${ratio.toFixed(3)})`;
      if (barRef.current)
        barRef.current.style.backgroundColor =
          ratio > 0.6 ? (isHard ? '#e88b5a' : '#b8b6ad') : ratio > 0.3 ? '#d4942a' : KILL;
      if (plateRef.current) plateRef.current.style.opacity = '1';
      window.clearTimeout(hideTimer);
    };
    const hidePlateAfter = (ms: number) => {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        if (plateRef.current) plateRef.current.style.opacity = '0';
      }, ms);
    };

    const unsubscribe = [
      engine.events.on('combat:target', ({ target }) => {
        aimed = target !== null;
        if (target) setPlate(target.name, target.integrityRatio, target.threat);
        else hidePlateAfter(700);
      }),
      engine.events.on('combat:hit', (hit) => {
        setPlate(hit.name, hit.integrityRatio, hit.threat);
        if (!aimed || hit.destroyed) hidePlateAfter(hit.destroyed ? 1800 : 2600);
        const marker = markerRef.current;
        if (marker) {
          marker.style.color = hit.destroyed ? KILL : HIT;
          const size = hit.destroyed ? 1.45 : hit.rapid ? 0.6 : hit.direct ? 1.12 : 0.82;
          marker.animate?.(
            [
              { opacity: 1, transform: `translate(-50%, -50%) scale(${size * 1.35})` },
              { opacity: 1, transform: `translate(-50%, -50%) scale(${size})`, offset: 0.25 },
              { opacity: 0, transform: `translate(-50%, -50%) scale(${size * 0.94})` },
            ],
            { duration: hit.destroyed ? 780 : hit.rapid ? 180 : 420, easing: 'ease-out' },
          );
        }
        if (hit.destroyed && noticeRef.current) {
          noticeRef.current.textContent =
            hit.threat === 'hard' ? `HARD ${hit.name} destroyed` : `${hit.name} destroyed`;
          noticeRef.current.animate?.(
            [
              { opacity: 0, transform: 'translateY(6px)' },
              { opacity: 1, transform: 'translateY(0)', offset: 0.08 },
              { opacity: 1, transform: 'translateY(0)', offset: 0.8 },
              { opacity: 0, transform: 'translateY(0)' },
            ],
            { duration: 2800, easing: 'ease-out' },
          );
        }
      }),
      engine.events.on('sandbox:reset', () => hidePlateAfter(0)),
    ];
    return () => {
      window.clearTimeout(hideTimer);
      for (const stop of unsubscribe) stop();
    };
  }, [engine]);

  return (
    <div aria-live="off">
      <svg
        ref={markerRef}
        aria-hidden="true"
        width="44"
        height="44"
        viewBox="-22 -22 44 44"
        className="pointer-events-none fixed top-1/2 left-1/2 opacity-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
        style={{ transform: 'translate(-50%, -50%)' }}
      >
        <path
          d="M-17 -17 L-9 -9 M17 -17 L9 -9 M-17 17 L-9 9 M17 17 L9 9"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="square"
        />
      </svg>

      <div
        ref={plateRef}
        data-testid="target-plate"
        className="pointer-events-none fixed top-[calc(50%-84px)] left-1/2 w-44 -translate-x-1/2 font-mono text-[10px] uppercase opacity-0 transition-opacity duration-200"
      >
        <div className="flex justify-between gap-2 text-[#e6e4dc] [text-shadow:0_1px_3px_rgba(0,0,0,0.95)]">
          <span ref={nameRef} className="truncate" />
          <span ref={valueRef} />
        </div>
        <div className="relative mt-1 h-[5px] overflow-hidden bg-[#0d0f0e]/80">
          <div
            ref={trailRef}
            className="absolute inset-0 origin-left bg-[#e2603a] transition-transform delay-200 duration-500"
          />
          <div ref={barRef} className="absolute inset-0 origin-left bg-[#b8b6ad]" />
        </div>
      </div>

      <div
        ref={noticeRef}
        role="status"
        className="pointer-events-none fixed inset-x-0 top-[26%] text-center font-mono text-sm tracking-[0.08em] text-[#f0ab8f] uppercase opacity-0 [text-shadow:0_1px_6px_rgba(0,0,0,0.95)]"
      />
    </div>
  );
}

/** Machines still standing, for the status panel. */
export function HostileCount({ engine }: { engine: GameEngine }) {
  const [status, setStatus] = useState<CombatStatusInfo>(() => engine.combatStatus);
  useEffect(() => engine.events.on('combat:status', setStatus), [engine]);
  if (status.hostilesTotal === 0) return null;
  const clear = status.hostilesRemaining === 0;
  return (
    <span>
      HOSTILES:{' '}
      <strong className={clear ? 'text-[#879974]' : 'text-[#e2603a]'}>
        {clear ? 'ALL DOWN, ESC TO RESET' : `${status.hostilesRemaining}/${status.hostilesTotal}`}
      </strong>
    </span>
  );
}

/** Active map sector and threat rating around the player. */
export function SectorReadout({ engine }: { engine: GameEngine }) {
  const [sector, setSector] = useState<CombatSectorInfo | null>(() => engine.combatSector);
  useEffect(() => engine.events.on('combat:sector', (ev) => setSector(ev.sector)), [engine]);
  if (!sector) return null;
  const isHard = sector.threat === 'hard';
  const cleared = sector.remaining === 0;
  return (
    <span>
      SECTOR:{' '}
      <strong className={cleared ? 'text-[#879974]' : isHard ? 'text-[#ff8765]' : 'text-[#b8b6ad]'}>
        {sector.area}
        {isHard ? ' [HARD]' : ''} ({sector.remaining}/{sector.total})
      </strong>
    </span>
  );
}
