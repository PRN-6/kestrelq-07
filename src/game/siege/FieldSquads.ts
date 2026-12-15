import type { EnemyUnit, MarchOrders } from '@/game/entities/enemies/EnemyUnit';
import { CollisionLayer, packInteractionGroups } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { heightAt } from '@/game/world/terrain/Valley';
import type { Vector3Snapshot } from '@/types/engine';
import { clamp } from '@/utils/math';
import type { PilotView } from './TideCommand';

/** Machines posted this close together, in the same area, fight as one squad. */
const SQUAD_SPAN = 95;
const MAX_SQUAD = 5;
/** A squad stays roused this long after any member last saw a pilot. */
const ALERT_SECONDS = 14;
/** Each machine picks a new position this often, in seconds. */
const REPLAN_SECONDS = 1.4;
/** The opening shots wait this long while the turrets come round, so they land as one volley. */
const VOLLEY_HOLD = 1.2;
/** Then the squad fires together again this often. */
const VOLLEY_EVERY = 9;
/** No machine is drawn further than this from its own post. */
const LEASH = 150;
/** The pincer: bearings round the pilot, in radians from the side the squad came from. */
const SLOTS = [0, -0.9, 0.9, -1.65, 1.65] as const;
/** Machines closer than this push apart. */
const SPACING = 8;
/** Only buildings, trees and rocks bar a route; hills are walked over. */
const ROUTE_FILTER = packInteractionGroups(CollisionLayer.SENSOR, CollisionLayer.ENVIRONMENT);

interface Squad {
  readonly members: readonly EnemyUnit[];
  readonly posts: ReadonlyMap<EnemyUnit, Vector3Snapshot>;
  alert: number;
  seat: number;
  /** Where a member last saw the pilot. The squad hunts there, not where the pilot is now. */
  readonly lastSeen: { x: number; y: number; z: number };
  /** Seconds the whole squad still holds its fire, to shoot together. */
  hold: number;
  /** Seconds to the next held volley. */
  nextVolley: number;
  replan: number;
}

/**
 * The garrison fights in squads in free roam. Machines posted near each other
 * in one area form a squad. When any of them sees a pilot, the rest hear of
 * it: they close in and fan out round the pilot to attack from several sides,
 * light machines firing on the move, heavy ones stopping to shoot, and their
 * guns open up together. Once nobody has seen the pilot for a while they go
 * back to their own patrols.
 */
export class FieldSquads {
  private readonly squads: Squad[] = [];
  private readonly commanded = new Set<EnemyUnit>();

  constructor(
    garrison: readonly { readonly unit: EnemyUnit; readonly post: Vector3Snapshot }[],
    private readonly physics: PhysicsWorld,
  ) {
    const left = [...garrison];
    while (left.length) {
      const seed = left.shift()!;
      const group = [seed];
      for (let i = 0; i < left.length && group.length < MAX_SQUAD;) {
        const other = left[i]!;
        const near =
          other.unit.area === seed.unit.area &&
          Math.hypot(other.post.x - seed.post.x, other.post.z - seed.post.z) < SQUAD_SPAN;
        if (near) group.push(...left.splice(i, 1));
        else i += 1;
      }
      this.squads.push({
        members: group.map(({ unit }) => unit),
        posts: new Map(group.map(({ unit, post }) => [unit, post])),
        alert: 0,
        seat: -1,
        lastSeen: { x: 0, y: 0, z: 0 },
        hold: 0,
        nextVolley: VOLLEY_EVERY,
        // Squads replan on different steps.
        replan: (this.squads.length % 7) * 0.2,
      });
    }
  }

  /** How many squads there are and how many are fighting, for tests and the debug view. */
  get summary(): { squads: number; engaged: number; sizes: number[] } {
    return {
      squads: this.squads.length,
      engaged: this.squads.filter((squad) => squad.alert > 0).length,
      sizes: this.squads.map((squad) => squad.members.length),
    };
  }

  step(dt: number, pilots: readonly PilotView[]): void {
    for (const squad of this.squads) this.command(squad, dt, pilots);
  }

  /** Forgets every engagement. The machines' own orders are cleared by their reset. */
  reset(): void {
    this.commanded.clear();
    for (const squad of this.squads) {
      squad.alert = squad.hold = 0;
      squad.seat = -1;
      squad.nextVolley = VOLLEY_EVERY;
    }
  }

  private command(squad: Squad, dt: number, pilots: readonly PilotView[]): void {
    const members = squad.members.filter((unit) => unit.active);
    const spotted = this.spotted(members, pilots);
    if (spotted) {
      // A fresh engagement opens with every gun at once.
      if (squad.alert <= 0) {
        squad.hold = VOLLEY_HOLD;
        squad.nextVolley = VOLLEY_EVERY;
        squad.replan = 0;
      }
      squad.alert = ALERT_SECONDS;
      squad.seat = spotted.seat;
      Object.assign(squad.lastSeen, {
        x: spotted.position.x,
        y: spotted.position.y,
        z: spotted.position.z,
      });
    } else squad.alert = Math.max(0, squad.alert - dt);
    const pilot = squad.alert > 0 ? pilots.find((view) => view.seat === squad.seat) : undefined;
    if (!pilot || !members.length) {
      this.standDown(squad);
      return;
    }

    squad.hold = Math.max(0, squad.hold - dt);
    squad.nextVolley -= dt;
    if (squad.nextVolley <= 0) {
      squad.nextVolley = VOLLEY_EVERY;
      squad.hold = VOLLEY_HOLD * 0.7;
    }
    squad.replan -= dt;
    const replan = squad.replan <= 0;
    if (replan) squad.replan = REPLAN_SECONDS;

    // The pincer opens from the side the squad comes from.
    let cx = 0;
    let cz = 0;
    for (const unit of members) {
      cx += unit.position.x / members.length;
      cz += unit.position.z / members.length;
    }
    const base = Math.atan2(cx - squad.lastSeen.x, cz - squad.lastSeen.z);
    members.forEach((unit, slot) =>
      this.order(unit, squad, pilot, members, replan, base + SLOTS[slot % SLOTS.length]!),
    );
  }

  /** The pilot nearest to a member that has them in its sights. */
  private spotted(members: readonly EnemyUnit[], pilots: readonly PilotView[]): PilotView | null {
    for (const unit of members) {
      const state = unit.awarenessState;
      if (state !== 'tracking' && state !== 'charging') continue;
      const { x, z } = unit.position;
      let best: PilotView | null = null;
      let bestDistance = unit.awareness.profile.sight * 1.2;
      for (const view of pilots) {
        const distance = Math.hypot(view.position.x - x, view.position.z - z);
        if (distance < bestDistance) {
          best = view;
          bestDistance = distance;
        }
      }
      if (best) return best;
    }
    return null;
  }

  private order(
    unit: EnemyUnit,
    squad: Squad,
    pilot: PilotView,
    members: readonly EnemyUnit[],
    replan: boolean,
    bearing: number,
  ): void {
    // Never take over a machine someone else commands.
    if (unit.orders && !this.commanded.has(unit)) return;
    const runner = unit.spec.id === 'fuse';
    // A runner that can see its target charges it on its own.
    if (runner && unit.awarenessState !== 'patrol' && unit.awarenessState !== 'search') {
      if (this.commanded.delete(unit)) unit.orders = null;
      return;
    }
    this.commanded.add(unit);
    const orders: MarchOrders = (unit.orders ??= {
      path: [],
      pace: 1,
      target: null,
      shootOnMove: false,
      faceTarget: false,
      nudge: { x: 0, z: 0 },
      elevation: null,
    });
    const light = unit.spec.massKg < 4000;
    orders.target = pilot.position;
    orders.shootOnMove = light;
    orders.faceTarget = light;
    const { awareness } = unit;
    const seen = squad.lastSeen;
    if (awareness.state === 'patrol' || awareness.state === 'search') awareness.inform(seen);
    awareness.holdFire = squad.hold > 0;

    const pos = unit.position;
    // Machines in a crowd edge apart.
    orders.nudge.x = orders.nudge.z = 0;
    for (const other of members) {
      if (other === unit) continue;
      const dx = pos.x - other.position.x;
      const dz = pos.z - other.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > SPACING || distance < 1e-3) continue;
      const push = ((SPACING - distance) / SPACING) * 2.4;
      orders.nudge.x += (dx / distance) * push;
      orders.nudge.z += (dz / distance) * push;
    }
    if (!replan) return;

    const range = runner ? 3 : clamp(awareness.profile.sight * 0.55, 16, 58);
    const post = squad.posts.get(unit) ?? pos;
    const slot = (angle: number) => {
      let x = seen.x + Math.sin(angle) * range;
      let z = seen.z + Math.cos(angle) * range;
      const fromPost = Math.hypot(x - post.x, z - post.z);
      if (fromPost > LEASH) {
        x = post.x + ((x - post.x) * LEASH) / fromPost;
        z = post.z + ((z - post.z) * LEASH) / fromPost;
      }
      return { x, z };
    };
    const goal = slot(bearing);
    const far = Math.hypot(goal.x - pos.x, goal.z - pos.z);
    orders.pace = far > 22 ? 1.55 : 1.1;
    if (far < 3) {
      orders.path = [];
      return;
    }
    // Its own place in the pincer if the way is open, else one beside it,
    // else half way there or half way to the pilot. Boxed in, it holds and
    // shoots from where it stands.
    const halfway = (x: number, z: number) => ({ x: (pos.x + x) / 2, z: (pos.z + z) / 2 });
    const options = [
      goal,
      slot(bearing - 0.55),
      slot(bearing + 0.55),
      halfway(goal.x, goal.z),
      halfway(seen.x, seen.z),
    ];
    const open = options.find(({ x, z }) => this.clear(unit, pos, x, z));
    orders.path = open ? [open] : [];
  }

  /** True if the hull fits straight from `from` to the point, past buildings and trees. */
  private clear(unit: EnemyUnit, from: Vector3Snapshot, x: number, z: number): boolean {
    const lift = 1 + unit.spec.chassisRideHeight;
    const dx = x - from.x;
    const dz = z - from.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-3) return true;
    const ux = dx / length;
    const uz = dz / length;
    const dy = heightAt(x, z) + lift - (from.y + 1);
    const span = Math.hypot(length, dy);
    const half = unit.spec.hullRadius * 0.8;
    for (const side of [-1, 1]) {
      const ox = from.x - uz * half * side;
      const oz = from.z + ux * half * side;
      const hit = this.physics.castRay(
        { x: ox, y: from.y + 1, z: oz },
        { x: dx / span, y: dy / span, z: dz / span },
        span,
        { filterGroups: ROUTE_FILTER },
      );
      if (hit) return false;
    }
    return true;
  }

  private standDown(squad: Squad): void {
    for (const unit of squad.members) {
      if (!this.commanded.delete(unit)) continue;
      unit.orders = null;
      unit.awareness.holdFire = false;
    }
  }
}
