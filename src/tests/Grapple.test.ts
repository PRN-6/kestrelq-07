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

type Point = { x: number; y: number; z: number };

/** A bare hull on open ground with both grapples, stepped like the game does. */
async function cableRig(build: (world: PhysicsWorld) => void, start: Point = { x: 0, y: 1.34, z: 0 }) {
  const world = await PhysicsWorld.create();
  world.createStaticGround(200, 200);
  build(world);
  const body = world.createQuadrupedChassisBody(start);
  const hooks = new GrappleSystem(new THREE.Scene(), world);
  const movement = new ProxyMovementSystem(world, hooks);
  movement.reset(0, start.y - 1.34);
  const chassis = new THREE.Group();
  const step = (jumpPressed = false, moveY = 0, moveX = 0) => {
    const result = movement.step(
      body.rigidBody,
      body.collider,
      { moveX, moveY, boostHeld: false, jumpPressed, cameraYawRad: 0 },
      dt,
    );
    world.step(dt);
    return result;
  };
  const fire = (side: 'left' | 'right', target: Point) => {
    const p = body.rigidBody.translation();
    chassis.position.set(p.x, p.y, p.z);
    chassis.updateMatrixWorld(true);
    const eye = new THREE.Vector3(p.x, p.y + 2.5, p.z + 5);
    hooks[side].toggle(chassis, eye, new THREE.Vector3(target.x, target.y, target.z).sub(eye).normalize());
    return hooks[side];
  };
  const at = () => body.rigidBody.translation();
  const dispose = () => {
    hooks.dispose();
    world.dispose();
  };
  return { body, hooks, step, fire, at, dispose };
}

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
    // Each launcher rides on its own side of the hull, and each hook sits
    // seated in the wall's face.
    const at = (name: string) => scene.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
    const isOnHull = (name: string) => {
      let node = scene.getObjectByName(name)?.parent;
      while (node && node !== player.object3D) node = node.parent;
      return node === player.object3D;
    };
    expect(isOnHull('Grapple_Left_Launcher') && isOnHull('Grapple_Right_Launcher')).toBe(true);
    expect(at('Grapple_Left_Launcher').x).toBeLessThan(-0.5);
    expect(at('Grapple_Right_Launcher').x).toBeGreaterThan(0.5);
    expect(at('Grapple_Left_Hook').z).toBeCloseTo(-19, 0);
    expect(at('Grapple_Right_Hook').z).toBeCloseTo(-19, 0);
    tap('KeyQ');
    expect(tick()).toMatchObject({ grappleLeft: 'ready', grappleRight: 'attached' });
    // The wire winds back in before it hides, and the hook ends up home.
    expect(left.visible).toBe(true);
    for (let i = 0; i < 24; i++) tick();
    expect(left.visible).toBe(false);
    expect(isOnHull('Grapple_Left_Hook')).toBe(true);
    tap('Space');
    for (let i = 0; i < 40; i++) tick();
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
      pulled = false,
      hardest = 0,
      atWall = 0,
      lastZ = 0;
    for (let i = 0; i < 260; i++) {
      const res = step();
      const z = body.rigidBody.translation().z;
      fastest = Math.max(fastest, res.planarSpeed);
      highest = Math.max(highest, body.rigidBody.translation().y);
      if (hooks.left.state === 'pulling' && hooks.right.state === 'pulling') {
        pulled = true;
        // The winches haul 2.4 t: no more than their force allows, no jerk.
        if (z > -50) hardest = Math.max(hardest, Math.abs(z - lastZ) / dt);
      }
      if (z < -61.8) atWall = Math.max(atWall, Math.abs(z - lastZ) / dt);
      lastZ = z;
    }
    expect(pulled).toBe(true);
    expect(fastest).toBeGreaterThan(30);
    expect(fastest).toBeLessThanOrEqual(36);
    expect(hardest).toBeLessThanOrEqual(36);
    // It brakes and meets the wall slowly instead of slamming into it.
    expect(atWall).toBeGreaterThan(0);
    expect(atWall).toBeLessThan(9);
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

  it('hauls the hull up a sheer wall and climbs it onto the roof', async () => {
    const rig = await cableRig((world) =>
      world.createBoxBody({
        dynamic: false,
        position: { x: 0, y: 5, z: -40 },
        halfExtents: { x: 11, y: 5, z: 7 },
      }),
    );
    for (let i = 0; i < 20; i++) rig.step();
    expect(rig.fire('left', { x: 0, y: 9.9, z: -33 }).state).toBe('flying');
    let mantled = false;
    let climbed = false;
    for (let i = 0; i < 240; i++) {
      const res = rig.step(i === 10);
      mantled ||= res.cable?.mantled === true;
      climbed ||= res.cable?.mode === 'climb';
    }
    expect(mantled && climbed).toBe(true);
    // Standing on the roof (top at 10), clear of the lip at z = -33.
    expect(rig.at().y).toBeCloseTo(11.34, 1);
    expect(rig.at().z).toBeLessThan(-34);
    expect(rig.hooks.left.state).toBe('ready');
    rig.dispose();
  });

  it('tows the hull along the ground on its feet and stops at the anchor', async () => {
    const rig = await cableRig(() => {});
    for (let i = 0; i < 20; i++) rig.step();
    rig.fire('right', { x: 0, y: 0, z: -35 });
    let towed = 0;
    let skid = 0;
    let fastest = 0;
    for (let i = 0; i < 220; i++) {
      const res = rig.step(i === 10);
      if (res.cable?.mode === 'tow') {
        towed++;
        skid = Math.max(skid, res.skid);
        // Once the touchdown has bled off, the drag holds a steady pace.
        if (towed > 30) fastest = Math.max(fastest, res.planarSpeed);
      }
    }
    expect(towed).toBeGreaterThan(45);
    expect(skid).toBeGreaterThan(0.5);
    expect(fastest).toBeGreaterThan(8);
    expect(fastest).toBeLessThan(16);
    expect(rig.at().z).toBeGreaterThan(-35);
    expect(rig.at().z).toBeLessThan(-30);
    expect(rig.body.rigidBody.linvel().z).toBeCloseTo(0, 0);
    expect(rig.hooks.right.state).toBe('ready');
    rig.dispose();
  });

  it('holds a latched cable like a rope when the hull walks off a ledge', async () => {
    const rig = await cableRig(
      (world) => {
        world.createBoxBody({
          dynamic: false,
          position: { x: 0, y: 5, z: 0 },
          halfExtents: { x: 6, y: 5, z: 6 },
        });
        world.createBoxBody({
          dynamic: false,
          position: { x: 0, y: 20, z: -40 },
          halfExtents: { x: 3, y: 20, z: 3 },
        });
      },
      { x: 0, y: 11.34, z: 0 },
    );
    for (let i = 0; i < 30; i++) rig.step();
    const cable = rig.fire('left', { x: 0, y: 30, z: -37 });
    for (let i = 0; i < 30; i++) rig.step();
    expect(cable.state).toBe('attached');
    let hung = 0;
    let taut = 0;
    let stretch = 0;
    let landed = false;
    for (let i = 0; i < 300; i++) {
      const res = rig.step(false, 1);
      if (res.cable?.mode === 'hang') {
        hung++;
        taut = Math.max(taut, res.cable.tension);
        const p = rig.at();
        stretch = Math.max(stretch, cable.anchor.distanceTo(new THREE.Vector3(p.x, p.y, p.z)) - cable.length);
      }
      if (hung > 0 && res.grounded) landed = true;
    }
    expect(hung).toBeGreaterThan(30);
    expect(taut).toBeGreaterThan(0.5);
    // The rope never stretches more than a hand's width.
    expect(stretch).toBeLessThan(0.15);
    expect(landed).toBe(true);
    expect(cable.state).toBe('attached');
    rig.dispose();
  });

  it('clings to a sheer wall like a spider, climbs it, and tops out onto the roof', async () => {
    // A 20 m wall whose face is at z = -20.
    const rig = await cableRig((world) =>
      world.createBoxBody({
        dynamic: false,
        position: { x: 0, y: 10, z: -25 },
        halfExtents: { x: 15, y: 10, z: 5 },
      }),
    );
    for (let i = 0; i < 20; i++) rig.step();
    rig.fire('left', { x: 0, y: 8, z: -20 });
    let clung = 0;
    for (let i = 0; i < 160; i++) if (rig.step(i === 10).cable?.mode === 'cling') clung++;
    expect(clung).toBeGreaterThan(10);
    expect(rig.hooks.left.state).toBe('ready');
    // Left alone it stays put on the wall, off the ground, facing it.
    const held = rig.at().y;
    let res = rig.step();
    for (let i = 0; i < 60; i++) res = rig.step();
    expect(res.cable?.mode).toBe('cling');
    expect(res.grounded).toBe(false);
    expect(res.desiredHeadingRad).toBeCloseTo(0, 2);
    expect(rig.at().y).toBeCloseTo(held, 1);
    expect(rig.at().z).toBeCloseTo(-18.5, 1);
    // W climbs straight up the wall at a scuttle.
    const start = rig.at().y;
    for (let i = 0; i < 30; i++) rig.step(false, 1);
    expect(rig.at().y - start).toBeGreaterThan(1.8);
    expect(rig.at().y - start).toBeLessThan(3);
    // ...and on over the top onto the roof.
    let mantled = false;
    for (let i = 0; i < 360; i++) mantled ||= rig.step(false, 1).cable?.mantled === true;
    expect(mantled).toBe(true);
    for (let i = 0; i < 60; i++) rig.step();
    expect(rig.at().y).toBeCloseTo(21.34, 1);
    expect(rig.at().z).toBeLessThan(-21.5);
    rig.dispose();
  });

  it('scuttles along a wall to its edge, climbs down to the ground, and kicks off with a jump', async () => {
    // A 12 m wide wall, face at z = -20.
    const rig = await cableRig((world) =>
      world.createBoxBody({
        dynamic: false,
        position: { x: 0, y: 10, z: -25 },
        halfExtents: { x: 6, y: 10, z: 5 },
      }),
    );
    for (let i = 0; i < 20; i++) rig.step();
    rig.fire('left', { x: 0, y: 12, z: -20 });
    for (let i = 0; i < 160; i++) rig.step(i === 10);
    // D: sideways, stopping before the feet would run off the wall's end.
    for (let i = 0; i < 150; i++) expect(rig.step(false, 0, 1).cable?.mode).toBe('cling');
    expect(rig.at().x).toBeGreaterThan(4);
    expect(rig.at().x).toBeLessThan(5.2);
    // Space: legs shove off, out from the wall and up.
    const res = rig.step(true);
    expect(res.cable?.mode).toBe('cling');
    const v = rig.body.rigidBody.linvel();
    expect(v.z).toBeGreaterThan(5);
    expect(v.y).toBeGreaterThan(3);
    expect(rig.step().cable).toBeUndefined();
    rig.dispose();

    // Back on the wall, S walks it down until the feet find the ground.
    const down = await cableRig((world) =>
      world.createBoxBody({
        dynamic: false,
        position: { x: 0, y: 10, z: -25 },
        halfExtents: { x: 6, y: 10, z: 5 },
      }),
    );
    for (let i = 0; i < 20; i++) down.step();
    down.fire('left', { x: 0, y: 9, z: -20 });
    for (let i = 0; i < 160; i++) down.step(i === 10);
    expect(down.step().cable?.mode).toBe('cling');
    let stood = false;
    for (let i = 0; i < 200 && !stood; i++) stood = down.step(false, -1).grounded;
    expect(stood).toBe(true);
    expect(down.at().y).toBeLessThan(2.2);
    down.dispose();
  });

  it('turns the whole machine flat onto the wall it clings to, feet planted on the wall', async () => {
    const world = await PhysicsWorld.create();
    world.createStaticGround(100, 100);
    world.createBoxBody({
      position: { x: 0, y: 10, z: -25 },
      halfExtents: { x: 15, y: 10, z: 5 },
      dynamic: false,
    });
    const scene = new THREE.Scene();
    const canvas = document.createElement('div');
    const input = new InputManager(canvas);
    input.setGameplayEnabled(true);
    const camera = new CameraController(16 / 9, canvas);
    const models = new KestrelModels([new KestrelRig((await parseKestrel(KESTREL_URLS[0]!)).scene)]);
    const player = new PlayerMechProxy(scene, world, input, camera, models);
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
    input.endFrame();
    for (let i = 0; i < 30; i++) tick();
    tap('Space');
    for (let i = 0; i < 200; i++) tick();
    const rig = models.rig;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.root.getWorldQuaternion(new THREE.Quaternion()));
    // Belly to the wall: the model's up is the wall's outward normal.
    expect(up.z).toBeGreaterThan(0.95);
    // Nose up the wall.
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(rig.root.getWorldQuaternion(new THREE.Quaternion()));
    expect(ahead.y).toBeGreaterThan(0.95);
    // Every foot stands on the wall's face, not the ground.
    for (const { leg } of rig.links) {
      const foot = leg.foot.getWorldPosition(new THREE.Vector3());
      expect(foot.z, leg.id).toBeGreaterThan(-20.1);
      expect(foot.z, leg.id).toBeLessThan(-19.3);
      expect(foot.y, leg.id).toBeGreaterThan(0.2);
    }
    expect(player.object3D.position.y).toBeGreaterThan(1);
    // A jump kicks off and the machine rights itself in the air.
    tap('Space');
    for (let i = 0; i < 40; i++) tick();
    up.set(0, 1, 0).applyQuaternion(rig.root.getWorldQuaternion(new THREE.Quaternion()));
    expect(up.y).toBeGreaterThan(0.95);
    player.dispose();
    camera.dispose();
    input.dispose();
    world.dispose();
  });
});
