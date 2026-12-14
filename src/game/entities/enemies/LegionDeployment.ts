import type { EnemyUnitSpawnConfig } from '@/game/entities/enemies/EnemyUnit';
import type { LegionUnitId } from '@/game/entities/enemies/LegionCatalog';

export interface LegionDeployment {
  readonly unit: LegionUnitId;
  readonly cfg: Omit<EnemyUnitSpawnConfig, 'spec'>;
}

/** Where each machine starts and the loop it patrols. */
export const LEGION_DEPLOYMENTS: readonly LegionDeployment[] = [
  {
    unit: 'ameise',
    cfg: {
      instanceId: 'ameise-scout-01',
      spawn: { x: -11, y: 0, z: -18 },
      patrolPoints: [
        { x: -11, y: 0, z: -18 },
        { x: -13, y: 0, z: -30 },
        { x: -5, y: 0, z: -32 },
      ],
    },
  },
  {
    unit: 'grauwolf',
    cfg: {
      instanceId: 'grauwolf-dragoon-02',
      spawn: { x: 11, y: 0, z: -20 },
      patrolPoints: [
        { x: 11, y: 0, z: -20 },
        { x: 17, y: 0, z: -32 },
        { x: 6, y: 0, z: -28 },
      ],
    },
  },
  {
    unit: 'mine',
    cfg: {
      instanceId: 'mine-vanguard-03',
      spawn: { x: -4.5, y: 0, z: -14 },
      patrolPoints: [
        { x: -4.5, y: 0, z: -14 },
        { x: -4.5, y: 0, z: -21 },
      ],
    },
  },
  {
    unit: 'lowe',
    cfg: {
      instanceId: 'lowe-tank-04',
      spawn: { x: 0, y: 0, z: -28 },
      patrolPoints: [
        { x: -4, y: 0, z: -28 },
        { x: 4, y: 0, z: -28 },
      ],
    },
  },
  {
    unit: 'dinosauria',
    cfg: {
      instanceId: 'dinosauria-heavy-05',
      spawn: { x: 0, y: 0, z: -42 },
      initialYawRad: Math.PI,
    },
  },
  {
    unit: 'skorpion',
    cfg: {
      instanceId: 'skorpion-gunner-06',
      spawn: { x: 22, y: 0, z: -38 },
      initialYawRad: Math.PI * 0.85,
    },
  },
  {
    unit: 'phonix',
    cfg: {
      instanceId: 'phonix-hunter-07',
      spawn: { x: -25, y: 0, z: -14 },
      patrolPoints: [
        { x: -25, y: 0, z: -14 },
        { x: -32, y: 0, z: -5 },
        { x: -20, y: 0, z: -4 },
      ],
    },
  },
];

const LEGS = LEGION_DEPLOYMENTS.flatMap(({ cfg }) => {
  const stops = cfg.patrolPoints?.length ? cfg.patrolPoints : [cfg.spawn];
  return stops.map((from, i) => [from, stops[(i + 1) % stops.length]!] as const);
});

/** Metres between a point on the map and the nearest patrol route. */
export function patrolClearance(x: number, z: number): number {
  let nearest = Infinity;
  for (const [from, to] of LEGS) {
    const dx = to.x - from.x,
      dz = to.z - from.z;
    const along = ((x - from.x) * dx + (z - from.z) * dz) / (dx * dx + dz * dz || 1);
    const t = Math.max(0, Math.min(1, along));
    nearest = Math.min(nearest, Math.hypot(from.x + dx * t - x, from.z + dz * t - z));
  }
  return nearest;
}
