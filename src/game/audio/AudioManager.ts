import { Howl, Howler } from 'howler';
import { clamp } from '@/utils/math';

export type AudioCategory = 'sfx' | 'ambience' | 'ui';

export interface PlaySoundOptions {
  readonly volume?: number;
  readonly rate?: number;
}

interface RegisteredSound {
  readonly howl: Howl;
  readonly category: AudioCategory;
  readonly baseVolume: number;
  readonly loop: boolean;
}

const HAS_AUDIO_RUNTIME =
  typeof window !== 'undefined' &&
  (typeof window.AudioContext !== 'undefined' ||
    typeof (window as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined');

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
      entry.howl.volume(entry.baseVolume * this.getCategoryVolume(entry.category));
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

    this.sounds.set(id, { howl, category, baseVolume, loop });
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
    entry.howl.volume(
      clamp(entry.baseVolume * this.getCategoryVolume(entry.category) * volScale, 0, 1),
      soundId,
    );
    if (options?.rate !== undefined) {
      entry.howl.rate(clamp(options.rate, 0.5, 2.0), soundId);
    }
    return soundId;
  }

  setSoundVolume(id: string, volumeMultiplier: number, soundId?: number): void {
    if (this.disposed || !HAS_AUDIO_RUNTIME) {
      return;
    }
    const entry = this.sounds.get(id);
    if (!entry) {
      return;
    }
    const vol = clamp(
      entry.baseVolume * this.getCategoryVolume(entry.category) * volumeMultiplier,
      0,
      1,
    );
    if (soundId !== undefined) {
      entry.howl.volume(vol, soundId);
    } else {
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
      entry.howl.stop(soundId);
    } else {
      entry.howl.stop();
    }
  }

  stopLooping(): void {
    for (const entry of this.sounds.values()) {
      if (entry.loop) {
        entry.howl.stop();
      }
    }
  }

  stopAll(): void {
    for (const entry of this.sounds.values()) {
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
