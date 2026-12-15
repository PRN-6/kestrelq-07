import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { LIMITS, type KestrelRig, type WorldFootTarget } from '@/game/entities/mech/KestrelRig';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import {
  strideFrequency,
  type CableSnapshot,
  type JumpPhase,
} from '@/game/systems/movement/ProxyMovementSystem';
import { LEG_IDS, type LegId } from '@/types/mech';
import { clamp, damp, wrapAngleRadians } from '@/utils/math';

export interface QuadrupedLocomotionInput {
  readonly dt: number;
  readonly rootPosition: THREE.Vector3;
  readonly chassisYawRad: number;
  readonly velocityX: number;
  readonly velocityZ: number;
  readonly yawRateRadPerSec: number;
  readonly grounded: boolean;
  readonly brace?: boolean;
  readonly boosting: boolean;
  readonly suspensionCompressionMeters: number;
  readonly terrainPitchDeg: number;
  readonly terrainRollDeg: number;
  readonly forwardAccel: number;
  readonly lateralTurnAccel: number;
  readonly landingImpactIntensity: number;
  /** Above a quarter, the legs stop stepping and brace against the slide. */
  readonly skid?: number;
  readonly jumpPhase?: JumpPhase;
  readonly jumpWindupProgress?: number;
  readonly verticalSpeedMps?: number;
  readonly groundClearanceMeters?: number;
  readonly gaitPhaseRad?: number;
  readonly recoilPitchDeg?: number;
  readonly recoilRollDeg?: number;
  readonly recoilDropMeters?: number;
  /** A grapple cable reeling, towing or holding the hull up. */
  readonly cable?: CableSnapshot;
  /**
   * The model root's turn in the world. It is a plain yaw except while the
   * hull clings to a wall, when the root lies flat against it.
   */
  readonly frame?: THREE.Quaternion;
}

export interface FootPlant {
  readonly leg: LegId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly width: number;
  readonly length: number;
  readonly pressure: number;
}

export interface FootTouchdownEvent {
  readonly leg: LegId;
  readonly mode: 'walk' | 'run';
  readonly speed: number;
  readonly impactIntensity: number;
  readonly surface: 'terrain' | 'hard';
}

export interface StepLiftEvent {
  readonly leg: LegId;
  readonly mode: 'walk' | 'run';
  readonly speed: number;
}

interface LegStepState {
  touchedDown: boolean;
  /** The sliding foot has come far enough to score another mark in the mud. */
  scraped: boolean;
  dragged: number;
  touchdownImpact: number;
  readonly plantedWorldPos: THREE.Vector3;
  readonly plantedNormal: THREE.Vector3;
  readonly stepStartPos: THREE.Vector3;
  readonly stepStartNormal: THREE.Vector3;
  readonly stepTargetPos: THREE.Vector3;
  readonly stepTargetNormal: THREE.Vector3;
  readonly outputSolePos: THREE.Vector3;
  readonly outputNormal: THREE.Vector3;
  /** Where the foot left the ground on a jump: it keeps pushing there a moment. */
  readonly takeoffPos: THREE.Vector3;
  /** Where the foot was in the air when the machine landed; it eases down from there. */
  readonly landFrom: THREE.Vector3;
  /** Seconds since that landing. */
  landAge: number;
  /** Vertical speed of the drawn foot last frame, m/s, so a sudden skid can turn it round smoothly. */
  footSpeedY: number;
  lastFootY?: number;
  isStepping: boolean;
  stepProgress: number;
  swingBeats: number;
  stepMode: 'walk' | 'run';
  stepLiftHeight: number;
  swingToePitchDeg: number;
  startYaw: number;
  targetYaw: number;
  outputYaw: number;
}

// One beat between successive pair lifts. Both gaits scuttle on diagonal
// pairs. The sprint adds a moment with all four feet off the ground.
const GAITS = {
  walk: {
    pairs: [
      ['FL', 'RR'],
      ['FR', 'RL'],
    ],
    swingBeats: 1,
  },
  run: {
    pairs: [
      ['FL', 'RR'],
      ['FR', 'RL'],
    ],
    swingBeats: 1.48,
  },
} as const;

/** On a wall a foot lets go and moves on once it trails this far behind, in metres. */
const WALL_STRIDE = 0.55;
/** One step on a wall takes this long, in seconds; the foot lifts this far off it. */
const WALL_STEP_SECONDS = 0.2;
const WALL_STEP_LIFT = 0.3;
/** Diagonal pairs step together on a wall, as on the ground. */
const WALL_PAIR: Record<LegId, 0 | 1> = { FL: 0, RR: 0, FR: 1, RL: 1 };

/** How far the legs ahead of a slide reach out to meet it, in metres. */
const SKID_REACH = 0.42;
const SKID_SPLAY = 0.13;
const SCRAPE_METRES = 0.42;

/** After a jump leaves the ground the feet keep pushing on it this long, in seconds. */
const PUSH_OFF_SECONDS = 0.1;
/** Falling feet reach this far below their flight pose for ground coming up under them, in metres. */
const LANDING_REACH = 0.45;
/** Feet ease the last of the way onto the ground over this long after a landing, in seconds. */
const LANDING_BLEND_SECONDS = 0.07;
/**
 * The landing dip is a damped spring kicked downward, so the hull keeps
 * sinking through the touchdown instead of dropping in one frame. A full-force
 * landing starts it at this speed (m/s) and this pitch rate (deg/s).
 */
const LAND_SPRING_RAD_S = 12;
const LAND_DAMPING = 0.7;
const LAND_DIP_MPS = 3;
const LAND_PITCH_DEG_S = 76;
/** The jump crouch lets go at this rate after launch (1/s). */
const COIL_RELEASE = 24;

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = { x: 0, y: -1, z: 0 };

/** One step of a damped spring pulled to rest, split so low frame rates stay stable. */
function springToRest(value: number, velocity: number, dt: number): [number, number] {
  const steps = Math.ceil(dt / (1 / 240));
  const h = dt / steps;
  const k = LAND_SPRING_RAD_S;
  for (let i = 0; i < steps; i++) {
    velocity += (-k * k * value - 2 * LAND_DAMPING * k * velocity) * h;
    value += velocity * h;
  }
  return [value, velocity];
}

/**
 * Clamps like a rubber bump stop: unchanged well inside the range, then
 * easing into each end instead of hitting it in one frame.
 */
function cushion(value: number, lo: number, hi: number, knee: number): number {
  if (value < lo + knee) return lo + knee * Math.exp((value - lo - knee) / knee);
  if (value > hi - knee) return hi - knee * Math.exp((hi - knee - value) / knee);
  return value;
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Spider-like gait planner: a low scuttle on diagonal pairs, a faster one with
 * a flight phase for sprinting, and braced feet ploughing through a skid,
 * plus multi-stage jump kinematics (windup coil, launch kick, apex tuck, landing brace)
 * and Rapier terrain raycast foot-planting with hydraulic audio/imprint hooks.
 */
export class QuadrupedLocomotionSystem {
  onPlant?: (contact: FootPlant) => void;
  onFootTouchdown?: (event: FootTouchdownEvent) => void;
  onStepLift?: (event: StepLiftEvent) => void;
  /** A braced foot ploughs along the ground. Called a few times per metre. */
  onFootSlide?: (point: THREE.Vector3, strength: number) => void;

  private readonly physicsWorld: PhysicsWorld;
  private readonly excludeBody?: RAPIER.RigidBody;
  private readonly states: Record<LegId, LegStepState>;

  private readonly tempIdealWorld = new THREE.Vector3();
  private readonly tempLocalOffset = new THREE.Vector3();
  private readonly tempRayHitPos = new THREE.Vector3();
  private readonly tempRayHitNorm = new THREE.Vector3();
  private readonly tempYawQuat = new THREE.Quaternion();

  private readonly lastRoot = new THREE.Vector3();
  private readonly travel = new THREE.Vector3();
  private lastYaw = 0;
  private lastPhase?: number;
  private beatsUntilLift = 0;
  private nextPair: 0 | 1 = 0;
  private moving = false;
  private lastStepMode: 'walk' | 'run' = 'walk';
  private runBlend = 0;
  private brace = 0;
  private skid = 0;
  private sliding = false;
  private crouch = 0;
  private idleTime = 0;
  /** Weight shifts that follow the raised feet, eased so they never cut off in one frame. */
  private swingRollDeg = 0;
  private stridePitchDeg = 0;
  private settleTime = 1;
  private settleStrength = 0;
  private bobCompression = 0;
  private bobVelocity = 0;
  private airChassisPitchDeg = 0;
  private landingRecoilPitchDeg = 0;
  private landingPitchVelocity = 0;
  /** The jump crouch, held on briefly after launch so the hull uncoils. */
  private coil = 0;
  /**
   * Leaving or meeting the ground changes how the hull height is measured;
   * the difference is carried and fades out, so the hull never jumps a frame.
   */
  private heightCarry = 0;
  private lastHullY?: number;
  private hullSpeed = 0;
  private airTime = 0;
  /** This flight began with a jump, so the feet push off before they tuck. */
  private launched = false;
  /** The hull has started to follow the leap (once per jump). */
  private launchFollowed = false;
  private cablePitchDeg = 0;
  private cableRollDeg = 0;
  /** 0 free, 1 hanging from or reeled in on a grapple cable. */
  private cableHold = 0;
  /** The feet are on a wall: set on the first frame of a cling. */
  private onWall = false;
  private readonly wallNormal = new THREE.Vector3();
  private readonly wallLead = new THREE.Vector3();
  private wasGrounded = true;
  private initialized = false;

  constructor(physicsWorld: PhysicsWorld, excludeBody?: RAPIER.RigidBody) {
    this.physicsWorld = physicsWorld;
    this.excludeBody = excludeBody;

    const makeState = (): LegStepState => ({
      touchedDown: false,
      scraped: false,
      dragged: 0,
      touchdownImpact: 0,
      plantedWorldPos: new THREE.Vector3(),
      plantedNormal: new THREE.Vector3(0, 1, 0),
      stepStartPos: new THREE.Vector3(),
      stepStartNormal: new THREE.Vector3(0, 1, 0),
      stepTargetPos: new THREE.Vector3(),
      stepTargetNormal: new THREE.Vector3(0, 1, 0),
      outputSolePos: new THREE.Vector3(),
      outputNormal: new THREE.Vector3(0, 1, 0),
      takeoffPos: new THREE.Vector3(),
      landFrom: new THREE.Vector3(),
      landAge: Infinity,
      footSpeedY: 0,
      isStepping: false,
      stepProgress: 1,
      swingBeats: 1,
      stepMode: 'walk',
      startYaw: 0,
      targetYaw: 0,
      outputYaw: 0,
      stepLiftHeight: 0.28,
      swingToePitchDeg: 0,
    });

    this.states = {
      FL: makeState(),
      FR: makeState(),
      RL: makeState(),
      RR: makeState(),
    };
  }

  getSteppingLegsCount(): number {
    let count = 0;
    for (const id of LEG_IDS) {
      if (this.states[id].isStepping) count += 1;
    }
    return count;
  }

  getFootWorldPosition(id: LegId, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.states[id].outputSolePos);
  }

  reset(rig: KestrelRig, rootPosition: THREE.Vector3, chassisYawRad: number): void {
    this.tempYawQuat.setFromAxisAngle(UP, chassisYawRad);
    for (const link of rig.links) {
      const state = this.states[link.leg.id];
      this.computeIdealWorldFoot(
        link.restSoleLocal,
        rootPosition,
        this.tempYawQuat,
        this.tempIdealWorld,
      );
      this.sampleGroundAt(
        this.tempIdealWorld.x,
        this.tempIdealWorld.z,
        rootPosition.y,
        this.tempRayHitPos,
        this.tempRayHitNorm,
      );

      state.outputYaw = chassisYawRad;
      state.touchedDown = false;
      state.touchdownImpact = 0;
      state.plantedWorldPos.copy(this.tempRayHitPos);
      state.plantedNormal.copy(this.tempRayHitNorm);
      state.stepStartPos.copy(this.tempRayHitPos);
      state.stepStartNormal.copy(this.tempRayHitNorm);
      state.stepTargetPos.copy(this.tempRayHitPos);
      state.stepTargetNormal.copy(this.tempRayHitNorm);
      state.outputSolePos.copy(this.tempRayHitPos);
      state.outputNormal.copy(this.tempRayHitNorm);
      state.isStepping = false;
      state.stepProgress = 1;
      state.swingToePitchDeg = 0;
      state.landAge = Infinity;
      state.footSpeedY = 0;
      state.lastFootY = undefined;
    }

    this.lastRoot.copy(rootPosition);
    this.lastYaw = chassisYawRad;
    this.lastPhase = undefined;
    this.beatsUntilLift = 0;
    this.nextPair = 0;
    this.moving = false;
    this.lastStepMode = 'walk';
    this.runBlend = 0;
    this.brace = this.skid = this.crouch = 0;
    this.sliding = false;
    this.settleTime = 1;
    this.settleStrength = 0;
    this.bobCompression = this.bobVelocity = 0;
    this.swingRollDeg = this.stridePitchDeg = 0;
    this.airChassisPitchDeg = 0;
    this.landingRecoilPitchDeg = this.landingPitchVelocity = 0;
    this.coil = this.airTime = this.heightCarry = this.hullSpeed = 0;
    this.lastHullY = undefined;
    this.launched = this.launchFollowed = false;
    this.cablePitchDeg = this.cableRollDeg = this.cableHold = 0;
    this.onWall = false;
    this.wasGrounded = true;
    this.initialized = true;
  }

  update(rig: KestrelRig, input: QuadrupedLocomotionInput): void {
    if (!this.initialized) {
      this.reset(rig, input.rootPosition, input.chassisYawRad);
    }

    const dt = clamp(input.dt, 0.0001, ENGINE_CONFIG.maxFrameDeltaSeconds);
    this.travel.subVectors(input.rootPosition, this.lastRoot);
    this.lastRoot.copy(input.rootPosition);
    const speed = Math.hypot(this.travel.x, this.travel.z) / dt;
    const yawRate = wrapAngleRadians(input.chassisYawRad - this.lastYaw) / dt;
    this.lastYaw = input.chassisYawRad;
    const mode = input.boosting && speed > 1 ? 'run' : 'walk';
    this.runBlend = damp(this.runBlend, input.grounded && mode === 'run' ? 1 : 0, 14, dt);
    const jumpPhase: JumpPhase =
      input.jumpPhase ??
      (input.grounded
        ? 'none'
        : (input.verticalSpeedMps ?? 0) > 2.2
          ? 'launch'
          : (input.verticalSpeedMps ?? 0) < -2.2
            ? 'descent'
            : 'apex');
    const windup = clamp(input.jumpWindupProgress ?? 0, 0, 1);
    const bracing = input.brace && input.grounded && jumpPhase !== 'windup' && !input.boosting;
    this.brace = damp(this.brace, bracing ? 1 - smoothstep(speed / 6) : 0, bracing ? 9 : 14, dt);
    this.settleTime += dt;

    this.tempYawQuat.setFromAxisAngle(UP, input.chassisYawRad);

    for (const id of LEG_IDS) {
      this.states[id].touchedDown = this.states[id].scraped = false;
      this.states[id].touchdownImpact = 0;
    }
    const skid = input.grounded && jumpPhase !== 'windup' ? (input.skid ?? 0) : 0;
    this.skid = damp(this.skid, skid, 20, dt);
    this.crouch = damp(this.crouch, input.grounded ? smoothstep(speed / 7) : 0, 9, dt);
    this.idleTime += dt;

    const contactChanged = this.wasGrounded !== input.grounded;
    // Touchdown: every foot plants on the ground below it and the hull sinks into the landing.
    if (!this.wasGrounded && input.grounded) {
      const impact = clamp(input.landingImpactIntensity || 0.35, 0.15, 1.0);
      this.snapFeetOnTouchdown(rig, input, impact);
      this.settleTime = 0;
      this.settleStrength = impact;
      this.kickLanding(impact);
    } else if (this.wasGrounded && !input.grounded) {
      // Takeoff: a jump keeps its feet on the ground a moment while the legs extend.
      this.airTime = 0;
      this.launched = jumpPhase === 'launch' || (input.verticalSpeedMps ?? 0) > 2.2;
      this.launchFollowed = false;
      for (const id of LEG_IDS) this.states[id].takeoffPos.copy(this.states[id].outputSolePos);
    }
    this.wasGrounded = input.grounded;
    if (input.landingImpactIntensity > 0) this.kickLanding(input.landingImpactIntensity);
    // The body is flung up in one physics step. Once it visibly rises, the
    // hull trails it a beat while the legs straighten, spreading the kick.
    if (this.launched && !this.launchFollowed && !input.grounded && this.travel.y > 0) {
      this.launchFollowed = true;
      this.bobVelocity = Math.max(this.bobVelocity, 0.3 * (input.verticalSpeedMps ?? 6));
    }

    [this.bobCompression, this.bobVelocity] = springToRest(
      this.bobCompression,
      this.bobVelocity,
      dt,
    );
    [this.landingRecoilPitchDeg, this.landingPitchVelocity] = springToRest(
      this.landingRecoilPitchDeg,
      this.landingPitchVelocity,
      dt,
    );
    this.bobCompression = clamp(this.bobCompression, -0.08, 0.26);
    this.landingRecoilPitchDeg = clamp(this.landingRecoilPitchDeg, -1.5, 3.4);
    // The crouch lets go over a few frames instead of popping the hull up at launch.
    this.coil = jumpPhase === 'windup' ? windup : damp(this.coil, 0, COIL_RELEASE, dt);

    // A cable leans the hull toward its pull: hanging, the side it hangs
    // from rises; dragged on its feet, it braces back against the line.
    const cable = input.cable;
    let cablePitch = 0;
    let cableRoll = 0;
    let held = 0;
    let pullX = 0;
    let pullZ = 0;
    if (cable && cable.mode !== 'none' && cable.mode !== 'cling') {
      const cos = Math.cos(input.chassisYawRad);
      const sin = Math.sin(input.chassisYawRad);
      pullX = cos * cable.pullX - sin * cable.pullZ;
      pullZ = sin * cable.pullX + cos * cable.pullZ;
      const load = clamp(cable.tension, 0.3, 1);
      if (cable.mode === 'tow') {
        cablePitch = -3.2 * pullZ * load;
        cableRoll = -3 * pullX * load;
      } else {
        cablePitch = clamp(-pullZ * cable.pullY * 14, -8, 9) * load;
        cableRoll = clamp(pullX * cable.pullY * 12, -8, 8) * load;
        held = 1;
      }
    }
    this.cablePitchDeg = damp(this.cablePitchDeg, cablePitch, 6, dt);
    this.cableRollDeg = damp(this.cableRollDeg, cableRoll, 6, dt);
    this.cableHold = damp(this.cableHold, input.grounded ? 0 : held, 8, dt);

    const clinging = cable?.mode === 'cling' && input.frame !== undefined;
    if (!clinging) this.onWall = false;
    if (clinging) {
      this.sliding = false;
      this.moving = false;
      this.beatsUntilLift = 0;
      this.airChassisPitchDeg = damp(this.airChassisPitchDeg, 0, 10, dt);
      this.wallGait(rig, input, input.frame, dt);
    } else if (input.grounded) {
      this.airTime = 0;
      this.airChassisPitchDeg = damp(this.airChassisPitchDeg, 0, 14, dt);
      if (skid > 0.25) this.slideFeet(rig, input, dt, speed);
      else {
        this.sliding = false;
        this.updateGroundGait(rig, input, dt, speed, yawRate, mode, jumpPhase === 'windup');
      }
      this.easeFeetOntoGround(dt);
    } else {
      this.sliding = false;
      this.beatsUntilLift = 0;
      this.moving = false;
      this.airTime += dt;
      // The flight poses blend on vertical speed: push-off -> tuck at the top -> reach for the ground.
      const vy =
        input.verticalSpeedMps ?? (jumpPhase === 'launch' ? 6 : jumpPhase === 'descent' ? -6 : 0);
      const rising = smoothstep((vy - 1) / 5);
      const falling = smoothstep((-vy - 1) / 5);
      const hanging = 1 - rising - falling;
      const targetAirPitch = 5.9 * rising - 5.1 * falling + 0.4 * hanging;
      this.airChassisPitchDeg = damp(this.airChassisPitchDeg, targetAirPitch, 10, dt);

      const clearance = input.groundClearanceMeters ?? 2.0;
      const push = this.launched ? 1 - smoothstep(this.airTime / PUSH_OFF_SECONDS) : 0;

      for (const link of rig.links) {
        const id = link.leg.id;
        const isFront = id === 'FL' || id === 'FR';
        const isLeft = id === 'FL' || id === 'RL';
        const state = this.states[id];
        state.isStepping = false;
        state.outputYaw = input.chassisYawRad;

        this.computeIdealWorldFoot(
          link.restSoleLocal,
          input.rootPosition,
          this.tempYawQuat,
          this.tempIdealWorld,
        );

        // Rising: legs trail down and back from the push-off. At the top: a
        // compact fold under the hull. Falling: a wide brace reaching forward.
        let scaleXZ = 0.95 * rising + 0.84 * hanging + 1.1 * falling;
        let localZPush =
          0.28 * rising + (isFront ? -0.06 : 0.08) * hanging + (isFront ? -0.22 : 0.08) * falling;
        let localYOffset =
          -0.18 * rising + 0.23 * hanging - clamp(clearance - 0.1, 0.02, 0.18) * falling;
        let toeDeg = -11 * rising + 4 * hanging + 7 * falling;

        // On the cable the legs fold up out of the way and trail behind the
        // pull. Hanging still, they dangle lower.
        const hold = this.cableHold;
        let trail = 0;
        if (hold > 0.01 && cable?.mode === 'climb') {
          // Hauling over a lip: front feet reach up for the top, rear feet
          // shove down against the wall.
          scaleXZ += (1 - scaleXZ) * hold;
          localYOffset += ((isFront ? 0.42 : -0.2) - localYOffset) * hold;
          localZPush += ((isFront ? -0.45 : 0.22) - localZPush) * hold;
          toeDeg += ((isFront ? 14 : -9) - toeDeg) * hold;
        } else if (hold > 0.01) {
          const reeled = cable?.mode === 'reel';
          scaleXZ += ((reeled ? 0.82 : 0.9) - scaleXZ) * hold;
          localYOffset += ((reeled ? 0.3 : 0.04) - localYOffset) * hold;
          localZPush += (-pullZ * 0.34 + (isFront ? -0.05 : 0.07) - localZPush) * hold;
          toeDeg += ((reeled ? 10 : 3) - toeDeg) * hold;
          trail = -pullX * 0.3 * hold;
        }

        this.tempIdealWorld.x =
          input.rootPosition.x + (this.tempIdealWorld.x - input.rootPosition.x) * scaleXZ;
        this.tempIdealWorld.z =
          input.rootPosition.z + (this.tempIdealWorld.z - input.rootPosition.z) * scaleXZ;

        this.tempLocalOffset
          .set((isLeft ? -1 : 1) * 0.08 * falling + trail, localYOffset, localZPush)
          .applyQuaternion(this.tempYawQuat);
        this.tempIdealWorld.add(this.tempLocalOffset);

        // A foot never aims below the ground. Falling, it stretches down for
        // ground that is close, so the pads meet it before the hull lands.
        const ground = this.groundBelow(
          this.tempIdealWorld.x,
          this.tempIdealWorld.z,
          input.rootPosition.y + 2.2,
        );
        if (ground !== null) {
          const height = this.tempIdealWorld.y - ground;
          const reach = falling * (1 - hold) * smoothstep(2 - height / LANDING_REACH);
          this.tempIdealWorld.y = Math.max(
            ground,
            this.tempIdealWorld.y - Math.min(height, LANDING_REACH) * reach,
          );
        }

        // Carry the pose with the chassis first, so fast leaps cannot leave
        // the feet trailing behind in world space.
        const airLerp = 1 - Math.exp(-17 * dt);
        state.outputSolePos.add(this.travel).lerp(this.tempIdealWorld, airLerp);
        // Just after a jump the feet are still shoving on the ground.
        if (push > 0) state.outputSolePos.lerp(state.takeoffPos, push);
        state.outputNormal.set(0, 1, 0);
        state.swingToePitchDeg = damp(state.swingToePitchDeg, toeDeg, 12, dt);
        state.plantedWorldPos.copy(state.outputSolePos);
      }
    }

    // Build unified chassis posture from terrain slopes, inertia, gait wave, windup crouch, and recoil.
    const accelPitchDeg = clamp(input.forwardAccel * 0.34, -6.2, 5);
    const turnRollDeg = clamp(-input.lateralTurnAccel * 0.46, -8, 8);
    // Standing still, the suspension never quite rests.
    const idle = (1 - this.crouch) * (1 - this.brace);
    const idlePitchDeg = idle * 0.22 * Math.sin(this.idleTime * 1.7);
    const idleRollDeg = idle * 0.3 * Math.sin(this.idleTime * 1.13);

    this.lastPhase = input.gaitPhaseRad;

    // Weight transfers follow the actual raised feet, including on the
    // step where the pairs change between a trot and a bound.
    const arc = (id: LegId) => {
      const s = this.states[id];
      return s.isStepping ? Math.sin(Math.PI * s.stepProgress) ** 2 : 0;
    };
    const fl = arc('FL'),
      fr = arc('FR'),
      rl = arc('RL'),
      rr = arc('RR');
    this.swingRollDeg = damp(this.swingRollDeg, (fr - fl) * 0.85 + (rr - rl) * 0.25, 25, dt);
    this.stridePitchDeg = damp(this.stridePitchDeg, (fl + fr - rl - rr) * 1.1, 25, dt);
    const swingBalanceRoll = this.swingRollDeg;
    const stridePitchWaveDeg = this.stridePitchDeg - 3.1 * this.runBlend;

    const windupPitchDeg = -2.4 * this.coil;
    const recoilPitch = input.recoilPitchDeg ?? 0;
    const recoilRoll = input.recoilRollDeg ?? 0;
    const recoilDrop = input.recoilDropMeters ?? 0;
    const rebound =
      this.settleStrength * Math.exp(-7 * this.settleTime) * Math.sin(19 * this.settleTime);
    const totalHeightOffset =
      input.suspensionCompressionMeters -
      this.bobCompression -
      recoilDrop -
      this.crouch * 0.055 -
      this.brace * 0.19 -
      0.127 * rebound -
      this.coil * 0.082;
    const totalPitchDeg =
      input.terrainPitchDeg -
      accelPitchDeg +
      stridePitchWaveDeg +
      this.airChassisPitchDeg +
      windupPitchDeg -
      this.landingRecoilPitchDeg -
      3.8 * this.brace -
      3.5 * rebound +
      idlePitchDeg +
      recoilPitch +
      this.cablePitchDeg;
    const totalRollDeg =
      input.terrainRollDeg +
      turnRollDeg +
      swingBalanceRoll +
      idleRollDeg +
      recoilRoll +
      this.cableRollDeg;

    const feetTargets = {} as Record<LegId, WorldFootTarget>;
    for (const id of LEG_IDS) {
      const s = this.states[id];
      if (s.lastFootY !== undefined) s.footSpeedY = (s.outputSolePos.y - s.lastFootY) / dt;
      s.lastFootY = s.outputSolePos.y;
      feetTargets[id] = {
        soleWorldPos: s.outputSolePos,
        worldNormal: s.outputNormal,
        swingToePitchDeg: s.swingToePitchDeg,
        yawOffsetRad: clamp(wrapAngleRadians(s.outputYaw - input.chassisYawRad), -0.45, 0.45),
      };
    }

    // The rig stops the hull hard at its travel limits; arrive there softly.
    const heightOffset = cushion(totalHeightOffset, ...LIMITS.height, 0.09);
    this.heightCarry = damp(this.heightCarry, 0, 16, dt);
    // Carry on at the speed it had, so the hull neither jumps nor stalls a frame.
    if (contactChanged && !clinging && this.lastHullY !== undefined)
      this.heightCarry =
        this.lastHullY + this.hullSpeed * dt - (input.rootPosition.y + heightOffset);
    const hullY = input.rootPosition.y + heightOffset + this.heightCarry;
    if (this.lastHullY !== undefined) this.hullSpeed = (hullY - this.lastHullY) / dt;
    this.lastHullY = hullY;
    rig.applyLocomotion({
      chassisHeightOffset: heightOffset + this.heightCarry,
      chassisPitchDeg: cushion(totalPitchDeg, -11, 11, 3),
      chassisRollDeg: cushion(totalRollDeg, -11, 11, 3),
      feet: feetTargets,
    });

    // Fire contact events cleanly after world matrices reflect the final solved foot IK pose.
    if (input.grounded) {
      for (const { leg, sole } of rig.links) {
        const state = this.states[leg.id];
        if (!state.touchedDown && !state.scraped) continue;
        const matrix = leg.foot.matrixWorld.elements;
        const geometry =
          sole instanceof THREE.Mesh ? (sole.geometry as THREE.BufferGeometry) : undefined;
        if (geometry && !geometry.boundingBox) geometry.computeBoundingBox();
        const box = geometry?.boundingBox;
        const centerZ = box ? (box.min.z + box.max.z) * 0.5 : 0;
        const x = matrix[12] + matrix[8] * centerZ;
        const z = matrix[14] + matrix[10] * centerZ;
        const hit = this.physicsWorld.castRay(
          { x, y: state.plantedWorldPos.y + 0.55, z },
          { x: 0, y: -1, z: 0 },
          1.1,
          { filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER, excludeRigidBody: this.excludeBody },
        );

        const isTerrain =
          hit !== null &&
          hit.collider.collisionGroups() === COLLISION_GROUPS.TERRAIN &&
          hit.normal.y >= 0.55;

        if (this.onFootTouchdown && state.touchedDown) {
          this.onFootTouchdown({
            leg: leg.id,
            mode: state.stepMode,
            speed,
            impactIntensity: state.touchdownImpact,
            surface: isTerrain ? 'terrain' : 'hard',
          });
        }

        if (this.onPlant && isTerrain && hit) {
          this.onPlant({
            leg: leg.id,
            x,
            z,
            y: hit.point.y,
            yaw: Math.atan2(matrix[8], matrix[10]),
            width: box ? box.max.x - box.min.x : 0.46,
            length: box ? box.max.z - box.min.z : 0.32,
            pressure: clamp(0.74 + speed * 0.018 + input.landingImpactIntensity * 0.45, 0.74, 1.35),
          });
        }
      }
    }
  }

  /**
   * Feet on a wall: each foot holds its grip until the hull has climbed on
   * past it, then the diagonal pair lifts off the wall together and reaches
   * ahead. On the first frame every foot lets go of the ground and grabs the
   * wall, front feet first.
   */
  private wallGait(
    rig: KestrelRig,
    input: QuadrupedLocomotionInput,
    frame: THREE.Quaternion,
    dt: number,
  ): void {
    const n = this.wallNormal.set(0, 1, 0).applyQuaternion(frame);
    // Feet reach a little ahead of where the hull is going.
    this.wallLead
      .copy(this.travel)
      .multiplyScalar(0.12 / dt)
      .clampLength(0, 0.45);
    const grab = !this.onWall;
    this.onWall = true;
    const stepping = [false, false];
    for (const { leg } of rig.links) {
      const s = this.states[leg.id];
      if (s.isStepping) stepping[WALL_PAIR[leg.id]] = true;
    }
    for (const link of rig.links) {
      const id = link.leg.id;
      const s = this.states[id];
      const isFront = id === 'FL' || id === 'FR';
      s.outputYaw = input.chassisYawRad;
      this.computeIdealWorldFoot(
        link.restSoleLocal,
        input.rootPosition,
        frame,
        this.tempIdealWorld,
      );
      this.tempIdealWorld.add(this.wallLead);
      if (grab) {
        s.isStepping = true;
        s.stepStartPos.copy(s.outputSolePos);
        // Negative progress holds the rear feet back a moment.
        s.stepProgress = isFront ? 0 : -0.35;
      } else if (!s.isStepping) {
        const pair = WALL_PAIR[id];
        const far = s.plantedWorldPos.distanceTo(this.tempIdealWorld);
        if (far > 3 || (far > WALL_STRIDE && !stepping[1 - pair])) {
          s.isStepping = true;
          stepping[pair] = true;
          s.stepStartPos.copy(s.plantedWorldPos);
          s.stepProgress = 0;
        }
      }
      if (s.isStepping) {
        s.stepProgress += dt / WALL_STEP_SECONDS;
        s.stepTargetPos.copy(this.tempIdealWorld);
        const p = smoothstep(s.stepProgress);
        s.outputSolePos
          .lerpVectors(s.stepStartPos, s.stepTargetPos, p)
          .addScaledVector(n, WALL_STEP_LIFT * Math.sin(Math.PI * p));
        if (s.stepProgress >= 1) {
          s.isStepping = false;
          s.plantedWorldPos.copy(s.stepTargetPos);
          s.outputSolePos.copy(s.plantedWorldPos);
        }
      } else {
        s.outputSolePos.copy(s.plantedWorldPos);
      }
      s.outputNormal.copy(n);
      s.plantedNormal.copy(n);
      s.swingToePitchDeg = damp(s.swingToePitchDeg, s.isStepping ? 10 : 0, 14, dt);
    }
  }

  private snapFeetOnTouchdown(
    rig: KestrelRig,
    input: QuadrupedLocomotionInput,
    impact: number,
  ): void {
    this.tempYawQuat.setFromAxisAngle(UP, input.chassisYawRad);
    for (const link of rig.links) {
      const state = this.states[link.leg.id];
      this.computeIdealWorldFoot(
        link.restSoleLocal,
        input.rootPosition,
        this.tempYawQuat,
        this.tempIdealWorld,
      );
      // Plant slightly wider on heavy landing brace.
      this.tempIdealWorld.x =
        input.rootPosition.x +
        (this.tempIdealWorld.x - input.rootPosition.x) * (1.04 + impact * 0.055);
      this.tempIdealWorld.z =
        input.rootPosition.z +
        (this.tempIdealWorld.z - input.rootPosition.z) * (1.04 + impact * 0.055);
      // A pad already reaching down near that spot plants where it is: sliding
      // it across would read as skating. The settling steps tidy the stance.
      const out = state.outputSolePos;
      if (Math.hypot(out.x - this.tempIdealWorld.x, out.z - this.tempIdealWorld.z) < 0.45) {
        this.tempIdealWorld.x = out.x;
        this.tempIdealWorld.z = out.z;
      }

      this.sampleGroundAt(
        this.tempIdealWorld.x,
        this.tempIdealWorld.z,
        input.rootPosition.y,
        this.tempRayHitPos,
        this.tempRayHitNorm,
      );
      state.isStepping = false;
      state.outputYaw = input.chassisYawRad;
      state.stepMode = input.boosting ? 'run' : 'walk';
      state.touchedDown = true;
      state.touchdownImpact = impact;
      state.stepProgress = 1;
      state.plantedWorldPos.copy(this.tempRayHitPos);
      state.plantedNormal.copy(this.tempRayHitNorm);
      // The pad eases down from where it hung instead of teleporting.
      state.landFrom.copy(state.outputSolePos);
      state.landAge = 0;
      state.outputSolePos.copy(state.landFrom);
      state.outputNormal.copy(this.tempRayHitNorm);
      state.swingToePitchDeg = 0;
    }
  }

  /** Kicks the landing springs: the hull keeps sinking through the touchdown, nose dipping. */
  private kickLanding(impact: number): void {
    const force = clamp(impact, 0, 1);
    this.bobVelocity = Math.max(this.bobVelocity, force * LAND_DIP_MPS);
    this.landingPitchVelocity = Math.max(this.landingPitchVelocity, force * LAND_PITCH_DEG_S);
  }

  /** Pads still settling after a landing finish the last few centimetres smoothly. */
  private easeFeetOntoGround(dt: number): void {
    for (const id of LEG_IDS) {
      const s = this.states[id];
      if (s.landAge >= LANDING_BLEND_SECONDS) continue;
      s.landAge += dt;
      if (s.isStepping) {
        s.landAge = Infinity;
        continue;
      }
      const t = smoothstep(s.landAge / LANDING_BLEND_SECONDS);
      s.outputSolePos.lerpVectors(s.landFrom, s.plantedWorldPos, t);
    }
  }

  /** Height of walkable ground under a point, or null when there is none in range. */
  private groundBelow(x: number, z: number, fromY: number): number | null {
    const hit = this.physicsWorld.castRay({ x, y: fromY, z }, DOWN, 40, {
      solid: true,
      filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
      excludeRigidBody: this.excludeBody,
    });
    return hit && hit.normal.y >= 0.55 ? hit.point.y : null;
  }

  /** All four feet stay down, spread against the direction of travel. */
  private slideFeet(
    rig: KestrelRig,
    input: QuadrupedLocomotionInput,
    dt: number,
    speed: number,
  ): void {
    const pace = Math.max(0.1, Math.hypot(input.velocityX, input.velocityZ));
    const cos = Math.cos(input.chassisYawRad);
    const sin = Math.sin(input.chassisYawRad);
    const alongX = (cos * input.velocityX - sin * input.velocityZ) / pace;
    const alongZ = (sin * input.velocityX + cos * input.velocityZ) / pace;
    const settle = 1 - Math.exp(-19 * dt);
    const moved = Math.hypot(this.travel.x, this.travel.z);
    for (const { leg, restSoleLocal } of rig.links) {
      const s = this.states[leg.id];
      const facing =
        (restSoleLocal.x * alongX + restSoleLocal.z * alongZ) /
        Math.hypot(restSoleLocal.x, restSoleLocal.z);
      const reach = this.skid * SKID_REACH * clamp(facing * 1.5, -0.2, 1);
      this.tempLocalOffset
        .copy(restSoleLocal)
        .add(this.tempRayHitPos.set(alongX * reach, 0, alongZ * reach));
      this.tempLocalOffset.x += Math.sign(restSoleLocal.x) * SKID_SPLAY * this.skid;
      this.computeIdealWorldFoot(
        this.tempLocalOffset,
        input.rootPosition,
        this.tempYawQuat,
        this.tempIdealWorld,
      );
      s.outputSolePos.add(this.travel);
      s.outputSolePos.x += (this.tempIdealWorld.x - s.outputSolePos.x) * settle;
      s.outputSolePos.z += (this.tempIdealWorld.z - s.outputSolePos.z) * settle;
      this.sampleGroundAt(
        s.outputSolePos.x,
        s.outputSolePos.z,
        input.rootPosition.y,
        this.tempRayHitPos,
        this.tempRayHitNorm,
      );
      // A leg caught in mid-step stabs down into the ground, turning round
      // from its swing over a couple of frames rather than in one.
      s.footSpeedY = damp(s.footSpeedY, -(2.6 + s.stepLiftHeight * 6), 30, dt);
      s.outputSolePos.y = Math.max(this.tempRayHitPos.y, s.outputSolePos.y + s.footSpeedY * dt);
      const down = s.outputSolePos.y - this.tempRayHitPos.y < 0.01;
      if (down && s.isStepping) {
        s.touchedDown = true;
        s.touchdownImpact = 0.5;
        s.isStepping = false;
      }
      if (!down && !this.sliding) s.isStepping = true;
      s.stepProgress = 1;
      s.outputNormal.lerp(this.tempRayHitNorm, settle).normalize();
      s.outputYaw += wrapAngleRadians(input.chassisYawRad - s.outputYaw) * settle;
      s.swingToePitchDeg = damp(s.swingToePitchDeg, 0, 20, dt);
      s.plantedWorldPos.copy(s.outputSolePos);
      s.plantedNormal.copy(s.outputNormal);
      s.dragged += moved;
      if (down && s.dragged > SCRAPE_METRES) {
        s.dragged %= SCRAPE_METRES;
        s.scraped = true;
        this.onFootSlide?.(s.outputSolePos, clamp(speed / 16, 0.12, 1));
      }
    }
    this.sliding = true;
    this.moving = false;
    this.beatsUntilLift = 0.25;
  }

  private updateGroundGait(
    rig: KestrelRig,
    input: QuadrupedLocomotionInput,
    dt: number,
    speed: number,
    yawRate: number,
    mode: 'walk' | 'run',
    windup: boolean,
  ): void {
    const cfg = ENGINE_CONFIG.playerProxy;
    const running = mode === 'run';
    const moving = speed > 0.35 || Math.abs(yawRate) > 0.12;
    const cadence = strideFrequency(speed, running);

    // One revolution of the interpolated suspension clock is two beats.
    // Also support standalone rigs and turning in place, when the clock stops.
    const phaseDelta =
      input.gaitPhaseRad !== undefined && this.lastPhase !== undefined
        ? wrapAngleRadians(input.gaitPhaseRad - this.lastPhase) / Math.PI
        : 0;
    // The outside legs cover extra ground during turns. Also finish an
    // in-progress diagonal at walking stride length when boost engages.
    const walking = !running || this.lastStepMode === 'walk';
    const beatRate = Math.max(
      phaseDelta > 0 ? phaseDelta / dt : 2 * cadence,
      Math.min(13, speed * (walking ? 0.9 : 0.5) + Math.abs(yawRate) * 2.5),
    );
    const beats = Math.min(0.99, beatRate * dt);

    // Finish old swings before scheduling a new pair. Carry the fraction
    // past the boundary so a slower frame doesn't lengthen every stride.
    for (const id of LEG_IDS) {
      const s = this.states[id];
      if (!s.isStepping) continue;
      s.stepProgress += beats / s.swingBeats;
      if (s.stepProgress < 1 - 1e-6) continue;
      s.isStepping = false;
      s.touchedDown = true;
      s.touchdownImpact = s.stepMode === 'run' ? 0.55 : 0.25;
      s.plantedWorldPos.copy(s.stepTargetPos);
      s.plantedNormal.copy(s.stepTargetNormal);
      s.outputSolePos.copy(s.stepTargetPos);
      s.outputNormal.copy(s.stepTargetNormal);
      s.outputYaw = s.targetYaw;
      s.swingToePitchDeg = 0;
    }

    this.beatsUntilLift -= beats;
    // A landing holds the feet a beat, but a machine landing at a run keeps running.
    if (windup || this.settleTime <= 0.075 * (1 - smoothstep(speed / 9))) {
      this.beatsUntilLift = 0;
    } else if (this.beatsUntilLift <= 1e-6) {
      const index = moving ? this.nextPair : this.settlingPair(rig, input);
      const pair = index === undefined ? undefined : GAITS[mode].pairs[index];
      if (pair && pair.every((id) => !this.states[id].isStepping && !this.states[id].touchedDown)) {
        // Start from mid-stance when leaving idle or changing partners.
        const first = moving && !this.moving;
        const interval = first ? 0.56 : mode !== this.lastStepMode ? 0.82 : 1;
        this.lastStepMode = mode;
        for (const id of pair) {
          const s = this.states[id];
          s.isStepping = true;
          s.swingBeats = GAITS[mode].swingBeats - (1 - interval);
          s.stepProgress = clamp(-this.beatsUntilLift / s.swingBeats, 0, 0.8);
          s.stepMode = mode;
          s.stepLiftHeight = running
            ? 0.46
            : 0.14 + 0.21 * clamp(speed / cfg.baseMoveSpeedMps, 0, 1);
          if (first) s.stepLiftHeight *= 0.65;
          s.startYaw = s.outputYaw;
          s.stepStartPos.copy(s.outputSolePos);
          s.stepStartNormal.copy(s.plantedNormal);
          this.onStepLift?.({ leg: id, mode, speed });
        }
        this.nextPair = index === 0 ? 1 : 0;
        this.beatsUntilLift = Math.max(0, this.beatsUntilLift + interval);
      } else {
        this.beatsUntilLift = 0;
      }
    }

    this.moving = moving;
    this.poseSwings(rig, input, dt, speed, yawRate, beatRate);
  }

  private settlingPair(rig: KestrelRig, input: QuadrupedLocomotionInput): 0 | 1 | undefined {
    // Once stopped, finish any swing, then take short steps back to rest.
    if (this.getSteppingLegsCount()) return;
    let largestError = 0.055;
    let correction: 0 | 1 | undefined;
    for (const link of rig.links) {
      const id = link.leg.id;
      const foot = this.states[id].plantedWorldPos;
      this.stancePoint(id, link.restSoleLocal, input, 0, 0);
      const error = Math.hypot(foot.x - this.tempIdealWorld.x, foot.z - this.tempIdealWorld.z);
      if (error > largestError) {
        correction = id === 'FL' || id === 'RR' ? 0 : 1;
        largestError = error;
      }
    }
    return correction;
  }

  private stancePoint(
    id: LegId,
    rest: THREE.Vector3,
    input: QuadrupedLocomotionInput,
    yawLead: number,
    stride: number,
  ): void {
    const front = id === 'FL' || id === 'FR';
    const side = id === 'FL' || id === 'RL' ? -1 : 1;
    this.tempLocalOffset.copy(rest);
    // Both rigs can fold farther under the body than they can extend.
    // Centre the ground stroke inside that asymmetric range.
    this.tempLocalOffset.z += (front ? 0.13 : -0.1) * stride;
    this.tempLocalOffset.x += side * (front ? -0.23 : 0.14) * this.brace;
    this.tempLocalOffset.z += (front ? -0.19 : 0.21) * this.brace;
    this.tempYawQuat.setFromAxisAngle(UP, input.chassisYawRad + yawLead);
    this.computeIdealWorldFoot(
      this.tempLocalOffset,
      input.rootPosition,
      this.tempYawQuat,
      this.tempIdealWorld,
    );
  }

  private poseSwings(
    rig: KestrelRig,
    input: QuadrupedLocomotionInput,
    dt: number,
    speed: number,
    yawRate: number,
    beatRate: number,
  ): void {
    for (const { leg, restSoleLocal } of rig.links) {
      const s = this.states[leg.id];
      if (!s.isStepping) {
        // Changing partners can leave one pad waiting an extra half-step.
        // Unweight and recover it if it is outside the hip's travel.
        this.stancePoint(leg.id, restSoleLocal, input, 0, 0);
        const dx = this.tempIdealWorld.x - s.plantedWorldPos.x;
        const dz = this.tempIdealWorld.z - s.plantedWorldPos.z;
        const distance = Math.hypot(dx, dz);
        if (distance > 0.7 && this.moving && input.jumpPhase !== 'windup' && !s.touchedDown) {
          const excess = distance - 0.7;
          const recovery = excess / distance;
          s.outputSolePos.set(
            s.plantedWorldPos.x + dx * recovery,
            s.plantedWorldPos.y + 0.13 * smoothstep(excess / 0.45),
            s.plantedWorldPos.z + dz * recovery,
          );
        } else if (distance <= 0.7) {
          s.outputSolePos.copy(s.plantedWorldPos);
        }
        continue;
      }

      // Aim for the middle of the next support interval. Re-evaluate
      // while airborne for acceleration and steering, then lock on approach.
      const p = s.stepProgress;
      const running = s.stepMode === 'run';
      const remaining = ((1 - p) * s.swingBeats) / beatRate;
      const support = Math.min(
        (2 - GAITS[s.stepMode].swingBeats) / beatRate,
        1.08 / Math.max(speed, 0.1),
      );
      const lead = remaining + support * 0.5;
      const yawLead = clamp(yawRate * lead, -0.45, 0.45);
      const stride = clamp(speed * support, 0, 1) * (running ? 0.65 : 1);
      this.stancePoint(leg.id, restSoleLocal, input, yawLead, stride);
      if (p < 0.82) {
        this.tempIdealWorld.x += (this.travel.x * lead) / dt;
        this.tempIdealWorld.z += (this.travel.z * lead) / dt;
        this.sampleGroundAt(
          this.tempIdealWorld.x,
          this.tempIdealWorld.z,
          input.rootPosition.y,
          s.stepTargetPos,
          s.stepTargetNormal,
        );
        s.targetYaw = input.chassisYawRad + yawLead;
      }

      // The foot snaps up, carries across high and stabs back down.
      const t = smoothstep(p / 0.94);
      const arc = smoothstep(p / 0.36) * (1 - smoothstep((p - 0.58) / 0.42));
      const rise = Math.abs(s.stepTargetPos.y - s.stepStartPos.y);
      s.outputSolePos.lerpVectors(s.stepStartPos, s.stepTargetPos, t);
      s.outputSolePos.y += arc * (s.stepLiftHeight * (1 - 0.56 * this.brace) + rise * 0.45);
      const side = leg.id === 'FL' || leg.id === 'RL' ? -1 : 1;
      this.tempLocalOffset
        .set(side * (running ? 0.2 : 0.1) * arc, 0, 0)
        .applyQuaternion(this.tempYawQuat);
      s.outputSolePos.add(this.tempLocalOffset);
      s.outputNormal.lerpVectors(s.stepStartNormal, s.stepTargetNormal, t).normalize();
      s.outputYaw = s.startYaw + wrapAngleRadians(s.targetYaw - s.startYaw) * t;
      const front = leg.id === 'FL' || leg.id === 'FR';
      s.swingToePitchDeg = (front ? -1 : 1) * Math.sin(2 * Math.PI * p) * arc * (running ? 11 : 7);
    }
  }

  private computeIdealWorldFoot(
    restSoleLocal: THREE.Vector3,
    rootPos: THREE.Vector3,
    yawQuat: THREE.Quaternion,
    out: THREE.Vector3,
  ): void {
    out.copy(restSoleLocal).applyQuaternion(yawQuat).add(rootPos);
  }

  private sampleGroundAt(
    worldX: number,
    worldZ: number,
    referenceRootY: number,
    outPos: THREE.Vector3,
    outNormal: THREE.Vector3,
  ): void {
    const rayStartY = referenceRootY + 2.2;
    const hit = this.physicsWorld.castRay(
      { x: worldX, y: rayStartY, z: worldZ },
      { x: 0, y: -1, z: 0 },
      4.5,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
        excludeRigidBody: this.excludeBody,
      },
    );

    if (hit && hit.normal.y >= 0.55 && hit.point.y <= referenceRootY + 0.85) {
      outPos.set(hit.point.x, hit.point.y, hit.point.z);
      outNormal.set(hit.normal.x, hit.normal.y, hit.normal.z).normalize();
    } else {
      outPos.set(worldX, referenceRootY, worldZ);
      outNormal.set(0, 1, 0);
    }
  }
}
