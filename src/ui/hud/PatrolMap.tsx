import { useEffect, useRef, useState } from 'react';
import type { GameEngine } from '@/game/core/GameEngine';
import {
  CITY,
  CITY_HALF,
  cityDistance,
  DISTRICTS,
  SERVICE_STOPS,
  onServicePad,
} from '@/game/world/Frontier';
import {
  GODOWN_SITE,
  HALF,
  RING_ROADS,
  RIM_START,
  SIZE,
  crossZ,
  heightAt,
  ringRadius,
  roadX,
  siteDistance,
} from '@/game/world/terrain/Valley';
import type { PatrolMapInfo } from '@/types/engine';
import { BASE, BLAST_RADIUS, SITES, clock, digits } from '@/game/hunt/HuntMission';
import './PatrolMap.css';

// All the paths and symbols use world metres, north up.
function trace(point: (t: number) => [number, number]) {
  return Array.from({ length: 361 }, (_, i) =>
    point(i / 360)
      .map(Math.round)
      .join(','),
  ).join(' ');
}
const mainRoads = [
  trace((t) => {
    const z = (2 * t - 1) * RIM_START;
    return [roadX(z), z];
  }),
  trace((t) => {
    const x = (2 * t - 1) * RIM_START;
    return [x, crossZ(x)];
  }),
];
const loops = RING_ROADS.map((radius) =>
  trace((t) => {
    const a = t * Math.PI * 2;
    const r = ringRadius(a, radius);
    return [Math.cos(a) * r, Math.sin(a) * r];
  }),
);

// Bake a relief print once. Shade from the north-west and trace ten-metre contours.
const resolution = 288;
let print: ImageData | undefined;
function ReliefPrint() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (typeof CanvasRenderingContext2D === 'undefined') return;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    if (!print) {
      print = ctx.createImageData(resolution, resolution);
      const prev = new Float32Array(resolution);
      const step = SIZE / resolution;
      for (let j = 0; j < resolution; j++) {
        let left = 0;
        for (let i = 0; i < resolution; i++) {
          const h = heightAt((i + 0.5) * step - HALF, (j + 0.5) * step - HALF);
          const band = Math.floor(Math.max(0, h) / 10);
          const above = prev[i]!;
          const line =
            band !== Math.floor(Math.max(0, above) / 10) ||
            band !== Math.floor(Math.max(0, left) / 10);
          const light =
            Math.max(-9, Math.min(36, h * 0.8 + (2 * h - left - above) * 1.7)) + (line ? 17 : 0);
          const k = (j * resolution + i) * 4;
          print.data[k] = 13 + light * 0.8;
          print.data[k + 1] = 30 + light;
          print.data[k + 2] = 36 + light * 0.86;
          print.data[k + 3] = 255;
          prev[i] = left = h;
        }
      }
    }
    ctx.putImageData(print, 0, 0);
  }, []);
  return <canvas ref={canvas} width={resolution} height={resolution} aria-hidden="true" />;
}

function Chart({ info }: { info: PatrolMapInfo }) {
  const { position, heading, allies, occupied, hunt } = info;
  const site = hunt && SITES[hunt.site];
  const clear = DISTRICTS.filter(({ name }) => !occupied.has(name)).length;
  const home = GODOWN_SITE;
  return (
    <section className="patrol-chart" aria-label={hunt ? 'Titan mission map' : 'Free roam map'}>
      <header>
        <b>{hunt ? 'Titan hunt' : 'Vesper Crossing'}</b>
        {hunt ? (
          <span style={{ color: 'var(--gold)' }}>
            {hunt.phase === 'search'
              ? 'Search the amber circle'
              : (hunt.grid
                  ? 'E ' + digits(hunt.grid.east) + ' · N ' + digits(hunt.grid.north)
                  : 'Scan in the amber circle') +
                ' · ' +
                clock(hunt.remaining)}
          </span>
        ) : (
          <span>
            {clear} / {DISTRICTS.length} districts cleared
          </span>
        )}
      </header>
      <div className="patrol-sheet">
        <ReliefPrint />
        <svg
          viewBox={`${-HALF} ${-HALF} ${SIZE} ${SIZE}`}
          role="img"
          aria-label="Valley roads, outlying districts and repair stops"
        >
          <defs>
            <pattern
              id="survey-grid"
              width={SIZE / 8}
              height={SIZE / 8}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M0 ${SIZE / 8}V0H${SIZE / 8}`}
                fill="none"
                stroke="#bedbd755"
                strokeWidth="4"
              />
            </pattern>
          </defs>
          <rect x={-HALF} y={-HALF} width={SIZE} height={SIZE} fill="url(#survey-grid)" />
          <g transform={`translate(${CITY.x} ${CITY.z})`} stroke="#d9c2a584" strokeWidth="5">
            <rect
              x={-CITY_HALF}
              y={-CITY_HALF}
              width={2 * CITY_HALF}
              height={2 * CITY_HALF}
              fill="#a6987140"
            />
            {Array.from({ length: CITY.blocks - 1 }, (_, i) => {
              const a = (i + 1) * CITY.block - CITY_HALF;
              return (
                <path
                  key={a}
                  d={
                    `M${a} ${-CITY_HALF}V${CITY_HALF}` +
                    (a === 0 ? '' : `M${-CITY_HALF} ${a}H${CITY_HALF}`)
                  }
                />
              );
            })}
          </g>
          <g fill="none" stroke="#afc7bb" strokeWidth="7">
            {loops.map((points, i) => (
              <polyline key={i} points={points} />
            ))}
            {mainRoads.map((points, i) => (
              <polyline key={i} points={points} stroke="#e6c28e" strokeWidth="10" />
            ))}
          </g>
          <g fill="currentColor">
            <path d="M-1060 -1100l24 68-24-15-24 15Z" />
            <text x="-1060" y="-978">
              N
            </text>
            <path d="M-1080 1040v22h250v-22" fill="none" stroke="currentColor" strokeWidth="7" />
            <text x="-955" y="1010">
              250 m
            </text>
          </g>
          {DISTRICTS.map(({ name, x, z }) => (
            <g key={name} transform={`translate(${x} ${z})`}>
              {occupied.has(name) ? (
                <path d="M0 -34 34 0 0 34 -34 0Z" fill="#ff926b" stroke="#3a201b" strokeWidth="7" />
              ) : (
                <path d="M-26 0 -7 20 30 -24" stroke="var(--mint)" strokeWidth="15" fill="none" />
              )}
              <text x={x > 860 ? -97 : x < -860 ? 97 : 0} y={z > 0 ? 102 : -68} fill="currentColor">
                {name}
              </text>
            </g>
          ))}
          {SERVICE_STOPS.map(({ x, z }) => (
            <path
              key={x}
              transform={`translate(${x} ${z})`}
              d="M-13-40h26v27h27v26h-27v27h-26V13h-27v-26h27Z"
              stroke="#122627"
              strokeWidth="6"
              fill="var(--mint)"
            />
          ))}
          <g fill="#cfdbdf">
            <text y="-75">Rail district</text>
            <text x={CITY.x} y={CITY.z - CITY_HALF - 34} fill="#f2d6ac">
              {CITY.name}
            </text>
            <rect x={home.x0} y={home.hall} width="46" height="46" fill="var(--gold)" />
            <text y="307">Godown 07</text>
          </g>
          {hunt && site && (
            <g>
              {hunt.phase !== 'search' && (
                <circle
                  cx={BASE.x}
                  cy={BASE.z}
                  r={BLAST_RADIUS}
                  fill="#f4493214"
                  stroke="#ff835c"
                  strokeWidth="7"
                  strokeDasharray="28 12"
                />
              )}
              {hunt.grid ? (
                <g transform={`translate(${site.x} ${site.z})`}>
                  <circle r="48" stroke="var(--gold)" strokeWidth="12" fill="#442619" />
                  <path stroke="var(--gold)" strokeWidth="9" d="M0-77v154M-77 0H77" />
                  <text y="-97" fill="var(--gold)">
                    Titan
                  </text>
                </g>
              ) : (
                <circle
                  cx={site.areaX}
                  cy={site.areaZ}
                  r="170"
                  fill="#ffc16633"
                  stroke="var(--gold)"
                  strokeWidth="12"
                  strokeDasharray="34 14"
                />
              )}
            </g>
          )}
          {allies.map(({ x, z }, i) => (
            <circle key={i} cx={x} cy={z} r="21" fill="#71c7ff" stroke="#07151b" strokeWidth="7" />
          ))}
          <g transform={`translate(${position.x} ${position.z}) rotate(${heading})`}>
            <circle r="60" fill="#07141b99" stroke="#fff8" strokeWidth="4" />
            <path d="M0-51 33 36 0 20-33 36Z" fill="white" stroke="#0b1e24" strokeWidth="6" />
          </g>
        </svg>
      </div>
      <footer>
        <span>
          <b>▲</b> You
        </span>
        {allies.length > 0 && (
          <span>
            <b style={{ color: '#71c7ff' }}>●</b> Squad
          </span>
        )}
        <span>
          <b style={{ color: '#ff926b' }}>◆</b> Occupied
        </span>
        <span>
          <b style={{ color: 'var(--mint)' }}>✓</b> Clear
        </span>
        <span>
          <b style={{ color: 'var(--mint)' }}>+</b> Repair
        </span>
      </footer>
    </section>
  );
}

export function PatrolMap({ engine }: { engine: GameEngine }) {
  const [info, setInfo] = useState<PatrolMapInfo | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const stops = [
      engine.events.on('patrol:map', setInfo),
      engine.events.on('patrol:toggleMap', () => setOpen((was) => !was)),
      engine.events.on('sandbox:reset', () => setOpen(false)),
    ];
    return () => stops.forEach((stop) => stop());
  }, [engine]);
  if (!info) return null;
  const { heading, sector, position, repairing } = info;
  const bearing = ((Math.round(heading) % 360) + 360) % 360;
  const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(bearing / 45) % 8];
  const distance = Math.min(
    ...SERVICE_STOPS.map((p) => Math.hypot(p.x - position.x, p.z - position.z)),
  );
  return (
    <>
      <div className="patrol-heading">
        <button
          type="button"
          aria-keyshortcuts="M"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <kbd>M</kbd> {open ? 'Close' : 'Map'}
        </button>
        <span>
          {compass} {String(bearing).padStart(3, '0')}°
        </span>
        {cityDistance(position.x, position.z) <= 0 && (
          <strong data-clear="true">{CITY.name}</strong>
        )}
        {siteDistance(position.x, position.z) === 0 ? (
          <strong data-clear="true">Godown 07</strong>
        ) : (
          sector && (
            <strong data-clear={!sector.remaining}>
              {sector.area} · {sector.remaining ? `${sector.remaining}/${sector.total}` : 'Clear'}
            </strong>
          )
        )}
        {distance < 135 && (
          <strong data-clear="true">
            {repairing
              ? 'Repairing'
              : onServicePad(position)
                ? 'Repair pad'
                : `+ Repair · ${Math.round(distance)} m`}
          </strong>
        )}
      </div>
      {open && !info.hunt?.consoleOpen && <Chart info={info} />}
    </>
  );
}
