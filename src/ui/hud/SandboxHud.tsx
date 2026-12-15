import { FpsMeter } from './FpsMeter';
import { useEffect, useRef, useState } from 'react';
import { inviteUrlFor } from '@/game/net/invite';
import { MAX_PLAYERS } from '@/game/net/messages';
import { useGameStore } from '@/stores/useGameStore';
import type { ReticleTelemetry } from '@/types/engine';
import { CombatReadout, DefenseReadout } from '@/ui/hud/CombatReadout';
import { SiegeHud } from '@/ui/hud/SiegeHud';
import { ArenaHud } from './ArenaHud';
import { PatrolMap } from '@/ui/hud/PatrolMap';
import { HuntHud } from './HuntHud';
import { WeaponReadout } from '@/ui/hud/WeaponReadout';
import { ScopeOverlay } from './MechReadout';
import './SandboxHud.css';

export function SandboxHud() {
  const engine = useGameStore((s) => s.engineInstance);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const room = useGameStore((s) => s.room);
  const arena = engine?.battleMode === 'arena';
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [thermal, setThermal] = useState(false);

  const reticleFrameRef = useRef<HTMLDivElement>(null);
  const adsCornersRef = useRef<HTMLDivElement>(null);
  const gunSightRef = useRef<HTMLDivElement>(null);
  const gunRingRef = useRef<HTMLDivElement>(null);
  const reloadFillRef = useRef<HTMLDivElement>(null);
  const rangeTextRef = useRef<HTMLSpanElement>(null);
  const adsTagRef = useRef<HTMLSpanElement>(null);
  const elevWarnRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!engine) {
      return;
    }

    const syncReticle = (r: ReticleTelemetry) => {
      setZoom(r.scopeZoom);
      setThermal(r.thermal);
      if (reticleFrameRef.current) {
        reticleFrameRef.current.hidden = !!r.scopeZoom;
        const kick = r.weapon === 'minigun' ? r.heat * 0.4 : (1 - r.cannonReadyRatio) * 0.22;
        const kickScale = kick > 0.003 ? 1 + kick : r.aiming ? 0.84 : 1;
        reticleFrameRef.current.style.transform = `translate3d(-50%, -50%, 0) scale(${kickScale.toFixed(3)})`;
      }
      if (adsCornersRef.current) {
        adsCornersRef.current.style.opacity = r.aiming && !r.scopeZoom ? '1' : '0';
        adsCornersRef.current.style.transform = r.aiming
          ? 'translate3d(-50%, -50%, 0) scale(1)'
          : 'translate3d(-50%, -50%, 0) scale(1.14)';
      }
      if (gunSightRef.current) {
        gunSightRef.current.style.transform = `translate3d(calc(-50% + ${r.gunOffsetPxX.toFixed(1)}px), calc(-50% + ${r.gunOffsetPxY.toFixed(1)}px), 0)`;
        gunSightRef.current.style.opacity = r.visible ? '1' : '0';
      }
      if (gunRingRef.current) {
        gunRingRef.current.style.color = r.aligned ? '#88efdc' : '#ffc36a';
        gunRingRef.current.style.transform = r.aligned ? 'scale(0.86)' : 'scale(1.06)';
      }
      if (reloadFillRef.current) {
        const gunning = r.weapon === 'minigun';
        const fill = gunning ? 1 - r.heat : r.cannonReadyRatio;
        reloadFillRef.current.style.width = `${Math.round(fill * 100)}%`;
        reloadFillRef.current.style.backgroundColor =
          r.overheated && gunning
            ? '#e2603a'
            : fill >= (gunning ? 0.35 : 0.99)
              ? '#88efdc'
              : '#ffc36a';
      }
      if (rangeTextRef.current) {
        rangeTextRef.current.textContent = r.rangeMeters !== null ? `${r.rangeMeters} M` : '--- M';
      }
      if (adsTagRef.current) {
        adsTagRef.current.style.display = r.aiming && !r.scopeZoom ? 'inline' : 'none';
      }
      if (elevWarnRef.current) {
        elevWarnRef.current.style.display = r.outOfElevationLimits ? 'inline' : 'none';
      }
    };

    return engine.events.on('reticle:updated', syncReticle);
  }, [engine]);

  useEffect(() => {
    if (!engine) return;
    let timer = 0;
    const stop = engine.events.on('room:notice', ({ text }) => {
      setNotice(text);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(null), 3200);
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [engine]);

  const copyInvite = () => {
    if (!room.code) return;
    void navigator.clipboard?.writeText(inviteUrlFor(room.code)).then(() => {
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1800);
    });
  };

  return (
    <div
      className="flight-hud pointer-events-none fixed inset-0 z-20 select-none"
      data-camera={cameraMode}
    >
      {zoom > 0 && cameraMode !== 'debug-orbit' && <ScopeOverlay zoom={zoom} thermal={thermal} />}
      <div className="hud-top-right">
        <div className="hud-actions">
          {!arena && room.active && room.code && (
            <button
              type="button"
              onClick={copyInvite}
              title="Copy room invite link"
              className="hud-pill hud-pill-coop"
            >
              {copiedInvite
                ? 'Invite Copied'
                : `Room ${room.code} · ${room.players.length}/${MAX_PLAYERS}`}
            </button>
          )}
          <button
            type="button"
            aria-label="Pause or exit menu"
            title="Pause / Exit (Esc)"
            onClick={() => engine?.pause()}
            className="hud-pill"
          >
            Menu
          </button>
          <button
            type="button"
            aria-label="System settings"
            title="System settings"
            onClick={() => engine?.openSettings()}
            className="hud-settings"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M10 2h4l.55 2.25 1.46.6 1.98-1.2 2.36 2.36-1.2 1.98.6 1.46L22 10v4l-2.25.55-.6 1.46 1.2 1.98-2.36 2.36-1.98-1.2-1.46.6L14 22h-4l-.55-2.25-1.46-.6-1.98 1.2-2.36-2.36 1.2-1.98-.6-1.46L2 14v-4l2.25-.55.6-1.46-1.2-1.98 2.36-2.36 1.98 1.2 1.46-.6Z" />
              <circle cx="12" cy="12" r="3.5" />
            </svg>
          </button>
        </div>

        {!arena && room.active && cameraMode !== 'cockpit' && (
          <div className="hud-squad" aria-label="Squad status">
            {room.players.map((p) => (
              <div key={p.id} className="hud-squad-row">
                <div className="hud-squad-meta">
                  <span>
                    {p.name}
                    {p.id === 0 ? ' [H]' : ''}
                  </span>
                  <b className={p.down ? 'is-down' : ''}>{p.down ? 'DOWN' : `${p.hull}%`}</b>
                </div>
                <div className="hud-squad-bar">
                  <span
                    className={p.down ? 'is-down' : ''}
                    style={{ transform: `scaleX(${p.hull / 100})` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Center tactical command reticle + ADS zoom framing + live 3D gun-bore sight */}
      {cameraMode !== 'debug-orbit' && (
        <>
          {/* Exact 56x56 optical reticle centered cleanly without Tailwind CSS translate collision */}
          <div
            ref={reticleFrameRef}
            className="pointer-events-none fixed top-1/2 left-1/2 h-14 w-14 transition-transform duration-75"
            style={{ transform: 'translate3d(-50%, -50%, 0)' }}
          >
            <svg
              aria-hidden="true"
              width="56"
              height="56"
              viewBox="-28 -28 56 56"
              className="block drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
            >
              {/* Four crisp optical stadia lines with open center */}
              <line
                x1="-18"
                y1="0"
                x2="-7"
                y2="0"
                stroke="#e6e4dc"
                strokeWidth="1.25"
                strokeOpacity="0.9"
              />
              <line
                x1="7"
                y1="0"
                x2="18"
                y2="0"
                stroke="#e6e4dc"
                strokeWidth="1.25"
                strokeOpacity="0.9"
              />
              <line
                x1="0"
                y1="-18"
                x2="0"
                y2="-7"
                stroke="#e6e4dc"
                strokeWidth="1.25"
                strokeOpacity="0.9"
              />
              <line
                x1="0"
                y1="7"
                x2="0"
                y2="15"
                stroke="#e6e4dc"
                strokeWidth="1.25"
                strokeOpacity="0.9"
              />
              {/* Corner mil-brackets */}
              <path
                d="M-11 -6 V-11 H-6 M6 -11 H11 V-6 M-11 6 V11 H-6 M6 11 H11 V6"
                fill="none"
                stroke="#e6e4dc"
                strokeWidth="1"
                strokeOpacity="0.48"
              />
              {/* Pinpoint center pip */}
              <circle cx="0" cy="0" r="1.25" fill="#ffc36a" />
            </svg>
          </div>

          {/* Wide ADS optical frame shown smoothly while holding RMB */}
          <div
            ref={adsCornersRef}
            className="pointer-events-none fixed top-1/2 left-1/2 h-52 w-72 opacity-0 transition-[opacity,transform] duration-100"
            style={{ transform: 'translate3d(-50%, -50%, 0) scale(1.14)' }}
          >
            <svg
              aria-hidden="true"
              width="288"
              height="208"
              viewBox="0 0 288 208"
              className="block drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
            >
              <path
                d="M2 22 V2 H22 M266 2 H286 V22 M2 186 V206 H22 M266 206 H286 V186"
                fill="none"
                stroke="#88efdc"
                strokeWidth="1.25"
                strokeOpacity="0.72"
              />
            </svg>
          </div>

          {/* Below-reticle reload strip + rangefinder + ADS / elevation readouts */}
          <div className="pointer-events-none fixed top-[calc(50%+30px)] left-1/2 -translate-x-1/2">
            <div className="mx-auto h-[2px] w-7 bg-[#0d0f0e]/85">
              <div
                ref={reloadFillRef}
                className="h-full bg-[#88efdc] transition-[width] duration-75"
                style={{ width: '100%' }}
              />
            </div>
            <div className="mt-1 flex items-center justify-center gap-1.5 font-mono text-[9px] tracking-[0.12em] text-[#e6e4dc]/85 uppercase drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]">
              <span ref={adsTagRef} className="hidden text-[#88efdc]">
                OPTIC
              </span>
              <span ref={rangeTextRef}>--- M</span>
              <span ref={elevWarnRef} className="hidden text-[#ffc36a]">
                ELV
              </span>
            </div>
          </div>

          {/* Live 3D gun-bore sight tracking where physical barrel projectiles will land */}
          <div
            ref={gunSightRef}
            className="pointer-events-none fixed top-1/2 left-1/2 h-[22px] w-[22px]"
            style={{ transform: 'translate3d(-50%, -50%, 0)' }}
          >
            <div
              ref={gunRingRef}
              className="text-[#88efdc] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] transition-[color,transform] duration-75"
            >
              <svg
                aria-hidden="true"
                width="22"
                height="22"
                viewBox="-11 -11 22 22"
                className="block"
              >
                <circle
                  cx="0"
                  cy="0"
                  r="6.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeDasharray="6 3"
                />
              </svg>
            </div>
          </div>

          {engine && <CombatReadout engine={engine} />}
          <FpsMeter />
        </>
      )}

      {engine && <DefenseReadout engine={engine} />}
      {engine && <WeaponReadout engine={engine} />}
      {engine && (arena ? <ArenaHud engine={engine} /> : <SiegeHud engine={engine} />)}
      {engine && !arena && engine.battleMode !== 'siege' && <PatrolMap engine={engine} />}
      {engine?.battleMode === 'hunt' && <HuntHud engine={engine} />}
      {notice && (
        <div role="status" className="hud-notice">
          {notice}
        </div>
      )}
    </div>
  );
}
