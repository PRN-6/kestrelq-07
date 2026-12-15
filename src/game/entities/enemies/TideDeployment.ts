import type { EnemyUnitSpawnConfig } from '@/game/entities/enemies/EnemyUnit';
import type { TideUnitId } from '@/game/entities/enemies/TideCatalog';
import { crossZ, roadX } from '@/game/world/terrain/Valley';
import { DISTRICTS } from '@/game/world/Frontier';
import type { CombatSectorInfo, EnemyThreatLevel, Vector3Snapshot } from '@/types/engine';

export interface TideDeployment {
  readonly unit: TideUnitId;
  readonly area: string;
  readonly threat: EnemyThreatLevel;
  readonly cfg: Omit<EnemyUnitSpawnConfig, 'spec' | 'threat' | 'area'>;
}

// The two open lanes through each yard run between the buildings and across the forecourt.
const frontierPatrols = DISTRICTS.flatMap(({ kind, name, x, z, guards }) =>
  guards.map((unit, index): TideDeployment => {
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
        patrolPoints: unit === 'squall' ? undefined : stops,
        initialYawRad: unit === 'squall' ? Math.PI : undefined,
      },
    };
  }),
);

const POSTS: readonly TideDeployment[] = [
  // Central Crossing — starter town perimeter (Standard threat)
  {
    unit: 'wisp',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'wisp-scout-01',
      spawn: { x: -11, y: 0, z: -18 },
      patrolPoints: [
        { x: -11, y: 0, z: -18 },
        { x: -13, y: 0, z: -30 },
        { x: -5, y: 0, z: -32 },
      ],
    },
  },
  {
    unit: 'maul',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'maul-dragoon-02',
      spawn: { x: 11, y: 0, z: -20 },
      patrolPoints: [
        { x: 11, y: 0, z: -20 },
        { x: 17, y: 0, z: -32 },
        { x: 6, y: 0, z: -28 },
      ],
    },
  },
  {
    unit: 'fuse',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'fuse-vanguard-03',
      spawn: { x: -4.5, y: 0, z: -14 },
      patrolPoints: [
        { x: -4.5, y: 0, z: -14 },
        { x: -4.5, y: 0, z: -21 },
      ],
    },
  },
  {
    unit: 'halberd',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'halberd-tank-04',
      spawn: { x: 0, y: 0, z: -28 },
      patrolPoints: [
        { x: -4, y: 0, z: -28 },
        { x: 4, y: 0, z: -28 },
      ],
    },
  },
  {
    unit: 'colossus',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'colossus-heavy-05',
      spawn: { x: 0, y: 0, z: -42 },
      patrolPoints: [
        { x: -6, y: 0, z: -42 },
        { x: 6, y: 0, z: -42 },
      ],
    },
  },
  {
    unit: 'squall',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'squall-gunner-06',
      spawn: { x: 22, y: 0, z: -38 },
      initialYawRad: Math.PI * 0.85,
    },
  },
  {
    unit: 'stiletto',
    area: 'Central Crossing',
    threat: 'standard',
    cfg: {
      instanceId: 'stiletto-hunter-07',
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
    unit: 'halberd',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-halberd-08',
      spawn: { x: -34, y: 0, z: -76 },
      patrolPoints: [
        { x: -34, y: 0, z: -76 },
        { x: -18, y: 0, z: -76 },
      ],
    },
  },
  {
    unit: 'squall',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-squall-09',
      spawn: { x: 28, y: 0, z: -78 },
      initialYawRad: Math.PI,
    },
  },
  {
    unit: 'maul',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-maul-10',
      spawn: { x: 28, y: 0, z: -104 },
      patrolPoints: [
        { x: 28, y: 0, z: -104 },
        { x: 44, y: 0, z: -104 },
        { x: 36, y: 0, z: -118 },
      ],
    },
  },
  {
    unit: 'stiletto',
    area: 'Northern Works',
    threat: 'hard',
    cfg: {
      instanceId: 'nw-works-stiletto-11',
      spawn: { x: -56, y: 0, z: -124 },
      patrolPoints: [
        { x: -56, y: 0, z: -124 },
        { x: -28, y: 0, z: -124 },
      ],
    },
  },

  // Western Crossing — ruined district & west crossroad (Hard threat)
  {
    unit: 'halberd',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-halberd-12',
      spawn: { x: -116, y: 0, z: crossZ(-116) },
      patrolPoints: [
        { x: -116, y: 0, z: crossZ(-116) },
        { x: -82, y: 0, z: crossZ(-82) },
      ],
    },
  },
  {
    unit: 'wisp',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-wisp-13',
      spawn: { x: -74, y: 0, z: -24 },
      patrolPoints: [
        { x: -74, y: 0, z: -24 },
        { x: -52, y: 0, z: -24 },
        { x: -62, y: 0, z: -36 },
      ],
    },
  },
  {
    unit: 'squall',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-squall-14',
      spawn: { x: -66, y: 0, z: 68 },
      initialYawRad: -Math.PI * 0.6,
    },
  },
  {
    unit: 'fuse',
    area: 'Western Crossing',
    threat: 'hard',
    cfg: {
      instanceId: 'west-crossing-fuse-15',
      spawn: { x: -58, y: 0, z: 28 },
      patrolPoints: [
        { x: -58, y: 0, z: 28 },
        { x: -74, y: 0, z: 24 },
      ],
    },
  },

  // Eastern Silos — rail freight yards & storage silos (Hard threat)
  {
    unit: 'colossus',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-colossus-16',
      spawn: { x: 116, y: 0, z: crossZ(116) },
      initialYawRad: Math.PI * 0.5,
    },
  },
  {
    unit: 'maul',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-maul-17',
      spawn: { x: 56, y: 0, z: 84 },
      patrolPoints: [
        { x: 56, y: 0, z: 84 },
        { x: 82, y: 0, z: 84 },
        { x: 66, y: 0, z: 74 },
      ],
    },
  },
  {
    unit: 'stiletto',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-stiletto-18',
      spawn: { x: 66, y: 0, z: -16 },
      patrolPoints: [
        { x: 66, y: 0, z: -16 },
        { x: 82, y: 0, z: -26 },
        { x: 76, y: 0, z: -6 },
      ],
    },
  },
  {
    unit: 'fuse',
    area: 'Eastern Silos',
    threat: 'hard',
    cfg: {
      instanceId: 'east-silos-fuse-19',
      spawn: { x: 56, y: 0, z: crossZ(56) },
      patrolPoints: [
        { x: 56, y: 0, z: crossZ(56) },
        { x: 82, y: 0, z: crossZ(82) },
      ],
    },
  },

  // Ring Road Checkpoints — inner perimeter roadblocks (Hard threat)
  {
    unit: 'colossus',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-north-colossus-20',
      spawn: { x: roadX(-216), y: 0, z: -216 },
      patrolPoints: [
        { x: roadX(-216), y: 0, z: -216 },
        { x: roadX(-242), y: 0, z: -242 },
      ],
    },
  },
  {
    unit: 'halberd',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-south-halberd-21',
      spawn: { x: roadX(216), y: 0, z: 216 },
      patrolPoints: [
        { x: roadX(216), y: 0, z: 216 },
        { x: roadX(242), y: 0, z: 242 },
      ],
    },
  },
  {
    unit: 'squall',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-east-squall-22',
      spawn: { x: 228, y: 0, z: crossZ(228) },
      initialYawRad: Math.PI * 0.5,
    },
  },
  {
    unit: 'wisp',
    area: 'Ring Road Checkpoints',
    threat: 'hard',
    cfg: {
      instanceId: 'ring-west-wisp-23',
      spawn: { x: -210, y: 0, z: crossZ(-210) },
      patrolPoints: [
        { x: -210, y: 0, z: crossZ(-210) },
        { x: -238, y: 0, z: crossZ(-238) },
      ],
    },
  },

  // Upland Mills — fortified corner mill strongholds (Hard threat)
  {
    unit: 'colossus',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-nw-colossus-24',
      spawn: { x: -448, y: 0, z: -456 },
      patrolPoints: [
        { x: -448, y: 0, z: -456 },
        { x: -422, y: 0, z: -456 },
      ],
    },
  },
  {
    unit: 'halberd',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-ne-halberd-25',
      spawn: { x: 396, y: 0, z: -472 },
      patrolPoints: [
        { x: 396, y: 0, z: -472 },
        { x: 424, y: 0, z: -472 },
      ],
    },
  },
  {
    unit: 'squall',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-sw-squall-26',
      spawn: { x: -454, y: 0, z: 408 },
      initialYawRad: -Math.PI * 0.45,
    },
  },
  {
    unit: 'colossus',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-se-colossus-27',
      spawn: { x: 414, y: 0, z: 392 },
      patrolPoints: [
        { x: 414, y: 0, z: 392 },
        { x: 442, y: 0, z: 392 },
      ],
    },
  },
  {
    unit: 'stiletto',
    area: 'Upland Mills',
    threat: 'hard',
    cfg: {
      instanceId: 'mill-se-stiletto-28',
      spawn: { x: 394, y: 0, z: 404 },
      patrolPoints: [
        { x: 394, y: 0, z: 404 },
        { x: 394, y: 0, z: 434 },
      ],
    },
  },
  ...frontierPatrols,
];

/** Lone sentries on the ring road and in the upland mills each get a wingman, so every post is a squad. */
const WINGMEN: readonly (readonly [leader: string, unit: TideUnitId])[] = [
  ['ring-north-colossus-20', 'maul'],
  ['ring-south-halberd-21', 'stiletto'],
  ['ring-west-wisp-23', 'maul'],
  ['mill-nw-colossus-24', 'stiletto'],
  ['mill-ne-halberd-25', 'wisp'],
];

/** The wingman starts a little way along its leader's beat and walks the rest of it. */
function wingman([leader, unit]: (typeof WINGMEN)[number]): TideDeployment {
  const post = POSTS.find((d) => d.cfg.instanceId === leader)!;
  const [a, b] = post.cfg.patrolPoints!;
  const start = { x: a!.x + (b!.x - a!.x) * 0.3, y: 0, z: a!.z + (b!.z - a!.z) * 0.3 };
  return {
    unit,
    area: post.area,
    threat: post.threat,
    cfg: { instanceId: `${leader}-wing`, spawn: start, patrolPoints: [start, b!] },
  };
}

/** Where each machine starts, the area it defends, its threat level, and its patrol loop.
 * New machines go at the end: players in a room refer to them by index. */
export const TIDE_DEPLOYMENTS: readonly TideDeployment[] = [...POSTS, ...WINGMEN.map(wingman)];

const LEGS = TIDE_DEPLOYMENTS.flatMap(({ cfg }) => {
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

  for (let i = 0; i < TIDE_DEPLOYMENTS.length; i++) {
    const dep = TIDE_DEPLOYMENTS[i]!;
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
  for (let i = 0; i < TIDE_DEPLOYMENTS.length; i++) {
    const dep = TIDE_DEPLOYMENTS[i]!;
    if (dep.area !== bestArea) continue;
    total++;
    if (dep.threat === 'hard') threat = 'hard';
    if (!units[i]?.isDestroyed) remaining++;
  }
  return { area: bestArea, threat, remaining, total };
}
