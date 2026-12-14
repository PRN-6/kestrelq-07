import type * as THREE from 'three';
import { LEG_IDS, type LegId, type MechRigHandles } from '@/types/mech';
import { damp } from '@/utils/math';

export interface LegGroundTarget {
  readonly legId: LegId;
  readonly worldTarget: THREE.Vector3;
  readonly planted: boolean;
}

export interface ProceduralLocomotionSolver {
  update(rig: MechRigHandles, planarSpeedMps: number, grounded: boolean, dt: number): void;
}

/**
 * Lightweight Phase 01 visual suspension & stance hook.
 * Phase 02 will replace this with full two-bone / FABRIK quadrupedal terrain IK.
 */
export function updateProxyLegIdleStance(
  rig: MechRigHandles,
  planarSpeedMps: number,
  grounded: boolean,
  dt: number,
): void {
  const targetChassisPitch = grounded ? Math.min(0.06, planarSpeedMps * 0.0028) : -0.05;
  rig.chassis.rotation.x = damp(rig.chassis.rotation.x, -targetChassisPitch, 10, dt);

  const airborneTuck = grounded ? 0 : 0.22;
  for (const legId of LEG_IDS) {
    const leg = rig.legs[legId];
    leg.hip.rotation.x = damp(leg.hip.rotation.x, airborneTuck, 12, dt);
    leg.knee.rotation.x = damp(leg.knee.rotation.x, -airborneTuck * 1.3, 12, dt);
  }
}
