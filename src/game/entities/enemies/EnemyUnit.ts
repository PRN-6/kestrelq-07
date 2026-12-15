import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import type { EnemyUnitEntity } from '@/game/entities/enemies/EnemyRegistry';
import type { TideUnitSpec } from '@/game/entities/enemies/TideCatalog';
import { TideAwareness, type TideTarget } from './TideAwareness';
import { TideCollapse } from '@/game/entities/enemies/TideCollapse';
import type { UnitState } from '@/game/net/messages';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import type { WorldView } from '@/game/rendering/WorldView';
import { TideDetail } from '@/game/entities/enemies/TideDetail';
import { TideFinish } from '@/game/entities/enemies/TideFinish';
import { TideRig } from '@/game/entities/enemies/TideRig';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { CreatedPhysicsBody, PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { TideLocomotionSystem } from '@/game/systems/locomotion/TideLocomotionSystem';
import { heightAt, randomStream } from '@/game/world/terrain/Valley';
import type { EnemyThreatLevel, Vector3Snapshot } from '@/types/engine';
import { clamp, damp, dampAngleRadians, radToDeg, wrapAngleRadians } from '@/utils/math';

export interface EnemyUnitSpawnConfig {
  readonly instanceId: string;
  readonly spec: TideUnitSpec;
  readonly spawn: Vector3Snapshot;
  readonly initialYawRad?: number;
  readonly patrolPoints?: readonly Vector3Snapshot[];
  readonly threat?: EnemyThreatLevel;
  readonly area?: string;
}

/** What a commander wants a machine to do, instead of walking its patrol. */
export interface MarchOrders {
  /** Corners still to walk around, the next one first. */
  path: { readonly x: number; readonly z: number }[];
  /** Multiplies the walking speed. */
  pace: number;
  /** What to shoot at. Its coordinates may keep changing. */
  target: TideTarget | null;
  /** Keeps walking while the gun charges. */
  shootOnMove: boolean;
  /** Turns the hull to the target instead of the way it walks. */
  faceTarget: boolean;
  /** Extra velocity to keep marching units apart. */
  readonly nudge: { x: number; z: number };
  /** Raises the gun this far, in degrees, for firing over the horizon. */
  elevation: number | null;
}

const DODGE_SECONDS = 0.42;
const DODGE_CHANCE: Partial<Record<TideUnitSpec['id'], number>> = {
  wisp: 0.25,
  maul: 0.34,
  stiletto: 0.46,
};

export class EnemyUnit implements EnemyUnitEntity {
  readonly id: string;
  readonly faction = 'tide' as const;
  readonly spec: TideUnitSpec;
  readonly threat: EnemyThreatLevel;
  readonly area: string;
  readonly rig: TideRig;
  readonly object3D: THREE.Group;
  readonly finish: TideFinish;
  /** Fires once, when a destroyed machine's hull reaches the ground. */
  onCrash?: () => void;
  readonly awareness: TideAwareness;
  onAttack?: (contact: TideAwareness, source: RAPIER.RigidBody, muzzle: THREE.Vector3) => void;

  private readonly physicsWorld: PhysicsWorld;
  private readonly physicsBody: CreatedPhysicsBody;
  private readonly locomotion: TideLocomotionSystem;
  private readonly patrolPoints: readonly Vector3Snapshot[];
  private readonly initialSpawn: Vector3Snapshot;
  private readonly initialYawRad: number;
  /** Set while a commander leads this machine. */
  orders: MarchOrders | null = null;
  private onField = true;
  private deployments = 0;
  private readonly getPlayerPosition: (from?: Vector3Snapshot) => Vector3Snapshot | null;

  private readonly prevPhysicsPos = new THREE.Vector3();
  private readonly currPhysicsPos = new THREE.Vector3();
  private readonly interpolatedPos = new THREE.Vector3();

  private readonly muzzlePoint = new THREE.Vector3();

  private remoteControlled = false;
  private remoteAlert = 0;
  private readonly remoteTargetPos = new THREE.Vector3();
  private remoteTargetYaw = 0;
  private remoteTargetTraverse = 0;
  private remoteTargetElevation = 2;
  private remoteAgeSec = 0;
  private hasRemoteState = false;

  private yawRad = 0;
  /** Heading at the previous physics step, so turns glide between steps like position does. */
  private prevYawRad = 0;
  private yawRate = 0;
  private velocityX = 0;
  private velocityZ = 0;
  private supportGroundY = 0;
  private terrainPitchDeg = 0;
  private terrainRollDeg = 0;
  private turretYawDeg = 0;
  private turretPitchDeg = 2;
  private waypointIndex = 0;
  private waitTimer = 0;
  private dodgeRest = 0;
  private dodgeTime = 0;
  private readonly sidestep = new THREE.Vector3();

  private visualGroundY = 0;
  private readonly maxIntegrity: number;
  private integrity: number;
  private collapse: TideCollapse | null = null;
  private readonly detail: TideDetail;
  private distant = false;
  /** Not drawn last frame: outside the view, lost in the haze or behind cover. */
  private unseen = false;
  /** Hills or buildings block every sight line from the camera. */
  private occluded = false;
  private sightFrames: number;
  private readonly sightTarget = new THREE.Vector3();
  private readonly sightDir = new THREE.Vector3();
  private wreckAge = 0;
  /** Recoil of the whole chassis after a hit, in degrees of pitch and roll. */
  private readonly flinch = { pitch: 0, roll: 0, pitchSpeed: 0, rollSpeed: 0 };
  /** 1 as the gun goes off, falling to 0: the squat of the recoil. */
  private firePunch = 0;
  private readonly random: () => number;
  private readonly dodgeRandom: () => number;
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    physicsWorld: PhysicsWorld,
    modelScene: THREE.Group,
    config: EnemyUnitSpawnConfig,
    getPlayerPosition: (from?: Vector3Snapshot) => Vector3Snapshot | null,
    onFootstep?: (worldPos: Vector3Snapshot, massKg: number) => void,
  ) {
    this.id = config.instanceId;
    this.spec = config.spec;
    this.threat = config.threat ?? 'standard';
    this.area = config.area ?? 'Vesper Crossing';
    this.maxIntegrity = Math.round(config.spec.integrity * (this.threat === 'hard' ? 1.5 : 1));
    this.awareness = new TideAwareness(config.spec, this.threat);
    this.initialSpawn = config.spawn;
    this.patrolPoints = config.patrolPoints ?? [config.spawn];
    // Start a patrol facing its first destination, before the first sight check.
    const next = this.patrolPoints[1];
    this.initialYawRad =
      config.initialYawRad ??
      (next ? Math.atan2(config.spawn.x - next.x, config.spawn.z - next.z) : 0);
    this.getPlayerPosition = getPlayerPosition;

    this.physicsWorld = physicsWorld;
    this.rig = new TideRig(modelScene);
    this.object3D = this.rig.root;
    this.object3D.name = `Enemy_${config.instanceId}`;
    this.finish = new TideFinish(this.rig.meshes, this.threat === 'hard');
    this.detail = new TideDetail(this.rig.meshes);
    // Hydraulic rods are too thin to notice in a puddle's reflection.
    for (const mesh of this.rig.meshes)
      if (/Cylinder|Piston/.test(mesh.name)) mesh.layers.set(GROUND_COVER_LAYER);
    this.integrity = this.maxIntegrity;
    this.random = randomStream(
      [...config.instanceId].reduce((n, c) => n * 31 + c.charCodeAt(0), 7),
    );
    // Dodge rolls run only on the host. Keep them separate from wreck animation.
    this.dodgeRandom = randomStream(
      // Keep the last digits of long deployment IDs so patrols roll independently.
      [...config.instanceId].reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0), 7),
    );
    // Spread the sight checks of a squadron over several frames.
    this.sightFrames = [...config.instanceId].reduce((n, c) => n + c.charCodeAt(0), 0) % 8;
    scene.add(this.object3D);

    const startGroundHit = physicsWorld.castRay(
      { x: config.spawn.x, y: config.spawn.y + 8, z: config.spawn.z },
      { x: 0, y: -1, z: 0 },
      24,
      { solid: true, filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER },
    );
    const groundY = startGroundHit ? startGroundHit.point.y : config.spawn.y;
    const bodyStartPos = {
      x: config.spawn.x,
      y: groundY + config.spec.chassisRideHeight,
      z: config.spawn.z,
    };

    this.physicsBody = physicsWorld.createTideHullBody(
      bodyStartPos,
      config.spec.hullHalfHeight,
      config.spec.hullRadius,
      config.spec.massKg,
      config.spec.turretHull,
    );

    this.locomotion = new TideLocomotionSystem(physicsWorld, this.physicsBody.rigidBody);
    if (onFootstep) {
      this.locomotion.onStepTouchdown = () => {
        onFootstep(
          {
            x: this.object3D.position.x,
            y: this.object3D.position.y,
            z: this.object3D.position.z,
          },
          this.spec.massKg,
        );
      };
    }
    this.resetToSpawn();
  }

  get active(): boolean {
    return !this.disposed && this.onField && !this.isDestroyed;
  }

  /** False while the machine is held in reserve, unseen and untouchable. */
  get stationed(): boolean {
    return this.onField;
  }

  /** Counts deployments, so every player agrees on which life this is. */
  get tour(): number {
    return this.deployments;
  }

  get speedMps(): number {
    return Math.hypot(this.velocityX, this.velocityZ);
  }

  get position(): Vector3Snapshot {
    return this.physicsBody.rigidBody.translation();
  }

  get isDestroyed(): boolean {
    return this.integrity <= 0;
  }

  get integrityRatio(): number {
    return Math.max(0, this.integrity / this.maxIntegrity);
  }

  /** Seconds since the machine was destroyed, 0 while it is alive. */
  get wreckAgeSec(): number {
    return this.wreckAge;
  }

  get currentIntegrity(): number {
    return this.integrity;
  }

  get rigidBody(): RAPIER.RigidBody {
    return this.physicsBody.rigidBody;
  }

  get awarenessState(): 'patrol' | 'search' | 'tracking' | 'charging' {
    if (!this.remoteControlled) return this.awareness.state;
    return this.remoteAlert > 0.45 ? 'charging' : this.remoteAlert > 0.01 ? 'tracking' : 'patrol';
  }

  ownsBody(handle: number): boolean {
    return this.physicsBody.rigidBody.handle === handle;
  }

  networkState(): UnitState {
    const pos = this.physicsBody.rigidBody.translation();
    return {
      x: pos.x,
      y: pos.y,
      z: pos.z,
      yaw: this.yawRad,
      vx: this.velocityX,
      vz: this.velocityZ,
      traverse: this.turretYawDeg,
      elevation: this.turretPitchDeg,
      alert: this.isDestroyed
        ? 0
        : this.awareness.state === 'patrol'
          ? 0
          : 0.4 + 0.6 * this.awareness.charge,
      integrity: this.integrity,
      tour: this.deployments,
      stationed: this.onField,
    };
  }

  setRemoteControlled(remote: boolean): void {
    if (this.remoteControlled === remote) return;
    this.remoteControlled = remote;
    this.dodgeTime = this.dodgeRest = 0;
    this.hasRemoteState = false;
    this.remoteAlert = 0;
    this.remoteAgeSec = 0;
    if (!this.isDestroyed && !this.disposed) {
      this.physicsBody.rigidBody.setBodyType(
        remote ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic,
        true,
      );
      this.physicsBody.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  /** Centre of the hull as drawn, where fire and smoke come from. */
  getCorePosition(out: THREE.Vector3): THREE.Vector3 {
    this.rig.chassis.getWorldPosition(out);
    out.y += 0.2;
    return out;
  }

  getMuzzlePosition(out: THREE.Vector3): THREE.Vector3 {
    return this.rig.muzzleAnchor?.getWorldPosition(out) ?? this.getCorePosition(out);
  }

  /**
   * Removes structural strength. Returns true on the shot that destroys the
   * machine; it then collapses where it stands and stays there as a wreck.
   */
  takeDamage(amount: number, push: THREE.Vector3): boolean {
    if (!this.active || amount <= 0) return false;
    this.integrity = Math.max(0, this.integrity - amount);
    this.applyHitFlinch(amount, push);
    if (!this.isDestroyed) return false;
    this.beginCollapse(push);
    return true;
  }

  /** Applies authoritative damage received from the host in co-op. */
  applyNetworkHit(amount: number, remaining: number, push: THREE.Vector3): boolean {
    if (!this.active) return false;
    this.integrity = Math.max(0, Math.min(this.integrity, remaining));
    this.applyHitFlinch(amount, push);
    if (!this.isDestroyed) return false;
    this.beginCollapse(push);
    return true;
  }

  /** Updates a guest-side unit from a host Tide snapshot. Returns true if it newly collapsed. */
  applyNetworkState(state: UnitState): boolean {
    // A snapshot of an earlier deployment may still be on its way.
    if (this.disposed || state.tour < this.deployments) return false;
    if (!state.stationed) {
      this.deployments = state.tour;
      if (this.onField) this.withdraw();
      return false;
    }
    if (state.tour > this.deployments || !this.onField) {
      this.deploy(state, state.yaw);
      this.deployments = state.tour;
    }
    const firstSnapshot = !this.hasRemoteState;
    if (firstSnapshot && !this.isDestroyed) {
      this.hasRemoteState = true;
      const body = this.physicsBody.rigidBody;
      body.setTranslation({ x: state.x, y: state.y, z: state.z }, true);
      body.setNextKinematicTranslation({ x: state.x, y: state.y, z: state.z });
      this.prevPhysicsPos.set(state.x, state.y, state.z);
      this.currPhysicsPos.set(state.x, state.y, state.z);
      this.yawRad = this.prevYawRad = state.yaw;
      this.turretYawDeg = state.traverse;
      this.turretPitchDeg = state.elevation;
      this.supportGroundY = state.y - this.spec.chassisRideHeight;
      this.visualGroundY = this.supportGroundY;
      this.object3D.position.set(state.x, this.visualGroundY, state.z);
      this.object3D.rotation.y = this.yawRad;
      this.object3D.updateMatrixWorld(true);
      this.locomotion.reset(this.rig, this.object3D.position, this.yawRad);
    }

    if (!this.isDestroyed && state.integrity <= 0) {
      this.integrity = 0;
      this.beginCollapse(new THREE.Vector3(0, 0, 1));
      return true;
    }

    if (!this.isDestroyed) {
      this.integrity = Math.min(this.integrity, Math.max(0, state.integrity));
    }
    this.remoteAlert = clamp(state.alert, 0, 1);
    this.remoteTargetPos.set(state.x, state.y, state.z);
    this.remoteTargetYaw = state.yaw;
    this.velocityX = state.vx;
    this.velocityZ = state.vz;
    this.remoteTargetTraverse = state.traverse;
    this.remoteTargetElevation = state.elevation;
    this.remoteAgeSec = 0;
    return false;
  }

  /** The gun's kick, fired along `direction`: it rocks the hull back on its legs and
   * squats it, harder for a bigger gun. Only the picture moves. */
  recoil(direction: Vector3Snapshot): void {
    const length = Math.hypot(direction.x, direction.z);
    if (length < 1e-3 || this.collapse) return;
    const kick = 18 + 64 * this.awareness.weight;
    const px = -direction.x / length;
    const pz = -direction.z / length;
    const right = px * Math.cos(this.yawRad) - pz * Math.sin(this.yawRad);
    const back = px * Math.sin(this.yawRad) + pz * Math.cos(this.yawRad);
    this.flinch.pitchSpeed += back * kick;
    this.flinch.rollSpeed -= right * kick;
    this.firePunch = 1;
  }

  private applyHitFlinch(amount: number, push: THREE.Vector3): void {
    this.finish.uniforms.uFlash.value = Math.min(1, 0.35 + amount / 130);
    const kick = clamp((amount * 26) / Math.sqrt(this.spec.massKg), 10, 95);
    const right = push.x * Math.cos(this.yawRad) - push.z * Math.sin(this.yawRad);
    const back = push.x * Math.sin(this.yawRad) + push.z * Math.cos(this.yawRad);
    this.flinch.pitchSpeed += back * kick;
    this.flinch.rollSpeed -= right * kick;
  }

  private beginCollapse(push: THREE.Vector3): void {
    this.awareness.reset();
    this.finish.uniforms.uAlert.value = 0;

    const body = this.physicsBody.rigidBody;
    body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
    this.velocityX = this.velocityZ = this.yawRate = 0;
    this.wreckAge = 0;
    this.detail.restore();
    this.collapse = new TideCollapse({
      rig: this.rig,
      hullRadius: this.spec.hullRadius,
      push,
      yawRad: this.yawRad,
      terrainPitchRad: (this.terrainPitchDeg * Math.PI) / 180,
      turretYawRad: (this.turretYawDeg * Math.PI) / 180,
      turretPitchRad: (this.turretPitchDeg * Math.PI) / 180,
      random: this.random,
      sampleGround: (x, z) => this.sampleGround(x, z),
    });
  }

  /** Back to its own post and patrol, as at the start of a free deployment. */
  resetToSpawn(): void {
    this.deployments = 0;
    this.orders = null;
    this.awareness.standDown();
    this.station(this.initialSpawn, this.initialYawRad);
  }

  /** Enters the field at a point, fully repaired. */
  deploy(at: { readonly x: number; readonly z: number }, yawRad: number): void {
    this.deployments += 1;
    this.awareness.standDown();
    // Cannon shells of an assault fly faster than a sentry's bolts.
    this.awareness.pulseSpeed *= 1 + this.awareness.weight * 0.55;
    this.station({ x: at.x, y: heightAt(at.x, at.z), z: at.z }, yawRad);
  }

  /** Leaves the field until the next deployment. */
  withdraw(): void {
    this.onField = false;
    this.orders = null;
    this.awareness.reset();
    this.velocityX = this.velocityZ = this.yawRate = 0;
    this.remoteAlert = 0;
    this.object3D.visible = false;
    this.physicsBody.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, false);
    this.physicsBody.rigidBody.setEnabled(false);
  }

  private station(spawn: Vector3Snapshot, yawRad: number): void {
    this.dodgeTime = this.dodgeRest = 0;
    this.onField = true;
    this.distant = false;
    this.object3D.visible = true;
    this.physicsBody.rigidBody.setEnabled(true);
    this.integrity = this.maxIntegrity;
    this.collapse = null;
    this.wreckAge = 0;
    Object.assign(this.flinch, { pitch: 0, roll: 0, pitchSpeed: 0, rollSpeed: 0 });
    const { uPower, uChar, uEmber, uFlash } = this.finish.uniforms;
    uPower.value = 1;
    uChar.value = uEmber.value = uFlash.value = 0;
    this.hasRemoteState = false;
    this.remoteAlert = 0;
    this.remoteAgeSec = 0;
    this.physicsBody.rigidBody.setBodyType(
      this.remoteControlled
        ? RAPIER.RigidBodyType.KinematicPositionBased
        : RAPIER.RigidBodyType.Dynamic,
      true,
    );
    const startHit = this.physicsWorld.castRay(
      { x: spawn.x, y: spawn.y + 8, z: spawn.z },
      { x: 0, y: -1, z: 0 },
      24,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
        excludeRigidBody: this.physicsBody.rigidBody,
      },
    );
    const groundY = startHit ? startHit.point.y : spawn.y;
    const bodyPos = {
      x: spawn.x,
      y: groundY + this.spec.chassisRideHeight,
      z: spawn.z,
    };

    this.physicsBody.rigidBody.setTranslation(bodyPos, true);
    this.physicsBody.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPhysicsPos.set(bodyPos.x, bodyPos.y, bodyPos.z);
    this.currPhysicsPos.set(bodyPos.x, bodyPos.y, bodyPos.z);

    this.yawRad = this.prevYawRad = yawRad;
    this.yawRate = 0;
    this.velocityX = 0;
    this.velocityZ = 0;
    this.supportGroundY = groundY;
    this.visualGroundY = groundY;
    this.terrainPitchDeg = 0;
    this.terrainRollDeg = 0;
    this.turretYawDeg = 0;
    this.turretPitchDeg = 2;
    this.waypointIndex = this.patrolPoints.length > 1 ? 1 : 0;
    this.waitTimer = 0;
    this.awareness.reset();
    this.finish.uniforms.uAlert.value = 0;

    this.object3D.position.set(bodyPos.x, groundY, bodyPos.z);
    this.object3D.rotation.y = this.yawRad;
    this.object3D.updateMatrixWorld(true);

    this.rig.applyNeutral();
    this.rig.setTurret(0, 2);
    this.locomotion.reset(this.rig, this.object3D.position, this.yawRad);
  }

  get canDodge(): boolean {
    return (
      this.active &&
      !this.remoteControlled &&
      this.dodgeRest <= 0 &&
      DODGE_CHANCE[this.spec.id] !== undefined
    );
  }

  /** A failed roll also costs a cooldown, so sustained fire cannot force a dodge. */
  tryDodge(direction: Vector3Snapshot, skill = 0): void {
    if (!this.canDodge || Math.hypot(direction.x, direction.z) < 0.01) return;
    this.dodgeRest = 2.15 + this.dodgeRandom() * 1.65 - skill * 0.55;
    const chance = DODGE_CHANCE[this.spec.id]! + (this.threat === 'hard' ? 0.1 : 0) + skill * 0.14;
    if (this.dodgeRandom() >= chance) return;

    const speed = this.spec.patrolSpeedMps * 1.7;
    const step = this.sidestep.set(-direction.z, 0, direction.x).normalize();
    if (this.dodgeRandom() < 0.5) step.negate();
    const distance = speed * DODGE_SECONDS;
    if (!this.roomToDodge(step, distance) && !this.roomToDodge(step.negate(), distance)) return;
    step.multiplyScalar(speed);
    this.dodgeTime = DODGE_SECONDS;
  }

  private roomToDodge(side: THREE.Vector3, distance: number): boolean {
    const { collider, rigidBody } = this.physicsBody;
    // Sweep the hull, including its width, then rule out a drop or steep bank.
    const obstacle = this.physicsWorld.world.castShape(
      collider.translation(),
      collider.rotation(),
      side,
      collider.shape,
      0,
      distance,
      false,
      undefined,
      COLLISION_GROUPS.HOSTILE_RAY_FILTER,
      undefined,
      rigidBody,
    );
    if (obstacle) return false;
    const pos = rigidBody.translation();
    const ground = this.physicsWorld.castRay(
      { x: pos.x + side.x * distance, y: pos.y + 0.65, z: pos.z + side.z * distance },
      { x: 0, y: -1, z: 0 },
      this.spec.chassisRideHeight + 1.65,
      { filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER },
    );
    return !!ground && ground.normal.y > 0.7 && Math.abs(ground.point.y - this.supportGroundY) < 1;
  }

  fixedUpdate(fixedDt: number): void {
    if (!this.active) {
      return;
    }

    if (this.remoteControlled) {
      if (!this.hasRemoteState) return;
      const pos = this.physicsBody.rigidBody.translation();
      this.prevPhysicsPos.set(pos.x, pos.y, pos.z);
      this.prevYawRad = this.yawRad;
      if (this.remoteAgeSec < 0.22) {
        this.remoteAgeSec += fixedDt;
        this.remoteTargetPos.x += this.velocityX * fixedDt;
        this.remoteTargetPos.z += this.velocityZ * fixedDt;
      }
      const distSq =
        (this.remoteTargetPos.x - pos.x) ** 2 +
        (this.remoteTargetPos.y - pos.y) ** 2 +
        (this.remoteTargetPos.z - pos.z) ** 2;
      let nx: number;
      let ny: number;
      let nz: number;
      if (distSq > 36) {
        nx = this.remoteTargetPos.x;
        ny = this.remoteTargetPos.y;
        nz = this.remoteTargetPos.z;
        this.physicsBody.rigidBody.setTranslation({ x: nx, y: ny, z: nz }, true);
        this.prevPhysicsPos.set(nx, ny, nz);
        this.yawRad = this.prevYawRad = this.remoteTargetYaw;
        this.yawRate = 0;
        this.supportGroundY = ny - this.spec.chassisRideHeight;
        this.visualGroundY = this.supportGroundY;
      } else {
        const alpha = 1 - Math.exp(-16 * fixedDt);
        nx = pos.x + (this.remoteTargetPos.x - pos.x) * alpha;
        ny = pos.y + (this.remoteTargetPos.y - pos.y) * alpha;
        nz = pos.z + (this.remoteTargetPos.z - pos.z) * alpha;
        const prevYaw = this.yawRad;
        this.yawRad = dampAngleRadians(this.yawRad, this.remoteTargetYaw, 14, fixedDt);
        this.yawRate = fixedDt > 0 ? wrapAngleRadians(this.yawRad - prevYaw) / fixedDt : 0;
        this.supportGroundY = ny - this.spec.chassisRideHeight;
      }
      this.physicsBody.rigidBody.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
      this.turretYawDeg = radToDeg(
        dampAngleRadians(
          (this.turretYawDeg * Math.PI) / 180,
          (this.remoteTargetTraverse * Math.PI) / 180,
          14,
          fixedDt,
        ),
      );
      this.turretPitchDeg = damp(this.turretPitchDeg, this.remoteTargetElevation, 14, fixedDt);
      return;
    }

    const pos = this.physicsBody.rigidBody.translation();
    const vel = this.physicsBody.rigidBody.linvel();
    this.prevPhysicsPos.set(pos.x, pos.y, pos.z);
    this.prevYawRad = this.yawRad;

    // Sample ground support height and slope around hull footprint.
    const rayY = pos.y + 0.85;
    const rayLength = Math.max(3.5, this.spec.chassisRideHeight + 2.2);
    const footSpan = Math.max(1.2, this.spec.hullRadius * 0.52);
    const centerHit = this.physicsWorld.castRay(
      { x: pos.x, y: rayY, z: pos.z },
      { x: 0, y: -1, z: 0 },
      rayLength,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
        excludeRigidBody: this.physicsBody.rigidBody,
      },
    );
    const frontX = pos.x - Math.sin(this.yawRad) * footSpan;
    const frontZ = pos.z - Math.cos(this.yawRad) * footSpan;
    const rearX = pos.x + Math.sin(this.yawRad) * footSpan;
    const rearZ = pos.z + Math.cos(this.yawRad) * footSpan;
    const frontHit = this.physicsWorld.castRay(
      { x: frontX, y: rayY, z: frontZ },
      { x: 0, y: -1, z: 0 },
      rayLength,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
        excludeRigidBody: this.physicsBody.rigidBody,
      },
    );
    const rearHit = this.physicsWorld.castRay(
      { x: rearX, y: rayY, z: rearZ },
      { x: 0, y: -1, z: 0 },
      rayLength,
      {
        solid: true,
        filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
        excludeRigidBody: this.physicsBody.rigidBody,
      },
    );

    const hits = [centerHit, frontHit, rearHit].filter(
      (h): h is NonNullable<typeof h> => h !== null && h.normal.y >= 0.5,
    );
    if (hits.length > 0) {
      const avgY = hits.reduce((sum, h) => sum + h.point.y, 0) / hits.length;
      this.supportGroundY = damp(this.supportGroundY, avgY, 14, fixedDt);
    }

    const frontY = frontHit && frontHit.normal.y >= 0.5 ? frontHit.point.y : this.supportGroundY;
    const rearY = rearHit && rearHit.normal.y >= 0.5 ? rearHit.point.y : this.supportGroundY;
    this.terrainPitchDeg = damp(
      this.terrainPitchDeg,
      clamp(radToDeg(Math.atan2(frontY - rearY, footSpan * 2)), -10, 10),
      8,
      fixedDt,
    );

    const contact = this.awareness;
    const { orders } = this;
    const player = orders ? orders.target : this.getPlayerPosition(pos);
    if (contact.step(fixedDt, this.physicsWorld, this.physicsBody.rigidBody, this.yawRad, player)) {
      this.onAttack?.(
        contact,
        this.physicsBody.rigidBody,
        this.spec.id === 'squall'
          ? this.rig.nextRocketOrigin(this.muzzlePoint)
          : this.getMuzzlePosition(this.muzzlePoint),
      );
      this.recoil(contact.direction);
    }
    this.turretYawDeg = radToDeg(contact.yaw);
    this.turretPitchDeg =
      orders?.elevation != null
        ? damp(this.turretPitchDeg, orders.elevation, 2.2, fixedDt)
        : radToDeg(contact.pitch);

    // The small runner must close to contact range. Hard units patrol faster and keep moving during search.
    let wishX = 0;
    let wishZ = 0;
    this.yawRate = 0;
    const isHard = this.threat === 'hard';
    this.dodgeRest = Math.max(0, this.dodgeRest - fixedDt);
    const dodging = this.dodgeTime > 0;
    const hold = isHard
      ? contact.state === 'charging'
      : contact.state === 'charging' || contact.state === 'search';
    if (dodging) {
      this.dodgeTime -= fixedDt;
      wishX = this.sidestep.x;
      wishZ = this.sidestep.z;
    } else if (orders) {
      const wish = this.march(orders, pos, contact.state === 'charging', fixedDt);
      wishX = wish.x;
      wishZ = wish.z;
    } else if (this.spec.id === 'fuse' && contact.state === 'tracking' && player) {
      const { x, z } = contact.direction;
      const prevYaw = this.yawRad;
      this.yawRad = dampAngleRadians(prevYaw, Math.atan2(-x, -z), isHard ? 7 : 5, fixedDt);
      this.yawRate = wrapAngleRadians(this.yawRad - prevYaw) / fixedDt;
      if (Math.hypot(player.x - pos.x, player.z - pos.z) > 2.45) {
        const rushSpeed = this.spec.patrolSpeedMps * (isHard ? 1.3 : 1);
        wishX = x * rushSpeed;
        wishZ = z * rushSpeed;
      }
    } else if (!hold && this.patrolPoints.length > 1) {
      if (this.waitTimer > 0) {
        this.waitTimer = Math.max(0, this.waitTimer - fixedDt);
      } else {
        const target = this.patrolPoints[this.waypointIndex]!;
        const dx = target.x - pos.x;
        const dz = target.z - pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 1.3) {
          this.waypointIndex = (this.waypointIndex + 1) % this.patrolPoints.length;
          this.waitTimer = isHard ? 0.35 : 0.9;
        } else {
          const moveSpeed = this.spec.patrolSpeedMps * (isHard ? 1.22 : 1);
          wishX = (dx / dist) * moveSpeed;
          wishZ = (dz / dist) * moveSpeed;
          const desiredYaw = Math.atan2(-wishX, -wishZ);
          const prevYaw = this.yawRad;
          this.yawRad = dampAngleRadians(this.yawRad, desiredYaw, isHard ? 4.4 : 3.2, fixedDt);
          this.yawRate = fixedDt > 0 ? wrapAngleRadians(this.yawRad - prevYaw) / fixedDt : 0;
        }
      }
    }

    const blend = 1 - Math.exp(-(dodging ? 18 : 8) * fixedDt);
    this.velocityX = vel.x + (wishX - vel.x) * blend;
    this.velocityZ = vel.z + (wishZ - vel.z) * blend;

    const targetBodyY = this.supportGroundY + this.spec.chassisRideHeight;
    const heightErr = targetBodyY - pos.y;
    const springVelY =
      clamp(heightErr * 12.0, -4.5, 6.5) + Math.abs(ENGINE_CONFIG.gravity.y) * fixedDt;

    this.physicsBody.rigidBody.setLinvel(
      { x: this.velocityX, y: hits.length > 0 ? springVelY : vel.y, z: this.velocityZ },
      true,
    );
  }

  /** Follows the commander's path and returns the velocity to aim for. */
  private march(
    orders: MarchOrders,
    pos: Vector3Snapshot,
    charging: boolean,
    dt: number,
  ): { x: number; z: number } {
    const { path, target, nudge } = orders;
    while (path.length && Math.hypot(path[0]!.x - pos.x, path[0]!.z - pos.z) < 1.5) path.shift();
    const next = charging && !orders.shootOnMove ? undefined : path[0];
    let x = 0;
    let z = 0;
    if (next) {
      const dx = next.x - pos.x,
        dz = next.z - pos.z,
        length = Math.hypot(dx, dz);
      const speed = this.spec.patrolSpeedMps * orders.pace;
      x = (dx / length) * speed;
      z = (dz / length) * speed;
    }
    let heading: number | null = null;
    if (target && (orders.faceTarget || !next))
      heading = Math.atan2(pos.x - target.x, pos.z - target.z);
    else if (next) heading = Math.atan2(-x, -z);
    if (heading !== null) {
      const before = this.yawRad;
      const rate = this.spec.massKg > 4000 ? 2.1 : 4.6;
      this.yawRad = dampAngleRadians(before, heading, rate, dt);
      this.yawRate = wrapAngleRadians(this.yawRad - before) / dt;
    }
    return { x: x + nudge.x, z: z + nudge.z };
  }

  /** Visibility only affects rendering. Patrol, collision and network
   * updates continue even when the whole rig is outside the view. */
  prepareRender(view: WorldView, thermal = false) {
    if (this.disposed || !this.onField) return;
    this.finish.uniforms.uThermal.value = thermal && this.active;
    const point = this.object3D.position;
    const reach = 6 + this.spec.hullRadius * 3;
    const near = view.near(point, reach);
    let visible = view.visible(point, reach);
    // Past the shadow range, a machine behind a hill or a building is not drawn.
    if (visible && !near) visible = !this.hiddenFrom(view.observer);
    // Feet were left behind while it was out of sight; plant them afresh.
    if (this.unseen && visible && !this.distant && !this.collapse)
      this.locomotion.reset(this.rig, point, this.object3D.rotation.y);
    this.unseen = !visible;
    this.object3D.visible = visible;
    this.detail.setShadows(near);
  }

  /** Sight lines from the camera to the turret top and both flanks, a few
   * times a second. Hidden machines are checked more often, so one stepping
   * out of cover shows up at once. Only terrain and solid scenery block them. */
  private hiddenFrom(eye: Readonly<THREE.Vector3>): boolean {
    if (--this.sightFrames > 0) return this.occluded;
    this.sightFrames = this.occluded ? 3 : 8;
    const { x, y, z } = this.object3D.position;
    const { chassisRideHeight, hullHalfHeight, hullRadius, turretHull } = this.spec;
    const hull = y + chassisRideHeight;
    const top = hull + Math.max(hullHalfHeight, turretHull[0] + turretHull[1]);
    // Flanks lie across the line of sight.
    const dx = x - eye.x;
    const dz = z - eye.z;
    const across = hullRadius / Math.max(1e-3, Math.hypot(dx, dz));
    const samples: readonly (readonly [number, number, number])[] = [
      [x, top, z],
      [x + dz * across, hull, z - dx * across],
      [x - dz * across, hull, z + dx * across],
    ];
    this.occluded = samples.every(([sx, sy, sz]) => {
      const length = this.sightDir.set(sx - eye.x, sy - eye.y, sz - eye.z).length();
      if (length < 1) return false;
      this.sightDir.divideScalar(length);
      this.sightTarget.copy(eye);
      return !!this.physicsWorld.castRay(this.sightTarget, this.sightDir, length - 0.5, {
        solid: false,
        filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER,
      });
    });
    return this.occluded;
  }

  /** Spends fewer triangles on machines that are far from the camera. */
  viewFrom(camera: Vector3Snapshot, magnification = 1): void {
    // Wreckage keeps every piece as it breaks apart.
    if (this.disposed || !this.onField || this.collapse) return;
    const { x, y, z } = this.object3D.position;
    const distance = Math.hypot(camera.x - x, camera.y - y, camera.z - z);
    // Keep patrol physics and co-op aiming live. Foot placement only matters
    // near the camera, and must restart at the new position on approach.
    const distant = distance > 350;
    if (this.distant && !distant)
      this.locomotion.reset(this.rig, this.object3D.position, this.yawRad);
    this.distant = distant;
    this.detail.view(Math.max(1, (distance - this.spec.hullRadius) / magnification));
  }

  update(dt: number, interpolationAlpha: number): void {
    if (this.disposed || !this.onField) {
      return;
    }
    this.updateFinish(dt);
    if (this.collapse) {
      this.updateWreck(this.collapse, dt);
      return;
    }

    const pos = this.physicsBody.rigidBody.translation();
    this.currPhysicsPos.set(pos.x, pos.y, pos.z);
    this.interpolatedPos.lerpVectors(this.prevPhysicsPos, this.currPhysicsPos, interpolationAlpha);

    this.visualGroundY = damp(this.visualGroundY, this.supportGroundY, 18, dt);
    this.object3D.position.set(this.interpolatedPos.x, this.visualGroundY, this.interpolatedPos.z);
    const yaw =
      this.prevYawRad + wrapAngleRadians(this.yawRad - this.prevYawRad) * interpolationAlpha;
    this.object3D.rotation.y = yaw;
    // Legs only move for someone to see. Unseen machines are beyond the shadow
    // range and the reach of their footsteps, so nothing else depends on them.
    if (this.distant || this.unseen) {
      this.rig.setTurret(this.turretYawDeg, this.turretPitchDeg);
      return;
    }
    const chassisCompression = clamp(
      this.interpolatedPos.y - this.spec.chassisRideHeight - this.visualGroundY,
      -0.22,
      0.22,
    );

    const f = this.flinch;
    const step = Math.min(dt, 1 / 30);
    f.pitchSpeed -= (f.pitch * 150 + f.pitchSpeed * 11) * step;
    f.rollSpeed -= (f.roll * 150 + f.rollSpeed * 11) * step;
    f.pitch += f.pitchSpeed * step;
    f.roll += f.rollSpeed * step;
    // Charging a shot, the machine braces low on its legs; firing, it squats
    // and springs back up. Bigger guns brace deeper.
    const gun = this.awareness.weight;
    const charge = this.remoteControlled
      ? clamp((this.remoteAlert - 0.4) / 0.6, 0, 1)
      : this.awareness.state === 'charging'
        ? this.awareness.charge
        : 0;
    this.firePunch = Math.max(0, this.firePunch - dt * 4.5);
    const squat =
      charge * (0.05 + 0.13 * gun) + this.firePunch * this.firePunch * (0.06 + 0.16 * gun);

    this.locomotion.update(this.rig, {
      dt,
      rootPosition: this.object3D.position,
      yawRad: yaw,
      velocityX: this.velocityX,
      velocityZ: this.velocityZ,
      yawRateRadPerSec: this.yawRate,
      terrainPitchDeg: this.terrainPitchDeg + f.pitch,
      terrainRollDeg: this.terrainRollDeg + f.roll,
      chassisOffsetY: chassisCompression - squat,
    });

    // The sensor shifts from amber to red as an attack charges.
    this.finish.uniforms.uAlert.value = this.remoteControlled
      ? this.remoteAlert
      : this.awareness.state === 'patrol'
        ? 0
        : 0.4 + 0.6 * this.awareness.charge;
    this.rig.setTurret(this.turretYawDeg, this.turretPitchDeg);
  }

  private updateFinish(dt: number): void {
    const u = this.finish.uniforms;
    u.uTime.value = (u.uTime.value + dt) % 3600;
    u.uGround.value = this.visualGroundY;
    u.uFlash.value *= Math.exp(-11 * dt);
    if (this.collapse) return;
    const hurt = 1 - this.integrityRatio;
    u.uChar.value = damp(u.uChar.value, hurt * 0.62, 5, dt);
    u.uEmber.value = damp(u.uEmber.value, hurt > 0.3 ? hurt * 0.5 : 0, 3, dt);
    // A healthy reactor breathes; a damaged one drops out now and then.
    const t = u.uTime.value;
    const breath = 0.94 + 0.08 * Math.sin(t * 2.1 + this.initialSpawn.x);
    const fault = hurt > 0.45 && Math.sin(t * 17) * Math.sin(t * 5.3) > 0.55 ? 0.25 : 1;
    u.uPower.value = breath * fault;
  }

  private updateWreck(collapse: TideCollapse, dt: number): void {
    this.wreckAge += dt;
    const wasAirborne = !collapse.landed;
    collapse.update(dt);
    if (wasAirborne && collapse.landed) {
      const body = this.physicsBody.rigidBody;
      const p = body.translation();
      body.setTranslation({ x: p.x, y: this.visualGroundY + collapse.restHeight, z: p.z }, false);
      this.onCrash?.();
    }
    const u = this.finish.uniforms;
    u.uPower.value = collapse.power;
    u.uChar.value = damp(u.uChar.value, 0.96, 2.4, dt);
    // Glows hard for half a minute, then keeps a faint bed of embers.
    u.uEmber.value = Math.min(1, this.wreckAge * 3) * (0.13 + 0.87 * Math.exp(-this.wreckAge / 14));
  }

  private sampleGround(x: number, z: number) {
    const hit = this.physicsWorld.castRay(
      { x, y: this.visualGroundY + 1.6, z },
      { x: 0, y: -1, z: 0 },
      5,
      { solid: true, filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER },
    );
    return hit
      ? {
          point: new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z),
          normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
        }
      : {
          point: new THREE.Vector3(x, this.visualGroundY, z),
          normal: new THREE.Vector3(0, 1, 0),
        };
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.awareness.reset();
    this.onAttack = undefined;
    this.detail.dispose();
    this.finish.dispose();
    this.physicsWorld.removeRigidBody(this.physicsBody.rigidBody);
    this.object3D.parent?.remove(this.object3D);
  }
}
