import type * as THREE from 'three';
import {
  LEG_IDS,
  type LegId,
  type LegPivotHandles,
  type MechRigHandles,
  type MechRigValidationResult,
} from '@/types/mech';

export const MECH_RIG_NODE_NAMES = {
  chassis: 'Chassis',
  turretPivot: 'TurretPivot',
  barrelElevationPivot: 'BarrelElevationPivot',
  muzzleAnchor: 'MuzzleAnchor',
  cameraAnchor: 'CameraAnchor',
  legRoot: (id: LegId): string => `Leg_${id}_Root`,
  legHip: (id: LegId): string => `Leg_${id}_Hip`,
  legKnee: (id: LegId): string => `Leg_${id}_Knee`,
  legFoot: (id: LegId): string => `Leg_${id}_Foot`,
} as const;

// GLTFLoader imports Blender empties as Object3D. Bind the actual pivot.
function findPivot(root: THREE.Object3D, name: string) {
  return root.getObjectByName(name);
}

export function validateMechRigHierarchy(root: THREE.Object3D): MechRigValidationResult {
  const missingNodes: string[] = [];

  const requiredTop = [
    MECH_RIG_NODE_NAMES.chassis,
    MECH_RIG_NODE_NAMES.turretPivot,
    MECH_RIG_NODE_NAMES.barrelElevationPivot,
    MECH_RIG_NODE_NAMES.muzzleAnchor,
    MECH_RIG_NODE_NAMES.cameraAnchor,
  ];

  for (const name of requiredTop) {
    if (!root.getObjectByName(name)) {
      missingNodes.push(name);
    }
  }

  for (const legId of LEG_IDS) {
    const legNodes = [
      MECH_RIG_NODE_NAMES.legRoot(legId),
      MECH_RIG_NODE_NAMES.legHip(legId),
      MECH_RIG_NODE_NAMES.legKnee(legId),
      MECH_RIG_NODE_NAMES.legFoot(legId),
    ];
    for (const name of legNodes) {
      if (!root.getObjectByName(name)) {
        missingNodes.push(name);
      }
    }
  }

  const invalidNodes: string[] = [];
  function check(parent: string, child: string) {
    const node = root.getObjectByName(child);
    if (node && !root.getObjectByName(parent)?.getObjectById(node.id)) invalidNodes.push(child);
    if (root.getObjectsByProperty('name', child).length > 1) invalidNodes.push(child);
  }
  check('Chassis', 'TurretPivot');
  check('Chassis', 'CameraAnchor');
  check('TurretPivot', 'BarrelElevationPivot');
  check('BarrelElevationPivot', 'MuzzleAnchor');
  for (const id of LEG_IDS) {
    const base = `Leg_${id}_`;
    check('Chassis', base + 'Root');
    check(base + 'Root', base + 'Hip');
    check(base + 'Hip', base + 'Knee');
    check(base + 'Knee', base + 'Foot');
  }
  return { valid: !missingNodes.length && !invalidNodes.length, missingNodes, invalidNodes };
}

/**
 * Binds an asset-independent MechRigHandles contract to either the procedural proxy
 * or a Blender-exported GLB hierarchy.
 */
export function bindMechRigHandles(root: THREE.Group): MechRigHandles {
  const validation = validateMechRigHierarchy(root);
  if (!validation.valid) {
    throw new Error(
      `Mech rig missing required hierarchy nodes: ${validation.missingNodes.join(', ')}. Invalid parents or duplicates: ${validation.invalidNodes.join(', ')}`,
    );
  }

  const chassis = findPivot(root, MECH_RIG_NODE_NAMES.chassis)!;
  const turretPivot = findPivot(root, MECH_RIG_NODE_NAMES.turretPivot)!;
  const barrelElevationPivot = findPivot(root, MECH_RIG_NODE_NAMES.barrelElevationPivot)!;
  const muzzleAnchor = root.getObjectByName(MECH_RIG_NODE_NAMES.muzzleAnchor)!;
  const cameraAnchor = root.getObjectByName(MECH_RIG_NODE_NAMES.cameraAnchor)!;

  const legs = {} as Record<LegId, LegPivotHandles>;
  for (const legId of LEG_IDS) {
    const legRoot = findPivot(root, MECH_RIG_NODE_NAMES.legRoot(legId))!;
    const hip = findPivot(root, MECH_RIG_NODE_NAMES.legHip(legId))!;
    const knee = findPivot(root, MECH_RIG_NODE_NAMES.legKnee(legId))!;
    const foot = findPivot(root, MECH_RIG_NODE_NAMES.legFoot(legId))!;

    legs[legId] = {
      id: legId,
      root: legRoot,
      hip,
      knee,
      foot,
      footRestLocalPosition: foot.position.clone(),
    };
  }

  return {
    root,
    chassis,
    turretPivot,
    barrelElevationPivot,
    muzzleAnchor,
    cameraAnchor,
    legs,
  };
}
