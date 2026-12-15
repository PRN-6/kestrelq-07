export type LegionUnitId =
  'ameise' | 'grauwolf' | 'mine' | 'lowe' | 'dinosauria' | 'skorpion' | 'phonix';

export interface LegionUnitSpec {
  readonly id: LegionUnitId;
  readonly code: string;
  readonly name: string;
  readonly role: string;
  readonly url: string;
  readonly legCount: number;
  readonly hullRadius: number;
  readonly hullHalfHeight: number;
  readonly chassisRideHeight: number;
  readonly massKg: number;
  readonly patrolSpeedMps: number;
  /** Structural strength. One direct hit from the main gun removes 100. */
  readonly integrity: number;
  /** Shootable volume above the hull: centre height, half height, radius. */
  readonly turretHull: readonly [number, number, number];
  readonly inspectionCamDistance: number;
  readonly inspectionTargetY: number;
}

export const LEGION_CATALOG: Record<LegionUnitId, LegionUnitSpec> = {
  ameise: {
    id: 'ameise',
    code: '01',
    name: 'AMEISE',
    role: 'Scout Type',
    url: '/assets/models/enemies/ameise.glb',
    legCount: 6,
    hullRadius: 1.25,
    hullHalfHeight: 0.45,
    chassisRideHeight: 1.24,
    massKg: 1400,
    patrolSpeedMps: 6.2,
    integrity: 160,
    turretHull: [0.55, 0.3, 0.5],
    inspectionCamDistance: 10.8,
    inspectionTargetY: 1.05,
  },
  grauwolf: {
    id: 'grauwolf',
    code: '02',
    name: 'GRAUWOLF',
    role: 'Dragoon Type',
    url: '/assets/models/enemies/grauwolf.glb',
    legCount: 6,
    hullRadius: 1.4,
    hullHalfHeight: 0.48,
    chassisRideHeight: 1.32,
    massKg: 1800,
    patrolSpeedMps: 5.4,
    integrity: 200,
    turretHull: [0.75, 0.4, 0.6],
    inspectionCamDistance: 11.2,
    inspectionTargetY: 1.05,
  },
  mine: {
    id: 'mine',
    code: '03',
    name: 'SELF-PROPELLED MINE',
    role: 'Antipersonnel Weapon',
    url: '/assets/models/enemies/mine.glb',
    legCount: 2,
    hullRadius: 0.45,
    hullHalfHeight: 0.35,
    chassisRideHeight: 0.96,
    massKg: 180,
    patrolSpeedMps: 4.2,
    integrity: 60,
    turretHull: [0.55, 0.4, 0.4],
    inspectionCamDistance: 5.2,
    inspectionTargetY: 0.95,
  },
  lowe: {
    id: 'lowe',
    code: '04',
    name: 'LÖWE',
    role: 'Tank Type',
    url: '/assets/models/enemies/lowe.glb',
    legCount: 8,
    hullRadius: 1.95,
    hullHalfHeight: 0.55,
    chassisRideHeight: 1.28,
    massKg: 4800,
    patrolSpeedMps: 3.8,
    integrity: 380,
    turretHull: [0.75, 0.4, 0.95],
    inspectionCamDistance: 12.2,
    inspectionTargetY: 1.3,
  },
  dinosauria: {
    id: 'dinosauria',
    code: '05',
    name: 'DINOSAURIA',
    role: 'Heavy Tank Type',
    url: '/assets/models/enemies/dinosauria.glb',
    legCount: 8,
    hullRadius: 4.6,
    hullHalfHeight: 1.43,
    chassisRideHeight: 3.388,
    massKg: 28000,
    patrolSpeedMps: 3.6,
    integrity: 800,
    turretHull: [2.53, 1.43, 2.53],
    inspectionCamDistance: 31.9,
    inspectionTargetY: 3.41,
  },
  skorpion: {
    id: 'skorpion',
    code: '06',
    name: 'SKORPION',
    role: 'Long-Range Gunner',
    url: '/assets/models/enemies/skorpion.glb',
    legCount: 4,
    hullRadius: 1.45,
    hullHalfHeight: 0.5,
    chassisRideHeight: 1.15,
    massKg: 2800,
    patrolSpeedMps: 2.6,
    integrity: 250,
    turretHull: [1.1, 0.75, 0.6],
    inspectionCamDistance: 12.5,
    inspectionTargetY: 1.35,
  },
  phonix: {
    id: 'phonix',
    code: '07',
    name: 'PHÖNIX',
    role: 'High-Mobility Type',
    url: '/assets/models/enemies/phonix.glb',
    legCount: 6,
    hullRadius: 1.25,
    hullHalfHeight: 0.45,
    chassisRideHeight: 1.2,
    massKg: 1350,
    patrolSpeedMps: 7.4,
    integrity: 150,
    turretHull: [0.8, 0.45, 0.6],
    inspectionCamDistance: 11.8,
    inspectionTargetY: 1.25,
  },
};

export const LEGION_UNIT_IDS: readonly LegionUnitId[] = [
  'ameise',
  'grauwolf',
  'mine',
  'lowe',
  'dinosauria',
  'skorpion',
  'phonix',
];
