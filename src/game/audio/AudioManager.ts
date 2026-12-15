import { Howl, Howler } from 'howler';
import { clamp } from '@/utils/math';

export type AudioCategory = 'sfx' | 'ambience' | 'ui';

export interface PlaySoundOptions {
  readonly volume?: number;
  readonly rate?: number;
  /** Start partway through a cue when joining it in progress. */
  readonly offset?: number;
  /** -1 is fully left, 1 fully right. */
  readonly pan?: number;
}

interface RegisteredSound {
  readonly howl: Howl;
  readonly category: AudioCategory;
  readonly baseVolume: number;
  readonly loop: boolean;
  readonly multipliers: Map<number, number>;
}

const HAS_AUDIO_RUNTIME =
  typeof window !== 'undefined' &&
  (typeof window.AudioContext !== 'undefined' ||
    typeof (window as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined');

const OPEN_HZ = 20000;

/** Howler owns one output for the whole page, so this is set up only once. */
let masterFilter: BiquadFilterNode | null = null;

/**
 * Puts a limiter behind the mix, so ten explosions at once stay loud instead of
 * distorting, and a filter that can close when a blast deafens the pilot.
 */
function installMasterChain(): void {
  const { ctx, masterGain } = Howler as { ctx?: AudioContext; masterGain?: GainNode };
  if (masterFilter || !ctx?.createDynamicsCompressor || !masterGain) return;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = OPEN_HZ;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -11;
  limiter.knee.value = 8;
  limiter.ratio.value = 9;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.16;
  masterGain.disconnect();
  masterGain.connect(filter).connect(limiter).connect(ctx.destination);
  masterFilter = filter;
}

export class AudioManager {
  private readonly sounds = new Map<string, RegisteredSound>();
  private masterVolume = 0.8;
  private sfxVolume = 0.85;
  private ambienceVolume = 0.6;
  private uiVolume = 0.75;
  private muted = false;
  private disposed = false;

  constructor() {
    Howler.volume(this.masterVolume);
    if (HAS_AUDIO_RUNTIME) installMasterChain();
  }

  get hasAudioRuntime(): boolean {
    return HAS_AUDIO_RUNTIME;
  }

  setVolumes(settings: {
    masterVolume?: number;
    sfxVolume?: number;
    ambienceVolume?: number;
    uiVolume?: number;
    muted?: boolean;
  }): void {
    if (this.disposed) {
      return;
    }
    if (settings.masterVolume !== undefined) {
      this.masterVolume = clamp(settings.masterVolume, 0, 1);
      Howler.volume(this.masterVolume);
    }
    if (settings.sfxVolume !== undefined) {
      this.sfxVolume = clamp(settings.sfxVolume, 0, 1);
    }
    if (settings.ambienceVolume !== undefined) {
      this.ambienceVolume = clamp(settings.ambienceVolume, 0, 1);
    }
    if (settings.uiVolume !== undefined) {
      this.uiVolume = clamp(settings.uiVolume, 0, 1);
    }
    if (settings.muted !== undefined) {
      this.muted = settings.muted;
      Howler.mute(this.muted);
    }

    for (const entry of this.sounds.values()) {
      const categoryBase = entry.baseVolume * this.getCategoryVolume(entry.category);
      entry.howl.volume(categoryBase);
      for (const [soundId, mult] of entry.multipliers) {
        if (!entry.howl.playing(soundId)) {
          entry.multipliers.delete(soundId);
          continue;
        }
        entry.howl.volume(clamp(categoryBase * mult, 0, 1), soundId);
      }
    }
  }

  registerSound(
    id: string,
    src: string | string[],
    options: { category?: AudioCategory; loop?: boolean; volume?: number } = {},
  ): Howl {
    const existing = this.sounds.get(id);
    if (existing) {
      return existing.howl;
    }

    const category = options.category ?? 'sfx';
    const baseVolume = clamp(options.volume ?? 1, 0, 1);
    const loop = options.loop ?? false;
    const howl = new Howl({
      src: Array.isArray(src) ? src : [src],
      loop,
      volume: baseVolume * this.getCategoryVolume(category),
      preload: HAS_AUDIO_RUNTIME,
    });

    this.sounds.set(id, { howl, category, baseVolume, loop, multipliers: new Map() });
    return howl;
  }

  hasSound(id: string): boolean {
    return this.sounds.has(id);
  }

  play(id: string, options?: PlaySoundOptions): number | null {
    if (this.disposed || this.muted || !HAS_AUDIO_RUNTIME) {
      return null;
    }
    const entry = this.sounds.get(id);
    if (!entry) {
      return null;
    }
    const soundId = entry.howl.play();
    const volScale = clamp(options?.volume ?? 1, 0, 1.5);
    if (!entry.loop && entry.multipliers.size > 16) {
      for (const activeId of entry.multipliers.keys()) {
        if (!entry.howl.playing(activeId)) entry.multipliers.delete(activeId);
      }
    }
    entry.multipliers.set(soundId, volScale);
    entry.howl.volume(
      clamp(entry.baseVolume * this.getCategoryVolume(entry.category) * volScale, 0, 1),
      soundId,
    );
    if (options?.rate !== undefined) {
      entry.howl.rate(clamp(options.rate, 0.5, 2.0), soundId);
    }
    if (options?.pan !== undefined && Math.abs(options.pan) > 0.04) {
      entry.howl.stereo(clamp(options.pan, -1, 1), soundId);
    }
    if (options?.offset && options.offset > 0) entry.howl.seek(options.offset, soundId);
    return soundId;
  }

  setSoundPan(id: string, pan: number, soundId: number): void {
    if (this.disposed || !HAS_AUDIO_RUNTIME) return;
    this.sounds.get(id)?.howl.stereo(clamp(pan, -1, 1), soundId);
  }

  /** Dulls everything for a moment, the way a close blast does. 1 is the strongest. */
  muffle(strength: number): void {
    if (this.disposed || !masterFilter) return;
    const now = masterFilter.context.currentTime;
    const { frequency } = masterFilter;
    const floor = OPEN_HZ * (500 / OPEN_HZ) ** clamp(strength, 0, 1);
    if (floor > frequency.value * 1.05) return;
    frequency.cancelScheduledValues(now);
    frequency.setValueAtTime(Math.max(40, frequency.value), now);
    // Let the crack through first, then close, then recover.
    frequency.setTargetAtTime(floor, now + 0.07, 0.03);
    frequency.setTargetAtTime(OPEN_HZ, now + 0.3 + strength * 0.5, 0.35 + strength * 0.4);
  }

  setSoundVolume(id: string, volumeMultiplier: number, soundId?: number): void {
    if (this.disposed || !HAS_AUDIO_RUNTIME) {
      return;
    }
    const entry = this.sounds.get(id);
    if (!entry) {
      return;
    }
    const mult = clamp(volumeMultiplier, 0, 1.5);
    const vol = clamp(entry.baseVolume * this.getCategoryVolume(entry.category) * mult, 0, 1);
    if (soundId !== undefined) {
      entry.multipliers.set(soundId, mult);
      entry.howl.volume(vol, soundId);
    } else {
      for (const activeId of entry.multipliers.keys()) {
        entry.multipliers.set(activeId, mult);
      }
      entry.howl.volume(vol);
    }
  }

  setSoundRate(id: string, rate: number, soundId?: number): void {
    if (this.disposed || !HAS_AUDIO_RUNTIME) {
      return;
    }
    const entry = this.sounds.get(id);
    if (!entry) {
      return;
    }
    const clampedRate = clamp(rate, 0.5, 2.0);
    if (soundId !== undefined) {
      entry.howl.rate(clampedRate, soundId);
    } else {
      entry.howl.rate(clampedRate);
    }
  }

  isPlaying(id: string, soundId?: number): boolean {
    if (this.disposed || !HAS_AUDIO_RUNTIME) {
      return false;
    }
    const entry = this.sounds.get(id);
    if (!entry) {
      return false;
    }
    return soundId !== undefined ? entry.howl.playing(soundId) : entry.howl.playing();
  }

  stop(id: string, soundId?: number): void {
    const entry = this.sounds.get(id);
    if (!entry) {
      return;
    }
    if (soundId !== undefined) {
      entry.multipliers.delete(soundId);
      entry.howl.stop(soundId);
    } else {
      entry.multipliers.clear();
      entry.howl.stop();
    }
  }

  /** Forgets any ringing in the ears, for example when a battle restarts. */
  clearMuffle(): void {
    if (!masterFilter) return;
    masterFilter.frequency.cancelScheduledValues(0);
    masterFilter.frequency.value = OPEN_HZ;
  }

  stopLooping(): void {
    for (const entry of this.sounds.values()) {
      if (entry.loop) {
        entry.multipliers.clear();
        entry.howl.stop();
      }
    }
  }

  stopAll(): void {
    for (const entry of this.sounds.values()) {
      entry.multipliers.clear();
      entry.howl.stop();
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const entry of this.sounds.values()) {
      entry.howl.unload();
    }
    this.sounds.clear();
  }

  private getCategoryVolume(category: AudioCategory): number {
    switch (category) {
      case 'sfx':
        return this.sfxVolume;
      case 'ambience':
        return this.ambienceVolume;
      case 'ui':
        return this.uiVolume;
    }
  }
}
