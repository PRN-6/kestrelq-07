import { describe, expect, it, vi } from 'vitest';
import { AudioManager } from '@/game/audio/AudioManager';
import {
  buildSynthesizedMechAudioBank,
  encodeMonoPcmWavDataUri,
  MECH_SOUND_IDS,
} from '@/game/audio/MechAudioSynthesizer';
import { MechMovementAudio } from '@/game/audio/MechMovementAudio';
import type { ProxyMovementResult } from '@/game/systems/movement/ProxyMovementSystem';

function decodeDataUriBytes(dataUri: string): Uint8Array {
  const b64 = dataUri.replace(/^data:audio\/wav;base64,/, '');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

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

describe('Procedural mechanical movement audio synthesis & playback logic', () => {
  it('synthesizes valid 16-bit PCM WAV data URIs with seamless sprint loop endpoints', () => {
    const sample = encodeMonoPcmWavDataUri(new Float32Array([0, 0.5, -0.5, 0]), 24000);
    const bytes = decodeDataUriBytes(sample);
    const view = new DataView(bytes.buffer);
    const ascii = (offset: number, len: number) =>
      String.fromCharCode(...bytes.subarray(offset, offset + len));

    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint32(24, true)).toBe(24000);
    expect(view.getUint16(34, true)).toBe(16);

    const bank = buildSynthesizedMechAudioBank();
    expect(bank).toHaveLength(Object.keys(MECH_SOUND_IDS).length);

    for (const clip of bank) {
      const wav = decodeDataUriBytes(clip.dataUri);
      expect(wav.length).toBe(44 + clip.sampleCount * 2);
      expect(clip.sampleCount).toBeGreaterThan(2000);
      if (clip.id === MECH_SOUND_IDS.SPRINT_LOOP) {
        const wavView = new DataView(wav.buffer);
        const first = wavView.getInt16(44, true) / 0x8000;
        const last = wavView.getInt16(44 + (clip.sampleCount - 1) * 2, true) / 0x8000;
        expect(Math.abs(first - last)).toBeLessThan(0.08);
      }
    }
  });

  it('triggers walk/run steps, jump windup/launch/landing impacts, and sprint loop cleanly', () => {
    const audio = new AudioManager();
    const playSpy = vi.spyOn(audio, 'play');
    const stopSpy = vi.spyOn(audio, 'stop');
    const movementAudio = new MechMovementAudio(audio);

    for (const id of Object.values(MECH_SOUND_IDS)) {
      expect(audio.hasSound(id)).toBe(true);
    }

    // 1. Walk step lift + touchdown (pair consolidated cleanly inside 45ms window)
    movementAudio.onStepLift({ leg: 'FL', mode: 'walk', speed: 8.5 });
    expect(movementAudio.stats.liftsPlayed).toBe(1);
    expect(playSpy).toHaveBeenCalledWith(MECH_SOUND_IDS.SERVO_LIFT, expect.any(Object));

    movementAudio.onFootTouchdown({
      leg: 'FL',
      mode: 'walk',
      speed: 8.5,
      impactIntensity: 0.25,
      surface: 'terrain',
    });
    movementAudio.onFootTouchdown({
      leg: 'RR',
      mode: 'walk',
      speed: 8.5,
      impactIntensity: 0.25,
      surface: 'terrain',
    });
    expect(movementAudio.stats.stepsPlayed).toBe(1);

    // 2. Advance clock and trigger a sprint step on hard surface + activate sprint loop
    movementAudio.update(
      0.1,
      makeMovementSnapshot({ boosting: true, locomotionState: 'run', planarSpeed: 16.5 }),
    );
    expect(movementAudio.stats.sprintLoopActive).toBe(true);
    expect(playSpy).toHaveBeenCalledWith(MECH_SOUND_IDS.SPRINT_LOOP, expect.any(Object));

    movementAudio.onFootTouchdown({
      leg: 'FR',
      mode: 'run',
      speed: 16.5,
      impactIntensity: 0.55,
      surface: 'hard',
    });
    expect(movementAudio.stats.stepsPlayed).toBe(2);
    expect(movementAudio.stats.lastSoundId).toBe(MECH_SOUND_IDS.STEP_HARD);

    // 3. Jump windup -> launch -> heavy touchdown
    movementAudio.onFixedMovement(
      makeMovementSnapshot({
        locomotionState: 'jump-windup',
        jumpPhase: 'windup',
        jumpWindupStartedThisStep: true,
      }),
    );
    expect(movementAudio.stats.jumpWindupsPlayed).toBe(1);

    movementAudio.onFixedMovement(
      makeMovementSnapshot({
        grounded: false,
        boosting: true,
        locomotionState: 'airborne',
        jumpPhase: 'launch',
        jumpLaunchedThisStep: true,
      }),
    );
    expect(movementAudio.stats.jumpLaunchesPlayed).toBe(1);

    movementAudio.onFixedMovement(
      makeMovementSnapshot({
        grounded: true,
        landingImpactIntensity: 0.85,
      }),
    );
    expect(movementAudio.stats.landingsPlayed).toBe(1);
    expect(movementAudio.stats.lastSoundId).toBe(MECH_SOUND_IDS.LAND_HEAVY);

    // 4. Stopping continuous audio & distant enemy attenuation
    movementAudio.stopContinuous();
    expect(movementAudio.stats.sprintLoopActive).toBe(false);
    expect(stopSpy).toHaveBeenCalledWith(MECH_SOUND_IDS.SPRINT_LOOP);

    movementAudio.playEnemyFootstep(15, 2800);
    expect(movementAudio.stats.enemyStepsPlayed).toBe(1);
    movementAudio.playEnemyFootstep(55, 2800);
    expect(movementAudio.stats.enemyStepsPlayed).toBe(1);

    // 5. Cannon fire -> delayed breech reload -> distance-attenuated shell impact
    movementAudio.playCannonFire();
    expect(movementAudio.stats.cannonShotsPlayed).toBe(1);
    expect(playSpy).toHaveBeenCalledWith(MECH_SOUND_IDS.CANNON_FIRE, expect.any(Object));

    movementAudio.update(0.36, makeMovementSnapshot());
    expect(playSpy).toHaveBeenCalledWith(MECH_SOUND_IDS.CANNON_RELOAD, expect.any(Object));

    movementAudio.playShellImpact(24);
    expect(movementAudio.stats.shellImpactsPlayed).toBe(1);
    expect(playSpy).toHaveBeenCalledWith(MECH_SOUND_IDS.SHELL_IMPACT, expect.any(Object));
    movementAudio.playShellImpact(250);
    expect(movementAudio.stats.shellImpactsPlayed).toBe(1);

    movementAudio.dispose();
    audio.dispose();
  });
});
