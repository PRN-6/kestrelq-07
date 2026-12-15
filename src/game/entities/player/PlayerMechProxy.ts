import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import type { MechState, CableState } from '@/game/net/messages';
import type { MechMovementAudio } from '@/game/audio/MechMovementAudio';
import type { CameraController } from '@/game/camera/CameraController';
import type { CameraTargetProvider } from '@/game/camera/ThirdPersonCameraMode';
import type { EngineEntity } from '@/game/entities/Entity';
import { poseFor, type KestrelModels } from '@/game/entities/mech/KestrelRig';
import { PLAYER_MECH_CATALOG, type PlayerMechSpec } from '@/game/entities/mech/PlayerMechCatalog';
import type { InputManager } from '@/game/input/InputManager';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { CreatedPhysicsBody, PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { type ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { aimTurretAtWorldPoint } from '@/game/systems/combat/WeaponMountStub';
import { MinigunDrive, spreadFor } from '@/game/systems/combat/Minigun';
import { MechAbility } from '@/game/systems/combat/MechAbilities';
import { QuadrupedLocomotionSystem } from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import { CLING_GAP, GrappleSystem } from '@/game/systems/movement/GrappleSystem';
import {
  ProxyMovementSystem,
  type ProxyMovementResult,
} from '@/game/systems/movement/ProxyMovementSystem';
import type { ReticleTelemetry, Vector3Snapshot, WeaponId } from '@/types/engine';
import type { MechRigHandles } from '@/types/mech';
import { clamp, damp, dampAngleRadians, radToDeg, wrapAngleRadians } from '@/utils/math';

/** Moving the trigger from one gun to the other takes this long. */
const SWAP_SECONDS = 0.3;
/** The nose keeps facing the target this long after the last burst. */
const FACE_SECONDS = 0.9;
/** Barrels further off target than this keep spinning but hold their fire. */
const FIRING_ERROR = 0.22;
const UP = new THREE.Vector3(0, 1, 0);
const NO_TURN = new THREE.Quaternion();

export class PlayerMechProxy implements EngineEntity, CameraTargetProvider {
  readonly id = 'player-mech';
  readonly object3D: THREE.Group;

  private readonly stance = poseFor();
  private readonly physicsBody: CreatedPhysicsBody;
  private readonly movementSystem: ProxyMovementSystem;
  private readonly grapples: GrappleSystem;
  private readonly locomotionSystem: QuadrupedLocomotionSystem;
  private readonly input: InputManager;
  private readonly cameraController: CameraController;
  private readonly physicsWorld: PhysicsWorld;
  private readonly movementAudio?: MechMovementAudio;
  private readonly artillerySystem?: ArtillerySystem;

  private readonly prevPhysicsPos = new THREE.Vector3();
  private readonly currPhysicsPos = new THREE.Vector3();
  private readonly interpolatedPos = new THREE.Vector3();
  private readonly aimPoint = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3();
  private readonly rushDirection = new THREE.Vector3();
  private readonly aimRayOrigin = new THREE.Vector3();
  private readonly aimDeltaToMech = new THREE.Vector3();
  private readonly aimRayStart = new THREE.Vector3();
  private readonly tempBarrelImpact = new THREE.Vector3();
  private readonly tempProjectedNdc = new THREE.Vector3();
  private readonly tempMuzzlePos = new THREE.Vector3();
  private readonly tempMuzzleQuat = new THREE.Quaternion();
  private readonly tempMuzzleDir = new THREE.Vector3();

  private chassisYaw = 0;
  private previousYaw = 0;
  private previousGaitPhase = 0;
  private activeLod = 0;
  private currentSpeedMps = 0;
  private grounded = true;
  private visualGroundY = 0;
  private pendingLandingImpact = 0;
  private landingDust = 0;
  private barrelRecoilMeters = 0;
  private recoilPitchDeg = 0;
  private recoilRollDeg = 0;
  private shotAge = 1;
  private cameraRecoilFovOffset = 0;
  private downed = false;
  readonly minigun = new MinigunDrive();
  readonly ability: MechAbility;
  private weapon: WeaponId = 'cannon';
  private swapTimer = 0;
  private faceTimer = 0;
  private burstRemaining = 0;
  private burstTimer = 0;
  private minigunError = 0;
  private gunShake = 0;
  /** Seconds since a grapple pod fired, and which side it was on. */
  private hookKickAge = 1;
  private hookKickSide = 0;
  private wasReeling = false;
  /** 0 standing upright, 1 lying flat on a wall with the feet on it. */
  private clingBlend = 0;
  private readonly wallNormal = new THREE.Vector3(0, 0, 1);
  private readonly wallBasis = new THREE.Matrix4();
  private readonly wallQuat = new THREE.Quaternion();
  private readonly yawQuat = new THREE.Quaternion();
  private readonly tiltQuat = new THREE.Quaternion();
  private readonly tiltOffset = new THREE.Vector3();
  private readonly wallUp = new THREE.Vector3();
  private readonly wallAcross = new THREE.Vector3();
  /** The model's root and its turn in the world, as the leg solver sees them. */
  private readonly footRoot = new THREE.Vector3();
  private readonly footFrame = new THREE.Quaternion();
  private latestMovement: ProxyMovementResult = {
    grounded: true,
    boosting: false,
    locomotionState: 'idle',
    jumpPhase: 'none',
    jumpWindupProgress: 0,
    jumpWindupStartedThisStep: false,
    jumpLaunchedThisStep: false,
    planarSpeed: 0,
    verticalSpeedMps: 0,
    groundClearanceMeters: 0,
    gaitPhaseRad: 0,
    velocityX: 0,
    velocityZ: 0,
    yawRateRadPerSec: 0,
    turnRateRadPerSec: 0,
    skid: 0,
    desiredHeadingRad: null,
    supportGroundY: 0,
    terrainPitchDeg: 0,
    terrainRollDeg: 0,
    landingImpactIntensity: 0,
    forwardAccel: 0,
    lateralTurnAccel: 0,
  };
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    physicsWorld: PhysicsWorld,
    input: InputManager,
    cameraController: CameraController,
    readonly models: KestrelModels,
    onPlant?: QuadrupedLocomotionSystem['onPlant'],
    movementAudio?: MechMovementAudio,
    artillerySystem?: ArtillerySystem,
    readonly spec: PlayerMechSpec = PLAYER_MECH_CATALOG.q07,
  ) {
    this.physicsWorld = physicsWorld;
    this.input = input;
    this.cameraController = cameraController;
    this.movementAudio = movementAudio;
    this.artillerySystem = artillerySystem;
    this.ability = new MechAbility(spec.id);
    this.artillerySystem?.setWeaponSpec(spec.weapon);

    this.object3D = models.object;
    scene.add(this.object3D);

    const spawn = ENGINE_CONFIG.playerProxy.spawnPosition;
    this.physicsBody = physicsWorld.createQuadrupedChassisBody(spawn);

    this.prevPhysicsPos.set(spawn.x, spawn.y, spawn.z);
    this.currPhysicsPos.set(spawn.x, spawn.y, spawn.z);

    this.grapples = new GrappleSystem(scene, physicsWorld);
    this.movementSystem = new ProxyMovementSystem(physicsWorld, this.grapples, spec.movement);
    this.locomotionSystem = new QuadrupedLocomotionSystem(physicsWorld, this.physicsBody.rigidBody);
    this.locomotionSystem.onPlant = (contact) => {
      onPlant?.(contact);
      const state = this.latestMovement;
      this.artillerySystem?.effects.footfall(
        contact,
        state.velocityX,
        state.velocityZ,
        this.landingDust,
      );
    };
    this.locomotionSystem.onFootSlide = (point, strength) => {
      const { velocityX, velocityZ } = this.latestMovement;
      this.artillerySystem?.effects.skid(point, velocityX, velocityZ, strength);
      this.movementAudio?.onSkid(strength);
      this.cameraController.addShake(0.012 * strength);
    };
    this.locomotionSystem.onStepLift = (ev) => {
      this.movementAudio?.onStepLift(ev);
    };
    this.locomotionSystem.onFootTouchdown = (ev) => {
      this.movementAudio?.onFootTouchdown(ev);
      if (ev.mode === 'run') {
        this.cameraController.addShake(0.011);
      }
    };

    this.resetToSpawn();
  }

  get rig(): MechRigHandles {
    return this.models.rig.handles;
  }

  get speedMps(): number {
    return this.currentSpeedMps;
  }

  get isGrounded(): boolean {
    return this.grounded;
  }

  get selectedWeapon(): WeaponId {
    return this.weapon;
  }

  get canScope(): boolean {
    return this.spec.id === 'sniper' && this.weapon === 'cannon' && !this.downed;
  }

  selectWeapon(next: WeaponId): void {
    if (this.disposed || this.weapon === next) return;
    this.weapon = next;
    this.swapTimer = SWAP_SECONDS;
    this.movementAudio?.playWeaponSwap();
  }

  get steppingLegsCount(): number {
    return this.locomotionSystem.getSteppingLegsCount();
  }

  getPositionSnapshot(): Vector3Snapshot {
    return {
      x: this.object3D.position.x,
      y: this.object3D.position.y,
      z: this.object3D.position.z,
    };
  }

  getWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.object3D.position);
  }

  getExcludeRigidBody(): RAPIER.RigidBody | undefined {
    return this.physicsBody.rigidBody;
  }

  /** The same pose parameters feed the other pilots' leg solvers. */
  networkState(hull: number): MechState {
    const m = this.latestMovement;
    const clampedHull = Math.round(clamp(hull, 0, 100));
    const cable = (c: GrappleSystem['left']): CableState => ({
      state: c.state,
      anchor: c.tip.toArray(),
    });
    return {
      position: this.object3D.position.toArray(),
      yaw: this.object3D.rotation.y,
      velocityX: m.velocityX,
      velocityZ: m.velocityZ,
      yawRate: m.yawRateRadPerSec,
      grounded: m.grounded,
      boosting: m.boosting,
      bracing: this.input.isActionHeld('aim'),
      hull: clampedHull,
      down: clampedHull <= 0,
      jumpPhase: m.jumpPhase,
      windup: m.jumpWindupProgress,
      verticalSpeed: m.verticalSpeedMps,
      clearance: m.groundClearanceMeters,
      gaitPhase: m.gaitPhaseRad,
      terrainPitch: m.terrainPitchDeg,
      terrainRoll: m.terrainRollDeg,
      forwardAccel: m.forwardAccel,
      turnAccel: m.lateralTurnAccel,
      skid: m.skid,
      suspension: m.grounded
        ? clamp(
            this.interpolatedPos.y -
              ENGINE_CONFIG.playerProxy.chassisHoverHeight -
              this.visualGroundY,
            -0.26,
            0.28,
          )
        : 0,
      traverse: this.stance.traverse,
      elevation: this.stance.elevation,
      minigun: {
        traverse: this.models.minigun.traverse,
        elevation: this.models.minigun.elevation,
        spin: this.minigun.spin,
        firing: this.minigun.firing && this.minigunError < FIRING_ERROR && !this.downed,
      },
      cables: [cable(this.grapples.left), cable(this.grapples.right)],
    };
  }

  setDowned(down: boolean): void {
    if (this.downed === down || this.disposed) return;
    this.downed = down;
    this.physicsBody.rigidBody.setEnabled(!down);
    if (down) {
      this.physicsBody.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.grapples.reset();
      this.ability.reset();
      this.minigun.reset();
      this.burstRemaining = 0;
      this.burstTimer = 0;
      this.cameraController.setRush(0);
      this.cameraController.setBank(0);
      this.movementAudio?.stopContinuous();
    }
  }

  /** Where the gun in use points right now. */
  get gunDirection(): THREE.Vector3 {
    return this.tempMuzzleDir;
  }

  /** `at` replaces the usual starting line, for example inside a fortress. */
  resetToSpawn(seat = 0, at?: Vector3Snapshot): void {
    this.downed = false;
    this.ability.reset();
    this.minigun.reset();
    this.burstRemaining = 0;
    this.burstTimer = 0;
    this.swapTimer = this.faceTimer = this.gunShake = 0;
    this.hookKickAge = 1;
    this.hookKickSide = 0;
    this.wasReeling = false;
    this.clingBlend = 0;
    const spawn = { ...ENGINE_CONFIG.playerProxy.spawnPosition };
    if (at) Object.assign(spawn, at);
    else if (seat > 0) {
      spawn.x = seat === 3 ? 0 : seat === 1 ? -2.7 : 2.7;
      spawn.z += seat === 3 ? 12 : 6;
    }
    this.physicsBody.rigidBody.setEnabled(true);
    this.physicsBody.rigidBody.setTranslation(spawn, true);
    this.physicsBody.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPhysicsPos.set(spawn.x, spawn.y, spawn.z);
    this.currPhysicsPos.set(spawn.x, spawn.y, spawn.z);
    this.chassisYaw = 0;
    this.previousYaw = 0;
    this.previousGaitPhase = 0;
    this.currentSpeedMps = 0;
    this.grounded = true;
    this.visualGroundY = 0;
    this.pendingLandingImpact = 0;
    this.barrelRecoilMeters = 0;
    this.recoilPitchDeg = 0;
    this.recoilRollDeg = 0;
    this.shotAge = 1;
    this.cameraRecoilFovOffset = 0;
    this.movementAudio?.stopContinuous();
    this.latestMovement = {
      grounded: true,
      boosting: false,
      locomotionState: 'idle',
      jumpPhase: 'none',
      jumpWindupProgress: 0,
      jumpWindupStartedThisStep: false,
      jumpLaunchedThisStep: false,
      planarSpeed: 0,
      verticalSpeedMps: 0,
      groundClearanceMeters: 0,
      gaitPhaseRad: 0,
      velocityX: 0,
      velocityZ: 0,
      yawRateRadPerSec: 0,
      turnRateRadPerSec: 0,
      skid: 0,
      desiredHeadingRad: null,
      supportGroundY: 0,
      terrainPitchDeg: 0,
      terrainRollDeg: 0,
      landingImpactIntensity: 0,
      forwardAccel: 0,
      lateralTurnAccel: 0,
    };

    this.movementSystem.reset(0, 0);
    Object.assign(this.stance, poseFor());
    this.models.rig.apply(this.stance);

    this.object3D.position.set(spawn.x, 0, spawn.z);
    this.object3D.rotation.y = 0;
    this.object3D.updateMatrixWorld(true);
    this.locomotionSystem.reset(this.models.rig, this.object3D.position, 0);
  }

  fixedUpdate(fixedDt: number): void {
    if (this.disposed || this.downed) {
      return;
    }

    const pos = this.physicsBody.rigidBody.translation();
    this.prevPhysicsPos.set(pos.x, pos.y, pos.z);

    const moveInput = this.input.getMoveAxis();
    const activate = this.input.consumeFixedPress('ability');
    if (
      this.ability.step(fixedDt, activate && this.cameraController.activeMode !== 'debug-orbit')
    ) {
      if (this.ability.active('q07')) {
        this.minigun.heat = 0;
        this.minigun.overheated = false;
      }
      this.artillerySystem?.effects.ventSteam(this.models.minigun.aim.muzzle);
      this.movementAudio?.playWeaponSwap();
    }
    const dash = this.ability.active('striker');
    const boostHeld = dash || this.input.isActionHeld('boost');
    const jumpPressed = this.input.consumeFixedPress('jump');
    const left = this.input.consumeFixedPress('grappleLeft');
    const right = this.input.consumeFixedPress('grappleRight');
    if (left || right) {
      const eye = this.cameraController.getUnshakenPosition(this.aimRayOrigin);
      const aim = this.cameraController.getAimDirection(this.aimDir);
      for (const [pressed, cable, side] of [
        [left, this.grapples.left, -1],
        [right, this.grapples.right, 1],
      ] as const) {
        if (!pressed) continue;
        const wasOut = cable.state !== 'ready' && cable.state !== 'miss';
        cable.toggle(this.rig.chassis, eye, aim);
        if (wasOut) continue;
        // The charge kicks the pod back and rocks the hull on its legs.
        this.hookKickAge = 0;
        this.hookKickSide = side;
        this.cameraController.addShake(0.035);
        this.artillerySystem?.effects.ventSteam(cable.mount);
        this.movementAudio?.playGrapple('fire');
      }
    }

    if (this.input.consumeFixedPress('swapWeapon'))
      this.selectWeapon(this.weapon === 'cannon' ? 'minigun' : 'cannon');
    if (this.input.consumeFixedPress('selectCannon')) this.selectWeapon('cannon');
    if (this.input.consumeFixedPress('selectMinigun')) this.selectWeapon('minigun');
    this.swapTimer = Math.max(0, this.swapTimer - fixedDt);
    const fireRequested =
      this.input.isActionPressed('primaryFire') || this.input.isActionHeld('primaryFire');
    const aiming = this.input.isActionHeld('aim');
    // The nose gun only swings so far, so the whole machine turns with it and
    // the legs carry it sideways.
    const gunning = this.weapon === 'minigun';
    this.faceTimer =
      gunning && (fireRequested || aiming)
        ? FACE_SECONDS
        : gunning
          ? Math.max(0, this.faceTimer - fixedDt)
          : 0;

    const result = this.movementSystem.step(
      this.physicsBody.rigidBody,
      this.physicsBody.collider,
      {
        moveX: moveInput.x,
        moveY: dash && !moveInput.x && !moveInput.y ? 1 : moveInput.y,
        dash,
        boostHeld,
        jumpPressed,
        cameraYawRad: this.cameraController.yawRadians,
        faceYawRad:
          this.faceTimer > 0
            ? Math.atan2(pos.x - this.aimPoint.x, pos.z - this.aimPoint.z)
            : undefined,
      },
      fixedDt,
    );

    this.previousYaw = this.chassisYaw;
    this.previousGaitPhase = this.latestMovement.gaitPhaseRad;
    this.latestMovement = result;
    this.grounded = result.grounded;
    this.currentSpeedMps = result.planarSpeed;
    this.movementAudio?.onFixedMovement(result);

    if (result.jumpLaunchedThisStep) {
      this.cameraController.addShake(result.boosting ? 0.085 : 0.055);
    }

    if (result.landingImpactIntensity > 0) {
      this.pendingLandingImpact = Math.max(
        this.pendingLandingImpact,
        result.landingImpactIntensity,
      );
      this.cameraController.addShake(result.landingImpactIntensity * 0.16);
    }
    this.grappleCues(result);

    if (result.desiredHeadingRad !== null) {
      this.chassisYaw = dampAngleRadians(
        this.chassisYaw,
        result.desiredHeadingRad,
        result.turnRateRadPerSec,
        fixedDt,
      );
    }

    const armed = fireRequested && this.swapTimer <= 0;
    if (armed && !gunning && this.artillerySystem?.isReady && this.burstRemaining === 0) {
      if (this.fireArtillery(result)) {
        const extra = this.ability.burstCount(this.spec.weapon.burstCount) - 1;
        if (extra > 0) {
          this.burstRemaining = extra;
          this.burstTimer = this.spec.weapon.burstIntervalSec;
        }
      }
    } else if (this.burstRemaining > 0) {
      this.burstTimer -= fixedDt;
      if (this.burstTimer <= 0) {
        this.fireArtillery(result, true);
        this.burstRemaining -= 1;
        this.burstTimer = this.spec.weapon.burstIntervalSec;
      }
    }
    this.stepMinigun(fixedDt, armed && gunning);

    const walkFovBoost = clamp(result.planarSpeed / this.spec.movement.walkSpeedMps, 0, 1) * 1.8;
    // Reeled across a gap or swinging on a locked drum, the view stretches
    // with the speed, falls back, streaks at the edges and banks into the arc.
    const mode = result.cable?.mode;
    const flung = !this.downed && (mode === 'reel' || mode === 'hang');
    const airSpeed = Math.hypot(result.planarSpeed, result.verticalSpeedMps);
    const reelFov = flung ? clamp(airSpeed / 34, 0, 1) * (mode === 'reel' ? 10 : 7) : 0;
    this.rushDirection.set(result.velocityX, result.verticalSpeedMps, result.velocityZ);
    this.cameraController.setRush(
      flung ? THREE.MathUtils.smoothstep(airSpeed, 8, 30) : 0,
      this.rushDirection,
    );
    const yaw = this.cameraController.yawRadians;
    const across = result.velocityX * Math.cos(yaw) - result.velocityZ * Math.sin(yaw);
    this.cameraController.setBank(flung ? -clamp(across / 24, -1, 1) * 0.13 : 0);
    const moveFov = Math.max(
      reelFov,
      result.boosting ? 7.2 : !result.grounded ? 3.2 : walkFovBoost,
    );
    const adsFov = aiming && !this.canScope ? this.spec.optics.adsFovOffsetDeg : 0;
    const dynamicFov = moveFov * (aiming ? 0.35 : 1) + adsFov + this.cameraRecoilFovOffset;
    this.cameraController.setDynamicFovOffset(dynamicFov);
  }

  /** Sparks where a hook bites, a jolt when a winch takes the weight and when the pull ends. */
  private grappleCues(result: ProxyMovementResult): void {
    for (const cable of [this.grapples.left, this.grapples.right]) {
      if (!cable.latchedThisStep) continue;
      this.artillerySystem?.effects.bulletHit(cable.anchor, cable.normal, cable.surface);
      this.cameraController.addShake(0.02);
      // The bite: the view snaps in on it for a beat.
      this.cameraController.punchFov(-3.5);
      this.movementAudio?.playGrapple('latch');
    }
    const reeling = result.cable?.mode === 'reel' || result.cable?.mode === 'tow';
    if (reeling && !this.wasReeling) {
      this.cameraController.addShake(0.06);
      // The winch takes the weight and the machine is flung: the view lunges wide.
      this.cameraController.punchFov(5);
      this.movementAudio?.playGrapple('reel');
    }
    this.wasReeling = reeling;
    if (result.cable?.arrived) {
      this.cameraController.addShake(result.cable.mantled ? 0.05 : 0.1);
      this.cameraController.punchFov(result.cable.mantled ? -2 : -4);
      this.movementAudio?.playGrapple('arrive');
    }
  }

  private stepMinigun(dt: number, trigger: boolean): void {
    const wasHot = this.minigun.overheated;
    const rounds = this.minigun.step(
      dt,
      trigger,
      this.ability.active('q07') ? 0 : this.spec.minigunHeatScale,
    );
    if (this.minigun.overheated && !wasHot) {
      this.movementAudio?.playOverheat();
      this.artillerySystem?.effects.ventSteam(this.models.minigun.aim.muzzle);
    }
    if (this.minigunError > FIRING_ERROR) return;
    const spread = spreadFor(this.minigun.heat, this.input.isActionHeld('aim'));
    for (let i = rounds; i > 0; i -= 1) {
      const beat = this.minigun.roundsFired - i;
      this.artillerySystem?.bullets.fire(this.models.minigun.aim, beat, spread);
      this.gunShake = 1;
      this.cameraController.addShake(0.013);
    }
  }

  /** Fires main artillery from the barrel muzzle anchor with synchronized barrel/chassis/physics recoil. */
  fireArtillery(
    movementSnapshot: ProxyMovementResult = this.latestMovement,
    bypassCooldown = false,
  ): boolean {
    if (this.disposed || !this.artillerySystem) {
      return false;
    }

    this.object3D.updateMatrixWorld(true);
    this.rig.muzzleAnchor.getWorldPosition(this.tempMuzzlePos);
    this.rig.muzzleAnchor.getWorldQuaternion(this.tempMuzzleQuat);
    this.tempMuzzleDir.set(0, 0, -1).applyQuaternion(this.tempMuzzleQuat).normalize();

    const fired = this.artillerySystem.fire(
      this.tempMuzzlePos,
      this.tempMuzzleDir,
      {
        x: movementSnapshot.velocityX,
        y: movementSnapshot.verticalSpeedMps,
        z: movementSnapshot.velocityZ,
      },
      undefined,
      this.spec.weapon,
      bypassCooldown,
    );
    if (!fired) {
      return false;
    }

    const fwdX = -Math.sin(this.chassisYaw);
    const fwdZ = -Math.cos(this.chassisYaw);
    const rightX = Math.cos(this.chassisYaw);
    const rightZ = -Math.sin(this.chassisYaw);
    const dotFwd = this.tempMuzzleDir.x * fwdX + this.tempMuzzleDir.z * fwdZ;
    const dotRight = this.tempMuzzleDir.x * rightX + this.tempMuzzleDir.z * rightZ;

    this.barrelRecoilMeters = 0.18;
    this.recoilPitchDeg = clamp(dotFwd * 3.6, -4.0, 4.0);
    this.recoilRollDeg = clamp(dotRight * 3.8, -4.0, 4.0);
    this.shotAge = 0;
    this.cameraRecoilFovOffset = -1.6;

    this.cameraController.addShake(0.24 * this.spec.weapon.recoilKickScale);
    if (this.spec.id === 'sniper') this.cameraController.kickRailCannon();
    this.movementSystem.applyRecoilImpulse(
      this.physicsBody.rigidBody,
      this.tempMuzzleDir.x,
      this.tempMuzzleDir.y,
      this.tempMuzzleDir.z,
      (this.input.isActionHeld('aim') ? 0.72 : 1) * this.spec.weapon.recoilKickScale,
    );
    this.movementAudio?.playCannonFire();
    return true;
  }

  update(dt: number, interpolationAlpha: number): void {
    this.updatePose(dt, interpolationAlpha);
    this.syncTurretAndReticle(dt);
  }

  /**
   * Advances visual chassis placement, foot IK, recoil recovery, and movement audio before
   * CameraController resolves the frame's camera matrices.
   */
  updatePose(dt: number, interpolationAlpha: number): void {
    if (this.disposed) {
      return;
    }

    // Rapier has now advanced. Interpolate between distinct fixed states.
    const pos = this.physicsBody.rigidBody.translation();
    this.currPhysicsPos.set(pos.x, pos.y, pos.z);
    this.interpolatedPos.lerpVectors(this.prevPhysicsPos, this.currPhysicsPos, interpolationAlpha);

    const rideHeight = ENGINE_CONFIG.playerProxy.chassisHoverHeight;
    if (this.latestMovement.grounded) {
      this.visualGroundY = damp(this.visualGroundY, this.latestMovement.supportGroundY, 22, dt);
    } else {
      this.visualGroundY = this.interpolatedPos.y - rideHeight;
    }

    const suspensionCompressionMeters = this.latestMovement.grounded
      ? clamp(this.interpolatedPos.y - rideHeight - this.visualGroundY, -0.26, 0.28)
      : 0;

    this.object3D.position.set(this.interpolatedPos.x, this.visualGroundY, this.interpolatedPos.z);
    // Match the interpolated chassis translation, including across the ±π seam.
    const yaw =
      this.previousYaw + wrapAngleRadians(this.chassisYaw - this.previousYaw) * interpolationAlpha;
    const phase =
      this.previousGaitPhase +
      wrapAngleRadians(this.latestMovement.gaitPhaseRad - this.previousGaitPhase) *
        interpolationAlpha;
    this.object3D.rotation.y = yaw;
    this.tiltOntoWall(yaw, dt);
    this.object3D.updateMatrixWorld(true);

    const distance = this.cameraController.camera.position.distanceTo(this.object3D.position);
    this.activeLod = distance < 15 ? 0 : distance < 38 ? 1 : 2;
    const rig = this.models.select(this.activeLod);

    const impact = this.pendingLandingImpact;
    this.landingDust = impact;
    this.pendingLandingImpact = 0;

    // The initial snap leads the body. The low, delayed second beat is the
    // suspension taking the weight, followed by a smaller counter-motion.
    this.shotAge = Math.min(1, this.shotAge + dt);
    const t = this.shotAge;
    const rock = t === 1 ? 0 : Math.exp(-8.2 * t) * (Math.cos(20 * t) + 0.66 * Math.sin(20 * t));
    const sink = t === 1 ? 0 : 0.145 * Math.exp(-9 * t) * (1 + Math.sin(21 * t));
    this.barrelRecoilMeters = 0.18 * (1 - THREE.MathUtils.smoothstep(t, 0.032, 0.345));
    this.cameraRecoilFovOffset = damp(this.cameraRecoilFovOffset, 0, 10.0, dt);
    // A grapple shot is a small, quick rock of the hull toward the firing pod.
    this.hookKickAge = Math.min(1, this.hookKickAge + dt);
    const k = this.hookKickAge;
    const hookRock =
      k === 1 ? 0 : Math.exp(-11 * k) * Math.sin(Math.min(1, k / 0.04) * 1.57 + 18 * k);

    this.movementAudio?.update(dt, this.latestMovement);
    this.movementAudio?.setMinigun({
      spin: this.minigun.spin,
      firing: this.minigun.firing && this.minigunError < FIRING_ERROR,
    });
    this.gunShake = damp(this.gunShake, 0, 14, dt);

    // Drive analytical world-space foot IK, dual-mode walk/run gait, jump poses, and recoil rock.
    this.locomotionSystem.update(rig, {
      dt,
      rootPosition: this.footRoot,
      frame: this.footFrame,
      chassisYawRad: yaw,
      velocityX: this.downed ? 0 : this.latestMovement.velocityX,
      velocityZ: this.downed ? 0 : this.latestMovement.velocityZ,
      yawRateRadPerSec: this.downed ? 0 : this.latestMovement.yawRateRadPerSec,
      grounded: this.downed ? true : this.latestMovement.grounded,
      brace: this.downed || this.input.isActionHeld('aim'),
      boosting: !this.downed && this.latestMovement.boosting,
      suspensionCompressionMeters: this.downed ? -0.26 : suspensionCompressionMeters,
      terrainPitchDeg: this.latestMovement.terrainPitchDeg,
      terrainRollDeg: this.latestMovement.terrainRollDeg,
      forwardAccel: this.downed ? 0 : this.latestMovement.forwardAccel,
      lateralTurnAccel: this.downed ? 0 : this.latestMovement.lateralTurnAccel,
      skid: this.downed ? 0 : this.latestMovement.skid,
      landingImpactIntensity: this.downed ? 0 : impact,
      jumpPhase: this.downed ? 'none' : this.latestMovement.jumpPhase,
      jumpWindupProgress: this.downed ? 0 : this.latestMovement.jumpWindupProgress,
      verticalSpeedMps: this.downed ? 0 : this.latestMovement.verticalSpeedMps,
      groundClearanceMeters: this.downed ? 0 : this.latestMovement.groundClearanceMeters,
      gaitPhaseRad: phase,
      recoilPitchDeg:
        this.recoilPitchDeg * rock + this.gunShake * (0.35 + Math.random() * 0.3) + 1.4 * hookRock,
      recoilRollDeg:
        this.recoilRollDeg * rock +
        this.gunShake * (Math.random() - 0.5) * 0.4 -
        1.2 * this.hookKickSide * hookRock,
      recoilDropMeters: sink,
      cable: this.downed ? undefined : this.latestMovement.cable,
    });
    this.grapples.render(this.models.rig, dt);
  }

  /**
   * Clinging to a wall, the whole machine turns over flat against it, belly
   * to the wall and nose up it, so the legs stand on the wall as on ground.
   * Each hull model's root carries the turn; the group keeps its plain yaw.
   */
  private tiltOntoWall(yaw: number, dt: number): void {
    const cable = this.downed ? undefined : this.latestMovement.cable;
    const clinging = cable?.mode === 'cling';
    if (clinging) this.wallNormal.set(-cable.pullX, -cable.pullY, -cable.pullZ).normalize();
    this.clingBlend = damp(this.clingBlend, clinging ? 1 : 0, clinging ? 9 : 7, dt);
    const blend = THREE.MathUtils.smoothstep(this.clingBlend, 0, 1);
    this.yawQuat.setFromAxisAngle(UP, yaw);
    if (blend < 1e-3) {
      this.tiltQuat.identity();
      this.tiltOffset.set(0, 0, 0);
    } else {
      // Wall frame: up is the wall's normal, forward (-Z) is up the wall.
      const n = this.wallNormal;
      this.wallUp.copy(UP).addScaledVector(n, -n.y).normalize();
      this.wallAcross.crossVectors(this.wallUp, n).normalize();
      this.wallBasis.makeBasis(this.wallAcross, n, this.tiltOffset.copy(this.wallUp).negate());
      // The turn from the plain yaw onto the wall, partly made while blending.
      this.wallQuat
        .setFromRotationMatrix(this.wallBasis)
        .premultiply(this.footFrame.copy(this.yawQuat).invert());
      this.tiltQuat.slerpQuaternions(NO_TURN, this.wallQuat, blend);
      // The root moves from under the hull to the wall's face behind it.
      this.tiltOffset
        .copy(this.interpolatedPos)
        .addScaledVector(n, -CLING_GAP)
        .sub(this.object3D.position)
        .multiplyScalar(blend)
        .applyQuaternion(this.footFrame.copy(this.yawQuat).invert());
    }
    for (const level of this.models.levels) {
      level.root.position.copy(this.tiltOffset);
      level.root.quaternion.copy(this.tiltQuat);
    }
    this.footFrame.copy(this.yawQuat).multiply(this.tiltQuat);
    this.footRoot.copy(this.tiltOffset).applyQuaternion(this.yawQuat).add(this.object3D.position);
  }

  /**
   * Raycasts downrange from the frame's unshaken camera crosshair, converges the dorsal cannon
   * toward that exact world target, and projects where the physical barrel is actually aiming.
   */
  syncTurretAndReticle(dt: number, viewportWidth = 1280, viewportHeight = 720): ReticleTelemetry {
    if (this.disposed) {
      return {
        ability: this.ability.snapshot(),
        scopeZoom: 0,
        thermal: false,
        grappleLeft: 'ready',
        grappleRight: 'ready',
        visible: false,
        aiming: false,
        aligned: true,
        outOfElevationLimits: false,
        rangeMeters: null,
        gunOffsetPxX: 0,
        gunOffsetPxY: 0,
        cannonReadyRatio: 1,
        weapon: this.weapon,
        minigunBurstRemaining: this.minigun.remainingRounds(this.spec.minigunHeatScale),
        heat: 0,
        overheated: false,
        spin: 0,
      };
    }

    const activeRig = this.models.select(this.activeLod);
    activeRig.setTurret(this.stance.traverse, this.stance.elevation, this.barrelRecoilMeters);

    this.cameraController.getUnshakenPosition(this.aimRayOrigin);
    this.cameraController.getAimDirection(this.aimDir);

    // Start the crosshair raycast safely ahead of the mech center so nearby scenery behind us cannot steal aim.
    this.aimDeltaToMech.subVectors(this.object3D.position, this.aimRayOrigin);
    this.aimDeltaToMech.y += 1.5;
    const minCastStart = clamp(this.aimDeltaToMech.dot(this.aimDir) + 1.0, 0.5, 24);
    this.aimRayStart.copy(this.aimRayOrigin).addScaledVector(this.aimDir, minCastStart);

    const maxCastRange = this.spec.optics.sensorRangeMeters;
    const crosshairHit = this.physicsWorld.castRay(
      { x: this.aimRayStart.x, y: this.aimRayStart.y, z: this.aimRayStart.z },
      { x: this.aimDir.x, y: this.aimDir.y, z: this.aimDir.z },
      maxCastRange,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.PROJECTILE_RAY_FILTER,
        excludeRigidBody: this.physicsBody.rigidBody,
      },
    );

    if (crosshairHit) {
      this.aimPoint.set(crosshairHit.point.x, crosshairHit.point.y, crosshairHit.point.z);
    } else {
      this.aimPoint.copy(this.aimRayOrigin).addScaledVector(this.aimDir, maxCastRange);
    }

    const turretSpeed = this.cameraController.aimFactor > 0.2 ? 24 : 16;
    const aimResult = aimTurretAtWorldPoint(
      this.rig,
      this.aimPoint,
      dt,
      turretSpeed,
      this.spec.weapon,
    );
    this.stance.traverse = radToDeg(this.rig.turretPivot.rotation.y);
    this.stance.elevation = radToDeg(this.rig.barrelElevationPivot.rotation.x);
    activeRig.setTurret(this.stance.traverse, this.stance.elevation, this.barrelRecoilMeters);
    this.object3D.updateMatrixWorld(true);

    const noseGun = this.models.minigun;
    const gunning = this.weapon === 'minigun';
    if (gunning) this.minigunError = noseGun.aimAt(this.aimPoint, this.activeLod, dt);
    else noseGun.rest(dt);
    noseGun.pose(this.activeLod, this.minigun.spin, this.minigun.heat, dt);

    // Project where the physical muzzle will land so the HUD gunner circle tracks slew and depression limits.
    if (gunning) {
      this.tempMuzzlePos.copy(noseGun.aim.muzzle);
      this.tempMuzzleDir.copy(noseGun.aim.direction);
    } else {
      this.rig.muzzleAnchor.getWorldPosition(this.tempMuzzlePos);
      this.rig.muzzleAnchor.getWorldQuaternion(this.tempMuzzleQuat);
      this.tempMuzzleDir.set(0, 0, -1).applyQuaternion(this.tempMuzzleQuat).normalize();
    }

    const aimTargetDist = Math.max(4, this.aimPoint.distanceTo(this.tempMuzzlePos));
    const barrelHit = this.physicsWorld.castRay(
      { x: this.tempMuzzlePos.x, y: this.tempMuzzlePos.y, z: this.tempMuzzlePos.z },
      { x: this.tempMuzzleDir.x, y: this.tempMuzzleDir.y, z: this.tempMuzzleDir.z },
      Math.min(maxCastRange, aimTargetDist),
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.PROJECTILE_RAY_FILTER,
        excludeRigidBody: this.physicsBody.rigidBody,
      },
    );

    const barrelRange = barrelHit ? barrelHit.distance : aimTargetDist;
    const flightT = barrelRange / this.spec.weapon.muzzleSpeedMps;
    const gravityDrop =
      !gunning && barrelRange > 18
        ? 0.5 *
          Math.abs(ENGINE_CONFIG.gravity.y) *
          this.spec.weapon.gravityScale *
          flightT *
          flightT
        : 0;

    this.tempBarrelImpact.copy(this.tempMuzzlePos).addScaledVector(this.tempMuzzleDir, barrelRange);
    this.tempBarrelImpact.y -= gravityDrop;

    this.tempProjectedNdc.copy(this.tempBarrelImpact).project(this.cameraController.camera);
    const inFront = this.tempProjectedNdc.z <= 1;
    const rawOffsetX = inFront ? this.tempProjectedNdc.x * viewportWidth * 0.5 : 0;
    const rawOffsetY = inFront ? -this.tempProjectedNdc.y * viewportHeight * 0.5 : 0;
    const gunOffsetPxX = clamp(rawOffsetX, -viewportWidth * 0.44, viewportWidth * 0.44);
    const gunOffsetPxY = clamp(rawOffsetY, -viewportHeight * 0.44, viewportHeight * 0.44);

    const aligned =
      inFront &&
      (gunning ? this.minigunError < 0.03 : !aimResult.outOfElevationLimits) &&
      Math.hypot(rawOffsetX, rawOffsetY) <= 10;

    return {
      ability: this.ability.snapshot(),
      scopeZoom: this.cameraController.scopeZoom,
      thermal: this.cameraController.thermalActive,
      grappleLeft: this.grapples.left.state,
      grappleRight: this.grapples.right.state,
      visible: this.cameraController.activeMode !== 'debug-orbit',
      aiming: this.cameraController.aimFactor > 0.2,
      aligned,
      outOfElevationLimits: gunning
        ? this.minigunError > FIRING_ERROR
        : aimResult.outOfElevationLimits,
      rangeMeters: crosshairHit ? Math.round(aimTargetDist) : null,
      gunOffsetPxX,
      gunOffsetPxY,
      cannonReadyRatio: this.artillerySystem?.cooldownRatio ?? 1,
      weapon: this.weapon,
      minigunBurstRemaining: this.minigun.remainingRounds(this.spec.minigunHeatScale),
      heat: this.minigun.heat,
      overheated: this.minigun.overheated,
      spin: this.minigun.spin,
    };
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.grapples.dispose();
    this.movementAudio?.stopContinuous();
    this.physicsWorld.removeRigidBody(this.physicsBody.rigidBody);
    this.object3D.parent?.remove(this.object3D);
    // AssetManager owns the shared GLB materials and geometry.
  }
}
