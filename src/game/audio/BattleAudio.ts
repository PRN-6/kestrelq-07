import type { AudioManager } from '@/game/audio/AudioManager';
import { SoundBank, type LoopVoice, type SoundName } from '@/game/audio/SoundBank';
import { clamp, smoothstep } from '@/utils/math';

interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const SPEED_OF_SOUND = 343;
/** Sounds further off than this are not worth a voice. */
const HEARING_RANGE = 900;

export interface BattleAudioStats {
  blasts: number;
  shots: number;
  bullets: number;
  steps: number;
  last: SoundName | null;
}

interface Pending {
  due: number;
  readonly name: SoundName;
  readonly volume: number;
  readonly rate: number;
  readonly pan: number;
}

/**
 * Everything that happens away from the pilot: other guns, explosions, falling
 * shells, the fortress. Sounds sit left or right of the camera, arrive late
 * when they are far away, and swap their crack for a rolling boom with distance.
 */
export class BattleAudio {
  readonly stats: BattleAudioStats = { blasts: 0, shots: 0, bullets: 0, steps: 0, last: null };

  private readonly bank: SoundBank;
  private readonly frontLine: LoopVoice;
  private readonly pending: Pending[] = [];
  private readonly lastPlayed = new Map<string, number>();
  private readonly ear = { x: 0, y: 0, z: 0, rightX: 1, rightZ: 0 };
  private clock = 0;
  private frontLevel = 0;
  private frontTarget = 0;
  private disposed = false;

  constructor(private readonly audio: AudioManager) {
    this.bank = new SoundBank(audio);
    this.frontLine = this.bank.loop('front');
  }

  /** Where the listener is, and which way is right. */
  listen(at: Point, rightX: number, rightZ: number): void {
    const length = Math.hypot(rightX, rightZ) || 1;
    this.ear.x = at.x;
    this.ear.y = at.y;
    this.ear.z = at.z;
    this.ear.rightX = rightX / length;
    this.ear.rightZ = rightZ / length;
  }

  update(dt: number): void {
    if (this.disposed) return;
    this.clock += dt;
    for (let i = this.pending.length - 1; i >= 0; i -= 1) {
      const entry = this.pending[i]!;
      if (entry.due > this.clock) continue;
      this.pending.splice(i, 1);
      this.bank.play(entry.name, entry);
    }
    if (this.frontLevel !== this.frontTarget) {
      const step = dt * 0.4;
      const gap = this.frontTarget - this.frontLevel;
      this.frontLevel += clamp(gap, -step, step);
      this.frontLine.set(this.frontLevel);
    }
  }

  /** `size` 1 is one of our own shells. Bigger values are deeper and carry further. */
  blast(at: Point, size = 1): void {
    const distance = this.distance(at);
    if (distance > HEARING_RANGE) return;
    this.stats.blasts += 1;
    const pitch = clamp(1.12 - size * 0.1, 0.72, 1.16) * this.wobble(0.05);
    const near = falloff(distance, 34 * size) * (1 - smoothstep(170, 330, distance));
    this.place(size >= 1.5 ? 'blastHeavy' : 'blast', at, near, pitch, distance);
    this.place(
      'blastFar',
      at,
      smoothstep(45, 150, distance) * falloff(distance, 190 * size) * 1.1,
      pitch,
      distance,
    );
    // Close blasts leave the pilot half deaf for a moment.
    if (distance < 13 * size) this.audio.muffle((1 - distance / (13 * size)) * 0.9);
  }

  /** Concrete taking a hit. */
  wallHit(at: Point, size = 1): void {
    const distance = this.distance(at);
    if (distance > HEARING_RANGE || !this.allow('wall', 0.07)) return;
    this.stats.blasts += 1;
    this.place(
      'wallHit',
      at,
      falloff(distance, 44 * size),
      this.wobble(0.08) / size ** 0.2,
      distance,
    );
    this.place('blastFar', at, smoothstep(60, 170, distance) * 0.5, 1.1, distance);
  }

  /** Another Juggernaut's main gun. */
  allyCannon(at: Point): void {
    this.shot('cannon', 'cannonFar', at, 42, this.wobble(0.05));
  }

  /** A teammate's burst, one short report for every few rounds. */
  allyMinigun(at: Point): void {
    if (!this.allow('allyMinigun', 0.085)) return;
    const distance = this.distance(at);
    this.place('legionGun', at, falloff(distance, 24) * 0.42, 1.7 * this.wobble(0.08), distance);
  }

  /** `weight` runs from 0 for a scout to 1 for the heaviest tank. */
  legionShot(at: Point, weight: number): void {
    this.shot(
      weight > 0.5 ? 'legionCannon' : 'legionGun',
      'cannonFar',
      at,
      26 + weight * 26,
      (1.14 - weight * 0.2) * this.wobble(0.06),
    );
  }

  skorpionLaunch(at: Point): void {
    const distance = this.distance(at);
    this.stats.shots += 1;
    this.place(
      'skorpionLaunch',
      at,
      Math.max(0.16, falloff(distance, 130)),
      this.wobble(0.04),
      distance,
    );
  }

  /** The whistle of a falling shell. The clip ends as it lands, `seconds` from now. */
  incoming(at: Point, seconds: number): void {
    const distance = this.distance(at);
    const volume = falloff(distance, 26);
    if (volume < 0.06 || !this.allow('incoming', 0.09)) return;
    this.queue('incoming', volume, 1, this.pan(at, distance), Math.max(0, seconds - 2));
  }

  flyby(at: Point): void {
    if (!this.allow('flyby', 0.16)) return;
    const distance = this.distance(at);
    this.place('flyby', at, falloff(distance, 9), this.wobble(0.12), 0);
  }

  bullet(at: Point, surface: 'dirt' | 'metal' | 'armour'): void {
    if (!this.allow(surface, 0.055)) return;
    const distance = this.distance(at);
    if (distance > 160) return;
    this.stats.bullets += 1;
    const volume = falloff(distance, 24);
    if (surface === 'armour' && Math.random() < 0.4) {
      this.place('ricochet', at, volume, this.wobble(0.16), distance);
    } else {
      this.place(
        surface === 'dirt' ? 'bulletDirt' : 'bulletMetal',
        at,
        volume,
        this.wobble(0.1),
        distance,
      );
    }
  }

  footstep(at: Point, massKg: number): void {
    const distance = this.distance(at);
    const weight = clamp(massKg / 3200, 0.4, 1.5);
    const reach = 26 + weight * 26;
    if (distance > reach || !this.allow('step', 0.06)) return;
    this.stats.steps += 1;
    const volume = (1 - distance / reach) ** 1.6 * (0.45 + weight * 0.5);
    if (weight > 1) this.place('landLight', at, volume * 0.8, 0.82 * this.wobble(0.08), 0);
    else this.place('hardStep', at, volume, (1.16 - weight * 0.3) * this.wobble(0.08), 0);
  }

  /** Tonnes of dead machine meeting the ground. */
  crash(at: Point, massKg: number): void {
    const distance = this.distance(at);
    const weight = clamp(massKg / 4800, 0.3, 1.2);
    this.place(
      'landHeavy',
      at,
      falloff(distance, 30) * (0.5 + weight * 0.5),
      0.92 - weight * 0.2,
      distance,
    );
  }

  hullHit(strength: number): void {
    this.bank.play('hullHit', { volume: 0.55 + strength * 0.55, rate: this.wobble(0.06) });
    this.audio.muffle(0.25 + strength * 0.5);
  }

  siren(at: Point): void {
    const distance = this.distance(at);
    this.place('siren', at, Math.max(0.35, falloff(distance, 120)), 1, 0);
  }

  /** The great doors of the godown rolling aside. */
  door(at: Point): void {
    this.place('door', at, falloff(this.distance(at), 60), 1, 0);
  }

  horn(): void {
    this.bank.play('horn', { volume: 1 });
  }

  alarm(): void {
    if (this.allow('alarm', 1.4)) this.bank.play('alarm', { volume: 1 });
  }

  setFrontLine(level: number): void {
    this.frontTarget = level;
  }

  /** Drops queued sounds and loops, for pausing or leaving the battle. */
  hush(): void {
    this.pending.length = 0;
    this.frontLevel = 0;
    this.frontLine.stop();
  }

  dispose(): void {
    if (this.disposed) return;
    this.hush();
    this.disposed = true;
  }

  private shot(near: SoundName, far: SoundName, at: Point, reach: number, rate: number): void {
    const distance = this.distance(at);
    if (distance > HEARING_RANGE) return;
    this.stats.shots += 1;
    this.place(
      near,
      at,
      falloff(distance, reach) * (1 - smoothstep(150, 300, distance)),
      rate,
      distance,
    );
    this.place(far, at, smoothstep(40, 140, distance) * falloff(distance, 150), rate, distance);
  }

  private place(name: SoundName, at: Point, volume: number, rate: number, travel: number): void {
    if (volume < 0.02) return;
    this.queue(name, volume, rate, this.pan(at, this.distance(at)), travel / SPEED_OF_SOUND);
  }

  private queue(name: SoundName, volume: number, rate: number, pan: number, delay: number): void {
    if (this.disposed) return;
    this.stats.last = name;
    const entry = { due: this.clock + delay, name, volume, rate, pan };
    if (delay < 0.03) this.bank.play(name, entry);
    else if (this.pending.length < 48) this.pending.push(entry);
  }

  private distance(at: Point): number {
    return Math.hypot(at.x - this.ear.x, at.y - this.ear.y, at.z - this.ear.z);
  }

  /** Nearby sounds surround the pilot, distant ones keep their side. */
  private pan(at: Point, distance: number): number {
    const side = (at.x - this.ear.x) * this.ear.rightX + (at.z - this.ear.z) * this.ear.rightZ;
    return clamp((side / Math.max(1, distance)) * smoothstep(1, 14, distance), -1, 1) * 0.85;
  }

  private allow(key: string, gap: number): boolean {
    if (this.clock - (this.lastPlayed.get(key) ?? -Infinity) < gap) return false;
    this.lastPlayed.set(key, this.clock);
    return true;
  }

  private wobble(range: number): number {
    return 1 + (Math.random() * 2 - 1) * range;
  }
}

function falloff(distance: number, reach: number): number {
  return 1 / (1 + (distance / reach) ** 1.7);
}
