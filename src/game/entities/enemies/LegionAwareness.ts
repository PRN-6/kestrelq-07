import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { COLLISION_GROUPS, CollisionLayer } from '@/game/physics/CollisionGroups';
import type { EnemyThreatLevel, Vector3Snapshot } from '@/types/engine';
import { dampAngleRadians, wrapAngleRadians } from '@/utils/math';
import type { LegionUnitId, LegionUnitSpec } from './LegionCatalog';

type Contact = 'patrol' | 'search' | 'tracking' | 'charging';
interface Behavior {
  sight: number;
  windup: number;
  recovery: number;
  damage: number;
}
interface ThreatTuning {
  readonly sightScale: number;
  readonly proximityMetres: number;
  readonly memorySeconds: number;
  readonly windupScale: number;
  readonly recoveryScale: number;
  readonly damageScale: number;
  readonly turretTrackRate: number;
  readonly pulseSpeed: number;
}

const profiles: Record<LegionUnitId, Behavior> = {
  ameise: { sight: 96, windup: 0.85, recovery: 2.5, damage: 4 },
  grauwolf: { sight: 72, windup: 0.95, recovery: 2.9, damage: 6 },
  mine: { sight: 38, windup: 0.55, recovery: 2.6, damage: 12 },
  lowe: { sight: 88, windup: 1.25, recovery: 3.6, damage: 10 },
  dinosauria: { sight: 105, windup: 1.6, recovery: 4.3, damage: 14 },
  skorpion: { sight: 115, windup: 1.45, recovery: 4.0, damage: 11 },
  phonix: { sight: 64, windup: 0.7, recovery: 2.1, damage: 5 },
};

export const PROXIMITY_METRES = 15;
export const THREAT_TUNING: Record<EnemyThreatLevel, ThreatTuning> = {
  standard: {
    sightScale: 1,
    proximityMetres: PROXIMITY_METRES,
    memorySeconds: 3,
    windupScale: 1,
    recoveryScale: 1,
    damageScale: 1,
    turretTrackRate: 5.5,
    pulseSpeed: 29,
  },
  hard: {
    sightScale: 1.25,
    proximityMetres: 22,
    memorySeconds: 5,
    windupScale: 0.72,
    recoveryScale: 0.65,
    damageScale: 1.5,
    turretTrackRate: 8.2,
    pulseSpeed: 37,
  },
};

/** How big each machine's gun is: 0 is a light weapon, 1 the heaviest cannon. */
export const GUN_WEIGHT: Record<LegionUnitId, number> = {
  ameise: 0.05,
  grauwolf: 0.3,
  mine: 0.2,
  lowe: 0.75,
  dinosauria: 1,
  skorpion: 0.65,
  phonix: 0.2,
};

/** Something to shoot at. `structure` is the physics body of a building. */
export interface LegionTarget extends Vector3Snapshot {
  readonly structure?: number;
}

const HALF_VIEW = Math.PI / 3;
const ALIGNMENT = 0.12;
const CONTACT_REACH = 3.3;

/** Light machines fire in short strings. Heavier machines keep their single attacks. */
const BURSTS: Partial<Record<LegionUnitId, { count: number; gap: number }>> = {
  ameise: { count: 2, gap: 0.18 },
  grauwolf: { count: 3, gap: 0.15 },
  phonix: { count: 4, gap: 0.12 },
};

/** One fixed-step decision drives both the visible sensor and the attack. */
export class LegionAwareness {
  state: Contact = 'patrol';
  charge = 0;
  yaw = 0;
  pitch = 0;
  readonly origin = new THREE.Vector3();
  readonly direction = new THREE.Vector3();
  pulseReach = 0;
  /** Share of the target's movement the gunner anticipates, 0 to 1. */
  lead = 0;
  /** Holds fire while still tracking, for example to let others shoot first. */
  holdFire = false;
  readonly weight: number;
  pulseSpeed: number;
  /** Damage of the individual pulse just released. */
  pulseDamage: number;
  private readonly burstCount: number;
  private readonly burstGap: number;
  private pulsesLeft = 0;
  private scouted = false;
  private readonly lastContact = new THREE.Vector3();
  private readonly previous = new THREE.Vector3();
  private readonly drift = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private seen = false;
  private readonly lastKnown = new THREE.Vector3();
  private memory = 0;
  private cooldown = 0;
  private scanTime = 0;
  readonly profile: Behavior;
  readonly threat: EnemyThreatLevel;
  private readonly tuning: ThreatTuning;

  constructor(
    private readonly spec: LegionUnitSpec,
    threat: EnemyThreatLevel = 'standard',
  ) {
    this.threat = threat;
    this.tuning = THREAT_TUNING[threat];
    const base = profiles[spec.id];
    this.profile = {
      sight: base.sight * this.tuning.sightScale,
      windup: base.windup * this.tuning.windupScale,
      recovery: base.recovery * this.tuning.recoveryScale,
      damage: Math.round(base.damage * this.tuning.damageScale),
    };
    this.pulseSpeed = this.tuning.pulseSpeed;
    this.weight = GUN_WEIGHT[spec.id];
    this.pulseDamage = this.profile.damage;
    const burst = BURSTS[spec.id];
    this.burstCount = burst ? burst.count + (threat === 'hard' ? 1 : 0) : 1;
    this.burstGap = (burst?.gap ?? 0) * (threat === 'hard' ? 0.85 : 1);
  }

  /** Back to the gunnery of a lone sentry. */
  standDown(): void {
    this.lead = 0;
    this.holdFire = false;
    this.pulseSpeed = this.tuning.pulseSpeed;
  }

  reset() {
    this.state = 'patrol';
    this.charge = this.memory = this.cooldown = this.scanTime = this.yaw = this.pitch = 0;
    this.lastKnown.set(0, 0, 0);
    this.pulseReach = 0;
    this.pulsesLeft = 0;
    this.scouted = false;
    this.pulseDamage = this.profile.damage;
    this.drift.set(0, 0, 0);
    this.seen = false;
  }

  /** Another machine reported this position, so the turret starts to turn there. */
  inform(at: Vector3Snapshot): void {
    if (this.memory > 1) return;
    this.lastKnown.set(at.x, at.y, at.z);
    this.memory = 1.2;
  }

  /** True on the single simulation tick that releases a pulse. */
  step(
    dt: number,
    physics: PhysicsWorld,
    body: RAPIER.RigidBody,
    hullYaw: number,
    player: LegionTarget | null,
  ): boolean {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.scanTime += dt;
    const pos = body.translation();
    this.origin.set(pos.x, pos.y + this.spec.turretHull[0], pos.z);
    let distance = Infinity;
    let near = false;
    let visible = false;
    if (player) {
      this.direction.subVectors(player, this.origin);
      distance = this.direction.length();
      near = distance <= this.tuning.proximityMetres;
      const bearing = Math.atan2(-this.direction.x, -this.direction.z);
      const inView =
        distance <= this.profile.sight &&
        Math.abs(wrapAngleRadians(bearing - hullYaw - this.yaw)) <= HALF_VIEW;
      if ((near || inView) && distance > 0.01) {
        this.direction.divideScalar(distance);
        const obstacle = physics.castRay(this.origin, this.direction, distance, {
          filterGroups: COLLISION_GROUPS.HOSTILE_RAY_FILTER,
          excludeRigidBody: body,
        });
        visible =
          !obstacle ||
          obstacle.collider.collisionGroups() >>> 16 === CollisionLayer.MECH_BODY ||
          (player.structure !== undefined &&
            obstacle.collider.parent()?.handle === player.structure);
      }
    }

    if (player && (visible || near)) {
      this.memory = this.tuning.memorySeconds;
      this.lastKnown.copy(player);
      if (this.lead > 0) this.anticipate(player, distance, dt);
    } else this.memory = Math.max(0, this.memory - dt);

    if (!visible) this.seen = false;

    // A hidden player outside proximity cannot update the remembered position.
    const dx = this.lastKnown.x - this.origin.x,
      dz = this.lastKnown.z - this.origin.z;
    const targetYaw =
      this.memory > 0 ? Math.atan2(-dx, -dz) - hullYaw : Math.sin(this.scanTime * 0.85) * 0.56;
    const targetPitch =
      this.memory > 0 ? Math.atan2(this.lastKnown.y - this.origin.y, Math.hypot(dx, dz)) : 0.035;
    this.yaw = wrapAngleRadians(
      dampAngleRadians(this.yaw, targetYaw, this.tuning.turretTrackRate, dt),
    );
    this.pitch = THREE.MathUtils.damp(this.pitch, targetPitch, this.tuning.turretTrackRate, dt);

    this.state = visible ? 'tracking' : this.memory > 0 ? 'search' : 'patrol';
    const aligned =
      Math.abs(wrapAngleRadians(targetYaw - this.yaw)) < ALIGNMENT &&
      Math.abs(targetPitch - this.pitch) < ALIGNMENT;
    const maxReach = this.spec.id === 'mine' ? CONTACT_REACH : this.profile.sight;
    const inReach = distance <= maxReach;
    // Never transfer a partly fired burst to a building or a new, distant pilot.
    const lostContact =
      this.pulsesLeft > 0 &&
      player &&
      (player.structure !== undefined || this.lastContact.distanceToSquared(player) > 16);
    if (!player || !visible || !inReach || !aligned || this.holdFire || lostContact) {
      if (this.pulsesLeft > 0) this.cooldown = this.profile.recovery;
      this.pulsesLeft = 0;
      if (!visible || lostContact) this.scouted = false;
      this.charge = 0;
      return false;
    }
    if (!this.pulsesLeft && this.cooldown > 0) return false;
    this.state = 'charging';
    if (this.pulsesLeft > 0) {
      this.lastContact.copy(player);
      if (this.cooldown > 1e-6) return false;
    } else {
      this.charge += dt / this.profile.windup;
      if (this.charge < 1) return false;
      // Scouts open with one warning shot. Continuous contact unlocks their burst.
      const probing = this.spec.id === 'ameise' && !this.scouted;
      this.scouted = player.structure === undefined;
      this.pulsesLeft = probing || !this.scouted ? 1 : this.burstCount;
      this.lastContact.copy(player);
      this.pulseDamage =
        this.pulsesLeft === 1
          ? this.profile.damage
          : Math.round((this.profile.damage * 1.35) / this.pulsesLeft);
    }
    this.pulsesLeft--;
    // Keep the red lock and siege firing slot until the last pulse.
    this.charge = this.pulsesLeft > 0 ? 1 : 0;
    this.state = this.pulsesLeft > 0 ? 'charging' : 'tracking';
    this.cooldown = this.pulsesLeft > 0 ? this.burstGap : this.profile.recovery;
    // Expire just past the contact so a missed pulse stops warning the pilot.
    this.pulseReach = Math.min(maxReach, distance + 3);
    if (this.lead > 0) this.direction.subVectors(this.aim, this.origin).normalize();
    return true;
  }

  /** Aims where the target will be once the pulse gets there. */
  private anticipate(target: Vector3Snapshot, distance: number, dt: number): void {
    if (this.seen && dt > 0) {
      this.aim.subVectors(target, this.previous).divideScalar(dt);
      // A respawn or a new target looks like a jump, not like movement.
      if (this.aim.lengthSq() < 900) this.drift.lerp(this.aim, 1 - Math.exp(-5 * dt));
      else this.drift.set(0, 0, 0);
    }
    this.seen = true;
    this.previous.copy(target);
    const flight = Math.min(1.7, distance / this.pulseSpeed);
    this.aim.copy(target).addScaledVector(this.drift, flight * this.lead);
    this.aim.y = target.y;
    this.lastKnown.copy(this.aim);
  }
}
