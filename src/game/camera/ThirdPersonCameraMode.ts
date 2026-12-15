import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import type { InputManager } from '@/game/input/InputManager';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { clamp, damp } from '@/utils/math';

export interface CameraTargetProvider {
  readonly canScope?: boolean;
  getWorldPosition(out: THREE.Vector3): THREE.Vector3;
  getExcludeRigidBody(): RAPIER.RigidBody | undefined;
}

export interface CameraUpdateContext {
  readonly scoped?: boolean;
  readonly dt: number;
  readonly input: InputManager;
  readonly physicsWorld: PhysicsWorld;
  readonly target: CameraTargetProvider | null;
  readonly sensitivity: number;
  readonly invertY: boolean;
}

export class ThirdPersonCameraMode {
  private yawRadians = 0;
  private pitchRadians: number = ENGINE_CONFIG.camera.initialPitchRad;
  private distance: number = ENGINE_CONFIG.camera.defaultDistance;
  private currentCollisionDistance: number = ENGINE_CONFIG.camera.defaultDistance;
  private adsBlend = 0;
  /** Extra boom length while the machine rushes along its cables. */
  private pullBack = 0;

  private readonly smoothedTargetPos = new THREE.Vector3(0, 2.55, 0);
  private readonly desiredCameraPos = new THREE.Vector3();
  private readonly rayDirection = new THREE.Vector3();
  private readonly lookAtPoint = new THREE.Vector3();
  private readonly shoulderRightOffset = new THREE.Vector3();
  private initializedTarget = false;

  get yaw(): number {
    return this.yawRadians;
  }

  get pitch(): number {
    return this.pitchRadians;
  }

  get aimFactor(): number {
    return this.adsBlend;
  }

  reset(initialYaw = 0, initialPitch: number = ENGINE_CONFIG.camera.initialPitchRad): void {
    this.yawRadians = initialYaw;
    this.pitchRadians = initialPitch;
    this.distance = ENGINE_CONFIG.camera.defaultDistance;
    this.currentCollisionDistance = this.distance;
    this.adsBlend = 0;
    this.initializedTarget = false;
  }

  /** Lengthens the boom by this many metres, for speed. Aiming cancels it. */
  setPullBack(metres: number): void {
    this.pullBack = Math.max(0, metres);
  }

  /** Takes over from another view, looking the same way and keeping the zoom. */
  face(yaw: number, pitch: number): void {
    this.yawRadians = yaw;
    this.pitchRadians = pitch;
    this.adsBlend = 0;
    this.initializedTarget = false;
  }

  update(camera: THREE.PerspectiveCamera, ctx: CameraUpdateContext): void {
    if (!ctx.target) {
      return;
    }

    const lookDelta = ctx.input.consumeLookDelta();
    const wheelDelta = ctx.scoped ? 0 : ctx.input.consumeWheelDelta();

    const aiming = ctx.input.isActionHeld('aim');
    this.adsBlend = damp(this.adsBlend, aiming ? 1 : 0, 14, ctx.dt);

    const sensScale = 0.0022 * ctx.sensitivity * (1 - 0.42 * this.adsBlend);
    this.yawRadians -= lookDelta.x * sensScale;
    const ySign = ctx.invertY ? -1 : 1;
    this.pitchRadians = clamp(
      this.pitchRadians + lookDelta.y * sensScale * ySign,
      ENGINE_CONFIG.camera.minPitchRad,
      ENGINE_CONFIG.camera.maxPitchRad,
    );

    if (wheelDelta !== 0) {
      this.distance = clamp(
        this.distance + Math.sign(wheelDelta) * 0.65,
        ENGINE_CONFIG.camera.minDistance,
        ENGINE_CONFIG.camera.maxDistance,
      );
    }

    const desiredOrbitDist =
      this.distance +
      this.pullBack * (1 - this.adsBlend) +
      (Math.min(this.distance, ENGINE_CONFIG.camera.adsDistance) - this.distance) * this.adsBlend;

    const rawTargetPos = ctx.target.getWorldPosition(this.lookAtPoint);
    rawTargetPos.y += ENGINE_CONFIG.camera.lookTargetOffset.y + 0.14 * this.adsBlend;

    if (!this.initializedTarget) {
      this.smoothedTargetPos.copy(rawTargetPos);
      this.initializedTarget = true;
    } else {
      const followLambda = ENGINE_CONFIG.camera.followDamping;
      this.smoothedTargetPos.x = damp(
        this.smoothedTargetPos.x,
        rawTargetPos.x,
        followLambda,
        ctx.dt,
      );
      this.smoothedTargetPos.y = damp(
        this.smoothedTargetPos.y,
        rawTargetPos.y,
        followLambda,
        ctx.dt,
      );
      this.smoothedTargetPos.z = damp(
        this.smoothedTargetPos.z,
        rawTargetPos.z,
        followLambda,
        ctx.dt,
      );
    }

    // Offset cleanly over the right shoulder so the quad chassis stays in the lower-left and keeps center reticle open.
    const shoulderWidth =
      ENGINE_CONFIG.camera.followOffset.x *
      (1 - 0.22 * this.adsBlend) *
      clamp(this.currentCollisionDistance / 4.2, 0.55, 1.0);
    this.shoulderRightOffset
      .set(Math.cos(this.yawRadians), 0, -Math.sin(this.yawRadians))
      .multiplyScalar(shoulderWidth);

    const pivot = this.lookAtPoint.copy(this.smoothedTargetPos).add(this.shoulderRightOffset);

    const cosPitch = Math.cos(this.pitchRadians);
    const offsetX = Math.sin(this.yawRadians) * cosPitch;
    const offsetY = Math.sin(this.pitchRadians);
    const offsetZ = Math.cos(this.yawRadians) * cosPitch;

    this.rayDirection.set(offsetX, offsetY, offsetZ).normalize();

    // Camera collision raycast against static terrain & environment obstacles.
    const hit = ctx.physicsWorld.castRay(
      { x: pivot.x, y: pivot.y, z: pivot.z },
      { x: this.rayDirection.x, y: this.rayDirection.y, z: this.rayDirection.z },
      desiredOrbitDist + ENGINE_CONFIG.camera.collisionRadius,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER,
        excludeRigidBody: ctx.target.getExcludeRigidBody(),
      },
    );

    const safeTargetDistance = hit
      ? Math.max(
          ENGINE_CONFIG.camera.minDistance * 0.6,
          hit.distance - ENGINE_CONFIG.camera.collisionRadius,
        )
      : desiredOrbitDist;

    // Pull in immediately on obstruction, relax outward smoothly when clear.
    if (safeTargetDistance < this.currentCollisionDistance) {
      this.currentCollisionDistance = safeTargetDistance;
    } else {
      this.currentCollisionDistance = damp(
        this.currentCollisionDistance,
        safeTargetDistance,
        10,
        ctx.dt,
      );
    }

    this.desiredCameraPos
      .copy(pivot)
      .addScaledVector(this.rayDirection, this.currentCollisionDistance);

    // Enforce minimum terrain clearance.
    if (this.desiredCameraPos.y < 0.35) {
      this.desiredCameraPos.y = 0.35;
    }

    camera.position.copy(this.desiredCameraPos);
    camera.lookAt(pivot);
  }
}
