import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { KestrelRig, KESTREL_URLS } from '@/game/entities/mech/KestrelRig';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { QuadrupedLocomotionSystem } from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import { ProxyMovementSystem } from '@/game/systems/movement/ProxyMovementSystem';
import { LEG_IDS } from '@/types/mech';
import { parseKestrel } from './parseKestrel';

describe('Quadruped suspension physics & walking locomotion', () => {
  it('supports suspension equilibrium, stepped platform climbing, crate pushing, and jump/landing physics', async () => {
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(60, 60, 2, 0);

    // 0.5m stepped platform ahead (-Z) and a dynamic crate at -Z
    physics.createBoxBody({
      position: { x: 0, y: 0.25, z: -6 },
      halfExtents: { x: 4, y: 0.25, z: 3 },
      dynamic: false,
    });
    const crate = physics.createBoxBody({
      position: { x: 0, y: 0.65, z: -12 },
      halfExtents: { x: 0.65, y: 0.65, z: 0.65 },
      dynamic: true,
      mass: 110,
    });

    const mechBody = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 0 });
    const movement = new ProxyMovementSystem(physics);
    const dt = 1 / 60;

    // 1. Settle onto ground suspension
    let lastResult = movement.step(
      mechBody.rigidBody,
      mechBody.collider,
      { moveX: 0, moveY: 0, boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
      dt,
    );
    for (let i = 0; i < 45; i += 1) {
      lastResult = movement.step(
        mechBody.rigidBody,
        mechBody.collider,
        { moveX: 0, moveY: 0, boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
        dt,
      );
      physics.step(dt);
    }

    expect(lastResult.grounded).toBe(true);
    expect(mechBody.rigidBody.translation().y).toBeCloseTo(
      ENGINE_CONFIG.playerProxy.chassisHoverHeight,
      1,
    );

    // 2. Walk forward onto the 0.5m platform
    for (let i = 0; i < 65; i += 1) {
      lastResult = movement.step(
        mechBody.rigidBody,
        mechBody.collider,
        { moveX: 0, moveY: 1, boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
        dt,
      );
      physics.step(dt);
    }

    expect(lastResult.supportGroundY).toBeGreaterThan(0.35);
    expect(mechBody.rigidBody.translation().y).toBeGreaterThan(
      ENGINE_CONFIG.playerProxy.chassisHoverHeight + 0.3,
    );

    // 3. Continue walking forward into the dynamic crate and verify physical push
    const initialCrateZ = crate.rigidBody.translation().z;
    for (let i = 0; i < 60; i += 1) {
      lastResult = movement.step(
        mechBody.rigidBody,
        mechBody.collider,
        { moveX: 0, moveY: 1, boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
        dt,
      );
      physics.step(dt);
    }
    expect(crate.rigidBody.translation().z).toBeLessThan(initialCrateZ - 0.5);
    expect(lastResult.planarSpeed).toBeGreaterThan(0);

    // 4. Jump and verify airborne arc + landing impact signal
    movement.step(
      mechBody.rigidBody,
      mechBody.collider,
      { moveX: 0, moveY: 0, boostHeld: false, jumpPressed: true, cameraYawRad: 0 },
      dt,
    );
    physics.step(dt);

    let sawAirborne = false;
    let maxImpact = 0;
    for (let i = 0; i < 140; i += 1) {
      lastResult = movement.step(
        mechBody.rigidBody,
        mechBody.collider,
        { moveX: 0, moveY: 0, boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
        dt,
      );
      physics.step(dt);
      if (!lastResult.grounded) sawAirborne = true;
      if (lastResult.landingImpactIntensity > maxImpact) {
        maxImpact = lastResult.landingImpactIntensity;
      }
    }

    expect(sawAirborne).toBe(true);
    expect(maxImpact).toBeGreaterThan(0.1);
    expect(lastResult.grounded).toBe(true);

    physics.dispose();
  });

  it.each([{ name: 'Q-07 Kestrel', url: KESTREL_URLS[0]! }])(
    'drives diagonal walking gait, terrain stepping, and coaxial hydraulics on $name',
    async ({ url }) => {
      const { scene } = await parseKestrel(url);
      const rig = new KestrelRig(scene);
      const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
      physics.createStaticGround(60, 60, 2, 0);

      // Place a 0.45m step under front-left & front-right landing corridor (-Z)
      physics.createBoxBody({
        position: { x: 0, y: 0.225, z: -3.2 },
        halfExtents: { x: 4, y: 0.225, z: 1.5 },
        dynamic: false,
      });

      const locomotion = new QuadrupedLocomotionSystem(physics);
      const rootPos = new THREE.Vector3(0, 0, 0);
      rig.root.position.copy(rootPos);
      locomotion.reset(rig, rootPos, 0);

      // Confirm rest soles start grounded at y = 0
      locomotion.update(rig, {
        dt: 1 / 60,
        rootPosition: rootPos,
        chassisYawRad: 0,
        velocityX: 0,
        velocityZ: 0,
        yawRateRadPerSec: 0,
        grounded: true,
        boosting: false,
        suspensionCompressionMeters: 0,
        terrainPitchDeg: 0,
        terrainRollDeg: 0,
        forwardAccel: 0,
        lateralTurnAccel: 0,
        landingImpactIntensity: 0,
      });
      for (const link of rig.links) {
        const soleMinY = new THREE.Box3().setFromObject(link.sole, true).min.y;
        expect(Math.abs(soleMinY)).toBeLessThan(0.02);
      }

      // Walk forward for 1.2 seconds and verify active gait + diagonal stability + hydraulic alignment
      let sawStepping = false;
      let maxSimultaneousSwings = 0;
      const dt = 1 / 60;
      const speed = 8.0;

      for (let step = 0; step < 72; step += 1) {
        rootPos.z -= speed * dt;
        rig.root.position.copy(rootPos);
        rig.root.updateMatrixWorld(true);

        locomotion.update(rig, {
          dt,
          rootPosition: rootPos,
          chassisYawRad: 0,
          velocityX: 0,
          velocityZ: -speed,
          yawRateRadPerSec: 0,
          grounded: true,
          boosting: false,
          suspensionCompressionMeters: 0,
          terrainPitchDeg: 0,
          terrainRollDeg: 0,
          forwardAccel: 0,
          lateralTurnAccel: 0,
          landingImpactIntensity: 0,
        });

        const activeSwings = locomotion.getSteppingLegsCount();
        if (activeSwings > 0) sawStepping = true;
        maxSimultaneousSwings = Math.max(maxSimultaneousSwings, activeSwings);

        // Verify hydraulic pistons remain coaxial throughout stride
        for (const link of rig.links) {
          const rodPos = link.rod.getWorldPosition(new THREE.Vector3());
          const sleevePos = link.sleeve.getWorldPosition(new THREE.Vector3());
          const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(
            link.sleeve.getWorldQuaternion(new THREE.Quaternion()),
          );
          const travel = rodPos.clone().sub(sleevePos).normalize();
          expect(dir.dot(travel)).toBeCloseTo(1, 3);
        }
      }

      expect(sawStepping).toBe(true);
      // Diagonal gait keeps at most 2 legs airborne simultaneously during normal walking
      expect(maxSimultaneousSwings).toBeLessThanOrEqual(2);

      // Verify feet never drifted behind into NaN and remain near chassis
      for (const id of LEG_IDS) {
        const footPos = locomotion.getFootWorldPosition(id);
        expect(Number.isFinite(footPos.x)).toBe(true);
        expect(footPos.distanceTo(rootPos)).toBeLessThan(5.0);
      }

      physics.dispose();
    },
    30000,
  );

  it('distinguishes walk diagonal trot vs. run bounding gallop physics and emits step/touchdown events', async () => {
    const { scene } = await parseKestrel(KESTREL_URLS[0]!);
    const rig = new KestrelRig(scene);
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(120, 120, 2, 0);

    const mechBody = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 0 });
    const movement = new ProxyMovementSystem(physics);
    const locomotion = new QuadrupedLocomotionSystem(physics, mechBody.rigidBody);

    const lifts: Array<{ leg: string; mode: string }> = [];
    const drops: Array<{ leg: string; mode: string; surface: string }> = [];
    locomotion.onStepLift = (ev) => lifts.push({ leg: ev.leg, mode: ev.mode });
    locomotion.onFootTouchdown = (ev) =>
      drops.push({ leg: ev.leg, mode: ev.mode, surface: ev.surface });

    const rootPos = new THREE.Vector3(0, 0, 0);
    locomotion.reset(rig, rootPos, 0);

    const dt = 1 / 60;
    // Settle idle
    for (let i = 0; i < 30; i += 1) {
      movement.step(
        mechBody.rigidBody,
        mechBody.collider,
        { moveX: 0, moveY: 0, boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
        dt,
      );
      physics.step(dt);
    }

    // 1. Walk phase: verify walk speed ceiling, diagonal stance, and walk step callbacks
    let walkMaxSpeed = 0;
    let walkMeanY = 0;
    let walkMaxSimultaneous = 0;
    for (let i = 0; i < 65; i += 1) {
      const res = movement.step(
        mechBody.rigidBody,
        mechBody.collider,
        { moveX: 0, moveY: 1, boostHeld: false, jumpPressed: false, cameraYawRad: 0 },
        dt,
      );
      physics.step(dt);
      walkMaxSpeed = Math.max(walkMaxSpeed, res.planarSpeed);
      walkMeanY += mechBody.rigidBody.translation().y;

      const p = mechBody.rigidBody.translation();
      rootPos.set(p.x, res.supportGroundY, p.z);
      rig.root.position.copy(rootPos);
      rig.root.updateMatrixWorld(true);
      locomotion.update(rig, {
        dt,
        rootPosition: rootPos,
        chassisYawRad: 0,
        velocityX: res.velocityX,
        velocityZ: res.velocityZ,
        yawRateRadPerSec: res.yawRateRadPerSec,
        grounded: res.grounded,
        boosting: res.boosting,
        suspensionCompressionMeters:
          p.y - ENGINE_CONFIG.playerProxy.chassisHoverHeight - res.supportGroundY,
        terrainPitchDeg: res.terrainPitchDeg,
        terrainRollDeg: res.terrainRollDeg,
        forwardAccel: res.forwardAccel,
        lateralTurnAccel: res.lateralTurnAccel,
        landingImpactIntensity: res.landingImpactIntensity,
        jumpPhase: res.jumpPhase,
        jumpWindupProgress: res.jumpWindupProgress,
        verticalSpeedMps: res.verticalSpeedMps,
        groundClearanceMeters: res.groundClearanceMeters,
        gaitPhaseRad: res.gaitPhaseRad,
      });
      walkMaxSimultaneous = Math.max(walkMaxSimultaneous, locomotion.getSteppingLegsCount());
    }
    walkMeanY /= 65;

    expect(walkMaxSpeed).toBeGreaterThan(7.5);
    expect(walkMaxSpeed).toBeLessThan(10.5);
    expect(walkMaxSimultaneous).toBeLessThanOrEqual(2);
    expect(lifts.some((e) => e.mode === 'walk')).toBe(true);
    expect(drops.some((e) => e.mode === 'walk' && e.surface === 'terrain')).toBe(true);

    // 2. Run / Sprint bound phase: lower sprint crouch, much faster top speed, and run callbacks
    let runMaxSpeed = 0;
    let runMeanY = 0;
    let sawRunningLift = false;
    let sawRunningDrop = false;
    for (let i = 0; i < 75; i += 1) {
      const res = movement.step(
        mechBody.rigidBody,
        mechBody.collider,
        { moveX: 0, moveY: 1, boostHeld: true, jumpPressed: false, cameraYawRad: 0 },
        dt,
      );
      physics.step(dt);
      runMaxSpeed = Math.max(runMaxSpeed, res.planarSpeed);
      runMeanY += mechBody.rigidBody.translation().y;

      const p = mechBody.rigidBody.translation();
      rootPos.set(p.x, res.supportGroundY, p.z);
      rig.root.position.copy(rootPos);
      rig.root.updateMatrixWorld(true);
      locomotion.update(rig, {
        dt,
        rootPosition: rootPos,
        chassisYawRad: 0,
        velocityX: res.velocityX,
        velocityZ: res.velocityZ,
        yawRateRadPerSec: res.yawRateRadPerSec,
        grounded: res.grounded,
        boosting: res.boosting,
        suspensionCompressionMeters:
          p.y - ENGINE_CONFIG.playerProxy.chassisHoverHeight - res.supportGroundY,
        terrainPitchDeg: res.terrainPitchDeg,
        terrainRollDeg: res.terrainRollDeg,
        forwardAccel: res.forwardAccel,
        lateralTurnAccel: res.lateralTurnAccel,
        landingImpactIntensity: res.landingImpactIntensity,
        jumpPhase: res.jumpPhase,
        jumpWindupProgress: res.jumpWindupProgress,
        verticalSpeedMps: res.verticalSpeedMps,
        groundClearanceMeters: res.groundClearanceMeters,
        gaitPhaseRad: res.gaitPhaseRad,
      });
      if (lifts.some((e) => e.mode === 'run')) sawRunningLift = true;
      if (drops.some((e) => e.mode === 'run')) sawRunningDrop = true;
    }
    runMeanY /= 75;

    expect(runMaxSpeed).toBeGreaterThan(15.5);
    expect(runMeanY).toBeLessThan(walkMeanY - 0.08);
    expect(sawRunningLift).toBe(true);
    expect(sawRunningDrop).toBe(true);

    physics.dispose();
  }, 30000);

  it('executes jump windup squat, launch/apex/descent leg poses, and boosted long-jump physics', async () => {
    const { scene } = await parseKestrel(KESTREL_URLS[0]!);
    const rig = new KestrelRig(scene);
    const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
    physics.createStaticGround(160, 160, 2, 0);

    const runJumpSim = (boosted: boolean) => {
      const body = physics.createQuadrupedChassisBody({ x: 0, y: 1.48, z: 0 });
      const move = new ProxyMovementSystem(physics);
      const loco = new QuadrupedLocomotionSystem(physics, body.rigidBody);
      const root = new THREE.Vector3(0, 0, 0);
      loco.reset(rig, root, 0);

      const dt = 1 / 60;
      for (let i = 0; i < 30; i += 1) {
        move.step(
          body.rigidBody,
          body.collider,
          {
            moveX: 0,
            moveY: boosted ? 1 : 0,
            boostHeld: boosted,
            jumpPressed: false,
            cameraYawRad: 0,
          },
          dt,
        );
        physics.step(dt);
      }

      const idleChassisY = body.rigidBody.translation().y;
      let minWindupY = idleChassisY;
      let sawWindup = false;
      let sawLaunch = false;
      let sawApex = false;
      let sawDescent = false;
      let peakHeight = 0;
      let launchFootRelY = 0;
      let launchPushY = Infinity;
      let apexFootRelY = 0;
      let landingImpact = 0;

      for (let i = 0; i < 160; i += 1) {
        const res = move.step(
          body.rigidBody,
          body.collider,
          {
            moveX: 0,
            moveY: boosted ? 1 : 0,
            boostHeld: boosted,
            jumpPressed: i === 0,
            cameraYawRad: 0,
          },
          dt,
        );
        physics.step(dt);
        const pos = body.rigidBody.translation();

        const visualRootY = res.grounded
          ? res.supportGroundY
          : pos.y - ENGINE_CONFIG.playerProxy.chassisHoverHeight;
        root.set(pos.x, visualRootY, pos.z);
        rig.root.position.copy(root);
        rig.root.updateMatrixWorld(true);

        const comp = res.grounded
          ? pos.y - ENGINE_CONFIG.playerProxy.chassisHoverHeight - visualRootY
          : 0;

        loco.update(rig, {
          dt,
          rootPosition: root,
          chassisYawRad: 0,
          velocityX: res.velocityX,
          velocityZ: res.velocityZ,
          yawRateRadPerSec: res.yawRateRadPerSec,
          grounded: res.grounded,
          boosting: res.boosting,
          suspensionCompressionMeters: comp,
          terrainPitchDeg: res.terrainPitchDeg,
          terrainRollDeg: res.terrainRollDeg,
          forwardAccel: res.forwardAccel,
          lateralTurnAccel: res.lateralTurnAccel,
          landingImpactIntensity: res.landingImpactIntensity,
          jumpPhase: res.jumpPhase,
          jumpWindupProgress: res.jumpWindupProgress,
          verticalSpeedMps: res.verticalSpeedMps,
          groundClearanceMeters: res.groundClearanceMeters,
          gaitPhaseRad: res.gaitPhaseRad,
        });

        peakHeight = Math.max(peakHeight, pos.y);
        landingImpact = Math.max(landingImpact, res.landingImpactIntensity);

        if (res.jumpPhase === 'windup') {
          sawWindup = true;
          minWindupY = Math.min(minWindupY, pos.y);
        } else if (res.jumpPhase === 'launch') {
          // The first frame still shoves on the ground; then the legs extend down.
          if (!sawLaunch) launchPushY = loco.getFootWorldPosition('FL').y;
          launchFootRelY = Math.min(
            sawLaunch ? launchFootRelY : Infinity,
            loco.getFootWorldPosition('FL').y - root.y,
          );
          sawLaunch = true;
        } else if (res.jumpPhase === 'apex') {
          sawApex = true;
          apexFootRelY = Math.max(apexFootRelY, loco.getFootWorldPosition('FL').y - root.y);
        } else if (res.jumpPhase === 'descent') {
          sawDescent = true;
        }

        // Verify pistons remain coaxial across all airborne poses
        for (const link of rig.links) {
          const rodPos = link.rod.getWorldPosition(new THREE.Vector3());
          const sleevePos = link.sleeve.getWorldPosition(new THREE.Vector3());
          const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(
            link.sleeve.getWorldQuaternion(new THREE.Quaternion()),
          );
          const travel = rodPos.clone().sub(sleevePos).normalize();
          expect(dir.dot(travel)).toBeCloseTo(1, 3);
        }
      }

      physics.removeRigidBody(body.rigidBody);
      return {
        idleChassisY,
        minWindupY,
        sawWindup,
        sawLaunch,
        sawApex,
        sawDescent,
        peakHeight,
        launchFootRelY,
        launchPushY,
        apexFootRelY,
        landingImpact,
      };
    };

    const normal = runJumpSim(false);
    expect(normal.sawWindup).toBe(true);
    expect(normal.minWindupY).toBeLessThan(normal.idleChassisY - 0.04);
    expect(normal.sawLaunch).toBe(true);
    expect(normal.sawApex).toBe(true);
    expect(normal.sawDescent).toBe(true);
    expect(normal.apexFootRelY).toBeGreaterThan(normal.launchFootRelY + 0.12);
    expect(Math.abs(normal.launchPushY)).toBeLessThan(0.03);
    expect(normal.landingImpact).toBeGreaterThan(0.2);

    const boosted = runJumpSim(true);
    expect(boosted.peakHeight).toBeGreaterThan(normal.peakHeight + 0.45);
    expect(boosted.landingImpact).toBeGreaterThan(0.25);

    physics.dispose();
  }, 30000);
});
