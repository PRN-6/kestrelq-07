import * as THREE from 'three';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { heightAt } from '@/game/world/terrain/Valley';
import type { PilotView } from './TideCommand';
import { ROCKET_INTERVAL } from './TideBarrage';

const REACH = { near: 44, far: 185 } as const;
/** A patrol has to keep a Juggernaut in sight this long to call its position in. */
const REPORT_SECONDS = 2.4;
const SPOTTER_METRES = 125;
const SALVO = 3;
const RELOAD_SECONDS = 11;
/** Nobody is shelled right after they set out. */
const GRACE_SECONDS = 16;

/**
 * Artillery support for the garrison in free roam. Once a patrol has watched
 * a Juggernaut for a moment, the nearest Squall out of sight shells it.
 */
export class FieldBattery {
  private watched = 0;
  private reload = GRACE_SECONDS;
  private left = 0;
  private gun: EnemyUnit | null = null;
  private targetSeat = -1;

  step(
    dt: number,
    units: readonly EnemyUnit[],
    pilots: readonly PilotView[],
    fire: (gun: EnemyUnit, at: THREE.Vector3) => void,
  ): void {
    this.reload = Math.max(0, this.reload - dt);
    const spotted = (view: PilotView) => units.some((unit) => this.spots(unit, view));
    const pilot =
      pilots.find((view) => view.seat === this.targetSeat && spotted(view)) ?? pilots.find(spotted);
    if (!pilot || pilot.seat !== this.targetSeat) {
      this.watched = 0;
      this.targetSeat = pilot?.seat ?? -1;
    }
    // Losing the spotter or launcher ends the string, even between two rockets.
    if (
      this.left &&
      (!this.watched ||
        !this.gun?.active ||
        this.gun.awarenessState === 'charging' ||
        this.gun.awarenessState === 'tracking')
    ) {
      this.left = 0;
      this.reload = RELOAD_SECONDS;
    }
    if (pilot) this.watched += dt;
    if (!pilot || this.watched < REPORT_SECONDS || this.reload > 1e-6) return;
    if (this.left === 0 || !this.gun?.active) {
      this.gun = this.choose(units, pilot);
      this.left = SALVO;
    }
    if (!this.gun) {
      this.left = 0;
      this.reload = 2;
      return;
    }
    const scatter = () => (Math.random() + Math.random() - 1) * 6;
    const x = pilot.position.x + pilot.velocity.x * 1.4 + scatter();
    const z = pilot.position.z + pilot.velocity.z * 1.4 + scatter();
    fire(this.gun, new THREE.Vector3(x, heightAt(x, z), z));
    this.left -= 1;
    this.reload = this.left > 0 ? ROCKET_INTERVAL : RELOAD_SECONDS;
  }

  reset(): void {
    this.watched = this.left = 0;
    this.reload = GRACE_SECONDS;
    this.gun = null;
    this.targetSeat = -1;
  }

  private spots(unit: EnemyUnit, { position }: PilotView): boolean {
    if (!unit.active || unit.spec.id === 'squall') return false;
    if (unit.awarenessState !== 'tracking' && unit.awarenessState !== 'charging') return false;
    const { x, z } = unit.position;
    return Math.hypot(x - position.x, z - position.z) < SPOTTER_METRES;
  }

  /** The closest Squall that doesn't already have a direct shot. */
  private choose(units: readonly EnemyUnit[], { position }: PilotView): EnemyUnit | null {
    let best: EnemyUnit | null = null;
    let gap: number = REACH.far;
    for (const unit of units) {
      if (!unit.active || unit.spec.id !== 'squall') continue;
      if (unit.awarenessState === 'tracking' || unit.awarenessState === 'charging') continue;
      const { x, z } = unit.position;
      const distance = Math.hypot(x - position.x, z - position.z);
      if (distance < REACH.near || distance > gap) continue;
      gap = distance;
      best = unit;
    }
    return best;
  }
}
