import type * as THREE from 'three';

export type LegId = 'FL' | 'FR' | 'RL' | 'RR';

export const LEG_IDS: readonly LegId[] = ['FL', 'FR', 'RL', 'RR'] as const;

export const PLAYER_MECH_IDS = [
  'q07',
  'brawler',
  'sniper',
  'juggernaut',
  'scout',
  'striker',
  'missile',
  'skirmisher',
] as const;

export type PlayerMechId = (typeof PLAYER_MECH_IDS)[number];

export function resolvePlayerMechId(raw: string | null | undefined): PlayerMechId {
  return PLAYER_MECH_IDS.find((id) => id === raw) ?? 'q07';
}

export interface LegPivotHandles {
  readonly id: LegId;
  readonly root: THREE.Object3D;
  readonly hip: THREE.Object3D;
  readonly knee: THREE.Object3D;
  readonly foot: THREE.Object3D;
  readonly footRestLocalPosition: THREE.Vector3;
}

export interface MechRigHandles {
  readonly root: THREE.Group;
  readonly chassis: THREE.Object3D;
  readonly turretPivot: THREE.Object3D;
  readonly barrelElevationPivot: THREE.Object3D;
  readonly muzzleAnchor: THREE.Object3D;
  readonly cameraAnchor: THREE.Object3D;
  readonly legs: Record<LegId, LegPivotHandles>;
}

export interface MechRigValidationResult {
  readonly valid: boolean;
  readonly missingNodes: readonly string[];
  readonly invalidNodes: readonly string[];
}
