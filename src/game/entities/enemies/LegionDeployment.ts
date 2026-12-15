import type { EnemyUnitSpawnConfig } from '@/game/entities/enemies/EnemyUnit';
import type { LegionUnitId } from '@/game/entities/enemies/LegionCatalog';
import { crossZ, roadX } from '@/game/world/terrain/Valley';
import { DISTRICTS } from '@/game/world/Frontier';
import type { CombatSectorInfo, EnemyThreatLevel, Vector3Snapshot } from '@/types/engine';

export interface LegionDeployment {
  readonly unit: LegionUnitId;
  readonly area: string;
  readonly threat: EnemyThreatLevel;
  readonly cfg: Omit<EnemyUnitSpawnConfig, 'spec' | 'threat' | 'area'>;
}

// The two open lanes through each yard run between the buildings and across the forecourt.
const frontierPatrols = DISTRICTS.flatMap(({ kind, name, x, z, guards }) =>
  guards.map((unit, index): LegionDeployment => {
    const path: [number, number][] =
      index === 0
        ? [
            [-36, 6],
            [34, 6],
          ]
        : [
            [8, -37],
            [8, -8],
          ];
    const stops = path.map(([u, v]) => ({ x: x + u, y: 0, z: z + v }));
    return {
      unit,
      area: name,
      threat: 'hard',
      cfg: {
        instanceId: `frontier-${kind}-${unit}`,
        spawn: stops[0]!,
        patrolPoints: unit === 'skorpion' ? undefined : stops,
        initialYawRad: unit === 'skorpion' ? Math.PI : undefined,
      },
    };
  }),
);

/** Where each machine starts, the area it defends, its threat level, and its patrol loop. */
export const LEGION_DEPLOYMENTS: readonly LegionDeployment[] = [
  // Central Crossing — starter town perimeter (Standard threat)
  {
    unit: 'ameise',
    area: 'Central Crossing',
    threat: 'standard',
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
    area: 'Central Crossing',
    threat: 'standard',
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
    area: 'Central Crossing',
    threat: 'standard',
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
    area: 'Central Crossing',
    threat: 'standard',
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
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'dinosauria-heavy-05',
      spawn: { x: 0, y: 0, z: -42 },
      patrolPoints: [
        { x: -6, y: 0, z: -42 },
        { x: 6, y: 0, z: -42 },
      ],
    },
  },
  {
    unit: 'skorpion',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'skorpion-gunner-06',
      spawn: { x: 22, y: 0, z: -38 },
      initialYawRad: Math.PI * 0.85,
    },
  },
  {
    unit: 'phonix',
    area: 'Central Crossing',
    threat: 'standard',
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

  // Northern Works — industrial silos & viaduct approach (Hard threat)
  {
    unit: 'lowe',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-lowe-08',
      spawn: { x: -34, y: 0, z: -76 },
      patrolPoints: [
        { x: -34, y: 0, z: -76 },
        { x: -18, y: 0, z: -76 },
      ],
    },
  },
  {
    unit: 'skorpion',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-skorpion-09',
      spawn: { x: 28, y: 0, z: -78 },
      initialYawRad: Math.PI,
    },
  },
  {
    unit: 'grauwolf',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-grauwolf-10',
      spawn: { x: 28, y: 0, z: -104 },
      patrolPoints: [
        { x: 28, y: 0, z: -104 },
        { x: 44, y: 0, z: -104 },
        { x: 36, y: 0, z: -118 },
      ],
    },
  },
  {
    unit: 'phonix',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-phonix-11',
      spawn: { x: -56, y: 0, z: -124 },
      patrolPoints: [
        { x: -56, y: 0, z: -124 },
        { x: -28, y: 0, z: -124 },
      ],
    },
  },

  // Western Crossing — ruined district & west crossroad (Hard threat)
  {
    unit: 'lowe',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-lowe-12',
      spawn: { x: -116, y: 0, z: crossZ(-116) },
      patrolPoints: [
        { x: -116, y: 0, z: crossZ(-116) },
        { x: -82, y: 0, z: crossZ(-82) },
      ],
    },
  },
  {
    unit: 'ameise',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-ameise-13',
      spawn: { x: -74, y: 0, z: -24 },
      patrolPoints: [
        { x: -74, y: 0, z: -24 },
        { x: -52, y: 0, z: -24 },
        { x: -62, y: 0, z: -36 },
      ],
    },
  },
  {
    unit: 'skorpion',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-skorpion-14',
      spawn: { x: -66, y: 0, z: 68 },
      initialYawRad: -Math.PI * 0.6,
    },
  },
  {
    unit: 'mine',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-mine-15',
      spawn: { x: -58, y: 0, z: 28 },
      patrolPoints: [
        { x: -58, y: 0, z: 28 },
        { x: -74, y: 0, z: 24 },
      ],
    },
  },

  // Eastern Silos — rail freight yards & storage silos (Hard threat)
  {
    unit: 'dinosauria',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-dinosauria-16',
      spawn: { x: 116, y: 0, z: crossZ(116) },
      initialYawRad: Math.PI * 0.5,
    },
  },
  {
    unit: 'grauwolf',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-grauwolf-17',
      spawn: { x: 56, y: 0, z: 84 },
      patrolPoints: [
        { x: 56, y: 0, z: 84 },
        { x: 82, y: 0, z: 84 },
        { x: 66, y: 0, z: 74 },
      ],
    },
  },
  {
    unit: 'phonix',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-phonix-18',
      spawn: { x: 66, y: 0, z: -16 },
      patrolPoints: [
        { x: 66, y: 0, z: -16 },
        { x: 82, y: 0, z: -26 },
        { x: 76, y: 0, z: -6 },
      ],
    },
  },
  {
    unit: 'mine',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-mine-19',
      spawn: { x: 56, y: 0, z: crossZ(56) },
      patrolPoints: [
        { x: 56, y: 0, z: crossZ(56) },
        { x: 82, y: 0, z: crossZ(82) },
      ],
    },
  },

  // Ring Road Checkpoints — inner perimeter roadblocks (Hard threat)
  {
    unit: 'dinosauria',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-north-dinosauria-20',
      spawn: { x: roadX(-216), y: 0, z: -216 },
      patrolPoints: [
        { x: roadX(-216), y: 0, z: -216 },
        { x: roadX(-242), y: 0, z: -242 },
      ],
    },
  },
  {
    unit: 'lowe',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-south-lowe-21',
      spawn: { x: roadX(216), y: 0, z: 216 },
      patrolPoints: [
        { x: roadX(216), y: 0, z: 216 },
        { x: roadX(242), y: 0, z: 242 },
      ],
    },
  },
  {
    unit: 'skorpion',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-east-skorpion-22',
      spawn: { x: 228, y: 0, z: crossZ(228) },
      initialYawRad: Math.PI * 0.5,
    },
  },
  {
    unit: 'ameise',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-west-ameise-23',
      spawn: { x: -210, y: 0, z: crossZ(-210) },
      patrolPoints: [
        { x: -210, y: 0, z: crossZ(-210) },
        { x: -238, y: 0, z: crossZ(-238) },
      ],
    },
  },

  // Upland Mills — fortified corner mill strongholds (Hard threat)
  {
    unit: 'dinosauria',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-nw-dinosauria-24',
      spawn: { x: -448, y: 0, z: -456 },
      patrolPoints: [
        { x: -448, y: 0, z: -456 },
        { x: -422, y: 0, z: -456 },
      ],
    },
  },
  {
    unit: 'lowe',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-ne-lowe-25',
      spawn: { x: 396, y: 0, z: -472 },
      patrolPoints: [
        { x: 396, y: 0, z: -472 },
        { x: 424, y: 0, z: -472 },
      ],
    },
  },
  {
    unit: 'skorpion',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-sw-skorpion-26',
      spawn: { x: -454, y: 0, z: 408 },
      initialYawRad: -Math.PI * 0.45,
    },
  },
  {
    unit: 'dinosauria',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-se-dinosauria-27',
      spawn: { x: 414, y: 0, z: 392 },
      patrolPoints: [
        { x: 414, y: 0, z: 392 },
        { x: 442, y: 0, z: 392 },
      ],
    },
  },
  {
    unit: 'phonix',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-se-phonix-28',
      spawn: { x: 394, y: 0, z: 404 },
      patrolPoints: [
        { x: 394, y: 0, z: 404 },
        { x: 394, y: 0, z: 434 },
      ],
    },
  },
  ...frontierPatrols,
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
    nearest = Math.min(nearest, (from.x + dx * t - x) ** 2 + (from.z + dz * t - z) ** 2);
  }
  return Math.sqrt(nearest);
}

export interface SectorUnitRef {
  readonly area: string;
  readonly threat: EnemyThreatLevel;
  readonly isDestroyed: boolean;
  readonly object3D: { readonly position: Vector3Snapshot };
}

/** Resolves the nearest contested combat sector around the player, if within engagement range. */
export function resolveCombatSector(
  player: Vector3Snapshot,
  units: readonly SectorUnitRef[],
): CombatSectorInfo | null {
  let bestArea: string | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < LEGION_DEPLOYMENTS.length; i++) {
    const dep = LEGION_DEPLOYMENTS[i]!;
    const unitPos = units[i]?.object3D.position ?? dep.cfg.spawn;
    const dist = Math.hypot(unitPos.x - player.x, unitPos.z - player.z);
    const reach = dep.area === 'Central Crossing' ? 68 : 115;
    if (dist <= reach && dist < bestDist) {
      bestDist = dist;
      bestArea = dep.area;
    }
  }

  if (!bestArea) return null;
  let threat: EnemyThreatLevel = 'standard';
  let total = 0;
  let remaining = 0;
  for (let i = 0; i < LEGION_DEPLOYMENTS.length; i++) {
    const dep = LEGION_DEPLOYMENTS[i]!;
    if (dep.area !== bestArea) continue;
    total++;
    if (dep.threat === 'hard') threat = 'hard';
    if (!units[i]?.isDestroyed) remaining++;
  }
  return { area: bestArea, threat, remaining, total };
}
