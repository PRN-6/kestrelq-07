import * as THREE from 'three';
import type { AssetManager } from '@/game/core/AssetManager';
import { KestrelModels, type KestrelRig } from '@/game/entities/mech/KestrelRig';
import { siteDistance } from '@/game/world/terrain/Valley';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import {
  BASE,
  waveRadius,
  FLIGHT_SECONDS,
  SUPPORT,
  cinematic,
  type HuntSnapshot,
} from './HuntMission';
import { Titan } from './Titan';
import { smokeMaterial } from './Smoke';

const up = new THREE.Vector3(0, 1, 0);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const hot = (color: number, opacity = 1) =>
  new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    side: THREE.DoubleSide,
  });

/** World-space shot, blast front and smoke column, driven by the shared mission clock. */
export class HuntScene {
  private titan: Titan;
  private fx = new THREE.Group();
  private orb = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), hot(0xffe8ba));
  private glow = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), hot(0xff6525, 0.24));
  private ray = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.12, 1, 12), hot(0xffd9ac));
  private front = new THREE.Mesh(new THREE.TorusGeometry(1, 0.017, 6, 96), hot(0xffdfb5));
  private cloud = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 6),
    smokeMaterial(),
    162,
  );
  private embers = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1), hot(0xffb159), 140);
  private support?: KestrelModels;
  private supportPad;
  private disposed = false;
  private from = new THREE.Vector3();
  private to = new THREE.Vector3();
  private direction = new THREE.Vector3();
  private pose = new THREE.Object3D();

  constructor(
    scene: THREE.Scene,
    index: number,
    private physics: PhysicsWorld,
    assets: AssetManager,
  ) {
    this.titan = new Titan(index, physics);
    this.fx.add(this.orb, this.glow, this.ray, this.front, this.cloud, this.embers);
    this.front.rotation.x = -Math.PI / 2;
    this.fx.visible = false;
    this.cloud.frustumCulled = this.embers.frustumCulled = false;
    scene.add(this.titan.root, this.fx);
    // A reserve Bastion waits just outside the east side of the hangar door.
    this.supportPad = physics.createBoxBody({
      dynamic: false,
      position: { ...SUPPORT, y: 1.5 },
      halfExtents: { x: 2, y: 1.5, z: 2.6 },
    });
    const spec = PLAYER_MECH_CATALOG.juggernaut;
    void KestrelModels.load(assets, [spec.urls[1]], 'Bastion • Fire support')
      .then((model) => {
        if (this.disposed) {
          model.minigun.dispose();
          return;
        }
        this.support = model;
        model.object.position.set(SUPPORT.x, 0.15, SUPPORT.z);
        model.object.rotation.y = Math.atan2(
          SUPPORT.x - this.titan.core.x,
          SUPPORT.z - this.titan.core.z,
        );
        model.object.scale.setScalar(1.35);
        model.rig.setTurret(0, 20);
        scene.add(model.object);
      })
      .catch(() => {
        /* The radio and mission remain usable if this optional model fails to load. */
      });
  }

  update(s: HuntSnapshot, dt: number, camera: THREE.PerspectiveCamera, gunner?: KestrelRig) {
    const strike = s.phase === 'strike' || s.phase === 'won';
    const age = s.flight - FLIGHT_SECONDS;
    this.titan.update(s, dt, strike ? THREE.MathUtils.smoothstep(age, 0.08, 2.3) : 0);
    if (!cinematic(s.phase)) return;
    const { from, to, direction, orb, glow, ray, front, cloud } = this;
    const core = this.titan.core;
    if (strike) {
      from.copy(s.origin);
      const rig = s.gunner === -1 ? this.support?.rig : gunner;
      if (rig) {
        const local = rig.root.worldToLocal(direction.copy(core));
        const yaw = THREE.MathUtils.radToDeg(Math.atan2(-local.x, -local.z));
        rig.setTurret(yaw, 18, Math.max(0, 0.4 - Math.abs(s.flight - 0.88)));
        rig.handles.muzzleAnchor.getWorldPosition(from);
      }
      to.copy(core);
    } else {
      from.set(0, 0, 70);
      this.titan.mount.localToWorld(from);
      to.copy(BASE);
    }
    direction.subVectors(to, from).normalize();
    const t = clamp((s.flight - 0.85) / (FLIGHT_SECONDS - 0.85));
    const arc = strike ? Math.min(170, from.distanceTo(to) * 0.4 + 32) : 0;
    this.fx.visible = true;
    orb.position.lerpVectors(from, to, t);
    orb.position.y += arc * 4 * t * (1 - t);
    glow.position.copy(orb.position);
    ray.visible = age < 0 && t > 0;
    const tail = Math.max(0, t - (strike ? 0.09 : 0.52));
    const end = this.pose.position.lerpVectors(from, to, tail);
    end.y += arc * 4 * tail * (1 - tail);
    ray.position.lerpVectors(end, orb.position, 0.5);
    ray.scale.set(strike ? 1 : 5, end.distanceTo(orb.position), strike ? 1 : 5);
    ray.quaternion.setFromUnitVectors(up, end.subVectors(orb.position, end).normalize());
    ray.material.color.setHex(strike ? 0x73ecff : 0xff6c36);
    const radius =
      age < 0
        ? (strike ? 1.8 : 10) * clamp(s.flight * 2)
        : (strike ? 48 : 202) * (0.08 + 0.92 * (1 - Math.exp(-age * 3)));
    orb.scale.setScalar(radius);
    glow.scale.setScalar(radius * 1.45);
    orb.material.opacity = 1 - clamp(age / 1.4);
    glow.material.opacity = 0.28 * (1 - clamp(age / 3));
    if (age > 0) {
      orb.position.y += radius * 0.45;
      glow.position.copy(orb.position);
    }
    front.visible = cloud.visible = this.embers.visible = age > 0;
    if (age > 0) {
      front.position.copy(to);
      front.position.y = strike ? core.y : 14;
      front.scale.setScalar(strike ? 104 * Math.min(1, age / 1.4) : waveRadius(s.flight));
      front.material.opacity = 1 - clamp(age / (strike ? 1.5 : 4.5));
      this.plume(age, strike);
    }

    // Cut from a side view of the firing mech to a wide view over the impact site.
    if (s.flight < 1.42) {
      const indoors = strike && s.gunner !== -1 && siteDistance(from.x, from.z, 150) === 0;
      const span = strike ? (indoors ? 6 : 15) : 149;
      camera.position.copy(from);
      camera.position.x += direction.z * span - direction.x * span * 0.47;
      camera.position.y += span * 0.34;
      camera.position.z -= direction.x * span + direction.z * span * 0.47;
      if (strike) camera.lookAt(from);
      else camera.lookAt(core.x + direction.x * 24, core.y + 8, core.z + direction.z * 24);
    } else {
      const span = strike ? 164 + 6 * s.flight : 350 + 255 * clamp((age + 1) / 4);
      camera.position.set(
        to.x + span * 0.77,
        to.y + span * (strike ? 0.3 : 0.51),
        to.z + span * 0.63,
      );
      camera.lookAt(to.x, to.y + (strike ? 9 : 64 + 94 * clamp(age / 3)), to.z);
    }
    if (age > 0) camera.rotateZ(0.018 * Math.sin(age * 33) * Math.exp(-age * 2));
    camera.fov = 57;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  private plume(age: number, strike: boolean) {
    const { cloud, pose, embers, to } = this;
    cloud.position.copy(to);
    const size = (strike ? 0.27 : 1) * (1 - Math.exp(-age * 1.6));
    const rise = (strike ? 62 : 265) * (1 - Math.exp(-age * 0.74));
    cloud.material.uniforms.age!.value = age;
    for (let i = 0; i < cloud.count; i++) {
      const angle = i * 2.4 + age * 0.085;
      const cap = i >= 28 && i < 112;
      const dust = i >= 112;
      const h = cap ? 1 : i / 28;
      const distance =
        (dust
          ? (strike ? 190 : 310) * (1 - Math.exp(-age * 0.53))
          : cap
            ? 132 * Math.sqrt((i - 27) / 84)
            : 14 + 14 * h) * size;
      const r = (cap ? 39 : 31) * size * (1 + 0.42 * Math.sin(i * 7 + age * 0.5));
      pose.position.set(
        Math.cos(angle) * distance,
        dust
          ? (strike ? this.titan.root.position.y - to.y : 0) + r * 0.23
          : rise * h + (cap ? 32 * size * Math.sin(i) : 0),
        Math.sin(angle) * distance,
      );
      pose.scale.set(r * 1.25, dust ? r * 0.45 : r, r * 1.25);
      pose.rotation.set(angle + age * 0.1, angle, i);
      pose.updateMatrix();
      cloud.setMatrixAt(i, pose.matrix);
    }
    cloud.instanceMatrix.needsUpdate = true;
    embers.position.copy(to);
    embers.material.opacity = 1 - clamp(age / 3.6);
    for (let i = 0; i < embers.count; i++) {
      const a = i * 2.4;
      const distance = (115 + 120 * Math.sin(i * 32)) * (1 - Math.exp(-age * 2)) * size;
      const height = (110 + 72 * Math.cos(i * 7)) * age - 54 * age * age;
      pose.position.set(Math.sin(a) * distance, height * size, Math.cos(a) * distance);
      pose.quaternion.setFromUnitVectors(up, this.direction.copy(pose.position).normalize());
      pose.scale.set(size * 1.4, (12 * size) / (1 + age), size * 1.4);
      pose.updateMatrix();
      embers.setMatrixAt(i, pose.matrix);
    }
    embers.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.disposed = true;
    this.physics.removeRigidBody(this.supportPad.rigidBody);
    this.support?.object.removeFromParent();
    this.support?.minigun.dispose();
    this.titan.dispose();
    this.fx.removeFromParent();
    this.cloud.dispose();
    this.embers.dispose();
    for (const mesh of [this.orb, this.glow, this.ray, this.front, this.cloud, this.embers]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
