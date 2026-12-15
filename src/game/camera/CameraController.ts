import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { CockpitCameraMode } from '@/game/camera/CockpitCameraMode';
import { DebugOrbitCameraMode } from '@/game/camera/DebugOrbitCameraMode';
import {
  ThirdPersonCameraMode,
  type CameraTargetProvider,
  type CameraUpdateContext,
} from '@/game/camera/ThirdPersonCameraMode';
import type { InputManager } from '@/game/input/InputManager';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { CameraMode } from '@/types/engine';
import { clamp, damp } from '@/utils/math';

/** The follow camera sits higher, so it looks further down at the same target. */
const SEAT_PITCH = 0.1;
const ZOOM_STOPS = [4, 8, 12] as const;

export class CameraController {
  readonly camera: THREE.PerspectiveCamera;
  readonly thirdPersonMode: ThirdPersonCameraMode;
  readonly cockpitMode = new CockpitCameraMode();
  readonly debugOrbitMode: DebugOrbitCameraMode;

  private mode: CameraMode = 'third-person';
  private baseFovDegrees: number = ENGINE_CONFIG.camera.fovDegrees;
  private targetFovOffset = 0;
  private currentFovOffset = 0;
  private zoomIndex = 0;
  private scoped = false;
  private thermal = true;
  private zoomScale = 1;
  private kickRadians = 0;
  /** Roll of the horizon into a swing, in radians, and where it is easing to. */
  private bank = 0;
  private bankTarget = 0;
  /** 0..1: how hard the machine rushes through the air on its cables. */
  private rush = 0;
  private rushTarget = 0;
  /** The way the rush is heading, in world space. */
  readonly rushDirection = new THREE.Vector3(0, 0, -1);

  private shakeIntensity = 0;
  private shakeTime = 0;
  private readonly shakeOffset = new THREE.Vector3();
  private readonly unshakenPosition = new THREE.Vector3(0, 4, 9);
  private readonly tempTargetPos = new THREE.Vector3();
  private readonly tempAimDirection = new THREE.Vector3();
  private target: CameraTargetProvider | null = null;

  constructor(aspect: number, domElement: HTMLElement) {
    this.camera = new THREE.PerspectiveCamera(
      ENGINE_CONFIG.camera.fovDegrees,
      aspect,
      ENGINE_CONFIG.camera.nearPlane,
      ENGINE_CONFIG.camera.farPlane,
    );
    this.camera.position.set(0, 4, 9);

    this.thirdPersonMode = new ThirdPersonCameraMode();
    this.debugOrbitMode = new DebugOrbitCameraMode(this.camera, domElement);
  }

  get activeMode(): CameraMode {
    return this.mode;
  }

  get yawRadians(): number {
    return this.mode === 'cockpit' ? this.cockpitMode.yaw : this.thirdPersonMode.yaw;
  }

  get pitchRadians(): number {
    return this.mode === 'cockpit' ? this.cockpitMode.pitch : this.thirdPersonMode.pitch;
  }

  setTarget(target: CameraTargetProvider | null): void {
    this.target = target;
    this.resetView();
  }

  /** Looks straight ahead again, in whichever view is active. */
  resetView(yaw = 0): void {
    this.thirdPersonMode.reset(yaw);
    this.cockpitMode.face(yaw, 0);
    this.scoped = false;
    this.thermal = true;
    this.zoomIndex = 0;
    this.zoomScale = 1;
    this.kickRadians = this.currentFovOffset = this.targetFovOffset = 0;
    this.bank = this.bankTarget = this.rush = this.rushTarget = 0;
    this.shakeIntensity = 0;
  }

  /** How hard the view rushes along now, 0..1, eased. */
  get rushAmount(): number {
    return this.mode === 'debug-orbit' ? 0 : this.rush;
  }

  /** Leans the horizon into a swing, in radians. The view eases in and out of it. */
  setBank(radians: number): void {
    this.bankTarget = clamp(radians, -0.22, 0.22);
  }

  /**
   * Flying on the cables at `amount` (0..1) of full rush, heading along
   * `direction`: the follow camera falls back and the edges of the view streak.
   */
  setRush(amount: number, direction?: THREE.Vector3): void {
    this.rushTarget = clamp(amount, 0, 1);
    if (direction && direction.lengthSq() > 1e-4) this.rushDirection.copy(direction).normalize();
  }

  /** A quick zoom that springs back: negative closes in, positive opens out. */
  punchFov(degrees: number): void {
    this.currentFovOffset = clamp(this.currentFovOffset + degrees, -24, 26);
  }

  get scopeZoom(): number {
    return this.scoped ? ZOOM_STOPS[this.zoomIndex]! : 0;
  }

  get thermalActive(): boolean {
    return this.scoped && this.thermal;
  }

  kickRailCannon(): void {
    this.kickRadians = 0.058;
  }

  setMode(mode: CameraMode, input?: InputManager): void {
    if (this.mode === mode) {
      return;
    }
    // The views hand over the direction the player is looking in.
    if (mode === 'cockpit') {
      this.cockpitMode.face(this.thirdPersonMode.yaw, this.thirdPersonMode.pitch - SEAT_PITCH);
    } else if (this.mode === 'cockpit') {
      this.thirdPersonMode.face(this.cockpitMode.yaw, this.cockpitMode.pitch + SEAT_PITCH);
    }
    this.mode = mode;
    if (mode === 'debug-orbit') {
      input?.exitPointerLock();
      const focus = this.target
        ? this.target.getWorldPosition(this.tempTargetPos).add(new THREE.Vector3(0, 1.4, 0))
        : new THREE.Vector3(0, 1.4, 0);
      this.debugOrbitMode.setActive(true, focus);
    } else {
      this.debugOrbitMode.setActive(false);
    }
  }

  setOrbitInteractionEnabled(enabled: boolean): void {
    if (this.mode === 'debug-orbit') {
      this.debugOrbitMode.setActive(enabled);
    }
  }

  setBaseFov(fovDegrees: number): void {
    this.baseFovDegrees = clamp(fovDegrees, 45, 100);
  }

  setDynamicFovOffset(offsetDegrees: number): void {
    this.targetFovOffset = clamp(offsetDegrees, -24, 20);
  }

  addShake(intensity: number): void {
    if (intensity >= this.shakeIntensity) this.shakeTime = 0;
    this.shakeIntensity = Math.min(0.46, this.shakeIntensity + Math.max(0, intensity));
  }

  get aimFactor(): number {
    if (this.mode === 'cockpit') return this.cockpitMode.aimFactor;
    return this.mode === 'third-person' ? this.thirdPersonMode.aimFactor : 0;
  }

  getAimDirection(out: THREE.Vector3 = this.tempAimDirection): THREE.Vector3 {
    return this.camera.getWorldDirection(out);
  }

  getUnshakenPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.unshakenPosition);
  }

  setAspect(width: number, height: number): void {
    this.camera.aspect = Math.max(1, width) / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  update(
    dt: number,
    input: InputManager,
    physicsWorld: PhysicsWorld,
    sensitivity: number,
    invertY: boolean,
  ): void {
    this.scoped =
      !!this.target?.canScope && this.mode !== 'debug-orbit' && input.isActionHeld('aim');
    if (this.scoped) {
      const wheel = input.consumeWheelDelta();
      this.zoomIndex = clamp(this.zoomIndex - Math.sign(wheel), 0, ZOOM_STOPS.length - 1);
      if (input.isActionPressed('toggleThermal')) this.thermal = !this.thermal;
    }
    const ctx: CameraUpdateContext = {
      dt,
      input,
      physicsWorld,
      target: this.target,
      scoped: this.scoped,
      sensitivity: sensitivity / (this.scopeZoom || 1),
      invertY,
    };

    // Rushes build quickly and fade gently, so a swing reads as one motion.
    this.rush = damp(this.rush, this.rushTarget, this.rushTarget > this.rush ? 5 : 2.4, dt);
    this.bank = damp(this.bank, this.bankTarget, 3.6, dt);
    this.thirdPersonMode.setPullBack(this.rush * 1.9);

    if (this.mode === 'third-person') {
      this.thirdPersonMode.update(this.camera, ctx);
    } else if (this.mode === 'cockpit') {
      this.cockpitMode.update(this.camera, ctx);
    } else {
      input.consumeLookDelta();
      input.consumeWheelDelta();
      this.debugOrbitMode.update();
    }

    // Apply smooth dynamic FOV (for boost/ADS aim zoom/recoil).
    this.currentFovOffset = damp(this.currentFovOffset, this.targetFovOffset, 10, dt);
    // Scale the projected image, so each stop has the same magnification at any base FOV.
    const base = this.baseFovDegrees + this.cockpitFovOffset();
    const ordinary = base + this.currentFovOffset;
    this.zoomScale = damp(this.zoomScale, this.scopeZoom || 1, this.scoped ? 22 : 36, dt);
    const effectiveFov =
      this.zoomScale <= 1.0001
        ? ordinary
        : (360 / Math.PI) *
          Math.atan(Math.tan(((this.scoped ? base : ordinary) * Math.PI) / 360) / this.zoomScale);
    if (Math.abs(this.camera.fov - effectiveFov) > 0.01) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }

    this.unshakenPosition.copy(this.camera.position);

    // Apply the kick to the sight line itself. The pilot's mouse angle remains intact.
    if (this.kickRadians > 0 && this.mode !== 'debug-orbit') this.camera.rotateX(this.kickRadians);
    this.kickRadians = damp(this.kickRadians, 0, 6.8, dt);
    // Banking turns the picture about the sight line, so the reticle still points true.
    if (Math.abs(this.bank) > 1e-4 && this.mode !== 'debug-orbit' && !this.scoped)
      this.camera.rotateZ(this.bank * (this.mode === 'cockpit' ? 0.55 : 1));

    // Apply procedural camera shake hook.
    if (this.shakeIntensity > 0.001) {
      // A short rise, overshoot, and damped return in camera space.
      const t = this.shakeTime;
      this.shakeOffset
        .set(0.29 * Math.sin(53 * t), 0.61 * Math.sin(36 * t + 0.65), Math.cos(28 * t))
        // A strapped-in pilot is thrown about far less than a camera on a boom.
        .multiplyScalar(this.shakeIntensity * (this.mode === 'cockpit' ? 0.16 : 1))
        .applyQuaternion(this.camera.quaternion);
      this.camera.position.add(this.shakeOffset);
      this.shakeTime += dt;
      this.shakeIntensity *= Math.exp(-15 * dt);
    }
    this.camera.updateMatrixWorld(true);
  }

  /** The cabin needs a wider view, and more so in a tall, narrow window. */
  private cockpitFovOffset(): number {
    if (this.mode !== 'cockpit') return 0;
    return 8 + clamp((1.35 - this.camera.aspect) * 20, 0, 10);
  }

  dispose(): void {
    this.debugOrbitMode.dispose();
  }
}
