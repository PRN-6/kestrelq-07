import * as THREE from 'three';
import type { BattleAudio } from '@/game/audio/BattleAudio';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { COLLISION_GROUPS, hitSurface } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { MechEffects } from '@/game/systems/animation/MechEffects';
import type { WreckSmoke } from '@/game/systems/animation/WreckSmoke';
import type { BulletStream } from '@/game/systems/combat/Minigun';
import { heightAt } from '@/game/world/terrain/Valley';
import type { SiegeBlip, SiegeInfo, SiegeNotice } from '@/types/engine';
import type { Fortress, FortressPart } from './Fortress';
import { FORTRESS_CENTRE, REPAIR_PAD } from './FortressPlan';
import { gapToPart, TideCommand, type PilotView } from './TideCommand';
import { TideBarrage, SHELL_BLAST_METRES } from './TideBarrage';
import { NavGrid } from './NavGrid';
import { SiegeDirector, type SiegeSnapshot } from './SiegeDirector';
import { TowerGuns } from './TowerGuns';

/** Pulses are tuned against a Juggernaut. Walls need heavier numbers. */
const STRUCTURE_FACTOR = 4.2;
// Divide the former heavy impacts across a faster ripple of smaller rockets.
const SHELL_STRUCTURE_DAMAGE = 44;
const SHELL_PILOT_DAMAGE = 22;
const MINE_BLAST_METRES = 6;
const MINE_PILOT_DAMAGE = 24;
const MINE_STRUCTURE_DAMAGE = 130;
const REPAIR_PER_SECOND = 14;
/** Below this the bunker is in trouble and everyone hears about it. */
const CRITICAL_CORE = 0.35;
const UP = new THREE.Vector3(0, 1, 0);

export interface SiegeHooks {
  onInfo(info: SiegeInfo): void;
  onNotice(notice: SiegeNotice): void;
  onMap(blips: readonly SiegeBlip[]): void;
  onOver(won: boolean): void;
  /** Sound and shake of an explosion. */
  onBlast(at: THREE.Vector3, size: number, source?: 'artillery'): void;
  /** A shell has left the gun, so other players can see it too. */
  onShell(from: THREE.Vector3, to: THREE.Vector3, seconds: number): void;
  hurtPilot(pilot: PilotView, damage: number, at: THREE.Vector3): void;
  wreck(unit: EnemyUnit): void;
  /** Mends the local Juggernaut. Returns whether there was anything to mend. */
  repairSelf(amount: number): boolean;
}

export interface SiegeWorld {
  readonly scene: THREE.Object3D;
  readonly physics: PhysicsWorld;
  readonly fortress: Fortress;
  readonly units: readonly EnemyUnit[];
  readonly effects: MechEffects;
  readonly bullets: BulletStream;
  readonly smoke: WreckSmoke;
  readonly audio: BattleAudio | null;
}

/** The living Juggernauts, and which of them sits in front of this screen. */
export interface Squad {
  readonly pilots: readonly PilotView[];
  readonly self: PilotView | null;
  /** Everyone who takes part, knocked out or not. */
  readonly size: number;
}

/**
 * Everything that only happens while the fortress is under siege. The
 * artillery is the exception: Squalls in the valley use it as well.
 */
export class SiegeBattle {
  active = false;
  readonly barrage: TideBarrage;
  private readonly towers: TowerGuns;
  private nav: NavGrid | null = null;
  private command: TideCommand | null = null;
  private director: SiegeDirector | null = null;
  private squad: Squad = { pilots: [], self: null, size: 1 };
  private follower = false;
  private repairing = false;
  private ticks = 0;
  private infoKey = '';
  private lastCore = 1;
  private mapClock = 0;
  private fireClock = 0;
  private readonly blasts: { at: THREE.Vector3; size: number; due: number }[] = [];
  /** Parts that came down or went up, where the ground has to be looked at again. */
  private readonly changed: FortressPart[] = [];
  private readonly point = new THREE.Vector3();

  constructor(
    private readonly world: SiegeWorld,
    private readonly hooks: SiegeHooks,
  ) {
    const { scene, physics, fortress, bullets, smoke, audio } = world;
    this.barrage = new TideBarrage(
      scene,
      {
        onLand: (at) => this.land(at),
        onApproach: (to, position, left) => audio?.incoming(to, position, left),
        onStow: (to) => audio?.endIncoming(to),
      },
      smoke,
    );
    this.towers = new TowerGuns(scene, physics, fortress, (aim, beat, spread) => {
      // Seat 0 means the host's side, without a hit marker on anyone's screen.
      bullets.fire(aim, beat, spread, 0);
      audio?.allyMinigun(aim.muzzle);
    });
    fortress.onBreak = (part) => this.collapse(part);
    fortress.onRise = (part) => this.changed.push(part);
  }

  get decided(): boolean {
    return this.director?.decided ?? false;
  }

  get info(): SiegeInfo | null {
    if (!this.active || !this.director) return null;
    return this.director.info(this.barrage.inFlight, this.repairing);
  }

  /** `follower` is true for a guest, whose battle is run by the host. */
  start(follower: boolean): void {
    this.stop();
    this.active = true;
    this.follower = follower;
    this.ticks = 0;
    this.infoKey = '';
    this.lastCore = 1;
    this.towers.enabled = true;
    if (!this.director) {
      const { physics, fortress, units } = this.world;
      this.nav = new NavGrid(physics);
      this.command = new TideCommand(physics, this.nav, fortress, {
        bombard: (unit, at) => this.bombard(unit, at),
        detonate: (unit) => this.detonate(unit),
      });
      this.director = new SiegeDirector(units, fortress, this.nav, this.command, {
        onNotice: (notice) => this.hooks.onNotice(notice),
        onWave: () => this.world.audio?.siren(this.point.set(FORTRESS_CENTRE.x, 8, 108)),
        onOver: (won) => this.hooks.onOver(won),
      });
    }
    this.director.start();
    this.publish();
  }

  stop(): void {
    this.active = this.repairing = false;
    this.towers.enabled = false;
    this.towers.reset();
    this.barrage.reset();
    this.world.fortress.reset();
    this.command?.reset();
    this.blasts.length = this.changed.length = 0;
  }

  fixedUpdate(dt: number, squad: Squad): void {
    this.squad = squad;
    this.barrage.fixedUpdate(dt);
    if (!this.active || !this.director) return;
    this.ticks += 1;
    // Colliders that came or went show up in queries one step later.
    if (this.ticks === 3) this.nav!.refresh(FORTRESS_CENTRE.x, FORTRESS_CENTRE.z, 42);
    for (const part of this.changed.splice(0)) {
      const { x, z, w, d } = part.plan;
      this.nav!.refresh(x, z, Math.max(w, d) / 2 + 4);
      this.command!.replan();
    }
    this.towers.fixedUpdate(dt, this.world.units);
    if (this.follower) this.director.coast(dt);
    else this.director.fixedUpdate(dt, squad.pilots, squad.size);
    const at = squad.self?.position;
    const onPad =
      at !== undefined && Math.hypot(at.x - REPAIR_PAD.x, at.z - REPAIR_PAD.z) < REPAIR_PAD.radius;
    this.repairing = onPad && this.hooks.repairSelf(REPAIR_PER_SECOND * dt);
  }

  update(dt: number): void {
    this.barrage.update(dt);
    if (!this.active || !this.director) return;
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const blast = this.blasts[i]!;
      blast.due -= dt;
      if (blast.due > 0) continue;
      this.blasts.splice(i, 1);
      this.world.effects.impact(blast.at, UP, blast.size, 'concrete');
      this.hooks.onBlast(blast.at, blast.size);
    }
    this.burn(dt);
    this.publish();
    this.mapClock -= dt;
    if (this.mapClock > 0) return;
    this.mapClock = 0.15;
    this.hooks.onMap(this.blips());
  }

  snapshot(): SiegeSnapshot | null {
    return this.active ? (this.director?.snapshot() ?? null) : null;
  }

  apply(state: SiegeSnapshot): void {
    if (this.active && this.follower) this.director?.apply(state);
  }

  /** A Tide gun hit something solid, which may be the fortress. */
  structureHit(bodyHandle: number, damage: number, at: THREE.Vector3): void {
    const part = this.world.fortress.partOfBody(bodyHandle);
    if (!part) return;
    this.world.audio?.wallHit(at, 0.7 + damage / 14);
    if (this.active && !this.follower && !this.decided)
      this.world.fortress.damage(part, damage * STRUCTURE_FACTOR);
  }

  /** Puts one shell in the air from a Squall's gun. */
  bombard(unit: EnemyUnit, to: THREE.Vector3): void {
    const from = unit.rig.nextRocketOrigin(new THREE.Vector3());
    const seconds = this.barrage.launch(from, to);
    if (!seconds) return;
    this.showLaunch(from, to);
    this.hooks.onShell(from, to, seconds);
  }

  /** Shows a shell that the host has fired. */
  showShell(from: THREE.Vector3, to: THREE.Vector3, seconds: number): void {
    if (this.barrage.launch(from, to, seconds)) this.showLaunch(from, to);
  }

  dispose(): void {
    this.barrage.dispose();
    this.towers.dispose();
    this.world.fortress.onBreak = this.world.fortress.onRise = undefined;
  }

  private showLaunch(from: THREE.Vector3, to: THREE.Vector3): void {
    const { effects, audio } = this.world;
    const up = this.point.subVectors(to, from).setY(0).normalize().setY(1.1).normalize();
    effects.tideMuzzle(from, up, 0.45);
    audio?.squallLaunch(from);
  }

  private land(at: THREE.Vector3): void {
    const { effects, physics, fortress } = this.world;
    const above = { x: at.x, y: at.y + 1, z: at.z };
    const hit = physics.castRay(above, { x: 0, y: -1, z: 0 }, 4, {
      filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER,
    });
    effects.impact(at, UP, 1.7, hit ? hitSurface(hit.collider) : undefined);
    this.hooks.onBlast(at, 1.9, 'artillery');
    if (this.follower) return;
    this.hurtAround(at, SHELL_BLAST_METRES, SHELL_PILOT_DAMAGE);
    if (!this.active || this.decided) return;
    for (const part of fortress.parts) {
      const gap = gapToPart(at, part);
      if (gap < 4.5) fortress.damage(part, SHELL_STRUCTURE_DAMAGE * (1 - gap / 5.5));
    }
  }

  private detonate(unit: EnemyUnit): void {
    const at = unit.getCorePosition(new THREE.Vector3());
    const { fortress } = this.world;
    this.hooks.wreck(unit);
    this.hurtAround(at, MINE_BLAST_METRES, MINE_PILOT_DAMAGE);
    if (this.decided) return;
    for (const part of fortress.parts) {
      const gap = gapToPart(at, part);
      if (gap < 4.5) fortress.damage(part, MINE_STRUCTURE_DAMAGE * (1 - gap / 9));
    }
  }

  private hurtAround(at: THREE.Vector3, radius: number, damage: number): void {
    for (const pilot of this.squad.pilots) {
      const gap = Math.max(0, pilot.position.distanceTo(at) - 1.2);
      if (gap < radius) this.hooks.hurtPilot(pilot, damage * (1 - (gap / radius) ** 1.5), at);
    }
  }

  /** Masonry coming down: blasts along its length, and a warning. */
  private collapse(part: FortressPart): void {
    const { x, z, w, h, d, name, kind } = part.plan;
    const core = kind === 'core';
    const count = core ? 9 : kind === 'wall' ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1) - 0.5;
      const at = new THREE.Vector3(
        x + u * w * 0.8 + (core ? (Math.random() - 0.5) * 3 : 0),
        part.ground + (core ? 1 + Math.random() * h : h * 0.35),
        z + u * d * 0.8 * (core && i % 2 ? -1 : 1),
      );
      this.blasts.push({ at, size: core ? 1.8 : 1.15, due: i * (core ? 0.28 : 0.09) });
    }
    this.changed.push(part);
    if (core) return;
    this.world.audio?.alarm();
    this.hooks.onNotice({
      title: kind === 'wall' ? `${name} breached` : `${name} destroyed`,
      text:
        kind === 'tower'
          ? 'Its guns are silent. Cover that side yourself.'
          : 'The Tide can come through the gap.',
      tone: 'danger',
    });
  }

  /** Badly hit parts keep burning, so the damage shows from afar. */
  private burn(dt: number): void {
    this.fireClock += dt;
    if (this.fireClock < 0.16) return;
    this.fireClock = 0;
    for (const part of this.world.fortress.parts) {
      const { ratio } = part;
      const core = part.plan.kind === 'core';
      if (ratio > (core ? 0.55 : 0.3) || Math.random() > (core ? 0.9 : 0.35)) continue;
      const { x, z, w, d, h } = part.plan;
      this.world.smoke.emit({
        x: x + (Math.random() - 0.5) * w * 0.7,
        y: heightAt(x, z) + (part.standing ? h * 0.9 : 0.7),
        z: z + (Math.random() - 0.5) * d * 0.7,
        ...{ rise: 1.9, spread: 0.5, life: core ? 8 : 5, size: core ? 1.1 : 0.7 },
        ...{ heat: 0.25 + (1 - ratio) * 0.4, opacity: 0.7 },
      });
    }
  }

  private publish(): void {
    const info = this.info!;
    const key = JSON.stringify(info);
    if (key === this.infoKey) return;
    this.infoKey = key;
    if (this.lastCore >= CRITICAL_CORE && info.core < CRITICAL_CORE && info.core > 0) {
      this.world.audio?.alarm();
      this.hooks.onNotice({
        title: 'Command bunker critical',
        text: 'It cannot take much more. Get back to the fortress.',
        tone: 'danger',
      });
    }
    this.lastCore = info.core;
    this.hooks.onInfo(info);
  }

  private blips(): SiegeBlip[] {
    const blips: SiegeBlip[] = [];
    for (const unit of this.world.units) {
      if (!unit.active) continue;
      const { x, z } = unit.position;
      const { id, massKg } = unit.spec;
      const kind = id === 'squall' ? 'artillery' : massKg > 4000 ? 'heavy' : 'light';
      blips.push({ x, z, kind });
    }
    for (const { to } of this.barrage.shells) blips.push({ x: to.x, z: to.z, kind: 'shell' });
    for (const pilot of this.squad.pilots) {
      const { x, z } = pilot.position;
      const yaw = pilot.aim ? Math.atan2(pilot.aim.x, -pilot.aim.z) : undefined;
      blips.push({ x, z, yaw, kind: pilot === this.squad.self ? 'self' : 'ally' });
    }
    return blips;
  }
}
