import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraController } from '@/game/camera/CameraController';
import { KestrelModels, KestrelRig, KESTREL_URLS } from '@/game/entities/mech/KestrelRig';
import { PlayerMechProxy } from '@/game/entities/player/PlayerMechProxy';
import { InputManager } from '@/game/input/InputManager';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { GrappleSystem } from '@/game/systems/movement/GrappleSystem';
import { ProxyMovementSystem } from '@/game/systems/movement/ProxyMovementSystem';
import { parseKestrel } from './parseKestrel';

const dt = 1 / 60;
const tap = (code: string) => {
  window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  window.dispatchEvent(new KeyboardEvent('keyup', { code }));
};

describe('Player grapples', () => {
  it('fires both from separate mounts, latches without pulling, and releases each independently', async () => {
    const world = await PhysicsWorld.create();
    world.createStaticGround(100, 100);
    world.createBoxBody({
      position: { x: 0, y: 4, z: -20 },
      halfExtents: { x: 12, y: 4, z: 1 },
      dynamic: false,
    });
    const scene = new THREE.Scene();
    const canvas = document.createElement('div');
    const input = new InputManager(canvas);
    input.setGameplayEnabled(true);
    const camera = new CameraController(16 / 9, canvas);
    const rig = new KestrelRig((await parseKestrel(KESTREL_URLS[0]!)).scene);
    const player = new PlayerMechProxy(scene, world, input, camera, new KestrelModels([rig]));
    camera.setTarget(player);
    const tick = () => {
      player.fixedUpdate(dt);
      world.step(dt);
      player.updatePose(dt, 1);
      camera.update(dt, input, world, 1, false);
      return player.syncTurretAndReticle(dt);
    };
    for (let i = 0; i < 25; i++) tick();
    tap('KeyQ');
    tap('KeyE');
    // The render frame can end before a fixed tick, or contain several.
    input.endFrame();
    expect(tick()).toMatchObject({ grappleLeft: 'flying', grappleRight: 'flying' });
    for (let i = 0; i < 24; i++) tick();
    expect(tick()).toMatchObject({ grappleLeft: 'attached', grappleRight: 'attached' });
    const left = scene.getObjectByName('Grapple_Left')!;
    const right = scene.getObjectByName('Grapple_Right')!;
    expect(left.visible && right.visible).toBe(true);
    const firstSegmentX = (group: THREE.Object3D) => {
      const m = new THREE.Matrix4();
      (group.children[0] as THREE.InstancedMesh).getMatrixAt(0, m);
      return m.elements[12];
    };
    expect(firstSegmentX(left)).toBeLessThan(0);
    expect(firstSegmentX(right)).toBeGreaterThan(0);
    expect(player.object3D.position.z).toBeCloseTo(0, 2);
    tap('KeyQ');
    expect(tick()).toMatchObject({ grappleLeft: 'ready', grappleRight: 'attached' });
    expect(left.visible).toBe(false);
    tap('Space');
    for (let i = 0; i < 20; i++) tick();
    expect(tick().grappleRight).toBe('pulling');
    expect(player.object3D.position.z).toBeLessThan(-3);
    tap('KeyE');
    expect(tick().grappleRight).toBe('ready');
    tap('KeyQ');
    tick();
    player.resetToSpawn();
    expect(left.visible || right.visible).toBe(false);
    player.dispose();
    expect(scene.children).toHaveLength(0);
    camera.dispose();
    input.dispose();
    world.dispose();
  });

  it('queues a jump in flight and reels toward the midpoint of distant wall anchors', async () => {
    const world = await PhysicsWorld.create();
    world.createStaticGround(180, 180);
    world.createBoxBody({
      dynamic: false,
      position: { x: 0, y: 12, z: -65 },
      halfExtents: { x: 35, y: 12, z: 1 },
    });
    const body = world.createQuadrupedChassisBody({ x: 0, y: 1.34, z: 0 });
    const hooks = new GrappleSystem(new THREE.Scene(), world);
    const movement = new ProxyMovementSystem(world, hooks);
    const step = (jumpPressed = false) => {
      const result = movement.step(
        body.rigidBody,
        body.collider,
        { moveX: 0, moveY: 0, boostHeld: false, jumpPressed, cameraYawRad: 0 },
        dt,
      );
      world.step(dt);
      return result;
    };
    for (let i = 0; i < 20; i++) step();
    const chassis = new THREE.Group();
    chassis.position.y = 1.5;
    const eye = new THREE.Vector3(0, 3, 0);
    hooks.left.toggle(chassis, eye, new THREE.Vector3(-20, 10, -64).normalize());
    hooks.right.toggle(chassis, eye, new THREE.Vector3(20, 10, -64).normalize());
    step(true);
    let fastest = 0,
      highest = 0,
      pulled = false;
    for (let i = 0; i < 180; i++) {
      const res = step();
      fastest = Math.max(fastest, res.planarSpeed);
      highest = Math.max(highest, body.rigidBody.translation().y);
      if (hooks.left.state === 'pulling' && hooks.right.state === 'pulling') pulled = true;
    }
    expect(pulled).toBe(true);
    expect(fastest).toBeGreaterThan(30);
    expect(fastest).toBeLessThanOrEqual(42);
    expect(highest).toBeGreaterThan(10);
    expect(body.rigidBody.translation().z).toBeLessThan(-59);
    expect(Math.abs(body.rigidBody.translation().x)).toBeLessThan(0.1);
    expect(hooks.left.state).toBe('ready');
    expect(hooks.right.state).toBe('ready');
    hooks.dispose();
    world.dispose();
  });

  it('misses open sky and out-of-range targets, and tracks a moving or removed prop', async () => {
    const world = await PhysicsWorld.create({ x: 0, y: 0, z: 0 });
    world.createBoxBody({
      dynamic: false,
      position: { x: 0, y: 0, z: -150 },
      halfExtents: { x: 2, y: 2, z: 1 },
    });
    const hooks = new GrappleSystem(new THREE.Scene(), world);
    const origin = new THREE.Vector3();
    const forward = new THREE.Vector3(0, 0, -1);
    const chassis = new THREE.Group();
    world.step(dt);
    hooks.left.toggle(chassis, origin, forward);
    hooks.right.toggle(chassis, origin, new THREE.Vector3(0, 1, 0));
    expect(hooks.left.state).toBe('miss');
    expect(hooks.right.state).toBe('miss');
    for (let i = 0; i < 30; i++) expect(hooks.step(dt, origin, false, true)).toBeNull();
    expect(hooks.left.state).toBe('ready');
    const crate = world.createBoxBody({
      dynamic: true,
      position: { x: 0, y: 0, z: -14 },
      halfExtents: { x: 1, y: 1, z: 1 },
    });
    world.step(dt);
    hooks.left.toggle(chassis, origin, forward);
    for (let i = 0; i < 20; i++) hooks.step(dt, origin, true, false);
    expect(hooks.left.state).toBe('attached');
    crate.rigidBody.setTranslation({ x: 4, y: 0, z: -14 }, true);
    world.step(dt);
    hooks.step(dt, origin, true, false);
    expect(hooks.left.anchor.x).toBeCloseTo(4, 2);
    world.removeRigidBody(crate.rigidBody);
    expect(hooks.step(dt, origin, false, true)).toBeNull();
    expect(hooks.left.state).toBe('ready');
    hooks.dispose();
    world.dispose();
  });
});
