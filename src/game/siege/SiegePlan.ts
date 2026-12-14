import type { LegionUnitId } from '@/game/entities/enemies/LegionCatalog';
import { crossZ, roadX } from '@/game/world/terrain/Valley';
import type { Lane } from './LegionCommand';
import type { Spot } from './NavGrid';

export interface Squad {
  readonly unit: LegionUnitId;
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
export const SIEGE_RESERVES: readonly LegionUnitId[] = [
  ...(['ameise', 'ameise', 'ameise'] as const),
  ...(['grauwolf', 'grauwolf', 'grauwolf'] as const),
  ...(['mine', 'mine', 'mine'] as const),
];

export const WAVES: readonly WavePlan[] = [
  {
    name: 'Reconnaissance',
    brief: 'Ameise scouts on the main road. Stop them before they report back.',
    squads: [
      { unit: 'ameise', count: 3, lane: 'north', delay: 0 },
      { unit: 'grauwolf', count: 1, lane: 'north', delay: 7, perPilot: 1 },
    ],
  },
  {
    name: 'Vanguard',
    brief: 'Grauwolf dragoons on both flanks, with self-propelled mines in front.',
    squads: [
      { unit: 'ameise', count: 1, lane: 'north', delay: 0 },
      { unit: 'grauwolf', count: 2, lane: 'west', delay: 2 },
      { unit: 'mine', count: 3, lane: 'north', delay: 6, perPilot: 1 },
      { unit: 'grauwolf', count: 1, lane: 'east', delay: 12, perPilot: 1 },
    ],
  },
  {
    name: 'Armour and guns',
    brief: 'Löwe tanks advance under Skorpion fire. Get out of the red rings.',
    squads: [
      { unit: 'ameise', count: 2, lane: 'north', delay: 0 },
      { unit: 'skorpion', count: 1, lane: 'north', delay: 3, perPilot: 1 },
      { unit: 'lowe', count: 2, lane: 'north', delay: 6 },
      { unit: 'grauwolf', count: 2, lane: 'east', delay: 14 },
    ],
  },
  {
    name: 'Hunters',
    brief: 'Phönix units are after you, not the walls. Mines follow on the flanks.',
    squads: [
      { unit: 'ameise', count: 2, lane: 'west', delay: 0 },
      { unit: 'phonix', count: 1, lane: 'north', delay: 4, perPilot: 1 },
      { unit: 'mine', count: 4, lane: 'west', delay: 9 },
      { unit: 'grauwolf', count: 3, lane: 'east', delay: 13 },
      { unit: 'skorpion', count: 1, lane: 'north', delay: 15 },
      { unit: 'lowe', count: 1, lane: 'north', delay: 20, perPilot: 1 },
    ],
  },
  {
    name: 'Bombardment',
    brief: 'Three Skorpions are setting up beyond the viaduct. Break out and silence them.',
    squads: [
      { unit: 'ameise', count: 3, lane: 'north', delay: 0 },
      { unit: 'skorpion', count: 3, lane: 'north', delay: 2 },
      { unit: 'lowe', count: 2, lane: 'west', delay: 10, perPilot: 1 },
      { unit: 'dinosauria', count: 1, lane: 'north', delay: 16 },
      { unit: 'grauwolf', count: 2, lane: 'east', delay: 24 },
    ],
  },
  {
    name: 'Spearhead',
    brief: 'Everything they have left. Dinosauria lead the way to the gate.',
    squads: [
      { unit: 'ameise', count: 2, lane: 'north', delay: 0 },
      { unit: 'dinosauria', count: 2, lane: 'north', delay: 2 },
      { unit: 'skorpion', count: 2, lane: 'north', delay: 5 },
      { unit: 'mine', count: 4, lane: 'east', delay: 12 },
      { unit: 'lowe', count: 2, lane: 'west', delay: 14, perPilot: 1 },
      { unit: 'phonix', count: 2, lane: 'north', delay: 24 },
      { unit: 'grauwolf', count: 3, lane: 'east', delay: 30 },
      { unit: 'dinosauria', count: 1, lane: 'north', delay: 42, perPilot: 1 },
    ],
  },
];

/** Where a lane's squads come onto the field, out of sight of the walls. */
export function staging(lane: Lane, unit: LegionUnitId): Spot {
  if (unit === 'skorpion') return { x: roadX(-96) + 18, z: -96 };
  if (lane === 'west') return { x: -122, z: crossZ(-122) };
  if (lane === 'east') return { x: 122, z: crossZ(122) };
  return { x: roadX(-74), z: -74 };
}
