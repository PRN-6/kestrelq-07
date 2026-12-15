import * as THREE from 'three';
import { clamp, degToRad, radToDeg, wrapAngleRadians } from '@/utils/math';

export interface LegionLegLinkage {
  readonly id: string;
  readonly root: THREE.Object3D;
  readonly hip: THREE.Object3D;
  readonly knee: THREE.Object3D;
  readonly foot: THREE.Object3D;
  readonly shoe: THREE.Object3D;
  readonly sleeve: THREE.Object3D | null;
  readonly rod: THREE.Object3D | null;
  readonly restYaw: number;
  readonly restFoot: THREE.Vector3;
  readonly restSoleLocal: THREE.Vector3;
  readonly soleOffset: number;
  readonly origin: THREE.Vector3;
  readonly a: number;
  readonly b: number;
  readonly start: number;
  readonly bend: number;
  readonly gaitGroup: 0 | 1;
}

export interface LegionFootTarget {
  readonly soleWorldPos: THREE.Vector3;
  readonly worldNormal: THREE.Vector3;
  readonly swingToePitchDeg?: number;
}

export interface LegionLocomotionPose {
  readonly chassisHeightOffset: number;
  readonly chassisPitchDeg: number;
  readonly chassisRollDeg: number;
  readonly feet: ReadonlyMap<string, LegionFootTarget>;
}

/** A dead machine: joint stops no longer hold, so poses go far past a gait. */
export interface LegionWreckPose {
  /** Chassis height above the root. */
  readonly height: number;
  readonly pitch: number;
  readonly roll: number;
  readonly turretYaw: number;
  readonly turretPitch: number;
  readonly feet: ReadonlyMap<string, LegionFootTarget>;
  /** Loose [hip, knee] angles for machines that end up lying down. */
  readonly limp?: ReadonlyMap<string, readonly number[]>;
}

const LEGION_LIMITS = {
  height: [-0.28, 0.3],
  pitch: [-12, 12],
  roll: [-12, 12],
  traverse: [-180, 180],
  elevation: [-10, 28],
  swing: [-24, 24],
  lift: [-26, 26],
  knee: [-34, 34],
  ankle: [-16, 16],
  bank: [-14, 14],
} as const;

type JointStops = Record<'swing' | 'lift' | 'knee', readonly [number, number]>;
const WRECK_STOPS: JointStops = { swing: [-50, 50], lift: [-88, 88], knee: [-125, 125] };

const FORWARD = new THREE.Vector3(0, 0, -1);
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);

const tempAxis = new THREE.Vector3();
const tempOffset = new THREE.Vector3();
const tempInvChassis = new THREE.Quaternion();
const tempOffsetQuat = new THREE.Quaternion();
const tempRootInvQuat = new THREE.Quaternion();
const tempSoleLocal = new THREE.Vector3();
const tempNormalLocal = new THREE.Vector3();
const tempFootYawInv = new THREE.Quaternion();
const tempAnkleTarget = new THREE.Vector3();
const tempFootBox = new THREE.Box3();
const tempFootWorld = new THREE.Vector3();
const tempContactWorld = new THREE.Vector3();

function facePin(pivot: THREE.Object3D, target: THREE.Object3D): void {
  target.getWorldPosition(tempAxis);
  pivot.parent!.worldToLocal(tempAxis);
  const delta = tempAxis.sub(pivot.position);
  if (delta.lengthSq() > 1e-8) {
    pivot.quaternion.setFromUnitVectors(FORWARD, delta.normalize());
  }
}

/**
 * Universal articulated rig controller for all 7 Legion enemy classes (2, 4, 6, and 8 legs).
 * Handles dynamic leg discovery, 2-bone analytical IK, ground-normal alignment, and turret/piston updates.
 */
export class LegionRig {
  readonly root: THREE.Group;
  readonly chassis: THREE.Object3D;
  readonly turretYaw: THREE.Object3D | null;
  readonly turretPitch: THREE.Object3D | null;
  readonly muzzleAnchor: THREE.Object3D | null;
  readonly links: LegionLegLinkage[];
  readonly meshes: THREE.Mesh[] = [];
  readonly triangles: number;
  readonly restChassisHeight: number;

  constructor(root: THREE.Group) {
    this.root = root;
    const chassis = root.getObjectByName('Chassis');
    if (!chassis) {
      throw new Error('Legion GLB missing required "Chassis" node');
    }
    this.chassis = chassis;
    this.restChassisHeight = chassis.position.y;
    this.turretYaw = root.getObjectByName('Turret_Yaw') ?? null;
    this.turretPitch = root.getObjectByName('Turret_Pitch') ?? null;
    this.muzzleAnchor = root.getObjectByName('Muzzle_Anchor') ?? null;

    root.updateMatrixWorld(true);

    const discovered: Omit<LegionLegLinkage, 'gaitGroup'>[] = [];
    for (const child of chassis.children) {
      const match = /^Leg_([A-Z0-9]+)_Root$/.exec(child.name);
      if (!match) {
        continue;
      }
      const id = match[1]!;
      const prefix = `Leg_${id}_`;
      const hip = child.getObjectByName(`${prefix}Hip`);
      const knee = hip?.getObjectByName(`${prefix}Knee`);
      const foot = knee?.getObjectByName(`${prefix}Foot`);
      if (!hip || !knee || !foot) {
        throw new Error(`Legion leg "${id}" incomplete hierarchy`);
      }

      const shoe = foot.getObjectByName(`${prefix}Shoe`) ?? foot;
      const sleeve = hip.getObjectByName(`${prefix}Sleeve`) ?? null;
      const rod = knee.getObjectByName(`${prefix}Rod`) ?? null;

      const upper = knee.position;
      const lower = foot.position;
      const direction = FORWARD.clone().applyQuaternion(child.quaternion);
      const restYaw = Math.atan2(-direction.x, -direction.z);
      const origin = child.position.clone();
      const restFoot = upper
        .clone()
        .add(lower)
        .applyQuaternion(child.quaternion)
        .add(origin)
        .add(chassis.position);

      foot.getWorldPosition(tempFootWorld);
      const contactNode = foot.getObjectByName(`${prefix}Contact`);
      let soleOffset: number;
      if (contactNode) {
        contactNode.getWorldPosition(tempContactWorld);
        soleOffset = tempFootWorld.y - tempContactWorld.y;
      } else {
        tempFootBox.setFromObject(shoe, true);
        soleOffset = Number.isFinite(tempFootBox.min.y)
          ? tempFootWorld.y - tempFootBox.min.y
          : 0.14;
      }

      discovered.push({
        id,
        root: child,
        hip,
        knee,
        foot,
        shoe,
        sleeve,
        rod,
        restYaw,
        restFoot,
        restSoleLocal: new THREE.Vector3(restFoot.x, restFoot.y - soleOffset, restFoot.z),
        soleOffset,
        origin,
        a: upper.length(),
        b: lower.length(),
        start: Math.atan2(upper.y, -upper.z),
        bend: Math.atan2(lower.y, -lower.z) - Math.atan2(upper.y, -upper.z),
      });
    }

    if (discovered.length === 0) {
      throw new Error('Legion GLB contains no articulated Leg_*_Root nodes');
    }

    // Assign alternating tripod/tetrapod/biped gait groups per left/right flank sorted front-to-back.
    const leftSide = discovered
      .filter((l) => l.restSoleLocal.x < 0)
      .sort((a, b) => a.restSoleLocal.z - b.restSoleLocal.z);
    const rightSide = discovered
      .filter((l) => l.restSoleLocal.x >= 0)
      .sort((a, b) => a.restSoleLocal.z - b.restSoleLocal.z);

    const groupMap = new Map<string, 0 | 1>();
    leftSide.forEach((leg, idx) => groupMap.set(leg.id, (idx % 2) as 0 | 1));
    rightSide.forEach((leg, idx) => groupMap.set(leg.id, ((idx + 1) % 2) as 0 | 1));

    this.links = discovered.map((leg) => ({
      ...leg,
      gaitGroup: groupMap.get(leg.id) ?? 0,
    }));

    let tris = 0;
    // Armour, pipes and other accessories never move relative to their
    // joint. Cache their local matrices, retaining the animated parent chain.
    const moving = new Set([root, chassis, this.turretYaw, this.turretPitch]);
    for (const link of this.links) {
      for (const pivot of [link.root, link.hip, link.knee, link.foot, link.sleeve, link.rod])
        if (pivot) moving.add(pivot);
    }
    root.traverse((obj) => {
      if (!moving.has(obj)) obj.matrixAutoUpdate = false;
      if (obj instanceof THREE.Mesh) {
        const mesh = obj as THREE.Mesh;
        this.meshes.push(mesh);
        tris += (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
        mesh.castShadow = !/Cylinder|Piston/.test(mesh.name);
        mesh.receiveShadow = true;
      }
    });
    this.triangles = Math.round(tris);
  }

  setTurret(yawDeg: number, pitchDeg: number): void {
    if (this.turretYaw) {
      this.turretYaw.rotation.y = degToRad(
        clamp(yawDeg, LEGION_LIMITS.traverse[0], LEGION_LIMITS.traverse[1]),
      );
    }
    if (this.turretPitch) {
      this.turretPitch.rotation.x = degToRad(
        clamp(pitchDeg, LEGION_LIMITS.elevation[0], LEGION_LIMITS.elevation[1]),
      );
    }
  }

  applyNeutral(heightOffset = 0, pitchDeg = 0, rollDeg = 0): void {
    this.chassis.position.y =
      this.restChassisHeight +
      clamp(heightOffset, LEGION_LIMITS.height[0], LEGION_LIMITS.height[1]);
    this.chassis.rotation.set(
      degToRad(clamp(pitchDeg, LEGION_LIMITS.pitch[0], LEGION_LIMITS.pitch[1])),
      0,
      degToRad(clamp(rollDeg, LEGION_LIMITS.roll[0], LEGION_LIMITS.roll[1])),
    );
    tempInvChassis.copy(this.chassis.quaternion).invert();

    for (const link of this.links) {
      this.solveLeg(link, link.restFoot, 0, 0);
    }
    this.root.updateMatrixWorld(true);
  }

  applyLocomotion(pose: LegionLocomotionPose): void {
    this.chassis.position.y =
      this.restChassisHeight +
      clamp(pose.chassisHeightOffset, LEGION_LIMITS.height[0], LEGION_LIMITS.height[1]);
    this.chassis.rotation.set(
      degToRad(clamp(pose.chassisPitchDeg, LEGION_LIMITS.pitch[0], LEGION_LIMITS.pitch[1])),
      0,
      degToRad(clamp(pose.chassisRollDeg, LEGION_LIMITS.roll[0], LEGION_LIMITS.roll[1])),
    );
    tempInvChassis.copy(this.chassis.quaternion).invert();
    this.root.getWorldQuaternion(tempRootInvQuat).invert();

    for (const link of this.links) {
      const target = pose.feet.get(link.id);
      if (!target) {
        this.solveLeg(link, link.restFoot, 0, 0);
        continue;
      }

      tempSoleLocal.copy(target.soleWorldPos);
      this.root.worldToLocal(tempSoleLocal);

      tempNormalLocal.copy(target.worldNormal).applyQuaternion(tempRootInvQuat).normalize();
      if (tempNormalLocal.y < 0.25) {
        tempNormalLocal.set(0, 1, 0);
      }

      tempAnkleTarget.copy(tempSoleLocal).addScaledVector(tempNormalLocal, link.soleOffset);

      tempFootYawInv.setFromAxisAngle(UP, -link.restYaw);
      const footNormal = tempNormalLocal.clone().applyQuaternion(tempFootYawInv);
      const slopePitchDeg = radToDeg(Math.atan2(footNormal.z, footNormal.y));
      const slopeRollDeg = radToDeg(Math.atan2(-footNormal.x, footNormal.y));

      const ankleDeg = clamp(
        slopePitchDeg + (target.swingToePitchDeg ?? 0),
        LEGION_LIMITS.ankle[0],
        LEGION_LIMITS.ankle[1],
      );
      const bankDeg = clamp(slopeRollDeg, LEGION_LIMITS.bank[0], LEGION_LIMITS.bank[1]);

      this.solveLeg(link, tempAnkleTarget, ankleDeg, bankDeg);
    }

    // Joint queries update their own ancestor chains. The normal render
    // pass propagates the finished pose to visible accessories once.
  }

  applyWreck(pose: LegionWreckPose): void {
    this.chassis.position.y = pose.height;
    this.chassis.rotation.set(pose.pitch, 0, pose.roll);
    if (this.turretYaw) this.turretYaw.rotation.y = pose.turretYaw;
    if (this.turretPitch) this.turretPitch.rotation.x = pose.turretPitch;
    this.root.updateMatrixWorld(true);
    tempInvChassis.copy(this.chassis.quaternion).invert();

    for (const link of this.links) {
      const limp = pose.limp?.get(link.id);
      if (limp) {
        link.root.rotation.set(0, link.restYaw, 0);
        link.hip.rotation.x = limp[0] ?? 0;
        link.knee.rotation.x = limp[1] ?? 0;
        link.foot.rotation.set(-0.35, 0, 0);
        continue;
      }
      const target = pose.feet.get(link.id);
      if (!target) continue;
      tempSoleLocal.copy(target.soleWorldPos);
      this.root.worldToLocal(tempSoleLocal);
      tempAnkleTarget.copy(tempSoleLocal);
      tempAnkleTarget.y += link.soleOffset;
      this.solveLeg(link, tempAnkleTarget, target.swingToePitchDeg ?? 0, 0, WRECK_STOPS);
    }
    this.root.updateMatrixWorld(true);
  }

  private solveLeg(
    link: LegionLegLinkage,
    localAnkleTarget: THREE.Vector3,
    ankleDeg: number,
    bankDeg: number,
    stops: JointStops = LEGION_LIMITS,
  ): void {
    const {
      root: legRoot,
      hip,
      knee,
      foot,
      sleeve,
      rod,
      origin,
      restYaw,
      a,
      b,
      start,
      bend,
    } = link;

    tempOffset
      .copy(localAnkleTarget)
      .sub(this.chassis.position)
      .applyQuaternion(tempInvChassis)
      .sub(origin);

    const minReach = Math.abs(a - b) + 0.06;
    const maxReach = a + b - 0.025;
    const rawLen = tempOffset.length();
    if (rawLen > maxReach && rawLen > 1e-5) {
      tempOffset.multiplyScalar(maxReach / rawLen);
    } else if (rawLen < minReach && rawLen > 1e-5) {
      tempOffset.multiplyScalar(minReach / rawLen);
    }

    const planar = Math.hypot(tempOffset.x, tempOffset.z);
    const yaw = Math.atan2(-tempOffset.x, -tempOffset.z);
    const cosKnee = clamp((tempOffset.lengthSq() - a * a - b * b) / (2 * a * b), -0.999, 0.999);
    const kneeAngle = -Math.acos(cosKnee);
    const hipAngle =
      Math.atan2(tempOffset.y, Math.max(0.05, planar)) -
      Math.atan2(b * Math.sin(kneeAngle), a + b * Math.cos(kneeAngle));

    const swingDeg = clamp(
      radToDeg(wrapAngleRadians(yaw - restYaw)),
      stops.swing[0],
      stops.swing[1],
    );
    const liftDeg = clamp(
      radToDeg(wrapAngleRadians(hipAngle - start)),
      stops.lift[0],
      stops.lift[1],
    );
    const kneeDeg = clamp(
      radToDeg(wrapAngleRadians(kneeAngle - bend)),
      stops.knee[0],
      stops.knee[1],
    );

    legRoot.rotation.set(0, restYaw + degToRad(swingDeg), 0);
    hip.rotation.x = degToRad(liftDeg);
    knee.rotation.x = degToRad(kneeDeg);

    foot.quaternion
      .copy(knee.quaternion)
      .invert()
      .multiply(tempOffsetQuat.copy(hip.quaternion).invert())
      .multiply(tempOffsetQuat.copy(legRoot.quaternion).invert())
      .multiply(tempInvChassis)
      .multiply(tempOffsetQuat.setFromAxisAngle(UP, legRoot.rotation.y))
      .multiply(tempOffsetQuat.setFromAxisAngle(RIGHT, degToRad(ankleDeg)));
    foot.rotateZ(degToRad(bankDeg));
    foot.rotation.x = clamp(foot.rotation.x, -degToRad(55), degToRad(55));

    if (sleeve && rod) {
      facePin(sleeve, rod);
      facePin(rod, sleeve);
    }
  }
}
