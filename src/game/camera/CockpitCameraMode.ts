import * as THREE from 'three';
import type { CameraUpdateContext } from '@/game/camera/ThirdPersonCameraMode';
import { clamp, damp, wrapAngleRadians } from '@/utils/math';

/** How far the pilot can look up and down. The cabin tilts along for part of it. */
const PITCH_UP = -0.5;
const PITCH_DOWN = 0.46;
const CABIN_PITCH_SHARE = 0.55;
/** The cabin may trail a fast mouse turn by this angle before it is dragged along. */
const CABIN_YAW_SLACK = 0.1;
/** Share of the chassis tilt the stabilised cabin lets through. */
const CABIN_TILT_SHARE = 0.7;

const UP = new THREE.Vector3(0, 1, 0);

/**
 * First-person view from the pilot's seat. The cabin turns with the gun above
 * it, trails the view slightly, and rides on the walking chassis. The aim itself
 * always follows the mouse exactly, whatever the machine does underneath.
 */
export class CockpitCameraMode {
  /** Resting place of the pilot's eyes. The cockpit interior is built around it. */
  readonly cabinPosition = new THREE.Vector3();
  readonly cabinQuaternion = new THREE.Quaternion();

  private yawRadians = 0;
  private pitchRadians = 0;
  private cabinYaw = 0;
  private cabinPitch = 0;
  private adsBlend = 0;
  private lift = 0;
  private snap = true;

  private anchorOf: (() => THREE.Object3D) | null = null;
  private readonly tilt = new THREE.Quaternion();
  private readonly root = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly steady = new THREE.Vector3();
  private readonly sway = new THREE.Vector3();
  private readonly previous = new THREE.Vector3();

  private readonly chassisQuaternion = new THREE.Quaternion();
  private readonly turn = new THREE.Quaternion();
  private readonly lean = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  get yaw(): number {
    return this.yawRadians;
  }

  get pitch(): number {
    return this.pitchRadians;
  }

  get aimFactor(): number {
    return this.adsBlend;
  }

  /** `anchorOf` finds the pilot's head inside the chassis model on display. */
  attach(anchorOf: () => THREE.Object3D): void {
    this.anchorOf = anchorOf;
    this.snap = true;
  }

  /** Takes over from another view, looking the same way. */
  face(yaw: number, pitch: number): void {
    this.yawRadians = yaw;
    this.pitchRadians = clamp(pitch, PITCH_UP, PITCH_DOWN);
    this.adsBlend = 0;
    this.snap = true;
  }

  update(camera: THREE.PerspectiveCamera, ctx: CameraUpdateContext): void {
    const { dt, input, target } = ctx;
    const look = input.consumeLookDelta();
    if (!ctx.scoped) input.consumeWheelDelta();
    const anchor = this.anchorOf?.();
    const chassis = anchor?.parent;
    if (!target || !anchor || !chassis) return;

    this.adsBlend = damp(this.adsBlend, input.isActionHeld('aim') ? 1 : 0, 14, dt);
    const scale = 0.0022 * ctx.sensitivity * (1 - 0.42 * this.adsBlend);
    this.yawRadians -= look.x * scale;
    this.pitchRadians = clamp(
      this.pitchRadians + look.y * scale * (ctx.invertY ? -1 : 1),
      PITCH_UP,
      PITCH_DOWN,
    );

    // Where the seat is carried: along with the mech, its steps and its tilt.
    target.getWorldPosition(this.root);
    chassis.updateWorldMatrix(true, false);
    chassis.getWorldQuaternion(this.chassisQuaternion);
    this.up
      .copy(UP)
      .applyQuaternion(this.chassisQuaternion)
      .lerp(UP, 1 - CABIN_TILT_SHARE);
    this.turn.setFromUnitVectors(UP, this.up.normalize());
    const height =
      this.lean.setFromMatrixPosition(chassis.matrixWorld).y - this.root.y + anchor.position.y;
    const reach = -anchor.position.z;

    if (this.snap) {
      this.cabinYaw = this.yawRadians;
      this.cabinPitch = this.pitchRadians * CABIN_PITCH_SHARE;
      this.tilt.copy(this.turn);
      this.lift = height;
    }
    // The seat springs soften each step without hiding it.
    this.lift = damp(this.lift, height, 18, dt);
    this.tilt.slerp(this.turn, 1 - Math.exp(-14 * dt));
    const trail = wrapAngleRadians(this.cabinYaw - this.yawRadians) * Math.exp(-15 * dt);
    this.cabinYaw = this.yawRadians + clamp(trail, -CABIN_YAW_SLACK, CABIN_YAW_SLACK);
    this.cabinPitch = damp(this.cabinPitch, this.pitchRadians * CABIN_PITCH_SHARE, 15, dt);

    this.cabinQuaternion
      .copy(this.tilt)
      .multiply(this.turn.setFromAxisAngle(UP, this.cabinYaw))
      .multiply(this.turn.setFromAxisAngle(this.lean.set(1, 0, 0), -this.cabinPitch));
    this.cabinPosition
      .set(-Math.sin(this.cabinYaw) * reach, this.lift, -Math.cos(this.cabinYaw) * reach)
      .applyQuaternion(this.tilt)
      .add(this.root);

    // The head lags behind every push: forward when braking, down on a landing.
    if (this.snap) {
      this.previous.copy(this.cabinPosition);
      this.velocity.set(0, 0, 0);
      this.steady.set(0, 0, 0);
      this.sway.set(0, 0, 0);
      this.snap = false;
    }
    if (dt > 0) {
      this.velocity.subVectors(this.cabinPosition, this.previous).divideScalar(dt);
      this.previous.copy(this.cabinPosition);
      this.steady.lerp(this.velocity, 1 - Math.exp(-7 * dt));
      this.lean.subVectors(this.steady, this.velocity).multiplyScalar(0.011).clampLength(0, 0.035);
      this.sway.lerp(this.lean, 1 - Math.exp(-12 * dt));
    }

    // Taking aim brings the eyes closer to the glass.
    this.lean.set(0, -0.008, -0.12).multiplyScalar(this.adsBlend);
    camera.position
      .copy(this.lean.applyQuaternion(this.cabinQuaternion))
      .add(this.cabinPosition)
      .add(this.sway);

    const roll = Math.asin(
      clamp(this.lean.set(1, 0, 0).applyQuaternion(this.cabinQuaternion).y, -1, 1),
    );
    camera.quaternion
      .setFromAxisAngle(UP, this.yawRadians)
      .multiply(this.turn.setFromAxisAngle(this.lean.set(1, 0, 0), -this.pitchRadians))
      .multiply(this.turn.setFromAxisAngle(this.lean.set(0, 0, 1), roll * 0.6));
  }
}
