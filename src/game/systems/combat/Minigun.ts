import * as THREE from 'three';
import { CollisionLayer, hitSurface, type HitSurface } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld, RaycastHit } from '@/game/physics/PhysicsWorld';
import type { MechEffects } from '@/game/systems/animation/MechEffects';
import type { MinigunAim } from '@/game/entities/mech/MinigunRig';
import { clamp } from '@/utils/math';

export const ROUNDS_PER_SECOND = 24;
const MUZZLE_SPEED = 480;
const ROUND_LIFE = 0.62;
const SPIN_UP_SECONDS = 0.38;
const SPIN_DOWN_SECONDS = 0.95;
/** Seconds of continuous fire until the barrels seize. */
const FIRE_UNTIL_HOT = 5.2;
const COOL_SECONDS = 3.1;
const COOL_DELAY = 0.35;
const RESTART_HEAT = 0.3;
const MAX_ROUNDS = 80;
const TRACER_METRES = 7;
const PROP_PUSH = 16;

export interface BulletImpact {
  /** Seat of the teammate who fired, or undefined for our own gun. */
  readonly pilot?: number;
  readonly point: THREE.Vector3;
  readonly direction: THREE.Vector3;
  readonly surface: HitSurface;
  readonly bodyHandle: number | null;
}

/** Barrel speed and heat of one minigun. Decides when the next round leaves. */
export class MinigunDrive {
  /** 0 at rest, 1 fast enough to fire. */
  spin = 0;
  /** 0 cold, 1 seized. */
  heat = 0;
  overheated = false;
  firing = false;
  roundsFired = 0;
  onOverheat?: () => void;
  private due = 0;
  private sinceShot = 9;

  /** Estimated shots left in a continuous burst, including the partial round in progress. */
  get burstRemaining(): number {
    return this.remainingRounds(1);
  }

  remainingRounds(heatRateScale = 1): number {
    if (this.overheated) return 0;
    const capacity = FIRE_UNTIL_HOT / Math.max(0.25, heatRateScale);
    return Math.floor((1 - this.heat) * capacity * ROUNDS_PER_SECOND + this.due + 1e-6);
  }

  /** Returns how many rounds go off in this step. */
  step(dt: number, trigger: boolean, heatRateScale = 1): number {
    const pull = trigger && !this.overheated;
    this.spin = clamp(this.spin + (pull ? dt / SPIN_UP_SECONDS : -dt / SPIN_DOWN_SECONDS), 0, 1);
    this.sinceShot += dt;
    this.firing = pull && this.spin >= 1;
    let rounds = 0;
    if (this.firing) {
      this.due += dt * ROUNDS_PER_SECOND;
      rounds = Math.floor(this.due + 1e-6);
      this.due -= rounds;
      this.sinceShot = 0;
      this.heat = Math.min(1, this.heat + (dt * heatRateScale) / FIRE_UNTIL_HOT);
      if (this.heat >= 1) {
        this.overheated = true;
        this.firing = false;
        this.onOverheat?.();
      }
    } else {
      this.due = 0;
      if (this.sinceShot > COOL_DELAY) this.heat = Math.max(0, this.heat - dt / COOL_SECONDS);
      if (this.overheated && this.heat <= RESTART_HEAT) this.overheated = false;
    }
    this.roundsFired += rounds;
    return rounds;
  }

  reset(): void {
    this.spin = this.heat = this.due = this.roundsFired = 0;
    this.sinceShot = 9;
    this.overheated = this.firing = false;
  }
}

interface Round {
  blocked: RaycastHit | null;
  readonly pilot?: number;
  readonly from: THREE.Vector3;
  readonly at: THREE.Vector3;
  readonly direction: THREE.Vector3;
  age: number;
  flown: number;
}

/** Every bullet in the air, from all miniguns. Each step sweeps its whole path. */
export class BulletStream {
  onImpact?: (impact: BulletImpact) => void;
  readonly tracers: THREE.InstancedMesh;
  private readonly rounds: Round[] = [];
  private readonly spare: Round[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly turn = new THREE.Quaternion();
  private readonly middle = new THREE.Vector3();
  private readonly stretch = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 0, 1);

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly physics: PhysicsWorld,
    private readonly effects: MechEffects,
  ) {
    this.tracers = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.012, 0.034, 1, 6, 1).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.4, 1.7, 0.5),
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        toneMapped: false,
      }),
      MAX_ROUNDS,
    );
    this.tracers.name = 'Minigun tracers';
    this.tracers.frustumCulled = false;
    this.tracers.count = 0;
    this.tracers.visible = false;
    parent.add(this.tracers);
  }

  get inFlight(): number {
    return this.rounds.length;
  }

  /** Sends one round down the barrels, with the flash and casing that go with it. */
  fire({ muzzle, direction, right }: MinigunAim, beat: number, spread: number, pilot?: number) {
    this.aim
      .copy(direction)
      .addScaledVector(right, (Math.random() - 0.5) * spread)
      .setY(this.aim.y + (Math.random() - 0.5) * spread)
      .normalize();
    this.effects.rapidShot(muzzle, direction, beat, right);
    if (this.rounds.length >= MAX_ROUNDS) return;
    const round = this.spare.pop() ?? {
      from: new THREE.Vector3(),
      at: new THREE.Vector3(),
      direction: new THREE.Vector3(),
      age: 0,
      flown: 0,
      blocked: null,
    };
    Object.assign(round, { pilot, age: 0, flown: 0 });
    round.blocked = this.physics.muzzleBlock(muzzle, pilot);
    round.from.copy(muzzle);
    round.at.copy(muzzle);
    round.direction.copy(this.aim);
    this.rounds.push(round);
  }

  fixedUpdate(dt: number): void {
    const reach = MUZZLE_SPEED * dt;
    for (let i = this.rounds.length - 1; i >= 0; i--) {
      const round = this.rounds[i]!;
      round.age += dt;
      const hit =
        round.blocked ??
        this.physics.castRay(
          round.at,
          round.direction,
          reach,
          this.physics.projectileFilter(round.pilot),
        );
      if (hit) {
        const point = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
        const normal = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
        const surface = hitSurface(hit.collider);
        const body = hit.collider.parent();
        this.effects.bulletHit(point, normal, surface);
        if (body && hit.collider.collisionGroups() >>> 16 === CollisionLayer.DYNAMIC_PROP) {
          const { x, y, z } = round.direction;
          body.applyImpulseAtPoint(
            { x: x * PROP_PUSH, y: y * PROP_PUSH, z: z * PROP_PUSH },
            point,
            true,
          );
        }
        this.onImpact?.({
          pilot: round.pilot,
          point,
          direction: round.direction.clone(),
          surface,
          bodyHandle: body?.handle ?? null,
        });
      }
      if (hit || round.age > ROUND_LIFE) {
        this.rounds.splice(i, 1);
        this.spare.push(round);
        continue;
      }
      round.from.copy(round.at);
      round.at.addScaledVector(round.direction, reach);
      round.flown += reach;
    }
  }

  update(alpha: number): void {
    const { tracers, rounds } = this;
    rounds.forEach((round, i) => {
      // Measured from the drawn position, so no streak ever reaches back past the muzzle.
      const flown = round.flown - round.at.distanceTo(round.from) * (1 - alpha);
      const length = Math.min(TRACER_METRES, Math.max(0.2, flown));
      this.middle
        .lerpVectors(round.from, round.at, alpha)
        .addScaledVector(round.direction, -length / 2);
      this.turn.setFromUnitVectors(this.up, round.direction);
      tracers.setMatrixAt(
        i,
        this.matrix.compose(this.middle, this.turn, this.stretch.set(1, 1, length)),
      );
    });
    tracers.count = rounds.length;
    tracers.visible = rounds.length > 0;
    if (tracers.visible) tracers.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    this.spare.push(...this.rounds.splice(0));
    this.tracers.count = 0;
    this.tracers.visible = false;
  }

  dispose(): void {
    this.parent.remove(this.tracers);
    this.tracers.geometry.dispose();
    (this.tracers.material as THREE.Material).dispose();
    this.tracers.dispose();
  }
}

/** How far the bullets wander, as a share of their range. Long bursts open up. */
export const spreadFor = (heat: number, aiming: boolean) =>
  (aiming ? 0.006 : 0.012) + heat * (aiming ? 0.006 : 0.014);
