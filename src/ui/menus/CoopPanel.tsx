import { useEffect, useRef, useState } from 'react';
import { TITAN_MISSION_ENABLED } from '@/config/features';
import { ARENA_WINS } from '@/game/arena/ArenaMatch';
import {
  inviteUrlFor,
  isValidRoomCode,
  loadSavedCallsign,
  parseRoomCode,
  saveCallsign,
} from '@/game/net/invite';
import { MAX_PLAYERS, NAME_LENGTH, cleanName } from '@/game/net/messages';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { RoomTrouble, type RoomProblem } from '@/game/net/roomService';
import { useGameStore } from '@/stores/useGameStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

function describeProblem(problem: string): string {
  switch (problem as RoomProblem | 'opponent-left') {
    case 'opponent-left':
      return 'Your opponent left. Share the same code to play again.';
    case 'no-room':
      return 'Room not found or expired. Check the 5-character code.';
    case 'full':
      return 'This room is full. Ask the host for a new code.';
    case 'version':
      return 'Game version mismatch with the host. Refresh the page and try again.';
    case 'no-answer':
      return 'Host did not respond in time. Ask them to keep their tab open and retry.';
    case 'no-connection':
      return 'Could not connect directly to the host (strict networks may require a TURN relay).';
    case 'no-storage':
      return 'Room storage is not configured on this server (connect Upstash Redis in Vercel).';
    case 'offline':
      return 'Cannot reach the room service. Check your connection.';
    case 'host-left':
      return 'The host closed the room.';
    default:
      return 'Could not complete room request. Please try again.';
  }
}

export function CoopPanel({
  initialCode = '',
  arenaPanel = false,
  onClose,
}: {
  initialCode?: string;
  arenaPanel?: boolean;
  onClose: () => void;
}) {
  const engine = useGameStore((s) => s.engineInstance);
  const mechId = useGameStore((s) => s.mechId);
  const room = useGameStore((s) => s.room);
  const arena = room.active ? room.arena : arenaPanel;
  const capacity = arena ? 2 : MAX_PLAYERS;
  const assignedSpec = PLAYER_MECH_CATALOG[mechId] ?? PLAYER_MECH_CATALOG.q07;

  const [callsign, setCallsign] = useState(() => loadSavedCallsign() || 'Pilot');
  const [joinCode, setJoinCode] = useState(() => parseRoomCode(initialCode));
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number>(0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      abortRef.current?.abort();
      window.clearTimeout(copyTimerRef.current);
    };
  }, [onClose]);

  const closedNotice = room.closedReason ? describeProblem(room.closedReason) : null;

  const persistName = (): string => {
    const cleaned = cleanName(callsign);
    saveCallsign(cleaned);
    return cleaned;
  };

  const handleCreate = async () => {
    if (!engine || busy) return;
    setError(null);
    setBusy('create');
    try {
      await engine.createRoom(persistName(), arena);
    } catch (err) {
      const msg =
        err instanceof RoomTrouble ? describeProblem(err.problem) : 'Failed to create room.';
      setError(msg);
    } finally {
      setBusy(null);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!engine || busy) return;
    if (!isValidRoomCode(joinCode)) {
      setError('Enter a valid 5-character room code (O, I, L, 0, and 1 are omitted).');
      return;
    }
    setError(null);
    setBusy('join');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await engine.joinRoom(joinCode, persistName(), controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg =
          err instanceof RoomTrouble ? describeProblem(err.problem) : 'Failed to join room.';
        setError(msg);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(null);
    }
  };

  const cancelJoin = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(null);
  };

  const copyText = async (kind: 'code' | 'link', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError('Clipboard copy failed — copy the code manually.');
    }
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#0a0c0b]/82 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={arena ? '1v1 Arena Room' : 'Co-op Squad Room'}
    >
      <TacticalPanel
        title={arena ? '1v1 Arena' : 'CO-OP SQUAD LINK'}
        subtitle={
          arena ? 'Normal · Private match · 2 pilots' : 'DIRECT P2P WEBRTC // UP TO 4 PILOTS'
        }
        badge={room.active ? (room.isHost ? 'HOST' : 'LINKED') : 'STANDBY'}
        onClose={onClose}
        className="max-h-[90dvh] w-full max-w-2xl"
      >
        {arena && (
          <div className="mb-4 flex items-center gap-4 border border-[#59462a] bg-[#1e1c16] p-3 font-mono">
            <svg viewBox="-58 -78 116 156" aria-hidden="true" className="h-20 w-16 shrink-0">
              <rect
                x="-56"
                y="-76"
                width="112"
                height="152"
                fill="#101413"
                stroke="#817d6e"
                strokeWidth="3"
              />
              {[0, 180].map((angle) => (
                <g key={angle} transform={`rotate(${angle})`}>
                  <path d="M31 -46h16v92H31z" fill="#344242" />
                  <path d="M31 -18h16v36H31z" fill="#738888" />
                  <path
                    d="M34 35l5-5 5 5M34 -35l5 5 5-5"
                    fill="none"
                    stroke="#ecc075"
                    strokeWidth="2"
                  />
                  <path
                    d="M-7 37h14v4H-7z M15 18h4v16h-4z M-21 19h10v4h-10z M5 7h6v6H5z M21 -9h4V1h-4z M-25 46h8v4h-8z M-5 -3h10v6H-5z"
                    fill="#b9b9ab"
                  />
                  <path d="M0 53l-6 11 6-2 6 2z" fill={angle ? '#58cadc' : '#efac49'} />
                </g>
              ))}
            </svg>
            <div>
              <div className="text-xs font-semibold tracking-wider text-[#efb353] uppercase">
                Switchyard · First to {ARENA_WINS}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#c3c6bb]">
                Take the ramps for high ground or use the walls for cover. Win a round by disabling
                your opponent. Switch sides after each round.
              </p>
            </div>
          </div>
        )}
        {(error || closedNotice) && (
          <div className="mb-4 flex items-center justify-between gap-3 border border-[#c84b3b]/60 bg-[#261210]/90 px-3 py-2 font-mono text-xs text-[#ffb3a6]">
            <span>{error ?? closedNotice}</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                engine?.clearRoomNotice();
              }}
              className="cursor-pointer px-1.5 py-0.5 text-[10px] uppercase hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {!room.active ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <label className="block font-mono text-[11px] uppercase">
                <span className="mb-1.5 block text-[#98a4aa]">Pilot Callsign</span>
                <input
                  type="text"
                  maxLength={NAME_LENGTH}
                  value={callsign}
                  onChange={(e) => setCallsign(e.target.value)}
                  placeholder="Pilot"
                  disabled={busy !== null}
                  className="w-full border border-[#353d37] bg-[#0d0f0e] px-3 py-2 font-mono text-sm text-[#e6e4dc] focus:border-[#d4942a] focus:outline-none disabled:opacity-60"
                />
              </label>

              <div className="border border-[#252b27] bg-[#0d0f0e] px-3 py-2 font-mono text-[11px] uppercase">
                <div className="text-[#7f8078]">Assigned Rig</div>
                <div className="mt-0.5 text-[#e6e4dc]">
                  {assignedSpec.code} {assignedSpec.name}
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col justify-between border border-[#252b27] bg-[#0d0f0e]/85 p-3.5">
                <div>
                  <div className="font-mono text-xs font-semibold tracking-wider text-[#e8aa42] uppercase">
                    Create Room
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-[#98a4aa]">
                    {arena
                      ? 'Share a private code or invite link with one friend.'
                      : 'Open a 5-character squad code and share it with up to 3 friends.'}
                  </p>
                </div>
                <div className="mt-4">
                  <TacticalButton
                    variant="primary"
                    disabled={busy !== null}
                    onClick={() => void handleCreate()}
                  >
                    {busy === 'create' ? 'Opening Room...' : 'Create Room'}
                  </TacticalButton>
                </div>
              </div>

              <form
                onSubmit={(e) => void handleJoin(e)}
                className="flex flex-col justify-between border border-[#252b27] bg-[#0d0f0e]/85 p-3.5"
              >
                <div>
                  <div className="font-mono text-xs font-semibold tracking-wider text-[#879974] uppercase">
                    Join by Code
                  </div>
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => {
                      setError(null);
                      setJoinCode(parseRoomCode(e.target.value));
                    }}
                    placeholder="ABCDE"
                    disabled={busy !== null}
                    aria-label="Room code"
                    className="mt-2 w-full border border-[#353d37] bg-[#141816] px-3 py-2 text-center font-mono text-lg font-bold tracking-[0.35em] text-[#e6e4dc] uppercase placeholder:tracking-[0.2em] placeholder:text-[#4e5852] focus:border-[#879974] focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div className="mt-4 flex gap-2">
                  {busy === 'join' ? (
                    <TacticalButton type="button" variant="danger" onClick={cancelJoin}>
                      Cancel Connecting...
                    </TacticalButton>
                  ) : (
                    <TacticalButton
                      type="submit"
                      variant="secondary"
                      disabled={busy !== null || joinCode.length !== 5}
                    >
                      Join Room
                    </TacticalButton>
                  )}
                </div>
              </form>
            </div>

            <div className="flex justify-end border-t border-[#252b27] pt-3">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer border border-[#353d37] bg-[#141816] px-4 py-1.5 font-mono text-xs text-[#b8b6ad] uppercase hover:border-[#6a7a5a] hover:text-[#e6e4dc]"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border border-[#353d37] bg-[#0d0f0e] px-4 py-3">
              <div>
                <div className="font-mono text-[10px] tracking-[0.18em] text-[#7f8078] uppercase">
                  Room Code
                </div>
                <div
                  data-testid="coop-room-code"
                  className="mt-0.5 font-mono text-2xl font-bold tracking-[0.28em] text-[#efb353]"
                >
                  {room.code}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 font-mono text-[11px] uppercase">
                <button
                  type="button"
                  onClick={() => room.code && void copyText('code', room.code)}
                  className="cursor-pointer border border-[#353d37] bg-[#171d22] px-3 py-1.5 text-[#e6e4dc] hover:border-[#efb353] hover:text-[#efb353]"
                >
                  {copied === 'code' ? 'Code Copied' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  onClick={() => room.code && void copyText('link', inviteUrlFor(room.code, arena))}
                  className="cursor-pointer border border-[#6a7a5a] bg-[#1a2218] px-3 py-1.5 text-[#b7d19b] hover:bg-[#232f20]"
                >
                  {copied === 'link' ? 'Invite Link Copied' : 'Copy Invite Link'}
                </button>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between font-mono text-[11px] text-[#98a4aa] uppercase">
                <span>{arena ? 'Duel pilots' : 'Squad Roster'}</span>
                <span>
                  {room.players.length}/{capacity} Pilots
                </span>
              </div>
              <div className="space-y-1.5">
                {Array.from({ length: capacity }, (_, slot) => {
                  const pilot = room.players[slot];
                  if (!pilot) {
                    return (
                      <div
                        key={`empty-${slot}`}
                        className="flex items-center justify-between border border-dashed border-[#2a3136] bg-[#0d0f0e]/45 px-3 py-2 font-mono text-[11px] text-[#5c666c] uppercase"
                      >
                        <span>Slot 0{slot + 1} — Open</span>
                        <span>Share code or invite link</span>
                      </div>
                    );
                  }
                  const isSelf = pilot.id === room.selfId;
                  return (
                    <div
                      key={pilot.id}
                      className="flex items-center justify-between border border-[#353d37] bg-[#14191c] px-3 py-2 font-mono text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#91c7a0]" />
                        <span className="font-semibold text-[#e6e4dc]">{pilot.name}</span>
                        {pilot.id === 0 && (
                          <span className="border border-[#9c6c25] bg-[#241c12] px-1.5 py-0.5 text-[9px] text-[#efb353] uppercase">
                            Host
                          </span>
                        )}
                        {isSelf && (
                          <span className="border border-[#556348] bg-[#1e261c] px-1.5 py-0.5 text-[9px] text-[#a5bb8a] uppercase">
                            You
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-[#98a4aa] uppercase">
                        {PLAYER_MECH_CATALOG[pilot.mech]?.code ?? 'Q-07'}{' '}
                        {PLAYER_MECH_CATALOG[pilot.mech]?.name ?? 'KESTREL'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-[#252b27] pt-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => engine?.leaveRoom()}
                className="cursor-pointer border border-[#7c352c] bg-[#261210] px-3.5 py-2 font-mono text-xs text-[#f0a599] uppercase hover:bg-[#381915]"
              >
                {room.isHost ? 'Close Room' : 'Leave Room'}
              </button>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="cursor-pointer border border-[#353d37] bg-[#141816] px-3.5 py-2 font-mono text-xs text-[#b8b6ad] uppercase hover:text-[#e6e4dc]"
                >
                  Inspect Mech
                </button>
                {room.isHost && arena ? (
                  <button
                    type="button"
                    disabled={room.players.length !== 2}
                    onClick={() => engine?.deployRoom('arena')}
                    className="cursor-pointer bg-[#efb353] px-4 py-2 font-mono text-xs font-bold tracking-wider text-[#16181a] uppercase hover:bg-[#ffcb74] disabled:cursor-default disabled:opacity-50"
                  >
                    {room.players.length === 2 ? 'Start 1v1' : 'Waiting for friend'}
                  </button>
                ) : room.isHost ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        engine?.deployRoom('patrol');
                      }}
                      className="cursor-pointer border border-[#9c6c25] bg-[#271e12] px-3.5 py-2 font-mono text-xs text-[#e8aa42] uppercase hover:bg-[#382b18]"
                    >
                      Free Roam
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        engine?.deployRoom('siege');
                      }}
                      className="cursor-pointer border border-[#9c6c25] bg-[#271e12] px-3.5 py-2 font-mono text-xs text-[#e8aa42] uppercase hover:bg-[#382b18]"
                    >
                      Defend Fortress
                    </button>
                    {TITAN_MISSION_ENABLED && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          engine?.deployRoom('hunt');
                        }}
                        className="cursor-pointer bg-[#efb353] px-4 py-2 font-mono text-xs font-bold tracking-wider text-[#16181a] uppercase hover:bg-[#ffcb74]"
                      >
                        Main mission · Titan
                      </button>
                    )}
                  </>
                ) : (
                  <span className="border border-[#353d37] bg-[#0d0f0e] px-3.5 py-2 font-mono text-[11px] text-[#98a4aa] uppercase">
                    Waiting for host to deploy...
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </TacticalPanel>
    </div>
  );
}
