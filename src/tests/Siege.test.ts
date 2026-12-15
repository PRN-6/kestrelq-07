// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { FieldBattery } from '@/game/siege/FieldBattery';
import { FORTRESS_PARTS, PILOT_SPAWNS } from '@/game/siege/FortressPlan';
import { gapToPart } from '@/game/siege/TideCommand';
import { NavGrid } from '@/game/siege/NavGrid';
import { SIEGE_RESERVES, staging, WAVES } from '@/game/siege/SiegePlan';
import { TIDE_DEPLOYMENTS } from '@/game/entities/enemies/TideDeployment';
import { MAX_PLAYERS } from '@/game/net/messages';
import { siegeField } from './siegeField';

describe('Siege of Strongpoint Vesper', () => {
  it('gives every lane a way to the bunker and opens new ones through breaches', async () => {
    const field = await siegeField();
    field.run(0.05);
    const nav = new NavGrid(field.physics);
    for (const spawn of PILOT_SPAWNS) expect(nav.isOpen(spawn.x, spawn.z)).toBe(true);
    for (const lane of ['north', 'west', 'east'] as const) {
      const start = staging(lane, 'halberd');
      const from = nav.nearest(start.x, start.z);
      const path = nav.path(from, { x: 5, z: 101 });
      expect(Math.hypot(path.at(-1)!.x - 5, path.at(-1)!.z - 101), lane).toBeLessThan(5);
      [from, ...path].reduce((a, b) => {
        expect(nav.isClear(a, b), `${lane} corner`).toBe(true);
        return b;
      });
    }
    const wall = field.fortress.parts.find((part) => part.plan.side === 'west')!;
    expect(nav.isOpen(wall.plan.x, wall.plan.z)).toBe(false);
    expect(field.fortress.damage(wall, 1e4)).toBe(true);
    field.run(0.05);
    nav.refresh(wall.plan.x, wall.plan.z, 9);
    expect(nav.isOpen(wall.plan.x, wall.plan.z)).toBe(true);
    field.dispose();
  }, 60_000);

  it('has enough machines for every wave, even with a full squad', () => {
    const pool = [...TIDE_DEPLOYMENTS.map(({ unit }) => unit), ...SIEGE_RESERVES];
    for (const { name, squads } of WAVES)
      for (const kind of new Set(squads.map(({ unit }) => unit))) {
        const solo = squads
          .filter(({ unit }) => unit === kind)
          .reduce((sum, { count }) => sum + count, 0);
        expect(solo, `${name}: ${kind}`).toBeLessThanOrEqual(
          pool.filter((unit) => unit === kind).length,
        );
      }
    expect(PILOT_SPAWNS).toHaveLength(MAX_PLAYERS);
  });

  it('fights its way in, breaches the fortress and takes the bunker if nobody stops it', async () => {
    const field = await siegeField();
    const { siege } = field;
    siege.start(false);
    expect(siege.info).toMatchObject({ phase: 'prepare', wave: 1, core: 1, hostiles: 0 });
    expect(field.units.every((unit) => !unit.stationed)).toBe(true);
    field.run(35);
    expect(siege.info).toMatchObject({ phase: 'assault', wave: 1 });
    expect(siege.info!.hostiles).toBe(4);

    // Skip ahead to the last wave. The garrison's guns can't hold it alone.
    const director = (siege as unknown as { director: { wave: number; phase: string } }).director;
    for (const unit of field.units.filter(({ active }) => active)) siege['hooks'].wreck(unit);
    field.run(0.1);
    expect(siege.info).toMatchObject({ phase: 'lull', wave: 2, kills: 4 });
    director.wave = WAVES.length;
    field.run(25);
    expect(siege.info!.phase).toBe('assault');
    expect(field.units.filter(({ active }) => active).length).toBeLessThanOrEqual(14);
    field.run(240, () => siege.decided);
    expect(siege.info).toMatchObject({ phase: 'lost', core: 0 });
    expect(field.shells.length).toBeGreaterThan(8);
    expect(siege.info!.parts.filter((ratio) => ratio === 0).length).toBeGreaterThan(3);
    expect(field.notices.some(({ title }) => /breached/.test(title))).toBe(true);
    field.run(6);
    expect(field.outcome).toBe(false);
    field.dispose();
  }, 120_000);

  it('shells a Juggernaut that stands still, and Fuse sappers blow up beside it', async () => {
    const field = await siegeField({ pilot: true });
    const { siege, pilot, units } = field;
    pilot.position.set(-6, 1.4, 62);
    siege.start(false);
    const director = (siege as unknown as { director: { wave: number; seconds: number } }).director;
    director.wave = 4;
    director.seconds = 0.5;
    field.run(95);
    expect(field.hurt.length).toBeGreaterThan(2);
    const near = field.shells.filter(({ to }) => to.distanceTo(pilot.position) < 10);
    expect(near.length).toBeGreaterThan(2);
    for (const { from, to, seconds } of near) {
      // Long range, and time enough to walk out of the ring.
      expect(from.distanceTo(to)).toBeGreaterThan(40);
      expect(seconds).toBeGreaterThan(3);
    }
    expect(units.filter(({ spec, isDestroyed }) => spec.id === 'fuse' && isDestroyed)).not.toEqual(
      [],
    );
    field.dispose();
  }, 120_000);

  it('wins after the last wave, repairs between waves and starts over clean', async () => {
    const field = await siegeField();
    const { siege, fortress } = field;
    siege.start(false);
    fortress.damage(fortress.core, 2000);
    const wall = fortress.parts.find(({ plan }) => plan.side === 'east')!;
    fortress.damage(wall, 1e4);
    expect(wall.body.isEnabled()).toBe(false);
    for (let wave = 1; wave <= WAVES.length; wave++) {
      field.run(40, () => siege.info!.phase === 'assault');
      expect(siege.info!.wave).toBe(wave);
      field.run(90, () => {
        for (const unit of field.units) if (unit.active) siege['hooks'].wreck(unit);
        return siege.info!.phase !== 'assault';
      });
      if (wave === 1) {
        expect(fortress.core.ratio).toBeGreaterThan(0.6);
        expect(wall.standing).toBe(true);
      }
    }
    expect(siege.info).toMatchObject({ phase: 'won', hostiles: 0 });
    expect(siege.info!.kills).toBe(
      WAVES.flatMap(({ squads }) => squads).reduce((sum, { count }) => sum + count, 0),
    );
    field.run(6);
    expect(field.outcome).toBe(true);
    siege.start(false);
    expect(siege.info).toMatchObject({ phase: 'prepare', wave: 1, kills: 0, core: 1 });
    siege.stop();
    expect(siege.info).toBeNull();
    field.dispose();
  }, 120_000);

  it('shells a Juggernaut in free roam only while a patrol is watching it', () => {
    const unit = (id: string, z: number) =>
      ({
        active: true,
        spec: { id },
        position: { x: 0, y: 0, z },
        awarenessState: 'patrol',
      }) as unknown as EnemyUnit & { awarenessState: string };
    const scout = unit('wisp', -30);
    const guns = [unit('squall', -20), unit('squall', -120), unit('squall', -400)];
    const pilot = { seat: 0, position: new THREE.Vector3(), velocity: new THREE.Vector3() };
    const battery = new FieldBattery();
    const fired: EnemyUnit[] = [];
    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds * 60); i++)
        battery.step(1 / 60, [scout, ...guns], [{ ...pilot, aim: null }], (gun) => fired.push(gun));
    };
    run(30);
    expect(fired).toEqual([]);
    scout.awarenessState = 'tracking';
    run(2);
    expect(fired).toEqual([]);
    run(0.5);
    expect(fired).toEqual([guns[1]]);
    run(0.4);
    expect(fired).toEqual([guns[1], guns[1], guns[1]]);
    run(10);
    expect(fired).toHaveLength(3);
    run(1);
    expect(fired).toHaveLength(4);
    scout.awarenessState = 'search';
    run(0.15);
    scout.awarenessState = 'tracking';
    run(4);
    expect(fired).toHaveLength(4);
  });

  it('keeps its parts apart, so gates and walls never share a spot', () => {
    for (const a of FORTRESS_PARTS) {
      const others = FORTRESS_PARTS.filter((b) => b !== a && b.id !== 'core');
      for (const b of others)
        expect(
          gapToPart(a, { plan: b } as Parameters<typeof gapToPart>[1]),
          `${a.id} in ${b.id}`,
        ).toBeGreaterThan(0.5);
    }
  });
});
