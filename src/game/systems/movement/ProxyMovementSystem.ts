import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import type { PlayerMovementSpec } from '@/game/entities/mech/PlayerMechCatalog';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { CableMode, GrappleSystem } from './GrappleSystem';
import { clamp, damp, dampAngleRadians, radToDeg, wrapAngleRadians } from '@/utils/math';

export type MovementLocomotionState = 'idle' | 'walk' | 'run' | 'jump-windup' | 'airborne';
export type JumpPhase = 'none' | 'windup' | 'launch' | 'apex' | 'descent';

export function strideFrequency(
  speed: number,
  running: boolean,
  walkMax: number = ENGINE_CONFIG.playerProxy.baseMoveSpeedMps,
  boostMax: number = ENGINE_CONFIG.playerProxy.boostMoveSpeedMps,
): number {
  const cfg = ENGINE_CONFIG.playerProxy;
  return running
    ? cfg.runStrideFreqHz * clamp(speed / boostMax, 0.65, 1.15)
    : cfg.walkStrideFreqHz * clamp(speed / walkMax, 0.4, 1.15);
}

/** Faster than this, letting go or reversing breaks the feet loose. */
const SKID_ENTRY_MPS = 10.4;
const SKID_EXIT_MPS = 2.4;
/** Braking of four dragged feet, and their push into a new direction, in m/s². */
const SKID_FRICTION = 30;
const SKID_DRIVE = 42;
const RECOIL_FRICTION = 11;
const RECOIL_SLIDE_SECONDS = 0.5;

export interface ProxyMovementCommand {
  readonly moveX: number;
  readonly moveY: number;
  readonly boostHeld: boolean;
  readonly dash?: boolean;
  readonly jumpPressed: boolean;
  readonly cameraYawRad: number;
  /** Keeps the nose on this heading while the legs go wherever they are told. */
  readonly faceYawRad?: number;
}

export interface ProxyMovementResult {
  readonly grounded: boolean;
  readonly boosting: boolean;
  readonly locomotionState: MovementLocomotionState;
  readonly jumpPhase: JumpPhase;
  readonly jumpWindupProgress: number;
  readonly jumpWindupStartedThisStep: boolean;
  readonly jumpLaunchedThisStep: boolean;
  readonly planarSpeed: number;
  readonly verticalSpeedMps: number;
  readonly groundClearanceMeters: number;
  readonly gaitPhaseRad: number;
  readonly velocityX: number;
  readonly velocityZ: number;
  readonly yawRateRadPerSec: number;
  readonly turnRateRadPerSec: number;
  /** 0 while the feet grip, up to 1 while all four plough through the dirt. */
  readonly skid: number;
  readonly desiredHeadingRad: number | null;
  readonly supportGroundY: number;
  readonly terrainPitchDeg: number;
  readonly terrainRollDeg: number;
  readonly landingImpactIntensity: number;
  readonly forwardAccel: number;
  readonly lateralTurnAccel: number;
  /** Present while a grapple cable reels, tows or holds the hull up. */
  readonly cable?: CableSnapshot;
}

/** What the grapple cables did to the hull on one fixed step. */
export interface CableSnapshot {
  readonly mode: CableMode;
  /** 0 slack, 1 the winches at full pull or the rope carrying the hull. */
  readonly tension: number;
  /** Unit vector from the hull towards whatever pulls it. */
  readonly pullX: number;
  readonly pullY: number;
  readonly pullZ: number;
  /** The pull ended at its anchor on this step. */
  readonly arrived: boolean;
  /** ...by climbing over the edge the hook was set in. */
  readonly mantled: boolean;
}

interface ProbeOffset {
  readonly key: 'FL' | 'FR' | 'RL' | 'RR';
  readonly x: number;
  readonly z: number;
}

const LEG_PROBE_OFFSETS: readonly ProbeOffset[] = [
  { key: 'FL', x: -1.75, z: -1.55 },
  { key: 'FR', x: 1.75, z: -1.55 },
  { key: 'RL', x: -1.55, z: 1.55 },
  { key: 'RR', x: 1.55, z: 1.55 },
];

export class ProxyMovementSystem {
  private readonly physicsWorld: PhysicsWorld;

  private currentVelX = 0;
  private currentVelZ = 0;
  private currentHeadingRad = 0;
  private yawRateRadPerSec = 0;
  private supportGroundY = 0;
  /** Whether the last step's probes found ground under the hull. */
  private hadGroundSupport = true;
  private terrainPitchDeg = 0;
  private terrainRollDeg = 0;

  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private jumpAirTimer = 0;
  private jumping = false;
  private jumpWindupTimer = 0;
  private pendingJumpBoosted = false;
  private landingSquashMeters = 0;
  private gaitPhaseRad = 0;
  /** Stride cadence glides between walk and run instead of jumping when boost is pressed. */
  private strideHz = 0;
  private wasGrounded = true;
  private prevVelY = 0;
  private forwardAccel = 0;
  private lateralTurnAccel = 0;
  private recoilSquashMeters = 0;
  private skidding = false;
  private skid = 0;
  private recoilSlide = 0;
  private readonly cableVelocity = new THREE.Vector3();
  private tuning: PlayerMovementSpec = {
    walkSpeedMps: ENGINE_CONFIG.playerProxy.baseMoveSpeedMps,
    boostSpeedMps: ENGINE_CONFIG.playerProxy.boostMoveSpeedMps,
    accelRate: ENGINE_CONFIG.playerProxy.accelerationRate,
    boostAccelRate: ENGINE_CONFIG.playerProxy.boostAccelerationRate,
    turnRateRadPerSec: ENGINE_CONFIG.playerProxy.turnRateRadPerSec,
    jumpSpeedMps: ENGINE_CONFIG.playerProxy.jumpImpulseSpeedMps,
    hoverHeight: ENGINE_CONFIG.playerProxy.chassisHoverHeight,
  };

  constructor(
    physicsWorld: PhysicsWorld,
    private readonly grapples?: GrappleSystem,
    profile?: PlayerMovementSpec,
  ) {
    this.physicsWorld = physicsWorld;
    if (profile) this.setProfile(profile);
  }

  setProfile(profile: PlayerMovementSpec): void {
    this.tuning = { ...profile };
  }

  reset(initialYaw = 0, initialGroundY = 0): void {
    this.grapples?.reset();
    this.currentVelX = 0;
    this.currentVelZ = 0;
    this.currentHeadingRad = initialYaw;
    this.yawRateRadPerSec = 0;
    this.supportGroundY = initialGroundY;
    this.hadGroundSupport = true;
    this.terrainPitchDeg = 0;
    this.terrainRollDeg = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.jumpAirTimer = 0;
    this.jumping = false;
    this.jumpWindupTimer = 0;
    this.pendingJumpBoosted = false;
    this.landingSquashMeters = 0;
    this.gaitPhaseRad = 0;
    this.strideHz = 0;
    this.wasGrounded = true;
    this.prevVelY = 0;
    this.forwardAccel = 0;
    this.lateralTurnAccel = 0;
    this.recoilSquashMeters = 0;
    this.skidding = false;
    this.skid = this.recoilSlide = 0;
  }

  /** Applies an instantaneous horizontal velocity kickback and vertical suspension squash to the Rapier chassis body. */
  applyRecoilImpulse(
    rigidBody: RAPIER.RigidBody,
    dirX: number,
    dirY: number,
    dirZ: number,
    scale = 1,
  ): void {
    const kickSpeed = (this.wasGrounded ? 4.2 : 3.9) * scale;
    this.recoilSlide = RECOIL_SLIDE_SECONDS;
    const horizMag = Math.max(0.2, Math.hypot(dirX, dirZ));
    const dvx = (-dirX / horizMag) * kickSpeed;
    const dvz = (-dirZ / horizMag) * kickSpeed;
    const vel = rigidBody.linvel();
    this.currentVelX = vel.x + dvx;
    this.currentVelZ = vel.z + dvz;
    rigidBody.setLinvel({ x: this.currentVelX, y: vel.y, z: this.currentVelZ }, true);
    this.recoilSquashMeters = Math.min(
      0.16,
      this.recoilSquashMeters + clamp((0.65 - dirY) * 0.08 * scale, 0.04, 0.14),
    );
  }

  step(
    rigidBody: RAPIER.RigidBody,
    collider: RAPIER.Collider,
    command: ProxyMovementCommand,
    fixedDt: number,
  ): ProxyMovementResult {
    const pos = rigidBody.translation();
    const vel = rigidBody.linvel();
    const cfg = ENGINE_CONFIG.playerProxy;
    const tuning = this.tuning;
    const rideHeight = tuning.hoverHeight;
    // What the grapple cables were doing at the end of the last step.
    const cableHeld = this.grapples?.engaged ?? false;
    const towing = this.grapples?.towing ?? false;
    const reelAt = this.grapples?.reelTarget ?? null;
    const wall = this.grapples?.clingNormal ?? null;

    if (command.jumpPressed) {
      this.jumpBufferTimer = 0.16;
    } else {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - fixedDt);
    }

    if (this.jumpAirTimer > 0) {
      this.jumpAirTimer = Math.max(0, this.jumpAirTimer - fixedDt);
    }

    // Cast center + 4 corner leg-sector probes to sample ground elevation, step-ups, and slope.
    const probeStartY = pos.y + 0.55;
    const maxRayDist = cfg.groundProbeLength;
    const centerHit = this.physicsWorld.castRay(
      { x: pos.x, y: probeStartY, z: pos.z },
      { x: 0, y: -1, z: 0 },
      maxRayDist,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
        excludeCollider: collider,
        excludeRigidBody: rigidBody,
      },
    );

    const sinHeading = Math.sin(this.currentHeadingRad);
    const cosHeading = Math.cos(this.currentHeadingRad);

    const legGroundY: Record<'FL' | 'FR' | 'RL' | 'RR', number | null> = {
      FL: null,
      FR: null,
      RL: null,
      RR: null,
    };

    const validHeights: number[] = [];
    for (const probe of LEG_PROBE_OFFSETS) {
      const worldX = pos.x + probe.x * cosHeading + probe.z * sinHeading;
      const worldZ = pos.z - probe.x * sinHeading + probe.z * cosHeading;
      const hit = this.physicsWorld.castRay(
        { x: worldX, y: probeStartY, z: worldZ },
        { x: 0, y: -1, z: 0 },
        maxRayDist,
        {
          solid: true,
          filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
          excludeCollider: collider,
          excludeRigidBody: rigidBody,
        },
      );
      if (hit && hit.normal.y >= 0.55 && hit.point.y <= pos.y - 0.42) {
        legGroundY[probe.key] = hit.point.y;
        validHeights.push(hit.point.y);
      }
    }

    const centerY =
      centerHit && centerHit.normal.y >= 0.55 && centerHit.point.y <= pos.y - 0.42
        ? centerHit.point.y
        : null;
    if (centerY !== null) {
      validHeights.push(centerY);
    }

    const hasGroundSupport = validHeights.length > 0;
    let rawSupportY = this.supportGroundY;
    if (hasGroundSupport) {
      const maxLegY = Math.max(...validHeights);
      const avgY = validHeights.reduce((acc, y) => acc + y, 0) / validHeights.length;
      // Blend toward upper valid hits so approaching stepped pads lifts front clearance cleanly.
      rawSupportY = avgY * 0.65 + maxLegY * 0.35;
    }

    // Smooth small steps underfoot; after time in the air (a leap, a cable
    // haul onto a roof) take the new ground as found rather than easing up
    // from wherever the hull left the old one.
    this.supportGroundY = !hasGroundSupport
      ? this.supportGroundY
      : this.hadGroundSupport || Math.abs(rawSupportY - this.supportGroundY) < 0.75
        ? damp(this.supportGroundY, rawSupportY, 16, fixedDt)
        : rawSupportY;
    this.hadGroundSupport = hasGroundSupport;

    // Also measure extended landing clearance while airborne so legs anticipate touchdown smoothly.
    let groundClearanceMeters = Math.max(0, pos.y - rideHeight - this.supportGroundY);
    if (!hasGroundSupport) {
      const airGroundHit = this.physicsWorld.castRay(
        { x: pos.x, y: pos.y, z: pos.z },
        { x: 0, y: -1, z: 0 },
        8.0,
        {
          solid: true,
          filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
          excludeCollider: collider,
          excludeRigidBody: rigidBody,
        },
      );
      if (airGroundHit) {
        groundClearanceMeters = Math.max(0, pos.y - rideHeight - airGroundHit.point.y);
      }
    }

    // Fit terrain pitch & roll from the 4 leg-sector raycasts.
    const flY = legGroundY.FL ?? this.supportGroundY;
    const frY = legGroundY.FR ?? this.supportGroundY;
    const rlY = legGroundY.RL ?? this.supportGroundY;
    const rrY = legGroundY.RR ?? this.supportGroundY;
    const frontAvg = (flY + frY) * 0.5;
    const rearAvg = (rlY + rrY) * 0.5;
    const leftAvg = (flY + rlY) * 0.5;
    const rightAvg = (frY + rrY) * 0.5;

    const targetTerrainPitchDeg = clamp(radToDeg(Math.atan2(frontAvg - rearAvg, 3.1)), -10, 10);
    const targetTerrainRollDeg = clamp(radToDeg(Math.atan2(rightAvg - leftAvg, 3.3)), -10, 10);
    this.terrainPitchDeg = damp(this.terrainPitchDeg, targetTerrainPitchDeg, 10, fixedDt);
    this.terrainRollDeg = damp(this.terrainRollDeg, targetTerrainRollDeg, 10, fixedDt);

    // Transform WASD input into camera-relative world planar direction.
    const sinYaw = Math.sin(command.cameraYawRad);
    const cosYaw = Math.cos(command.cameraYawRad);
    const worldForwardX = -sinYaw;
    const worldForwardZ = -cosYaw;
    const worldRightX = cosYaw;
    const worldRightZ = -sinYaw;

    let wishX = worldForwardX * command.moveY + worldRightX * command.moveX;
    let wishZ = worldForwardZ * command.moveY + worldRightZ * command.moveX;
    const wishLen = Math.hypot(wishX, wishZ);

    let desiredHeadingRad: number | null = null;
    const hasMoveInput = wishLen > 0.01;
    if (hasMoveInput) {
      wishX /= wishLen;
      wishZ /= wishLen;
      desiredHeadingRad = Math.atan2(-wishX, -wishZ);
    }
    if (command.faceYawRad !== undefined) desiredHeadingRad = command.faceYawRad;
    else if (reelAt && !hasMoveInput) {
      // Reeled in, the machine turns to face the cable unless it is steered.
      const dx = reelAt.x - pos.x;
      const dz = reelAt.z - pos.z;
      if (Math.hypot(dx, dz) > 3) desiredHeadingRad = Math.atan2(-dx, -dz);
    }
    // Clinging to a wall, the hull faces it whichever way it scuttles.
    if (wall && Math.hypot(wall.x, wall.z) > 0.05) desiredHeadingRad = Math.atan2(wall.x, wall.z);

    const boosting = hasMoveInput && command.boostHeld;
    const boostCrouch = boosting ? cfg.sprintCrouchOffsetMeters : 0;
    // Trigger impact cues and sole planting on the same tick in either gait.
    const preGrounded =
      hasGroundSupport &&
      this.jumpAirTimer <= 0 &&
      pos.y <= rawSupportY + rideHeight + boostCrouch + 0.38;

    // At speed the feet cannot stop the machine at once: it ploughs on while
    // the body already swings round to where it wants to go next.
    const rawPlanarSpeed = Math.hypot(vel.x, vel.z);
    const agreement = hasMoveInput
      ? (vel.x * wishX + vel.z * wishZ) / Math.max(rawPlanarSpeed, 0.1)
      : -1;
    if (!preGrounded || this.jumpWindupTimer > 0) this.skidding = false;
    else if (rawPlanarSpeed > SKID_ENTRY_MPS && agreement < 0.3) this.skidding = true;
    else if (rawPlanarSpeed < SKID_EXIT_MPS || agreement > 0.8) this.skidding = false;
    this.recoilSlide = Math.max(0, this.recoilSlide - fixedDt);
    const pushedBack = preGrounded && !this.skidding && !hasMoveInput && this.recoilSlide > 0;
    // Towed by its winches, all four pads plough along like a skid.
    this.skid = damp(
      this.skid,
      this.skidding
        ? clamp(rawPlanarSpeed / 9, 0.4, 1)
        : towing && preGrounded
          ? clamp(rawPlanarSpeed / 9, 0.35, 1)
          : pushedBack
            ? clamp(rawPlanarSpeed / 4.5, 0, 0.8)
            : 0,
      this.skidding || pushedBack || towing ? 26 : 14,
      fixedDt,
    );

    const prevHeading = this.currentHeadingRad;
    const turnRate =
      tuning.turnRateRadPerSec *
      (preGrounded ? (this.skidding ? 1.75 : command.boostHeld ? 1.15 : 1) : 0.45);
    if (desiredHeadingRad !== null) {
      this.currentHeadingRad = dampAngleRadians(
        this.currentHeadingRad,
        desiredHeadingRad,
        turnRate,
        fixedDt,
      );
    }
    const instantYawRate =
      fixedDt > 0 ? wrapAngleRadians(this.currentHeadingRad - prevHeading) / fixedDt : 0;
    this.yawRateRadPerSec = damp(this.yawRateRadPerSec, instantYawRate, 12, fixedDt);

    const maxSpeed = boosting
      ? tuning.boostSpeedMps * (command.dash ? 1.9 : 1)
      : tuning.walkSpeedMps;

    // Advance stride phase oscillator while translating on ground so physics surges lock to gait.
    if (preGrounded && rawPlanarSpeed > 0.35 && this.skid < 0.25) {
      const freq = strideFrequency(
        rawPlanarSpeed,
        boosting,
        tuning.walkSpeedMps,
        tuning.boostSpeedMps,
      );
      this.strideHz = this.strideHz > 0 ? damp(this.strideHz, freq, 7, fixedDt) : freq;
      this.gaitPhaseRad =
        (this.gaitPhaseRad + 2 * Math.PI * this.strideHz * fixedDt) % (2 * Math.PI);
    }

    // Each pair of legs gives its own shove, twice per stride.
    const strideNorm = preGrounded ? clamp(rawPlanarSpeed / maxSpeed, 0, 1) : 0;
    const surgeSpeed =
      preGrounded && hasMoveInput
        ? Math.sin(this.gaitPhaseRad * 2) * (boosting ? 0.7 : 0.42) * strideNorm
        : 0;

    const targetVelX = wishX * Math.max(0, maxSpeed + surgeSpeed);
    const targetVelZ = wishZ * Math.max(0, maxSpeed + surgeSpeed);

    let rate: number;
    if (!preGrounded) {
      rate = hasMoveInput ? cfg.airControlAccelerationRate : 0.85;
    } else if (hasMoveInput) {
      rate = boosting ? tuning.boostAccelRate : tuning.accelRate;
    } else {
      rate = cfg.decelerationRate;
    }
    const blend = 1 - Math.exp(-rate * fixedDt);

    const prevVelX = vel.x;
    const prevVelZ = vel.z;
    this.recoilSquashMeters = damp(this.recoilSquashMeters, 0, 11.5, fixedDt);

    const gapX = targetVelX - vel.x;
    const gapZ = targetVelZ - vel.z;
    if (this.skidding || pushedBack) {
      const grip = pushedBack ? RECOIL_FRICTION : hasMoveInput ? SKID_DRIVE : SKID_FRICTION;
      const share = Math.min(1, (grip * fixedDt) / Math.max(1e-4, Math.hypot(gapX, gapZ)));
      this.currentVelX = vel.x + gapX * share;
      this.currentVelZ = vel.z + gapZ * share;
    } else {
      // A sprinting machine drifts wide in a bend: sideways grip comes in later.
      const drift =
        boosting && preGrounded && rawPlanarSpeed > 6 ? 1 - Math.exp(-7.5 * fixedDt) : blend;
      const ux = vel.x / Math.max(rawPlanarSpeed, 1e-4);
      const uz = vel.z / Math.max(rawPlanarSpeed, 1e-4);
      const along = gapX * ux + gapZ * uz;
      this.currentVelX = vel.x + gapX * drift + ux * along * (blend - drift);
      this.currentVelZ = vel.z + gapZ * drift + uz * along * (blend - drift);
    }

    // Acceleration projections in mech local frame for chassis squat/dive/bank feel.
    const dvx = fixedDt > 0 ? (this.currentVelX - prevVelX) / fixedDt : 0;
    const dvz = fixedDt > 0 ? (this.currentVelZ - prevVelZ) / fixedDt : 0;
    const fwdX = -Math.sin(this.currentHeadingRad);
    const fwdZ = -Math.cos(this.currentHeadingRad);
    const rightX = Math.cos(this.currentHeadingRad);
    const rightZ = -Math.sin(this.currentHeadingRad);

    const rawFwdAccel = dvx * fwdX + dvz * fwdZ;
    const rawLatAccel = dvx * rightX + dvz * rightZ;
    this.forwardAccel = damp(this.forwardAccel, clamp(rawFwdAccel, -18, 18), 8, fixedDt);
    this.lateralTurnAccel = damp(this.lateralTurnAccel, clamp(rawLatAccel, -18, 18), 8, fixedDt);

    if (preGrounded) {
      this.coyoteTimer = 0.13;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - fixedDt);
    }

    // Touchdown shock absorption compression.
    let landingImpactIntensity = 0;
    if (!this.wasGrounded && preGrounded && this.prevVelY < -1.4) {
      landingImpactIntensity = clamp(-this.prevVelY / 10.5, 0.1, 1.0);
      this.landingSquashMeters = Math.max(this.landingSquashMeters, landingImpactIntensity * 0.23);
    }
    this.landingSquashMeters = damp(this.landingSquashMeters, 0, 11, fixedDt);

    // Pre-jump hydraulic windup squat -> ballistic catapult launch sequence.
    let jumpWindupStartedThisStep = false;
    let jumpLaunchedThisStep = false;

    if (
      this.jumpBufferTimer > 0 &&
      (preGrounded || this.coyoteTimer > 0) &&
      this.jumpWindupTimer <= 0
    ) {
      this.jumpWindupTimer = cfg.jumpWindupDurationSeconds;
      this.pendingJumpBoosted = command.boostHeld;
      this.jumpBufferTimer = 0;
      jumpWindupStartedThisStep = true;
    }

    let nextVelY = vel.y;
    // Compress the airborne beat for the player leap. The world still
    // integrates one gravity step and ordinary falls use the world default.
    if (this.jumping && !preGrounded && !cableHeld) {
      const gravityScale = vel.y > 0 ? cfg.jumpRiseGravityScale : cfg.jumpFallGravityScale;
      nextVelY += ENGINE_CONFIG.gravity.y * (gravityScale - 1) * fixedDt;
    }
    let windupProgress = 0;

    if (this.jumpWindupTimer > 0) {
      this.jumpWindupTimer = Math.max(0, this.jumpWindupTimer - fixedDt);
      windupProgress = 1 - this.jumpWindupTimer / cfg.jumpWindupDurationSeconds;

      if (this.jumpWindupTimer === 0) {
        const launchMult = this.pendingJumpBoosted ? cfg.boostJumpImpulseMultiplier : 1;
        nextVelY = tuning.jumpSpeedMps * launchMult;
        if (this.pendingJumpBoosted) {
          this.currentVelX += fwdX * cfg.boostJumpForwardKickMps;
          this.currentVelZ += fwdZ * cfg.boostJumpForwardKickMps;
        }
        this.coyoteTimer = 0;
        this.jumping = true;
        this.jumpAirTimer = 0.24;
        jumpLaunchedThisStep = true;
        windupProgress = 1;
      }
    }

    // Dynamic target suspension height across walk, run crouch, windup coil, and landing shock.
    const gaitBuoyancy =
      preGrounded && rawPlanarSpeed > 0.4
        ? boosting
          ? Math.cos(this.gaitPhaseRad * 2) * 0.03 * strideNorm
          : Math.cos(this.gaitPhaseRad * 2) * 0.02 * strideNorm
        : 0;
    const windupSquat = windupProgress * cfg.jumpWindupSquatMeters;
    const targetBodyY =
      rawSupportY +
      rideHeight +
      Math.min(boostCrouch, -0.2 * this.skid) +
      gaitBuoyancy +
      windupSquat -
      this.landingSquashMeters -
      this.recoilSquashMeters;

    let grounded = !jumpLaunchedThisStep && preGrounded;

    if (!jumpLaunchedThisStep && grounded) {
      this.jumping = false;
      const heightError = targetBodyY - pos.y;
      const springVelY = clamp(heightError * 15.5, -6.5, 9.0);
      // Compensate one step of Rapier gravity so equilibrium rests at targetBodyY.
      nextVelY = springVelY + Math.abs(ENGINE_CONFIG.gravity.y) * fixedDt;
    }

    let cable: CableSnapshot | undefined;
    if (this.grapples) {
      // A jump while a hook is out asks its winch to reel in.
      this.grapples.step(
        fixedDt,
        pos,
        grounded,
        jumpLaunchedThisStep || (!grounded && command.jumpPressed),
      );
      this.cableVelocity.set(this.currentVelX, nextVelY, this.currentVelZ);
      const held = this.grapples.constrain(
        fixedDt,
        pos,
        this.cableVelocity,
        vel,
        grounded,
        rigidBody.mass(),
        hasMoveInput ? wishX : 0,
        hasMoveInput ? wishZ : 0,
      );
      if (held.mode !== 'none' || held.arrived) {
        this.currentVelX = this.cableVelocity.x;
        this.currentVelZ = this.cableVelocity.z;
        nextVelY = this.cableVelocity.y;
        // The cable, not the jump, decides how it flies from here.
        this.jumping = false;
        cable = {
          mode: held.mode,
          tension: held.tension,
          pullX: held.direction.x,
          pullY: held.direction.y,
          pullZ: held.direction.z,
          arrived: held.arrived,
          mantled: held.mantled,
        };
      }
    }

    rigidBody.setLinvel({ x: this.currentVelX, y: nextVelY, z: this.currentVelZ }, true);

    // On a wall the feet stand on the wall, not the ground.
    const clinging = cable?.mode === 'cling';
    if (clinging) grounded = false;
    this.wasGrounded = grounded;
    this.prevVelY = vel.y;

    const planarSpeed = Math.hypot(this.currentVelX, this.currentVelZ);
    let jumpPhase: JumpPhase = 'none';
    if (this.jumpWindupTimer > 0 || jumpWindupStartedThisStep) {
      jumpPhase = 'windup';
    } else if (!grounded && !clinging) {
      if (nextVelY > 2.2) {
        jumpPhase = 'launch';
      } else if (nextVelY < -2.2) {
        jumpPhase = 'descent';
      } else {
        jumpPhase = 'apex';
      }
    }

    let locomotionState: MovementLocomotionState;
    if (jumpPhase === 'windup') {
      locomotionState = 'jump-windup';
    } else if (!grounded) {
      locomotionState = 'airborne';
    } else if (boosting && planarSpeed > 1.2) {
      locomotionState = 'run';
    } else if (planarSpeed > 0.35) {
      locomotionState = 'walk';
    } else {
      locomotionState = 'idle';
    }

    return {
      grounded,
      boosting,
      locomotionState,
      jumpPhase,
      jumpWindupProgress: windupProgress,
      jumpWindupStartedThisStep,
      jumpLaunchedThisStep,
      planarSpeed,
      verticalSpeedMps: nextVelY,
      groundClearanceMeters,
      gaitPhaseRad: this.gaitPhaseRad,
      velocityX: this.currentVelX,
      velocityZ: this.currentVelZ,
      yawRateRadPerSec: this.yawRateRadPerSec,
      turnRateRadPerSec: turnRate,
      skid: this.skid,
      desiredHeadingRad,
      supportGroundY: this.supportGroundY,
      terrainPitchDeg: this.terrainPitchDeg,
      terrainRollDeg: this.terrainRollDeg,
      landingImpactIntensity,
      forwardAccel: this.forwardAccel,
      lateralTurnAccel: this.lateralTurnAccel,
      cable,
    };
  }
}
