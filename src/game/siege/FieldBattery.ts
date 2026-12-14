import * as THREE from 'three';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { heightAt } from '@/game/world/terrain/Valley';
import type { PilotView } from './LegionCommand';

const REACH = { near: 44, far: 185 } as const;
/** A patrol has to keep a Juggernaut in sight this long to call its position in. */
const REPORT_SECONDS = 2.4;
const SPOTTER_METRES = 125;
const SALVO = 2;
const SHELL_GAP = 1.1;
const RELOAD_SECONDS = 11;
/** Nobody is shelled right after they set out. */
const GRACE_SECONDS = 16;

/**
 * Artillery support for the garrison in free roam. Once a patrol has watched
 * a Juggernaut for a moment, the nearest Skorpion out of sight shells it.
 */
export class FieldBattery {
  private watched = 0;
  private reload = GRACE_SECONDS;
  private left = 0;
  private gun: EnemyUnit | null = null;

  step(
    dt: number,
    units: readonly EnemyUnit[],
    pilots: readonly PilotView[],
    fire: (gun: EnemyUnit, at: THREE.Vector3) => void,
  ): void {
    this.reload = Math.max(0, this.reload - dt);
    const pilot = pilots.find((view) => units.some((unit) => this.spots(unit, view)));
    this.watched = pilot ? this.watched + dt : 0;
    if (!pilot || this.watched < REPORT_SECONDS || this.reload > 0) return;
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
    this.reload = this.left > 0 ? SHELL_GAP : RELOAD_SECONDS;
  }

  reset(): void {
    this.watched = this.left = 0;
    this.reload = GRACE_SECONDS;
    this.gun = null;
  }

  private spots(unit: EnemyUnit, { position }: PilotView): boolean {
    if (!unit.active || unit.spec.id === 'skorpion') return false;
    if (unit.awarenessState !== 'tracking' && unit.awarenessState !== 'charging') return false;
    const { x, z } = unit.position;
    return Math.hypot(x - position.x, z - position.z) < SPOTTER_METRES;
  }

  /** The closest Skorpion that doesn't already have a direct shot. */
  private choose(units: readonly EnemyUnit[], { position }: PilotView): EnemyUnit | null {
    let best: EnemyUnit | null = null;
    let gap: number = REACH.far;
    for (const unit of units) {
      if (!unit.active || unit.spec.id !== 'skorpion') continue;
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
