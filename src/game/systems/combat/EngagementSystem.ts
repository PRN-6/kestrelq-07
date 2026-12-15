import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { MechEffects } from '@/game/systems/animation/MechEffects';
import { WreckDebris } from '@/game/systems/animation/WreckDebris';
import { WreckSmoke } from '@/game/systems/animation/WreckSmoke';
import type { ArtilleryImpactEvent } from '@/game/systems/combat/ArtillerySystem';
import type { BulletImpact } from '@/game/systems/combat/Minigun';
import type { TideUnitId } from '@/game/entities/enemies/TideCatalog';
import { EnemyAttacks, type DefenseHooks } from './EnemyAttacks';
import { heightAt, randomStream } from '@/game/world/terrain/Valley';
import type { CombatHitInfo, CombatStatusInfo, CombatTargetInfo } from '@/types/engine';
import { clamp } from '@/utils/math';

export const SHELL_DIRECT_DAMAGE = 100;
const SHELL_SPLASH_DAMAGE = 52;
const SPLASH_RADIUS_METERS = 4.6;
export const BULLET_DAMAGE = 4;
/** Share of a bullet's damage that gets through the thicker hulls. */
const BULLET_PIERCE: Partial<Record<TideUnitId, number>> = {
  halberd: 0.5,
  colossus: 0.35,
  squall: 0.8,
};
/** Bullets are added up and applied together, ten times a second. */
const BURST_SECONDS = 0.1;
/** Below this share of its integrity a machine starts to trail smoke. */
const SMOKING_RATIO = 0.62;

interface Burst {
  readonly unit: number;
  readonly pilot?: number;
  readonly push: THREE.Vector3;
  amount: number;
}

export interface UnitDamagedEvent {
  readonly unitIndex: number;
  readonly by: number;
  readonly amount: number;
  readonly remaining: number;
  readonly push: THREE.Vector3;
  readonly direct: boolean;
}

export interface EngagementHooks extends DefenseHooks {
  onHit?(info: CombatHitInfo): void;
  onStatus?(info: CombatStatusInfo): void;
  onUnitDamaged?(event: UnitDamagedEvent): void;
  /** A hull crashed to the ground at this point. */
  onCrash?(at: THREE.Vector3, massKg: number): void;
  onDestroyed?(at: THREE.Vector3): void;
}

/**
 * Turns shell impacts into damage, and keeps the aftermath alive: fire and
 * smoke over each wreck, trailing smoke on crippled machines and torn plating
 * on the ground. Wrecks stay until the sandbox is reset.
 */
export class EngagementSystem {
  readonly incoming: EnemyAttacks;
  readonly group = new THREE.Group();
  readonly smoke: WreckSmoke;
  readonly debris: WreckDebris;
  private readonly units: EnemyUnit[] = [];
  private readonly emission = new Map<EnemyUnit, { smoke: number; fire: number }>();
  private readonly random = randomStream(9127);
  private readonly bursts = new Map<string, Burst>();
  private burstClock = 0;
  private readonly anchor = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly physicsWorld: PhysicsWorld,
    private readonly effects: MechEffects,
    sunDirection: THREE.Vector3,
    private readonly hooks: EngagementHooks = {},
  ) {
    this.group.name = 'Battle aftermath';
    this.incoming = new EnemyAttacks(this.group, physicsWorld, effects, hooks);
    this.smoke = new WreckSmoke(this.group, sunDirection);
    this.debris = new WreckDebris(this.group, (x, z, y) => this.groundY(x, z, y), this.random);
    scene.add(this.group);
  }

  get status(): CombatStatusInfo {
    const fielded = this.units.filter((unit) => unit.stationed);
    return {
      hostilesRemaining: fielded.filter((unit) => !unit.isDestroyed).length,
      hostilesTotal: fielded.length,
    };
  }

  register(unit: EnemyUnit): void {
    this.units.push(unit);
    unit.onAttack = this.incoming.launch;
    this.emission.set(unit, { smoke: 0, fire: 0 });
    unit.onCrash = () => {
      unit.getCorePosition(this.anchor);
      const at = this.anchor.clone();
      at.y = this.groundY(at.x, at.z, at.y + 1) + 0.1;
      const weight = clamp(unit.spec.massKg / 4000, 0.35, 1.3);
      this.effects.footfall(at, 0, 0, weight);
      this.effects.footfall(at, 0, 0, weight * 0.7);
      this.hooks.onCrash?.(at, unit.spec.massKg);
    };
  }

  getUnitAt(index: number): EnemyUnit | undefined {
    return this.units[index];
  }

  indexOfUnit(unit: EnemyUnit): number {
    return this.units.indexOf(unit);
  }

  indexOfBody(body: RAPIER.RigidBody): number {
    return this.units.findIndex((unit) => unit.ownsBody(body.handle));
  }

  /** Applies one shell: full damage to whatever it struck, less around it. */
  resolveImpact(impact: ArtilleryImpactEvent): void {
    let best: CombatHitInfo | null = null;
    const by = impact.pilot ?? 0;
    let anyDestroyed = false;
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[index]!;
      if (!unit.active) continue;
      const direct = impact.bodyHandle !== null && unit.ownsBody(impact.bodyHandle);
      unit.getCorePosition(this.anchor);
      let amount = impact.directDamage ?? SHELL_DIRECT_DAMAGE;
      if (!direct) {
        const radius = impact.splashRadiusMeters ?? SPLASH_RADIUS_METERS;
        const splash = impact.splashDamage ?? SHELL_SPLASH_DAMAGE;
        const gap = Math.max(0, this.anchor.distanceTo(impact.point) - unit.spec.hullRadius * 0.85);
        amount = splash * (1 - gap / radius);
        if (amount < 6) continue;
      }
      const push = direct
        ? impact.direction
        : new THREE.Vector3().subVectors(this.anchor, impact.point).setY(0).normalize();
      const info = this.damage(index, amount, push, by, direct);
      if (info.destroyed) anyDestroyed = true;
      if (!best || info.destroyed || (!best.destroyed && info.damage > best.damage)) best = info;
    }
    if (best) {
      if (impact.pilot === undefined) this.hooks.onHit?.(best);
      if (anyDestroyed) this.hooks.onStatus?.(this.status);
    }
  }

  /** Counts one minigun round. The damage lands with the rest of its burst. */
  resolveBullet(impact: BulletImpact): 'armour' | 'metal' | null {
    const { bodyHandle, pilot, direction } = impact;
    if (bodyHandle === null) return null;
    const index = this.units.findIndex((unit) => unit.ownsBody(bodyHandle));
    const unit = this.units[index];
    if (!unit?.active) return null;
    const pierce = BULLET_PIERCE[unit.spec.id] ?? 1;
    const key = `${pilot ?? 'me'}:${index}`;
    const burst = this.bursts.get(key);
    if (burst) burst.amount += BULLET_DAMAGE * pierce;
    else
      this.bursts.set(key, {
        unit: index,
        pilot,
        push: direction.clone(),
        amount: BULLET_DAMAGE * pierce,
      });
    return pierce < 0.6 ? 'armour' : 'metal';
  }

  private applyBursts(): void {
    let destroyed = false;
    for (const { unit, pilot, push, amount } of this.bursts.values()) {
      if (!this.units[unit]!.active) continue;
      const info = this.damage(unit, amount, push, pilot ?? 0, true);
      if (!info.destroyed) this.units[unit]!.tryDodge(push);
      if (pilot === undefined) this.hooks.onHit?.({ ...info, rapid: true });
      destroyed ||= info.destroyed;
    }
    this.bursts.clear();
    if (destroyed) this.hooks.onStatus?.(this.status);
  }

  /** A machine that blows itself up, or is caught in its own side's blast. */
  wreck(unit: EnemyUnit, push: THREE.Vector3): void {
    if (!unit.active) return;
    this.damage(this.units.indexOf(unit), unit.currentIntegrity, push, 0, true);
    this.hooks.onStatus?.(this.status);
  }

  private damage(
    index: number,
    amount: number,
    push: THREE.Vector3,
    by: number,
    direct: boolean,
  ): CombatHitInfo {
    const unit = this.units[index]!;
    const destroyed = unit.takeDamage(amount, push);
    if (destroyed) this.destroy(unit, push);
    this.hooks.onUnitDamaged?.({
      unitIndex: index,
      by,
      amount,
      remaining: unit.currentIntegrity,
      push,
      direct,
    });
    return {
      unitId: unit.id,
      name: unit.spec.name,
      damage: Math.round(amount),
      integrityRatio: unit.integrityRatio,
      direct,
      destroyed,
      threat: unit.threat,
      area: unit.area,
    };
  }

  /** Applies authoritative damage/destruction from the host on a guest client. */
  applyNetworkHit(
    unitIndex: number,
    byMe: boolean,
    amount: number,
    remaining: number,
    push: THREE.Vector3,
    direct: boolean,
  ): void {
    const unit = this.units[unitIndex];
    if (!unit) return;
    const destroyed = unit.applyNetworkHit(amount, remaining, push);
    if (destroyed) {
      this.destroy(unit, push);
      this.hooks.onStatus?.(this.status);
    }
    if (byMe) {
      this.hooks.onHit?.({
        unitId: unit.id,
        name: unit.spec.name,
        damage: Math.round(amount),
        integrityRatio: unit.integrityRatio,
        direct,
        destroyed,
        threat: unit.threat,
        area: unit.area,
      });
    }
  }

  /** Updates status when a guest learns from a snapshot that a unit collapsed. */
  notifySnapshotDestroyed(): void {
    this.hooks.onStatus?.(this.status);
  }

  /** Only the exposed machine in the shot's path gets to react, before impact. */
  reactToShot(origin: THREE.Vector3, direction: THREE.Vector3): void {
    const unit = this.targetAlong(origin, direction, 125);
    if (unit?.awarenessState === 'tracking' || unit?.awarenessState === 'charging') {
      unit.tryDodge(direction);
    }
  }

  private targetAlong(from: THREE.Vector3, dir: THREE.Vector3, maxDistance: number) {
    const hit = this.physicsWorld.castRay(from, dir, maxDistance, {
      solid: true,
      filterGroups: COLLISION_GROUPS.PROJECTILE_RAY_FILTER,
    });
    const handle = hit?.collider.parent()?.handle;
    if (!hit || handle === undefined) return null;
    return this.units.find((u) => u.active && u.ownsBody(handle));
  }

  /** The machine under the crosshair, if nothing solid is in the way. */
  findTarget(camera: THREE.Camera, maxDistance = 220): CombatTargetInfo | null {
    const unit = this.targetAlong(
      camera.getWorldPosition(new THREE.Vector3()),
      camera.getWorldDirection(new THREE.Vector3()),
      maxDistance,
    );
    return unit
      ? {
          unitId: unit.id,
          name: unit.spec.name,
          integrityRatio: unit.integrityRatio,
          threat: unit.threat,
          area: unit.area,
        }
      : null;
  }

  fixedUpdate(dt: number): void {
    this.incoming.fixedUpdate(dt, this.units);
    this.burstClock += dt;
    if (this.burstClock >= BURST_SECONDS) {
      this.burstClock = 0;
      if (this.bursts.size > 0) this.applyBursts();
    }
  }

  update(dt: number): void {
    for (const unit of this.units) if (unit.stationed) this.emitFrom(unit, dt);
    this.smoke.advance(dt);
    this.debris.update(dt);
  }

  reset(): void {
    this.incoming.reset();
    this.bursts.clear();
    this.smoke.reset();
    this.debris.reset();
    for (const clock of this.emission.values()) clock.smoke = clock.fire = 0;
    this.hooks.onStatus?.(this.status);
  }

  dispose(): void {
    for (const unit of this.units) {
      unit.onAttack = undefined;
      unit.onCrash = undefined;
    }
    this.incoming.dispose();
    this.smoke.dispose();
    this.debris.dispose();
    this.units.length = 0;
    this.emission.clear();
    this.group.removeFromParent();
  }

  private destroy(unit: EnemyUnit, push: THREE.Vector3): void {
    const at = unit.getCorePosition(new THREE.Vector3());
    const scale = clamp(unit.spec.hullRadius / 1.4, 0.45, 2.4);
    this.effects.impact(at, new THREE.Vector3(0, 1, 0));
    this.smoke.burst(at, scale);
    this.debris.scatter(at, push, scale, Math.round(8 + scale * 9));
    this.hooks.onDestroyed?.(at);
  }

  private emitFrom(unit: EnemyUnit, dt: number): void {
    const clock = this.emission.get(unit)!;
    const ratio = unit.integrityRatio;
    if (ratio > SMOKING_RATIO) return;
    unit.getCorePosition(this.anchor);
    const { x, y, z } = this.anchor;
    const scale = clamp(unit.spec.hullRadius / 1.4, 0.5, 2.4);
    if (!unit.isDestroyed) {
      // Crippled but still walking: a thin trail that thickens with damage.
      clock.smoke += dt * (2.5 + (1 - ratio) * 4);
      while (clock.smoke >= 1) {
        clock.smoke -= 1;
        this.smoke.emit({
          ...{ x, y: y + 0.25, z, rise: 1.5, spread: 0.3 * scale, life: 2.8 },
          ...{
            size: 0.42 * scale,
            heat: ratio < 0.35 ? 0.35 : 0,
            opacity: 0.3 + 0.3 * (1 - ratio),
          },
        });
      }
      return;
    }
    const age = unit.wreckAgeSec;
    const blaze = clamp(1 - age / 26, 0, 1);
    clock.smoke += dt * (4.2 + blaze * 2.2);
    while (clock.smoke >= 1) {
      clock.smoke -= 1;
      this.smoke.emit({
        ...{ x, y: y + 0.15, z, rise: 1.5 + blaze * 0.9, spread: 0.5 * scale },
        ...{ life: 10 + blaze * 2, size: (0.74 + blaze * 0.16) * scale },
        ...{ heat: 0.08 + blaze * 0.5, opacity: 0.84 + blaze * 0.12 },
      });
    }
    clock.fire += dt * blaze * 17;
    while (clock.fire >= 1) {
      clock.fire -= 1;
      this.smoke.emit({
        ...{ x, y: y + 0.05, z, rise: 0.5 + this.random() * 0.8, spread: 0.85 * scale },
        ...{ life: 0.8, size: (0.2 + this.random() * 0.22) * scale * (0.5 + blaze * 0.5) },
        ...{ heat: 1, opacity: 0.2 },
      });
    }
  }

  private groundY(x: number, z: number, fromY: number): number {
    const hit = this.physicsWorld.castRay({ x, y: fromY, z }, { x: 0, y: -1, z: 0 }, 60, {
      solid: true,
      filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
    });
    return hit ? hit.point.y : heightAt(x, z);
  }
}
