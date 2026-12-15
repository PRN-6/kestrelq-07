import type { PlayerMechId } from '@/types/mech';

export interface PlayerMovementSpec {
  readonly walkSpeedMps: number;
  readonly boostSpeedMps: number;
  readonly accelRate: number;
  readonly boostAccelRate: number;
  readonly turnRateRadPerSec: number;
  readonly jumpSpeedMps: number;
  readonly hoverHeight: number;
}

export interface PlayerDefenseSpec {
  readonly maxHull: number;
  readonly shieldSeconds: number;
  readonly repairScale: number;
}

export interface PlayerWeaponSpec {
  readonly name: string;
  readonly shortName: string;
  readonly muzzleSpeedMps: number;
  readonly gravityScale: number;
  readonly cooldownSec: number;
  readonly directDamage: number;
  readonly splashDamage: number;
  readonly splashRadiusMeters: number;
  readonly blastRadiusMeters: number;
  readonly blastImpulse: number;
  readonly pelletCount: number;
  readonly burstCount: number;
  readonly burstIntervalSec: number;
  readonly spreadRad: number;
  readonly recoilKickScale: number;
  readonly shellScale: number;
  readonly shellColor: string;
}

export interface PlayerOpticsSpec {
  readonly adsFovOffsetDeg: number;
  readonly sensorRangeMeters: number;
}

export interface PlayerMechSpec {
  readonly id: PlayerMechId;
  readonly code: string;
  readonly name: string;
  readonly role: string;
  readonly classLabel: string;
  readonly summary: string;
  readonly urls: readonly [string, string, string];
  readonly movement: PlayerMovementSpec;
  readonly defense: PlayerDefenseSpec;
  readonly optics: PlayerOpticsSpec;
  readonly weapon: PlayerWeaponSpec;
  readonly minigunHeatScale: number;
}

export const DEFAULT_PLAYER_MECH_ID: PlayerMechId = 'q07';

const urlsFor = (dir: string): readonly [string, string, string] => [
  `/assets/models/mech/${dir}/player-mech.glb`,
  `/assets/models/mech/${dir}/player-mech-lod1.glb`,
  `/assets/models/mech/${dir}/player-mech-lod2.glb`,
];

export const PLAYER_MECH_CATALOG: Record<PlayerMechId, PlayerMechSpec> = {
  q07: {
    id: 'q07',
    code: 'Q-07',
    name: 'KESTREL',
    role: 'Standard Walker',
    classLabel: 'Baseline',
    summary: 'Proven quadruped chassis with balanced agility, grapple hooks, and 57 mm smoothbore.',
    urls: urlsFor('q07'),
    movement: {
      walkSpeedMps: 9.2,
      boostSpeedMps: 17.5,
      accelRate: 11.5,
      boostAccelRate: 15.5,
      turnRateRadPerSec: 5.2,
      jumpSpeedMps: 10.2,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 100, shieldSeconds: 5, repairScale: 1 },
    optics: { adsFovOffsetDeg: -20, sensorRangeMeters: 240 },
    weapon: {
      name: '57mm cannon',
      shortName: '57 mm Cannon',
      muzzleSpeedMps: 155,
      gravityScale: 1,
      cooldownSec: 0.85,
      directDamage: 100,
      splashDamage: 52,
      splashRadiusMeters: 4.6,
      blastRadiusMeters: 7.2,
      blastImpulse: 3600,
      pelletCount: 1,
      burstCount: 1,
      burstIntervalSec: 0,
      spreadRad: 0,
      recoilKickScale: 1,
      shellScale: 1,
      shellColor: '#ffdf88',
    },
    minigunHeatScale: 1,
  },
  brawler: {
    id: 'brawler',
    code: 'BR-01',
    name: 'WOLFHOUND',
    role: 'Brawler',
    classLabel: 'Close Combat',
    summary: 'Heavy ram prow & 4-bore flak scatter cannon built to shred targets at point-blank.',
    urls: urlsFor('brawler'),
    movement: {
      walkSpeedMps: 10.2,
      boostSpeedMps: 19.4,
      accelRate: 14.5,
      boostAccelRate: 19.0,
      turnRateRadPerSec: 6.0,
      jumpSpeedMps: 10.6,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 130, shieldSeconds: 5.5, repairScale: 1.1 },
    optics: { adsFovOffsetDeg: -16, sensorRangeMeters: 210 },
    weapon: {
      name: '4-Bore Flak',
      shortName: 'Flak Scatter',
      muzzleSpeedMps: 122,
      gravityScale: 1.05,
      cooldownSec: 0.72,
      directDamage: 44,
      splashDamage: 24,
      splashRadiusMeters: 3.0,
      blastRadiusMeters: 4.8,
      blastImpulse: 2200,
      pelletCount: 4,
      burstCount: 1,
      burstIntervalSec: 0,
      spreadRad: 0.042,
      recoilKickScale: 1.25,
      shellScale: 0.85,
      shellColor: '#ffb566',
    },
    minigunHeatScale: 0.85,
  },
  sniper: {
    id: 'sniper',
    code: 'SN-02',
    name: 'LONGBOW',
    role: 'Sniper',
    classLabel: 'Long-Range Precision',
    summary:
      'Heavy recoil rail cannon. Hold RMB to scope, scroll for 4–12× zoom and tap T to switch thermal vision.',
    urls: urlsFor('sniper'),
    movement: {
      walkSpeedMps: 8.8,
      boostSpeedMps: 16.5,
      accelRate: 11.0,
      boostAccelRate: 14.8,
      turnRateRadPerSec: 5.0,
      jumpSpeedMps: 9.8,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 85, shieldSeconds: 5, repairScale: 0.95 },
    optics: { adsFovOffsetDeg: -20, sensorRangeMeters: 750 },
    weapon: {
      name: 'EM Rail Cannon',
      shortName: 'Rail Cannon',
      muzzleSpeedMps: 280,
      gravityScale: 0.25,
      cooldownSec: 1.35,
      directDamage: 180,
      splashDamage: 30,
      splashRadiusMeters: 2.5,
      blastRadiusMeters: 4.5,
      blastImpulse: 3200,
      pelletCount: 1,
      burstCount: 1,
      burstIntervalSec: 0,
      spreadRad: 0,
      recoilKickScale: 2.4,
      shellScale: 1.2,
      shellColor: '#7af7ff',
    },
    minigunHeatScale: 1.1,
  },
  juggernaut: {
    id: 'juggernaut',
    code: 'JG-03',
    name: 'BASTION',
    role: 'Juggernaut / Tank',
    classLabel: 'Heavy Frontline',
    summary: 'Maximum reactive armor & 88 mm siege howitzer to anchor the line under heavy fire.',
    urls: urlsFor('juggernaut'),
    movement: {
      walkSpeedMps: 7.4,
      boostSpeedMps: 13.6,
      accelRate: 9.5,
      boostAccelRate: 12.0,
      turnRateRadPerSec: 4.2,
      jumpSpeedMps: 8.6,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 185, shieldSeconds: 6.5, repairScale: 1.3 },
    optics: { adsFovOffsetDeg: -18, sensorRangeMeters: 230 },
    weapon: {
      name: '88mm Howitzer',
      shortName: '88 mm Siege',
      muzzleSpeedMps: 140,
      gravityScale: 1.12,
      cooldownSec: 1.15,
      directDamage: 145,
      splashDamage: 82,
      splashRadiusMeters: 6.6,
      blastRadiusMeters: 9.8,
      blastImpulse: 4800,
      pelletCount: 1,
      burstCount: 1,
      burstIntervalSec: 0,
      spreadRad: 0,
      recoilKickScale: 1.35,
      shellScale: 1.35,
      shellColor: '#ffd170',
    },
    minigunHeatScale: 0.9,
  },
  scout: {
    id: 'scout',
    code: 'SC-04',
    name: 'SWIFT',
    role: 'Scout / Recon',
    classLabel: 'High Mobility',
    summary: 'Stripped high-speed recon runner with long-range sensors and rapid 30 mm autocannon.',
    urls: urlsFor('scout'),
    movement: {
      walkSpeedMps: 12.4,
      boostSpeedMps: 24.0,
      accelRate: 17.5,
      boostAccelRate: 22.5,
      turnRateRadPerSec: 7.4,
      jumpSpeedMps: 12.4,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 75, shieldSeconds: 5, repairScale: 1 },
    optics: { adsFovOffsetDeg: -22, sensorRangeMeters: 400 },
    weapon: {
      name: '30mm Autocannon',
      shortName: '30 mm Auto',
      muzzleSpeedMps: 178,
      gravityScale: 0.85,
      cooldownSec: 0.42,
      directDamage: 62,
      splashDamage: 28,
      splashRadiusMeters: 3.0,
      blastRadiusMeters: 4.5,
      blastImpulse: 1800,
      pelletCount: 1,
      burstCount: 1,
      burstIntervalSec: 0,
      spreadRad: 0.004,
      recoilKickScale: 0.55,
      shellScale: 0.72,
      shellColor: '#b7f5ed',
    },
    minigunHeatScale: 0.75,
  },
  striker: {
    id: 'striker',
    code: 'ST-05',
    name: 'WRAITH',
    role: 'Striker / Assassin',
    classLabel: 'Hit-and-Run',
    summary: 'Vector-thruster flanker firing a lethal 2-round pulse burst before disengaging.',
    urls: urlsFor('striker'),
    movement: {
      walkSpeedMps: 11.2,
      boostSpeedMps: 22.2,
      accelRate: 16.0,
      boostAccelRate: 21.0,
      turnRateRadPerSec: 6.8,
      jumpSpeedMps: 11.6,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 80, shieldSeconds: 5, repairScale: 1 },
    optics: { adsFovOffsetDeg: -20, sensorRangeMeters: 250 },
    weapon: {
      name: 'Twin Pulse Cannon',
      shortName: '2-Shot Burst',
      muzzleSpeedMps: 168,
      gravityScale: 0.92,
      cooldownSec: 0.98,
      directDamage: 72,
      splashDamage: 38,
      splashRadiusMeters: 3.6,
      blastRadiusMeters: 5.5,
      blastImpulse: 2400,
      pelletCount: 1,
      burstCount: 2,
      burstIntervalSec: 0.13,
      spreadRad: 0.008,
      recoilKickScale: 0.72,
      shellScale: 0.9,
      shellColor: '#ff705c',
    },
    minigunHeatScale: 0.85,
  },
  missile: {
    id: 'missile',
    code: 'MB-06',
    name: 'TEMPEST',
    role: 'Missile Boat',
    classLabel: 'Indirect Fire',
    summary: 'Dual multi-tube rocket pods lobbing 3-rocket arcing explosive salvos over cover.',
    urls: urlsFor('missile'),
    movement: {
      walkSpeedMps: 8.2,
      boostSpeedMps: 14.8,
      accelRate: 10.2,
      boostAccelRate: 13.5,
      turnRateRadPerSec: 4.8,
      jumpSpeedMps: 9.2,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 95, shieldSeconds: 5, repairScale: 1.05 },
    optics: { adsFovOffsetDeg: -19, sensorRangeMeters: 320 },
    weapon: {
      name: '3-Cell Rocket Pod',
      shortName: 'Rocket Salvo',
      muzzleSpeedMps: 86,
      gravityScale: 1.45,
      cooldownSec: 1.45,
      directDamage: 58,
      splashDamage: 48,
      splashRadiusMeters: 7.0,
      blastRadiusMeters: 8.8,
      blastImpulse: 3100,
      pelletCount: 1,
      burstCount: 3,
      burstIntervalSec: 0.11,
      spreadRad: 0.024,
      recoilKickScale: 0.52,
      shellScale: 1.25,
      shellColor: '#ff8a2a',
    },
    minigunHeatScale: 1,
  },
  skirmisher: {
    id: 'skirmisher',
    code: 'SK-07',
    name: 'VALKYRIE',
    role: 'Skirmisher',
    classLabel: 'All-Rounder',
    summary: 'Agile all-weather mid-range combat rig pairing reinforced plates with a 60 mm gun.',
    urls: urlsFor('skirmisher'),
    movement: {
      walkSpeedMps: 10.0,
      boostSpeedMps: 18.8,
      accelRate: 13.0,
      boostAccelRate: 17.5,
      turnRateRadPerSec: 5.8,
      jumpSpeedMps: 10.8,
      hoverHeight: 1.34,
    },
    defense: { maxHull: 110, shieldSeconds: 5.5, repairScale: 1.1 },
    optics: { adsFovOffsetDeg: -21, sensorRangeMeters: 280 },
    weapon: {
      name: '60mm Tactical',
      shortName: '60 mm Cannon',
      muzzleSpeedMps: 168,
      gravityScale: 0.95,
      cooldownSec: 0.76,
      directDamage: 108,
      splashDamage: 60,
      splashRadiusMeters: 5.2,
      blastRadiusMeters: 7.8,
      blastImpulse: 3800,
      pelletCount: 1,
      burstCount: 1,
      burstIntervalSec: 0,
      spreadRad: 0,
      recoilKickScale: 0.95,
      shellScale: 1.05,
      shellColor: '#ffe494',
    },
    minigunHeatScale: 0.85,
  },
};
