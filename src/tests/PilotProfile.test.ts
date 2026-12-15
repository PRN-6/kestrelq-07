import { beforeEach, describe, expect, it } from 'vitest';
import { EventBus } from '@/game/core/EventBus';
import { attachPilotRecorder } from '@/game/profile/PilotRecorder';
import {
  DISTRICT_NAMES,
  decodeBackup,
  emptyRecord,
  encodeBackup,
  sanitizeRecord,
} from '@/game/profile/pilotRecord';
import { PILOT_STORAGE_KEY, currentPilotRecord, usePilotStore } from '@/stores/usePilotStore';
import type { EngineEventMap, SiegeInfo } from '@/types/engine';
import type { PlayerMechId } from '@/types/mech';

function siege(phase: SiegeInfo['phase'], wave: number): SiegeInfo {
  return {
    phase,
    wave,
    waves: 6,
    waveName: 'Test',
    seconds: 0,
    hostiles: 0,
    kills: 0,
    elapsed: 0,
    core: 1,
    parts: [],
    shells: 0,
    repairing: false,
  };
}

function hit(name: string, destroyed: boolean) {
  return {
    unitId: 'x',
    name,
    damage: 100,
    integrityRatio: destroyed ? 0 : 0.5,
    direct: true,
    destroyed,
  };
}

describe('pilot record backup codes', () => {
  it('round-trips a full record', () => {
    const record = sanitizeRecord({
      ...emptyRecord(1_700_000_000_000),
      selectedMech: 'sniper',
      fieldedMechs: ['q07', 'sniper'],
      careerKills: 42,
      killsByClass: { wisp: 10, colossus: 2 },
      siegeWins: 3,
      siegeLosses: 1,
      bestWave: 6,
      clearedDistricts: [DISTRICT_NAMES[0], DISTRICT_NAMES[3]],
    });
    const code = encodeBackup(record);
    expect(code.startsWith('KSTR1-')).toBe(true);
    const back = decodeBackup(`  ${code.slice(0, 20)}\n${code.slice(20)}  `);
    expect(back).toEqual({ ok: true, record });
  });

  it('rejects damaged or foreign codes', () => {
    const code = encodeBackup({ ...emptyRecord(), careerKills: 5 });
    const body = code.slice(6, code.indexOf('.'));
    const flipped = body.slice(0, 4) + (body[4] === 'A' ? 'B' : 'A') + body.slice(5);
    expect(decodeBackup(code.replace(body, flipped)).ok).toBe(false);
    expect(decodeBackup(code.slice(0, -1) + (code.endsWith('0') ? '1' : '0'))).toEqual({
      ok: false,
      reason: 'checksum',
    });
    expect(decodeBackup('hello')).toEqual({ ok: false, reason: 'format' });
    expect(decodeBackup('KSTR1-@@@.abc')).toEqual({ ok: false, reason: 'format' });
  });

  it('drops values this build does not know and clamps the rest', () => {
    const now = 1_800_000_000_000;
    const clean = sanitizeRecord(
      {
        selectedMech: 'unknown-rig',
        fieldedMechs: ['scout', 'nope', 'scout'],
        careerKills: -4,
        killsByClass: { wisp: 3.7, phantom: 9, maul: -2 },
        siegeWins: Number.NaN,
        bestWave: 1e9,
        clearedDistricts: ['Nowhere', DISTRICT_NAMES[1]],
        startedAt: now + 1,
      },
      now,
    );
    expect(clean.selectedMech).toBe('q07');
    expect(clean.fieldedMechs).toEqual(['scout']);
    expect(clean.killsByClass).toEqual({ wisp: 3 });
    expect(clean.careerKills).toBe(3);
    expect(clean.siegeWins).toBe(0);
    expect(clean.bestWave).toBe(99);
    expect(clean.clearedDistricts).toEqual([DISTRICT_NAMES[1]]);
    expect(clean.startedAt).toBe(now);
  });
});

describe('pilot recorder', () => {
  let events: EventBus<EngineEventMap>;
  let mech: PlayerMechId;
  let stop: () => void;

  beforeEach(() => {
    localStorage.clear();
    usePilotStore.getState().reset();
    events = new EventBus<EngineEventMap>();
    mech = 'juggernaut';
    stop = attachPilotRecorder(events, () => mech);
  });

  it('keeps the selected rig and every rig taken into play', () => {
    expect(usePilotStore.getState().selectedMech).toBe('juggernaut');
    events.emit('phase:changed', { previous: 'menu', current: 'playing' });
    mech = 'scout';
    events.emit('mech:changed', { mechId: 'scout' });
    events.emit('phase:changed', { previous: 'menu', current: 'playing' });
    events.emit('phase:changed', { previous: 'paused', current: 'playing' });
    const pilot = usePilotStore.getState();
    expect(pilot.selectedMech).toBe('scout');
    expect(pilot.fieldedMechs).toEqual(['juggernaut', 'scout']);
    stop();
  });

  it('counts own kills by class and ignores hits that leave the machine standing', () => {
    events.emit('combat:hit', hit('WISP', true));
    events.emit('combat:hit', hit('COLOSSUS', false));
    events.emit('combat:hit', hit('COLOSSUS', true));
    events.emit('combat:hit', hit('MYSTERY', true));
    const pilot = usePilotStore.getState();
    expect(pilot.careerKills).toBe(3);
    expect(pilot.killsByClass).toEqual({ wisp: 1, colossus: 1 });
    stop();
  });

  it('records waves held, and each siege result once', () => {
    events.emit('battle:mode', { mode: 'siege' });
    events.emit('siege:changed', siege('prepare', 1));
    events.emit('siege:changed', siege('assault', 1));
    events.emit('siege:changed', siege('lull', 2));
    events.emit('siege:changed', siege('assault', 3));
    expect(usePilotStore.getState().bestWave).toBe(2);
    events.emit('siege:changed', siege('lost', 3));
    events.emit('siege:changed', siege('lost', 3));
    events.emit('battle:mode', { mode: 'siege' });
    events.emit('siege:changed', siege('assault', 6));
    events.emit('siege:changed', siege('won', 6));
    events.emit('siege:changed', siege('won', 6));
    const pilot = usePilotStore.getState();
    expect(pilot.siegeLosses).toBe(1);
    expect(pilot.siegeWins).toBe(1);
    expect(pilot.bestWave).toBe(6);
    stop();
  });

  it('clears a district only after seeing it held during a patrol', () => {
    const [a, b] = DISTRICT_NAMES as [string, string];
    const map = (occupied: string[]) => ({
      position: { x: 0, y: 0, z: 0 },
      heading: 0,
      allies: [],
      occupied: new Set(occupied),
      sector: null,
      repairing: false,
    });
    events.emit('patrol:map', map([]));
    expect(usePilotStore.getState().clearedDistricts).toEqual([]);
    events.emit('battle:mode', { mode: 'patrol' });
    events.emit('patrol:map', map([a, 'Central Crossing']));
    events.emit('patrol:map', map(['Central Crossing']));
    events.emit('patrol:map', map([]));
    expect(usePilotStore.getState().clearedDistricts).toEqual([a]);
    events.emit('patrol:map', map([b]));
    events.emit('battle:mode', { mode: 'siege' });
    events.emit('patrol:map', map([]));
    expect(usePilotStore.getState().clearedDistricts).toEqual([a]);
    stop();
  });

  it('saves to this browser and survives a reload of the record', () => {
    events.emit('combat:hit', hit('MAUL', true));
    const saved = JSON.parse(localStorage.getItem(PILOT_STORAGE_KEY) ?? '{}');
    expect(saved.state.careerKills).toBe(1);
    expect(saved.state.killsByClass).toEqual({ maul: 1 });
    expect(saved.state.selectMech).toBeUndefined();
    usePilotStore.getState().restore(sanitizeRecord(saved.state));
    expect(currentPilotRecord().careerKills).toBe(1);
    stop();
  });
});
