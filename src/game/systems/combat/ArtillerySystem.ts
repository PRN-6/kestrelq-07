import { MechEffects } from '@/game/systems/animation/MechEffects';
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { PLAYER_MECH_CATALOG, type PlayerWeaponSpec } from '@/game/entities/mech/PlayerMechCatalog';
import { hitSurface } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld, RaycastHit } from '@/game/physics/PhysicsWorld';
import { BulletStream } from '@/game/systems/combat/Minigun';

export interface ArtilleryImpactEvent {
  readonly pilot?: number;
  readonly point: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly hitDynamic: boolean;
  /** Physics body that stopped the shell, if it struck one. */
  readonly bodyHandle: number | null;
  /** Unit vector the shell was travelling along. */
  readonly direction: THREE.Vector3;
  readonly directDamage?: number;
  readonly splashDamage?: number;
  readonly splashRadiusMeters?: number;
}

interface ActiveShell {
  readonly blocked: RaycastHit | null;
  readonly pilot?: number;
  readonly mesh: THREE.Mesh;
  readonly prevPos: THREE.Vector3;
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
  readonly gravityScale: number;
  readonly muzzleSpeedMps: number;
  readonly blastRadiusMeters: number;
  readonly blastImpulse: number;
  readonly directDamage: number;
  readonly splashDamage: number;
  readonly splashRadiusMeters: number;
  age: number;
  /** Metres flown since the last vapour ring. */
  sinceRing: number;
}

const DEFAULT_WEAPON = PLAYER_MECH_CATALOG.q07.weapon;

const MAX_SHELL_LIFETIME_SEC = 3.2;
const BLAST_RADIUS_METERS = 7.2;
const MAX_BLAST_IMPULSE = 3600;
/** The shell drags hoops of vapour behind it while it outruns its own sound. */
const VAPOUR_RANGE_METERS = 95;
const VAPOUR_SPACING_METERS = 11;
const tempNextPos = new THREE.Vector3();
const tempSegment = new THREE.Vector3();
const tempFwd = new THREE.Vector3(0, 0, -1);
const tempDir = new THREE.Vector3();
const tempQuat = new THREE.Quaternion();

/**
 * Manages smoothbore artillery projectile physics (continuous swept Rapier raycasts),
 * barrel muzzle flash bursts, and radial explosion impulse/shockwave effects.
 */
export class ArtillerySystem {
  onLocalShot?: (origin: THREE.Vector3, direction: THREE.Vector3, velocity: THREE.Vector3) => void;
  /** A real shot by any pilot, including one received by the co-op host. */
  onShot?: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onImpact?: (event: ArtilleryImpactEvent) => void;

  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly physicsWorld: PhysicsWorld;
  private excludeBody?: RAPIER.RigidBody;

  private readonly shells: ActiveShell[] = [];
  readonly effects: MechEffects;
  /** Rounds of every minigun, in the air next to the shells. */
  readonly bullets: BulletStream;
  private readonly shellGeo = new THREE.CylinderGeometry(0.06, 0.08, 1.35, 8);
  private readonly shellMat = new THREE.MeshBasicMaterial({ color: '#ffdf88' });
  private readonly streakGeo = new THREE.ConeGeometry(0.119, 4.3, 8);
  private readonly streakMat = new THREE.MeshBasicMaterial({
    color: 0xffaf39,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0.79,
    toneMapped: false,
  });

  private readonly coloredMaterials = new Map<
    string,
    { shell: THREE.MeshBasicMaterial; streak: THREE.MeshBasicMaterial }
  >();

  private cooldownSec = DEFAULT_WEAPON.cooldownSec;
  private cooldownRemainingSec = 0;
  private shotsFiredCount = 0;
  private spreadIndex = 0;
  private disposed = false;

  setWeaponSpec(spec: PlayerWeaponSpec): void {
    this.cooldownSec = spec.cooldownSec;
  }

  constructor(
    scene: THREE.Scene,
    physicsWorld: PhysicsWorld,
    excludeBody?: RAPIER.RigidBody,
    groundAt?: (x: number, z: number) => number,
  ) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.excludeBody = excludeBody;
    this.group.name = 'ArtilleryBallisticsAndVFX';
    this.effects = new MechEffects(this.group, undefined, groundAt);
    this.bullets = new BulletStream(this.group, physicsWorld, this.effects);
    this.shellGeo.rotateX(Math.PI * 0.5);
    this.streakGeo.rotateX(Math.PI * 0.5);
    this.scene.add(this.group);
  }

  get cooldownRatio(): number {
    return 1 - Math.max(0, Math.min(1, this.cooldownRemainingSec / this.cooldownSec));
  }

  get isReady(): boolean {
    return this.cooldownRemainingSec <= 0;
  }

  get totalShotsFired(): number {
    return this.shotsFiredCount;
  }

  get activeShellsCount(): number {
    return this.shells.length;
  }

  setExcludeBody(body?: RAPIER.RigidBody): void {
    this.excludeBody = body;
  }

  fire(
    muzzleWorldPos: THREE.Vector3,
    barrelWorldDir: THREE.Vector3,
    carrierVelocity?: { x: number; y: number; z: number },
    pilot?: number,
    spec: PlayerWeaponSpec = DEFAULT_WEAPON,
    bypassCooldown = false,
  ): boolean {
    if (
      this.disposed ||
      (pilot === undefined && !bypassCooldown && this.cooldownRemainingSec > 0)
    ) {
      return false;
    }

    const count = Math.max(1, spec.pelletCount);
    let baseDir = barrelWorldDir.clone().normalize();
    if (pilot === undefined) {
      if (!bypassCooldown) {
        this.cooldownSec = spec.cooldownSec;
        this.cooldownRemainingSec = spec.cooldownSec;
        this.shotsFiredCount += 1;
      }
      // Resolve each single projectile's spread once on the firing client.
      // Peers receive that direction, including each follow-up in a burst.
      if (count === 1 && spec.spreadRad > 0) {
        baseDir = this.pelletDirection(baseDir, this.spreadIndex++, count, spec.spreadRad);
      }
      this.onLocalShot?.(
        muzzleWorldPos,
        baseDir,
        new THREE.Vector3().copy(carrierVelocity ?? { x: 0, y: 0, z: 0 }),
      );
    }

    this.onShot?.(muzzleWorldPos, baseDir);
    const { shellMat, streakMat } = this.materialsForColor(spec.shellColor);

    for (let p = 0; p < count; p += 1) {
      const dir = count === 1 ? baseDir : this.pelletDirection(baseDir, p, count, spec.spreadRad);
      const spawnPos = muzzleWorldPos.clone().addScaledVector(dir, 0.15);

      const mesh = new THREE.Mesh(this.shellGeo, shellMat);
      const streak = new THREE.Mesh(this.streakGeo, streakMat);
      streak.position.z = 2.18;
      mesh.add(streak);
      mesh.scale.setScalar(spec.shellScale);
      mesh.position.copy(spawnPos);
      mesh.quaternion.setFromUnitVectors(tempFwd, dir);
      this.group.add(mesh);

      const vel = dir.clone().multiplyScalar(spec.muzzleSpeedMps);
      if (carrierVelocity) {
        vel.x += carrierVelocity.x * 0.25;
        vel.z += carrierVelocity.z * 0.25;
      }

      this.shells.push({
        blocked: this.physicsWorld.muzzleBlock(spawnPos, pilot),
        pilot,
        mesh,
        prevPos: spawnPos.clone(),
        pos: spawnPos.clone(),
        vel,
        gravityScale: spec.gravityScale,
        muzzleSpeedMps: spec.muzzleSpeedMps,
        blastRadiusMeters: spec.blastRadiusMeters,
        blastImpulse: spec.blastImpulse,
        directDamage: spec.directDamage,
        splashDamage: spec.splashDamage,
        splashRadiusMeters: spec.splashRadiusMeters,
        age: 0,
        sinceRing: 0,
      });
    }

    this.effects.burst(muzzleWorldPos, baseDir);
    return true;
  }

  private pelletDirection(
    dir: THREE.Vector3,
    index: number,
    count: number,
    spreadRad: number,
  ): THREE.Vector3 {
    if (spreadRad <= 0) return dir;
    const axis = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const right = new THREE.Vector3().crossVectors(dir, axis).normalize();
    const up = new THREE.Vector3().crossVectors(right, dir).normalize();
    const theta = count === 1 ? index * 2.39996 : (index / count) * Math.PI * 2 + 0.4;
    const radius = count === 1 ? spreadRad * 0.5 : spreadRad;
    return dir
      .clone()
      .addScaledVector(right, Math.cos(theta) * radius)
      .addScaledVector(up, Math.sin(theta) * radius)
      .normalize();
  }

  private materialsForColor(hex: string): {
    shellMat: THREE.MeshBasicMaterial;
    streakMat: THREE.MeshBasicMaterial;
  } {
    if (hex === DEFAULT_WEAPON.shellColor) {
      return { shellMat: this.shellMat, streakMat: this.streakMat };
    }
    let cached = this.coloredMaterials.get(hex);
    if (!cached) {
      cached = {
        shell: new THREE.MeshBasicMaterial({ color: hex }),
        streak: new THREE.MeshBasicMaterial({
          color: hex,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0.79,
          toneMapped: false,
        }),
      };
      this.coloredMaterials.set(hex, cached);
    }
    return { shellMat: cached.shell, streakMat: cached.streak };
  }

  fixedUpdate(fixedDt: number, reloadRate = 1): void {
    if (this.disposed) {
      return;
    }

    if (this.cooldownRemainingSec > 0) {
      this.cooldownRemainingSec = Math.max(0, this.cooldownRemainingSec - fixedDt * reloadRate);
    }

    this.bullets.fixedUpdate(fixedDt);
    const gravityY = ENGINE_CONFIG.gravity.y;

    for (let i = this.shells.length - 1; i >= 0; i -= 1) {
      const shell = this.shells[i]!;
      shell.age += fixedDt;
      shell.prevPos.copy(shell.pos);

      shell.vel.y += gravityY * shell.gravityScale * fixedDt;
      tempNextPos.copy(shell.pos).addScaledVector(shell.vel, fixedDt);

      tempSegment.subVectors(tempNextPos, shell.prevPos);
      const segLen = tempSegment.length();

      if (segLen > 1e-5) {
        const hitDir = tempSegment.clone().divideScalar(segLen);
        const hit =
          shell.blocked ??
          this.physicsWorld.castRay(
            { x: shell.prevPos.x, y: shell.prevPos.y, z: shell.prevPos.z },
            { x: hitDir.x, y: hitDir.y, z: hitDir.z },
            segLen,
            this.physicsWorld.projectileFilter(shell.pilot, this.excludeBody),
          );

        if (hit) {
          const hitPoint = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
          const hitNormal = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z).normalize();
          const hitDynamic = this.applyBlastImpulse(
            hitPoint,
            shell.blastRadiusMeters,
            shell.blastImpulse,
          );
          this.effects.impact(hitPoint, hitNormal, 1, hitSurface(hit.collider));
          this.onImpact?.({
            pilot: shell.pilot,
            point: hitPoint,
            normal: hitNormal,
            hitDynamic,
            bodyHandle: hit.collider.parent()?.handle ?? null,
            direction: hitDir,
            directDamage: shell.directDamage,
            splashDamage: shell.splashDamage,
            splashRadiusMeters: shell.splashRadiusMeters,
          });
          this.removeShellAt(i);
          continue;
        }
      }

      shell.sinceRing += segLen;
      const flown = shell.age * shell.muzzleSpeedMps;
      if (shell.sinceRing > VAPOUR_SPACING_METERS && flown < VAPOUR_RANGE_METERS) {
        shell.sinceRing = 0;
        const fade = 1 - flown / VAPOUR_RANGE_METERS;
        tempDir.copy(shell.vel).normalize();
        this.effects.shocks.ring(tempNextPos, tempDir, 0.7 + fade * 0.8, 0.4, 0.22 + fade * 0.3);
      }
      shell.pos.copy(tempNextPos);
      if (shell.age >= MAX_SHELL_LIFETIME_SEC || shell.pos.y < -30) {
        this.removeShellAt(i);
      }
    }
  }

  update(dt: number, interpolationAlpha: number): void {
    if (this.disposed) {
      return;
    }

    // Interpolate visible shells cleanly between fixed physics segments
    for (const shell of this.shells) {
      shell.mesh.position.lerpVectors(shell.prevPos, shell.pos, interpolationAlpha);
      if (shell.vel.lengthSq() > 1) {
        tempDir.copy(shell.vel).normalize();
        tempQuat.setFromUnitVectors(tempFwd, tempDir);
        shell.mesh.quaternion.copy(tempQuat);
      }
    }

    this.bullets.update(interpolationAlpha);
    this.effects.update(dt);
  }

  reset(): void {
    while (this.shells.length > 0) {
      this.removeShellAt(this.shells.length - 1);
    }
    this.bullets.reset();
    this.effects.reset();
    this.spreadIndex = 0;
    this.cooldownRemainingSec = 0;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.reset();
    this.disposed = true;
    this.bullets.dispose();
    this.group.removeFromParent();
    this.shellGeo.dispose();
    this.shellMat.dispose();
    this.streakGeo.dispose();
    this.streakMat.dispose();
    for (const pair of this.coloredMaterials.values()) {
      pair.shell.dispose();
      pair.streak.dispose();
    }
    this.coloredMaterials.clear();
    this.effects.dispose();
  }

  private removeShellAt(index: number): void {
    const shell = this.shells[index]!;
    shell.mesh.removeFromParent();
    this.shells.splice(index, 1);
  }

  private applyBlastImpulse(
    center: THREE.Vector3,
    blastRadiusMeters = BLAST_RADIUS_METERS,
    maxImpulse = MAX_BLAST_IMPULSE,
  ): boolean {
    let hitDynamic = false;
    const excludedHandle = this.excludeBody?.handle;
    this.physicsWorld.world.bodies.forEach((body) => {
      if (!body.isDynamic() || body.handle === excludedHandle) {
        return;
      }
      const p = body.translation();
      const dx = p.x - center.x;
      const dy = p.y - center.y;
      const dz = p.z - center.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > blastRadiusMeters) {
        return;
      }

      const falloff = 1 - dist / blastRadiusMeters;
      const horiz = Math.max(0.25, Math.hypot(dx, dz));
      const strength = maxImpulse * falloff * falloff;
      body.applyImpulse(
        {
          x: (dx / horiz) * strength,
          y: strength * 0.68,
          z: (dz / horiz) * strength,
        },
        true,
      );
      body.applyTorqueImpulse(
        {
          x: (dz / horiz) * strength * 0.25,
          y: 0,
          z: (-dx / horiz) * strength * 0.25,
        },
        true,
      );
      hitDynamic = true;
    });
    return hitDynamic;
  }
}
