import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CameraController } from '@/game/camera/CameraController';
import { KestrelModels, KestrelRig } from '@/game/entities/mech/KestrelRig';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { PlayerMechProxy } from '@/game/entities/player/PlayerMechProxy';
import { InputManager } from '@/game/input/InputManager';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EnemyAttacks } from '@/game/systems/combat/EnemyAttacks';
import { MECH_ABILITIES, MechAbility, radarContacts } from '@/game/systems/combat/MechAbilities';
import { PLAYER_MECH_IDS, type PlayerMechId } from '@/types/mech';
import { parseKestrel } from './parseKestrel';

const dt = 1 / 60;

async function field(id: PlayerMechId) {
  const spec = PLAYER_MECH_CATALOG[id];
  const scene = new THREE.Scene();
  const canvas = document.createElement('div');
  const input = new InputManager(canvas);
  input.setGameplayEnabled(true);
  const camera = new CameraController(16 / 9, canvas);
  const physics = await PhysicsWorld.create();
  physics.createStaticGround(120, 120, 2, 0);
  const artillery = new ArtillerySystem(scene, physics);
  const rig = new KestrelRig((await parseKestrel(spec.urls[0])).scene);
  const player = new PlayerMechProxy(
    scene,
    physics,
    input,
    camera,
    new KestrelModels([rig]),
    undefined,
    undefined,
    artillery,
    spec,
  );
  artillery.setExcludeBody(player.getExcludeRigidBody());
  camera.setTarget(player);
  camera.cockpitMode.attach(() => player.rig.cameraAnchor);
  camera.thirdPersonMode.face(0, 0);
  const frame = () => {
    player.fixedUpdate(dt);
    artillery.fixedUpdate(dt, player.ability.active('brawler') ? 2 : 1);
    physics.step(dt);
    player.updatePose(dt, 1);
    camera.update(dt, input, physics, 1, false);
    const reticle = player.syncTurretAndReticle(dt);
    input.endFrame();
    return reticle;
  };
  function run(count: number) {
    for (let i = 1; i < count; i++) frame();
    return frame();
  }
  function tap(code: string) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code }));
  }
  function dispose() {
    player.dispose();
    artillery.dispose();
    camera.dispose();
    input.dispose();
    physics.dispose();
  }
  return { player, canvas, camera, physics, artillery, run, tap, dispose };
}

describe('Mech abilities', () => {
  it.each(PLAYER_MECH_IDS)('%s spends one charge and clears it on reset', (id) => {
    const ability = new MechAbility(id);
    expect(ability.step(dt, true)).toBe(id !== 'sniper');
    if (id === 'sniper') return;
    expect(ability.step(dt, true)).toBe(false);
    if (id === 'missile') {
      expect(ability.armed).toBe(true);
      expect(ability.burstCount(3)).toBe(8);
      expect(ability.burstCount(3)).toBe(3);
    }
    const { duration, cooldown } = MECH_ABILITIES[id];
    expect(ability.step(duration + 0.01, true)).toBe(false);
    expect(ability.active(id)).toBe(false);
    expect(ability.step(cooldown, true)).toBe(true);
    ability.reset();
    expect(ability.snapshot()).toEqual({ activeSeconds: 0, cooldownSeconds: 0, armed: false });
  });

  it('keeps scout contact bearings camera-relative and drops wrecks and distant hulls', () => {
    const unit = (x: number, active = true) => ({
      active,
      position: { x, y: 0, z: 0 },
      spec: { id: 'squall' },
    });
    const contacts = radarContacts(
      [unit(30, false), unit(-200), unit(401)],
      new THREE.Vector3(),
      Math.PI / 2,
      400,
    );
    expect(contacts).toHaveLength(1);
    expect(contacts[0]!.x).toBeCloseTo(0);
    expect(contacts[0]).toMatchObject({ y: -0.5, artillery: true });
  });

  it('zooms both views, hits a 600 m target, kicks up and settles before the next shot', async () => {
    const f = await field('sniper');
    try {
      const box = f.physics.createBoxBody({
        position: { x: 1.4, y: 2.7, z: -600 },
        halfExtents: { x: 1, y: 0.85, z: 1 },
        dynamic: false,
      });
      const impact = vi.fn();
      f.artillery.onImpact = impact;
      f.run(50);
      const base = f.camera.camera.projectionMatrix.elements[5];
      f.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 2 }));
      const aimed = f.run(40);
      expect(aimed).toMatchObject({ thermal: true, scopeZoom: 4, aligned: true });
      expect(aimed.rangeMeters).toBeGreaterThan(580);
      for (const stop of [8, 12, 12]) {
        f.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
        expect(f.run(18).scopeZoom).toBe(stop);
        expect(f.camera.camera.projectionMatrix.elements[5] / base).toBeCloseTo(stop, 1);
      }
      f.tap('KeyT');
      expect(f.run(2).thermal).toBe(false);
      const direction = () => f.camera.getAimDirection(new THREE.Vector3()).y;
      f.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
      f.run(1);
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
      expect(direction()).toBeGreaterThan(0.045);
      expect(f.player.getExcludeRigidBody()!.linvel().z).toBeGreaterThan(6);
      f.run(75);
      expect(direction()).toBeCloseTo(0, 3);
      f.run(65);
      expect(impact).toHaveBeenCalledWith(
        expect.objectContaining({ bodyHandle: box.rigidBody.handle }),
      );
      f.camera.setMode('cockpit');
      f.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
      f.tap('KeyT');
      expect(f.run(20)).toMatchObject({ scopeZoom: 8, thermal: true });
      f.tap('Digit2');
      expect(f.run(20)).toMatchObject({ scopeZoom: 0, thermal: false });
      f.tap('Digit1');
      f.run(5);
      window.dispatchEvent(new MouseEvent('mouseup', { button: 2 }));
      expect(f.run(30)).toMatchObject({ scopeZoom: 0, thermal: false });
    } finally {
      f.dispose();
    }
  }, 30000);

  it('clears a seized minigun and suspends heat until Cold feed expires', async () => {
    const f = await field('q07');
    try {
      f.player.selectWeapon('minigun');
      f.player.minigun.heat = 1;
      f.player.minigun.overheated = true;
      f.tap('KeyR');
      f.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
      expect(f.run(80)).toMatchObject({ overheated: false, heat: 0, spin: 1 });
      expect(f.run(250).heat).toBeGreaterThan(0);
    } finally {
      f.dispose();
    }
  }, 30000);

  it('shortens the flak reload without accelerating the shot simulation', async () => {
    const f = await field('brawler');
    try {
      f.run(30);
      f.tap('KeyR');
      f.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
      f.run(25);
      expect(f.artillery.totalShotsFired).toBe(2);
    } finally {
      f.dispose();
    }
  }, 30000);

  it('relays all eight Tempest rockets and keeps the trigger on cooldown', async () => {
    const f = await field('missile');
    try {
      const shot = vi.fn();
      f.artillery.onLocalShot = shot;
      f.run(35);
      f.tap('KeyR');
      expect(f.run(1).ability.armed).toBe(true);
      f.canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
      f.run(1);
      window.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
      expect(f.run(60).ability.armed).toBe(false);
      expect(shot).toHaveBeenCalledTimes(8);
      expect(f.artillery.isReady).toBe(false);
      expect(f.artillery.totalShotsFired).toBe(1);
    } finally {
      f.dispose();
    }
  }, 30000);

  it('dashes forward without movement input and returns to normal speed', async () => {
    const f = await field('striker');
    try {
      f.run(30);
      f.tap('KeyR');
      f.run(18);
      expect(f.player.speedMps).toBeGreaterThan(32);
      f.run(110);
      expect(f.player.speedMps).toBeLessThan(1);
    } finally {
      f.dispose();
    }
  }, 30000);

  it('reduces both local and co-op damage during Bulwark and clears the effect on reset', async () => {
    const f = await field('juggernaut');
    const defense = new EnemyAttacks(new THREE.Group(), f.physics, f.artillery.effects, {});
    try {
      defense.fixedUpdate(7, []);
      f.tap('KeyR');
      f.run(1);
      defense.applyAbility(f.player.ability, dt);
      defense.hurt(20, new THREE.Vector3());
      defense.applyRemoteDamage(20, new THREE.Vector3());
      expect(defense.status.hull).toBe(90);
      defense.reset();
      defense.fixedUpdate(7, []);
      defense.hurt(40, new THREE.Vector3());
      expect(defense.status.hull).toBe(60);
      const repair = new MechAbility('skirmisher');
      for (let tick = 0; tick < 360; tick++) {
        repair.step(dt, tick === 0);
        defense.applyAbility(repair, dt);
      }
      expect(defense.status.hull).toBe(85);
    } finally {
      defense.dispose();
      f.dispose();
    }
  });
});
