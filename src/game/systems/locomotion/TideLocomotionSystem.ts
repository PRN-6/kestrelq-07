import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { TideFootTarget, TideRig } from '@/game/entities/enemies/TideRig';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { clamp, damp } from '@/utils/math';

interface TideStepState {
  readonly id: string;
  readonly gaitGroup: 0 | 1;
  readonly restSoleLocal: THREE.Vector3;
  /** Which way the leg sits: -1 left / front, +1 right / rear. */
  readonly side: number;
  readonly end: number;
  readonly plantedWorldPos: THREE.Vector3;
  readonly plantedNormal: THREE.Vector3;
  readonly stepStartPos: THREE.Vector3;
  readonly stepStartNormal: THREE.Vector3;
  readonly stepTargetPos: THREE.Vector3;
  readonly stepTargetNormal: THREE.Vector3;
  readonly outputSolePos: THREE.Vector3;
  readonly outputNormal: THREE.Vector3;
  isStepping: boolean;
  stepProgress: number;
  stepLiftHeight: number;
  swingToePitchDeg: number;
}

export interface TideLocomotionParams {
  dt: number;
  rootPosition: THREE.Vector3;
  yawRad: number;
  velocityX: number;
  velocityZ: number;
  yawRateRadPerSec: number;
  terrainPitchDeg: number;
  terrainRollDeg: number;
  chassisOffsetY?: number;
}

const UP = new THREE.Vector3(0, 1, 0);
/** Share of a foot's travel (inside its joint stops) that a stride uses. */
const STRIDE_SHARE = 0.62;
/** Share of that travel a standing foot may reach before the swing must land. */
const REACH_SHARE = 0.86;
/** The calmest step, in seconds, for a machine the size of a scout. Bigger ones step slower. */
const RELAXED_STEP_SECONDS = 0.3;
const QUICKEST_STEP_SECONDS = 0.1;
/** Quickest a hurried swing will set down, in seconds. */
const HURRIED_LANDING_SECONDS = 0.06;
/** Below this foot speed (m/s) a machine is standing and only tidies its feet. */
const STANDING_FOOT_MPS = 0.18;
/** Footfall dip: spring stiffness (rad/s) and damping ratio. */
const DIP_SPRING = 16;
const DIP_DAMPING = 0.55;

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/** Like a clamp, but eases into each end rather than stopping dead on it. */
function cushion(value: number, lo: number, hi: number, knee: number): number {
  if (value < lo + knee) return lo + knee * Math.exp((value - lo - knee) / knee);
  if (value > hi - knee) return hi - knee * Math.exp((hi - knee - value) / knee);
  return value;
}

/**
 * Gait for the Tide walkers, any even number of legs. The two gait groups
 * (diagonal pairs, or alternating tripods) take turns on a beat that quickens
 * with the speed of the fastest foot, so every stride fits inside the hip
 * socket's travel and planted feet never have to slide. Each foot lands half a
 * stance ahead of its hip, turning included, so it passes under the hip
 * mid-stance. The hull dips on each footfall, shifts its weight off lifted
 * legs, leans into acceleration, sways out of turns and idles with a slow hum.
 */
export class TideLocomotionSystem {
  onStepTouchdown?: () => void;
  private readonly physicsWorld: PhysicsWorld;
  private readonly excludeBody?: RAPIER.RigidBody;
  private readonly states = new Map<string, TideStepState>();
  private readonly feetTargets = new Map<string, TideFootTarget>();

  private readonly tempIdeal = new THREE.Vector3();
  private readonly tempHitPos = new THREE.Vector3();
  private readonly tempHitNorm = new THREE.Vector3();
  private readonly tempYawQuat = new THREE.Quaternion();

  /**
   * How far (metres) every foot can travel from its rest spot, along the hull
   * and across it, before a joint reaches its stop.
   */
  private roomAlong = 0.6;
  private roomAcross = 0.3;
  private readonly tempBody = new THREE.Vector3();
  private readonly tempInvYaw = new THREE.Quaternion();
  private rigScale = 1;
  private activeGroup: 0 | 1 | null = null;
  private nextGroup: 0 | 1 = 0;
  private stepSeconds = RELAXED_STEP_SECONDS;
  /** How quickly the feet's travel rate is climbing, so a pulling-away machine steps in time. */
  private lastFootRate = 0;
  private footRateGrowth = 0;

  private dip = 0;
  private dipSpeed = 0;
  private weightRollDeg = 0;
  private weightPitchDeg = 0;
  private swayRollDeg = 0;
  private surgePitchDeg = 0;
  /** Velocity smoothed over a few frames, so physics steps don't jolt the lean. */
  private readonly smoothVelocity = new THREE.Vector3();
  private readonly lastVelocity = new THREE.Vector3();
  private walking = 0;
  private hum = 0;
  private initialized = false;

  constructor(physicsWorld: PhysicsWorld, excludeBody?: RAPIER.RigidBody) {
    this.physicsWorld = physicsWorld;
    this.excludeBody = excludeBody;
  }

  getSteppingLegsCount(): number {
    let count = 0;
    for (const state of this.states.values()) {
      if (state.isStepping) count += 1;
    }
    return count;
  }

  reset(rig: TideRig, rootPosition: THREE.Vector3, yawRad: number): void {
    this.states.clear();
    this.feetTargets.clear();
    this.tempYawQuat.setFromAxisAngle(UP, yawRad);
    this.rigScale = Math.max(1, rig.restChassisHeight / 1.55);

    this.roomAlong = this.measureRoom(rig, 0, 1);
    this.roomAcross = this.measureRoom(rig, 1, 0);

    for (const link of rig.links) {
      this.tempIdeal.copy(link.restSoleLocal).applyQuaternion(this.tempYawQuat).add(rootPosition);
      this.sampleGround(
        this.tempIdeal.x,
        this.tempIdeal.z,
        rootPosition.y,
        this.tempHitPos,
        this.tempHitNorm,
      );
      const state: TideStepState = {
        id: link.id,
        gaitGroup: link.gaitGroup,
        restSoleLocal: link.restSoleLocal.clone(),
        side: Math.sign(link.restSoleLocal.x) || 1,
        end: Math.sign(link.restSoleLocal.z) || 1,
        plantedWorldPos: this.tempHitPos.clone(),
        plantedNormal: this.tempHitNorm.clone(),
        stepStartPos: this.tempHitPos.clone(),
        stepStartNormal: this.tempHitNorm.clone(),
        stepTargetPos: this.tempHitPos.clone(),
        stepTargetNormal: this.tempHitNorm.clone(),
        outputSolePos: this.tempHitPos.clone(),
        outputNormal: this.tempHitNorm.clone(),
        isStepping: false,
        stepProgress: 1,
        stepLiftHeight: 0.24,
        swingToePitchDeg: 0,
      };
      this.states.set(link.id, state);
      this.feetTargets.set(link.id, {
        soleWorldPos: state.outputSolePos,
        worldNormal: state.outputNormal,
        swingToePitchDeg: 0,
      });
    }

    this.activeGroup = null;
    this.nextGroup = 0;
    this.stepSeconds = RELAXED_STEP_SECONDS * Math.sqrt(this.rigScale);
    this.lastFootRate = this.footRateGrowth = 0;
    this.dip = this.dipSpeed = 0;
    this.weightRollDeg = this.weightPitchDeg = this.swayRollDeg = this.surgePitchDeg = 0;
    this.smoothVelocity.set(0, 0, 0);
    this.lastVelocity.set(0, 0, 0);
    this.walking = 0;
    this.initialized = true;
  }

  update(rig: TideRig, params: TideLocomotionParams): void {
    if (!this.initialized) {
      this.reset(rig, params.rootPosition, params.yawRad);
    }

    const dt = Math.min(0.05, Math.max(0.0001, params.dt));
    const { velocityX: vx, velocityZ: vz, yawRateRadPerSec: yawRate } = params;
    const speed = Math.hypot(vx, vz);

    // How fast each foot's home spot moves under the hull, walking plus
    // turning: in metres, and in shares of the foot's travel per second.
    this.tempInvYaw.setFromAxisAngle(UP, -params.yawRad);
    const body = this.tempBody.set(vx, 0, vz).applyQuaternion(this.tempInvYaw);
    let footSpeed = 0;
    let footRate = 0;
    for (const s of this.states.values()) {
      const fx = body.x + yawRate * s.restSoleLocal.z;
      const fz = body.z - yawRate * s.restSoleLocal.x;
      footSpeed = Math.max(footSpeed, Math.hypot(fx, fz));
      footRate = Math.max(footRate, Math.hypot(fx / this.roomAcross, fz / this.roomAlong));
    }
    const moving = footSpeed > STANDING_FOOT_MPS;
    this.walking = damp(this.walking, moving ? 1 : 0, 6, dt);

    // One group swings while the other stands, so a stance lasts one step:
    // quick enough that the hip travels at most a full stride over a foot.
    const relaxed = RELAXED_STEP_SECONDS * Math.sqrt(this.rigScale);
    const stepSeconds = clamp(
      (2 * STRIDE_SHARE) / Math.max(footRate, 1e-3),
      QUICKEST_STEP_SECONDS,
      relaxed,
    );
    // Quicken at once; slow down gently.
    this.stepSeconds =
      stepSeconds < this.stepSeconds ? stepSeconds : damp(this.stepSeconds, stepSeconds, 10, dt);

    // The standing feet only stretch so far. If the hull will carry them past
    // that before the swing lands, the swing hurries down. A machine pulling
    // away is still gaining speed, so allow for that too.
    this.footRateGrowth = damp(
      this.footRateGrowth,
      Math.max(0, (footRate - this.lastFootRate) / dt),
      20,
      dt,
    );
    this.lastFootRate = footRate;
    const rate = Math.max(footRate, 0.05);
    const growth = this.footRateGrowth;
    let slack = Infinity;
    for (const s of this.states.values()) {
      if (s.isStepping) continue;
      const room = Math.max(0, REACH_SHARE - this.stretch(s, params));
      // Time to use up the room at this rate and growth: room = r·t + g·t²/2.
      const t =
        growth > 1e-3 ? (Math.sqrt(rate * rate + 2 * growth * room) - rate) / growth : room / rate;
      slack = Math.min(slack, t);
    }

    let landed = false;
    // Advance the group in the air.
    for (const s of this.states.values()) {
      if (!s.isStepping) continue;
      const rest = (1 - s.stepProgress) * this.stepSeconds;
      const left = Math.min(rest, Math.max(slack, HURRIED_LANDING_SECONDS));
      s.stepProgress = left <= dt ? 1 : s.stepProgress + ((1 - s.stepProgress) * dt) / left;
      if (s.stepProgress < 0.72) this.aimStep(s, params, (1 - s.stepProgress) * this.stepSeconds);
      this.poseSwing(s);
      if (s.stepProgress >= 1) {
        s.isStepping = false;
        s.plantedWorldPos.copy(s.stepTargetPos);
        s.plantedNormal.copy(s.stepTargetNormal);
        s.outputSolePos.copy(s.plantedWorldPos);
        s.outputNormal.copy(s.plantedNormal);
        s.swingToePitchDeg = 0;
        landed = true;
      }
    }
    if (this.activeGroup !== null && !this.anyStepping(this.activeGroup)) {
      this.activeGroup = null;
      // A footfall settles the hull a little; heavier when walking briskly.
      const weight = 0.3 + 0.7 * smoothstep(speed / 4);
      this.dipSpeed = Math.max(this.dipSpeed, 0.42 * Math.sqrt(this.rigScale) * weight);
    }

    // When nothing is in the air, the next group lifts: always while moving,
    // and at a standstill only to bring feet that strayed back under the hips.
    if (this.activeGroup === null) {
      const group = moving ? this.nextGroup : this.groupToTidy(params);
      if (group !== null) this.lift(group, params, moving, speed);
    }

    for (const s of this.states.values()) {
      if (s.isStepping) continue;
      // A planted foot holds still. Only a machine shoved past what its legs
      // can reach (a ram, a blast) drags a foot rather than tearing the leg off.
      const stretch = this.stretch(s, params);
      if (stretch > 1) {
        this.idealFoot(s, params, 0, this.tempIdeal);
        const pull = 1 - 1 / stretch;
        s.plantedWorldPos.x -= (s.plantedWorldPos.x - this.tempIdeal.x) * pull;
        s.plantedWorldPos.z -= (s.plantedWorldPos.z - this.tempIdeal.z) * pull;
      }
      s.outputSolePos.copy(s.plantedWorldPos);
      s.outputNormal.copy(s.plantedNormal);
      s.swingToePitchDeg = 0;
    }

    this.poseHull(rig, params, dt);

    if (landed && speed > 0.35) {
      this.onStepTouchdown?.();
    }
  }

  private anyStepping(group: 0 | 1): boolean {
    for (const s of this.states.values()) if (s.gaitGroup === group && s.isStepping) return true;
    return false;
  }

  /** At a standstill: the group whose feet strayed furthest, if any strayed far enough to bother. */
  private groupToTidy(params: TideLocomotionParams): 0 | 1 | null {
    let worst = 0.12;
    let group: 0 | 1 | null = null;
    for (const s of this.states.values()) {
      const stretch = this.stretch(s, params);
      if (stretch > worst) {
        worst = stretch;
        group = s.gaitGroup;
      }
    }
    return group;
  }

  /** How far a planted foot sits from its rest spot, as a share of its travel (1 = at a stop). */
  private stretch(s: TideStepState, params: TideLocomotionParams): number {
    this.idealFoot(s, params, 0, this.tempIdeal);
    this.tempInvYaw.setFromAxisAngle(UP, -params.yawRad);
    const off = this.tempIdeal
      .set(s.plantedWorldPos.x - this.tempIdeal.x, 0, s.plantedWorldPos.z - this.tempIdeal.z)
      .applyQuaternion(this.tempInvYaw);
    return Math.hypot(off.x / this.roomAcross, off.z / this.roomAlong);
  }

  /**
   * How far every leg's sole can move from rest along one hull axis, either
   * way, before some joint meets its stop, allowing for the hull to bob and
   * lean a little. Searched once per rig.
   */
  private measureRoom(rig: TideRig, ax: number, az: number): number {
    const probe = new THREE.Vector3();
    const sway = 0.07 * Math.sqrt(this.rigScale);
    let room = Infinity;
    for (const link of rig.links) {
      for (const sign of [-1, 1]) {
        for (const height of [-sway, 0, sway]) {
          let lo = 0;
          let hi = 3 * this.rigScale;
          for (let i = 0; i < 14; i++) {
            const mid = (lo + hi) / 2;
            probe.copy(link.restSoleLocal);
            probe.x += ax * sign * mid;
            probe.z += az * sign * mid;
            if (rig.reaches(link, probe, height)) lo = mid;
            else hi = mid;
          }
          room = Math.min(room, lo);
        }
      }
    }
    return clamp(room, 0.12, 3 * this.rigScale);
  }

  private lift(group: 0 | 1, params: TideLocomotionParams, moving: boolean, speed: number): void {
    // Short strides lift a little; full ones high, and big machines higher still.
    const stride = clamp((speed * this.stepSeconds) / (2 * STRIDE_SHARE * this.roomAlong), 0, 1);
    const lift = (0.12 + 0.16 * (moving ? 0.4 + 0.6 * stride : 0.5)) * this.rigScale;
    for (const s of this.states.values()) {
      if (s.gaitGroup !== group) continue;
      s.isStepping = true;
      s.stepProgress = 0;
      s.stepLiftHeight = lift;
      s.stepStartPos.copy(s.plantedWorldPos);
      s.stepStartNormal.copy(s.plantedNormal);
      this.aimStep(s, params, this.stepSeconds);
    }
    this.activeGroup = group;
    this.nextGroup = group === 0 ? 1 : 0;
  }

  /**
   * Where the foot should come down: under its hip half a stance after it
   * lands, so the hip passes over it mid-stance. Turning is predicted too.
   */
  private aimStep(s: TideStepState, params: TideLocomotionParams, remaining: number): void {
    const moving = Math.hypot(params.velocityX, params.velocityZ) > 0.05;
    const turning = Math.abs(params.yawRateRadPerSec) > 0.02;
    const ahead = remaining + (moving || turning ? this.stepSeconds * 0.5 : 0);
    this.idealFoot(s, params, ahead, this.tempIdeal);
    this.sampleGround(
      this.tempIdeal.x,
      this.tempIdeal.z,
      params.rootPosition.y,
      s.stepTargetPos,
      s.stepTargetNormal,
    );
  }

  /** The foot's home point `ahead` seconds from now, if the machine keeps going as it is. */
  private idealFoot(
    s: TideStepState,
    params: TideLocomotionParams,
    ahead: number,
    out: THREE.Vector3,
  ): void {
    this.tempYawQuat.setFromAxisAngle(UP, params.yawRad + params.yawRateRadPerSec * ahead);
    out.copy(s.restSoleLocal).applyQuaternion(this.tempYawQuat).add(params.rootPosition);
    out.x += params.velocityX * ahead;
    out.z += params.velocityZ * ahead;
  }

  /** Snaps up, carries across and sets down without sliding at either end. */
  private poseSwing(s: TideStepState): void {
    const p = s.stepProgress;
    const t = smoothstep(p / 0.9);
    const arc = smoothstep(p / 0.38) * (1 - smoothstep((p - 0.52) / 0.48));
    const rise = Math.abs(s.stepTargetPos.y - s.stepStartPos.y);
    s.outputSolePos.lerpVectors(s.stepStartPos, s.stepTargetPos, t);
    s.outputSolePos.y += arc * (s.stepLiftHeight + rise * 0.5);
    s.outputNormal.lerpVectors(s.stepStartNormal, s.stepTargetNormal, t).normalize();
    s.swingToePitchDeg = Math.sin(Math.PI * 2 * p) * arc * 7;
  }

  private poseHull(rig: TideRig, params: TideLocomotionParams, dt: number): void {
    // Footfall dip: a damped spring, so the hull sinks and recovers smoothly.
    const steps = Math.ceil(dt / (1 / 240));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.dipSpeed +=
        (-DIP_SPRING * DIP_SPRING * this.dip - 2 * DIP_DAMPING * DIP_SPRING * this.dipSpeed) * h;
      this.dip += this.dipSpeed * h;
    }

    // Weight comes off the lifted legs: the hull rolls and pitches toward the
    // feet still standing. Diagonal pairs mostly cancel; tripods sway.
    let roll = 0,
      pitch = 0,
      count = 0;
    for (const s of this.states.values()) {
      count += 1;
      if (!s.isStepping) continue;
      const arc = Math.sin(Math.PI * s.stepProgress) ** 2;
      roll += arc * s.side;
      pitch += arc * s.end;
    }
    const share = count > 0 ? 2 / count : 0;
    this.weightRollDeg = damp(this.weightRollDeg, roll * share * 1.6, 14, dt);
    this.weightPitchDeg = damp(this.weightPitchDeg, pitch * share * 1.1, 14, dt);

    // A heavy body lags its legs: the nose dips when braking and lifts when
    // pulling away, and the hull rolls outward in curves and dodges.
    const velocity = this.smoothVelocity;
    this.lastVelocity.copy(velocity);
    velocity.x = damp(velocity.x, params.velocityX, 10, dt);
    velocity.z = damp(velocity.z, params.velocityZ, 10, dt);
    this.tempInvYaw.setFromAxisAngle(UP, -params.yawRad);
    const accel = this.tempBody
      .subVectors(velocity, this.lastVelocity)
      .divideScalar(dt)
      .applyQuaternion(this.tempInvYaw);
    const scale = 1 / Math.sqrt(this.rigScale);
    this.surgePitchDeg = damp(this.surgePitchDeg, clamp(-accel.z * 0.3, -3, 3) * scale, 6, dt);
    this.swayRollDeg = damp(this.swayRollDeg, clamp(accel.x * 0.3, -4, 4) * scale, 6, dt);

    // Standing, the reactor hums through the frame.
    this.hum += dt;
    const idle = 1 - this.walking;
    const humPitch = idle * 0.25 * Math.sin(this.hum * 1.3);
    const humRoll = idle * 0.3 * Math.sin(this.hum * 0.9 + 1.1);

    rig.applyLocomotion({
      chassisHeightOffset: cushion((params.chassisOffsetY ?? 0) - this.dip, -0.28, 0.3, 0.08),
      chassisPitchDeg: cushion(
        params.terrainPitchDeg + this.weightPitchDeg + this.surgePitchDeg + humPitch,
        -12,
        12,
        3,
      ),
      chassisRollDeg: cushion(
        params.terrainRollDeg + this.weightRollDeg + this.swayRollDeg + humRoll,
        -12,
        12,
        3,
      ),
      feet: this.feetTargets,
    });
  }

  private sampleGround(
    worldX: number,
    worldZ: number,
    refY: number,
    outPos: THREE.Vector3,
    outNorm: THREE.Vector3,
  ): void {
    const hit = this.physicsWorld.castRay(
      { x: worldX, y: refY + 2.1, z: worldZ },
      { x: 0, y: -1, z: 0 },
      4.4,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
        excludeRigidBody: this.excludeBody,
      },
    );
    if (hit && hit.normal.y >= 0.55 && hit.point.y <= refY + 0.85) {
      outPos.set(hit.point.x, hit.point.y, hit.point.z);
      outNorm.set(hit.normal.x, hit.normal.y, hit.normal.z).normalize();
    } else {
      outPos.set(worldX, refY, worldZ);
      outNorm.set(0, 1, 0);
    }
  }
}
