import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { LegionFootTarget, LegionRig } from '@/game/entities/enemies/LegionRig';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { clamp, damp } from '@/utils/math';

interface LegionStepState {
  readonly id: string;
  readonly gaitGroup: 0 | 1;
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
  stepDuration: number;
  stepLiftHeight: number;
  swingToePitchDeg: number;
}

const UP = new THREE.Vector3(0, 1, 0);

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Multi-leg alternating gait solver (biped, quadruped, hexapod tripod, octopod tetrapod)
 * with Rapier ground-raycast planting for Legion enemy walkers.
 */
export class LegionLocomotionSystem {
  onStepTouchdown?: () => void;
  private readonly physicsWorld: PhysicsWorld;
  private readonly excludeBody?: RAPIER.RigidBody;
  private readonly states = new Map<string, LegionStepState>();

  private readonly tempIdeal = new THREE.Vector3();
  private readonly tempHitPos = new THREE.Vector3();
  private readonly tempHitNorm = new THREE.Vector3();
  private readonly tempYawQuat = new THREE.Quaternion();
  private readonly feetTargets = new Map<string, LegionFootTarget>();

  private bobCompression = 0;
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

  reset(rig: LegionRig, rootPosition: THREE.Vector3, yawRad: number): void {
    this.states.clear();
    this.feetTargets.clear();
    this.tempYawQuat.setFromAxisAngle(UP, yawRad);

    for (const link of rig.links) {
      this.tempIdeal.copy(link.restSoleLocal).applyQuaternion(this.tempYawQuat).add(rootPosition);
      this.sampleGround(
        this.tempIdeal.x,
        this.tempIdeal.z,
        rootPosition.y,
        this.tempHitPos,
        this.tempHitNorm,
      );

      const state: LegionStepState = {
        id: link.id,
        gaitGroup: link.gaitGroup,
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
        stepDuration: 0.24,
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

    this.bobCompression = 0;
    this.initialized = true;
  }

  update(
    rig: LegionRig,
    params: {
      dt: number;
      rootPosition: THREE.Vector3;
      yawRad: number;
      velocityX: number;
      velocityZ: number;
      yawRateRadPerSec: number;
      terrainPitchDeg: number;
      terrainRollDeg: number;
      chassisOffsetY?: number;
    },
  ): void {
    if (!this.initialized) {
      this.reset(rig, params.rootPosition, params.yawRad);
    }

    const dt = Math.min(0.05, Math.max(0.0001, params.dt));
    const speed = Math.hypot(params.velocityX, params.velocityZ);
    this.tempYawQuat.setFromAxisAngle(UP, params.yawRad);
    this.bobCompression = damp(this.bobCompression, 0, 10, dt);

    const isBiped = rig.links.length <= 2;
    const rigScale = Math.max(1, rig.restChassisHeight / 1.55);
    const stepDuration = clamp((0.28 - speed * 0.012) * Math.sqrt(rigScale), 0.16, 0.42);
    const leadTime = clamp(stepDuration * 0.56, 0.08, 0.22);
    const triggerRadius = (isBiped ? 0.18 : speed > 0.3 ? 0.3 : 0.18) * rigScale;
    const baseLift = (isBiped ? 0.2 : 0.26) * rigScale;

    const errors = new Map<string, number>();
    const ideals = new Map<string, THREE.Vector3>();
    const predicted = new Map<string, THREE.Vector3>();

    for (const link of rig.links) {
      const state = this.states.get(link.id)!;
      const ideal = link.restSoleLocal
        .clone()
        .applyQuaternion(this.tempYawQuat)
        .add(params.rootPosition);
      ideals.set(link.id, ideal);

      const relX = ideal.x - params.rootPosition.x;
      const relZ = ideal.z - params.rootPosition.z;
      const turnX = relZ * params.yawRateRadPerSec * 0.18;
      const turnZ = -relX * params.yawRateRadPerSec * 0.18;

      predicted.set(
        link.id,
        new THREE.Vector3(
          ideal.x + params.velocityX * leadTime + turnX,
          ideal.y,
          ideal.z + params.velocityZ * leadTime + turnZ,
        ),
      );

      errors.set(
        link.id,
        Math.hypot(state.plantedWorldPos.x - ideal.x, state.plantedWorldPos.z - ideal.z),
      );
    }

    // Check if either alternating gait group is mid-swing (never overlap opposite groups).
    const groupBusy: [boolean, boolean] = [false, false];
    for (const s of this.states.values()) {
      if (s.isStepping) {
        groupBusy[s.gaitGroup] = true;
      }
    }

    const sortedLinks = [...rig.links].sort(
      (a, b) => (errors.get(b.id) ?? 0) - (errors.get(a.id) ?? 0),
    );
    for (const link of sortedLinks) {
      const state = this.states.get(link.id)!;
      const err = errors.get(link.id) ?? 0;
      const otherGroup: 0 | 1 = state.gaitGroup === 0 ? 1 : 0;
      if (!state.isStepping && err > triggerRadius && !groupBusy[otherGroup]) {
        // Trigger entire alternating group together so tripod/tetrapod gait stays synced.
        for (const memberLink of rig.links) {
          const member = this.states.get(memberLink.id)!;
          if (member.gaitGroup === state.gaitGroup && !member.isStepping) {
            const memberErr = errors.get(member.id) ?? 0;
            if (member.id === state.id || memberErr > triggerRadius * 0.4) {
              const tgt = predicted.get(member.id)!;
              this.sampleGround(
                tgt.x,
                tgt.z,
                params.rootPosition.y,
                this.tempHitPos,
                this.tempHitNorm,
              );
              member.isStepping = true;
              member.stepProgress = 0;
              member.stepDuration = stepDuration;
              member.stepLiftHeight = baseLift;
              member.stepStartPos.copy(member.plantedWorldPos);
              member.stepStartNormal.copy(member.plantedNormal);
              member.stepTargetPos.copy(this.tempHitPos);
              member.stepTargetNormal.copy(this.tempHitNorm);
            }
          }
        }
        groupBusy[state.gaitGroup] = true;
      }
    }

    let plantedThisTick = false;
    for (const link of rig.links) {
      const state = this.states.get(link.id)!;
      const ideal = ideals.get(link.id)!;
      const pred = predicted.get(link.id)!;

      if (state.isStepping) {
        state.stepProgress = Math.min(1, state.stepProgress + dt / state.stepDuration);
        if (state.stepProgress < 0.78) {
          this.sampleGround(
            pred.x,
            pred.z,
            params.rootPosition.y,
            this.tempHitPos,
            this.tempHitNorm,
          );
          state.stepTargetPos.lerp(this.tempHitPos, 0.35);
          state.stepTargetNormal.lerp(this.tempHitNorm, 0.35).normalize();
        }

        const t = smoothstep(state.stepProgress);
        const lift =
          state.stepLiftHeight + Math.abs(state.stepTargetPos.y - state.stepStartPos.y) * 0.4;
        state.outputSolePos.lerpVectors(state.stepStartPos, state.stepTargetPos, t);
        state.outputSolePos.y += Math.sin(Math.PI * state.stepProgress) * lift;
        state.outputNormal
          .lerpVectors(state.stepStartNormal, state.stepTargetNormal, t)
          .normalize();
        state.swingToePitchDeg = Math.sin(Math.PI * 2 * state.stepProgress) * 6.0;

        if (state.stepProgress >= 1) {
          state.isStepping = false;
          state.stepProgress = 1;
          state.plantedWorldPos.copy(state.stepTargetPos);
          state.plantedNormal.copy(state.stepTargetNormal);
          state.outputSolePos.copy(state.stepTargetPos);
          state.outputNormal.copy(state.stepTargetNormal);
          state.swingToePitchDeg = 0;
          this.bobCompression = Math.max(this.bobCompression, 0.025);
          plantedThisTick = true;
        }
      } else {
        const dx = state.plantedWorldPos.x - ideal.x;
        const dz = state.plantedWorldPos.z - ideal.z;
        const dist = Math.hypot(dx, dz);
        const maxTether = (isBiped ? 0.48 : 0.75) * rigScale;
        if (dist > maxTether && dist > 1e-4) {
          const pull = (dist - maxTether) / dist;
          state.plantedWorldPos.x -= dx * pull;
          state.plantedWorldPos.z -= dz * pull;
        }
        state.outputSolePos.copy(state.plantedWorldPos);
        state.outputNormal.copy(state.plantedNormal);
        state.swingToePitchDeg = 0;
      }

      this.feetTargets.set(link.id, {
        soleWorldPos: state.outputSolePos,
        worldNormal: state.outputNormal,
        swingToePitchDeg: state.swingToePitchDeg,
      });
    }

    rig.applyLocomotion({
      chassisHeightOffset: (params.chassisOffsetY ?? 0) - this.bobCompression,
      chassisPitchDeg: params.terrainPitchDeg,
      chassisRollDeg: params.terrainRollDeg,
      feet: this.feetTargets,
    });

    if (plantedThisTick && speed > 0.35) {
      this.onStepTouchdown?.();
    }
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
