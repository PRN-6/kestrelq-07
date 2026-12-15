import type { LegionUnitId } from '@/game/entities/enemies/LegionCatalog';

/** The east road passes between the two halves of the city. Coordinates in metres. */
export const CITY = { name: 'Eastgate City', x: 360, z: 39, block: 48, blocks: 8 } as const;
export const CITY_HALF = (CITY.blocks * CITY.block) / 2;
export function cityDistance(x: number, z: number) {
  return Math.max(Math.abs(x - CITY.x), Math.abs(z - CITY.z)) - CITY_HALF;
}

/** Shared survey points for grading the ground, placing structures and drawing the map. */
export const DISTRICTS = [
  { kind: 'array', name: 'Frostline Array', x: -94, z: -921, guards: ['ameise', 'skorpion'] },
  { kind: 'quarry', name: 'Crown Quarry', x: 784, z: -784, guards: ['lowe', 'grauwolf'] },
  { kind: 'freight', name: 'Meridian Terminal', x: 921, z: -66, guards: ['grauwolf', 'phonix'] },
  { kind: 'plant', name: 'Cinder Works', x: 798, z: 798, guards: ['dinosauria', 'skorpion'] },
  { kind: 'wind', name: 'Southwind Farm', x: 94, z: 905, guards: ['ameise', 'grauwolf'] },
  { kind: 'estate', name: 'Ashfall Estate', x: -808, z: 808, guards: ['phonix', 'lowe'] },
  { kind: 'power', name: 'Amber Exchange', x: -921, z: 134, guards: ['lowe', 'ameise'] },
  { kind: 'observatory', name: 'Cloudwatch', x: -795, z: -795, guards: ['phonix', 'dinosauria'] },
] as const satisfies readonly {
  kind: string;
  name: string;
  x: number;
  z: number;
  guards: readonly [LegionUnitId, LegionUnitId];
}[];

export const SERVICE_STOPS = [
  { x: -36, z: -690 },
  { x: 684, z: 62 },
  { x: -17, z: 657 },
  { x: -660, z: 71 },
] as const;

export const PAD_RADIUS = 5;

export function onServicePad({ x, y, z }: { x: number; y: number; z: number }) {
  return (
    Math.abs(y) < 3 && SERVICE_STOPS.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 <= PAD_RADIUS ** 2)
  );
}

/** Distance outside the graded yards. Keep the approach to each pad level as well. */
export function yardDistance(x: number, z: number) {
  if (Math.max(Math.abs(x), Math.abs(z)) < 570) return Infinity;
  let gap = Infinity;
  for (const p of DISTRICTS)
    gap = Math.min(gap, Math.max(Math.abs(x - p.x), Math.abs(z - p.z)) - 46);
  for (const p of SERVICE_STOPS)
    gap = Math.min(gap, Math.max(Math.abs(x - p.x), Math.abs(z - p.z)) - 15);
  return gap;
}
