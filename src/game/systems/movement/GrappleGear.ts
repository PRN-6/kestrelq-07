import * as THREE from 'three';
import { disposeObject3D } from '@/utils/dispose';
import { clamp, damp } from '@/utils/math';

export const CABLE_SEGMENTS = 24;
/** The barrel tip, relative to the pod centre in chassis space. The cable leaves here. */
export const MUZZLE_OFFSET = new THREE.Vector3(0, 0.03, -0.66);
/** From the hook's point back to the eye the cable is spliced into. */
export const HOOK_LENGTH = 0.8;

const BARREL = 0.46;
const DRUM_RADIUS = 0.1;
/** Seconds for the barrel to slam back and run out again. */
const RECOIL_IN = 0.035;
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
const DOWN = new THREE.Vector3(0, -1, 0);

const span = new THREE.Vector3();
const sagDir = new THREE.Vector3();
const sideDir = new THREE.Vector3();
const from = new THREE.Vector3();
const to = new THREE.Vector3();
const local = new THREE.Vector3();
const turn = new THREE.Quaternion();

export interface CableShape {
  /** Metres the middle of the cable hangs below a straight line. */
  readonly sag: number;
  /** Height of the ripple running along the cable, in metres. */
  readonly ripple: number;
  /** 0 slack, 1 the winch at full pull. */
  readonly tension: number;
}

function part(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * What the pilot sees of one grapple: a winch pod on the hull flank with a
 * recoiling barrel and a spinning drum, the harpoon head with three claws
 * that spring open when it bites, and the cable between them.
 */
export class GrappleGear {
  /** World space: the cable, and the hook while it is out of the barrel. */
  readonly group = new THREE.Group();
  /** Rides on the hull. */
  readonly launcher = new THREE.Group();
  readonly hook = new THREE.Group();
  private readonly pivot = new THREE.Group();
  private readonly slide = new THREE.Group();
  private readonly socket = new THREE.Object3D();
  private readonly drum = new THREE.Group();
  private readonly claws: THREE.Group[] = [];
  private readonly wire: THREE.InstancedMesh;
  private readonly wireMaterial: THREE.MeshStandardMaterial;
  private readonly beacon: THREE.MeshStandardMaterial;
  private readonly segment = new THREE.Object3D();
  private fireAge = 1;
  private spread = 0;
  private spreadRate = 0;
  private yaw = 0;
  private pitch = 0;
  private clock = 0;

  constructor(side: -1 | 1) {
    const hull = new THREE.MeshStandardMaterial({
      color: 0x434846,
      metalness: 0.62,
      roughness: 0.5,
    });
    const dark = new THREE.MeshStandardMaterial({
      color: 0x1f2324,
      metalness: 0.55,
      roughness: 0.55,
    });
    const bright = new THREE.MeshStandardMaterial({
      color: 0xa9b0b1,
      metalness: 0.86,
      roughness: 0.3,
    });
    this.beacon = new THREE.MeshStandardMaterial({
      color: 0x3b2810,
      emissive: 0xffa53c,
      emissiveIntensity: 1.6,
    });
    this.wireMaterial = new THREE.MeshStandardMaterial({
      color: 0x9aa2a4,
      metalness: 0.74,
      roughness: 0.36,
    });

    // The pod: a housing, a ridge on top and the cable drum on the outside.
    part(new THREE.BoxGeometry(0.2, 0.22, 0.58), hull, this.launcher).position.z = 0.05;
    part(new THREE.BoxGeometry(0.12, 0.05, 0.42), dark, this.launcher).position.set(0, 0.13, 0.08);
    this.drum.position.set(side * 0.16, -0.01, 0.16);
    part(new THREE.CylinderGeometry(DRUM_RADIUS, DRUM_RADIUS, 0.12, 14), dark, this.drum).rotation.z =
      Math.PI / 2;
    part(new THREE.BoxGeometry(0.13, 0.035, 0.2), bright, this.drum);
    this.launcher.add(this.drum);

    // The barrel swings on its pivot to follow the cable and slides back on recoil.
    this.pivot.position.set(0, MUZZLE_OFFSET.y, MUZZLE_OFFSET.z + BARREL);
    const barrel = part(new THREE.CylinderGeometry(0.05, 0.058, BARREL, 10), dark, this.slide);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = -BARREL / 2;
    const collar = part(new THREE.CylinderGeometry(0.088, 0.088, 0.07, 12), hull, this.slide);
    collar.rotation.x = Math.PI / 2;
    collar.position.z = -BARREL + 0.03;
    this.socket.position.z = -BARREL;
    this.slide.add(this.socket);
    this.pivot.add(this.slide);
    this.launcher.add(this.pivot);
    this.launcher.name = side < 0 ? 'Grapple_Left_Launcher' : 'Grapple_Right_Launcher';
    this.hook.name = side < 0 ? 'Grapple_Left_Hook' : 'Grapple_Right_Hook';

    // The hook points along its own -Z, with the tip at the origin.
    const spike = part(new THREE.ConeGeometry(0.085, 0.24, 10), bright, this.hook);
    spike.rotation.x = -Math.PI / 2;
    spike.position.z = 0.12;
    const neck = part(new THREE.CylinderGeometry(0.062, 0.062, 0.05, 10), dark, this.hook);
    neck.rotation.x = Math.PI / 2;
    neck.position.z = 0.26;
    const shank = part(new THREE.CylinderGeometry(0.04, 0.04, 0.5, 8), bright, this.hook);
    shank.rotation.x = Math.PI / 2;
    shank.position.z = 0.52;
    const band = part(new THREE.CylinderGeometry(0.053, 0.053, 0.07, 10), this.beacon, this.hook);
    band.rotation.x = Math.PI / 2;
    band.position.z = 0.38;
    const eye = part(new THREE.TorusGeometry(0.06, 0.018, 6, 12), dark, this.hook);
    eye.rotation.y = Math.PI / 2;
    eye.position.z = HOOK_LENGTH - 0.03;
    const blade = new THREE.BoxGeometry(0.03, 0.055, 0.38);
    const barb = new THREE.BoxGeometry(0.03, 0.13, 0.05);
    for (let i = 0; i < 3; i++) {
      const hinge = new THREE.Group();
      hinge.position.z = 0.24;
      hinge.rotation.z = (i * Math.PI * 2) / 3;
      const claw = new THREE.Group();
      part(blade, bright, claw).position.set(0, 0.07, 0.19);
      part(barb, dark, claw).position.set(0, 0.115, 0.37);
      hinge.add(claw);
      this.hook.add(hinge);
      this.claws.push(claw);
    }
    this.stow();

    this.wire = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.036, 0.036, 1, 6),
      this.wireMaterial,
      CABLE_SEGMENTS,
    );
    // Culled against the screen with a bound refitted to the cable each frame.
    this.wire.castShadow = true;
    this.group.name = side < 0 ? 'Grapple_Left' : 'Grapple_Right';
    // The cable stays the first child: other code reads its segments.
    this.group.add(this.wire);
    this.group.visible = false;
  }

  /** Keeps the pod on whichever level of detail of the hull is showing. */
  mountOn(chassis: THREE.Object3D, pod: THREE.Vector3): void {
    if (this.launcher.parent !== chassis) chassis.add(this.launcher);
    this.launcher.position.copy(pod);
  }

  /** The barrel tip in world space, where the cable leaves the pod. */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    this.launcher.updateMatrixWorld(true);
    return this.socket.getWorldPosition(out);
  }

  /** The charge goes off: the barrel slams back and the hook leaves it. */
  fire(): void {
    this.fireAge = 0;
    this.socket.getWorldPosition(from);
    this.socket.getWorldQuaternion(turn);
    this.group.add(this.hook);
    this.hook.position.copy(from);
    this.hook.quaternion.copy(turn);
    this.spread = this.spreadRate = 0;
  }

  /** The hook bites: the claws spring open past their stop and settle. */
  bite(): void {
    this.spreadRate = 16;
  }

  /** The hook is back in the barrel, point first out of the muzzle. */
  stow(): void {
    this.socket.add(this.hook);
    this.hook.position.set(0, 0, -0.1);
    this.hook.quaternion.identity();
    this.spread = this.spreadRate = 0;
    this.poseClaws();
  }

  get stowed(): boolean {
    return this.hook.parent === this.socket;
  }

  /** Winds the drum by the cable taken in (negative) or paid out. */
  wind(metres: number): void {
    this.drum.rotation.x -= metres / DRUM_RADIUS;
  }

  /**
   * Poses the pod for this frame. `target` is where the barrel should point
   * (the hook), or null to rest straight ahead.
   */
  poseLauncher(dt: number, target: THREE.Vector3 | null, strain: number): void {
    this.clock += dt;
    this.fireAge = Math.min(1, this.fireAge + dt);
    const t = this.fireAge;
    // Slam back on the shot, then the buffer pushes the barrel home again.
    const recoil = t < RECOIL_IN ? t / RECOIL_IN : Math.exp(-(t - RECOIL_IN) * 10);
    this.slide.position.z = 0.17 * recoil * (t < 1 ? 1 : 0);
    let yaw = 0;
    let pitch = 0;
    if (target && this.launcher.parent) {
      this.launcher.parent.updateWorldMatrix(true, false);
      local.copy(target);
      this.launcher.parent.worldToLocal(local).sub(this.launcher.position).sub(this.pivot.position);
      // The pod swivels all the way round, so the barrel always faces its line.
      yaw = Math.atan2(-local.x, -local.z);
      pitch = clamp(Math.atan2(local.y, Math.hypot(local.x, local.z)), -0.3, 1.05);
    }
    const turn = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw)) + turn * (1 - Math.exp(-18 * dt));
    this.pitch = damp(this.pitch, pitch, 18, dt);
    this.pivot.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    // The motor hums against the load.
    const hum = strain * 0.004 * Math.sin(this.clock * 190);
    this.launcher.position.x += hum;
    this.launcher.position.y += hum * 0.6;
    this.launcher.updateMatrixWorld(true);
  }

  /** Places the hook out in the world: its point at `tip`, facing `heading`. */
  poseHook(dt: number, tip: THREE.Vector3, heading: THREE.Vector3, open: boolean): void {
    // A stiff, lightly damped spring: the claws overshoot when they bite.
    const goal = open ? 1 : 0.06;
    this.spreadRate += ((goal - this.spread) * 420 - this.spreadRate * 15) * dt;
    this.spread = clamp(this.spread + this.spreadRate * dt, 0, 1.25);
    this.hook.position.copy(tip);
    if (heading.lengthSq() > 1e-6) this.hook.quaternion.setFromUnitVectors(FORWARD, heading);
    this.poseClaws();
  }

  /** The eye the cable is spliced into, in world space. */
  eye(out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, 0, HOOK_LENGTH).applyQuaternion(this.hook.quaternion).add(this.hook.position);
  }

  /**
   * Strings the cable from the muzzle to the hook's eye: a sag under its own
   * weight when slack, a ripple running along it after a jolt.
   */
  poseCable(start: THREE.Vector3, end: THREE.Vector3, shape: CableShape): void {
    this.group.visible = true;
    span.subVectors(end, start);
    const length = span.length();
    if (length > 1e-4) span.divideScalar(length);
    sagDir.copy(DOWN).addScaledVector(span, span.y);
    if (sagDir.lengthSq() > 1e-6) sagDir.normalize();
    sideDir.crossVectors(span, UP);
    if (sideDir.lengthSq() > 1e-6) sideDir.normalize();
    const waves = Math.max(1, Math.round(length / 9));
    const phase = this.clock * 26;
    const point = (t: number, out: THREE.Vector3) =>
      out
        .copy(start)
        .addScaledVector(span, length * t)
        .addScaledVector(sagDir, 4 * t * (1 - t) * shape.sag)
        .addScaledVector(
          sideDir,
          Math.sin(Math.PI * t) * Math.sin(Math.PI * waves * t * 2 - phase) * shape.ripple,
        );
    point(0, from);
    const piece = this.segment;
    for (let i = 0; i < CABLE_SEGMENTS; i++) {
      point((i + 1) / CABLE_SEGMENTS, to);
      piece.position.addVectors(from, to).multiplyScalar(0.5);
      local.subVectors(to, from);
      piece.scale.set(1, local.length() + 0.004, 1);
      if (local.lengthSq() > 1e-10) piece.quaternion.setFromUnitVectors(UP, local.normalize());
      piece.updateMatrix();
      this.wire.setMatrixAt(i, piece.matrix);
      from.copy(to);
    }
    this.wire.instanceMatrix.needsUpdate = true;
    this.wire.computeBoundingSphere();
    this.wireMaterial.emissive.setRGB(0.32 * shape.tension, 0.17 * shape.tension, 0.04 * shape.tension);
    this.beacon.emissiveIntensity =
      shape.tension > 0.05 ? 1.7 + 0.9 * Math.sin(this.clock * 34) : 1.6;
  }

  hideCable(): void {
    this.group.visible = false;
    this.beacon.emissiveIntensity = 1.6;
  }

  private poseClaws(): void {
    const angle = 0.06 + 1.1 * this.spread;
    for (const claw of this.claws) claw.rotation.x = -angle;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.launcher.removeFromParent();
    this.hook.removeFromParent();
    this.wire.dispose();
    disposeObject3D(this.group);
    disposeObject3D(this.launcher);
    disposeObject3D(this.hook);
  }
}
