import RAPIER from '@dimforge/rapier3d-compat';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { Vector3Snapshot } from '@/types/engine';

export interface RaycastHit {
  readonly collider: RAPIER.Collider;
  readonly distance: number;
  readonly point: Vector3Snapshot;
  readonly normal: Vector3Snapshot;
}

export interface BoxBodyOptions {
  readonly position: Vector3Snapshot;
  readonly halfExtents: Vector3Snapshot;
  readonly dynamic: boolean;
  readonly mass?: number;
  readonly friction?: number;
  readonly restitution?: number;
  readonly collisionGroups?: number;
  readonly linearDamping?: number;
  readonly angularDamping?: number;
}

export interface CreatedPhysicsBody {
  readonly rigidBody: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
}

let rapierInitPromise: Promise<void> | null = null;

export class PhysicsWorld {
  readonly world: RAPIER.World;
  private disposed = false;

  private constructor(gravity: Vector3Snapshot) {
    this.world = new RAPIER.World(gravity);
    this.world.timestep = ENGINE_CONFIG.fixedTimeStepSeconds;
  }

  static async initRapier(): Promise<void> {
    if (!rapierInitPromise) {
      rapierInitPromise = RAPIER.init();
    }
    await rapierInitPromise;
  }

  static async create(gravity: Vector3Snapshot = ENGINE_CONFIG.gravity): Promise<PhysicsWorld> {
    await PhysicsWorld.initRapier();
    return new PhysicsWorld(gravity);
  }

  get bodyCount(): number {
    if (this.disposed) {
      return 0;
    }
    return this.world.bodies.len();
  }

  get colliderCount(): number {
    if (this.disposed) {
      return 0;
    }
    return this.world.colliders.len();
  }

  step(fixedDeltaSeconds: number): void {
    if (this.disposed) {
      return;
    }
    this.world.timestep = fixedDeltaSeconds;
    this.world.step();
  }

  createStaticGround(
    halfWidth: number,
    halfDepth: number,
    thickness = 1.0,
    yTopSurface = 0,
  ): CreatedPhysicsBody {
    this.assertActive();
    const halfThickness = thickness * 0.5;
    const rigidBodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(
      0,
      yTopSurface - halfThickness,
      0,
    );
    const rigidBody = this.world.createRigidBody(rigidBodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.cuboid(halfWidth, halfThickness, halfDepth)
      .setFriction(0.85)
      .setRestitution(0.05)
      .setCollisionGroups(COLLISION_GROUPS.TERRAIN);

    const collider = this.world.createCollider(colliderDesc, rigidBody);
    return { rigidBody, collider };
  }

  createBoxBody(options: BoxBodyOptions): CreatedPhysicsBody {
    this.assertActive();
    const bodyDesc = (
      options.dynamic ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed()
    ).setTranslation(options.position.x, options.position.y, options.position.z);

    if (options.dynamic) {
      if (options.linearDamping !== undefined) {
        bodyDesc.setLinearDamping(options.linearDamping);
      }
      if (options.angularDamping !== undefined) {
        bodyDesc.setAngularDamping(options.angularDamping);
      }
    }

    const rigidBody = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(
      options.halfExtents.x,
      options.halfExtents.y,
      options.halfExtents.z,
    )
      .setFriction(options.friction ?? 0.65)
      .setRestitution(options.restitution ?? 0.1)
      .setCollisionGroups(
        options.collisionGroups ??
          (options.dynamic ? COLLISION_GROUPS.DYNAMIC_PROP : COLLISION_GROUPS.ENVIRONMENT),
      );

    if (options.dynamic && options.mass !== undefined) {
      colliderDesc.setMass(options.mass);
    }

    const collider = this.world.createCollider(colliderDesc, rigidBody);
    return { rigidBody, collider };
  }

  createMechHullBody(
    position: Vector3Snapshot,
    halfHeight: number,
    radius: number,
    mass = 1200,
  ): CreatedPhysicsBody {
    this.assertActive();
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .lockRotations()
      .setLinearDamping(0.25)
      .setCcdEnabled(true);

    const rigidBody = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.capsule(halfHeight, radius)
      .setMass(mass)
      .setFriction(0.15)
      .setRestitution(0.0)
      .setCollisionGroups(COLLISION_GROUPS.MECH_BODY);

    const collider = this.world.createCollider(colliderDesc, rigidBody);
    return { rigidBody, collider };
  }

  /**
   * Compound dynamic chassis hull with bottom ground clearance (~0.70m at rest)
   * so 4-leg suspension raycasts carry vertical weight and climb steps cleanly while
   * upper/lower hull colliders engage barriers and dynamic physics crates.
   */
  createQuadrupedChassisBody(position: Vector3Snapshot): CreatedPhysicsBody {
    this.assertActive();
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .lockRotations()
      .setLinearDamping(0.18)
      .setCcdEnabled(true);

    const rigidBody = this.world.createRigidBody(bodyDesc);

    const lowerHullDesc = RAPIER.ColliderDesc.cylinder(0.42, 1.36)
      .setTranslation(0, -0.22, 0)
      .setMass(1600)
      .setFriction(0.08)
      .setRestitution(0.0)
      .setCollisionGroups(COLLISION_GROUPS.MECH_BODY);
    const lowerCollider = this.world.createCollider(lowerHullDesc, rigidBody);

    const upperHullDesc = RAPIER.ColliderDesc.roundCuboid(0.84, 0.44, 1.32, 0.12)
      .setTranslation(0, 0.56, 0)
      .setMass(800)
      .setFriction(0.15)
      .setRestitution(0.0)
      .setCollisionGroups(COLLISION_GROUPS.MECH_BODY);
    this.world.createCollider(upperHullDesc, rigidBody);

    return { rigidBody, collider: lowerCollider };
  }

  createTideHullBody(
    position: Vector3Snapshot,
    halfHeight: number,
    radius: number,
    mass: number,
    turret?: readonly [centreY: number, halfHeight: number, radius: number],
  ): CreatedPhysicsBody & { readonly turretCollider?: RAPIER.Collider } {
    this.assertActive();
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .lockRotations()
      .setLinearDamping(0.25)
      .setCcdEnabled(true);

    const rigidBody = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cylinder(halfHeight, radius)
      .setTranslation(0, 0.08, 0)
      .setMass(mass)
      .setFriction(0.15)
      .setRestitution(0.0)
      .setCollisionGroups(COLLISION_GROUPS.ENEMY_BODY);

    const collider = this.world.createCollider(colliderDesc, rigidBody);
    if (!turret) return { rigidBody, collider };
    // Massless: it only has to stop shells aimed above the hull line.
    const turretCollider = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(turret[1], turret[2])
        .setTranslation(0, turret[0], 0)
        .setMass(0)
        .setFriction(0.15)
        .setCollisionGroups(COLLISION_GROUPS.ENEMY_BODY),
      rigidBody,
    );
    return { rigidBody, collider, turretCollider };
  }

  /** Only a duel makes both pilots valid projectile targets. */
  duelBodies?: { local: RAPIER.RigidBody; opponent: RAPIER.RigidBody };

  projectileFilter(pilot?: number, fallback?: RAPIER.RigidBody) {
    const pair = this.duelBodies;
    return {
      filterGroups: pair
        ? COLLISION_GROUPS.HOSTILE_RAY_FILTER
        : COLLISION_GROUPS.PROJECTILE_RAY_FILTER,
      excludeRigidBody: pair ? (pilot === undefined ? pair.local : pair.opponent) : fallback,
    };
  }

  /** A barrel pushed through cover must still strike the near face of the wall. */
  muzzleBlock(muzzle: Vector3Snapshot, pilot?: number): RaycastHit | null {
    if (!this.duelBodies) return null;
    const options = this.projectileFilter(pilot);
    const from = options.excludeRigidBody!.translation();
    const x = muzzle.x - from.x,
      y = muzzle.y - from.y,
      z = muzzle.z - from.z;
    const length = Math.hypot(x, y, z);
    if (length < 0.001) return null;
    return this.castRay(from, { x: x / length, y: y / length, z: z / length }, length, options);
  }

  castRay(
    origin: Vector3Snapshot,
    direction: Vector3Snapshot,
    maxDistance: number,
    options?: {
      solid?: boolean;
      filterGroups?: number;
      excludeRigidBody?: RAPIER.RigidBody;
      excludeCollider?: RAPIER.Collider;
    },
  ): RaycastHit | null {
    if (this.disposed) {
      return null;
    }

    const cast = (from: Vector3Snapshot) =>
      this.world.castRayAndGetNormal(
        new RAPIER.Ray(from, direction),
        maxDistance,
        options?.solid ?? true,
        undefined,
        options?.filterGroups,
        options?.excludeCollider,
        options?.excludeRigidBody,
      );
    let hit = cast(origin);
    // A vertical probe just below a heightfield grid line can round into the
    // next cell in Rapier. Retry a tenth of a millimetre inside that cell.
    if (
      !hit &&
      options?.filterGroups === COLLISION_GROUPS.GROUND_RAY_FILTER &&
      direction.y < 0 &&
      direction.x === 0 &&
      direction.z === 0
    ) {
      hit = cast({ x: origin.x + 0.0001, y: origin.y, z: origin.z + 0.0001 });
    }

    if (!hit) {
      return null;
    }

    const distance = hit.timeOfImpact;
    return {
      collider: hit.collider,
      distance,
      point: {
        x: origin.x + direction.x * distance,
        y: origin.y + direction.y * distance,
        z: origin.z + direction.z * distance,
      },
      normal: {
        x: hit.normal.x,
        y: hit.normal.y,
        z: hit.normal.z,
      },
    };
  }

  removeRigidBody(rigidBody: RAPIER.RigidBody): void {
    if (this.disposed) {
      return;
    }
    if (this.world.bodies.contains(rigidBody.handle)) {
      this.world.removeRigidBody(rigidBody);
    }
  }

  debugRender(): RAPIER.DebugRenderBuffers | null {
    if (this.disposed) {
      return null;
    }
    return this.world.debugRender();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.world.free();
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error('PhysicsWorld has been disposed.');
    }
  }
}
