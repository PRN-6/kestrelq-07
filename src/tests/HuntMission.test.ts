import { describe, expect, it } from 'vitest';
import {
  BLAST_RADIUS,
  CHARGE_SECONDS,
  FLIGHT_SECONDS,
  HuntMission,
  SCAN_RADIUS,
  SCAN_SECONDS,
  SITES,
  SUPPORT,
  WAKE_RADIUS,
  gridAt,
  waveRadius,
} from '@/game/hunt/HuntMission';
import { decode, encode, type GameMessage } from '@/game/net/messages';

const pilot = (distance: number, seat = 0, heavy = false) => ({
  seat,
  heavy,
  position: { x: SITES[0].x + distance, y: 3, z: SITES[0].z },
});
const fire = { kind: 'fire' as const, ...gridAt(0) };
const scan = { kind: 'scan' as const };

describe('Titan hunt', () => {
  it('only wakes on contact, keeps charging through retreat and fires once after six minutes', () => {
    const m = new HuntMission(0);
    m.step(900, [pilot(WAKE_RADIUS + 1)]);
    expect(m.state.phase).toBe('search');
    m.step(0.05, [pilot(WAKE_RADIUS)]);
    expect(m.state.remaining).toBe(360);
    m.step(CHARGE_SECONDS - 0.01, []);
    expect(m.state.phase).toBe('charging');
    m.step(0.01, [pilot(50)]);
    expect(m.state.phase).toBe('nuke');
    expect(m.order(0, fire, [pilot(20)])).toBe(false);
    expect(waveRadius(FLIGHT_SECONDS)).toBe(0);
    expect(waveRadius(FLIGHT_SECONDS + 2)).toBeGreaterThan(500);
    expect(waveRadius(12)).toBe(BLAST_RADIUS);
    m.step(11, []);
    expect(m.state.phase).toBe('lost');
    m.step(3, [pilot(50)]);
    expect(m.state.flight).toBe(11);
  });
  it('requires a continuous two second local scan, then shares coordinates with the heavy pilot', () => {
    const m = new HuntMission(0),
      team = [pilot(SCAN_RADIUS), pilot(640, 1, true)];
    m.step(1, team);
    expect(m.order(1, scan, team)).toBe(false);
    expect(m.order(1, fire, team)).toBe(false);
    expect(m.order(0, scan, team)).toBe(true);
    m.step(1, team);
    m.step(1, [pilot(SCAN_RADIUS + 1)]);
    expect(m.state.scan).toBe(0);
    expect(m.info(team[1]!.position, 1, true, false).grid).toBeNull();
    expect(m.order(0, scan, team)).toBe(true);
    m.step(SCAN_SECONDS, team);
    expect(m.info(team[1]!.position, 1, true, false)).toMatchObject({
      canFire: true,
      grid: gridAt(0),
    });
    expect(m.order(0, fire, team)).toBe(false);
    expect(m.order(1, { ...fire, east: fire.east + 1 }, team)).toBe(false);
    expect(m.order(1, { ...fire, north: fire.north - 1 }, team)).toBe(false);
    expect(m.order(1, fire, team)).toBe(true);
    expect(m.state.origin.x).toBe(team[1]!.position.x);
    expect(m.order(1, fire, team)).toBe(false);
    m.step(8, []);
    expect(m.state.phase).toBe('won');
  });
  it('falls back to the reserve Bastion when a heavy pilot disconnects and enforces the deadline', () => {
    const m = new HuntMission(0),
      scout = [pilot(100)],
      team = [...scout, pilot(50, 1, true)];
    m.step(0, team);
    m.order(0, scan, team);
    m.step(2, team);
    expect(m.info(scout[0]!.position, 0, true, false).canFire).toBe(false);
    m.step(357, scout);
    expect(m.info(scout[0]!.position, 0, true, false).canFire).toBe(true);
    expect(m.order(0, fire, scout)).toBe(true);
    expect(m.state.origin).toEqual(SUPPORT);
    m.step(3, scout);
    expect(m.state.phase).toBe('strike');
    const late = new HuntMission(0);
    late.step(0, scout);
    late.order(0, scan, scout);
    late.step(2, scout);
    late.step(358, scout);
    expect(late.order(0, fire, scout)).toBe(false);
  });
  it('transports the selected mission, shared state and orders and rejects malformed requests', () => {
    const messages: GameMessage[] = [
      { t: 'start', battle: 2, mode: 'hunt' },
      { t: 'hunt', battle: 2, s: new HuntMission(0).state },
      { t: 'order', battle: 2, action: scan },
      { t: 'order', battle: 2, action: fire },
    ];
    for (const message of messages) expect(decode(JSON.parse(encode(message)))).toEqual(message);
    expect(
      decode({ t: 'order', battle: 1, action: { kind: 'fire', east: null, north: '1' } }),
    ).toBeNull();
    expect(decode({ t: 'hunt', battle: 1, s: { phase: 'fired' } })).toBeNull();
  });
});
