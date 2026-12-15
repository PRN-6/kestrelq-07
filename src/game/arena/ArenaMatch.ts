import { Vector3 } from 'three';
import type { RigidBody } from '@dimforge/rapier3d-compat';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { ArtilleryImpactEvent } from '@/game/systems/combat/ArtillerySystem';
import { MechAbility } from '@/game/systems/combat/MechAbilities';
import type { BulletImpact } from '@/game/systems/combat/Minigun';
import type { ArenaInfo } from '@/types/engine';
import type { PlayerMechId } from '@/types/mech';

export const ARENA_WINS = 3;
export const FIRST_ROUND: ArenaInfo = {
  phase: 'countdown',
  seconds: 3,
  score: [0, 0],
  hull: [100, 100],
};

export function roundNumber({ score, phase }: ArenaInfo) {
  return score[0] + score[1] + Number(phase === 'live' || phase === 'countdown');
}

/** Host simulation. Only changes visible on the scoreboard need to go over the wire. */
export class ArenaMatch {
  info = FIRST_ROUND;
  private time = FIRST_ROUND.seconds;
  private readonly health = [100, 100];
  private readonly abilities: [MechAbility, MechAbility];

  constructor(host: MechAbility, guest: PlayerMechId) {
    this.abilities = [host, new MechAbility(guest)];
  }

  activateGuest() {
    if (this.info.phase === 'live') this.abilities[1].step(0, true);
  }

  step(dt: number, connected: boolean) {
    const { phase, score } = this.info;
    if (phase === 'finished') return;
    if (phase === 'live') {
      this.abilities[1].step(dt, false);
      for (const seat of [0, 1] as const) {
        if (this.abilities[seat].active('skirmisher')) {
          this.setHull(
            seat,
            this.health[seat]! + 5 * dt * PLAYER_MECH_CATALOG.skirmisher.defense.repairScale,
          );
        }
      }
      return;
    }
    // Give both machines time to load and exchange their starting poses.
    if (phase === 'countdown' && !connected) return;
    this.time -= dt;
    const seconds = Math.ceil(this.time - 1e-6);
    if (seconds <= 0) {
      if (phase === 'break') {
        this.time = FIRST_ROUND.seconds;
        this.health.fill(100);
        this.abilities[1].reset();
        this.info = { ...FIRST_ROUND, score };
      } else this.info = { ...this.info, phase: 'live', seconds: 0 };
    } else if (seconds !== this.info.seconds) this.info = { ...this.info, seconds };
  }

  /** Seat 0 fires locally on the host. A remote shot can only hurt seat 0. */
  impact(hit: ArtilleryImpactEvent | BulletImpact, target: RigidBody, physics: PhysicsWorld) {
    if (this.info.phase !== 'live' || !target.isEnabled()) return;
    const seat = hit.pilot === undefined ? 1 : 0;
    const direct = target.handle === hit.bodyHandle;
    // Scale down the PvE loadouts so a clean Kestrel shot takes about a third of a hull.
    let damage = 1.4;
    if ('normal' in hit) {
      damage = (hit.directDamage ?? 0) * 0.34;
      if (!direct) {
        const reach = hit.splashRadiusMeters ?? 0;
        const from = hit.point.clone().addScaledVector(hit.normal, 0.04);
        const delta = new Vector3().copy(target.translation()).sub(from);
        const distance = delta.length();
        if (
          distance >= reach ||
          physics.castRay(from, delta.normalize(), distance, {
            filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER,
          })
        )
          return;
        damage = (hit.splashDamage ?? 0) * 0.34 * (1 - distance / reach);
      }
    } else if (!direct) return;

    const ability = this.abilities[seat];
    const armor = PLAYER_MECH_CATALOG[ability.id].defense.maxHull;
    this.setHull(
      seat,
      this.health[seat]! - ((damage * 100) / armor) * (ability.active('juggernaut') ? 0.25 : 1),
    );
    if (this.health[seat] !== 0) return;

    const winner = seat === 0 ? 1 : 0;
    const score: [number, number] = [...this.info.score];
    const finished = ++score[winner] >= ARENA_WINS;
    this.time = finished ? 0 : 2;
    this.info = { ...this.info, score, phase: finished ? 'finished' : 'break', seconds: this.time };
  }

  private setHull(seat: 0 | 1, value: number) {
    this.health[seat] = Math.max(0, Math.min(100, value));
    const shown = Math.ceil(this.health[seat]);
    if (this.info.hull[seat] === shown) return;
    const hull: [number, number] = [...this.info.hull];
    hull[seat] = shown;
    this.info = { ...this.info, hull };
  }
}
