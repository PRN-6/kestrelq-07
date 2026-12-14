import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import type { KestrelRig, WorldFootTarget } from '@/game/entities/mech/KestrelRig';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { strideFrequency, type JumpPhase } from '@/game/systems/movement/ProxyMovementSystem';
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
  readonly jumpPhase?: JumpPhase;
  readonly jumpWindupProgress?: number;
  readonly verticalSpeedMps?: number;
  readonly groundClearanceMeters?: number;
  readonly gaitPhaseRad?: number;
  readonly recoilPitchDeg?: number;
  readonly recoilRollDeg?: number;
  readonly recoilDropMeters?: number;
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
  touchdownImpact: number;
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
  swingBeats: number;
  stepMode: 'walk' | 'run';
  stepLiftHeight: number;
  swingToePitchDeg: number;
  startYaw: number;
  targetYaw: number;
  outputYaw: number;
}

// One beat between successive pair lifts. The trot transfers weight at
// touchdown. The bound has a brief suspension between fore and hind support.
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
      ['FL', 'FR'],
      ['RL', 'RR'],
    ],
    swingBeats: 1.48,
  },
} as const;

const UP = new THREE.Vector3(0, 1, 0);

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Dual-mode quadrupedal gait planner (diagonal trot walk + bounding gallop run)
 * plus multi-stage jump kinematics (windup coil, launch kick, apex tuck, landing brace)
 * and Rapier terrain raycast foot-planting with hydraulic audio/imprint hooks.
 */
export class QuadrupedLocomotionSystem {
  onPlant?: (contact: FootPlant) => void;
  onFootTouchdown?: (event: FootTouchdownEvent) => void;
  onStepLift?: (event: StepLiftEvent) => void;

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
  private settleTime = 1;
  private settleStrength = 0;
  private bobCompression = 0;
  private airChassisPitchDeg = 0;
  private landingRecoilPitchDeg = 0;
  private wasGrounded = true;
  private initialized = false;

  constructor(physicsWorld: PhysicsWorld, excludeBody?: RAPIER.RigidBody) {
    this.physicsWorld = physicsWorld;
    this.excludeBody = excludeBody;

    const makeState = (): LegStepState => ({
      touchedDown: false,
      touchdownImpact: 0,
      plantedWorldPos: new THREE.Vector3(),
      plantedNormal: new THREE.Vector3(0, 1, 0),
      stepStartPos: new THREE.Vector3(),
      stepStartNormal: new THREE.Vector3(0, 1, 0),
      stepTargetPos: new THREE.Vector3(),
      stepTargetNormal: new THREE.Vector3(0, 1, 0),
      outputSolePos: new THREE.Vector3(),
      outputNormal: new THREE.Vector3(0, 1, 0),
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
    }

    this.lastRoot.copy(rootPosition);
    this.lastYaw = chassisYawRad;
    this.lastPhase = undefined;
    this.beatsUntilLift = 0;
    this.nextPair = 0;
    this.moving = false;
    this.lastStepMode = 'walk';
    this.runBlend = 0;
    this.brace = 0;
    this.settleTime = 1;
    this.settleStrength = 0;
    this.bobCompression = 0;
    this.airChassisPitchDeg = 0;
    this.landingRecoilPitchDeg = 0;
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
      this.states[id].touchedDown = false;
      this.states[id].touchdownImpact = 0;
    }

    // Touchdown shock impact: snap all 4 feet wide onto sloped terrain and drive chassis squash.
    if (!this.wasGrounded && input.grounded) {
      const impact = clamp(input.landingImpactIntensity || 0.35, 0.15, 1.0);
      this.snapFeetOnTouchdown(rig, input, impact);
      this.settleTime = 0;
      this.settleStrength = impact;
      this.bobCompression = Math.min(0.25, Math.max(this.bobCompression, impact * 0.24));
      this.landingRecoilPitchDeg = Math.min(
        3.2,
        Math.max(this.landingRecoilPitchDeg, impact * 2.9),
      );
    }
    this.wasGrounded = input.grounded;

    if (input.landingImpactIntensity > 0) {
      this.bobCompression = Math.min(
        0.25,
        Math.max(this.bobCompression, input.landingImpactIntensity * 0.24),
      );
      this.landingRecoilPitchDeg = Math.min(
        3.2,
        Math.max(this.landingRecoilPitchDeg, input.landingImpactIntensity * 2.9),
      );
    }

    this.bobCompression = damp(this.bobCompression, 0, input.boosting ? 13 : 10, dt);
    this.landingRecoilPitchDeg = damp(this.landingRecoilPitchDeg, 0, 10, dt);

    if (input.grounded) {
      this.airChassisPitchDeg = damp(this.airChassisPitchDeg, 0, 14, dt);
      this.updateGroundGait(rig, input, dt, speed, yawRate, mode, jumpPhase === 'windup');
    } else {
      this.beatsUntilLift = 0;
      this.moving = false;
      // Airborne multi-stage jump kinematics: launch kick -> apex tuck -> descent brace.
      const targetAirPitch = jumpPhase === 'launch' ? 5.9 : jumpPhase === 'descent' ? -5.1 : 0.4;
      this.airChassisPitchDeg = damp(this.airChassisPitchDeg, targetAirPitch, 10, dt);

      const clearance = input.groundClearanceMeters ?? 2.0;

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

        let scaleXZ: number;
        let localZPush: number;
        let localYOffset: number;
        let toeDeg: number;

        if (jumpPhase === 'launch') {
          // Violent downward & trailing thruster push-off extension.
          scaleXZ = 0.95;
          localZPush = 0.28;
          localYOffset = -0.18;
          toeDeg = -11;
        } else if (jumpPhase === 'apex') {
          // Compact mid-air fold underneath hull armor.
          scaleXZ = 0.84;
          localZPush = isFront ? -0.06 : 0.08;
          localYOffset = 0.23;
          toeDeg = 4;
        } else {
          // Descent landing brace: wide stable reach forward/downward anticipating ground impact.
          scaleXZ = 1.1;
          localZPush = isFront ? -0.22 : 0.08;
          localYOffset = -clamp(Math.min(0.18, Math.max(0.02, clearance - 0.1)), 0.02, 0.18);
          toeDeg = 7;
        }

        this.tempIdealWorld.x =
          input.rootPosition.x + (this.tempIdealWorld.x - input.rootPosition.x) * scaleXZ;
        this.tempIdealWorld.z =
          input.rootPosition.z + (this.tempIdealWorld.z - input.rootPosition.z) * scaleXZ;

        this.tempLocalOffset
          .set((isLeft ? -1 : 1) * (jumpPhase === 'descent' ? 0.08 : 0), localYOffset, localZPush)
          .applyQuaternion(this.tempYawQuat);
        this.tempIdealWorld.add(this.tempLocalOffset);

        // Carry the pose with the chassis first, so fast leaps cannot leave
        // the feet trailing behind in world space.
        const airLerp = 1 - Math.exp(-17 * dt);
        state.outputSolePos.add(this.travel).lerp(this.tempIdealWorld, airLerp);
        state.outputNormal.set(0, 1, 0);
        state.swingToePitchDeg = damp(state.swingToePitchDeg, toeDeg, 12, dt);
        state.plantedWorldPos.copy(state.outputSolePos);
      }
    }

    // Build unified chassis posture from terrain slopes, inertia, gait wave, windup crouch, and recoil.
    const accelPitchDeg = clamp(input.forwardAccel * 0.22, -3.5, 3.5);
    const turnRollDeg = clamp(-input.lateralTurnAccel * 0.25, -4.5, 4.5);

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
    const swingBalanceRoll = (fr - fl) * 0.85 + (rr - rl) * 0.25;
    const stridePitchWaveDeg = (fl + fr - rl - rr) * 1.1 - 2.1 * this.runBlend;

    const windupPitchDeg = jumpPhase === 'windup' ? -2.4 * windup : 0;
    const recoilPitch = input.recoilPitchDeg ?? 0;
    const recoilRoll = input.recoilRollDeg ?? 0;
    const recoilDrop = input.recoilDropMeters ?? 0;
    const rebound =
      this.settleStrength * Math.exp(-7 * this.settleTime) * Math.sin(19 * this.settleTime);
    const totalHeightOffset =
      input.suspensionCompressionMeters -
      this.bobCompression -
      recoilDrop -
      this.brace * 0.19 -
      0.127 * rebound -
      windup * 0.082;
    const totalPitchDeg =
      input.terrainPitchDeg -
      accelPitchDeg +
      stridePitchWaveDeg +
      this.airChassisPitchDeg +
      windupPitchDeg -
      this.landingRecoilPitchDeg -
      3.8 * this.brace -
      3.5 * rebound +
      recoilPitch;
    const totalRollDeg = input.terrainRollDeg + turnRollDeg + swingBalanceRoll + recoilRoll;

    const feetTargets = {} as Record<LegId, WorldFootTarget>;
    for (const id of LEG_IDS) {
      const s = this.states[id];
      feetTargets[id] = {
        soleWorldPos: s.outputSolePos,
        worldNormal: s.outputNormal,
        swingToePitchDeg: s.swingToePitchDeg,
        yawOffsetRad: clamp(wrapAngleRadians(s.outputYaw - input.chassisYawRad), -0.45, 0.45),
      };
    }

    rig.applyLocomotion({
      chassisHeightOffset: totalHeightOffset,
      chassisPitchDeg: totalPitchDeg,
      chassisRollDeg: totalRollDeg,
      feet: feetTargets,
    });

    // Fire contact events cleanly after world matrices reflect the final solved foot IK pose.
    if (input.grounded) {
      for (const { leg, sole } of rig.links) {
        const state = this.states[leg.id];
        if (!state.touchedDown) continue;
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

        if (this.onFootTouchdown) {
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
      state.outputSolePos.copy(this.tempRayHitPos);
      state.outputNormal.copy(this.tempRayHitNorm);
      state.swingToePitchDeg = 0;
    }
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
    if (windup || this.settleTime <= 0.075) {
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
            ? 0.4
            : 0.12 + 0.15 * clamp(speed / cfg.baseMoveSpeedMps, 0, 1);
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

      const t = smoothstep(p);
      const arc = Math.sin(Math.PI * p) ** 2;
      const rise = Math.abs(s.stepTargetPos.y - s.stepStartPos.y);
      s.outputSolePos.lerpVectors(s.stepStartPos, s.stepTargetPos, t);
      s.outputSolePos.y += arc * (s.stepLiftHeight * (1 - 0.56 * this.brace) + rise * 0.45);
      const side = leg.id === 'FL' || leg.id === 'RL' ? -1 : 1;
      this.tempLocalOffset
        .set(side * (running ? 0.14 : 0.055) * arc, 0, 0)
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
