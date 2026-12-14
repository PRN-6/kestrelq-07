import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { COLLISION_GROUPS, CollisionLayer } from '@/game/physics/CollisionGroups';
import type { Vector3Snapshot } from '@/types/engine';
import { dampAngleRadians, wrapAngleRadians } from '@/utils/math';
import type { LegionUnitId, LegionUnitSpec } from './LegionCatalog';

type Contact = 'patrol' | 'search' | 'tracking' | 'charging';
interface Behavior {
  sight: number;
  windup: number;
  recovery: number;
  damage: number;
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
const HALF_VIEW = Math.PI / 3;
const MEMORY_SECONDS = 3;
const ALIGNMENT = 0.12;
const CONTACT_REACH = 3.3;

/** One fixed-step decision drives both the visible sensor and the attack. */
export class LegionAwareness {
  state: Contact = 'patrol';
  charge = 0;
  yaw = 0;
  pitch = 0;
  readonly origin = new THREE.Vector3();
  readonly direction = new THREE.Vector3();
  pulseReach = 0;
  private readonly lastKnown = new THREE.Vector3();
  private memory = 0;
  private cooldown = 0;
  private scanTime = 0;
  readonly profile: Behavior;

  constructor(private readonly spec: LegionUnitSpec) {
    this.profile = profiles[spec.id];
  }

  reset() {
    this.state = 'patrol';
    this.charge = this.memory = this.cooldown = this.scanTime = this.yaw = this.pitch = 0;
    this.lastKnown.set(0, 0, 0);
    this.pulseReach = 0;
  }

  /** True on the single simulation tick that releases a pulse. */
  step(
    dt: number,
    physics: PhysicsWorld,
    body: RAPIER.RigidBody,
    hullYaw: number,
    player: Vector3Snapshot | null,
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
      near = distance <= PROXIMITY_METRES;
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
          !obstacle || obstacle.collider.collisionGroups() >>> 16 === CollisionLayer.MECH_BODY;
      }
    }

    if (player && (visible || near)) {
      this.memory = MEMORY_SECONDS;
      this.lastKnown.copy(player);
    } else this.memory = Math.max(0, this.memory - dt);

    // A hidden player outside proximity cannot update the remembered position.
    const dx = this.lastKnown.x - this.origin.x,
      dz = this.lastKnown.z - this.origin.z;
    const targetYaw =
      this.memory > 0 ? Math.atan2(-dx, -dz) - hullYaw : Math.sin(this.scanTime * 0.85) * 0.56;
    const targetPitch =
      this.memory > 0 ? Math.atan2(this.lastKnown.y - this.origin.y, Math.hypot(dx, dz)) : 0.035;
    this.yaw = wrapAngleRadians(dampAngleRadians(this.yaw, targetYaw, 5.5, dt));
    this.pitch = THREE.MathUtils.damp(this.pitch, targetPitch, 5.5, dt);

    this.state = visible ? 'tracking' : this.memory > 0 ? 'search' : 'patrol';
    const aligned =
      Math.abs(wrapAngleRadians(targetYaw - this.yaw)) < ALIGNMENT &&
      Math.abs(targetPitch - this.pitch) < ALIGNMENT;
    const maxReach = this.spec.id === 'mine' ? CONTACT_REACH : this.profile.sight;
    const inReach = distance <= maxReach;
    if (!visible || !inReach || !aligned || this.cooldown > 0) {
      this.charge = 0;
      return false;
    }
    this.state = 'charging';
    this.charge += dt / this.profile.windup;
    if (this.charge < 1) return false;
    this.cooldown = this.profile.recovery;
    // Expire just past the contact so a missed pulse stops warning the pilot.
    this.pulseReach = Math.min(maxReach, distance + 3);
    this.charge = 0;
    this.state = 'tracking';
    return true;
  }
}
