import * as THREE from 'three';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import type { LegionTarget } from '@/game/entities/enemies/LegionAwareness';
import type { LegionUnitId } from '@/game/entities/enemies/LegionCatalog';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { heightAt, randomStream } from '@/game/world/terrain/Valley';
import { clamp, wrapAngleRadians } from '@/utils/math';
import type { Fortress, FortressPart } from './Fortress';
import { distanceToFortress, FORTRESS_CENTRE } from './FortressPlan';
import { flightSeconds } from './LegionBarrage';
import type { NavGrid, Spot } from './NavGrid';

/** A living Juggernaut as the Legion sees it. The vectors are kept current. */
export interface PilotView {
  readonly seat: number;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  /** Where its gun points, or null if that is unknown. */
  readonly aim: THREE.Vector3 | null;
}

/** Which side of the fortress a machine was sent to. */
export type Lane = 'north' | 'west' | 'east';
type Mood = 'advance' | 'cover' | 'relocate';

export interface CommandHooks {
  /** A Skorpion puts one shell in the air. */
  bombard(unit: EnemyUnit, at: THREE.Vector3): void;
  /** A self-propelled mine reached something worth exploding for. */
  detonate(unit: EnemyUnit): void;
}

interface Role {
  /** Distance it likes to fight a Juggernaut from, nearest and furthest. */
  readonly duel: readonly [number, number];
  /** The same against walls and the bunker. */
  readonly breach: readonly [number, number];
  /** How close a Juggernaut has to be before it forgets about the fortress. */
  readonly aggro: number;
  readonly pace: number;
  /** Seconds it stays in one place before it moves again. */
  readonly hold: readonly [number, number];
  readonly agile: boolean;
}

const ROLES: Record<LegionUnitId, Role> = {
  ameise: { duel: [34, 52], breach: [38, 55], aggro: 80, pace: 1.15, hold: [2.5, 5], agile: true },
  grauwolf: {
    duel: [13, 24],
    breach: [14, 26],
    aggro: 52,
    pace: 1.35,
    hold: [1, 2.4],
    agile: true,
  },
  mine: { duel: [0, 1], breach: [0, 1], aggro: 46, pace: 1.75, hold: [0, 0], agile: false },
  lowe: { duel: [40, 60], breach: [42, 62], aggro: 58, pace: 1.1, hold: [7, 12], agile: false },
  dinosauria: {
    ...{ duel: [26, 46], breach: [28, 46], aggro: 44, pace: 1.1, hold: [8, 14], agile: false },
  },
  skorpion: {
    ...{ duel: [60, 90], breach: [95, 170], aggro: 30, pace: 1.6, hold: [30, 40], agile: false },
  },
  phonix: {
    duel: [11, 19],
    breach: [12, 20],
    aggro: 400,
    pace: 1.5,
    hold: [0.2, 0.9],
    agile: true,
  },
};

const SALVO_SIZE = 3;
const SHELL_GAP = 0.85;
/** Skorpions stay this far from their target, beyond the reach of most guns. */
const MIN_BARRAGE_METRES = 42;
const CONTACT_SECONDS = 6;
/** Nobody ignores a Juggernaut at this distance. */
const TOO_CLOSE_METRES = 17;
const MARCH_PACE = 1.35;
const THINK_SECONDS = 0.4;
const EYE = 1.5;

interface Brain {
  readonly unit: EnemyUnit;
  readonly role: Role;
  readonly lane: Lane;
  readonly tour: number;
  think: number;
  mood: Mood;
  /** Seconds left before it looks for a new place. */
  patience: number;
  goal: Spot | null;
  /** Corner to pass on the way round the flank, until it is behind. */
  via: Spot | null;
  pilot: PilotView | null;
  part: FortressPart | null;
  integrity: number;
  coverLeft: number;
  dodgeRest: number;
  dodgeTime: number;
  side: 1 | -1;
  stuck: number;
  readonly last: Spot;
  shellsLeft: number;
  shellClock: number;
  salvos: number;
}

/**
 * The mind behind an assault. Every machine has its own job, but they share
 * what they see: scouts call out Juggernauts and direct the artillery, tanks
 * breach, dragoons work round the flanks and the hunters go after the pilots.
 */
export class LegionCommand {
  /** 0 in the first wave, 1 in the last. Sharper gunnery, quicker reactions. */
  skill = 0;
  private readonly brains = new Map<EnemyUnit, Brain>();
  private readonly random = randomStream(4041);
  private readonly parts = new Map<FortressPart, LegionTarget>();
  private contact: { pilot: PilotView; readonly at: THREE.Vector3; age: number } | null = null;
  private readonly ray = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly nav: NavGrid,
    private readonly fortress: Fortress,
    private readonly hooks: CommandHooks,
  ) {
    for (const part of fortress.parts) {
      const { x, y, z } = part.aimPoint(new THREE.Vector3());
      this.parts.set(part, { x, y, z, structure: part.body.handle });
    }
  }

  get strength(): number {
    let count = 0;
    for (const unit of this.brains.keys()) if (unit.active) count += 1;
    return count;
  }

  /** The Juggernaut the Legion knows about right now. */
  get spotted(): PilotView | null {
    return this.contact?.pilot ?? null;
  }

  lead(unit: EnemyUnit, lane: Lane): void {
    unit.orders = {
      ...{ path: [], pace: 1, target: null, shootOnMove: false, faceTarget: false },
      ...{ nudge: { x: 0, z: 0 }, elevation: null },
    };
    unit.awareness.lead = clamp(0.25 + this.skill * 0.6 + this.random() * 0.15, 0, 1);
    const { x, z } = unit.position;
    this.brains.set(unit, {
      ...{ unit, role: ROLES[unit.spec.id], lane, tour: unit.tour, think: this.random() * 0.4 },
      ...{ mood: 'advance', patience: 0, goal: null, via: this.flank(unit, lane), pilot: null },
      ...{ part: null, integrity: unit.currentIntegrity, coverLeft: 1, dodgeRest: 0 },
      ...{ dodgeTime: 0, side: this.random() < 0.5 ? 1 : -1, stuck: 0, last: { x, z } },
      ...{ shellsLeft: SALVO_SIZE, shellClock: 4 + this.random() * 3, salvos: 0 },
    });
  }

  /** The ground has changed: everyone reconsiders their route. */
  replan(): void {
    for (const brain of this.brains.values()) brain.patience = 0;
  }

  reset(): void {
    for (const unit of this.brains.keys()) unit.orders = null;
    this.brains.clear();
    this.contact = null;
  }

  fixedUpdate(dt: number, pilots: readonly PilotView[]): void {
    if (this.contact) {
      this.contact.age += dt;
      if (this.contact.age > CONTACT_SECONDS || !pilots.includes(this.contact.pilot))
        this.contact = null;
    }
    const alive: Brain[] = [];
    for (const [unit, brain] of this.brains) {
      if (!unit.active || unit.tour !== brain.tour) this.brains.delete(unit);
      else alive.push(brain);
    }
    for (const brain of alive) {
      brain.think -= dt;
      brain.patience -= dt;
      this.react(brain, pilots, dt);
      if (brain.think <= 0) {
        brain.think = THINK_SECONDS * (0.8 + this.random() * 0.4);
        this.decide(brain, pilots);
      }
      if (brain.unit.spec.id === 'skorpion') this.serveGun(brain, pilots, dt);
      else if (brain.unit.spec.id === 'mine') this.armMine(brain);
    }
    this.keepApart(alive);
    this.shareFire(alive);
  }

  /** Things that can't wait for the next decision. */
  private react(brain: Brain, pilots: readonly PilotView[], dt: number): void {
    const { unit, role } = brain;
    const orders = unit.orders!;
    const pos = unit.position;
    orders.nudge.x = orders.nudge.z = 0;
    brain.dodgeRest -= dt;
    brain.dodgeTime -= dt;
    const threat = brain.pilot ?? this.contact?.pilot ?? null;
    if (role.agile && brain.dodgeRest <= 0)
      for (const pilot of pilots)
        if (this.underGun(unit, pilot)) {
          // Not every gunner is fast enough, and early waves are slower.
          brain.dodgeRest = 1.5 + this.random() * 2.2 - this.skill * 0.7;
          if (this.random() < 0.45 + this.skill * 0.4) {
            brain.dodgeTime = 0.42;
            brain.side = this.freeSide(pos, pilot.position, brain.side);
          }
          break;
        }
    if (brain.dodgeTime > 0 && threat) {
      const dx = pos.x - threat.position.x,
        dz = pos.z - threat.position.z,
        length = Math.hypot(dx, dz) || 1;
      const speed = unit.spec.patrolSpeedMps * 1.45;
      orders.nudge.x = (-dz / length) * brain.side * speed;
      orders.nudge.z = (dx / length) * brain.side * speed;
    }

    // A machine that walks without getting anywhere looks for another way.
    const moved = Math.hypot(pos.x - brain.last.x, pos.z - brain.last.z);
    const charging = unit.awarenessState === 'charging' && !orders.shootOnMove;
    if (moved > 0.9 || !orders.path.length || charging) {
      brain.last.x = pos.x;
      brain.last.z = pos.z;
      brain.stuck = 0;
    } else if ((brain.stuck += dt) > 1.6) {
      brain.stuck = 0;
      const angle = this.random() * Math.PI * 2;
      const aside = this.nav.nearest(pos.x + Math.cos(angle) * 6, pos.z + Math.sin(angle) * 6);
      orders.path = [aside, ...(brain.goal ? this.nav.path(aside, brain.goal) : [])];
    }
  }

  private decide(brain: Brain, pilots: readonly PilotView[]): void {
    const { unit, role } = brain;
    const orders = unit.orders!;
    const pos = unit.position;
    const hurt = brain.integrity - unit.currentIntegrity;
    brain.integrity = unit.currentIntegrity;

    this.look(brain, pilots, hurt > 0);
    const target = this.pickTarget(brain, pilots);
    if (target !== orders.target) {
      orders.target = target;
      brain.patience = Math.min(brain.patience, 0.5);
    }
    if (target && unit.awareness.state === 'patrol') unit.awareness.inform(target);

    const outside = distanceToFortress(pos.x, pos.z);
    const marching = outside > 72 && !brain.pilot;
    orders.pace = marching ? MARCH_PACE * Math.max(1, role.pace * 0.9) : role.pace;
    orders.shootOnMove = role.agile;
    orders.faceTarget = !!target && !marching && role.agile;

    if (
      brain.coverLeft > 0 &&
      unit.integrityRatio < 0.42 &&
      hurt > 0 &&
      !['mine', 'phonix', 'dinosauria'].includes(unit.spec.id)
    ) {
      const threat = brain.pilot ?? this.contact?.pilot;
      const cover = threat && this.findCover(pos, threat.position);
      if (cover) {
        brain.coverLeft -= 1;
        brain.mood = 'cover';
        brain.patience = 6 + this.random() * 3;
        this.walk(brain, cover);
        orders.pace = role.pace * 1.35;
        return;
      }
    }
    if (brain.mood === 'cover' && brain.patience > 0) return;
    if (brain.mood === 'cover') brain.mood = 'advance';

    if (brain.via) {
      const reached = Math.hypot(brain.via.x - pos.x, brain.via.z - pos.z) < 9;
      if (reached || (brain.pilot && this.near(pos, brain.pilot.position) < 30)) brain.via = null;
      else {
        if (!orders.path.length) this.walk(brain, brain.via);
        return;
      }
    }
    if (unit.spec.id === 'skorpion') {
      this.emplace(brain, pilots, hurt);
      return;
    }
    if (unit.spec.id === 'mine') {
      // It keeps correcting its course and never stops to think.
      if (!target) return;
      this.walk(brain, target);
      // The last steps lead right up to the wall, off the beaten track.
      if (this.near(pos, target) < 14) orders.path.push({ x: target.x, z: target.z });
      return;
    }
    const waiting = orders.path.length > 0 && brain.patience > -6;
    if (!target || (brain.patience > 0 && this.hasShot(unit, target)) || waiting) return;
    const [near, far] = brain.pilot ? role.duel : role.breach;
    const spot = this.findSpot(brain, target, near, far);
    if (!spot) return;
    const [low, high] = role.hold;
    brain.patience = low + this.random() * (high - low);
    this.walk(brain, spot);
  }

  /** Scouting: whoever sees a Juggernaut tells everyone else. */
  private look(brain: Brain, pilots: readonly PilotView[], wounded: boolean): void {
    const { unit } = brain;
    const pos = unit.position;
    let seen = wounded ? this.closest(pos, pilots, 130) : null;
    const sight = unit.spec.id === 'ameise' ? 100 : 55;
    const candidate = seen ?? this.closest(pos, pilots, sight);
    if (candidate && (seen || this.canSee(pos, candidate.position))) seen = candidate;
    if (!seen) return;
    const closer =
      !this.contact ||
      this.contact.age > 1 ||
      this.contact.pilot === seen ||
      this.near(pos, seen.position) < 25;
    if (!closer) return;
    this.contact ??= { pilot: seen, at: new THREE.Vector3(), age: 0 };
    this.contact.pilot = seen;
    this.contact.at.copy(seen.position);
    this.contact.age = 0;
  }

  private pickTarget(brain: Brain, pilots: readonly PilotView[]): LegionTarget | null {
    const { unit, role } = brain;
    const pos = unit.position;
    const pilot = this.closest(pos, pilots, role.aggro);
    const gap = pilot ? this.near(pos, pilot.position) : Infinity;
    const known = pilot && (this.contact?.pilot === pilot || gap < 30) ? pilot : null;
    // Some keep the Juggernaut busy while the rest go on with the assault.
    const wanted = known && (gap < TOO_CLOSE_METRES || this.mayDuel(brain, known)) ? known : null;
    brain.pilot = wanted ?? (unit.spec.id === 'phonix' ? this.closest(pos, pilots, 400) : null);
    if (brain.pilot) return brain.pilot.position;
    brain.part = this.pickPart(brain);
    return brain.part ? this.parts.get(brain.part)! : null;
  }

  private mayDuel(brain: Brain, pilot: PilotView): boolean {
    if (brain.pilot === pilot) return true;
    let duellists = 0;
    for (const other of this.brains.values())
      if (other.pilot === pilot && other.unit.spec.id !== 'mine') duellists += 1;
    return brain.unit.spec.id === 'mine' || duellists < 2 + Math.round(this.skill * 2);
  }

  /** The bunker if it can be hit from here, or else whatever stands in front of it. */
  private pickPart(brain: Brain): FortressPart | null {
    const { core, parts } = this.fortress;
    const pos = brain.unit.position;
    const kept = brain.part;
    if (kept?.standing && kept !== core && brain.patience > 0) return kept;
    const bunker = this.parts.get(core)!;
    if (core.standing && this.near(pos, bunker) < 74 && this.hasShot(brain.unit, bunker))
      return core;
    let best: FortressPart | null = core.standing ? core : null;
    let score = Infinity;
    for (const part of parts) {
      if (!part.standing || part === core || part.plan.side === 'south') continue;
      const rank =
        this.near(pos, part.plan) +
        (part.plan.side === brain.lane ? 0 : 26) -
        (part.plan.kind === 'tower' ? 8 : 0) -
        (1 - part.ratio) * 18;
      if (rank < score) {
        score = rank;
        best = part;
      }
    }
    return best;
  }

  /** Looks for open ground with a clear shot, at the distance the role wants. */
  private findSpot(brain: Brain, target: LegionTarget, near: number, far: number): Spot | null {
    const pos = brain.unit.position;
    const home = Math.atan2(pos.x - target.x, pos.z - target.z);
    let best: Spot | null = null;
    let score = Infinity;
    for (let i = 0; i < 9; i++) {
      // Duellists circle to one side, everyone else fans out from where they are.
      const swing = brain.pilot
        ? brain.side * (0.35 + this.random() * 1.1)
        : (this.random() - 0.5) * 1.5;
      const reach = near + this.random() * (far - near);
      const x = target.x + Math.sin(home + swing) * reach;
      const z = target.z + Math.cos(home + swing) * reach;
      if (!this.nav.isOpen(x, z)) continue;
      let rank = Math.hypot(x - pos.x, z - pos.z) * 0.5 + this.random() * 6;
      if (!this.clearShot({ x, z }, target)) rank += 60;
      for (const other of this.brains.values())
        if (other !== brain && other.goal && Math.hypot(other.goal.x - x, other.goal.z - z) < 8)
          rank += 14;
      if (rank < score) {
        score = rank;
        best = { x, z };
      }
    }
    if (!best && brain.pilot) brain.side = brain.side === 1 ? -1 : 1;
    return best;
  }

  /** The nearest place that solid ground or a ruin hides from the enemy. */
  private findCover(pos: Spot, threat: THREE.Vector3): Spot | null {
    const away = Math.atan2(pos.x - threat.x, pos.z - threat.z);
    let best: Spot | null = null;
    let score = Infinity;
    for (let i = 0; i < 16; i++) {
      const angle = away + (i - 7.5) * 0.24;
      const reach = 7 + this.random() * 22;
      const spot = { x: pos.x + Math.sin(angle) * reach, z: pos.z + Math.cos(angle) * reach };
      if (reach >= score || !this.nav.isOpen(spot.x, spot.z)) continue;
      if (this.canSee(spot, threat)) continue;
      score = reach;
      best = spot;
    }
    return best;
  }

  /** Flankers and heavy guns don't simply follow the road to the gate. */
  private flank(unit: EnemyUnit, lane: Lane): Spot | null {
    if (lane === 'north' || unit.spec.id === 'skorpion' || unit.spec.id === 'phonix') return null;
    const wide = unit.spec.id === 'grauwolf' ? 100 : 74;
    const x = lane === 'west' ? -66 - this.random() * 8 : 44 + this.random() * 8;
    return this.nav.nearest(x, wide + this.random() * 8);
  }

  /** Where a Skorpion sets up, and when it thinks better of it. */
  private emplace(brain: Brain, pilots: readonly PilotView[], hurt: number): void {
    const { unit } = brain;
    const orders = unit.orders!;
    const pos = unit.position;
    const pressed = this.closest(pos, pilots, 38) !== null;
    const spent = brain.salvos >= 3;
    const leaving = brain.mood === 'relocate' && orders.path.length > 0;
    if (brain.goal && !leaving && !spent && !(hurt > 0 || pressed)) return;
    if (leaving || (brain.goal && brain.patience > 0 && !spent)) return;
    let best: Spot | null = null;
    let score = Infinity;
    for (let i = 0; i < 14; i++) {
      const x = -95 + this.random() * 190;
      const z = -108 + this.random() * 88;
      if (!this.nav.isOpen(x, z)) continue;
      let rank = Math.hypot(x - pos.x, z - pos.z) + this.random() * 25;
      for (const pilot of pilots) rank += Math.max(0, 80 - this.near({ x, z }, pilot.position)) * 2;
      if (rank < score && Math.hypot(x - pos.x, z - pos.z) > (brain.goal ? 22 : 0)) {
        score = rank;
        best = { x, z };
      }
    }
    if (!best) return;
    brain.mood = 'relocate';
    brain.patience = 7;
    brain.salvos = 0;
    this.walk(brain, best);
  }

  /** Loads, waits for a target from the scouts and fires a salvo. */
  private serveGun(brain: Brain, pilots: readonly PilotView[], dt: number): void {
    const { unit } = brain;
    const orders = unit.orders!;
    const set = brain.goal !== null && orders.path.length === 0 && unit.speedMps < 0.6;
    orders.elevation = set && !brain.pilot ? 12 : null;
    if (!set) return;
    brain.mood = 'advance';
    brain.shellClock -= dt;
    if (brain.shellClock > 0) return;
    const aim = this.barrageTarget(brain, pilots);
    if (!aim) {
      brain.shellClock = 1;
      return;
    }
    this.hooks.bombard(unit, aim);
    brain.shellsLeft -= 1;
    brain.shellClock = SHELL_GAP * (0.85 + this.random() * 0.4);
    if (brain.shellsLeft > 0) return;
    brain.shellsLeft = SALVO_SIZE;
    brain.salvos += 1;
    brain.shellClock = 12 - this.skill * 2.5 + this.random() * 3;
  }

  private barrageTarget(brain: Brain, pilots: readonly PilotView[]): THREE.Vector3 | null {
    const pos = brain.unit.position;
    const { contact } = this;
    const scatter = (metres: number) => (this.random() + this.random() - 1) * metres;
    if (contact && pilots.length && this.near(pos, contact.at) > MIN_BARRAGE_METRES) {
      // Spotted Juggernauts are led a little, so standing still is the worst idea.
      const flight = flightSeconds(this.near(pos, contact.at));
      const lead = flight * (0.3 + this.skill * 0.35);
      const { velocity } = contact.pilot;
      const x = contact.at.x + velocity.x * lead + scatter(7 - this.skill * 2);
      const z = contact.at.z + velocity.z * lead + scatter(7 - this.skill * 2);
      return this.ground(x, z);
    }
    const standing = this.fortress.parts.filter(
      (part) => part.standing && part.plan.side !== 'south' && part.plan.side !== 'east',
    );
    if (!standing.length) return null;
    const { core } = this.fortress;
    const part =
      this.random() < 0.2 + this.skill * 0.1 && core.standing
        ? core
        : standing[Math.floor(this.random() * standing.length)]!;
    return this.ground(part.plan.x + scatter(7), part.plan.z + scatter(6));
  }

  private ground(x: number, z: number): THREE.Vector3 {
    const hit = this.physics.castRay({ x, y: 40, z }, { x: 0, y: -1, z: 0 }, 60, {
      filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER,
    });
    return new THREE.Vector3(x, hit?.point.y ?? heightAt(x, z), z);
  }

  private armMine(brain: Brain): void {
    const { unit, pilot, part } = brain;
    const pos = unit.position;
    const reached = pilot
      ? this.near(pos, pilot.position) < 3.5 && Math.abs(pilot.position.y - pos.y) < 3
      : part !== null && part.standing && gapToPart(pos, part) < 3.3;
    if (reached) this.hooks.detonate(unit);
  }

  /** Machines give each other room instead of shoving through. */
  private keepApart(brains: readonly Brain[]): void {
    for (let i = 0; i < brains.length; i++)
      for (let j = i + 1; j < brains.length; j++) {
        const a = brains[i]!.unit,
          b = brains[j]!.unit;
        const p = a.position,
          q = b.position;
        const dx = p.x - q.x,
          dz = p.z - q.z;
        const room = a.spec.hullRadius + b.spec.hullRadius + 2.2;
        const gap = Math.hypot(dx, dz);
        if (gap >= room || gap < 1e-3) continue;
        const push = ((room - gap) / room) * 4.2;
        const share = b.spec.massKg / (a.spec.massKg + b.spec.massKg);
        a.orders!.nudge.x += (dx / gap) * push * share;
        a.orders!.nudge.z += (dz / gap) * push * share;
        b.orders!.nudge.x -= (dx / gap) * push * (1 - share);
        b.orders!.nudge.z -= (dz / gap) * push * (1 - share);
      }
  }

  /** Only so many guns may open up on one Juggernaut at the same time. */
  private shareFire(brains: readonly Brain[]): void {
    const limit = 2 + Math.round(this.skill * 2);
    const busy = new Map<PilotView, number>();
    for (const { unit, pilot } of brains)
      if (pilot && unit.awarenessState === 'charging') busy.set(pilot, (busy.get(pilot) ?? 0) + 1);
    for (const { unit, pilot, mood } of brains) {
      const crowded = pilot !== null && (busy.get(pilot) ?? 0) >= limit;
      unit.awareness.holdFire =
        mood === 'cover' ||
        unit.spec.id === 'mine' ||
        (crowded && unit.awarenessState !== 'charging');
    }
  }

  private walk(brain: Brain, to: Spot): void {
    brain.goal = { x: to.x, z: to.z };
    brain.unit.orders!.path = this.nav.path(brain.unit.position, brain.goal);
  }

  private closest(from: Spot, pilots: readonly PilotView[], within: number): PilotView | null {
    let best: PilotView | null = null;
    let gap = within;
    for (const pilot of pilots) {
      const d = this.near(from, pilot.position);
      if (d >= gap) continue;
      gap = d;
      best = pilot;
    }
    return best;
  }

  private near(a: Spot, b: { readonly x: number; readonly z: number }): number {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  private underGun(unit: EnemyUnit, pilot: PilotView): boolean {
    if (!pilot.aim) return false;
    const pos = unit.position;
    const dx = pos.x - pilot.position.x,
      dz = pos.z - pilot.position.z,
      distance = Math.hypot(dx, dz);
    if (distance > 120 || distance < 6) return false;
    const off = wrapAngleRadians(Math.atan2(dx, dz) - Math.atan2(pilot.aim.x, pilot.aim.z));
    return Math.abs(off) < Math.atan2(unit.spec.hullRadius * 1.1, distance);
  }

  /** The side to jump to: the usual one, unless something solid is there. */
  private freeSide(pos: Spot, threat: Spot, preferred: 1 | -1): 1 | -1 {
    const dx = pos.x - threat.x,
      dz = pos.z - threat.z,
      length = Math.hypot(dx, dz) || 1;
    const side = this.random() < 0.6 ? preferred : preferred === 1 ? -1 : 1;
    const open = (s: number) =>
      this.nav.isOpen(pos.x - (dz / length) * s * 4, pos.z + (dx / length) * s * 4);
    return open(side) ? side : side === 1 ? -1 : 1;
  }

  private hasShot(unit: EnemyUnit, target: LegionTarget): boolean {
    const reach = unit.awareness.profile.sight;
    return this.near(unit.position, target) < reach && this.clearShot(unit.position, target);
  }

  /** Whether a gun standing there could hit the target. */
  private clearShot(from: Spot, target: LegionTarget): boolean {
    this.eye.set(from.x, heightAt(from.x, from.z) + EYE, from.z);
    this.ray.subVectors(target, this.eye);
    const distance = this.ray.length();
    const hit = this.physics.castRay(this.eye, this.ray.divideScalar(distance), distance, {
      filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER,
    });
    return (
      !hit ||
      (target.structure !== undefined && hit.collider.parent()?.handle === target.structure) ||
      hit.distance > distance - 1.5
    );
  }

  private canSee(from: Spot, at: THREE.Vector3): boolean {
    return this.clearShot(from, at);
  }
}

/** Metres from a point to the outside of a part's footprint. */
export function gapToPart(at: Spot, part: FortressPart): number {
  const { x, z, w, d } = part.plan;
  return Math.hypot(
    Math.max(0, Math.abs(at.x - x) - w / 2),
    Math.max(0, Math.abs(at.z - z) - d / 2),
  );
}

/** The direction a machine should face when it walks onto the field. */
export const facingFortress = (from: Spot): number =>
  Math.atan2(from.x - FORTRESS_CENTRE.x, from.z - FORTRESS_CENTRE.z);
