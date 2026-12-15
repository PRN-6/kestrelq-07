import { HALF } from '@/game/world/terrain/Valley';
import type { Vector3Snapshot } from '@/types/engine';

export const CHARGE_SECONDS = 360;
export const WAKE_RADIUS = 420;
export const SCAN_RADIUS = 180;
export const SCAN_SECONDS = 2;
export const FLIGHT_SECONDS = 3;
export const BLAST_RADIUS = 1250;
export const waveRadius = (flight: number) =>
  BLAST_RADIUS * Math.max(0, Math.min(1, (flight - FLIGHT_SECONDS) / 4.2));
export const SUPPORT = { x: -18, y: 5, z: 139 };
export const BASE = { x: -28, y: 1, z: 172 };

// The survey shows a search area, never the actual position before the uplink.
export const SITES = [
  { x: -385, z: -472, areaX: -450, areaZ: -400 },
  { x: -522, z: -325, areaX: -450, areaZ: -400 },
  { x: 386, z: -459, areaX: 450, areaZ: -400 },
  { x: 537, z: -336, areaX: 450, areaZ: -400 },
  { x: -208, z: -558, areaX: -130, areaZ: -550 },
  { x: 165, z: -564, areaX: 110, areaZ: -510 },
] as const;

export const HUNT_PHASES = [
  'search',
  'charging',
  'linked',
  'strike',
  'nuke',
  'won',
  'lost',
] as const;
export type HuntPhase = (typeof HUNT_PHASES)[number];
export interface HuntSnapshot {
  site: number;
  phase: HuntPhase;
  remaining: number;
  scanner: number;
  scan: number;
  gunner: number;
  flight: number;
  origin: Vector3Snapshot;
}
export type HuntAction = { kind: 'scan' } | { kind: 'fire'; east: number; north: number };
export interface HuntPilot {
  seat: number;
  position: Vector3Snapshot;
  heavy: boolean;
}
export interface HuntInfo extends HuntSnapshot {
  bearing: number;
  distance: number;
  grid: ReturnType<typeof gridAt> | null;
  canFire: boolean;
  online: boolean;
  consoleOpen: boolean;
}

export function gridAt(site: number) {
  const { x, z } = SITES[site]!;
  return { east: x + HALF, north: HALF - z };
}

export const digits = (value: number) => String(value).padStart(4, '0');
export const clock = (seconds: number) => {
  const s = Math.ceil(seconds);
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
};

export function cinematic(phase: HuntPhase) {
  return phase === 'strike' || phase === 'nuke' || phase === 'won' || phase === 'lost';
}

/** The host owns the clock, the scan and the single accepted firing order. */
export class HuntMission {
  readonly state: HuntSnapshot;
  constructor(site = Math.floor(Math.random() * SITES.length)) {
    this.state = {
      site,
      phase: 'search',
      remaining: CHARGE_SECONDS,
      scanner: -1,
      scan: 0,
      gunner: -1,
      flight: 0,
      origin: SUPPORT,
    };
  }

  private distance(p: Vector3Snapshot) {
    const site = SITES[this.state.site]!;
    return Math.hypot(p.x - site.x, p.z - site.z);
  }

  step(dt: number, pilots: readonly HuntPilot[]) {
    const s = this.state;
    if (s.phase === 'won' || s.phase === 'lost') return;
    if (s.phase === 'strike' || s.phase === 'nuke') {
      s.flight += dt;
      const strike = s.phase === 'strike';
      if (s.flight >= FLIGHT_SECONDS + (strike ? 4 : 7)) s.phase = strike ? 'won' : 'lost';
      return;
    }
    s.gunner = pilots.find((p) => p.heavy)?.seat ?? -1;
    if (s.phase === 'search') {
      if (pilots.some((p) => this.distance(p.position) <= WAKE_RADIUS)) s.phase = 'charging';
      return;
    }
    // Once awake the Titan keeps charging even if everyone retreats or respawns.
    s.remaining = Math.max(0, s.remaining - dt);
    if (s.remaining < 1e-7) {
      s.remaining = 0;
      s.phase = 'nuke';
      return;
    }
    if (s.phase !== 'charging' || s.scanner === -1) return;
    const scanner = pilots.find((p) => p.seat === s.scanner);
    if (!scanner || this.distance(scanner.position) > SCAN_RADIUS) {
      s.scanner = -1;
      s.scan = 0;
      return;
    }
    s.scan = Math.min(SCAN_SECONDS, s.scan + dt);
    if (s.scan >= SCAN_SECONDS - 1e-7) {
      s.scan = SCAN_SECONDS;
      s.phase = 'linked';
    }
  }

  order(seat: number, action: HuntAction, pilots: readonly HuntPilot[]): boolean {
    const pilot = pilots.find((p) => p.seat === seat);
    if (!pilot) return false;
    const s = this.state;
    if (action.kind === 'scan') {
      if (s.phase !== 'charging' || s.scanner !== -1 || this.distance(pilot.position) > SCAN_RADIUS)
        return false;
      s.scanner = seat;
      return true;
    }
    if (s.phase !== 'linked' || (s.gunner !== -1 && s.gunner !== seat)) return false;
    const grid = gridAt(s.site);
    if (action.east !== grid.east || action.north !== grid.north) return false;
    const { x, y, z } = pilot.position;
    s.origin = s.gunner === -1 ? SUPPORT : { x, y: y + 2, z };
    s.phase = 'strike';
    return true;
  }

  info(position: Vector3Snapshot, seat: number, online: boolean, consoleOpen: boolean): HuntInfo {
    const s = this.state;
    const site = SITES[s.site]!;
    const search = s.phase === 'search';
    const dx = (search ? site.areaX : site.x) - position.x;
    const dz = (search ? site.areaZ : site.z) - position.z;
    return {
      ...s,
      online,
      consoleOpen,
      distance: Math.ceil(Math.hypot(dx, dz)),
      bearing: (Math.round((Math.atan2(dx, -dz) * 180) / Math.PI) + 360) % 360,
      grid: s.scan === SCAN_SECONDS ? gridAt(s.site) : null,
      canFire: online && s.phase === 'linked' && (s.gunner === -1 || seat === s.gunner),
    };
  }
}
