import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CameraController } from '@/game/camera/CameraController';
import { CockpitCameraMode } from '@/game/camera/CockpitCameraMode';
import { EventBus } from '@/game/core/EventBus';
import { EnemyRegistry } from '@/game/entities/enemies/EnemyRegistry';
import { Cockpit, COCKPIT_URL } from '@/game/entities/mech/Cockpit';
import { OwnLegs } from '@/game/entities/mech/CockpitLegs';
import { KestrelModels, KestrelRig, KESTREL_URLS } from '@/game/entities/mech/KestrelRig';
import { PlayerMechProxy } from '@/game/entities/player/PlayerMechProxy';
import { InputManager } from '@/game/input/InputManager';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import { parseKestrel } from './parseKestrel';

const dt = 1 / 60;

async function seat() {
  const world = await PhysicsWorld.create();
  world.createStaticGround(100, 100);
  const scene = new THREE.Scene();
  const canvas = document.createElement('div');
  const input = new InputManager(canvas);
  input.setGameplayEnabled(true);
  const controller = new CameraController(16 / 9, canvas);
  const rig = new KestrelRig((await parseKestrel(KESTREL_URLS[0]!)).scene);
  const mech = new PlayerMechProxy(scene, world, input, controller, new KestrelModels([rig]));
  const view = new CockpitCameraMode();
  const camera = controller.camera;
  const cockpit = new Cockpit((await parseKestrel(COCKPIT_URL)).scene, {
    scene,
    camera,
    view,
    mech,
    enemies: new EnemyRegistry(),
    input,
    physics: world,
    events: new EventBus(),
  });
  const tick = (look = { x: 0, y: 0 }) => {
    mech.fixedUpdate(dt);
    world.step(dt);
    mech.updatePose(dt, 1);
    const steered = Object.create(input) as InputManager;
    steered.consumeLookDelta = () => look;
    view.update(camera, {
      dt,
      input: steered,
      physicsWorld: world,
      target: mech,
      sensitivity: 1,
      invertY: false,
    });
    camera.updateMatrixWorld(true);
    cockpit.update(dt, true);
  };
  const dispose = () => {
    cockpit.dispose();
    mech.dispose();
    input.dispose();
    controller.dispose();
    world.dispose();
  };
  return { scene, camera, view, mech, cockpit, rig, tick, dispose };
}

describe('Cockpit view', () => {
  let s: Awaited<ReturnType<typeof seat>>;
  beforeEach(async () => {
    s = await seat();
  }, 30000);
  afterEach(() => s.dispose());

  it('looks exactly where the player aims while the cabin follows along', () => {
    s.view.face(0, 0);
    for (let i = 0; i < 40; i++) s.tick({ x: 14, y: 4 });
    const direction = s.camera.getWorldDirection(new THREE.Vector3());
    const { yaw, pitch } = s.view;
    expect(yaw).toBeLessThan(-0.8);
    expect(direction.x).toBeCloseTo(-Math.sin(yaw) * Math.cos(pitch), 4);
    expect(direction.y).toBeCloseTo(-Math.sin(pitch), 4);
    expect(direction.z).toBeCloseTo(-Math.cos(yaw) * Math.cos(pitch), 4);

    // The cabin trails a fast turn by a few degrees at most, then catches up.
    const cabin = () => new THREE.Vector3(0, 0, -1).applyQuaternion(s.view.cabinQuaternion);
    const gap = () => cabin().setY(0).angleTo(direction.clone().setY(0));
    expect(gap()).toBeLessThan(0.12);
    for (let i = 0; i < 60; i++) s.tick();
    expect(gap()).toBeLessThan(0.02);

    for (let i = 0; i < 400; i++) s.tick({ x: 0, y: 40 });
    expect(s.view.pitch).toBeLessThan(0.5);
    for (let i = 0; i < 400; i++) s.tick({ x: 0, y: -40 });
    expect(s.view.pitch).toBeGreaterThan(-0.55);
  });

  it("keeps the pilot's head inside the cabin, in the machine", () => {
    for (let i = 0; i < 30; i++) s.tick();
    expect(s.camera.position.distanceTo(s.cockpit.object.position)).toBeLessThan(0.17);
    const height = s.camera.position.y - s.mech.object3D.position.y;
    expect(height).toBeGreaterThan(1.5);
    expect(height).toBeLessThan(2.1);
    // Nothing but the pilot's own camera may draw the cabin.
    s.cockpit.object.traverse((node) => {
      expect(node.layers.mask).toBe(1 << GROUND_COVER_LAYER);
    });
    s.cockpit.update(dt, false);
    s.cockpit.update(dt, false);
    s.cockpit.update(dt, false);
    s.cockpit.update(dt, false);
    expect(s.cockpit.object.visible).toBe(false);
  });

  it('leaves the hull out of the pilot’s view only, and shows it again outside', () => {
    s.tick();
    const hull = s.rig.meshes.find((mesh) => mesh.name.startsWith('Cockpit'))!;
    const full = hull.geometry.drawRange.count;
    const draw = (camera: THREE.Camera) => {
      const args = [null, s.scene, camera, hull.geometry, hull.material, null] as never;
      hull.onBeforeRender(...(args as Parameters<THREE.Mesh['onBeforeRender']>));
      const { count } = hull.geometry.drawRange;
      hull.onAfterRender(...(args as Parameters<THREE.Mesh['onAfterRender']>));
      expect(hull.geometry.drawRange.count).toBe(full);
      return count;
    };
    expect(hull.castShadow).toBe(true);
    expect(draw(s.camera)).toBe(0);
    expect(draw(new THREE.PerspectiveCamera())).toBe(full);
    s.cockpit.update(dt, false);
    expect(draw(s.camera)).toBe(full);
  });

  it('moves a leg out of the sight line and brings it back', () => {
    const legs = new OwnLegs(s.rig, s.camera);
    const { hip, knee } = s.rig.handles.legs.FR;
    const mesh = s.rig.meshes.find((m) => hip.getObjectById(m.id))!;
    const original = mesh.material;
    const eye = s.rig.handles.cameraAnchor.getWorldPosition(new THREE.Vector3());
    const at = hip.getWorldPosition(new THREE.Vector3());
    at.add(knee.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5).sub(eye);
    const toward = Math.atan2(-at.x, -at.z);
    legs.setActive(true);
    const shown = (camera: THREE.Camera) => {
      const args = [null, s.scene, camera, mesh.geometry, mesh.material, null] as never;
      mesh.onBeforeRender(...(args as Parameters<THREE.Mesh['onBeforeRender']>));
      return (mesh.material as THREE.Material).opacity;
    };
    legs.update(dt, eye, toward, 0, true);
    expect(shown(s.camera)).toBe(0);
    expect(shown(new THREE.PerspectiveCamera())).toBe(1);
    legs.update(dt, eye, toward + 2, 0, true);
    expect(shown(s.camera)).toBe(1);
    legs.dispose();
    expect(mesh.material).toBe(original);
  });
});
