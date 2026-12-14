import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { AudioManager } from '@/game/audio/AudioManager';
import { BattleAudio } from '@/game/audio/BattleAudio';
import { MechMovementAudio } from '@/game/audio/MechMovementAudio';
import { CameraController } from '@/game/camera/CameraController';
import {
  KestrelModels,
  KestrelRig,
  KESTREL_URLS,
  M1A4_URLS,
} from '@/game/entities/mech/KestrelRig';
import { PlayerMechProxy } from '@/game/entities/player/PlayerMechProxy';
import { InputManager } from '@/game/input/InputManager';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { parseKestrel } from './parseKestrel';

describe('Main artillery cannon firing, ballistics, and mechanical recoil', () => {
  it('simulates swept shell flight, crate blast impulse, cooldown, and disposal', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(120, 120, 2, 0);

    // Target wall ahead along -Z and a nearby dynamic crate within blast radius
    physics.createBoxBody({
      position: { x: 0, y: 2, z: -20 },
      halfExtents: { x: 4, y: 2, z: 0.75 },
      dynamic: false,
    });
    const dynamicCrate = physics.createBoxBody({
      position: { x: 2.4, y: 0.65, z: -18.2 },
      halfExtents: { x: 0.65, y: 0.65, z: 0.65 },
      dynamic: true,
      mass: 60,
    });

    const scene = new THREE.Scene();
    const artillery = new ArtillerySystem(scene, physics);
    const impacts: THREE.Vector3[] = [];
    artillery.onImpact = (ev) => {
      impacts.push(ev.point.clone());
    };

    const muzzlePos = new THREE.Vector3(0, 2.2, -3.5);
    const barrelDir = new THREE.Vector3(0, 0.01, -1).normalize();
    expect(artillery.isReady).toBe(true);
    expect(artillery.fire(muzzlePos, barrelDir)).toBe(true);
    expect(artillery.isReady).toBe(false);
    expect(artillery.totalShotsFired).toBe(1);
    expect(artillery.activeShellsCount).toBe(1);

    // Cooldown rejects immediate second shot
    expect(artillery.fire(muzzlePos, barrelDir)).toBe(false);

    const crateInitialPos = dynamicCrate.rigidBody.translation();
    const dt = 1 / 60;
    for (let step = 0; step < 30; step += 1) {
      artillery.fixedUpdate(dt);
      physics.step(dt);
      artillery.update(dt, 1);
    }

    expect(impacts.length).toBe(1);
    expect(impacts[0]!.z).toBeCloseTo(-19.25, 0);
    expect(artillery.activeShellsCount).toBe(0);

    const crateAfterPos = dynamicCrate.rigidBody.translation();
    const displacement = Math.hypot(
      crateAfterPos.x - crateInitialPos.x,
      crateAfterPos.z - crateInitialPos.z,
    );
    expect(displacement).toBeGreaterThan(0.15);

    // Wait out remaining cooldown (0.85s total)
    for (let step = 0; step < 30; step += 1) {
      artillery.fixedUpdate(dt);
      physics.step(dt);
    }
    expect(artillery.isReady).toBe(true);
    expect(artillery.cooldownRatio).toBeCloseTo(1, 5);
    expect(artillery.fire(muzzlePos, barrelDir)).toBe(true);
    expect(artillery.totalShotsFired).toBe(2);

    artillery.dispose();
    expect(artillery.activeShellsCount).toBe(0);
    expect(artillery.group.parent).toBeNull();
    physics.dispose();
  });

  it('triggers barrel recoil, chassis pitch kick, Rapier velocity pushback, and cannon audio from LMB', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(120, 120, 2, 0);

    // Target crate ahead along -Z at ~18m
    physics.createBoxBody({
      position: { x: 0, y: 1.5, z: -18 },
      halfExtents: { x: 2.5, y: 1.5, z: 0.75 },
      dynamic: false,
    });

    const loaded = await parseKestrel(M1A4_URLS[0]!);
    const models = new KestrelModels([
      new KestrelRig(loaded.scene),
      new KestrelRig(loaded.scene.clone()),
      new KestrelRig(loaded.scene.clone()),
    ]);

    const canvas = document.createElement('div');
    const input = new InputManager(canvas);
    input.setGameplayEnabled(true);
    const cameraController = new CameraController(16 / 9, canvas);
    const audioManager = new AudioManager();
    const playSpy = vi.spyOn(audioManager, 'play');
    const movementAudio = new MechMovementAudio(audioManager);
    const battleAudio = new BattleAudio(audioManager);

    const scene = new THREE.Scene();
    const artillery = new ArtillerySystem(scene, physics);
    const impactDistances: number[] = [];
    artillery.onImpact = ({ point }) => {
      const p = player.getPositionSnapshot();
      const d = Math.hypot(point.x - p.x, point.y - p.y, point.z - p.z);
      impactDistances.push(d);
      battleAudio.blast(point);
    };

    const player = new PlayerMechProxy(
      scene,
      physics,
      input,
      cameraController,
      models,
      undefined,
      movementAudio,
      artillery,
    );
    artillery.setExcludeBody(player.getExcludeRigidBody());
    cameraController.setTarget(player);

    const dt = 1 / 60;
    // Settle onto ground suspension and aim camera forward
    for (let i = 0; i < 30; i += 1) {
      player.fixedUpdate(dt);
      artillery.fixedUpdate(dt);
      physics.step(dt);
      player.update(dt, 1);
      artillery.update(dt, 1);
      cameraController.update(dt, input, physics, 1, false);
      input.endFrame();
    }

    const body = player.getExcludeRigidBody()!;
    const preFireVelZ = body.linvel().z;

    // Fire main artillery via Left Mouse Button on target element
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    player.fixedUpdate(dt);
    artillery.fixedUpdate(dt);
    physics.step(dt);
    player.update(dt, 1);
    artillery.update(dt, 1);
    input.endFrame();

    expect(artillery.totalShotsFired).toBe(1);
    expect(movementAudio.stats.cannonShotsPlayed).toBe(1);
    expect(playSpy).toHaveBeenCalledWith('cannon-a', expect.any(Object));

    // Verify barrel recoiled back along local +Z, chassis rocked back, and Rapier body kicked back (+Z)
    const recoilNode = player.rig.barrelElevationPivot.getObjectByName('Weapon_Recoil')!;
    expect(recoilNode.position.z).toBeGreaterThan(0.12);
    expect(recoilNode.position.z).toBeLessThanOrEqual(0.181);
    expect(player.rig.chassis.rotation.x).toBeGreaterThan(0.015);
    expect(body.linvel().z - preFireVelZ).toBeGreaterThan(0.75);

    // Release mouse and step forward until impact and delayed breech reload cue occur
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
    for (let i = 0; i < 36; i += 1) {
      player.fixedUpdate(dt);
      artillery.fixedUpdate(dt);
      physics.step(dt);
      player.update(dt, 1);
      artillery.update(dt, 1);
      battleAudio.update(dt);
      input.endFrame();
    }

    expect(impactDistances.length).toBeGreaterThanOrEqual(1);
    expect(battleAudio.stats.blasts).toBeGreaterThanOrEqual(1);
    expect(playSpy).toHaveBeenCalledWith('cannon-reload', expect.any(Object));
    expect(playSpy).toHaveBeenCalledWith('blast-a', expect.any(Object));
    // Barrel should have recovered smoothly toward 0
    expect(recoilNode.position.z).toBeLessThan(0.04);

    artillery.dispose();
    player.dispose();
    movementAudio.dispose();
    audioManager.dispose();
    cameraController.dispose();
    input.dispose();
    physics.dispose();
    expect(physics.bodyCount).toBe(0);
  }, 30000);

  it.each([
    { name: 'M1A4 Juggernaut', url: M1A4_URLS[0]! },
    { name: 'Q-07 Kestrel', url: KESTREL_URLS[0]! },
  ])(
    'frames $name chassis & turret clear of center crosshair and converges turret onto raycast',
    async ({ url }) => {
      const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
      physics.createStaticGround(160, 160, 2, 0);

      // Tall target billboard directly downrange along over-shoulder camera line (x = +1.85, z = -22)
      physics.createBoxBody({
        position: { x: 1.85, y: 2.0, z: -22 },
        halfExtents: { x: 2.0, y: 2.0, z: 0.5 },
        dynamic: false,
      });

      const loaded = await parseKestrel(url);
      const models = new KestrelModels([
        new KestrelRig(loaded.scene),
        new KestrelRig(loaded.scene.clone()),
        new KestrelRig(loaded.scene.clone()),
      ]);

      const canvas = document.createElement('div');
      const input = new InputManager(canvas);
      input.setGameplayEnabled(true);
      const cameraController = new CameraController(16 / 9, canvas);
      const scene = new THREE.Scene();
      const artillery = new ArtillerySystem(scene, physics);

      const impacts: THREE.Vector3[] = [];
      artillery.onImpact = (ev) => {
        impacts.push(ev.point.clone());
      };

      const player = new PlayerMechProxy(
        scene,
        physics,
        input,
        cameraController,
        models,
        undefined,
        undefined,
        artillery,
      );
      artillery.setExcludeBody(player.getExcludeRigidBody());
      cameraController.setTarget(player);

      const dt = 1 / 60;
      let lastReticle = player.syncTurretAndReticle(dt, 1280, 720);
      for (let i = 0; i < 45; i += 1) {
        player.fixedUpdate(dt);
        artillery.fixedUpdate(dt);
        physics.step(dt);
        player.updatePose(dt, 1);
        artillery.update(dt, 1);
        cameraController.update(dt, input, physics, 1, false);
        lastReticle = player.syncTurretAndReticle(dt, 1280, 720);
        input.endFrame();
      }

      // 1. Mech chassis & turret stay cleanly to the lower-left of screen center (crosshair unobstructed)
      const chassisWorld = new THREE.Vector3();
      player.rig.chassis.getWorldPosition(chassisWorld);
      const chassisNdc = chassisWorld.clone().project(cameraController.camera);
      expect(chassisNdc.x).toBeLessThan(-0.08);
      expect(chassisNdc.y).toBeLessThan(-0.08);

      const turretWorld = new THREE.Vector3();
      player.rig.turretPivot.getWorldPosition(turretWorld);
      const turretNdc = turretWorld.clone().project(cameraController.camera);
      expect(turretNdc.x).toBeLessThan(-0.06);

      // 2. Raycast detected target wall & turret + barrel bore converged cleanly onto screen center reticle
      expect(lastReticle.rangeMeters).not.toBeNull();
      expect(lastReticle.rangeMeters!).toBeGreaterThan(15);
      expect(lastReticle.rangeMeters!).toBeLessThan(26);
      expect(lastReticle.aligned).toBe(true);
      expect(Math.abs(lastReticle.gunOffsetPxX)).toBeLessThan(8);
      expect(Math.abs(lastReticle.gunOffsetPxY)).toBeLessThan(8);

      // 3. Fire shell and verify physical impact lands right on the crosshair target wall (x ~ +1.85, z ~ -21.5)
      expect(player.fireArtillery()).toBe(true);
      for (let i = 0; i < 30; i += 1) {
        player.fixedUpdate(dt);
        artillery.fixedUpdate(dt);
        physics.step(dt);
        player.updatePose(dt, 1);
        artillery.update(dt, 1);
        cameraController.update(dt, input, physics, 1, false);
        player.syncTurretAndReticle(dt, 1280, 720);
      }

      expect(impacts.length).toBe(1);
      expect(impacts[0]!.z).toBeCloseTo(-21.5, 0);
      // Lateral parallax between camera (+1.85m right) and muzzle (x=0) should converge squarely onto the crosshair ray (x = 1.85m)!
      expect(Math.abs(impacts[0]!.x - 1.85)).toBeLessThan(0.35);

      artillery.dispose();
      player.dispose();
      cameraController.dispose();
      input.dispose();
      physics.dispose();
      expect(physics.bodyCount).toBe(0);
    },
    30000,
  );

  it('activates precision ADS zoom and optical reticle telemetry while holding RMB (even before pointer lock)', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(120, 120, 2, 0);

    const loaded = await parseKestrel(M1A4_URLS[0]!);
    const models = new KestrelModels([
      new KestrelRig(loaded.scene),
      new KestrelRig(loaded.scene.clone()),
      new KestrelRig(loaded.scene.clone()),
    ]);

    const canvas = document.createElement('div');
    const input = new InputManager(canvas);
    input.setGameplayEnabled(true);
    const cameraController = new CameraController(16 / 9, canvas);
    const scene = new THREE.Scene();

    const player = new PlayerMechProxy(scene, physics, input, cameraController, models);
    cameraController.setTarget(player);

    const dt = 1 / 60;
    for (let i = 0; i < 30; i += 1) {
      player.fixedUpdate(dt);
      physics.step(dt);
      player.updatePose(dt, 1);
      cameraController.update(dt, input, physics, 1, false);
      player.syncTurretAndReticle(dt, 1280, 720);
      input.endFrame();
    }

    const baseFov = cameraController.camera.fov;
    const baseDist = cameraController.camera.position.distanceTo(player.object3D.position);
    expect(baseFov).toBeCloseTo(ENGINE_CONFIG.camera.fovDegrees, 0);

    // Press and hold Right Mouse Button (Mouse2) without pointer lock active
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 2 }));
    let adsReticle = player.syncTurretAndReticle(dt, 1280, 720);
    for (let i = 0; i < 45; i += 1) {
      player.fixedUpdate(dt);
      physics.step(dt);
      player.updatePose(dt, 1);
      cameraController.update(dt, input, physics, 1, false);
      adsReticle = player.syncTurretAndReticle(dt, 1280, 720);
      input.endFrame();
    }

    const adsDist = cameraController.camera.position.distanceTo(player.object3D.position);
    expect(adsReticle.aiming).toBe(true);
    expect(cameraController.camera.fov).toBeLessThan(baseFov - 14);
    expect(adsDist).toBeLessThan(baseDist - 2.0);

    // Turret remains cleanly clear to the left of center crosshair while zoomed in
    const turretWorld = new THREE.Vector3();
    player.rig.turretPivot.getWorldPosition(turretWorld);
    expect(turretWorld.clone().project(cameraController.camera).x).toBeLessThan(-0.05);

    // Release Right Mouse Button and verify smooth zoom recovery
    window.dispatchEvent(new MouseEvent('mouseup', { button: 2 }));
    for (let i = 0; i < 50; i += 1) {
      player.fixedUpdate(dt);
      physics.step(dt);
      player.updatePose(dt, 1);
      cameraController.update(dt, input, physics, 1, false);
      adsReticle = player.syncTurretAndReticle(dt, 1280, 720);
      input.endFrame();
    }

    expect(adsReticle.aiming).toBe(false);
    expect(cameraController.camera.fov).toBeGreaterThan(baseFov - 2);

    player.dispose();
    cameraController.dispose();
    input.dispose();
    physics.dispose();
    expect(physics.bodyCount).toBe(0);
  }, 30000);
});
