import type { AudioManager } from '@/game/audio/AudioManager';
import {
  buildSynthesizedMechAudioBank,
  MECH_SOUND_IDS,
  type MechSoundId,
} from '@/game/audio/MechAudioSynthesizer';
import type {
  FootTouchdownEvent,
  StepLiftEvent,
} from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import type { ProxyMovementResult } from '@/game/systems/movement/ProxyMovementSystem';
import { clamp, damp } from '@/utils/math';

export interface MechMovementAudioStats {
  stepsPlayed: number;
  liftsPlayed: number;
  jumpWindupsPlayed: number;
  jumpLaunchesPlayed: number;
  landingsPlayed: number;
  enemyStepsPlayed: number;
  cannonShotsPlayed: number;
  shellImpactsPlayed: number;
  sprintLoopActive: boolean;
  lastSoundId: MechSoundId | null;
}

/**
 * Coordinates mechanical footsteps, hydraulic servo swings, jump windup/launch bursts,
 * velocity-scaled touchdown shock impacts, and adaptive sprint turbine audio via AudioManager.
 */
export class MechMovementAudio {
  readonly stats: MechMovementAudioStats = {
    stepsPlayed: 0,
    liftsPlayed: 0,
    jumpWindupsPlayed: 0,
    jumpLaunchesPlayed: 0,
    landingsPlayed: 0,
    enemyStepsPlayed: 0,
    cannonShotsPlayed: 0,
    shellImpactsPlayed: 0,
    sprintLoopActive: false,
    lastSoundId: null,
  };

  private readonly audio: AudioManager;
  private sprintSoundId: number | null = null;
  private sprintLevel = 0;
  private elapsedSec = 0;
  private lastStepTimeSec = -1;
  private lastLiftTimeSec = -1;
  private lastEnemyStepTimeSec = -1;
  private landingSuppressUntilSec = -1;
  private reloadCueTimerSec = -1;
  private variantFlip = false;
  private disposed = false;

  constructor(audioManager: AudioManager) {
    this.audio = audioManager;
    const bank = buildSynthesizedMechAudioBank();
    for (const clip of bank) {
      this.audio.registerSound(clip.id, clip.dataUri, {
        category: 'sfx',
        loop: clip.loop,
        volume: clip.volume,
      });
    }
  }

  onFixedMovement(movement: ProxyMovementResult): void {
    if (this.disposed) {
      return;
    }

    if (movement.jumpWindupStartedThisStep) {
      this.trigger(MECH_SOUND_IDS.JUMP_WINDUP, { volume: 0.9, rate: 1.0 });
      this.stats.jumpWindupsPlayed += 1;
    }

    if (movement.jumpLaunchedThisStep) {
      this.trigger(MECH_SOUND_IDS.JUMP_LAUNCH, {
        volume: movement.boosting ? 1.0 : 0.86,
        rate: movement.boosting ? 1.08 : 0.98,
      });
      this.stats.jumpLaunchesPlayed += 1;
    }

    if (movement.landingImpactIntensity > 0) {
      const heavy = movement.landingImpactIntensity >= 0.45;
      const clip = heavy ? MECH_SOUND_IDS.LAND_HEAVY : MECH_SOUND_IDS.LAND_LIGHT;
      const vol = clamp(0.45 + movement.landingImpactIntensity * 0.65, 0.4, 1.15);
      const rate = clamp(1.06 - movement.landingImpactIntensity * 0.14, 0.85, 1.1);
      this.trigger(clip, { volume: vol, rate });
      this.landingSuppressUntilSec = this.elapsedSec + 0.09;
      this.stats.landingsPlayed += 1;
    }
  }

  onStepLift(event: StepLiftEvent): void {
    if (this.disposed || this.elapsedSec < this.landingSuppressUntilSec) {
      return;
    }
    if (this.elapsedSec - this.lastLiftTimeSec < 0.075) {
      return;
    }
    this.lastLiftTimeSec = this.elapsedSec;
    const isRun = event.mode === 'run';
    const legJitter = event.leg === 'FL' || event.leg === 'RR' ? 0.97 : 1.03;
    this.trigger(MECH_SOUND_IDS.SERVO_LIFT, {
      volume: isRun ? 0.9 : 0.68,
      rate: (isRun ? 1.16 : 0.96) * legJitter,
    });
    this.stats.liftsPlayed += 1;
  }

  onFootTouchdown(event: FootTouchdownEvent): void {
    if (this.disposed || this.elapsedSec < this.landingSuppressUntilSec) {
      return;
    }
    // Consolidate near-simultaneous diagonal/bound partner impacts cleanly into one primary strike.
    if (this.elapsedSec - this.lastStepTimeSec < 0.045) {
      return;
    }
    this.lastStepTimeSec = this.elapsedSec;
    this.variantFlip = !this.variantFlip;

    const isRun = event.mode === 'run';
    let clip: MechSoundId;
    if (event.surface === 'hard') {
      clip = MECH_SOUND_IDS.STEP_HARD;
    } else if (isRun) {
      clip = this.variantFlip ? MECH_SOUND_IDS.RUN_STEP_A : MECH_SOUND_IDS.RUN_STEP_B;
    } else {
      clip = this.variantFlip ? MECH_SOUND_IDS.WALK_STEP_A : MECH_SOUND_IDS.WALK_STEP_B;
    }

    const speedRatio = clamp(event.speed / 17.5, 0.2, 1);
    const legPitchBias = event.leg === 'FL' || event.leg === 'FR' ? 1.03 : 0.96;
    const microDetune = this.variantFlip ? 1.02 : 0.97;
    const vol = clamp((isRun ? 0.85 : 0.72) * (0.68 + speedRatio * 0.35), 0.35, 1.1);

    this.trigger(clip, {
      volume: vol,
      rate: legPitchBias * microDetune * (isRun ? 1.04 : 0.98),
    });
    this.stats.stepsPlayed += 1;
  }

  playCannonFire(): void {
    if (this.disposed) {
      return;
    }
    this.variantFlip = !this.variantFlip;
    this.trigger(MECH_SOUND_IDS.CANNON_FIRE, {
      volume: 1.0,
      rate: this.variantFlip ? 0.97 : 1.03,
    });
    this.reloadCueTimerSec = 0.34;
    this.stats.cannonShotsPlayed += 1;
  }

  playRemoteCannonFire(distanceMeters: number): void {
    if (this.disposed || distanceMeters > 240) {
      return;
    }
    const atten = clamp(1 - distanceMeters / 240, 0.06, 1);
    this.variantFlip = !this.variantFlip;
    this.trigger(MECH_SOUND_IDS.CANNON_FIRE, {
      volume: clamp(atten * atten * 0.9 + 0.08, 0.08, 0.95),
      rate: this.variantFlip ? 0.95 : 1.01,
    });
  }

  /** `pitch` below 1 turns the impact into a deeper, longer explosion. */
  playShellImpact(distanceMeters: number, pitch = 1): void {
    if (this.disposed || distanceMeters > 190) {
      return;
    }
    const atten = clamp(1 - distanceMeters / 190, 0.08, 1);
    const rate = clamp(1.06 - (distanceMeters / 190) * 0.22, 0.82, 1.08);
    this.trigger(MECH_SOUND_IDS.SHELL_IMPACT, {
      volume: clamp(atten * atten * 0.95 + 0.12, 0.12, 1.0),
      rate: rate * pitch,
    });
    this.stats.shellImpactsPlayed += 1;
  }

  /** Tonnes of dead machine meeting the ground. */
  playWreckCrash(distanceMeters: number, massKg: number): void {
    if (this.disposed || distanceMeters > 120) return;
    const atten = clamp(1 - distanceMeters / 120, 0, 1);
    const weight = clamp(massKg / 4800, 0.3, 1.2);
    this.trigger(MECH_SOUND_IDS.STEP_HARD, {
      volume: clamp(atten * atten * (0.5 + weight * 0.5), 0, 1),
      rate: 0.78 - weight * 0.2,
    });
  }

  playEnemyFootstep(distanceMeters: number, massKg: number): void {
    if (this.disposed || distanceMeters > 38) {
      return;
    }
    if (this.elapsedSec - this.lastEnemyStepTimeSec < 0.11) {
      return;
    }
    this.lastEnemyStepTimeSec = this.elapsedSec;
    const atten = clamp(1 - distanceMeters / 38, 0, 1);
    const weightGain = clamp(massKg / 3200, 0.45, 1.15);
    const rate = clamp(1.12 - weightGain * 0.24, 0.78, 1.15);
    this.trigger(MECH_SOUND_IDS.STEP_HARD, {
      volume: atten * atten * 0.42 * weightGain,
      rate,
    });
    this.stats.enemyStepsPlayed += 1;
  }

  update(dt: number, movement: ProxyMovementResult): void {
    if (this.disposed) {
      return;
    }
    this.elapsedSec += dt;
    if (this.reloadCueTimerSec > 0) {
      this.reloadCueTimerSec = Math.max(0, this.reloadCueTimerSec - dt);
      if (this.reloadCueTimerSec === 0) {
        this.reloadCueTimerSec = -1;
        this.trigger(MECH_SOUND_IDS.CANNON_RELOAD, { volume: 0.72, rate: 1.0 });
      }
    }

    const wantsSprintHum =
      movement.boosting || (movement.jumpPhase === 'launch' && movement.planarSpeed > 8);
    const targetLevel = wantsSprintHum
      ? clamp(0.45 + (movement.planarSpeed / 17.5) * 0.65, 0.3, 1.1)
      : 0;
    this.sprintLevel = damp(this.sprintLevel, targetLevel, targetLevel > 0 ? 10 : 14, dt);

    if (this.sprintLevel > 0.04) {
      if (!this.stats.sprintLoopActive) {
        this.sprintSoundId = this.audio.play(MECH_SOUND_IDS.SPRINT_LOOP, {
          volume: this.sprintLevel,
          rate: 0.9,
        });
        this.stats.sprintLoopActive = true;
      } else if (this.sprintSoundId !== null) {
        const rate = 0.88 + clamp(movement.planarSpeed / 17.5, 0, 1) * 0.3;
        this.audio.setSoundVolume(MECH_SOUND_IDS.SPRINT_LOOP, this.sprintLevel, this.sprintSoundId);
        this.audio.setSoundRate(MECH_SOUND_IDS.SPRINT_LOOP, rate, this.sprintSoundId);
      }
    } else if (this.stats.sprintLoopActive) {
      this.stopContinuous();
    }
  }

  stopContinuous(): void {
    this.sprintLevel = 0;
    this.stats.sprintLoopActive = false;
    if (this.sprintSoundId !== null) {
      this.audio.stop(MECH_SOUND_IDS.SPRINT_LOOP, this.sprintSoundId);
      this.sprintSoundId = null;
    } else {
      this.audio.stop(MECH_SOUND_IDS.SPRINT_LOOP);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopContinuous();
  }

  private trigger(id: MechSoundId, options: { volume: number; rate: number }): void {
    this.stats.lastSoundId = id;
    this.audio.play(id, options);
  }
}
