// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { AssetManager } from '@/game/core/AssetManager';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { LEGION_CATALOG } from '@/game/entities/enemies/LegionCatalog';
import { KestrelModels, M1A4_URLS } from '@/game/entities/mech/KestrelRig';
import { RemotePilot } from '@/game/net/RemotePilot';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EngagementSystem, type UnitDamagedEvent } from '@/game/systems/combat/EngagementSystem';
import type { CombatHitInfo } from '@/types/engine';
import { parseKestrel } from './parseKestrel';

const DT = 1 / 60;

describe('Co-op combat, enemy targeting, authority & non-freezing respawns', () => {
  it('targets the nearest living player and routes remote pulse hits without hurting the host', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(140, 140, 2, 0);
    const scene = new THREE.Scene();
    const assets = new AssetManager();
    const model = await parseKestrel(M1A4_URLS[0]!);
    const fallback = new KestrelModels([
      new (await import('@/game/entities/mech/KestrelRig')).KestrelRig(model.scene.clone()),
    ]);

    const hostBody = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 42 }).rigidBody;
    hostBody.setGravityScale(0, true);

    const remote = new RemotePilot(
      { id: 1, name: 'Raiden', mech: 'q07' },
      scene,
      physics,
      assets,
      fallback,
    );
    remote.receive(
      {
        position: [0, 0, 14],
        yaw: 0,
        velocityX: 0,
        velocityZ: 0,
        yawRate: 0,
        grounded: true,
        boosting: false,
        bracing: false,
        hull: 100,
        down: false,
        jumpPhase: 'none',
        windup: 0,
        verticalSpeed: 0,
        clearance: 0,
        gaitPhase: 0,
        terrainPitch: 0,
        terrainRoll: 0,
        forwardAccel: 0,
        turnAccel: 0,
        suspension: 0,
        traverse: 0,
        elevation: 0,
        cables: [
          { state: 'ready', anchor: [0, 0, 0] },
          { state: 'ready', anchor: [0, 0, 0] },
        ],
        skid: 0,
        minigun: { traverse: 0, elevation: 0, spin: 0, firing: false },
      },
      100,
      1000,
    );

    const remoteHits: { seat: number; dmg: number }[] = [];
    const pulsesLaunched: number[] = [];
    const artillery = new ArtillerySystem(scene, physics);
    const engagement = new EngagementSystem(
      scene,
      physics,
      artillery.effects,
      new THREE.Vector3(0, 1, 0),
      {
        onPulseLaunched: () => pulsesLaunched.push(1),
        onRemoteHurt: (seat, dmg) => remoteHits.push({ seat, dmg }),
      },
    );
    engagement.incoming.setCoop(true);
    engagement.incoming.setLocalBodyHandle(hostBody.handle);
    engagement.incoming.setRemoteHitResolver((handle) => (remote.ownsBody(handle) ? 1 : null));

    const spec = LEGION_CATALOG.ameise;
    const hostUnit = new EnemyUnit(
      scene,
      physics,
      (await parseKestrel(spec.url)).scene,
      {
        instanceId: 'ameise-coop',
        spec,
        spawn: { x: 0, y: 0, z: 0 },
        initialYawRad: Math.PI,
      },
      (from) => {
        const candidates = [hostBody.translation(), remote.getPosition()];
        if (!from) return candidates[0]!;
        return candidates.sort(
          (a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z),
        )[0]!;
      },
    );
    engagement.register(hostUnit);
    physics.step(DT);

    // Enemy should spot & shoot the closer remote pilot at z=14 while host stays at z=42 with 100 hull.
    for (let f = 0; f < 160; f++) {
      hostUnit.fixedUpdate(DT);
      engagement.fixedUpdate(DT);
      physics.step(DT);
    }
    expect(pulsesLaunched.length).toBeGreaterThanOrEqual(1);
    expect(remoteHits.length).toBeGreaterThanOrEqual(1);
    expect(remoteHits[0]).toEqual({ seat: 1, dmg: 4 });
    expect(engagement.incoming.status.hull).toBe(100);

    // Now test guest-side non-freezing respawn & remote pulse/hurt handling.
    const guestPhysics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    guestPhysics.createStaticGround(140, 140, 2, 0);
    const guestScene = new THREE.Scene();
    const guestArtillery = new ArtillerySystem(guestScene, guestPhysics);
    let guestRespawns = 0;
    const guestEngagement = new EngagementSystem(
      guestScene,
      guestPhysics,
      guestArtillery.effects,
      new THREE.Vector3(0, 1, 0),
      { onRespawn: () => guestRespawns++ },
    );
    guestEngagement.incoming.setCoop(true);
    // Advance past 5s spawn shield.
    for (let f = 0; f < 310; f++) guestEngagement.incoming.fixedUpdate(DT, []);
    // Spawn a visual pulse + apply lethal authoritative hurt.
    guestEngagement.incoming.spawnRemotePulse({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 1 }, 40);
    guestEngagement.incoming.applyRemoteDamage(100, new THREE.Vector3(0, 1, 14));
    expect(guestEngagement.incoming.disabled).toBe(true);
    // Visual pulse must still advance while local player is downed (battle doesn't freeze).
    expect(guestEngagement.incoming.status.incoming).toBe(1);
    for (let f = 0; f < 179; f++) {
      guestEngagement.fixedUpdate(DT);
      guestPhysics.step(DT);
    }
    expect(guestRespawns).toBe(0);
    expect(guestEngagement.incoming.status.incoming).toBe(0);
    guestEngagement.fixedUpdate(DT);
    expect(guestRespawns).toBe(1);
    expect(guestEngagement.incoming.disabled).toBe(false);

    remote.dispose();
    hostUnit.dispose();
    engagement.dispose();
    artillery.dispose();
    physics.dispose();
    guestEngagement.dispose();
    guestArtillery.dispose();
    guestPhysics.dispose();
    assets.dispose();
  }, 30000);

  it('syncs host damage/kills to guest kinematic units and rejects stale snapshot resurrection', async () => {
    const spec = LEGION_CATALOG.ameise;

    // Host world
    const hostPhysics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    hostPhysics.createStaticGround(120, 120, 2, 0);
    const hostScene = new THREE.Scene();
    const hostArtillery = new ArtillerySystem(hostScene, hostPhysics);
    const hostHudHits: CombatHitInfo[] = [];
    const damagedEvents: UnitDamagedEvent[] = [];
    const hostEngagement = new EngagementSystem(
      hostScene,
      hostPhysics,
      hostArtillery.effects,
      new THREE.Vector3(0, 1, 0),
      {
        onHit: (h) => hostHudHits.push(h),
        onUnitDamaged: (ev) => damagedEvents.push(ev),
      },
    );
    hostArtillery.onImpact = (impact) => hostEngagement.resolveImpact(impact);
    const hostUnit = new EnemyUnit(
      hostScene,
      hostPhysics,
      (await parseKestrel(spec.url)).scene,
      { instanceId: 'ameise-host', spec, spawn: { x: 0, y: 0, z: -20 } },
      () => ({ x: 0, y: 1, z: 20 }),
    );
    hostEngagement.register(hostUnit);

    // Guest world
    const guestPhysics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    guestPhysics.createStaticGround(120, 120, 2, 0);
    const guestScene = new THREE.Scene();
    const guestArtillery = new ArtillerySystem(guestScene, guestPhysics);
    const guestHudHits: CombatHitInfo[] = [];
    const guestEngagement = new EngagementSystem(
      guestScene,
      guestPhysics,
      guestArtillery.effects,
      new THREE.Vector3(0, 1, 0),
      { onHit: (h) => guestHudHits.push(h) },
    );
    const guestUnit = new EnemyUnit(
      guestScene,
      guestPhysics,
      (await parseKestrel(spec.url)).scene,
      { instanceId: 'ameise-guest', spec, spawn: { x: 0, y: 0, z: -20 } },
      () => null,
    );
    guestUnit.setRemoteControlled(true);
    guestEngagement.register(guestUnit);

    // Sync initial host snapshot to guest.
    for (let f = 0; f < 10; f++) {
      hostUnit.fixedUpdate(DT);
      hostPhysics.step(DT);
    }
    const staleSnapshot = hostUnit.networkState();
    guestUnit.applyNetworkState(staleSnapshot);
    guestUnit.fixedUpdate(DT);
    guestPhysics.step(DT);
    guestUnit.update(DT, 1);

    // Guest pilot (seat 1) fires a shot simulated on host.
    const muzzle = new THREE.Vector3(0, spec.chassisRideHeight + 0.15, -8);
    expect(hostArtillery.fire(muzzle, new THREE.Vector3(0, 0, -1), undefined, 1)).toBe(true);
    for (let f = 0; f < 30; f++) {
      hostArtillery.fixedUpdate(DT);
      hostUnit.fixedUpdate(DT);
      hostPhysics.step(DT);
    }

    // Host HUD should NOT show guest's hit marker, but onUnitDamaged emitted by=1.
    expect(hostHudHits).toHaveLength(0);
    expect(damagedEvents).toHaveLength(1);
    const ev = damagedEvents[0]!;
    expect(ev.by).toBe(1);
    expect(ev.remaining).toBeLessThan(spec.integrity);

    // Guest applies authoritative hit and verifies hit-marker fires for byMe=true.
    guestEngagement.applyNetworkHit(
      ev.unitIndex,
      true,
      ev.amount,
      ev.remaining,
      ev.push,
      ev.direct,
    );
    expect(guestHudHits).toHaveLength(1);
    expect(guestUnit.currentIntegrity).toBe(ev.remaining);

    // An older stale snapshot arriving out-of-order must NOT heal the unit back up!
    guestUnit.applyNetworkState(staleSnapshot);
    expect(guestUnit.currentIntegrity).toBe(ev.remaining);

    // Second shot destroys the unit on host and guest.
    expect(hostArtillery.fire(muzzle, new THREE.Vector3(0, 0, -1), undefined, 1)).toBe(true);
    for (let f = 0; f < 30; f++) {
      hostArtillery.fixedUpdate(DT);
      hostUnit.fixedUpdate(DT);
      hostPhysics.step(DT);
    }
    const killEv = damagedEvents[1]!;
    expect(killEv.remaining).toBe(0);
    guestEngagement.applyNetworkHit(
      killEv.unitIndex,
      true,
      killEv.amount,
      killEv.remaining,
      killEv.push,
      killEv.direct,
    );
    expect(guestUnit.isDestroyed).toBe(true);
    expect(guestEngagement.status.hostilesRemaining).toBe(0);

    // Even a stale snapshot cannot resurrect a destroyed unit.
    guestUnit.applyNetworkState(staleSnapshot);
    expect(guestUnit.isDestroyed).toBe(true);

    hostUnit.dispose();
    hostEngagement.dispose();
    hostArtillery.dispose();
    hostPhysics.dispose();
    guestUnit.dispose();
    guestEngagement.dispose();
    guestArtillery.dispose();
    guestPhysics.dispose();
  }, 30000);
});
