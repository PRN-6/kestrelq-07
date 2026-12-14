import type { GrappleState } from '@/types/engine';
import type { JumpPhase } from '@/game/systems/movement/ProxyMovementSystem';

/** Raise this whenever the messages change, so old tabs get a clear notice. */
export const PROTOCOL = 2;
export const MAX_PLAYERS = 4;
export const NAME_LENGTH = 16;

export type MechId = 'm1a4' | 'q07';
export type Triple = [number, number, number];

export interface RoomPlayer {
  /** Seat in the room: 0 is the host. */
  readonly id: number;
  readonly name: string;
  readonly mech: MechId;
}

/** One cable as another player sees it. */
export interface CableState {
  state: GrappleState;
  anchor: Triple;
}

/** Everything needed to pose a player's machine on someone else's screen. */
export interface MechState {
  position: Triple;
  yaw: number;
  velocityX: number;
  velocityZ: number;
  yawRate: number;
  grounded: boolean;
  boosting: boolean;
  bracing: boolean;
  hull: number;
  /** Knocked out, waiting to be back in the fight. */
  down: boolean;
  jumpPhase: JumpPhase;
  windup: number;
  verticalSpeed: number;
  clearance: number;
  gaitPhase: number;
  terrainPitch: number;
  terrainRoll: number;
  forwardAccel: number;
  turnAccel: number;
  suspension: number;
  traverse: number;
  elevation: number;
  cables: [CableState, CableState];
}

/** One Legion machine as the host has it. */
export interface UnitState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  traverse: number;
  elevation: number;
  alert: number;
  integrity: number;
}

export type GameMessage =
  | { t: 'ready' }
  | { t: 'state'; battle: number; at: number; s: MechState }
  | { t: 'fire'; battle: number; p: Triple; d: Triple; v: Triple }
  | {
      t: 'hit';
      battle: number;
      unit: number;
      by: number;
      amount: number;
      remaining: number;
      push: Triple;
      direct: boolean;
    }
  | { t: 'pulse'; battle: number; unit: number; p: Triple; d: Triple; reach: number }
  | { t: 'hurt'; battle: number; amount: number }
  | { t: 'start'; battle: number }
  | { t: 'reset'; battle: number }
  | { t: 'legion'; battle: number; tick: number; units: UnitState[] };

/** Messages the room itself handles. */
export type RoomMessage =
  | { t: 'hello'; protocol: number; name: string; mech: MechId }
  | { t: 'welcome'; you: number; players: RoomPlayer[] }
  | { t: 'players'; players: RoomPlayer[] }
  | { t: 'refused'; reason: 'full' | 'version' }
  | { t: 'bye' };

export type Message = GameMessage | RoomMessage;

const JUMP_PHASES: readonly JumpPhase[] = ['none', 'windup', 'launch', 'apex', 'descent'];
const CABLE_STATES: readonly GrappleState[] = ['ready', 'flying', 'attached', 'pulling', 'miss'];
/** Generous bounds of the map, against nonsense values. */
const FAR = 4000;

/** Control characters and odd spacing out, length capped. */
export function cleanName(raw: string): string {
  const name = raw
    .replace(/[\p{C}\p{Z}]+/gu, ' ')
    .trim()
    .slice(0, NAME_LENGTH)
    .trim();
  return name || 'Pilot';
}

const round = (value: number, steps: number) => Math.round(value * steps) / steps;
const fine = (value: number) => round(value, 1000);

// On the wire a machine is one flat list of numbers.
const packState = (s: MechState): number[] => [
  ...s.position.map(fine),
  fine(s.yaw),
  round(s.velocityX, 100),
  round(s.velocityZ, 100),
  round(s.yawRate, 100),
  (s.grounded ? 1 : 0) | (s.boosting ? 2 : 0) | (s.bracing ? 4 : 0) | (s.down ? 8 : 0),
  JUMP_PHASES.indexOf(s.jumpPhase),
  round(s.windup, 100),
  round(s.verticalSpeed, 100),
  round(s.clearance, 100),
  fine(s.gaitPhase),
  round(s.terrainPitch, 100),
  round(s.terrainRoll, 100),
  round(s.forwardAccel, 100),
  round(s.turnAccel, 100),
  fine(s.suspension),
  round(s.traverse, 100),
  round(s.elevation, 100),
  ...s.cables.flatMap((cable) => [
    CABLE_STATES.indexOf(cable.state),
    ...cable.anchor.map((value) => round(value, 100)),
  ]),
  s.hull,
];
const STATE_LENGTH = 29;

const packUnit = (u: UnitState): number[] => [
  fine(u.x),
  fine(u.y),
  fine(u.z),
  fine(u.yaw),
  fine(u.vx),
  fine(u.vz),
  fine(u.traverse),
  fine(u.elevation),
  fine(u.alert),
  fine(u.integrity),
];

export function encode(message: Message): string {
  if (message.t === 'state')
    return JSON.stringify({
      t: 'state',
      battle: message.battle,
      at: Math.round(message.at),
      s: packState(message.s),
    });
  if (message.t === 'legion')
    return JSON.stringify({ ...message, units: message.units.map(packUnit) });
  return JSON.stringify(message);
}

class Malformed extends Error {}

function num(value: unknown, low = -FAR, high = FAR): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Malformed();
  return Math.min(high, Math.max(low, value));
}
const whole = (value: unknown, low: number, high: number): number =>
  Math.trunc(num(value, low, high));
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Malformed();
  return value;
}
function triple(value: unknown): Triple {
  const [x, y, z] = list(value, 3);
  return [num(x), num(y), num(z)];
}

function unpackState(value: unknown): MechState {
  const v = list(value, STATE_LENGTH);
  if (v.length !== STATE_LENGTH) throw new Malformed();
  const flags = whole(v[7], 0, 15);
  const cable = (at: number): CableState => ({
    state: CABLE_STATES[whole(v[at], 0, CABLE_STATES.length - 1)]!,
    anchor: [num(v[at + 1]), num(v[at + 2]), num(v[at + 3])],
  });
  return {
    position: [num(v[0]), num(v[1]), num(v[2])],
    yaw: num(v[3]),
    velocityX: num(v[4], -90, 90),
    velocityZ: num(v[5], -90, 90),
    yawRate: num(v[6], -20, 20),
    grounded: (flags & 1) !== 0,
    boosting: (flags & 2) !== 0,
    bracing: (flags & 4) !== 0,
    down: (flags & 8) !== 0,
    jumpPhase: JUMP_PHASES[whole(v[8], 0, JUMP_PHASES.length - 1)]!,
    windup: num(v[9], 0, 1),
    verticalSpeed: num(v[10], -90, 90),
    clearance: num(v[11], 0, 400),
    gaitPhase: num(v[12]),
    terrainPitch: num(v[13], -45, 45),
    terrainRoll: num(v[14], -45, 45),
    forwardAccel: num(v[15], -400, 400),
    turnAccel: num(v[16], -400, 400),
    suspension: num(v[17], -1, 1),
    traverse: num(v[18], -360, 360),
    elevation: num(v[19], -90, 90),
    cables: [cable(20), cable(24)],
    hull: whole(v[28], 0, 100),
  };
}

function player(value: unknown): RoomPlayer {
  const p = value as Record<string, unknown>;
  return {
    id: whole(p.id, 0, MAX_PLAYERS - 1),
    name: cleanName(String(p.name)),
    mech: p.mech === 'q07' ? 'q07' : 'm1a4',
  };
}

function read(m: Record<string, unknown>): Message {
  switch (m.t) {
    case 'ready':
      return { t: 'ready' };
    case 'state':
      return {
        t: 'state',
        battle: whole(m.battle, 1, 1e9),
        at: num(m.at, 0, Number.MAX_SAFE_INTEGER),
        s: unpackState(m.s),
      };
    case 'fire':
      return {
        t: 'fire',
        battle: whole(m.battle, 1, 1e9),
        p: triple(m.p),
        d: triple(m.d),
        v: triple(m.v),
      };
    case 'pulse':
      return {
        t: 'pulse',
        battle: whole(m.battle, 1, 1e9),
        unit: whole(m.unit, 0, 255),
        p: triple(m.p),
        d: triple(m.d),
        reach: num(m.reach, 0, 150),
      };
    case 'hurt':
      return { t: 'hurt', battle: whole(m.battle, 1, 1e9), amount: whole(m.amount, 0, 100) };
    case 'hit':
      return {
        t: 'hit',
        battle: whole(m.battle, 1, 1e9),
        unit: whole(m.unit, 0, 255),
        by: whole(m.by, 0, MAX_PLAYERS - 1),
        amount: num(m.amount, 0, 100),
        remaining: num(m.remaining, 0, 1e6),
        push: triple(m.push),
        direct: m.direct === true,
      };
    case 'start':
    case 'reset':
      return { t: m.t, battle: whole(m.battle, 1, 1e9) };
    case 'legion':
      return {
        t: 'legion',
        battle: whole(m.battle, 1, 1e9),
        tick: whole(m.tick, 0, Number.MAX_SAFE_INTEGER),
        units: list(m.units, 256).map((raw) => {
          const u = list(raw, 10);
          return {
            x: num(u[0]),
            y: num(u[1]),
            z: num(u[2]),
            yaw: num(u[3]),
            vx: num(u[4]),
            vz: num(u[5]),
            traverse: num(u[6]),
            elevation: num(u[7]),
            alert: num(u[8], 0, 1),
            integrity: num(u[9], 0, 1e6),
          };
        }),
      };
    case 'hello':
      return {
        t: 'hello',
        protocol: whole(m.protocol, 0, 1e6),
        name: cleanName(String(m.name)),
        mech: m.mech === 'q07' ? 'q07' : 'm1a4',
      };
    case 'welcome':
      return {
        t: 'welcome',
        you: whole(m.you, 0, MAX_PLAYERS - 1),
        players: list(m.players, MAX_PLAYERS).map(player),
      };
    case 'players':
      return { t: 'players', players: list(m.players, MAX_PLAYERS).map(player) };
    case 'refused':
      return { t: 'refused', reason: m.reason === 'version' ? 'version' : 'full' };
    case 'bye':
      return { t: 'bye' };
    default:
      throw new Malformed();
  }
}

/**
 * Reads one message from another player. Their browser is not ours to trust,
 * so anything that is not exactly what we expect comes back as null.
 */
export function decode(value: unknown): Message | null {
  try {
    return typeof value === 'object' && value !== null
      ? read(value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
