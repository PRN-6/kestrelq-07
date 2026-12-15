export type TideUnitId = 'wisp' | 'maul' | 'fuse' | 'halberd' | 'colossus' | 'squall' | 'stiletto';

export interface TideUnitSpec {
  readonly id: TideUnitId;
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

export const TIDE_CATALOG: Record<TideUnitId, TideUnitSpec> = {
  wisp: {
    id: 'wisp',
    code: '01',
    name: 'WISP',
    role: 'Recon Scout',
    url: '/assets/models/enemies/wisp.glb',
    legCount: 4,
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
  maul: {
    id: 'maul',
    code: '02',
    name: 'MAUL',
    role: 'Brawler',
    url: '/assets/models/enemies/maul.glb',
    legCount: 4,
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
  fuse: {
    id: 'fuse',
    code: '03',
    name: 'FUSE',
    role: 'Sapper',
    url: '/assets/models/enemies/fuse.glb',
    legCount: 4,
    hullRadius: 0.45,
    hullHalfHeight: 0.4,
    chassisRideHeight: 1.04,
    massKg: 180,
    patrolSpeedMps: 4.2,
    integrity: 60,
    turretHull: [0.5, 0.25, 0.3],
    inspectionCamDistance: 5.6,
    inspectionTargetY: 0.95,
  },
  halberd: {
    id: 'halberd',
    code: '04',
    name: 'HALBERD',
    role: 'Skirmisher',
    url: '/assets/models/enemies/halberd.glb',
    legCount: 6,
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
  colossus: {
    id: 'colossus',
    code: '05',
    name: 'COLOSSUS',
    role: 'Heavy Tank',
    url: '/assets/models/enemies/colossus.glb',
    legCount: 6,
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
  squall: {
    id: 'squall',
    code: '06',
    name: 'SQUALL',
    role: 'Artillery',
    url: '/assets/models/enemies/squall.glb',
    legCount: 6,
    hullRadius: 1.45,
    hullHalfHeight: 0.5,
    chassisRideHeight: 1.15,
    massKg: 2800,
    patrolSpeedMps: 2.6,
    integrity: 250,
    turretHull: [0.95, 0.55, 0.8],
    inspectionCamDistance: 12.5,
    inspectionTargetY: 1.35,
  },
  stiletto: {
    id: 'stiletto',
    code: '07',
    name: 'STILETTO',
    role: 'Striker',
    url: '/assets/models/enemies/stiletto.glb',
    legCount: 4,
    hullRadius: 1.25,
    hullHalfHeight: 0.45,
    chassisRideHeight: 1.2,
    massKg: 1350,
    patrolSpeedMps: 7.4,
    integrity: 150,
    turretHull: [0.4, 0.25, 0.45],
    inspectionCamDistance: 11.8,
    inspectionTargetY: 1.25,
  },
};

export const TIDE_UNIT_IDS: readonly TideUnitId[] = [
  'wisp',
  'maul',
  'fuse',
  'halberd',
  'colossus',
  'squall',
  'stiletto',
];
