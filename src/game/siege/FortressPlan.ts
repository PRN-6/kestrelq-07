import { heightAt, roadX } from '@/game/world/terrain/Valley';

/**
 * Where everything stands at Strongpoint Vesper, in world metres. The main
 * road runs in through the north gate and out through the south gap, so the
 * road itself always stays open.
 */
export const NORTH = 90;
export const SOUTH = 116;
export const WEST = -34;
export const EAST = 18;
export const WALL_HEIGHT = 4.3;
export const WALL_DEPTH = 1.5;
export const DECK_HEIGHT = 2.4;
export const FORTRESS_CENTRE = { x: -6, z: 101 } as const;

export type FortressPartKind = 'wall' | 'tower' | 'gate' | 'core';
export type Side = 'north' | 'east' | 'south' | 'west';

export interface FortressPartPlan {
  readonly id: string;
  readonly name: string;
  readonly kind: FortressPartKind;
  /** The way its outer face looks. */
  readonly side: Side;
  readonly x: number;
  readonly z: number;
  /** Extent along x, height and extent along z. */
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly strength: number;
}

const gateX = roadX(NORTH);
export const GATE = { x: gateX, west: gateX - 6.5, east: gateX + 6.5 } as const;
const rearX = roadX(SOUTH);
export const REAR = { west: rearX - 6.3, east: rearX + 6.3 } as const;

const WALL_STRENGTH = 420;
const parts: FortressPartPlan[] = [];

function wallRun(side: Side, from: number, to: number, count: number) {
  const along = side === 'north' || side === 'south';
  const step = (to - from) / count;
  const line = { north: NORTH, south: SOUTH, west: WEST, east: EAST }[side];
  for (let i = 0; i < count; i++) {
    const at = from + (i + 0.5) * step;
    parts.push({
      id: `wall-${side}-${parts.length}`,
      name: `${side[0]!.toUpperCase()}${side.slice(1)} wall`,
      kind: 'wall',
      side,
      x: along ? at : line,
      z: along ? line : at,
      w: along ? step : WALL_DEPTH,
      h: WALL_HEIGHT,
      d: along ? WALL_DEPTH : step,
      strength: WALL_STRENGTH,
    });
  }
}

parts.push({
  ...{ id: 'core', name: 'Command bunker', kind: 'core', side: 'north' },
  ...{ x: 8, z: 109.4, w: 13, h: 6.6, d: 8.4, strength: 3000 },
});
for (const [id, x] of [
  ['west', WEST],
  ['east', EAST],
] as const)
  parts.push({
    ...{ id: `tower-${id}`, name: `${id === 'west' ? 'West' : 'East'} gun tower` },
    ...{ kind: 'tower', side: 'north', x, z: NORTH, w: 5, h: 7, d: 5, strength: 700 },
  });
for (const [id, x] of [
  ['west', GATE.west - 1.2],
  ['east', GATE.east + 1.2],
] as const)
  parts.push({
    ...{ id: `gate-${id}`, name: 'North gate', kind: 'gate', side: 'north' },
    ...{ x, z: NORTH, w: 2.4, h: 6.3, d: 3.2, strength: 560 },
  });
wallRun('north', WEST + 2.5, GATE.west - 2.4, 3);
wallRun('north', GATE.east + 2.4, EAST - 2.5, 2);
wallRun('west', NORTH + 2.5, SOUTH, 3);
wallRun('east', NORTH + 2.5, SOUTH, 3);
wallRun('south', WEST + WALL_DEPTH / 2, REAR.west, 2);
wallRun('south', REAR.east, EAST - WALL_DEPTH / 2, 3);

export const FORTRESS_PARTS: readonly FortressPartPlan[] = parts;

/** Firing deck behind the north wall, with the ramp that leads up to it. */
export const DECKS = [
  { x0: WEST + 2.5, x1: GATE.west - 1.6, z0: NORTH + 0.75, z1: 97, ramp: [WEST + 2.5, -24.5] },
  { x0: GATE.east + 2.4, x1: EAST - 2.5, z0: NORTH + 0.75, z1: 96.6, ramp: [9.5, EAST - 2.5] },
] as const;
export const RAMP_LENGTH = 8.4;

/** Standing here slowly mends a Juggernaut. */
export const REPAIR_PAD = { x: 4.6, z: 101, radius: 4.2 } as const;

/** Where pilots start and come back, by seat. Everyone faces the gate. */
export const PILOT_SPAWNS = [
  [roadX(96), 96],
  [roadX(102) + 3, 102],
  [roadX(102) - 3.4, 102],
  [roadX(108), 108],
].map(([x, z]) => ({ x: x!, y: heightAt(x!, z!) + 1.48, z: z! }));

export const insideFortress = (x: number, z: number, margin = 0): boolean =>
  x > WEST - margin && x < EAST + margin && z > NORTH - margin && z < SOUTH + margin;

/** Metres from a point to the outside of the fortress, 0 within it. */
export const distanceToFortress = (x: number, z: number): number =>
  Math.hypot(Math.max(WEST - x, 0, x - EAST), Math.max(NORTH - z, 0, z - SOUTH));
