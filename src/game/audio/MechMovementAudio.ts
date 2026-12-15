import type { AudioManager } from '@/game/audio/AudioManager';
import { SoundBank, type LoopVoice, type SoundName } from '@/game/audio/SoundBank';
import type {
  FootTouchdownEvent,
  StepLiftEvent,
} from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import type { ProxyMovementResult } from '@/game/systems/movement/ProxyMovementSystem';
import { clamp, damp } from '@/utils/math';

const TOP_SPEED = 17.5;

export interface MechMovementAudioStats {
  stepsPlayed: number;
  liftsPlayed: number;
  jumpWindupsPlayed: number;
  jumpLaunchesPlayed: number;
  landingsPlayed: number;
  skidsPlayed: number;
  cannonShotsPlayed: number;
  sprintLoopActive: boolean;
  minigunFiring: boolean;
  lastSound: SoundName | null;
}

/** What the nose gun is doing, for its motor and its muzzle. */
export interface MinigunSoundState {
  /** Barrel speed, 0 at rest and 1 ready to fire. */
  readonly spin: number;
  readonly firing: boolean;
}

/**
 * The pilot's own machine: steel toes, leg servos, the power pack, jumps,
 * skids and both weapons. Nothing here has a position, because the listener
 * sits right on top of it.
 */
export class MechMovementAudio {
  readonly stats: MechMovementAudioStats = {
    stepsPlayed: 0,
    liftsPlayed: 0,
    jumpWindupsPlayed: 0,
    jumpLaunchesPlayed: 0,
    landingsPlayed: 0,
    skidsPlayed: 0,
    cannonShotsPlayed: 0,
    sprintLoopActive: false,
    minigunFiring: false,
    lastSound: null,
  };

  private readonly bank: SoundBank;
  private readonly sprint: LoopVoice;
  private readonly spin: LoopVoice;
  private readonly burst: LoopVoice;
  private sprintLevel = 0;
  private elapsedSec = 0;
  private lastStepTimeSec = -1;
  private lastLiftTimeSec = -1;
  private lastSkidTimeSec = -1;
  private landingSuppressUntilSec = -1;
  private reloadCueTimerSec = -1;
  private lastSpin = 0;
  private variantFlip = false;
  private disposed = false;

  constructor(audioManager: AudioManager) {
    this.bank = new SoundBank(audioManager);
    this.sprint = this.bank.loop('sprint');
    this.spin = this.bank.loop('minigunSpin');
    this.burst = this.bank.loop('minigunFire');
  }

  onFixedMovement(movement: ProxyMovementResult): void {
    if (this.disposed) {
      return;
    }

    if (movement.jumpWindupStartedThisStep) {
      this.trigger('jumpWindup', 0.9, 1);
      this.stats.jumpWindupsPlayed += 1;
    }

    if (movement.jumpLaunchedThisStep) {
      this.trigger('jumpLaunch', movement.boosting ? 1 : 0.86, movement.boosting ? 1.08 : 0.98);
      this.stats.jumpLaunchesPlayed += 1;
    }

    if (movement.landingImpactIntensity > 0) {
      const heavy = movement.landingImpactIntensity >= 0.45;
      this.trigger(
        heavy ? 'landHeavy' : 'landLight',
        clamp(0.45 + movement.landingImpactIntensity * 0.65, 0.4, 1.15),
        clamp(1.06 - movement.landingImpactIntensity * 0.14, 0.85, 1.1),
      );
      this.landingSuppressUntilSec = this.elapsedSec + 0.09;
      this.stats.landingsPlayed += 1;
    }
  }

  onStepLift(event: StepLiftEvent): void {
    if (this.disposed || this.elapsedSec < this.landingSuppressUntilSec) {
      return;
    }
    // Each servo whirr lasts about 0.2 s. Let it fade before the next pair sounds.
    if (this.elapsedSec - this.lastLiftTimeSec < 0.2) {
      return;
    }
    this.lastLiftTimeSec = this.elapsedSec;
    const isRun = event.mode === 'run';
    const legJitter = event.leg === 'FL' || event.leg === 'RR' ? 0.95 : 1.05;
    this.trigger('servo', isRun ? 0.24 : 0.16, (isRun ? 1.18 : 1) * legJitter);
    this.stats.liftsPlayed += 1;
  }

  onFootTouchdown(event: FootTouchdownEvent): void {
    if (this.disposed || this.elapsedSec < this.landingSuppressUntilSec) {
      return;
    }
    // Feet that land together make one strike.
    if (this.elapsedSec - this.lastStepTimeSec < 0.04) {
      return;
    }
    this.lastStepTimeSec = this.elapsedSec;
    this.variantFlip = !this.variantFlip;

    const isRun = event.mode === 'run';
    const name: SoundName = event.surface === 'hard' ? 'hardStep' : isRun ? 'runStep' : 'step';
    const speedRatio = clamp(event.speed / TOP_SPEED, 0, 1);
    const legPitchBias = event.leg === 'FL' || event.leg === 'FR' ? 1.04 : 0.95;
    const detune = this.variantFlip ? 1.03 : 0.96;
    this.trigger(
      name,
      (isRun ? 0.32 : 0.23) * (0.5 + speedRatio * 0.5),
      legPitchBias * detune * (isRun ? 1.04 : 1),
    );
    this.stats.stepsPlayed += 1;
  }

  /** Toes dragging sideways while the mech brakes or slides. */
  onSkid(intensity: number): void {
    if (this.disposed || this.elapsedSec - this.lastSkidTimeSec < 0.32) return;
    this.lastSkidTimeSec = this.elapsedSec;
    this.stats.skidsPlayed += 1;
    this.trigger('skid', clamp(0.3 + intensity * 0.8, 0.3, 1.1), 1.12 - intensity * 0.2);
  }

  playCannonFire(): void {
    if (this.disposed) {
      return;
    }
    this.variantFlip = !this.variantFlip;
    this.trigger('cannon', 1, this.variantFlip ? 0.975 : 1.025);
    this.reloadCueTimerSec = 0.3;
    this.stats.cannonShotsPlayed += 1;
  }

  playWeaponSwap(): void {
    if (!this.disposed) this.trigger('weaponSwap', 1, this.variantFlip ? 0.97 : 1.04);
  }

  playOverheat(): void {
    if (!this.disposed) this.trigger('overheat', 1, 1);
  }

  /** The grapple pods: the gas charge, the hook biting, the winch taking up, the pull ending. */
  playGrapple(event: 'fire' | 'latch' | 'reel' | 'arrive'): void {
    if (this.disposed) return;
    if (event === 'fire') this.trigger('jumpWindup', 0.6, 1.55);
    else if (event === 'latch') this.trigger('hardStep', 0.5, 1.4);
    else if (event === 'reel') this.trigger('servo', 1, 0.62);
    else this.trigger('landLight', 0.75, 0.92);
  }

  setMinigun({ spin, firing }: MinigunSoundState): void {
    if (this.disposed) return;
    if (spin > 0 && spin > this.lastSpin && this.lastSpin < 0.05) {
      this.trigger('minigunStart', 1, 1);
    }
    this.lastSpin = spin;
    // The burst drowns its own motor, so the whine only shows around it.
    this.spin.set(spin * (firing ? 0.5 : 1), 0.55 + spin * 0.45);
    if (firing !== this.stats.minigunFiring) {
      this.stats.minigunFiring = firing;
      if (firing) {
        this.burst.set(1, 0.985 + Math.random() * 0.03);
      } else {
        this.burst.stop();
        this.trigger('minigunStop', 1, 1);
      }
    }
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
        this.trigger('reload', 0.9, 1);
      }
    }

    const wantsSprintHum =
      movement.boosting || (movement.jumpPhase === 'launch' && movement.planarSpeed > 8);
    const targetLevel = wantsSprintHum
      ? clamp(0.45 + (movement.planarSpeed / TOP_SPEED) * 0.65, 0.3, 1.1)
      : 0;
    this.sprintLevel = damp(this.sprintLevel, targetLevel, targetLevel > 0 ? 10 : 14, dt);
    const audible = this.sprintLevel > 0.04;
    this.sprint.set(
      audible ? this.sprintLevel : 0,
      0.88 + clamp(movement.planarSpeed / TOP_SPEED, 0, 1) * 0.34,
    );
    this.stats.sprintLoopActive = audible;
    if (audible) this.stats.lastSound = 'sprint';
  }

  stopContinuous(): void {
    this.sprintLevel = 0;
    this.lastSpin = 0;
    this.reloadCueTimerSec = -1;
    this.stats.sprintLoopActive = false;
    this.stats.minigunFiring = false;
    this.sprint.stop();
    this.spin.stop();
    this.burst.stop();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.stopContinuous();
    this.disposed = true;
  }

  private trigger(name: SoundName, volume: number, rate: number): void {
    this.stats.lastSound = name;
    this.bank.play(name, { volume, rate });
  }
}
