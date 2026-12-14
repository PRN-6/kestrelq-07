import type { MechState, Triple } from '@/game/net/messages';
import { clamp, wrapAngleRadians } from '@/utils/math';

/** How far in the past other players are shown, so there is always a next update. */
export const DELAY_MS = 110;
/** After this long without news a machine is shown standing still. */
const STALE_MS = 450;
const KEEP = 24;
/** Nobody covers this much ground between two updates: they were moved. */
const JUMP_METERS = 9;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixAngle = (a: number, b: number, t: number) => a + wrapAngleRadians(b - a) * t;
const mixPoint = (a: Triple, b: Triple, t: number): Triple => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
];
const distance = (a: Triple, b: Triple) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export interface TrackSample {
  readonly state: MechState;
  /** The machine was moved here, not walked: skip every transition. */
  readonly jumped: boolean;
}

/**
 * Turns updates that arrive unevenly into smooth motion. Plays them back a
 * moment late, in step with the sender's clock, blending between two updates.
 */
export class StateTrack {
  private readonly updates: { at: number; state: MechState }[] = [];
  /** Receiver clock minus sender clock, for the fastest update seen lately. */
  private offset = Infinity;
  private lastHeard = -Infinity;
  private shown: MechState | null = null;

  push(state: MechState, sentAt: number, now: number): void {
    const last = this.updates.at(-1);
    // The unordered channel may deliver an old update late.
    if (last && sentAt <= last.at) return;
    // Creep upward so a drifting clock cannot leave us stuck on an old minimum.
    this.offset = Math.min(this.offset + 0.4, now - sentAt);
    this.updates.push({ at: sentAt, state });
    if (this.updates.length > KEEP) this.updates.shift();
    this.lastHeard = now;
  }

  sample(now: number): TrackSample | null {
    const { updates } = this;
    if (!updates.length) return null;
    const at = now - this.offset - DELAY_MS;
    let next = updates.findIndex((update) => update.at > at);
    if (next < 0) next = updates.length;
    const a = updates[Math.max(0, next - 1)]!;
    const b = updates[Math.min(next, updates.length - 1)]!;
    let state: MechState;
    if (a === b) {
      state = this.coast(a.state, at - a.at, now);
    } else if (distance(a.state.position, b.state.position) > JUMP_METERS) {
      state = a.state;
    } else {
      state = blend(a.state, b.state, clamp((at - a.at) / (b.at - a.at), 0, 1));
    }
    // Also catches walking out of one spot and respawning at another.
    const jumped =
      !this.shown ||
      distance(this.shown.position, state.position) > JUMP_METERS ||
      (this.shown.down && !state.down);
    this.shown = state;
    return { state, jumped };
  }

  /** Past the newest update: keep going briefly, then come to rest. */
  private coast(state: MechState, aheadMs: number, now: number): MechState {
    if (now - this.lastHeard > STALE_MS)
      return {
        ...state,
        ...STILL,
        jumpPhase: 'none',
        grounded: true,
        boosting: false,
        minigun: { ...state.minigun, spin: 0, firing: false },
      };
    const seconds = clamp(aheadMs, 0, 120) / 1000;
    const [x, y, z] = state.position;
    return {
      ...state,
      position: [x + state.velocityX * seconds, y, z + state.velocityZ * seconds],
      yaw: state.yaw + state.yawRate * seconds,
    };
  }
}

const STILL = {
  velocityX: 0,
  velocityZ: 0,
  yawRate: 0,
  verticalSpeed: 0,
  forwardAccel: 0,
  turnAccel: 0,
  skid: 0,
} as const;

const DEGREES = Math.PI / 180;

function blend(a: MechState, b: MechState, t: number): MechState {
  const near = t < 0.5 ? a : b;
  return {
    ...near,
    position: mixPoint(a.position, b.position, t),
    yaw: mixAngle(a.yaw, b.yaw, t),
    velocityX: mix(a.velocityX, b.velocityX, t),
    velocityZ: mix(a.velocityZ, b.velocityZ, t),
    yawRate: mix(a.yawRate, b.yawRate, t),
    windup: mix(a.windup, b.windup, t),
    verticalSpeed: mix(a.verticalSpeed, b.verticalSpeed, t),
    clearance: mix(a.clearance, b.clearance, t),
    gaitPhase: mixAngle(a.gaitPhase, b.gaitPhase, t),
    terrainPitch: mix(a.terrainPitch, b.terrainPitch, t),
    terrainRoll: mix(a.terrainRoll, b.terrainRoll, t),
    forwardAccel: mix(a.forwardAccel, b.forwardAccel, t),
    turnAccel: mix(a.turnAccel, b.turnAccel, t),
    skid: mix(a.skid, b.skid, t),
    suspension: mix(a.suspension, b.suspension, t),
    traverse: mixAngle(a.traverse * DEGREES, b.traverse * DEGREES, t) / DEGREES,
    elevation: mix(a.elevation, b.elevation, t),
    minigun: {
      traverse: mix(a.minigun.traverse, b.minigun.traverse, t),
      elevation: mix(a.minigun.elevation, b.minigun.elevation, t),
      spin: mix(a.minigun.spin, b.minigun.spin, t),
      firing: near.minigun.firing,
    },
    cables: [
      a.cables[0].state !== 'ready' && b.cables[0].state !== 'ready'
        ? {
            state: near.cables[0].state,
            anchor: mixPoint(a.cables[0].anchor, b.cables[0].anchor, t),
          }
        : near.cables[0],
      a.cables[1].state !== 'ready' && b.cables[1].state !== 'ready'
        ? {
            state: near.cables[1].state,
            anchor: mixPoint(a.cables[1].anchor, b.cables[1].anchor, t),
          }
        : near.cables[1],
    ],
  };
}
