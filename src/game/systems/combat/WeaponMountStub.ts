import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { LIMITS } from '@/game/entities/mech/KestrelRig';
import { PLAYER_MECH_CATALOG, type PlayerWeaponSpec } from '@/game/entities/mech/PlayerMechCatalog';
import type { MechRigHandles } from '@/types/mech';
import { clamp, damp, dampAngleRadians, degToRad } from '@/utils/math';

export interface TurretAimResult {
  readonly outOfElevationLimits: boolean;
}

const tempChassisTarget = new THREE.Vector3();
const tempTurretTarget = new THREE.Vector3();
const tempMuzzleInElev = new THREE.Vector3();

/**
 * Aligns independent dorsal turret azimuth and trunnion elevation toward a converged
 * 3D world aim point, compensating for MuzzleAnchor vertical/lateral offset and ballistic arc drop.
 */
export function aimTurretAtWorldPoint(
  rig: MechRigHandles,
  worldAimPoint: THREE.Vector3,
  dt: number,
  turretTraverseSpeed = 16,
  weapon: PlayerWeaponSpec = PLAYER_MECH_CATALOG.q07.weapon,
): TurretAimResult {
  rig.chassis.updateMatrixWorld(true);
  tempChassisTarget.copy(worldAimPoint);
  rig.chassis.worldToLocal(tempChassisTarget);

  const dxYaw = tempChassisTarget.x - rig.turretPivot.position.x;
  const dzYaw = tempChassisTarget.z - rig.turretPivot.position.z;
  const horizYawDist = Math.max(0.5, Math.hypot(dxYaw, dzYaw));

  // Resolve muzzle local offset inside BarrelElevationPivot (e.g. a raised bore).
  const recoilOffset =
    rig.muzzleAnchor.parent === rig.barrelElevationPivot ? null : rig.muzzleAnchor.parent?.position;
  tempMuzzleInElev.copy(rig.muzzleAnchor.position);
  if (recoilOffset) {
    tempMuzzleInElev.x += recoilOffset.x;
    tempMuzzleInElev.y += recoilOffset.y;
  }

  const lateralMuzzleOffset = rig.barrelElevationPivot.position.x + tempMuzzleInElev.x;
  const yawComp =
    Math.abs(lateralMuzzleOffset) > 1e-4
      ? Math.asin(clamp(lateralMuzzleOffset / horizYawDist, -0.7, 0.7))
      : 0;
  const targetYaw = Math.atan2(-dxYaw, -dzYaw) + yawComp;

  rig.turretPivot.rotation.y = dampAngleRadians(
    rig.turretPivot.rotation.y,
    targetYaw,
    turretTraverseSpeed,
    dt,
  );
  rig.turretPivot.updateMatrixWorld(true);

  tempTurretTarget.copy(worldAimPoint);
  rig.turretPivot.worldToLocal(tempTurretTarget);

  const ex = tempTurretTarget.x - rig.barrelElevationPivot.position.x;
  const ey = tempTurretTarget.y - rig.barrelElevationPivot.position.y;
  const ez = tempTurretTarget.z - rig.barrelElevationPivot.position.z;
  const fwdHoriz = Math.max(0.5, Math.hypot(ex, ez));

  // Add slight ballistic gravity compensation beyond ~18m so long shots land at crosshair center.
  const targetDist = Math.hypot(ex, ey, ez);
  const muzzleReach = -tempMuzzleInElev.z - (recoilOffset?.z ?? 0) + 0.15;
  const flightTimeSec = Math.max(0, (targetDist - muzzleReach) / weapon.muzzleSpeedMps);
  const gravityCompMeters =
    targetDist > 18
      ? 0.5 *
        Math.abs(ENGINE_CONFIG.gravity.y) *
        weapon.gravityScale *
        flightTimeSec *
        flightTimeSec
      : 0;
  const compensatedY = ey + gravityCompMeters;

  const totalDist = Math.max(1.0, Math.hypot(compensatedY, fwdHoriz));
  const verticalMuzzleOffset = tempMuzzleInElev.y;
  const rawPitchRad =
    Math.atan2(compensatedY, fwdHoriz) -
    Math.asin(clamp(verticalMuzzleOffset / totalDist, -0.7, 0.7));

  const minPitchRad = degToRad(LIMITS.elevation[0]);
  const maxPitchRad = degToRad(LIMITS.elevation[1]);
  const clampedPitchRad = clamp(rawPitchRad, minPitchRad, maxPitchRad);
  const outOfElevationLimits =
    rawPitchRad < minPitchRad - 0.004 || rawPitchRad > maxPitchRad + 0.004;

  rig.barrelElevationPivot.rotation.x = damp(
    rig.barrelElevationPivot.rotation.x,
    clampedPitchRad,
    turretTraverseSpeed,
    dt,
  );

  return { outOfElevationLimits };
}
