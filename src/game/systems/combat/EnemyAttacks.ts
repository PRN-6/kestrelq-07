import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUPS, CollisionLayer } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { GUN_WEIGHT, type TideAwareness } from '@/game/entities/enemies/TideAwareness';
import type { MechAbility } from './MechAbilities';
import type { MechEffects } from '@/game/systems/animation/MechEffects';
import type { PlayerDefenseSpec } from '@/game/entities/mech/PlayerMechCatalog';
import type { PlayerDefenseInfo, Vector3Snapshot } from '@/types/engine';

interface Pulse {
  mesh: THREE.Mesh;
  source?: RAPIER.RigidBody;
  direction: THREE.Vector3;
  remaining: number;
  damage: number;
  speed: number;
  /** 0 for a scout's gun, 1 for the heaviest tank. */
  weight: number;
  /** Whether it already went past the pilot, so it whistles only once. */
  passed: boolean;
  visualOnly?: boolean;
}

export interface DefenseHooks {
  onDefense?(info: PlayerDefenseInfo): void;
  onIncomingImpact?(point: THREE.Vector3, damage: number, weight: number): void;
  /** A Tide gun went off at this point. */
  onEnemyShot?(muzzle: THREE.Vector3, weight: number): void;
  /** A pulse went past the pilot without hitting. */
  onNearMiss?(point: THREE.Vector3): void;
  /** Something solid other than a Juggernaut was hit. */
  onStructureHit?(bodyHandle: number, damage: number, point: THREE.Vector3): void;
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
const NEAR_MISS_METRES = 6;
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
  private readonly tailGeometry = new THREE.ConeGeometry(0.2, 4.6, 8, 1, true)
    .rotateX(-Math.PI / 2)
    .translate(0, 0, -2.6);
  private readonly tailMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.6, 0.34, 0.07),
    blending: THREE.AdditiveBlending,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  private readonly muzzle = new THREE.Vector3();
  private readonly pulses: Pulse[] = [];
  private readonly spareMeshes: THREE.Mesh[] = [];
  private maxHull = 100;
  private bulwark = false;
  private shieldDuration = SHIELD_SECONDS;
  private repairScale = 1;
  private shield = SHIELD_SECONDS;
  private respawn = 0;
  private hull = 100;
  private readout = INITIAL_DEFENSE;
  private coop = false;
  private localBodyHandle?: number;
  /** Where the pilot is, so passing pulses can be heard. */
  listener?: THREE.Vector3;
  private remoteHitResolver?: (bodyHandle: number) => number | null;

  constructor(
    private readonly group: THREE.Group,
    private readonly physics: PhysicsWorld,
    private readonly effects: MechEffects,
    private readonly hooks: DefenseHooks,
  ) {}

  /** Applies class armor/shield/repair scaling while keeping external hull as 0–100%. */
  setDefenseProfile(defense: PlayerDefenseSpec): void {
    this.maxHull = Math.max(25, defense.maxHull);
    this.shieldDuration = defense.shieldSeconds;
    this.repairScale = defense.repairScale;
    this.shield = Math.min(this.shield, this.shieldDuration);
    this.publishDefense(this.readout.alerted, this.readout.charging);
  }

  get status() {
    return this.readout;
  }
  get disabled() {
    return this.hull === 0;
  }

  /** The battle goes on while this pilot is knocked out. */
  setCoop(enabled: boolean): void {
    this.coop = enabled;
  }

  setLocalBodyHandle(handle?: number): void {
    this.localBodyHandle = handle;
  }

  setRemoteHitResolver(resolver?: (bodyHandle: number) => number | null): void {
    this.remoteHitResolver = resolver;
  }

  /** `muzzle` is where the barrel ends; the pulse itself starts inside the hull. */
  readonly launch = (
    contact: TideAwareness,
    source: RAPIER.RigidBody,
    muzzle: THREE.Vector3 = contact.origin,
  ) => {
    if (!this.coop && this.disabled) return;
    this.pulses.push({
      mesh: this.createPulse(contact.origin, contact.direction, muzzle, contact.weight),
      source,
      direction: contact.direction.clone(),
      remaining: contact.pulseReach,
      damage: contact.pulseDamage,
      speed: contact.pulseSpeed,
      weight: contact.weight,
      passed: false,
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
    weight = 0,
    muzzle: Vector3Snapshot = origin,
  ): void {
    const dir = new THREE.Vector3(direction.x, direction.y, direction.z).normalize();
    this.muzzle.set(muzzle.x, muzzle.y, muzzle.z);
    this.pulses.push({
      mesh: this.createPulse(origin, dir, this.muzzle, weight),
      source,
      direction: dir,
      remaining: reach,
      damage: 0,
      speed,
      weight,
      passed: false,
      visualOnly: true,
    });
  }

  /** The glowing bolt, the flash at the barrel and the report. */
  private createPulse(
    origin: Vector3Snapshot,
    direction: THREE.Vector3,
    muzzle: THREE.Vector3,
    weight: number,
  ): THREE.Mesh {
    let mesh = this.spareMeshes.pop();
    if (!mesh) {
      mesh = new THREE.Mesh(this.geometry, this.material);
      mesh.name = 'Tide pulse';
      mesh.add(new THREE.Mesh(this.tailGeometry, this.tailMaterial));
    }
    mesh.position.set(origin.x, origin.y, origin.z);
    mesh.quaternion.setFromUnitVectors(forward, direction);
    const size = 1 + weight * 1.1;
    // Leave a visible gap between fast pulses. Heavy single shots keep their long trail.
    mesh.scale.set(size, size, weight <= 0.3 || weight === GUN_WEIGHT.squall ? 0.54 : size);
    this.group.add(mesh);
    this.effects.tideMuzzle(muzzle, direction, weight);
    this.hooks.onEnemyShot?.(muzzle, weight);
    return mesh;
  }

  /** Blast damage from something other than a pulse, such as artillery. */
  hurt(amount: number, point: THREE.Vector3, weight = 1): void {
    if (this.disabled) return;
    const scaled = this.scaleDamage(amount);
    const damage = this.shield <= 1e-6 ? Math.min(this.hull, Math.max(0, Math.round(scaled))) : 0;
    this.hull -= damage;
    this.hooks.onIncomingImpact?.(point, damage, weight);
    if (this.disabled) this.respawn = RESPAWN_SECONDS;
    this.publishDefense(this.readout.alerted, this.readout.charging);
  }

  /** Field repairs. Returns true while there is still something to fix. */
  repair(amount: number): boolean {
    if (this.disabled || this.hull >= 100) return false;
    this.hull = Math.min(100, this.hull + amount * this.repairScale);
    this.publishDefense(this.readout.alerted, this.readout.charging);
    return this.hull < 100;
  }

  applyRemoteDamage(amount: number, point: THREE.Vector3): void {
    this.hurt(amount, point, 0.4);
  }

  private scaleDamage(amount: number): number {
    return amount * (100 / this.maxHull) * (this.bulwark ? 0.25 : 1);
  }

  applyAbility(ability: MechAbility, dt: number): void {
    this.bulwark = ability.active('juggernaut');
    if (ability.active('skirmisher')) this.repair(5 * dt);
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
        this.shield = this.shieldDuration;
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
          this.checkNearMiss(pulse);
          continue;
        }
        this.recycle(pulse.mesh);
        this.pulses.splice(i, 1);
        if (!hit) continue;
        pos.copy(hit.point);
        this.effects.pulseHit(pos, pulse.weight);
        if (pulse.visualOnly) {
          this.hooks.onIncomingImpact?.(pos, 0, pulse.weight);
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
              const scaled = this.scaleDamage(pulse.damage);
              const damage = this.shield <= 1e-6 ? Math.min(this.hull, scaled) : 0;
              this.hull -= damage;
              this.hooks.onIncomingImpact?.(pos, damage, pulse.weight);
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
          this.hooks.onIncomingImpact?.(pos, 0, pulse.weight);
          const struck = hit.collider.parent()?.handle;
          if (struck !== undefined) this.hooks.onStructureHit?.(struck, pulse.damage, pos);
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

  private checkNearMiss(pulse: Pulse): void {
    if (pulse.passed || !this.listener) return;
    const gap = this.muzzle.subVectors(this.listener, pulse.mesh.position);
    if (gap.lengthSq() > NEAR_MISS_METRES ** 2 || gap.dot(pulse.direction) > 0) return;
    pulse.passed = true;
    this.hooks.onNearMiss?.(pulse.mesh.position);
  }

  private publishDefense(alerted: number, charging: number): void {
    const hull = Math.ceil(this.hull);
    const shieldSeconds = Math.ceil(this.shield - 1e-6) || 0;
    const respawnSeconds = Math.ceil(this.respawn - 1e-6) || 0;
    const incoming = this.pulses.length;
    const prev = this.readout;
    if (
      prev.hull !== hull ||
      prev.alerted !== alerted ||
      prev.charging !== charging ||
      prev.incoming !== incoming ||
      prev.shieldSeconds !== shieldSeconds ||
      prev.respawnSeconds !== respawnSeconds
    ) {
      this.readout = {
        hull,
        alerted,
        charging,
        incoming,
        shieldSeconds,
        respawnSeconds,
      };
      this.hooks.onDefense?.(this.readout);
    }
  }

  private recycle(mesh: THREE.Mesh): void {
    mesh.removeFromParent();
    if (this.spareMeshes.length < 32) this.spareMeshes.push(mesh);
  }

  private clearPulses() {
    for (const pulse of this.pulses) this.recycle(pulse.mesh);
    this.pulses.length = 0;
  }

  reset() {
    this.clearPulses();
    this.bulwark = false;
    this.hull = 100;
    this.shield = this.shieldDuration;
    this.respawn = 0;
    this.readout = { ...INITIAL_DEFENSE, shieldSeconds: Math.ceil(this.shieldDuration) };
    this.hooks.onDefense?.(this.readout);
  }

  dispose() {
    this.clearPulses();
    this.spareMeshes.length = 0;
    this.geometry.dispose();
    this.material.dispose();
    this.tailGeometry.dispose();
    this.tailMaterial.dispose();
  }
}
