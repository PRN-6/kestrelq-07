import type { TideUnitId } from '@/game/entities/enemies/TideCatalog';
import { crossZ, roadX } from '@/game/world/terrain/Valley';
import type { Lane } from './TideCommand';
import type { Spot } from './NavGrid';

export interface Squad {
  readonly unit: TideUnitId;
  readonly count: number;
  readonly lane: Lane;
  /** Seconds after the start of the wave. */
  readonly delay: number;
  /** More of them for every Juggernaut beyond the first. */
  readonly perPilot?: number;
}

export interface WavePlan {
  readonly name: string;
  readonly brief: string;
  readonly squads: readonly Squad[];
}

export const PREPARE_SECONDS = 26;
export const LULL_SECONDS = 20;
/** More machines than this at once would overwhelm both pilot and renderer. */
export const MAX_FIELDED = 14;

/** Light machines that only take part in sieges, on top of the garrison. */
export const SIEGE_RESERVES: readonly TideUnitId[] = [
  ...(['wisp', 'wisp', 'wisp'] as const),
  ...(['maul', 'maul', 'maul'] as const),
  ...(['fuse', 'fuse', 'fuse'] as const),
];

export const WAVES: readonly WavePlan[] = [
  {
    name: 'Reconnaissance',
    brief: 'Wisp scouts on the main road. Stop them before they report back.',
    squads: [
      { unit: 'wisp', count: 3, lane: 'north', delay: 0 },
      { unit: 'maul', count: 1, lane: 'north', delay: 7, perPilot: 1 },
    ],
  },
  {
    name: 'Vanguard',
    brief: 'Maul brawlers on both flanks, with Fuse sappers running ahead.',
    squads: [
      { unit: 'wisp', count: 1, lane: 'north', delay: 0 },
      { unit: 'maul', count: 2, lane: 'west', delay: 2 },
      { unit: 'fuse', count: 3, lane: 'north', delay: 6, perPilot: 1 },
      { unit: 'maul', count: 1, lane: 'east', delay: 12, perPilot: 1 },
    ],
  },
  {
    name: 'Armour and guns',
    brief: 'Halberd skirmishers advance under Squall fire. Get out of the red rings.',
    squads: [
      { unit: 'wisp', count: 2, lane: 'north', delay: 0 },
      { unit: 'squall', count: 1, lane: 'north', delay: 3, perPilot: 1 },
      { unit: 'halberd', count: 2, lane: 'north', delay: 6 },
      { unit: 'maul', count: 2, lane: 'east', delay: 14 },
    ],
  },
  {
    name: 'Hunters',
    brief: 'Stiletto strikers are after you, not the walls. Fuse sappers follow on the flanks.',
    squads: [
      { unit: 'wisp', count: 2, lane: 'west', delay: 0 },
      { unit: 'stiletto', count: 1, lane: 'north', delay: 4, perPilot: 1 },
      { unit: 'fuse', count: 4, lane: 'west', delay: 9 },
      { unit: 'maul', count: 3, lane: 'east', delay: 13 },
      { unit: 'squall', count: 1, lane: 'north', delay: 15 },
      { unit: 'halberd', count: 1, lane: 'north', delay: 20, perPilot: 1 },
    ],
  },
  {
    name: 'Bombardment',
    brief: 'Three Squall batteries are setting up beyond the viaduct. Break out and silence them.',
    squads: [
      { unit: 'wisp', count: 3, lane: 'north', delay: 0 },
      { unit: 'squall', count: 3, lane: 'north', delay: 2 },
      { unit: 'halberd', count: 2, lane: 'west', delay: 10, perPilot: 1 },
      { unit: 'colossus', count: 1, lane: 'north', delay: 16 },
      { unit: 'maul', count: 2, lane: 'east', delay: 24 },
    ],
  },
  {
    name: 'Breakthrough',
    brief: 'Everything they have left. Colossi lead the way to the gate.',
    squads: [
      { unit: 'wisp', count: 2, lane: 'north', delay: 0 },
      { unit: 'colossus', count: 2, lane: 'north', delay: 2 },
      { unit: 'squall', count: 2, lane: 'north', delay: 5 },
      { unit: 'fuse', count: 4, lane: 'east', delay: 12 },
      { unit: 'halberd', count: 2, lane: 'west', delay: 14, perPilot: 1 },
      { unit: 'stiletto', count: 2, lane: 'north', delay: 24 },
      { unit: 'maul', count: 3, lane: 'east', delay: 30 },
      { unit: 'colossus', count: 1, lane: 'north', delay: 42, perPilot: 1 },
    ],
  },
];

/** Where a lane's squads come onto the field, out of sight of the walls. */
export function staging(lane: Lane, unit: TideUnitId): Spot {
  if (unit === 'squall') return { x: roadX(-96) + 18, z: -96 };
  if (lane === 'west') return { x: -122, z: crossZ(-122) };
  if (lane === 'east') return { x: 122, z: crossZ(122) };
  return { x: roadX(-74), z: -74 };
}
