import type { AudioCategory, AudioManager, PlaySoundOptions } from '@/game/audio/AudioManager';

interface SoundSpec {
  /** Takes of the same sound. Repeats alternate so bursts never sound copied. */
  readonly takes: readonly string[];
  readonly volume: number;
  readonly loop?: boolean;
  readonly category?: AudioCategory;
}

/** Every sound of the game. The clips come from assets-source/audio/build.mjs. */
export const SOUNDS = {
  step: { takes: ['step-a', 'step-b', 'step-c'], volume: 0.5 },
  runStep: { takes: ['step-run-a', 'step-run-b'], volume: 0.6 },
  hardStep: { takes: ['step-hard'], volume: 0.56 },
  servo: { takes: ['servo-a', 'servo-b'], volume: 0.2 },
  sprint: { takes: ['sprint-loop'], volume: 0.2, loop: true },
  skid: { takes: ['skid'], volume: 0.62 },
  jumpWindup: { takes: ['jump-windup'], volume: 0.4 },
  jumpLaunch: { takes: ['jump-launch'], volume: 0.7 },
  landLight: { takes: ['land-light'], volume: 0.6 },
  landHeavy: { takes: ['land-heavy'], volume: 0.86 },
  cannon: { takes: ['cannon-a', 'cannon-b'], volume: 0.95 },
  cannonFar: { takes: ['cannon-far'], volume: 0.7 },
  reload: { takes: ['cannon-reload'], volume: 0.42 },
  minigunStart: { takes: ['minigun-start'], volume: 0.34 },
  minigunSpin: { takes: ['minigun-spin'], volume: 0.2, loop: true },
  minigunFire: { takes: ['minigun-fire'], volume: 0.62, loop: true },
  minigunStop: { takes: ['minigun-stop'], volume: 0.5 },
  overheat: { takes: ['overheat'], volume: 0.5 },
  weaponSwap: { takes: ['weapon-swap'], volume: 0.5 },
  blast: { takes: ['blast-a', 'blast-b'], volume: 0.95 },
  blastHeavy: { takes: ['blast-heavy', 'blast-heavy-b'], volume: 1 },
  blastArtillery: { takes: ['blast-artillery-a', 'blast-artillery-b'], volume: 1 },
  blastFar: { takes: ['blast-far', 'blast-far-b'], volume: 0.8 },
  wallHit: { takes: ['wall-hit'], volume: 0.95 },
  bulletDirt: { takes: ['bullet-dirt'], volume: 0.4 },
  bulletMetal: { takes: ['bullet-metal-a', 'bullet-metal-b'], volume: 0.42 },
  ricochet: { takes: ['ricochet'], volume: 0.34 },
  hullHit: { takes: ['hull-hit'], volume: 0.95 },
  tideGun: { takes: ['tide-gun'], volume: 0.8 },
  tideCannon: { takes: ['tide-cannon'], volume: 0.95 },
  squallLaunch: { takes: ['squall-launch', 'squall-launch-b'], volume: 0.94 },
  incoming: { takes: ['incoming', 'incoming-b'], volume: 0.82 },
  flyby: { takes: ['flyby'], volume: 0.6 },
  siren: { takes: ['siren'], volume: 0.55 },
  alarm: { takes: ['alarm'], volume: 0.42, category: 'ui' },
  horn: { takes: ['horn'], volume: 0.55 },
  door: { takes: ['door-roll'], volume: 0.6 },
  front: { takes: ['front-loop'], volume: 0.5, loop: true, category: 'ambience' },
  rain: { takes: ['rain-loop'], volume: 0.52, loop: true, category: 'ambience' },
  rainCover: { takes: ['rain-cover-loop'], volume: 0.42, loop: true, category: 'ambience' },
} as const satisfies Record<string, SoundSpec>;

export type SoundName = keyof typeof SOUNDS;

export function soundUrl(take: string): string {
  return `/assets/audio/${take}.wav`;
}

/** A looping sound that swells and fades instead of switching on and off. */
export interface LoopVoice {
  set(volume: number, rate?: number): void;
  stop(): void;
}

export class SoundBank {
  private readonly turn = new Map<SoundName, number>();

  constructor(private readonly audio: AudioManager) {
    for (const spec of Object.values<SoundSpec>(SOUNDS)) {
      for (const take of spec.takes) {
        audio.registerSound(take, soundUrl(take), {
          category: spec.category ?? 'sfx',
          loop: spec.loop ?? false,
          volume: spec.volume,
        });
      }
    }
  }

  play(name: SoundName, options?: PlaySoundOptions): number | null {
    return this.audio.play(this.nextTake(name), options);
  }

  loop(name: SoundName): LoopVoice {
    const take = this.nextTake(name);
    let voice: number | null = null;
    let running = false;
    return {
      set: (volume, rate = 1) => {
        if (volume <= 0.015) {
          if (running) this.audio.stop(take, voice ?? undefined);
          running = false;
          voice = null;
          return;
        }
        if (!running) {
          running = true;
          voice = this.audio.play(take, { volume, rate });
          return;
        }
        if (voice === null) return;
        this.audio.setSoundVolume(take, volume, voice);
        this.audio.setSoundRate(take, rate, voice);
      },
      stop: () => {
        if (running) this.audio.stop(take, voice ?? undefined);
        running = false;
        voice = null;
      },
    };
  }

  /** For moving voices, keep this take and its playback ID together. */
  nextTake(name: SoundName): string {
    const { takes } = SOUNDS[name] as SoundSpec;
    const index = this.turn.get(name) ?? 0;
    this.turn.set(name, (index + 1) % takes.length);
    return takes[index]!;
  }
}
