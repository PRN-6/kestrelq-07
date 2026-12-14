import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUPS, CollisionLayer } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import type { LegionAwareness } from '@/game/entities/enemies/LegionAwareness';
import type { MechEffects } from '@/game/systems/animation/MechEffects';
import type { PlayerDefenseInfo, Vector3Snapshot } from '@/types/engine';

interface Pulse {
  mesh: THREE.Mesh;
  source?: RAPIER.RigidBody;
  direction: THREE.Vector3;
  remaining: number;
  damage: number;
  speed: number;
  visualOnly?: boolean;
}

export interface DefenseHooks {
  onDefense?(info: PlayerDefenseInfo): void;
  onIncomingImpact?(point: THREE.Vector3, damage: number): void;
  onRespawn?(): void;
  onPulseLaunched?(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    reach: number,
    source: RAPIER.RigidBody,
  ): void;
  onRemoteHurt?(seatId: number, damage: number, point: THREE.Vector3): void;
}

const SPEED = 29;
const SHIELD_SECONDS = 5;
const RESPAWN_SECONDS = 3;
const forward = new THREE.Vector3(0, 0, 1);
export const INITIAL_DEFENSE: PlayerDefenseInfo = {
  hull: 100,
  alerted: 0,
  charging: 0,
  incoming: 0,
  shieldSeconds: SHIELD_SECONDS,
  respawnSeconds: 0,
};

/** Slow, visible pulses keep their initial direction. A moving mech can dodge. */
export class EnemyAttacks {
  private readonly geometry = new THREE.SphereGeometry(1, 10, 6)
    .scale(0.095, 0.095, 0.83)
    .translate(0, 0, -0.83);
  private readonly material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(5, 0.42, 0.065),
    toneMapped: false,
  });
  private readonly pulses: Pulse[] = [];
  private shield = SHIELD_SECONDS;
  private respawn = 0;
  private hull = 100;
  private readout = INITIAL_DEFENSE;
  private coop = false;
  private localBodyHandle?: number;
  private remoteHitResolver?: (bodyHandle: number) => number | null;

  constructor(
    private readonly group: THREE.Group,
    private readonly physics: PhysicsWorld,
    private readonly effects: MechEffects,
    private readonly hooks: DefenseHooks,
  ) {}

  get status() {
    return this.readout;
  }
  get disabled() {
    return this.hull === 0;
  }

  setCoop(enabled: boolean): void {
    this.coop = enabled;
  }

  setLocalBodyHandle(handle?: number): void {
    this.localBodyHandle = handle;
  }

  setRemoteHitResolver(resolver?: (bodyHandle: number) => number | null): void {
    this.remoteHitResolver = resolver;
  }

  readonly launch = (contact: LegionAwareness, source: RAPIER.RigidBody) => {
    if (!this.coop && this.disabled) return;
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.name = 'Legion pulse';
    mesh.position.copy(contact.origin);
    mesh.quaternion.setFromUnitVectors(forward, contact.direction);
    this.group.add(mesh);
    this.effects.pulseFlash(mesh.position, false);
    this.pulses.push({
      mesh,
      source,
      direction: contact.direction.clone(),
      remaining: contact.pulseReach,
      damage: contact.profile.damage,
      speed: contact.pulseSpeed,
    });
    if (this.coop) {
      this.hooks.onPulseLaunched?.(contact.origin, contact.direction, contact.pulseReach, source);
    }
  };

  spawnRemotePulse(
    origin: Vector3Snapshot,
    direction: Vector3Snapshot,
    reach: number,
    source?: RAPIER.RigidBody,
    speed = SPEED,
  ): void {
    const dir = new THREE.Vector3(direction.x, direction.y, direction.z).normalize();
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.name = 'Legion pulse';
    mesh.position.set(origin.x, origin.y, origin.z);
    mesh.quaternion.setFromUnitVectors(forward, dir);
    this.group.add(mesh);
    this.effects.pulseFlash(mesh.position, false);
    this.pulses.push({
      mesh,
      source,
      direction: dir,
      remaining: reach,
      damage: 0,
      speed,
      visualOnly: true,
    });
  }

  applyRemoteDamage(amount: number, point: THREE.Vector3): void {
    if (this.disabled) return;
    const damage = this.shield <= 1e-6 ? Math.min(this.hull, Math.max(0, Math.round(amount))) : 0;
    this.hull -= damage;
    this.hooks.onIncomingImpact?.(point, damage);
    if (this.disabled) {
      this.respawn = RESPAWN_SECONDS;
    }
    this.publishDefense(this.readout.alerted, this.readout.charging);
  }

  fixedUpdate(dt: number, units: readonly EnemyUnit[]) {
    if (this.disabled) {
      this.respawn = Math.max(0, this.respawn - dt);
      if (this.respawn <= 1e-6) {
        if (!this.coop) {
          for (const unit of units) unit.awareness.reset();
          this.reset();
          this.hooks.onRespawn?.();
          return;
        }
        this.hull = 100;
        this.shield = SHIELD_SECONDS;
        this.respawn = 0;
        this.hooks.onRespawn?.();
      }
    } else {
      this.shield = Math.max(0, this.shield - dt);
    }

    if (!this.disabled || this.coop) {
      for (let i = this.pulses.length - 1; i >= 0; i--) {
        const pulse = this.pulses[i]!;
        const distance = Math.min(pulse.remaining, pulse.speed * dt);
        const pos = pulse.mesh.position;
        // Sweep the entire step so intervening cover can catch an airborne pulse.
        const hit = this.physics.castRay(pos, pulse.direction, distance, {
          filterGroups: COLLISION_GROUPS.HOSTILE_RAY_FILTER,
          excludeRigidBody: pulse.source,
        });
        pulse.remaining -= distance;
        if (!hit && pulse.remaining > 0) {
          pos.addScaledVector(pulse.direction, distance);
          continue;
        }
        pulse.mesh.removeFromParent();
        this.pulses.splice(i, 1);
        if (!hit) continue;
        pos.copy(hit.point);
        this.effects.pulseFlash(pos, true);
        if (pulse.visualOnly) {
          this.hooks.onIncomingImpact?.(pos, 0);
          continue;
        }
        const hitMech = hit.collider.collisionGroups() >>> 16 === CollisionLayer.MECH_BODY;
        if (hitMech) {
          const hitHandle = hit.collider.parent()?.handle;
          const remoteSeat =
            hitHandle !== undefined ? (this.remoteHitResolver?.(hitHandle) ?? null) : null;
          if (remoteSeat !== null) {
            this.hooks.onRemoteHurt?.(remoteSeat, pulse.damage, pos);
            continue;
          }
          if (this.localBodyHandle === undefined || hitHandle === this.localBodyHandle) {
            if (!this.disabled) {
              const damage = this.shield <= 1e-6 ? Math.min(this.hull, pulse.damage) : 0;
              this.hull -= damage;
              this.hooks.onIncomingImpact?.(pos, damage);
              if (this.disabled) {
                this.respawn = RESPAWN_SECONDS;
                if (!this.coop) {
                  this.clearPulses();
                  break;
                }
              }
            }
          }
        } else {
          this.hooks.onIncomingImpact?.(pos, 0);
        }
      }
    }

    let alerted = 0,
      charging = 0;
    for (const unit of units) {
      if (!unit.active) continue;
      if (unit.awarenessState !== 'patrol') alerted++;
      if (unit.awarenessState === 'charging') charging++;
    }
    this.publishDefense(alerted, charging);
  }

  private publishDefense(alerted: number, charging: number): void {
    const shieldSeconds = Math.ceil(this.shield - 1e-6) || 0;
    const respawnSeconds = Math.ceil(this.respawn - 1e-6) || 0;
    const incoming = this.pulses.length;
    const prev = this.readout;
    if (
      prev.hull !== this.hull ||
      prev.alerted !== alerted ||
      prev.charging !== charging ||
      prev.incoming !== incoming ||
      prev.shieldSeconds !== shieldSeconds ||
      prev.respawnSeconds !== respawnSeconds
    ) {
      this.readout = {
        hull: this.hull,
        alerted,
        charging,
        incoming,
        shieldSeconds,
        respawnSeconds,
      };
      this.hooks.onDefense?.(this.readout);
    }
  }

  private clearPulses() {
    for (const pulse of this.pulses) pulse.mesh.removeFromParent();
    this.pulses.length = 0;
  }

  reset() {
    this.clearPulses();
    this.hull = 100;
    this.shield = SHIELD_SECONDS;
    this.respawn = 0;
    this.readout = INITIAL_DEFENSE;
    this.hooks.onDefense?.(this.readout);
  }

  dispose() {
    this.clearPulses();
    this.geometry.dispose();
    this.material.dispose();
  }
}
