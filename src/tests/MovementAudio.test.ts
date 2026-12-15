// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AudioManager } from '@/game/audio/AudioManager';
import { BattleAudio } from '@/game/audio/BattleAudio';
import { MechMovementAudio } from '@/game/audio/MechMovementAudio';
import { SOUNDS } from '@/game/audio/SoundBank';
import type { ProxyMovementResult } from '@/game/systems/movement/ProxyMovementSystem';

function makeMovementSnapshot(overrides: Partial<ProxyMovementResult> = {}): ProxyMovementResult {
  return {
    grounded: true,
    boosting: false,
    locomotionState: 'idle',
    jumpPhase: 'none',
    jumpWindupProgress: 0,
    jumpWindupStartedThisStep: false,
    jumpLaunchedThisStep: false,
    planarSpeed: 0,
    verticalSpeedMps: 0,
    groundClearanceMeters: 0,
    gaitPhaseRad: 0,
    velocityX: 0,
    velocityZ: 0,
    yawRateRadPerSec: 0,
    turnRateRadPerSec: 0,
    skid: 0,
    desiredHeadingRad: null,
    supportGroundY: 0,
    terrainPitchDeg: 0,
    terrainRollDeg: 0,
    landingImpactIntensity: 0,
    forwardAccel: 0,
    lateralTurnAccel: 0,
    ...overrides,
  };
}

const anything = expect.any(Object);

describe('Sound clips', () => {
  it('ships every clip as a clean 16-bit mono WAV', () => {
    for (const [name, spec] of Object.entries(SOUNDS)) {
      for (const take of spec.takes) {
        const file = resolve('public/assets/audio', `${take}.wav`);
        expect(existsSync(file), `${name}: ${take}.wav`).toBe(true);
        const bytes = readFileSync(file);
        expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
        expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
        expect(bytes.readUInt16LE(22)).toBe(1);
        expect(bytes.readUInt16LE(34)).toBe(16);
        const samples = (bytes.length - 44) / 2;
        let peak = 0;
        for (let i = 0; i < samples; i += 1)
          peak = Math.max(peak, Math.abs(bytes.readInt16LE(44 + i * 2)));
        // Loud enough to hear, with headroom left so nothing clips.
        expect(peak / 0x8000, take).toBeGreaterThan(0.3);
        expect(peak / 0x8000, take).toBeLessThan(0.99);
        const last = Math.abs(bytes.readInt16LE(44 + (samples - 1) * 2)) / 0x8000;
        if (!('loop' in spec)) expect(last, `${take} ends abruptly`).toBeLessThan(0.02);
      }
    }
  });
});

describe('The pilot’s own machine', () => {
  it('keeps walking quiet on both surfaces and spaces out overlapping servo sounds', () => {
    const audio = new AudioManager();
    const play = vi.spyOn(audio, 'play');
    const movement = new MechMovementAudio(audio);
    const step = { leg: 'FL', mode: 'walk', speed: 9.2, impactIntensity: 0.25 } as const;
    for (const surface of ['terrain', 'hard'] as const) {
      movement.onStepLift(step);
      movement.onFootTouchdown({ ...step, surface });
      movement.update(0.12, makeMovementSnapshot({ planarSpeed: step.speed }));
    }
    movement.onStepLift(step);
    expect(play.mock.calls.map(([id]) => id)).toEqual([
      'servo-a',
      'step-a',
      'step-hard',
      'servo-b',
    ]);
    for (const [, options] of play.mock.calls) {
      expect(options?.volume).toBeGreaterThan(0);
      expect(options?.volume).toBeLessThan(0.2);
    }
    movement.dispose();
    audio.dispose();
  });

  it('plays steps, jumps, skids and the sprint loop', () => {
    const audio = new AudioManager();
    const playSpy = vi.spyOn(audio, 'play');
    const stopSpy = vi.spyOn(audio, 'stop');
    const movementAudio = new MechMovementAudio(audio);
    for (const spec of Object.values(SOUNDS))
      for (const take of spec.takes) expect(audio.hasSound(take)).toBe(true);

    movementAudio.onStepLift({ leg: 'FL', mode: 'walk', speed: 8.5 });
    expect(movementAudio.stats.liftsPlayed).toBe(1);
    expect(playSpy).toHaveBeenCalledWith('servo-a', anything);

    // A pair of feet landing together makes one strike.
    for (const leg of ['FL', 'RR'] as const)
      movementAudio.onFootTouchdown({
        leg,
        mode: 'walk',
        speed: 8.5,
        impactIntensity: 0.25,
        surface: 'terrain',
      });
    expect(movementAudio.stats.stepsPlayed).toBe(1);

    movementAudio.update(
      0.1,
      makeMovementSnapshot({ boosting: true, locomotionState: 'run', planarSpeed: 16.5 }),
    );
    expect(movementAudio.stats.sprintLoopActive).toBe(true);
    expect(playSpy).toHaveBeenCalledWith('sprint-loop', anything);

    movementAudio.onFootTouchdown({
      leg: 'FR',
      mode: 'run',
      speed: 16.5,
      impactIntensity: 0.55,
      surface: 'hard',
    });
    expect(movementAudio.stats.stepsPlayed).toBe(2);
    expect(movementAudio.stats.lastSound).toBe('hardStep');

    movementAudio.onSkid(0.8);
    movementAudio.onSkid(0.8);
    expect(movementAudio.stats.skidsPlayed).toBe(1);

    movementAudio.onFixedMovement(
      makeMovementSnapshot({ jumpPhase: 'windup', jumpWindupStartedThisStep: true }),
    );
    movementAudio.onFixedMovement(
      makeMovementSnapshot({ grounded: false, jumpPhase: 'launch', jumpLaunchedThisStep: true }),
    );
    movementAudio.onFixedMovement(makeMovementSnapshot({ landingImpactIntensity: 0.85 }));
    expect(movementAudio.stats.jumpWindupsPlayed).toBe(1);
    expect(movementAudio.stats.jumpLaunchesPlayed).toBe(1);
    expect(movementAudio.stats.landingsPlayed).toBe(1);
    expect(movementAudio.stats.lastSound).toBe('landHeavy');

    movementAudio.stopContinuous();
    expect(movementAudio.stats.sprintLoopActive).toBe(false);
    expect(stopSpy.mock.calls.some(([id]) => id === 'sprint-loop')).toBe(true);
    movementAudio.dispose();
    audio.dispose();
  });

  it('reloads after the cannon and winds the minigun down after a burst', () => {
    const audio = new AudioManager();
    const playSpy = vi.spyOn(audio, 'play');
    const movementAudio = new MechMovementAudio(audio);
    movementAudio.playCannonFire();
    expect(movementAudio.stats.cannonShotsPlayed).toBe(1);
    expect(playSpy).toHaveBeenCalledWith('cannon-a', anything);
    expect(playSpy).not.toHaveBeenCalledWith('cannon-reload', anything);
    movementAudio.update(0.36, makeMovementSnapshot());
    expect(playSpy).toHaveBeenCalledWith('cannon-reload', anything);

    movementAudio.setMinigun({ spin: 0.02, firing: false });
    expect(playSpy).toHaveBeenCalledWith('minigun-start', anything);
    movementAudio.setMinigun({ spin: 1, firing: true });
    expect(movementAudio.stats.minigunFiring).toBe(true);
    expect(playSpy).toHaveBeenCalledWith('minigun-fire', anything);
    expect(playSpy).not.toHaveBeenCalledWith('minigun-stop', anything);
    movementAudio.setMinigun({ spin: 0.9, firing: false });
    expect(playSpy).toHaveBeenCalledWith('minigun-stop', anything);
    movementAudio.dispose();
    audio.dispose();
  });
});

describe('The battle around the pilot', () => {
  it('delays distant sounds, swaps in their far version and keeps them on their side', () => {
    const audio = new AudioManager();
    const playSpy = vi.spyOn(audio, 'play');
    const battle = new BattleAudio(audio);
    battle.listen({ x: 0, y: 0, z: 0 }, 1, 0);

    battle.blast({ x: 4, y: 0, z: 0 }, 1);
    expect(playSpy).toHaveBeenCalledWith('blast-a', anything);

    playSpy.mockClear();
    battle.blast({ x: 343, y: 0, z: 0 }, 1);
    expect(playSpy).not.toHaveBeenCalled();
    battle.update(0.9);
    expect(playSpy).not.toHaveBeenCalled();
    battle.update(0.2);
    expect(playSpy.mock.calls.map(([id]) => id)).toEqual(['blast-far']);
    expect(playSpy.mock.calls[0]![1]!.pan).toBeGreaterThan(0.6);

    playSpy.mockClear();
    battle.blast({ x: 5000, y: 0, z: 0 }, 1);
    battle.update(20);
    expect(playSpy).not.toHaveBeenCalled();

    // Pausing drops whatever is still on its way.
    battle.tideShot({ x: -200, y: 0, z: 0 }, 1);
    battle.hush();
    battle.update(5);
    expect(playSpy).not.toHaveBeenCalled();
    battle.dispose();
    audio.dispose();
  });

  it('plays open rain outdoors, swaps cleanly under cover, and starts sheltered on resume', () => {
    const audio = new AudioManager();
    const playSpy = vi.spyOn(audio, 'play');
    const stopSpy = vi.spyOn(audio, 'stop');
    const battle = new BattleAudio(audio);

    battle.setWeather(1, false);
    battle.update(0.2);
    expect(playSpy).toHaveBeenCalledWith('rain-loop', anything);
    expect(playSpy).not.toHaveBeenCalledWith('rain-cover-loop', anything);

    playSpy.mockClear();
    stopSpy.mockClear();
    battle.setWeather(1, true);
    battle.update(1);
    expect(playSpy).toHaveBeenCalledWith('rain-cover-loop', anything);
    expect(stopSpy).toHaveBeenCalledWith('rain-loop', undefined);

    stopSpy.mockClear();
    battle.hush();
    expect(stopSpy).toHaveBeenCalledWith('rain-cover-loop', undefined);

    // Resuming while sheltered skips open rain and swells straight into the covered mix.
    playSpy.mockClear();
    battle.setWeather(1, true);
    battle.update(0.2);
    expect(playSpy).toHaveBeenCalledWith('rain-cover-loop', anything);
    expect(playSpy).not.toHaveBeenCalledWith('rain-loop', anything);

    battle.dispose();
    audio.dispose();
  });
});
