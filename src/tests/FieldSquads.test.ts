// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { EnemyUnit, MarchOrders } from '@/game/entities/enemies/EnemyUnit';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { FieldSquads } from '@/game/siege/FieldSquads';
import type { PilotView } from '@/game/siege/TideCommand';

type State = 'patrol' | 'search' | 'tracking' | 'charging';

/** Just the parts of a machine the squad commander reads and writes. */
function machine(area: string, x: number, z: number, id = 'maul', massKg = 1800) {
  const unit = {
    area,
    active: true,
    position: { x, y: 2, z },
    awarenessState: 'patrol' as State,
    orders: null as MarchOrders | null,
    spec: { id, massKg, chassisRideHeight: 1.2, hullRadius: 1.4 },
    informed: null as { x: number; z: number } | null,
    awareness: {
      state: 'patrol' as State,
      holdFire: false,
      profile: { sight: 80 },
      inform(at: { x: number; z: number }) {
        unit.informed = { x: at.x, z: at.z };
      },
    },
  };
  return unit;
}

const openGround = { castRay: () => null } as unknown as PhysicsWorld;
const pilot: PilotView = {
  seat: 0,
  position: new THREE.Vector3(60, 2, 0),
  velocity: new THREE.Vector3(),
  aim: null,
};
const DT = 1 / 60;

function squadsOf(units: ReturnType<typeof machine>[]) {
  return new FieldSquads(
    units.map((unit) => ({ unit: unit as unknown as EnemyUnit, post: { ...unit.position } })),
    openGround,
  );
}

describe('FieldSquads', () => {
  it('groups machines posted near each other in one area', () => {
    const squads = squadsOf([
      machine('Silos', 0, 0),
      machine('Silos', 20, 10),
      machine('Silos', -15, 25),
      machine('Silos', 400, 0),
      machine('Mills', 10, 0),
    ]);
    expect(squads.summary.sizes).toEqual([3, 1, 1]);
  });

  it('sends the whole squad at a pilot one member sees, and opens with a held volley', () => {
    const units = [machine('Silos', 0, 0), machine('Silos', 15, 8), machine('Silos', 5, -12)];
    const squads = squadsOf(units);
    units[0]!.awarenessState = 'tracking';
    squads.step(DT, [pilot]);

    expect(squads.summary.engaged).toBe(1);
    for (const unit of units) {
      expect(unit.orders?.target).toBe(pilot.position);
      // Each heads for its own place round the pilot, along a clear route.
      expect(unit.orders?.path).toHaveLength(1);
      expect(unit.awareness.holdFire).toBe(true);
    }
    // Those that cannot see the pilot turn to where it was seen.
    expect(units[1]!.informed).toEqual({ x: 60, z: 0 });
    const goals = units.map((unit) => unit.orders!.path[0]!);
    expect(new Set(goals.map(({ x, z }) => `${x.toFixed(1)},${z.toFixed(1)}`)).size).toBe(3);

    for (let t = 0; t < 1.3; t += DT) squads.step(DT, [pilot]);
    for (const unit of units) expect(unit.awareness.holdFire).toBe(false);
  });

  it('goes back to patrols once nobody has seen the pilot for a while', () => {
    const units = [machine('Silos', 0, 0), machine('Silos', 15, 8)];
    const squads = squadsOf(units);
    units[0]!.awarenessState = 'tracking';
    squads.step(DT, [pilot]);
    units[0]!.awarenessState = 'patrol';
    for (let t = 0; t < 15; t += DT) squads.step(DT, [pilot]);
    expect(squads.summary.engaged).toBe(0);
    for (const unit of units) expect(unit.orders).toBeNull();
  });

  it('leaves machines alone that another commander has orders for', () => {
    const units = [machine('Silos', 0, 0), machine('Silos', 15, 8)];
    const theirs: MarchOrders = {
      path: [],
      pace: 1,
      target: null,
      shootOnMove: false,
      faceTarget: false,
      nudge: { x: 0, z: 0 },
      elevation: null,
    };
    units[1]!.orders = theirs;
    const squads = squadsOf(units);
    units[0]!.awarenessState = 'tracking';
    squads.step(DT, [pilot]);
    expect(units[1]!.orders).toBe(theirs);
    expect(theirs.target).toBeNull();
  });
});
