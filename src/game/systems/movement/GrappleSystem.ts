import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { GrappleState, Vector3Snapshot } from '@/types/engine';
import { disposeObject3D } from '@/utils/dispose';
import { clamp } from '@/utils/math';

const MAX_RANGE = 120;
const ARRIVAL = 2.4;
const SEGMENTS = 12;
const UP = new THREE.Vector3(0, 1, 0);
const rayOptions = { filterGroups: COLLISION_GROUPS.GROUND_RAY_FILTER };

class GrappleCable {
  readonly group = new THREE.Group();
  readonly anchor = new THREE.Vector3();
  readonly mount = new THREE.Vector3();
  private readonly mountLocal: THREE.Vector3;
  private readonly localHit = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly direction = new THREE.Vector3();
  readonly tip = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly segment = new THREE.Object3D();
  private readonly wire = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.028, 0.028, 1, 6),
    new THREE.MeshStandardMaterial({ color: 0xb0b8b9, metalness: 0.48, roughness: 0.45 }),
    SEGMENTS,
  );
  private readonly hook = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.12, 0.32, 8),
    new THREE.MeshBasicMaterial({ color: 0xffb646 }),
  );
  private collider: RAPIER.Collider | null = null;
  private flightTime = 0;
  private age = 0;
  private armed = false;
  state: GrappleState = 'ready';

  constructor(
    side: -1 | 1,
    private readonly physics: PhysicsWorld,
  ) {
    this.mountLocal = new THREE.Vector3(side * 0.94, 0.2, -0.64);
    this.group.name = side < 0 ? 'Grapple_Left' : 'Grapple_Right';
    this.wire.frustumCulled = false;
    this.group.add(this.wire, this.hook);
    this.group.visible = false;
  }

  release(): void {
    this.state = 'ready';
    this.armed = false;
    this.collider = null;
    this.group.visible = false;
  }

  toggle(chassis: THREE.Object3D, eye: THREE.Vector3, aim: THREE.Vector3): void {
    if (this.state !== 'ready' && this.state !== 'miss') {
      this.release();
      return;
    }

    chassis.localToWorld(this.mount.copy(this.mountLocal));
    // Pick through the reticle, then check the actual cable path from this
    // shoulder. A camera peeking around a corner cannot pull through the wall.
    const sight = this.physics.castRay(
      eye,
      aim,
      MAX_RANGE + eye.distanceTo(this.mount),
      rayOptions,
    );
    if (sight) this.anchor.copy(sight.point);
    else this.anchor.copy(eye).addScaledVector(aim, MAX_RANGE);
    this.direction.subVectors(this.anchor, this.mount).normalize();
    const distance = Math.min(MAX_RANGE, this.anchor.distanceTo(this.mount) + 0.05);
    const hit = this.physics.castRay(this.mount, this.direction, distance, rayOptions);
    this.release();
    this.age = 0;
    if (hit && hit.distance > ARRIVAL) {
      this.anchor.copy(hit.point);
      this.collider = hit.collider;
      // Store the point in collider space so it follows moving cargo.
      this.localHit
        .subVectors(this.anchor, hit.collider.translation())
        .applyQuaternion(this.rotation.copy(hit.collider.rotation()).invert());
      this.state = 'flying';
    } else {
      this.anchor.copy(this.mount).addScaledVector(this.direction, Math.min(32, distance));
      this.state = 'miss';
    }
    this.flightTime = clamp(this.anchor.distanceTo(this.mount) / 210, 0.08, 0.55);
  }

  step(dt: number, body: THREE.Vector3, grounded: boolean, jumped: boolean): void {
    if (this.state === 'ready') return;
    this.age += dt;
    if (this.state === 'miss') {
      if (this.age >= 0.36) this.release();
      return;
    }
    if (!this.collider?.isValid() || (this.armed && grounded)) return this.release();
    this.anchor
      .copy(this.localHit)
      .applyQuaternion(this.rotation.copy(this.collider.rotation()))
      .add(this.collider.translation());
    const distance = this.direction.subVectors(this.anchor, body).length();
    if (distance < ARRIVAL || distance > MAX_RANGE + 4) return this.release();

    // Keep the jump request even if the hook is still travelling.
    if (jumped) this.armed = true;
    if (this.age < this.flightTime) return;
    this.state = this.armed ? 'pulling' : 'attached';
  }

  render(chassis: THREE.Object3D, remoteTip?: THREE.Vector3Tuple): void {
    if (this.state === 'ready') return;
    this.group.visible = true;
    chassis.localToWorld(this.mount.copy(this.mountLocal));
    const progress =
      this.state === 'miss'
        ? Math.sin((Math.PI * this.age) / 0.36)
        : Math.min(1, this.age / this.flightTime);
    if (remoteTip) this.tip.fromArray(remoteTip);
    else this.tip.lerpVectors(this.mount, this.anchor, progress);
    const length = this.tip.distanceTo(this.mount);
    const sag = this.state === 'attached' ? Math.min(1.4, length * 0.026) : 0;
    this.hook.material.color.setHex(this.state === 'pulling' ? 0xffefe1 : 0xffb646);
    this.wire.material.emissive.setHex(this.state === 'pulling' ? 0xb6691d : 0x343532);
    this.point.copy(this.mount);
    for (let i = 0; i < SEGMENTS; i++) {
      const t = (i + 1) / SEGMENTS;
      const part = this.segment;
      part.position.lerpVectors(this.mount, this.tip, t);
      part.position.y -= 4 * t * (1 - t) * sag;
      this.direction.subVectors(part.position, this.point);
      this.point.copy(part.position);
      part.position.addScaledVector(this.direction, -0.5);
      part.scale.y = this.direction.length() + 0.004;
      part.quaternion.setFromUnitVectors(UP, this.direction.normalize());
      part.updateMatrix();
      this.wire.setMatrixAt(i, part.matrix);
    }
    this.wire.instanceMatrix.needsUpdate = true;
    this.hook.quaternion.copy(this.segment.quaternion);
    this.hook.position.copy(this.tip).addScaledVector(this.direction, -0.16);
  }

  dispose(): void {
    this.release();
    this.group.removeFromParent();
    this.wire.dispose();
    disposeObject3D(this.group);
  }
}

export class GrappleSystem {
  readonly left: GrappleCable;
  readonly right: GrappleCable;
  private readonly body = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private pullTime = 0;

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.left = new GrappleCable(-1, physics);
    this.right = new GrappleCable(1, physics);
    scene.add(this.left.group, this.right.group);
  }

  step(
    dt: number,
    position: Vector3Snapshot,
    grounded: boolean,
    jumped: boolean,
  ): THREE.Vector3 | null {
    this.body.copy(position);
    this.left.step(dt, this.body, grounded, jumped);
    this.right.step(dt, this.body, grounded, jumped);
    const left = this.left.state === 'pulling';
    const right = this.right.state === 'pulling';
    if (!left && !right) {
      this.pullTime = 0;
      return null;
    }

    // Two wires share one speed limit and pull toward their midpoint.
    if (left && right) this.target.lerpVectors(this.left.anchor, this.right.anchor, 0.5);
    else this.target.copy(left ? this.left.anchor : this.right.anchor);
    this.pullTime += dt;
    if (this.target.distanceTo(this.body) < ARRIVAL || this.pullTime > 4.5) {
      this.reset();
      return null;
    }
    return this.target;
  }

  reset(): void {
    this.left.release();
    this.right.release();
    this.pullTime = 0;
  }

  dispose(): void {
    this.left.dispose();
    this.right.dispose();
  }
}
