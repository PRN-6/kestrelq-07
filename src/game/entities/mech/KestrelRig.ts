import * as THREE from 'three';
import { LEG_IDS, type LegId, type MechRigHandles } from '@/types/mech';
import { bindMechRigHandles } from './MechRigContract';
import { clamp, degToRad, radToDeg, wrapAngleRadians } from '@/utils/math';
import type { AssetManager } from '@/game/core/AssetManager';
import { MinigunRig } from './MinigunRig';

export const KESTREL_URLS = ['', '-lod1', '-lod2'].map(
  (suffix) => '/assets/models/mech/q07/player-mech' + suffix + '.glb',
);
export const M1A4_URLS = ['', '-lod1', '-lod2'].map(
  (suffix) => '/assets/models/mech/player-mech' + suffix + '.glb',
);
// Select the rig before loading so only one set of LODs occupies GPU memory.
export const isKestrel = new URLSearchParams(globalThis.location?.search).get('mech') === 'q07';
export const unitName = isKestrel ? 'Q-07 Kestrel' : 'M1A4 Juggernaut';
export const LIMITS = {
  height: [-0.28, 0.32],
  pitch: [-4, 4],
  roll: [-4, 4],
  traverse: [-180, 180],
  elevation: [-9, 18],
  recoil: [0, 0.18],
  swing: [-16, 16],
  lift: [-18, 17],
  knee: [-25, 23],
  ankle: [-12, 12],
  bank: [-10, 10],
} as const;
export type Joint = keyof typeof LIMITS;
export type LegControl = Pick<Record<Joint, number>, 'swing' | 'lift' | 'knee' | 'ankle' | 'bank'>;
export type RigPose = Omit<Record<Joint, number>, keyof LegControl> & {
  legs: Record<LegId, LegControl>;
};
export const POSES = ['Neutral', 'Lowered', 'Raised', 'Forward step', 'Side step'] as const;

export interface WorldFootTarget {
  readonly soleWorldPos: THREE.Vector3;
  readonly worldNormal: THREE.Vector3;
  readonly yawOffsetRad?: number;
  readonly swingToePitchDeg?: number;
}

export interface LocomotionPoseInput {
  readonly chassisHeightOffset: number;
  readonly chassisPitchDeg: number;
  readonly chassisRollDeg: number;
  readonly feet: Record<LegId, WorldFootTarget>;
}

export function poseFor(name: (typeof POSES)[number] = 'Neutral'): RigPose {
  const zero = (): LegControl => ({ swing: 0, lift: 0, knee: 0, ankle: 0, bank: 0 });
  const pose: RigPose = {
    height: 0,
    pitch: 0,
    roll: 0,
    traverse: 0,
    elevation: 0,
    recoil: 0,
    legs: { FL: zero(), FR: zero(), RL: zero(), RR: zero() },
  };
  if (name === 'Lowered')
    Object.assign(pose, { height: -0.26, pitch: -2, traverse: 12, elevation: 3 });
  if (name === 'Raised') pose.height = 0.31;
  if (name === 'Forward step')
    Object.assign(pose.legs.FL, { swing: -12, lift: 4, knee: 4, ankle: -5 });
  if (name === 'Side step') Object.assign(pose.legs.FR, { swing: -11, lift: 5, knee: 2, bank: 5 });
  return pose;
}

function limit(key: Joint, value: number) {
  return clamp(Number.isFinite(value) ? value : 0, LIMITS[key][0], LIMITS[key][1]);
}

function requireChild(parent: THREE.Object3D, name: string) {
  const node = parent.getObjectByName(name);
  if (!node) throw new Error('Missing ' + name + ' under ' + parent.name);
  return node;
}

const forward = new THREE.Vector3(0, 0, -1);
const axis = new THREE.Vector3();
const offset = new THREE.Vector3();
const inverse = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3(1, 0, 0);
const offsetQuat = new THREE.Quaternion();
const rootInvQuat = new THREE.Quaternion();
const tempSoleLocal = new THREE.Vector3();
const tempNormalLocal = new THREE.Vector3();
const tempFootYawInv = new THREE.Quaternion();
const tempAnkleTarget = new THREE.Vector3();
const tempFootBox = new THREE.Box3();
const tempFootWorld = new THREE.Vector3();
const tempContactWorld = new THREE.Vector3();

function facePin(pivot: THREE.Object3D, target: THREE.Object3D) {
  target.getWorldPosition(axis);
  pivot.parent!.worldToLocal(axis);
  pivot.quaternion.setFromUnitVectors(forward, axis.sub(pivot.position).normalize());
}

function bindLinkage(root: THREE.Group, rig: MechRigHandles, id: LegId) {
  const leg = rig.legs[id];
  const prefix = 'Leg_' + id + '_';
  const sleeve = requireChild(leg.hip, prefix + 'Sleeve');
  const rod = requireChild(leg.knee, prefix + 'Rod');
  const sole = requireChild(leg.foot, prefix + 'Shoe');
  const upper = leg.knee.position;
  const lower = leg.foot.position;
  // Rear mounts exceed 90 degrees. XYZ Euler extraction alone folds those angles.
  const direction = forward.clone().applyQuaternion(leg.root.quaternion);
  const restYaw = Math.atan2(-direction.x, -direction.z);
  const origin = leg.root.position;
  const restFoot = upper
    .clone()
    .add(lower)
    .applyQuaternion(leg.root.quaternion)
    .add(origin)
    .add(rig.chassis.position);
  const a = upper.length();
  const b = lower.length();
  const start = Math.atan2(upper.y, -upper.z);
  const bend = Math.atan2(lower.y, -lower.z) - start;

  root.updateMatrixWorld(true);
  leg.foot.getWorldPosition(tempFootWorld);
  const contactNode = leg.foot.getObjectByName(prefix + 'Contact');
  let soleOffset: number;
  if (contactNode) {
    contactNode.getWorldPosition(tempContactWorld);
    soleOffset = tempFootWorld.y - tempContactWorld.y;
  } else {
    tempFootBox.setFromObject(sole, true);
    soleOffset = Number.isFinite(tempFootBox.min.y) ? tempFootWorld.y - tempFootBox.min.y : 0.22;
  }
  const restSoleLocal = new THREE.Vector3(restFoot.x, restFoot.y - soleOffset, restFoot.z);

  return {
    leg,
    sleeve,
    rod,
    sole,
    restYaw,
    restFoot,
    restSoleLocal,
    soleOffset,
    origin,
    a,
    b,
    start,
    bend,
  };
}

export type RigLegLinkage = ReturnType<typeof bindLinkage>;

function meshBox(node: THREE.Object3D | undefined, toChassis: THREE.Matrix4) {
  if (!(node instanceof THREE.Mesh)) return null;
  const geometry = node.geometry as THREE.BufferGeometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  return geometry.boundingBox!.clone().applyMatrix4(node.matrixWorld).applyMatrix4(toChassis);
}

/**
 * Seats the grapple pods on the hull flanks beside the cockpit, below the
 * turret ring and above the leg hydraulics. Returns the right-hand pod centre
 * in chassis space. A wide lower frame becomes a shelf the pod sits on.
 */
function fitGrappleMount(root: THREE.Group, chassis: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const toChassis = chassis.matrixWorld.clone().invert();
  const armor = meshBox(chassis.getObjectByName('Cockpit_Armor'), toChassis);
  if (!armor) return new THREE.Vector3(0.94, 0.17, 0.02);
  const frame = meshBox(chassis.getObjectByName('Main_Frame'), toChassis);
  const x = armor.max.x + 0.11;
  const y =
    frame && frame.max.x > x - 0.02
      ? frame.max.y + 0.115
      : armor.min.y + 0.68 * (armor.max.y - armor.min.y);
  return new THREE.Vector3(x, y, armor.min.z + 0.36 * (armor.max.z - armor.min.z));
}

/**
 * Rigid controls in degrees/metres plus analytical world-space leg IK for walking locomotion.
 * Bind transforms and hydraulic stroke limits are preserved for every GLB.
 */
export class KestrelRig {
  readonly handles: MechRigHandles;
  readonly links: RigLegLinkage[];
  readonly recoil: THREE.Object3D;
  readonly height: number;
  readonly triangles: number;
  readonly textureBytes: number;
  readonly meshes: THREE.Mesh[] = [];
  /** Right-hand grapple pod centre in chassis space. The left pod mirrors it. */
  readonly grappleMount: THREE.Vector3;

  constructor(readonly root: THREE.Group) {
    this.handles = bindMechRigHandles(root);
    const { chassis, barrelElevationPivot, muzzleAnchor } = this.handles;
    this.recoil = requireChild(barrelElevationPivot, 'Weapon_Recoil');
    if (muzzleAnchor.parent !== this.recoil) throw new Error('Invalid recoil hierarchy');
    this.height = chassis.position.y;
    this.links = LEG_IDS.map((id) => bindLinkage(root, this.handles, id));
    this.grappleMount = fitGrappleMount(root, chassis);
    let triangles = 0;
    const textures = new Set<THREE.CompressedTexture>();
    root.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        const o = node as THREE.Mesh;
        this.meshes.push(o);
        if (o.material instanceof THREE.MeshStandardMaterial) {
          for (const map of [
            o.material.map,
            o.material.normalMap,
            o.material.roughnessMap,
            o.material.metalnessMap,
            o.material.aoMap,
          ]) {
            if (map instanceof THREE.CompressedTexture) {
              textures.add(map as THREE.CompressedTexture);
            }
          }
        }
        triangles += (o.geometry.index?.count ?? o.geometry.getAttribute('position').count) / 3;
        o.castShadow = !/Glass|Piston|Cylinder|Return_line|Bearing|Plunger|Damper/.test(o.name);
        o.receiveShadow = true;
      }
    });
    this.triangles = triangles;
    let bytes = 0;
    for (const texture of textures) {
      for (const mip of texture.mipmaps ?? []) bytes += mip.data.byteLength;
    }
    this.textureBytes = bytes;
  }

  setTurret(yaw: number, pitch: number, recoil = 0) {
    this.handles.turretPivot.rotation.y = degToRad(limit('traverse', yaw));
    this.handles.barrelElevationPivot.rotation.x = degToRad(limit('elevation', pitch));
    this.recoil.position.z = limit('recoil', recoil);
  }

  apply(pose: RigPose) {
    const { chassis } = this.handles;
    chassis.position.y = this.height + limit('height', pose.height);
    chassis.rotation.set(
      degToRad(limit('pitch', pose.pitch)),
      0,
      degToRad(limit('roll', pose.roll)),
    );
    this.setTurret(pose.traverse, pose.elevation, pose.recoil);
    inverse.copy(chassis.quaternion).invert();

    for (const link of this.links) {
      const controls = pose.legs[link.leg.id];
      this.solveLeg(
        link,
        link.restFoot,
        controls.swing,
        controls.lift,
        controls.knee,
        controls.ankle,
        controls.bank,
      );
    }
    this.root.updateMatrixWorld(true);
  }

  /**
   * Drives chassis suspension offset/tilt and solves analytical 2-bone IK for world-space
   * foot sole targets, keeping soles aligned to ground normals and hydraulic pistons coaxial.
   */
  applyLocomotion(input: LocomotionPoseInput): void {
    const { chassis } = this.handles;
    chassis.position.y = this.height + limit('height', input.chassisHeightOffset);
    chassis.rotation.set(
      degToRad(clamp(input.chassisPitchDeg, -11, 11)),
      0,
      degToRad(clamp(input.chassisRollDeg, -11, 11)),
    );
    this.root.updateMatrixWorld(true);

    inverse.copy(chassis.quaternion).invert();
    this.root.getWorldQuaternion(rootInvQuat).invert();

    for (const link of this.links) {
      const target = input.feet[link.leg.id];
      tempSoleLocal.copy(target.soleWorldPos);
      this.root.worldToLocal(tempSoleLocal);

      tempNormalLocal.copy(target.worldNormal).applyQuaternion(rootInvQuat).normalize();
      if (tempNormalLocal.y < 0.25) {
        tempNormalLocal.set(0, 1, 0);
      }

      tempAnkleTarget.copy(tempSoleLocal).addScaledVector(tempNormalLocal, link.soleOffset);

      // The hip swivels over a planted pad. Resolve the slope in the pad's
      // own heading so the tread stays aligned with the footprint.
      const footYaw = link.restYaw + (target.yawOffsetRad ?? 0);
      tempFootYawInv.setFromAxisAngle(up, -footYaw);
      const footSpaceNormal = tempNormalLocal.applyQuaternion(tempFootYawInv);
      const slopePitchDeg = radToDeg(Math.atan2(footSpaceNormal.z, footSpaceNormal.y));
      const slopeRollDeg = radToDeg(Math.asin(clamp(-footSpaceNormal.x, -1, 1)));

      const ankleDeg = limit('ankle', slopePitchDeg + (target.swingToePitchDeg ?? 0));
      const bankDeg = limit('bank', slopeRollDeg);

      this.solveLeg(link, tempAnkleTarget, 0, 0, 0, ankleDeg, bankDeg, true, footYaw);
    }

    this.root.updateMatrixWorld(true);
  }

  private solveLeg(
    link: RigLegLinkage,
    localAnkleTarget: THREE.Vector3,
    extraSwingDeg: number,
    extraLiftDeg: number,
    extraKneeDeg: number,
    ankleDeg: number,
    bankDeg: number,
    maintainHeight = false,
    footYaw?: number,
  ): void {
    const { leg, origin, restYaw, a, b, start, bend, rod, sleeve } = link;
    const { chassis } = this.handles;

    offset.copy(localAnkleTarget).sub(chassis.position).applyQuaternion(inverse).sub(origin);
    const minReach = Math.abs(a - b) + 0.08;
    const maxReach = a + b - 0.025;
    const rawLen = offset.length();
    if (rawLen > maxReach && rawLen > 1e-5) {
      offset.multiplyScalar(maxReach / rawLen);
    } else if (rawLen < minReach && rawLen > 1e-5) {
      offset.multiplyScalar(minReach / rawLen);
    }

    const planar = Math.hypot(offset.x, offset.z);
    const yaw = Math.atan2(-offset.x, -offset.z);
    const cosKnee = clamp((offset.lengthSq() - a * a - b * b) / (2 * a * b), -0.9995, 0.9995);
    const knee = -Math.acos(cosKnee);
    const hip =
      Math.atan2(offset.y, Math.max(0.05, planar)) -
      Math.atan2(b * Math.sin(knee), a + b * Math.cos(knee));

    const swingDeg = limit('swing', radToDeg(wrapAngleRadians(yaw - restYaw)) + extraSwingDeg);
    let liftDeg = limit('lift', radToDeg(wrapAngleRadians(hip - start)) + extraLiftDeg);
    let kneeDeg = limit('knee', radToDeg(wrapAngleRadians(knee - bend)) + extraKneeDeg);

    if (maintainHeight) {
      // The unconstrained target can sit outside the articulated leg's reach.
      // After limiting swing and knee, solve for height in the actual leg plane.
      // Shortening the stride here keeps a planted sole out of the ground.
      const heading = restYaw + degToRad(swingDeg);
      const vertical = axis.copy(up).applyQuaternion(inverse);
      const radialY = -Math.sin(heading) * vertical.x - Math.cos(heading) * vertical.z;
      const tilt = Math.atan2(radialY, vertical.y);
      const targetY =
        (localAnkleTarget.y - chassis.position.y - origin.dot(vertical)) /
        Math.max(0.01, Math.hypot(radialY, vertical.y));
      const k = bend + degToRad(kneeDeg);
      const along = a + b * Math.cos(k);
      const across = b * Math.sin(k);
      const extent = Math.hypot(along, across);
      const desiredLift =
        Math.asin(clamp(targetY / extent, -1, 1)) - Math.atan2(across, along) - tilt - start;
      liftDeg = limit('lift', radToDeg(desiredLift));
      if (Math.abs(degToRad(liftDeg) - desiredLift) > 0.00001) {
        // Hip at its stop. Keep the nearer valid lower-link bend.
        const upper = start + degToRad(liftDeg) + tilt;
        const angle = Math.asin(clamp((targetY - a * Math.sin(upper)) / b, -1, 1));
        const other = -Math.PI - angle;
        const lower = Math.abs(angle - upper - k) < Math.abs(other - upper - k) ? angle : other;
        kneeDeg = limit('knee', radToDeg(lower - upper - bend));
      }
    }

    leg.root.rotation.set(0, restYaw + degToRad(swingDeg), 0);
    leg.hip.rotation.x = degToRad(liftDeg);
    leg.knee.rotation.x = degToRad(kneeDeg);

    // Pitch/roll compensation keeps the pads aligned to ground unless manually trimmed.
    leg.foot.quaternion
      .copy(leg.knee.quaternion)
      .invert()
      .multiply(offsetQuat.copy(leg.hip.quaternion).invert())
      .multiply(offsetQuat.copy(leg.root.quaternion).invert())
      .multiply(inverse)
      .multiply(offsetQuat.setFromAxisAngle(up, footYaw ?? leg.root.rotation.y))
      .multiply(offsetQuat.setFromAxisAngle(right, degToRad(ankleDeg)));
    leg.foot.rotateZ(degToRad(bankDeg));
    leg.foot.rotation.x = clamp(leg.foot.rotation.x, -degToRad(55), degToRad(55));

    facePin(sleeve, rod);
    facePin(rod, sleeve);
  }
}

export class KestrelModels {
  readonly object = new THREE.Group();
  readonly minigun: MinigunRig;
  private active = 0;

  constructor(readonly levels: KestrelRig[]) {
    this.object.name = unitName;
    for (const level of levels) this.object.add(level.root);
    this.minigun = new MinigunRig(levels.map((level) => level.handles.chassis));
    this.select(0);
  }

  static async load(
    assets: AssetManager,
    urls: readonly string[] = isKestrel ? KESTREL_URLS : M1A4_URLS,
  ) {
    const levels = await Promise.all(
      urls.map(async (url) => {
        const { scene } = await assets.loadGLTF(url);
        return new KestrelRig(scene.clone());
      }),
    );
    return new KestrelModels(levels);
  }

  get rig() {
    return this.levels[this.active]!;
  }

  get lod() {
    return this.active;
  }

  select(lod: number) {
    if (!this.levels[lod]) throw new RangeError('Invalid model LOD');
    this.levels.forEach((rig, index) => (rig.root.visible = index === lod));
    this.active = lod;
    return this.rig;
  }

  /** Independent transforms for the review stage, sharing the AssetManager GPU resources. */
  duplicate() {
    return new KestrelModels(this.levels.map((level) => new KestrelRig(level.root.clone())));
  }
}
