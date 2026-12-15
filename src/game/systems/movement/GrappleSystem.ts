import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { COLLISION_GROUPS, hitSurface, type HitSurface } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { GrappleState, Vector3Snapshot } from '@/types/engine';
import { clamp, damp } from '@/utils/math';
import { GrappleGear, MUZZLE_OFFSET } from './GrappleGear';

/** Cable on each drum, in metres. */
export const MAX_RANGE = 120;
/** The hook flies this fast, in m/s: quick to land, slow enough to follow. */
const HOOK_SPEED = 150;
/** A hook that finds nothing runs out this far before the drum snatches it back. */
const MISS_REACH = 36;
const MISS_RETURN = 0.2;
/** A pull ends this close to its anchor, measured from the hull's centre. */
const ARRIVAL = 2.6;
/** Each winch pulls this hard, in newtons, against the whole machine's mass. */
const WINCH_FORCE = 62_000;
/** The drum cannot wind cable in faster than this, in m/s. */
const REEL_SPEED = 34;
/** Retro thrust that eases the hull in before it meets its anchor, in m/s². */
const BRAKE = 22;
const ARRIVE_SPEED = 6;
/** Dragged on its feet, the machine is slower and its pads cost this much, m/s². */
const TOW_SPEED = 14;
const TOW_FRICTION = 7;
/** Sway across the cable that the winch guides take out, per second. */
const SWAY_DAMPING = 2.2;
/** Steering input pushes this hard across the cable, in m/s². */
const STEER = 5;
const MAX_PULL_SECONDS = 5;
/** Stepping over the anchored edge onto its top, in m/s. */
const MANTLE_SPEED = 5.5;
/** The hull's belly is clear of a ledge once its centre is this far above it. */
const MANTLE_CLEAR = 0.9;
/** How far past the lip the hull's middle walks before the climb is over. */
const MANTLE_DEPTH = 1.8;
const RETRACT_SECONDS = 0.3;
/** In the air the drum winds slack in this fast, in m/s. */
const TAKE_UP = 8;
/** How far the hull's middle stays off a wall it is reeled into. */
const HULL_CLEAR = 1.9;
/** Clinging to a wall, the hull's middle sits this far off it. */
export const CLING_GAP = 1.5;
/** The feet feel for the wall this far from the hull's middle. */
const CLING_REACH = 3.2;
/** Scuttling up, down or along a wall, in m/s. */
const CLIMB_SPEED = 4.5;
/** On a wall the hull's middle stays this high off the ground, so the rear feet clear it. */
const CLING_LIFT = 2.9;
/** Kicking off a wall: out from it and up, in m/s. */
const KICK_OUT = 7;
const KICK_UP = 5;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const GRAVITY = ENGINE_CONFIG.gravity.y;
const RIDE = ENGINE_CONFIG.playerProxy.chassisHoverHeight;
const DOWN = { x: 0, y: -1, z: 0 };
const rayOptions = { filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER };
/** Where the pod sits on a hull that does not say, so the muzzle is the old cable mount. */
const DEFAULT_POD = new THREE.Vector3(0.94, 0.2, -0.64).sub(MUZZLE_OFFSET);

/**
 * How the cables hold the hull this step: reeled through the air, towed on
 * its feet, hanging from a locked drum, climbing over the ledge a pull ended
 * at, or clinging to the wall a pull ended at, legs spread on it like a
 * spider's.
 */
export type CableMode = 'none' | 'reel' | 'tow' | 'hang' | 'climb' | 'cling';

export interface CableReading {
  mode: CableMode;
  /** 0 slack, 1 the winches at full pull or the rope carrying the hull. */
  tension: number;
  /** Unit vector from the hull towards whatever pulls it. */
  readonly direction: THREE.Vector3;
  /** The pull ended at its anchor this step. */
  arrived: boolean;
  /** The pull ended by climbing over the edge the hook was set in. */
  mantled: boolean;
}

/** Any hull the pods can sit on. KestrelRig fits its own mount to the hull. */
export interface GrappleMountRig {
  readonly handles: { readonly chassis: THREE.Object3D };
  /** Right-hand pod centre in chassis space. The left pod mirrors it. */
  readonly grappleMount?: THREE.Vector3;
}

const offset = new THREE.Vector3();
const across = new THREE.Vector3();
const flat = new THREE.Vector3();

/**
 * The fastest the hull may close on its anchor with `room` metres to go and
 * still brake to a firm, survivable thump against it.
 */
function approach(top: number, room: number): number {
  return Math.min(top, Math.sqrt(ARRIVE_SPEED ** 2 + 2 * BRAKE * Math.max(0, room)));
}

export class GrappleCable {
  readonly gear: GrappleGear;
  readonly group: THREE.Group;
  /** Where the hook bit, in world space. Follows a moving collider. */
  readonly anchor = new THREE.Vector3();
  /** The surface normal at the anchor. */
  readonly normal = new THREE.Vector3(0, 1, 0);
  /** The barrel tip, where the cable leaves the pod. */
  readonly mount = new THREE.Vector3();
  /** The hook's point as drawn this frame. Other pilots receive this. */
  readonly tip = new THREE.Vector3();
  state: GrappleState = 'ready';
  /** Cable between the hull's centre and the hook, in metres. */
  length = 0;
  /** Share of the winch's pull, or of the hull's weight on the rope, 0..1. */
  load = 0;
  /** Cable paid out beyond the straight line to the hook. */
  slack = 0;
  surface: HitSurface = 'concrete';
  /** The hook bit on this fixed step. */
  latchedThisStep = false;
  /** Space was pressed while the hook was out, so it reels in once it bites. */
  armed = false;
  private readonly pod: THREE.Vector3;
  private readonly mountLocal = new THREE.Vector3();
  private readonly localHit = new THREE.Vector3();
  private readonly localNormal = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly direction = new THREE.Vector3();
  private readonly flight = new THREE.Vector3();
  private readonly heading = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly retractFrom = new THREE.Vector3();
  private collider: RAPIER.Collider | null = null;
  private flightTime = 0;
  private missOut = 0;
  private age = 0;
  private shots = 0;
  private drawnShots = 0;
  private drawn: GrappleState = 'ready';
  private retract = 0;
  private ripple = 0;
  private paidOut = 0;

  constructor(
    private readonly side: -1 | 1,
    private readonly physics: PhysicsWorld,
  ) {
    this.gear = new GrappleGear(side);
    this.group = this.gear.group;
    this.pod = DEFAULT_POD.clone();
    this.pod.x *= side;
    this.mountLocal.copy(this.pod).add(MUZZLE_OFFSET);
  }

  /** Lets go: the drum reels the hook home, drawn by `render`. */
  release(): void {
    this.state = 'ready';
    this.armed = false;
    this.collider = null;
    this.length = this.load = this.slack = 0;
  }

  /** Lets go and puts the hook straight back in the barrel, for respawns. */
  reset(): void {
    this.release();
    this.latchedThisStep = false;
    this.retract = this.ripple = 0;
    this.drawn = 'ready';
    this.drawnShots = this.shots;
    this.gear.stow();
    this.gear.hideCable();
  }

  /** Fires through the reticle, or lets go if the hook is already out. */
  toggle(chassis: THREE.Object3D, eye: THREE.Vector3, aim: THREE.Vector3): void {
    if (this.state !== 'ready' && this.state !== 'miss') {
      this.release();
      return;
    }

    chassis.updateWorldMatrix(true, false);
    chassis.localToWorld(this.mount.copy(this.mountLocal));
    // Pick through the reticle, then check the actual cable path from this
    // pod. A camera peeking around a corner cannot pull through the wall.
    const sight = this.physics.castRay(eye, aim, MAX_RANGE + eye.distanceTo(this.mount), rayOptions);
    if (sight) this.anchor.copy(sight.point);
    else this.anchor.copy(eye).addScaledVector(aim, MAX_RANGE);
    this.direction.subVectors(this.anchor, this.mount).normalize();
    const distance = Math.min(MAX_RANGE, this.anchor.distanceTo(this.mount) + 0.05);
    const hit = this.physics.castRay(this.mount, this.direction, distance, rayOptions);
    this.release();
    this.age = 0;
    this.shots += 1;
    this.flight.copy(this.direction);
    if (hit && hit.distance > ARRIVAL) {
      this.anchor.copy(hit.point);
      this.normal.copy(hit.normal);
      if (this.normal.lengthSq() < 0.5) this.normal.copy(this.direction).negate();
      this.normal.normalize();
      this.collider = hit.collider;
      this.surface = hitSurface(hit.collider);
      // Keep the point and its normal in collider space so they ride on moving cargo.
      this.rotation.copy(hit.collider.rotation()).invert();
      this.localHit
        .subVectors(this.anchor, hit.collider.translation())
        .applyQuaternion(this.rotation);
      this.localNormal.copy(this.normal).applyQuaternion(this.rotation);
      this.flightTime = clamp(hit.distance / HOOK_SPEED, 0.06, 0.8);
      this.state = 'flying';
    } else {
      const reach = Math.min(MISS_REACH, hit ? hit.distance : distance);
      this.anchor.copy(this.mount).addScaledVector(this.direction, reach);
      this.missOut = clamp(reach / HOOK_SPEED, 0.06, 0.24);
      this.state = 'miss';
    }
  }

  step(dt: number, body: THREE.Vector3, grounded: boolean, jumped: boolean): void {
    this.latchedThisStep = false;
    if (this.state === 'ready') return;
    this.age += dt;
    if (this.state === 'miss') {
      if (this.age >= this.missOut + MISS_RETURN) this.release();
      return;
    }
    if (!this.collider?.isValid()) return this.release();
    this.rotation.copy(this.collider.rotation());
    this.anchor.copy(this.localHit).applyQuaternion(this.rotation).add(this.collider.translation());
    this.normal.copy(this.localNormal).applyQuaternion(this.rotation);
    const distance = this.anchor.distanceTo(body);
    // The drum has run out.
    if (distance > MAX_RANGE + 4) return this.release();

    // Keep a jump pressed while the hook is still travelling, unless the
    // machine lands first.
    if (jumped) this.armed = true;
    else if (grounded && this.state === 'flying') this.armed = false;
    if (this.state === 'flying') {
      if (this.age < this.flightTime) return;
      this.length = distance;
      this.latchedThisStep = true;
    }
    this.state = this.armed ? 'pulling' : 'attached';
  }

  /** Records the drum's hold on a taut rope, for drawing. */
  hold(load: number, slack: number): void {
    this.load = load;
    this.slack = slack;
  }

  /**
   * Draws the pod, the hook and the cable. `remoteTip` comes from another
   * pilot's machine, whose hook position is all this screen knows.
   */
  render(rig: GrappleMountRig, dt: number, remoteTip?: THREE.Vector3Tuple): void {
    const gear = this.gear;
    if (rig.grappleMount) {
      this.pod.copy(rig.grappleMount);
      this.pod.x = Math.abs(this.pod.x) * this.side;
      this.mountLocal.copy(this.pod).add(MUZZLE_OFFSET);
    }
    gear.mountOn(rig.handles.chassis, this.pod);

    const state = this.state;
    const out = state !== 'ready';
    const latched = state === 'attached' || state === 'pulling';
    if (out && (this.shots !== this.drawnShots || gear.stowed)) {
      gear.fire();
      this.retract = 0;
    }
    if (latched && this.drawn !== 'attached' && this.drawn !== 'pulling') {
      gear.bite();
      this.ripple = 0.3;
    } else if (state === 'pulling' && this.drawn === 'attached') {
      // The winch takes up the slack with a jolt.
      this.ripple = 0.22;
    } else if (!out && this.drawn !== 'ready' && !gear.stowed) {
      this.retractFrom.copy(this.tip);
      this.retract = 1;
    }
    this.drawn = state;
    this.drawnShots = this.shots;
    this.ripple = damp(this.ripple, 0, 5, dt);

    const reeling = state === 'pulling';
    gear.poseLauncher(dt, out || this.retract > 0 ? this.tip : null, reeling ? this.load : 0);
    gear.muzzle(this.mount);

    if (!out) {
      if (this.retract <= 0) {
        if (!gear.stowed) gear.stow();
        this.paidOut = 0;
        gear.hideCable();
        return;
      }
      // Reeled home: the drum winds the hook back to the barrel.
      this.retract = Math.max(0, this.retract - dt / RETRACT_SECONDS);
      const t = 1 - this.retract;
      this.tip.lerpVectors(this.retractFrom, this.mount, t * t * (3 - 2 * t));
      this.heading.subVectors(this.retractFrom, this.mount).normalize();
      gear.poseHook(dt, this.tip, this.heading, false);
      this.drawCable(0.035, 0);
      return;
    }

    if (state === 'miss') {
      // Out to the end of its run, then snatched back.
      const back = clamp((this.age - this.missOut) / MISS_RETURN, 0, 1);
      const go = clamp(this.age / this.missOut, 0, 1);
      const reach = back > 0 ? 1 - back * back * (3 - 2 * back) : 1 - (1 - go) * (1 - go);
      if (remoteTip) this.tip.fromArray(remoteTip);
      else this.tip.lerpVectors(this.mount, this.anchor, reach);
      this.heading.subVectors(this.anchor, this.mount).normalize();
      gear.poseHook(dt, this.tip, this.heading, false);
      this.drawCable(0.05 + 0.08 * back, 0.12 * (1 - go));
      return;
    }

    if (state === 'flying') {
      const progress = clamp(this.age / Math.max(this.flightTime, 1e-3), 0, 1);
      if (remoteTip) this.tip.fromArray(remoteTip);
      else this.tip.lerpVectors(this.mount, this.anchor, progress);
      this.heading.copy(remoteTip ? this.heading.subVectors(this.tip, this.mount) : this.flight);
      this.heading.normalize();
      gear.poseHook(dt, this.tip, this.heading, false);
      // Cable whips out behind the hook and straightens as it runs out.
      this.drawCable(0.05 * (1 - progress), 0.16 * (1 - progress));
      return;
    }

    if (remoteTip) {
      this.tip.fromArray(remoteTip);
      this.heading.subVectors(this.tip, this.mount).normalize();
    } else {
      // Bitten in at an angle between its flight and the surface.
      this.heading.copy(this.flight).multiplyScalar(0.45).addScaledVector(this.normal, -0.55);
      if (this.heading.lengthSq() < 1e-4) this.heading.copy(this.flight);
      this.heading.normalize();
      this.tip.copy(this.anchor).addScaledVector(this.heading, 0.1);
    }
    gear.poseHook(dt, this.tip, this.heading, true);
    const tension = reeling ? Math.max(0.6, this.load) : this.load;
    this.drawCable(reeling ? 0.004 : 0.022 * (1 - tension), 0, tension);
  }

  /** Strings the cable from the muzzle to the hook's eye. */
  private drawCable(sagPerMetre: number, ripplePerMetre: number, tension = 0): void {
    this.gear.eye(this.eye);
    const span = this.eye.distanceTo(this.mount);
    // A slack cable of length L across a span d hangs about √(3d(L−d)/8).
    const sag = span * sagPerMetre + Math.sqrt((3 * span * this.slack) / 8);
    this.gear.poseCable(this.mount, this.eye, {
      sag,
      ripple: Math.min(0.5, span * ripplePerMetre) + this.ripple,
      tension,
    });
    const paid = span + this.slack;
    this.gear.wind(paid - this.paidOut);
    this.paidOut = paid;
  }

  dispose(): void {
    this.release();
    this.gear.dispose();
  }
}

export class GrappleSystem {
  readonly left: GrappleCable;
  readonly right: GrappleCable;
  private readonly body = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly toward = new THREE.Vector3();
  private readonly face = new THREE.Vector3();
  private readonly reading: CableReading = {
    mode: 'none',
    tension: 0,
    direction: new THREE.Vector3(),
    arrived: false,
    mantled: false,
  };
  private pullTime = 0;
  private stall = 0;
  /** Height of the ledge being climbed onto after a pull, or null. */
  private climbLedge: number | null = null;
  private readonly climbDir = new THREE.Vector3();
  private readonly climbEdge = new THREE.Vector3();
  private climbTime = 0;
  /** Stuck to a wall after a pull, feet on it. */
  private clinging = false;
  /** The clung-to wall's outward normal, and the point under the hull. */
  private readonly wall = new THREE.Vector3();
  private readonly wallPoint = new THREE.Vector3();
  private readonly wallUp = new THREE.Vector3();
  private readonly wallAcross = new THREE.Vector3();
  private readonly probe = new THREE.Vector3();
  /** The height the feet hold the hull at while it is not climbing. */
  private clingHeight = 0;
  /** Space was pressed on this fixed step. */
  private jumped = false;

  constructor(
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
  ) {
    this.left = new GrappleCable(-1, physics);
    this.right = new GrappleCable(1, physics);
    scene.add(this.left.group, this.right.group);
  }

  /** A cable is reeling the hull in or holding it up, so its legs carry nothing. */
  get engaged(): boolean {
    return this.reeling || this.clinging || this.reading.mode === 'hang' || this.reading.mode === 'climb';
  }

  /** The outward normal of the wall the hull clings to, or null. */
  get clingNormal(): THREE.Vector3 | null {
    return this.clinging ? this.wall : null;
  }

  get reeling(): boolean {
    return this.left.state === 'pulling' || this.right.state === 'pulling';
  }

  /** Dragged along on its feet by the winches during the last step. */
  get towing(): boolean {
    return this.reading.mode === 'tow' && this.reeling;
  }

  /** Where the winches pull, or null while neither reels. */
  get reelTarget(): THREE.Vector3 | null {
    return this.reeling ? this.target : null;
  }

  /** Advances both hooks. Returns where the winches pull, if either reels. */
  step(
    dt: number,
    position: Vector3Snapshot,
    grounded: boolean,
    jumped: boolean,
  ): THREE.Vector3 | null {
    this.body.copy(position);
    this.jumped = jumped;
    this.left.step(dt, this.body, grounded, jumped);
    this.right.step(dt, this.body, grounded, jumped);
    return this.pullTarget();
  }

  private pullTarget(): THREE.Vector3 | null {
    const left = this.left.state === 'pulling';
    const right = this.right.state === 'pulling';
    if (!left && !right) return null;
    // Two wires pull toward their midpoint.
    if (left && right) this.target.lerpVectors(this.left.anchor, this.right.anchor, 0.5);
    else this.target.copy(left ? this.left.anchor : this.right.anchor);
    return this.target;
  }

  /**
   * Applies the cables to the hull's velocity for one fixed step, before the
   * physics world adds gravity. `velocity` holds what the legs and jets want
   * and is changed in place; `raw` is the hull's velocity as the world left
   * it. Each winch pulls with a fixed force, so a heavier machine comes in
   * slower. Latched but not reeling, the drum pays out while the feet are
   * down and locks when they leave the ground, so the hull swings on it.
   */
  constrain(
    dt: number,
    position: Vector3Snapshot,
    velocity: THREE.Vector3,
    raw: Vector3Snapshot,
    grounded: boolean,
    mass: number,
    steerX = 0,
    steerZ = 0,
  ): CableReading {
    const r = this.reading;
    r.mode = 'none';
    r.tension = 0;
    r.arrived = r.mantled = false;
    this.body.copy(position);
    this.left.hold(0, 0);
    this.right.hold(0, 0);
    const pulling = this.pullTarget();

    if (pulling) {
      this.pullTime += dt;
      this.climbLedge = null;
      this.clinging = false;
      offset.subVectors(pulling, this.body);
      const distance = Math.max(offset.length(), 1e-3);
      const u = r.direction.copy(offset).divideScalar(distance);
      const winches = (this.left.state === 'pulling' ? 1 : 0) + (this.right.state === 'pulling' ? 1 : 0);
      const accel = (WINCH_FORCE * winches) / Math.max(mass, 1);
      let drive: number;
      // The cable, not the legs, carries the hull now: keep its own momentum.
      velocity.x = raw.x;
      velocity.z = raw.z;
      if (!grounded) {
        const closing = velocity.dot(u) + GRAVITY * dt * u.y;
        const dv = clamp(
          approach(REEL_SPEED, distance - ARRIVAL) - closing,
          -BRAKE * dt,
          accel * dt,
        );
        velocity.addScaledVector(u, dv);
        drive = dv / (accel * dt);
        // A hook in a wall: the winch brakes so the hull meets the wall at a
        // walking pace however steep the line has got, then hauls it up it.
        this.faceNormal(u);
        if (Math.abs(this.face.y) < 0.7) {
          const gap = -offset.dot(this.face) - HULL_CLEAR;
          const into = -(velocity.dot(this.face) + GRAVITY * dt * this.face.y);
          const over = into - approach(REEL_SPEED, gap);
          if (over > 0) {
            velocity.addScaledVector(this.face, Math.min(over, BRAKE * 1.5 * dt));
            drive = Math.min(drive, -over / (accel * dt));
          }
        }
        // The winch guides take out sway across the line.
        across.copy(u).multiplyScalar(-velocity.dot(u)).add(velocity);
        velocity.addScaledVector(across, -(1 - Math.exp(-SWAY_DAMPING * dt)));
        this.steer(velocity, u, steerX, steerZ, dt);
        r.mode = 'reel';
      } else {
        // Dragged on its feet: only the level part of the pull moves it, and
        // a steep enough pull lifts it off them.
        if (u.y * accel > -GRAVITY) velocity.y = Math.max(velocity.y, raw.y + u.y * accel * dt);
        const level = Math.hypot(u.x, u.z);
        drive = 0;
        if (level > 0.05) {
          const hx = u.x / level;
          const hz = u.z / level;
          const closing = velocity.x * hx + velocity.z * hz;
          const want = approach(TOW_SPEED, Math.hypot(offset.x, offset.z) - ARRIVAL * 0.7);
          const pull = Math.max(0, accel * level - TOW_FRICTION);
          const dv = clamp(want - closing, -(BRAKE + TOW_FRICTION) * dt, pull * dt);
          velocity.x += hx * dv;
          velocity.z += hz * dv;
          drive = dv / Math.max(accel * dt, 1e-6);
          // The pads will not slide sideways.
          const side = -velocity.x * hz + velocity.z * hx;
          const grip = 1 - Math.exp(-6 * dt);
          velocity.x += hz * side * grip;
          velocity.z -= hx * side * grip;
        }
        r.mode = 'tow';
      }
      r.tension = clamp(0.55 + 0.45 * drive, 0, 1);
      for (const cable of [this.left, this.right])
        if (cable.state === 'pulling') {
          cable.length = cable.anchor.distanceTo(this.body);
          cable.hold(r.tension, 0);
        }

      // Stalled against whatever it hangs from, or arrived at it.
      const closing = velocity.dot(u);
      this.stall = this.pullTime > 0.35 && closing < 1.2 ? this.stall + dt : 0;
      if (distance < ARRIVAL || this.stall > 0.25 || this.pullTime > MAX_PULL_SECONDS)
        this.arrive(velocity, u);
      return r;
    }

    this.pullTime = this.stall = 0;
    if (this.climbLedge !== null) {
      this.climbTime += dt;
      // Done once the whole hull stands past the lip, or if it fell short.
      const past =
        (this.body.x - this.climbEdge.x) * this.climbDir.x +
        (this.body.z - this.climbEdge.z) * this.climbDir.z;
      const fellShort = grounded && this.body.y < this.climbLedge;
      if (past > MANTLE_DEPTH || fellShort || this.climbTime > 1.6) this.climbLedge = null;
      else {
        velocity.x = raw.x;
        velocity.z = raw.z;
        const over = velocity.x * this.climbDir.x + velocity.z * this.climbDir.z;
        if (this.body.y > this.climbLedge + MANTLE_CLEAR) {
          // The hull has cleared the lip: step over onto the top.
          velocity.x += this.climbDir.x * (MANTLE_SPEED - over);
          velocity.z += this.climbDir.z * (MANTLE_SPEED - over);
        } else if (over > 0) {
          // Still below it: pressing into the wall would only drag on the climb.
          velocity.x -= this.climbDir.x * over;
          velocity.z -= this.climbDir.z * over;
        }
        r.mode = 'climb';
        r.tension = 0.6;
        r.direction.set(this.climbDir.x, 0.8, this.climbDir.z).normalize();
        return r;
      }
    }
    if (this.clinging && this.cling(dt, velocity, raw, grounded, steerX, steerZ)) return r;
    for (const cable of [this.left, this.right]) {
      if (cable.state !== 'attached') continue;
      offset.subVectors(cable.anchor, this.body);
      const distance = offset.length();
      if (grounded || distance < 1e-3) {
        cable.length = distance;
        continue;
      }
      // In the air the drum locks against paying out, and winds in any slack.
      cable.length = Math.max(distance, cable.length - TAKE_UP * dt);
      if (distance < cable.length - 0.02) {
        cable.hold(0, cable.length - distance);
        continue;
      }
      const u = offset.divideScalar(distance);
      if (r.mode !== 'hang') {
        velocity.x = raw.x;
        velocity.z = raw.z;
        this.steer(velocity, u, steerX, steerZ, dt);
      }
      // A rope only pulls: take out motion away from the anchor, and the
      // little the last step drifted past the cable's length.
      const outward = -(velocity.dot(u) + GRAVITY * dt * u.y);
      if (outward > 0) velocity.addScaledVector(u, outward);
      velocity.addScaledVector(u, Math.min(4, Math.max(0, distance - cable.length) * 6));
      const load = clamp(outward / (-GRAVITY * dt * 1.5), 0, 1);
      cable.hold(load, 0);
      r.mode = 'hang';
      r.direction.copy(u);
      r.tension = Math.max(r.tension, load);
    }
    return r;
  }

  /** WASD pushes the hull across the cable, to steer a pull or pump a swing. */
  private steer(velocity: THREE.Vector3, u: THREE.Vector3, x: number, z: number, dt: number) {
    const along = u.x * x + u.z * z;
    flat.set(x - u.x * along, -u.y * along, z - u.z * along);
    velocity.addScaledVector(flat, STEER * dt);
  }

  /**
   * The pull is over. Next to a ledge the hull climbs over onto it; against
   * a sheer wall it grips the wall with all four feet and clings there.
   */
  private arrive(velocity: THREE.Vector3, u: THREE.Vector3): void {
    const r = this.reading;
    this.faceNormal(u);
    const wall = Math.abs(this.face.y) < 0.7;
    const ledge = this.ledgeAt(this.target, this.face, u);
    if (ledge !== null) {
      // Pop up past the lip with the last of the winch, then step over (see `constrain`).
      const rise = ledge + RIDE + 0.4 - this.body.y;
      if (rise > 0.6 && rise < 5.5) {
        if (wall) this.mantle(ledge, this.face, this.target, velocity);
        else this.mantle(ledge, this.probe.set(-u.x, 0, -u.z), this.target, velocity);
      }
    }
    if (wall) {
      // Meet the wall on its feet rather than grinding on into it.
      const into = velocity.dot(this.face);
      if (into < 0) velocity.addScaledVector(this.face, -into);
      // Dragged to its foot or reeled up it, a wall is where the feet go.
      const grip = r.mantled ? null : this.wallAt(this.body, this.face);
      if (grip) {
        // Feet out and onto the wall: the hull stops dead against it.
        this.clinging = true;
        this.wall.set(grip.normal.x, grip.normal.y, grip.normal.z).normalize();
        this.wallPoint.set(grip.point.x, grip.point.y, grip.point.z);
        this.clingHeight = this.body.y;
        velocity.set(0, 0, 0);
      }
    }
    r.arrived = true;
    for (const cable of [this.left, this.right]) if (cable.state === 'pulling') cable.release();
    this.pullTime = this.stall = 0;
  }

  /**
   * Starts the climb over a lip at height `ledge`, on the wall whose outward
   * normal is `face`: a pop up past it, then a step over (see `constrain`).
   */
  private mantle(ledge: number, face: THREE.Vector3, edge: THREE.Vector3, velocity: THREE.Vector3): boolean {
    const rise = ledge + RIDE + 0.4 - this.body.y;
    this.climbDir.set(-face.x, 0, -face.z);
    if (rise <= 0 || this.climbDir.lengthSq() < 1e-6) return false;
    velocity.y = Math.max(velocity.y, Math.sqrt(2 * -GRAVITY * rise));
    this.climbDir.normalize();
    this.climbLedge = ledge;
    this.climbEdge.copy(edge);
    this.climbTime = 0;
    this.clinging = false;
    this.reading.mantled = true;
    return true;
  }

  /** The wall straight ahead of `from`, along `-normal`, if the feet can reach it. */
  private wallAt(from: THREE.Vector3, normal: THREE.Vector3) {
    const hit = this.physics.castRay(
      from,
      { x: -normal.x, y: -normal.y, z: -normal.z },
      CLING_REACH,
      rayOptions,
    );
    return hit && hit.distance > 0.01 && Math.abs(hit.normal.y) < 0.75 ? hit : null;
  }

  /**
   * One step stuck to a wall. Pushing toward the wall climbs, away from it
   * goes down, sideways scuttles along it; Space kicks off. At the top it
   * climbs over; at the bottom, or past the wall's end, it lets go. Returns
   * false once it no longer clings.
   */
  private cling(
    dt: number,
    velocity: THREE.Vector3,
    raw: Vector3Snapshot,
    grounded: boolean,
    steerX: number,
    steerZ: number,
  ): boolean {
    const r = this.reading;
    const n = this.wall;
    const hit = this.wallAt(this.body, n);
    if (!hit) {
      // The wall ran out under the hull: over the top if there is one.
      const ledge = this.ledgeAt(this.wallPoint, n, n);
      this.clinging = false;
      if (ledge === null || !this.mantle(ledge, n, this.wallPoint, velocity)) return false;
      r.mode = 'climb';
      r.tension = 0.6;
      r.direction.set(this.climbDir.x, 0.8, this.climbDir.z).normalize();
      return true;
    }
    // Follow a curved or bent wall.
    const follow = 1 - Math.exp(-12 * dt);
    n.x += (hit.normal.x - n.x) * follow;
    n.y += (hit.normal.y - n.y) * follow;
    n.z += (hit.normal.z - n.z) * follow;
    n.normalize();
    this.wallPoint.set(hit.point.x, hit.point.y, hit.point.z);
    this.wallUp.copy(WORLD_UP).addScaledVector(n, -n.y).normalize();
    this.wallAcross.crossVectors(this.wallUp, n).normalize();

    if (this.jumped) {
      // Kick off: legs shove the hull out from the wall.
      velocity.copy(n).multiplyScalar(KICK_OUT);
      velocity.y += KICK_UP;
      this.clinging = false;
      r.mode = 'cling';
      r.direction.copy(n).negate();
      return true;
    }

    // Camera-relative input: toward the wall is up it.
    const level = Math.hypot(n.x, n.z) || 1;
    let up = -(steerX * n.x + steerZ * n.z) / level;
    let side = steerX * this.wallAcross.x + steerZ * this.wallAcross.z;
    const amount = Math.hypot(up, side);
    if (amount > 1) {
      up /= amount;
      side /= amount;
    }
    // The lowest the hull may hang: the whole machine on the wall, rear feet clear of the ground.
    const floor = this.physics.castRay(this.body, DOWN, CLING_LIFT + 1, rayOptions);
    const lowest = floor ? floor.point.y + CLING_LIFT : -Infinity;
    if (up > 0.1) {
      // Near the top: haul over it.
      const ledge = this.ledgeAt(this.wallPoint, n, n);
      if (ledge !== null && ledge - this.body.y < 1.2 && this.mantle(ledge, n, this.wallPoint, velocity)) {
        r.mode = 'climb';
        r.tension = 0.6;
        r.direction.set(this.climbDir.x, 0.8, this.climbDir.z).normalize();
        return true;
      }
      // A wall that ends overhead with nothing to stand on: go no higher.
      if (!this.wallAt(this.probe.copy(this.body).addScaledVector(this.wallUp, 1), n)) up = 0;
    } else if (up < -0.1 && (grounded || this.body.y < lowest + 0.2)) {
      // Down at the foot of the wall: let go and stand on the ground.
      this.clinging = false;
      return false;
    }
    if (Math.abs(side) > 0.05) {
      this.probe.copy(this.body).addScaledVector(this.wallAcross, Math.sign(side) * 1.4);
      if (!this.wallAt(this.probe, n)) side = 0;
    }

    // Hold the gap to the wall, and the height while not climbing: the feet
    // carry the weight, so no gravity.
    const gap = hit.distance;
    const hold = clamp((CLING_GAP - gap) * 8, -4, 4);
    let rise = up * CLIMB_SPEED;
    if (Math.abs(up) < 0.1) {
      this.clingHeight = Math.max(this.clingHeight, lowest);
      rise = clamp((this.clingHeight - this.body.y) * 5, -1.5, 3);
    } else this.clingHeight = this.body.y;
    this.probe
      .copy(this.wallUp)
      .multiplyScalar(rise)
      .addScaledVector(this.wallAcross, side * CLIMB_SPEED)
      .addScaledVector(n, hold);
    velocity.set(raw.x, raw.y, raw.z).lerp(this.probe, 1 - Math.exp(-14 * dt));
    velocity.y -= GRAVITY * dt;
    for (const cable of [this.left, this.right])
      if (cable.state === 'attached') cable.length = cable.anchor.distanceTo(this.body);
    r.mode = 'cling';
    r.tension = 0.5;
    r.direction.copy(n).negate();
    return true;
  }

  /** The averaged face the reeling hooks bit into, kept in `face`. */
  private faceNormal(u: THREE.Vector3): void {
    this.face.set(0, 0, 0);
    for (const cable of [this.left, this.right])
      if (cable.state === 'pulling') this.face.add(cable.normal);
    if (this.face.lengthSq() < 1e-6) this.face.copy(u).negate();
    this.face.normalize();
  }

  /** The height of a walkable top within reach of the anchor, if there is one. */
  private ledgeAt(anchor: THREE.Vector3, face: THREE.Vector3, u: THREE.Vector3): number | null {
    if (face.y > 0.7) return anchor.y;
    if (face.y < -0.3) return null;
    this.toward.set(-face.x, 0, -face.z);
    if (this.toward.lengthSq() < 1e-4) this.toward.set(u.x, 0, u.z);
    if (this.toward.lengthSq() < 1e-4) return null;
    this.toward.normalize();
    const from = {
      x: anchor.x + this.toward.x * 1.3,
      y: anchor.y + 3.4,
      z: anchor.z + this.toward.z * 1.3,
    };
    const top = this.physics.castRay(from, DOWN, 4.6, rayOptions);
    if (!top || top.distance < 0.01 || top.normal.y < 0.7) return null;
    return top.point.y > anchor.y - 0.4 ? top.point.y : null;
  }

  /** Draws both pods, hooks and cables on the hull that is showing. */
  render(rig: GrappleMountRig, dt: number): void {
    this.left.render(rig, dt);
    this.right.render(rig, dt);
  }

  reset(): void {
    this.left.reset();
    this.right.reset();
    this.pullTime = this.stall = 0;
    this.climbLedge = null;
    this.clinging = false;
    this.reading.mode = 'none';
  }

  dispose(): void {
    this.left.dispose();
    this.right.dispose();
  }
}
