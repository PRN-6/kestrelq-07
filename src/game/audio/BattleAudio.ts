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
/** Both incoming takes end on the impact frame. */
const DESCENT_SECONDS = 2.6;

interface Whistle {
  readonly take: string;
  readonly id: number;
  volume: number;
  pan: number;
}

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
  readonly origin: Point;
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
  private readonly rainOpen: LoopVoice;
  private readonly rainCover: LoopVoice;
  private readonly pending: Pending[] = [];
  private readonly whistles = new Map<Point, Whistle>();
  private readonly lastPlayed = new Map<string, number>();
  private readonly ear = { x: 0, y: 0, z: 0, rightX: 1, rightZ: 0 };
  private clock = 0;
  private frontLevel = 0;
  private frontTarget = 0;
  private rainLevel = 0;
  private rainTarget = 0;
  private shelterLevel = 0;
  private shelterTarget = 0;
  private disposed = false;

  constructor(private readonly audio: AudioManager) {
    this.bank = new SoundBank(audio);
    this.frontLine = this.bank.loop('front');
    this.rainOpen = this.bank.loop('rain');
    this.rainCover = this.bank.loop('rainCover');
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
      const { name, origin, volume, rate } = entry;
      this.bank.play(name, { volume, rate, pan: this.pan(origin, this.distance(origin)) });
    }
    if (this.frontLevel !== this.frontTarget) {
      const step = dt * 0.4;
      const gap = this.frontTarget - this.frontLevel;
      this.frontLevel += clamp(gap, -step, step);
      this.frontLine.set(this.frontLevel);
    }
    if (this.rainLevel !== this.rainTarget || this.shelterLevel !== this.shelterTarget) {
      if (this.rainLevel === 0 && this.rainTarget > 0) {
        this.shelterLevel = this.shelterTarget;
      }
      const rainStep = dt * 0.9;
      this.rainLevel += clamp(this.rainTarget - this.rainLevel, -rainStep, rainStep);
      const shelterStep = dt * 1.6;
      this.shelterLevel += clamp(this.shelterTarget - this.shelterLevel, -shelterStep, shelterStep);
      const angle = (this.shelterLevel * Math.PI) / 2;
      this.rainOpen.set(this.rainLevel * Math.cos(angle));
      this.rainCover.set(this.rainLevel * Math.sin(angle));
    }
  }

  /** `size` 1 is one of our own shells. Bigger values are deeper and carry further. */
  blast(at: Point, size = 1, source?: 'artillery'): void {
    const distance = this.distance(at);
    if (distance > HEARING_RANGE) return;
    this.stats.blasts += 1;
    const pitch = clamp(1.12 - size * 0.1, 0.72, 1.16) * this.wobble(0.05);
    const near = falloff(distance, 34 * size) * (1 - smoothstep(170, 330, distance));
    const close = source === 'artillery' ? 'blastArtillery' : size >= 1.5 ? 'blastHeavy' : 'blast';
    this.place(close, at, near, pitch, distance);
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
    this.place('tideGun', at, falloff(distance, 24) * 0.42, 1.7 * this.wobble(0.08), distance);
  }

  /** `weight` runs from 0 for a scout to 1 for the heaviest tank. */
  tideShot(at: Point, weight: number): void {
    this.shot(
      weight > 0.5 ? 'tideCannon' : 'tideGun',
      'cannonFar',
      at,
      26 + weight * 26,
      (1.14 - weight * 0.2) * this.wobble(0.06),
    );
  }

  squallLaunch(at: Point): void {
    const distance = this.distance(at);
    if (distance > HEARING_RANGE) return;
    this.stats.shots += 1;
    this.place('squallLaunch', at, falloff(distance, 215), this.wobble(0.04), distance);
  }

  /** Each live barrage slot owns a stable destination, even in overlapping salvos. */
  incoming(destination: Point, position: Point, secondsLeft: number): void {
    if (this.disposed || secondsLeft > DESCENT_SECONDS || secondsLeft <= 0) return;
    const voice = this.whistles.get(destination);
    const distance = this.distance(position);
    // Give a shell headed for the listener a clear lead-in while it is still high.
    const reach = Math.min(distance, this.distance(destination) + 0.25 * distance);
    const volume = falloff(reach, 42) * (1 - smoothstep(85, 130, reach));
    const pan = this.pan(position, distance);
    if (!voice) {
      if (volume < 0.04 || secondsLeft < 0.06) return;
      const take = this.bank.nextTake('incoming');
      const id = this.audio.play(take, { volume, pan, offset: DESCENT_SECONDS - secondsLeft });
      if (id !== null) {
        this.whistles.set(destination, { take, id, volume, pan });
        this.stats.last = 'incoming';
      }
      return;
    }
    if (Math.abs(volume - voice.volume) > 0.01) {
      this.audio.setSoundVolume(voice.take, volume, voice.id);
      voice.volume = volume;
    }
    if (Math.abs(pan - voice.pan) > 0.015) {
      this.audio.setSoundPan(voice.take, pan, voice.id);
      voice.pan = pan;
    }
  }

  endIncoming(destination: Point): void {
    const voice = this.whistles.get(destination);
    if (!voice) return;
    this.audio.stop(voice.take, voice.id);
    this.whistles.delete(destination);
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

  /** Radio alerts and cinematic cuts stay audible across abrupt camera changes. */
  missionBlast(size: number): void {
    this.blast(this.ear, size, 'artillery');
  }

  siren(at: Point = this.ear): void {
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

  /** Swells rain ambience with downpour strength and softens it under roof or cockpit cover. */
  setWeather(rain: number, sheltered = false): void {
    this.rainTarget = clamp(rain, 0, 1);
    this.shelterTarget = sheltered ? 1 : 0;
  }

  /** Drops queued sounds and loops, for pausing or leaving the battle. */
  hush(): void {
    for (const destination of this.whistles.keys()) this.endIncoming(destination);
    this.pending.length = 0;
    this.frontLevel = 0;
    this.frontLine.stop();
    this.rainLevel = 0;
    this.rainOpen.stop();
    this.rainCover.stop();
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
    if (this.disposed || volume < 0.02) return;
    this.stats.last = name;
    const delay = travel / SPEED_OF_SOUND;
    if (delay < 0.03) {
      this.bank.play(name, { volume, rate, pan: this.pan(at, this.distance(at)) });
    } else if (this.pending.length < 48) {
      // Sources often come from scratch vectors. Pan from the listener at arrival.
      const origin = { x: at.x, y: at.y, z: at.z };
      this.pending.push({ due: this.clock + delay, name, volume, rate, origin });
    }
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
