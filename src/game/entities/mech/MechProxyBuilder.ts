import * as THREE from 'three';
import { bindMechRigHandles, MECH_RIG_NODE_NAMES } from '@/game/entities/mech/MechRigContract';
import { LEG_IDS, type LegId, type MechRigHandles } from '@/types/mech';

interface LegMountSpec {
  readonly mountPos: [number, number, number];
  readonly hipYawRad: number;
}

const LEG_MOUNT_SPECS: Record<LegId, LegMountSpec> = {
  FL: { mountPos: [-0.85, 0.05, -0.82], hipYawRad: Math.PI * 0.25 },
  FR: { mountPos: [0.85, 0.05, -0.82], hipYawRad: -Math.PI * 0.25 },
  RL: { mountPos: [-0.88, 0.05, 0.88], hipYawRad: Math.PI * 0.72 },
  RR: { mountPos: [0.88, 0.05, 0.88], hipYawRad: -Math.PI * 0.72 },
};

function enableShadows(object: THREE.Object3D): void {
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/**
 * Builds an asset-independent procedural quadrupedal mech proxy adhering to MechRigContract.
 * Forward faces -Z, up is +Y, 1 unit = 1 meter.
 */
export function buildMechProxyRig(): MechRigHandles {
  const root = new THREE.Group();
  root.name = 'PlayerMechProxyRoot';

  // Neutral military-industrial PBR materials (easily swappable later).
  const armorMat = new THREE.MeshStandardMaterial({
    color: '#636863',
    roughness: 0.62,
    metalness: 0.32,
  });
  const chassisDarkMat = new THREE.MeshStandardMaterial({
    color: '#2c312e',
    roughness: 0.55,
    metalness: 0.65,
  });
  const jointMat = new THREE.MeshStandardMaterial({
    color: '#464a46',
    roughness: 0.48,
    metalness: 0.72,
  });
  const opticalMat = new THREE.MeshStandardMaterial({
    color: '#d4942a',
    emissive: '#a66510',
    emissiveIntensity: 0.65,
    roughness: 0.25,
    metalness: 0.2,
  });

  // Central mechanical chassis
  const chassis = new THREE.Group();
  chassis.name = MECH_RIG_NODE_NAMES.chassis;
  chassis.position.set(0, 1.48, 0);
  root.add(chassis);

  const hullLower = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.52, 2.35), chassisDarkMat);
  hullLower.position.set(0, 0, 0);
  chassis.add(hullLower);

  const hullUpper = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.34, 1.9), armorMat);
  hullUpper.position.set(0, 0.34, 0.05);
  chassis.add(hullUpper);

  // Forward cockpit canopy / optical visor bar (-Z is forward)
  const visorBlock = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.16, 0.28), opticalMat);
  visorBlock.position.set(0, 0.22, -1.08);
  chassis.add(visorBlock);

  // Rear thruster / power-pack proxy block
  const powerPack = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.42, 0.55), jointMat);
  powerPack.position.set(0, 0.18, 1.18);
  chassis.add(powerPack);

  // Independently rotating weapon turret pivot
  const turretPivot = new THREE.Group();
  turretPivot.name = MECH_RIG_NODE_NAMES.turretPivot;
  turretPivot.position.set(0, 0.54, 0.08);
  chassis.add(turretPivot);

  const turretRing = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, 0.16, 12), jointMat);
  turretPivot.add(turretRing);

  const turretHousing = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.36, 1.15), armorMat);
  turretHousing.position.set(0, 0.24, 0.05);
  turretPivot.add(turretHousing);

  // Barrel elevation pivot
  const barrelElevationPivot = new THREE.Group();
  barrelElevationPivot.name = MECH_RIG_NODE_NAMES.barrelElevationPivot;
  barrelElevationPivot.position.set(0, 0.26, -0.45);
  turretPivot.add(barrelElevationPivot);

  const barrelProxy = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, 2.1, 10), jointMat);
  barrelProxy.rotation.x = Math.PI * 0.5;
  barrelProxy.position.set(0, 0, -1.05);
  barrelElevationPivot.add(barrelProxy);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = MECH_RIG_NODE_NAMES.muzzleAnchor;
  muzzleAnchor.position.set(0, 0, -2.12);
  barrelElevationPivot.add(muzzleAnchor);

  const cameraAnchor = new THREE.Object3D();
  cameraAnchor.name = MECH_RIG_NODE_NAMES.cameraAnchor;
  cameraAnchor.position.set(0, 0.85, 0.15);
  chassis.add(cameraAnchor);

  // Four articulated leg structures with clearly separated Hip, Knee, and Foot pivots.
  const hipGeo = new THREE.SphereGeometry(0.18, 10, 8);
  const femurGeo = new THREE.BoxGeometry(0.22, 0.2, 0.98);
  const kneeGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.26, 10);
  kneeGeo.rotateZ(Math.PI * 0.5);
  const tibiaGeo = new THREE.BoxGeometry(0.18, 1.18, 0.2);
  const footGeo = new THREE.BoxGeometry(0.36, 0.16, 0.52);

  for (const legId of LEG_IDS) {
    const spec = LEG_MOUNT_SPECS[legId];

    const legRoot = new THREE.Group();
    legRoot.name = MECH_RIG_NODE_NAMES.legRoot(legId);
    legRoot.position.set(spec.mountPos[0], spec.mountPos[1], spec.mountPos[2]);
    legRoot.rotation.y = spec.hipYawRad;
    chassis.add(legRoot);

    const hip = new THREE.Group();
    hip.name = MECH_RIG_NODE_NAMES.legHip(legId);
    legRoot.add(hip);

    const hipJointMesh = new THREE.Mesh(hipGeo, jointMat);
    hip.add(hipJointMesh);

    const femurMesh = new THREE.Mesh(femurGeo, armorMat);
    femurMesh.position.set(0, 0.12, -0.49);
    femurMesh.rotation.x = 0.24;
    hip.add(femurMesh);

    const knee = new THREE.Group();
    knee.name = MECH_RIG_NODE_NAMES.legKnee(legId);
    knee.position.set(0, 0.24, -0.96);
    hip.add(knee);

    const kneeJointMesh = new THREE.Mesh(kneeGeo, jointMat);
    knee.add(kneeJointMesh);

    const tibiaMesh = new THREE.Mesh(tibiaGeo, chassisDarkMat);
    tibiaMesh.position.set(0, -0.58, -0.14);
    tibiaMesh.rotation.x = 0.24;
    knee.add(tibiaMesh);

    const foot = new THREE.Group();
    foot.name = MECH_RIG_NODE_NAMES.legFoot(legId);
    foot.position.set(0, -1.18, -0.28);
    knee.add(foot);

    const footMesh = new THREE.Mesh(footGeo, jointMat);
    footMesh.position.set(0, 0.06, -0.04);
    foot.add(footMesh);
  }

  enableShadows(root);
  return bindMechRigHandles(root);
}
