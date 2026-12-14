import { useEffect, useState } from 'react';
import type { GameEngine } from '@/game/core/GameEngine';
import { SHELL_BLAST_METRES } from '@/game/siege/LegionBarrage';
import { FORTRESS_PARTS } from '@/game/siege/FortressPlan';
import { crossZ, roadX } from '@/game/world/terrain/Valley';
import type { SiegeBlip, SiegeInfo, SiegeNotice } from '@/types/engine';
import './SiegeHud.css';

const NOTICE_MS = 5200;
/** The part of the valley on the map, in metres. North is up. */
const MAP = { x0: -96, x1: 96, z0: -112, z1: 126 } as const;

const steps = (from: number, to: number, count: number) =>
  Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
const ROADS = [
  steps(MAP.z0, MAP.z1, 34).map((z) => `${roadX(z).toFixed(1)},${z.toFixed(1)}`),
  steps(MAP.x0, MAP.x1, 28).map((x) => `${x.toFixed(1)},${crossZ(x).toFixed(1)}`),
].map((points) => points.join(' '));

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function Blip({ kind, x, z, yaw = 0 }: SiegeBlip) {
  const inside = x > MAP.x0 && x < MAP.x1 && z > MAP.z0 && z < MAP.z1;
  const cx = Math.max(MAP.x0 + 4, Math.min(MAP.x1 - 4, x));
  const cz = Math.max(MAP.z0 + 4, Math.min(MAP.z1 - 4, z));
  const place = `translate(${cx.toFixed(1)} ${cz.toFixed(1)})`;
  if (kind === 'self' || kind === 'ally')
    return (
      <path
        className="siege-blip"
        data-kind={kind}
        d="M0-9 6 7 0 3.6-6 7Z"
        transform={`${place} rotate(${((yaw * 180) / Math.PI).toFixed(0)})`}
      />
    );
  if (kind === 'shell')
    return (
      <circle className="siege-blip" data-kind="shell" r={SHELL_BLAST_METRES} transform={place} />
    );
  return (
    <path
      className="siege-blip"
      data-kind={kind}
      data-far={!inside}
      d={
        kind === 'light'
          ? 'M0-4.4 4.4 0 0 4.4-4.4 0Z'
          : kind === 'heavy'
            ? 'M-5-5H5V5H-5Z'
            : 'M0-7 6 5H-6Z'
      }
      transform={place}
    />
  );
}

function SiegeMap({ info, blips }: { info: SiegeInfo; blips: readonly SiegeBlip[] }) {
  return (
    <svg
      className="siege-map"
      viewBox={`${MAP.x0} ${MAP.z0} ${MAP.x1 - MAP.x0} ${MAP.z1 - MAP.z0}`}
      role="img"
      aria-label="Map of the approach, north at the top"
    >
      {ROADS.map((points) => (
        <polyline key={points} className="siege-road" points={points} />
      ))}
      {FORTRESS_PARTS.map(({ id, x, z, w, d, kind }, i) => {
        const ratio = info.parts[i] ?? 1;
        const width = Math.max(w, 2.6),
          depth = Math.max(d, 2.6);
        return (
          <rect
            key={id}
            className="siege-part"
            data-core={kind === 'core'}
            data-state={ratio === 0 ? 'down' : ratio < 0.45 ? 'weak' : 'good'}
            {...{ x: x - width / 2, y: z - depth / 2, width, height: depth }}
          />
        );
      })}
      {blips.map((blip, i) => (
        <Blip key={i} {...blip} />
      ))}
    </svg>
  );
}

function SiegeStatus({ info }: { info: SiegeInfo }) {
  const { phase, wave, waves, waveName, seconds, hostiles, core, repairing } = info;
  const waiting = phase === 'prepare' || phase === 'lull';
  const percent = Math.ceil(core * 100);
  return (
    <section className="siege-status" aria-label="Siege">
      <div className="siege-line">
        <span>
          Wave <b>{wave}</b>/{waves}
        </span>
        <strong>{waveName}</strong>
        <span className="siege-count" data-waiting={waiting}>
          {waiting ? (
            <>
              in <b>{clock(seconds)}</b>
            </>
          ) : (
            <>
              <b>{hostiles}</b> hostile{hostiles === 1 ? '' : 's'}
            </>
          )}
        </span>
      </div>
      <div
        className="siege-core"
        role="meter"
        aria-label="Command bunker"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        data-state={core < 0.35 ? 'critical' : core < 0.65 ? 'damaged' : 'normal'}
      >
        <span style={{ transform: `scaleX(${core})` }} />
      </div>
      <div className="siege-foot">
        <span>Command bunker</span>
        {repairing && <em>Repairing hull</em>}
        <b>{percent}%</b>
      </div>
    </section>
  );
}

function SiegeNotices({ engine }: { engine: GameEngine }) {
  const [notice, setNotice] = useState<SiegeNotice | null>(null);
  useEffect(() => {
    let timer = 0;
    const stop = engine.events.on('siege:notice', (next) => {
      setNotice(next);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [engine]);
  if (!notice) return null;
  return (
    <div key={notice.title} role="status" className="siege-notice" data-tone={notice.tone}>
      <strong>{notice.title}</strong>
      <span>{notice.text}</span>
    </div>
  );
}

/** Wave, bunker, map and warnings. Shows nothing outside a siege. */
export function SiegeHud({ engine }: { engine: GameEngine }) {
  const [info, setInfo] = useState<SiegeInfo | null>(() => engine.siegeInfo);
  const [blips, setBlips] = useState<readonly SiegeBlip[]>([]);
  useEffect(() => {
    const stops = [
      engine.events.on('siege:changed', (next) => setInfo(next)),
      engine.events.on('siege:map', (next) => setBlips(next.blips)),
    ];
    return () => stops.forEach((stop) => stop());
  }, [engine]);

  const self = blips.find(({ kind }) => kind === 'self');
  const underFire =
    self !== undefined &&
    blips.some(
      ({ kind, x, z }) =>
        kind === 'shell' && Math.hypot(x - self.x, z - self.z) < SHELL_BLAST_METRES + 2,
    );
  return (
    <>
      <SiegeNotices engine={engine} />
      {info && (
        <>
          <SiegeStatus info={info} />
          <SiegeMap info={info} blips={blips} />
          {underFire && (
            <div className="siege-shelling" role="alert">
              Shell incoming · Move
            </div>
          )}
        </>
      )}
    </>
  );
}
