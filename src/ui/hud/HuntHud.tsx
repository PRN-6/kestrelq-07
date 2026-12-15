import { useEffect, useState } from 'react';
import type { GameEngine } from '@/game/core/GameEngine';
import {
  CHARGE_SECONDS,
  FLIGHT_SECONDS,
  SCAN_RADIUS,
  SCAN_SECONDS,
  WAKE_RADIUS,
  cinematic,
  clock,
  digits,
  type HuntInfo,
} from '@/game/hunt/HuntMission';
import { useGameStore } from '@/stores/useGameStore';
import './HuntHud.css';

function FireControl({ engine, info }: { engine: GameEngine; info: HuntInfo }) {
  const [error, setError] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        engine.setHuntConsole(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine]);

  if (!info.grid) return null;
  return (
    <div
      className="hunt-console"
      onClick={(event) => {
        if (event.target === event.currentTarget) engine.setHuntConsole(false);
      }}
    >
      <form
        aria-label="Bastion fire control"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            engine.setHuntConsole(false);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          if (!engine.fireBastion(Number(values.get('east')), Number(values.get('north'))))
            setError(true);
        }}
      >
        <header>
          <b>JG-03 · Bastion</b>
          <strong>{clock(info.remaining)}</strong>
        </header>
        <h2>Heavy artillery</h2>
        <p>Enter the grid received from the squad.</p>
        <section>
          {(['east', 'north'] as const).map((axis, i) => (
            <label key={axis}>
              {axis} <b>{digits(info.grid![axis])}</b>
              <input
                aria-label={axis}
                name={axis}
                type="text"
                inputMode="numeric"
                pattern="[0-9]{1,4}"
                maxLength={4}
                autoFocus={i === 0}
                autoComplete="off"
                required
                placeholder="0000"
                onInput={(event) => {
                  setError(false);
                  const el = event.currentTarget;
                  el.value = el.value.replace(/\D/g, '');
                  if (i === 0 && el.value.length === 4)
                    el.form?.querySelector<HTMLInputElement>('[name=north]')?.focus();
                }}
              />
            </label>
          ))}
        </section>
        {error && <p role="alert">Grid mismatch. Check both numbers.</p>}
        <footer>
          <button type="button" onClick={() => engine.setHuntConsole(false)}>
            Esc · Cancel
          </button>
          <button type="submit">Enter · Fire</button>
        </footer>
      </form>
    </div>
  );
}

export function HuntHud({ engine }: { engine: GameEngine }) {
  const room = useGameStore((state) => state.room);
  const [info, setInfo] = useState(() => engine.huntInfo);
  useEffect(() => engine.events.on('hunt:changed', setInfo), [engine]);
  if (!info) return null;
  const { phase, remaining, grid, distance, bearing, scan } = info;
  const pilot = (seat: number) => room.players.find((p) => p.id === seat)?.name ?? 'Pilot';
  if (cinematic(phase)) {
    const strike = phase === 'strike' || phase === 'won';
    const incoming = info.flight < FLIGHT_SECONDS;
    const flash = Math.max(0, 1 - Math.abs(info.flight - FLIGHT_SECONDS - 0.12) * 1.8);
    return (
      <div className="hunt-ending" data-strike={strike}>
        <div style={{ opacity: flash * (strike ? 0.38 : 0.78) }} />
        <strong role="alert">
          {strike
            ? incoming
              ? 'Bastion · Artillery away'
              : 'Direct hit · Titan disabled'
            : incoming
              ? 'Nuclear alert · Enemy artillery incoming'
              : 'Nuclear impact · Godown 07'}
        </strong>
      </div>
    );
  }
  const search = phase === 'search';
  const newAlert = !search && remaining > CHARGE_SECONDS - 6;
  const inRange = distance <= SCAN_RADIUS;
  const aim = String(bearing).padStart(3, '0') + '° · ' + distance + ' m';
  return (
    <>
      <section className="hunt-tracker" data-active={!search} aria-label="Main mission">
        <header>
          <b>
            {search
              ? '01 / Find the Titan'
              : grid
                ? '03 / Grid transmitted'
                : '02 / Scan the Titan'}
          </b>
          <strong>{search ? 'Dormant' : clock(remaining)}</strong>
        </header>
        {!search && (
          <div className="hunt-meter">
            <i style={{ width: (1 - remaining / CHARGE_SECONDS) * 100 + '%' }} />
          </div>
        )}
        {search ? (
          <>
            <div>
              Search area <b>{aim}</b> · <kbd>M</kbd> map
            </div>
            <small>Entering {WAKE_RADIUS} m starts a six-minute nuclear countdown.</small>
          </>
        ) : grid ? (
          <>
            <div>
              {room.active ? pilot(info.scanner) + ' · ' : ''}
              <b>
                E {digits(grid.east)} &nbsp; N {digits(grid.north)}
              </b>
            </div>
            {info.canFire ? (
              <button type="button" onClick={() => engine.setHuntConsole(true)}>
                <kbd>B</kbd> {info.gunner < 0 ? 'Call allied Bastion' : 'Open Bastion fire control'}
              </button>
            ) : (
              <small>
                {info.gunner >= 0
                  ? 'Bastion · ' + pilot(info.gunner) + ' has fire control'
                  : 'Waiting for pilot recovery'}
              </small>
            )}
          </>
        ) : (
          <>
            <div>
              Titan <b>{aim}</b> · Railgun charging
            </div>
            {info.scanner !== -1 ? (
              <small>
                {room.active ? pilot(info.scanner) + ' · ' : ''}Sending grid ·{' '}
                {Math.floor((100 * scan) / SCAN_SECONDS)}%
              </small>
            ) : inRange && info.online ? (
              <b>
                Press <kbd>G</kbd> to scan &amp; send grid · Stay in range for {SCAN_SECONDS}s
              </b>
            ) : (
              <small>Get within {SCAN_RADIUS} m to scan. Only Bastion can stop it.</small>
            )}
          </>
        )}
      </section>
      {(newAlert || remaining <= 10) && !info.consoleOpen && (
        <strong className="hunt-alert" role="alert">
          {newAlert ? 'Titan online · Nuclear artillery charging' : 'Nuclear launch imminent'}
        </strong>
      )}
      {info.consoleOpen && <FireControl engine={engine} info={info} />}
    </>
  );
}
