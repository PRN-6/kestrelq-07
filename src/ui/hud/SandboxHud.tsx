import { useEffect, useRef, useState } from 'react';
import { unitName } from '@/game/entities/mech/KestrelRig';
import { inviteUrlFor } from '@/game/net/invite';
import { MAX_PLAYERS } from '@/game/net/messages';
import { useGameStore } from '@/stores/useGameStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { GrappleState, ReticleTelemetry } from '@/types/engine';
import { CombatReadout, DefenseReadout, HostileCount, SectorReadout } from '@/ui/hud/CombatReadout';

const grappleLabels: Record<GrappleState, string> = {
  ready: 'Ready',
  flying: 'Firing',
  attached: 'Latched',
  pulling: 'Pulling',
  miss: 'Miss',
};

function showGrapple(el: HTMLSpanElement | null, state: GrappleState) {
  if (!el || el.dataset.state === state) return;
  el.dataset.state = state;
  el.textContent = grappleLabels[state];
  el.style.color =
    state === 'attached'
      ? '#b2d890'
      : state === 'ready'
        ? '#a4a79d'
        : state === 'miss'
          ? '#ed8466'
          : '#ffc362';
}

export function SandboxHud() {
  const engine = useGameStore((s) => s.engineInstance);
  const pointerLocked = useGameStore((s) => s.pointerLocked);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const debugVisible = useGameStore((s) => s.debugVisible);
  const stats = useGameStore((s) => s.stats);
  const room = useGameStore((s) => s.room);
  const toggleDebugVisible = useGameStore((s) => s.toggleDebugVisible);
  const physicsDebug = useSettingsStore((s) => s.physicsDebug);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const reticleFrameRef = useRef<HTMLDivElement>(null);
  const adsCornersRef = useRef<HTMLDivElement>(null);
  const gunSightRef = useRef<HTMLDivElement>(null);
  const gunRingRef = useRef<HTMLDivElement>(null);
  const reloadFillRef = useRef<HTMLDivElement>(null);
  const rangeTextRef = useRef<HTMLSpanElement>(null);
  const adsTagRef = useRef<HTMLSpanElement>(null);
  const elevWarnRef = useRef<HTMLSpanElement>(null);
  const leftCable = useRef<HTMLSpanElement>(null);
  const rightCable = useRef<HTMLSpanElement>(null);
  const pullHint = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!engine) {
      return;
    }

    const syncReticle = (r: ReticleTelemetry) => {
      showGrapple(leftCable.current, r.grappleLeft);
      showGrapple(rightCable.current, r.grappleRight);
      if (pullHint.current) {
        pullHint.current.hidden = r.grappleLeft !== 'attached' && r.grappleRight !== 'attached';
      }
      if (reticleFrameRef.current) {
        const kickScale =
          r.cannonReadyRatio < 0.99 ? 1 + (1 - r.cannonReadyRatio) * 0.22 : r.aiming ? 0.84 : 1;
        reticleFrameRef.current.style.transform = `translate3d(-50%, -50%, 0) scale(${kickScale.toFixed(3)})`;
      }
      if (adsCornersRef.current) {
        adsCornersRef.current.style.opacity = r.aiming ? '1' : '0';
        adsCornersRef.current.style.transform = r.aiming
          ? 'translate3d(-50%, -50%, 0) scale(1)'
          : 'translate3d(-50%, -50%, 0) scale(1.14)';
      }
      if (gunSightRef.current) {
        gunSightRef.current.style.transform = `translate3d(calc(-50% + ${r.gunOffsetPxX.toFixed(1)}px), calc(-50% + ${r.gunOffsetPxY.toFixed(1)}px), 0)`;
        gunSightRef.current.style.opacity = r.visible ? '1' : '0';
      }
      if (gunRingRef.current) {
        gunRingRef.current.style.color = r.aligned
          ? 'rgba(135, 153, 116, 0.92)'
          : 'rgba(212, 148, 42, 0.95)';
        gunRingRef.current.style.transform = r.aligned ? 'scale(0.86)' : 'scale(1.06)';
      }
      if (reloadFillRef.current) {
        reloadFillRef.current.style.width = `${Math.round(r.cannonReadyRatio * 100)}%`;
        reloadFillRef.current.style.backgroundColor =
          r.cannonReadyRatio >= 0.99 ? '#6a7a5a' : '#d4942a';
      }
      if (rangeTextRef.current) {
        rangeTextRef.current.textContent = r.rangeMeters !== null ? `${r.rangeMeters} M` : '--- M';
      }
      if (adsTagRef.current) {
        adsTagRef.current.style.display = r.aiming ? 'inline' : 'none';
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

  const cannonReadyRatio = stats?.cannonReadyRatio ?? 1;
  const cannonReady = cannonReadyRatio >= 0.99;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4">
      {/* Top tactical bar */}
      <div className="flex items-start justify-between gap-4">
        {/* The cabin's own displays carry these readings in first person. */}
        <div className="flex flex-col items-start gap-2">
          <div
            className={`border border-[#353d37] bg-[#0d0f0e]/85 px-3 py-2 font-mono text-[11px] uppercase ${
              cameraMode === 'cockpit' ? 'invisible' : ''
            }`}
          >
            <div className="flex items-center gap-2 text-[#e6e4dc]">
              <span className="h-2 w-2 bg-[#6a7a5a]" />
              <span>
                {room.active
                  ? `CO-OP // ROOM ${room.code} • ${room.players.length}/${MAX_PLAYERS} (${room.isHost ? 'HOST' : 'SQUAD'})`
                  : `ENGINEERING SANDBOX // ${unitName}`}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-3 text-[10px] text-[#7f8078]">
              <span>
                CAM:{' '}
                <strong className="text-[#d4942a]">
                  {cameraMode === 'third-person' ? '3P FOLLOW' : 'DEBUG ORBIT'}
                </strong>
              </span>
              <span>
                VEL:{' '}
                <strong className="text-[#879974]">
                  {(stats?.playerSpeedMps ?? 0).toFixed(1)} M/S
                </strong>
              </span>
              <span>
                57MM:{' '}
                <strong className={cannonReady ? 'text-[#879974]' : 'text-[#d4942a]'}>
                  {cannonReady ? 'READY' : `RELOAD ${Math.round(cannonReadyRatio * 100)}%`}
                </strong>
              </span>
              {engine && <HostileCount engine={engine} />}
              {engine && <SectorReadout engine={engine} />}
              <span>
                INPUT:{' '}
                <strong className={pointerLocked ? 'text-[#879974]' : 'text-[#b8b6ad]'}>
                  {pointerLocked ? 'POINTER LOCKED' : 'RMB AIM / LMB FIRE'}
                </strong>
              </span>
            </div>
          </div>

          {room.active && cameraMode !== 'cockpit' && (
            <div className="w-56 border border-[#353d37] bg-[#0d0f0e]/85 px-2.5 py-2 font-mono text-[10px] uppercase">
              <div className="mb-1 flex justify-between text-[#7f8078]">
                <span>Squad</span>
                <span>{room.code}</span>
              </div>
              <div className="space-y-1.5">
                {room.players.map((p) => (
                  <div key={p.id} className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2 text-[#e6e4dc]">
                      <span className="truncate">
                        {p.name}
                        {p.id === 0 ? ' [H]' : ''}
                      </span>
                      <span className={p.down ? 'text-[#ff9673]' : 'text-[#60dfc3]'}>
                        {p.down ? 'DOWN' : `${p.hull}%`}
                      </span>
                    </div>
                    <div className="h-[3px] bg-[#252b27]">
                      <div
                        className="h-full transition-[width] duration-150"
                        style={{
                          width: `${p.hull}%`,
                          backgroundColor: p.down ? '#ff9673' : '#60dfc3',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Interactive control pills (pointer-events-auto) */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase">
          {room.active && room.code && (
            <button
              type="button"
              onClick={() => {
                if (!room.code) return;
                void navigator.clipboard?.writeText(inviteUrlFor(room.code)).then(() => {
                  setCopiedInvite(true);
                  window.setTimeout(() => setCopiedInvite(false), 1800);
                });
              }}
              className="cursor-pointer border border-[#6a7a5a] bg-[#1a2218]/90 px-2.5 py-1.5 text-[#b7d19b] hover:bg-[#243020]"
            >
              {copiedInvite ? 'Invite Copied' : `Invite (${room.code})`}
            </button>
          )}
          <button
            type="button"
            onClick={() => engine?.returnToMainMenu()}
            className="cursor-pointer border border-[#9c6c25] bg-[#241c12]/90 px-2.5 py-1.5 text-[#e8aa42]"
          >
            {room.active ? 'Leave Room' : 'Inspect mech'}
          </button>
          {!pointerLocked && cameraMode !== 'debug-orbit' && (
            <button
              type="button"
              onClick={() => engine?.requestPointerLock()}
              className="cursor-pointer border border-[#9c6c25] bg-[#241c12]/90 px-2.5 py-1.5 text-[#e8aa42] hover:bg-[#362918]"
            >
              Lock Cursor
            </button>
          )}
          <button
            type="button"
            onClick={() => engine?.toggleCockpit()}
            aria-pressed={cameraMode === 'cockpit'}
            className={`cursor-pointer border px-2.5 py-1.5 ${
              cameraMode === 'cockpit'
                ? 'border-[#9c6c25] bg-[#271e12]/90 text-[#e8aa42]'
                : 'border-[#353d37] bg-[#141816]/90 text-[#b8b6ad] hover:border-[#6a7a5a] hover:text-[#e6e4dc]'
            }`}
          >
            [V] Cockpit
          </button>
          <button
            type="button"
            onClick={() => engine?.toggleCameraMode()}
            className="cursor-pointer border border-[#353d37] bg-[#141816]/90 px-2.5 py-1.5 text-[#b8b6ad] hover:border-[#6a7a5a] hover:text-[#e6e4dc]"
          >
            [C] Camera
          </button>
          <button
            type="button"
            onClick={toggleDebugVisible}
            className={`cursor-pointer border px-2.5 py-1.5 ${
              debugVisible
                ? 'border-[#6a7a5a] bg-[#222a20]/90 text-[#e6e4dc]'
                : 'border-[#353d37] bg-[#141816]/90 text-[#b8b6ad]'
            }`}
          >
            [F3] Telemetry
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ physicsDebug: !physicsDebug })}
            className={`cursor-pointer border px-2.5 py-1.5 ${
              physicsDebug
                ? 'border-[#9c6c25] bg-[#271e12]/90 text-[#e8aa42]'
                : 'border-[#353d37] bg-[#141816]/90 text-[#b8b6ad]'
            }`}
          >
            [F4] Colliders
          </button>
          <button
            type="button"
            onClick={() => engine?.pause()}
            className="cursor-pointer border border-[#353d37] bg-[#141816]/90 px-2.5 py-1.5 text-[#b8b6ad] hover:border-[#d4942a] hover:text-[#e6e4dc]"
          >
            [ESC] Pause
          </button>
        </div>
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
              <circle cx="0" cy="0" r="1.25" fill="#d4942a" />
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
                stroke="#879974"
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
                className="h-full bg-[#6a7a5a] transition-[width] duration-75"
                style={{ width: '100%' }}
              />
            </div>
            <div className="mt-1 flex items-center justify-center gap-1.5 font-mono text-[9px] tracking-[0.12em] text-[#e6e4dc]/85 uppercase drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]">
              <span ref={adsTagRef} className="hidden text-[#879974]">
                OPTIC
              </span>
              <span ref={rangeTextRef}>--- M</span>
              <span ref={elevWarnRef} className="hidden text-[#d4942a]">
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
              className="text-[#879974] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] transition-[color,transform] duration-75"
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
        </>
      )}

      {engine && <DefenseReadout engine={engine} />}

      {notice && (
        <div
          role="status"
          className="pointer-events-none fixed top-16 left-1/2 -translate-x-1/2 border border-[#455447] bg-[#0d1210]/92 px-3 py-1 font-mono text-[11px] tracking-wider text-[#b7f5ed] uppercase"
        >
          {notice}
        </div>
      )}

      {/* Bottom tactical controls footer */}
      <div
        className={`flex flex-col items-start gap-1.5 ${cameraMode === 'cockpit' ? 'invisible' : ''}`}
      >
        <div className="flex items-center gap-3 border border-[#353d37] bg-[#0d0f0e]/90 px-3 py-2 font-mono text-[11px] tracking-wider text-[#e6e4dc] uppercase">
          <span className="text-[#d4942a]">Grapple</span>
          <span>
            [Q] L <span ref={leftCable}>Ready</span>
          </span>
          <span className="border-l border-[#464e46] pl-3">
            [E] R <span ref={rightCable}>Ready</span>
          </span>
          <span ref={pullHint} hidden className="text-[#ffc362]">
            [Space] Pull
          </span>
        </div>
        <div className="border border-[#252b27] bg-[#0d0f0e]/80 px-3 py-1.5 font-mono text-[10px] tracking-[0.08em] text-[#7f8078] uppercase">
          WASD MOVE &bull; RMB AIM &bull; LMB FIRE &bull; SHIFT BOOST &bull; SPACE JUMP &bull; MOUSE
          LOOK / WHEEL &bull; V COCKPIT &bull; C CAMERA &bull; F3 DEBUG &bull; ESC PAUSE
        </div>
      </div>
    </div>
  );
}
