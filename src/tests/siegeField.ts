import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import {
  LEGION_CATALOG,
  LEGION_UNIT_IDS,
  type LegionUnitId,
} from '@/game/entities/enemies/LegionCatalog';
import { LEGION_DEPLOYMENTS } from '@/game/entities/enemies/LegionDeployment';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { PILOT_SPAWNS } from '@/game/siege/FortressPlan';
import type { PilotView } from '@/game/siege/LegionCommand';
import { SiegeBattle, type SiegeHooks } from '@/game/siege/SiegeBattle';
import { SIEGE_RESERVES } from '@/game/siege/SiegePlan';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { EngagementSystem } from '@/game/systems/combat/EngagementSystem';
import { SandboxEnvironment } from '@/game/world/environments/SandboxEnvironment';
import { SandboxTerrain } from '@/game/world/terrain/SandboxTerrain';
import type { SiegeNotice } from '@/types/engine';
import { parseKestrel } from './parseKestrel';

const DT = 1 / 60;

/** The real valley, fortress and Legion pool, without a renderer or a player. */
export async function siegeField(options: { pilot?: boolean } = {}) {
  const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);
  const scene = new THREE.Scene();
  const terrain = new SandboxTerrain(scene, physics);
  const environment = new SandboxEnvironment(scene, physics, terrain);
  const artillery = new ArtillerySystem(scene, physics);
  const notices: SiegeNotice[] = [];
  const hurt: number[] = [];
  const shells: { from: THREE.Vector3; to: THREE.Vector3; seconds: number }[] = [];
  let outcome: boolean | null = null;
  let siege: SiegeBattle | null = null;
  const engagement = new EngagementSystem(
    scene,
    physics,
    artillery.effects,
    new THREE.Vector3(0.4, 0.5, -0.7),
    { onStructureHit: (handle, damage, at) => siege?.structureHit(handle, damage, at) },
  );
  engagement.incoming.setCoop(true);
  artillery.onImpact = (impact) => engagement.resolveImpact(impact);
  artillery.bullets.onImpact = (impact) => engagement.resolveBullet(impact);

  const models = {} as Record<LegionUnitId, THREE.Group>;
  for (const id of LEGION_UNIT_IDS) models[id] = (await parseKestrel(LEGION_CATALOG[id].url)).scene;
  const roster = [
    ...LEGION_DEPLOYMENTS,
    ...SIEGE_RESERVES.map((unit, i) => ({
      ...{ unit, threat: 'standard' as const, area: 'Reserve' },
      cfg: { instanceId: `reserve-${i}`, spawn: { x: 8, y: 0, z: -60 - i * 6 } },
    })),
  ];
  const units = roster.map(({ unit, cfg, threat, area }) => {
    const entity = new EnemyUnit(
      scene,
      physics,
      models[unit].clone(),
      { ...cfg, spec: LEGION_CATALOG[unit], threat, area },
      () => null,
    );
    engagement.register(entity);
    return entity;
  });

  const spawn = PILOT_SPAWNS[0]!;
  const pilot: PilotView = {
    seat: 0,
    position: new THREE.Vector3(spawn.x, spawn.y, spawn.z),
    velocity: new THREE.Vector3(),
    aim: new THREE.Vector3(0, 0, -1),
  };
  const pilots = options.pilot ? [pilot] : [];
  const hooks: SiegeHooks = {
    onInfo: () => undefined,
    onNotice: (notice) => notices.push(notice),
    onMap: () => undefined,
    onOver: (won) => (outcome = won),
    onBlast: () => undefined,
    onShell: (from, to, seconds) => shells.push({ from, to: to.clone(), seconds }),
    hurtPilot: (_, damage) => hurt.push(damage),
    wreck: (unit) => engagement.wreck(unit, new THREE.Vector3(0, 0, 1)),
    repairSelf: () => false,
  };
  siege = new SiegeBattle(
    {
      ...{ scene, physics, fortress: environment.fortress, units, effects: artillery.effects },
      ...{ bullets: artillery.bullets, smoke: engagement.smoke, audio: null },
    },
    hooks,
  );
  const battle = siege;

  return {
    ...{ physics, scene, environment, engagement, artillery, units, siege: battle, pilot, pilots },
    ...{ notices, hurt, shells, fortress: environment.fortress },
    get outcome() {
      return outcome;
    },
    /** Runs the battle until a time or a condition. Returns the seconds it took. */
    run(seconds: number, until?: () => boolean): number {
      for (let i = 0; i < seconds * 60; i++) {
        if (until?.()) return i / 60;
        artillery.fixedUpdate(DT);
        for (const unit of units) unit.fixedUpdate(DT);
        engagement.fixedUpdate(DT);
        battle.fixedUpdate(DT, { pilots, self: pilots[0] ?? null, size: 1 });
        physics.step(DT);
        for (const unit of units) unit.update(DT, 1);
        battle.update(DT);
      }
      return seconds;
    },
    dispose() {
      battle.dispose();
      for (const unit of units) unit.dispose();
      engagement.dispose();
      artillery.dispose();
      environment.dispose();
      terrain.dispose();
      physics.dispose();
    },
  };
}
