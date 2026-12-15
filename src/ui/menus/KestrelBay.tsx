import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TITAN_MISSION_ENABLED } from '@/config/features';
import { TIDE_CATALOG, TIDE_UNIT_IDS, type TideUnitId } from '@/game/entities/enemies/TideCatalog';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { MECH_ABILITIES } from '@/game/systems/combat/MechAbilities';
import { initialRoomCodeFromUrl } from '@/game/net/invite';
import { MAX_PLAYERS } from '@/game/net/messages';
import { useGameStore } from '@/stores/useGameStore';
import { LEG_IDS, PLAYER_MECH_IDS, type LegId, type PlayerMechId } from '@/types/mech';
import {
  LIMITS,
  POSES,
  poseFor,
  type Joint,
  type LegControl,
} from '@/game/entities/mech/KestrelRig';
import { VIEWS, type InspectionSubject, type View } from '@/game/rendering/InspectionStage';
import { CoopPanel } from '@/ui/menus/CoopPanel';
import { PilotPanel } from '@/ui/menus/PilotPanel';
import './kestrel.css';

const paths = {
  settings: 'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M6 4h4v4H6zM14 10h4v4h-4zM8 16h4v4H8z',
  launch: 'M5 19 19 5m-11 0h11v11',
  reset: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  eye: 'M2 12q10-15 20 0-10 15-20 0ZM8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0Z',
  wire: 'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10M3 17l9-5m9 5-9-5V2',
  pivot: 'M12 2v11l9 6m-9-6-9 6M9 5l3-3 3 3m-8 15-4-1 1-4m13 5 4-1-1-4',
  view: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M9 12h6m-3-3v6',
  orbit: 'M4 9c-7 9 20 11 17 2-1-4-9-5-13-4m2-3L7 7l4 3m4 2a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  mouse: 'M6 8a6 6 0 0 1 12 0v8a6 6 0 0 1-12 0V8ZM12 6v5',
  sun: 'M8 12a4 4 0 1 1 8 0 4 4 0 1 1-8 0ZM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2',
  rig: 'M3 4h6v6H3zM15 14h6v6h-6zM9 7h9v7M15 17H6v-7',
  down: 'm6 9 6 6 6-6',
  pause: 'M8 5v14m8-14v14',
  pulse: 'M1 12h6l3-8 4 16 3-8h6',
  swap: 'M4 8h16l-3.5-3.5M20 16H4l3.5 3.5',
  squad:
    'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 20v-2a4 4 0 0 0-3-3.87M16 2.13a4 4 0 0 1 0 7.75',
  pilot: 'M3 5h18v14H3zM7 11a2 2 0 1 0 4 0 2 2 0 0 0-4 0M6 16q3-3 6 0M14 9h5m-5 4h4',
};
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
      strokeLinecap="round"
      fill="none"
    >
      <path d={paths[name]} />
    </svg>
  );
}
const groups = {
  Chassis: ['height', 'pitch', 'roll'],
  Legs: ['swing', 'lift', 'knee', 'ankle', 'bank'],
  Turret: ['traverse', 'elevation', 'recoil'],
} as const;
const labels: Record<Joint, string> = {
  height: 'Chassis height',
  pitch: 'Pitch',
  roll: 'Roll',
  swing: 'Hip rotation',
  lift: 'Hip elevation',
  knee: 'Knee flexion',
  ankle: 'Foot pitch',
  bank: 'Foot roll',
  traverse: 'Turret yaw',
  elevation: 'Elevation',
  recoil: 'Recoil travel',
};
function Slider({
  label,
  min,
  max,
  unit,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  unit: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const digits = unit === 'm' ? 2 : 0;
  const fill = (100 * (value - min)) / (max - min);
  return (
    <label className="k-slider">
      <span>
        {label}
        <output>
          {value.toFixed(digits)}
          {unit === 'm' ? ' m' : unit}
        </output>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        value={value}
        step={digits ? 0.01 : 1}
        style={{ background: `linear-gradient(to right,var(--signal) ${fill}%,#394149 ${fill}%)` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
function Counters({ triangles, textureBytes }: { triangles: number; textureBytes: number }) {
  const stats = useGameStore((s) => s.stats);
  const device = stats?.rendererInfo;
  return (
    <div className="k-stats" title={stats?.rendererInfo.renderer}>
      <Icon name="pulse" />
      <b>{stats?.fps ?? '–'}</b> FPS <i />
      <b>{triangles.toLocaleString('en-US')}</b> TRIS <i />
      <b>{stats?.drawCalls ?? '–'}</b> CALLS
      {device && (
        <span className="k-device" data-mode={device.graphicsMode} title={device.renderer}>
          {device.graphicsMode === 'software'
            ? 'Software rendering'
            : device.graphicsMode === 'compatibility'
              ? 'GPU fallback'
              : `GPU · ${device.gpuName ?? 'Name hidden'}`}
        </span>
      )}
      <span className="k-vram" title="Transcoded model textures including mipmaps">
        <i />
        <b>{(textureBytes / 1048576).toFixed(2)}</b> MiB TEX
      </span>
    </div>
  );
}

export function KestrelBay() {
  const engine = useGameStore((s) => s.engineInstance);
  const activeMechId = useGameStore((s) => s.mechId);
  const setMechId = useGameStore((s) => s.setMechId);
  const room = useGameStore((s) => s.room);
  const coopPanelOpen = useGameStore((s) => s.coopPanelOpen);
  const setCoopPanelOpen = useGameStore((s) => s.setCoopPanelOpen);
  const stage = engine?.inspection;
  const [inviteCode] = useState(() => initialRoomCodeFromUrl());
  const [arenaPanel, setArenaPanel] = useState(
    () => !!inviteCode && new URLSearchParams(window.location.search).get('mode') === 'arena',
  );
  const [switchingMech, setSwitchingMech] = useState(false);
  const [pilotOpen, setPilotOpen] = useState(false);

  useEffect(() => {
    if (inviteCode && !useGameStore.getState().room.active) {
      setCoopPanelOpen(true);
    }
  }, [inviteCode, setCoopPanelOpen]);
  const viewport = useRef<HTMLDivElement>(null);
  const [subject, setSubject] = useState<InspectionSubject>('player');
  const [preset, setPreset] = useState<string>('Neutral');
  const [pose, setPose] = useState(() => poseFor());
  const [part, setPart] = useState<keyof typeof groups>('Chassis');
  const [leg, setLeg] = useState<LegId>('FL');
  const [wire, setWire] = useState(false);
  const [axes, setAxes] = useState(false);
  const [light, setLight] = useState(100);
  const [lod, setLod] = useState(0);
  const [auto, setAuto] = useState(false);
  const [view, setView] = useState<View | null>('Perspective');
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !stage) return;
    const resize = () => stage.frame(el.getBoundingClientRect());
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    const canvas = document.querySelector('[data-testid="game-canvas"]');
    const manual = () => {
      setAuto(false);
      setView(null);
    };
    canvas?.addEventListener('pointerdown', manual);
    return () => {
      observer.disconnect();
      canvas?.removeEventListener('pointerdown', manual);
    };
  }, [stage]);
  useLayoutEffect(() => {
    stage?.setSubject(subject);
  }, [stage, subject]);
  useLayoutEffect(
    () => stage?.configure(pose, lod, wire, axes, light),
    [stage, subject, activeMechId, pose, lod, wire, axes, light],
  );
  useLayoutEffect(() => stage?.rotate(auto), [stage, auto]);
  function snap(v: View) {
    setAuto(false);
    setView(v);
    stage?.rotate(false);
    stage?.setView(v);
  }
  function selectSubject(next: InspectionSubject) {
    setSubject(next);
    setPose(poseFor());
    setPreset('Neutral');
    if (next !== 'player' && part === 'Legs') {
      setPart('Chassis');
    }
    setView('Perspective');
  }
  async function selectPlayerMech(id: PlayerMechId) {
    selectSubject('player');
    if (id === activeMechId) return;
    setMechId(id);
    if (!engine) return;
    setSwitchingMech(true);
    try {
      await engine.selectMech(id);
    } finally {
      setSwitchingMech(false);
    }
  }
  function reset() {
    setPose(poseFor());
    setPreset('Neutral');
    setWire(false);
    setAxes(false);
    setLod(0);
    setLight(100);
    setLeg('FL');
    setPart('Chassis');
    snap('Perspective');
  }
  function change(key: Joint, value: number) {
    setPreset('Custom');
    if (key in pose.legs[leg]) {
      setPose({ ...pose, legs: { ...pose.legs, [leg]: { ...pose.legs[leg], [key]: value } } });
    } else setPose({ ...pose, [key]: value });
  }
  const activeMech = PLAYER_MECH_CATALOG[activeMechId];
  const ability = MECH_ABILITIES[activeMechId];
  const tideSpec = subject !== 'player' ? TIDE_CATALOG[subject] : null;
  const triCount =
    subject === 'player' ? (stage?.models.levels[lod]?.triangles ?? 0) : (stage?.triangles ?? 0);
  const visibleGroups = (
    subject === 'player' ? Object.keys(groups) : (['Chassis', 'Turret'] as const)
  ) as (keyof typeof groups)[];

  return (
    <div className="k-bay">
      <header>
        <div className="k-logo">
          <svg viewBox="0 0 50 28" aria-hidden="true">
            <path
              fill="currentColor"
              d="M0 26 13 2h10L10 26zm15 0L28 2h10L25 26zm15 0L43 2h6L36 26z"
            />
          </svg>
          KESTREL <em>Q-07</em>
        </div>
        <span className="k-division">MECH INSPECTION</span>
        <div className="k-grow" />
        <span className="k-online">
          <i /> SYSTEM ONLINE
        </span>
        {!room.active && (
          <button
            type="button"
            className="k-coop k-arena"
            disabled={switchingMech}
            title="Normal mode · Play a private duel with a friend"
            onClick={() => {
              setArenaPanel(true);
              setCoopPanelOpen(true);
            }}
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M2 3v14l6-7-6-7Zm16 0v14l-6-7 6-7Z" />
            </svg>
            1v1 Arena
          </button>
        )}
        <button
          type="button"
          className={`k-coop ${room.active ? 'is-linked' : ''}`}
          onClick={() => {
            setArenaPanel(!!room.arena);
            setCoopPanelOpen(true);
          }}
        >
          <Icon name="squad" />
          <span>
            {room.active
              ? `Room ${room.code} (${room.players.length}/${room.arena ? 2 : MAX_PLAYERS})`
              : 'Squad co-op'}
          </span>
        </button>
        <button
          type="button"
          className="k-coop"
          title="Your record on this device"
          onClick={() => setPilotOpen(true)}
        >
          <Icon name="pilot" />
          <span>Pilot</span>
        </button>
        <button
          type="button"
          className="k-settings"
          title="System settings"
          aria-label="System settings"
          onClick={() => engine?.openSettings()}
        >
          <Icon name="settings" />
        </button>
        <span className="k-sep" aria-hidden="true" />
        {room.active && room.arena ? (
          <button type="button" className="k-launch" onClick={() => setCoopPanelOpen(true)}>
            1v1 Arena <Icon name="launch" />
          </button>
        ) : room.active && !room.isHost ? (
          <button type="button" className="k-launch" onClick={() => setCoopPanelOpen(true)}>
            Squad linked <Icon name="launch" />
          </button>
        ) : (
          <>
            <button
              type="button"
              className="k-deploy"
              title="The whole valley, at your own pace"
              onClick={() => engine?.enterSandbox()}
            >
              Free roam
            </button>
            <button
              type="button"
              className="k-deploy"
              title="Hold Strongpoint Vesper against six waves of the Tide"
              onClick={() => engine?.startSiege()}
            >
              <span>
                Defend <span className="k-wide">{room.active ? 'with squad' : 'the fortress'}</span>
              </span>
            </button>
            {TITAN_MISSION_ENABLED && (
              <button
                type="button"
                className="k-launch"
                title="Hunt the Titan and relay its grid to Bastion before the six-minute countdown ends"
                onClick={() => engine?.startHunt()}
              >
                <span>
                  Main mission<span className="k-wide"> · Titan</span>
                </span>
                <Icon name="launch" />
              </button>
            )}
          </>
        )}
      </header>
      <section className="k-view">
        <div className="k-roster-bar">
          <span className="k-roster-label">Deploy</span>
          <div className="k-roster" role="group" aria-label="Inspection subject">
            {PLAYER_MECH_IDS.map((id) => {
              const spec = PLAYER_MECH_CATALOG[id];
              const equipped = activeMechId === id;
              const pressed = subject === 'player' && equipped;
              const shortRole = id === 'q07' ? spec.name : spec.role.split(' / ')[0]!.toUpperCase();
              return (
                <button
                  key={id}
                  type="button"
                  title={`${spec.code} ${spec.name} — ${spec.role} (${spec.classLabel})`}
                  disabled={switchingMech || (room.active && !equipped)}
                  aria-pressed={pressed}
                  className={equipped ? 'is-equipped' : undefined}
                  onClick={() => void selectPlayerMech(id)}
                >
                  {spec.code}
                  <span className="k-wide"> {shortRole}</span>
                </button>
              );
            })}
            <span className="k-roster-sep" aria-hidden="true" />
            {TIDE_UNIT_IDS.map((id: TideUnitId) => {
              const spec = TIDE_CATALOG[id];
              return (
                <button
                  key={id}
                  type="button"
                  title={`${spec.code} ${spec.name} — ${spec.role}`}
                  aria-pressed={subject === id}
                  onClick={() => selectSubject(id)}
                >
                  {spec.code} {spec.name}
                </button>
              );
            })}
          </div>
        </div>
        <div className="k-stage">
          <div className="k-identity">
            <div>
              <i />{' '}
              {tideSpec
                ? `TIDE ${tideSpec.code} // ${tideSpec.role.toUpperCase()} (${tideSpec.legCount} LEGS)`
                : `${activeMech.code} // ${activeMech.role.toUpperCase()} — ${activeMech.classLabel.toUpperCase()}`}
            </div>
            <h1>{tideSpec ? tideSpec.name : activeMech.name}</h1>
            {!tideSpec && (
              <p className="k-class-meta">
                {activeMech.summary}
                {activeMechId !== 'sniper' && (
                  <strong>
                    R · {ability.name} — {ability.hint}
                  </strong>
                )}
                <span>
                  HULL {activeMech.defense.maxHull} · TOP{' '}
                  {activeMech.movement.boostSpeedMps.toFixed(1)} M/S ·{' '}
                  {activeMech.weapon.shortName.toUpperCase()}
                  {switchingMech ? ' · LOADING RIG...' : ''}
                </span>
              </p>
            )}
          </div>
          <div className="k-focus" ref={viewport} />
          <div className="k-cameras">
            <div className="k-seg">
              {VIEWS.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v && !auto}
                  onClick={() => snap(v)}
                >
                  {v}
                </button>
              ))}
            </div>
            <button
              type="button"
              title="Auto orbit"
              aria-label="Auto orbit"
              aria-pressed={auto}
              onClick={() => {
                setAuto(!auto);
                setView(null);
              }}
            >
              <Icon name={auto ? 'pause' : 'orbit'} />
            </button>
            <button
              type="button"
              title="Recenter camera"
              aria-label="Recenter camera"
              onClick={() => snap('Perspective')}
            >
              <Icon name="view" />
            </button>
          </div>
          <footer>
            <Counters
              triangles={triCount}
              textureBytes={
                subject === 'player' ? (stage?.models.levels[lod]?.textureBytes ?? 0) : 0
              }
            />
            <div className="k-hints">
              <Icon name="mouse" />
              Drag to orbit <i /> Scroll to zoom
            </div>
          </footer>
        </div>
      </section>
      <aside>
        <div className="k-panel-title">
          <Icon name="rig" />
          <h2>Rig inspector</h2>
          <button onClick={reset} title="Reset model and camera">
            <Icon name="reset" />
            Reset
          </button>
        </div>
        <div className="k-pane">
          {subject === 'player' && (
            <label className="k-pose">
              <strong>Pose preset</strong>
              <span>
                <select
                  value={preset}
                  onChange={(e) => {
                    const p = e.target.value as (typeof POSES)[number];
                    setPreset(p);
                    setPose(poseFor(p));
                  }}
                >
                  {POSES.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                  {preset === 'Custom' && <option disabled>Custom</option>}
                </select>
                <Icon name="down" />
              </span>
            </label>
          )}
          <div className="k-seg">
            {visibleGroups.map((p) => (
              <button key={p} aria-pressed={p === part} onClick={() => setPart(p)}>
                {p}
              </button>
            ))}
          </div>
          {subject === 'player' && part === 'Legs' && (
            <div className="k-seg k-legs">
              {LEG_IDS.map((id) => (
                <button key={id} aria-pressed={leg === id} onClick={() => setLeg(id)}>
                  {id}
                </button>
              ))}
            </div>
          )}
          {groups[part].map((key) => {
            const val =
              key in pose.legs[leg]
                ? pose.legs[leg][key as keyof LegControl]
                : pose[key as Exclude<Joint, keyof LegControl>];
            return (
              <Slider
                key={key}
                label={labels[key]}
                min={LIMITS[key][0]}
                max={LIMITS[key][1]}
                unit={key === 'height' || key === 'recoil' ? 'm' : '°'}
                value={val}
                onChange={(v) => change(key, v)}
              />
            );
          })}
        </div>
        <div className="k-pane k-display">
          <h3>
            <Icon name="eye" />
            Viewport
          </h3>
          {subject === 'player' && (
            <div className="k-detail">
              Level of detail
              <div className="k-seg">
                {[0, 1, 2].map((i) => (
                  <button key={i} onClick={() => setLod(i)} aria-pressed={lod === i}>
                    LOD {i}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button role="switch" aria-checked={wire} onClick={() => setWire(!wire)}>
            <Icon name="wire" />
            Wireframe
            <i />
          </button>
          <button role="switch" aria-checked={axes} onClick={() => setAxes(!axes)}>
            <Icon name="pivot" />
            Joint pivots
            <i />
          </button>
          <div className="k-light">
            <Icon name="sun" />
            <Slider
              label="Lighting"
              min={15}
              max={180}
              value={light}
              unit="%"
              onChange={setLight}
            />
          </div>
        </div>
      </aside>
      {coopPanelOpen && (
        <CoopPanel
          initialCode={inviteCode}
          arenaPanel={arenaPanel}
          onClose={() => setCoopPanelOpen(false)}
        />
      )}
      {pilotOpen && <PilotPanel onClose={() => setPilotOpen(false)} />}
    </div>
  );
}
