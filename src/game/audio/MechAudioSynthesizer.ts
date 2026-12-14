const SAMPLE_RATE = 24000;

export const MECH_SOUND_IDS = {
  WALK_STEP_A: 'mech-walk-step-a',
  WALK_STEP_B: 'mech-walk-step-b',
  RUN_STEP_A: 'mech-run-step-a',
  RUN_STEP_B: 'mech-run-step-b',
  STEP_HARD: 'mech-step-hard',
  SERVO_LIFT: 'mech-servo-lift',
  SPRINT_LOOP: 'mech-sprint-loop',
  JUMP_WINDUP: 'mech-jump-windup',
  JUMP_LAUNCH: 'mech-jump-launch',
  LAND_LIGHT: 'mech-land-light',
  LAND_HEAVY: 'mech-land-heavy',
  CANNON_FIRE: 'mech-cannon-fire',
  CANNON_RELOAD: 'mech-cannon-reload',
  SHELL_IMPACT: 'mech-shell-impact',
} as const;

export type MechSoundId = (typeof MECH_SOUND_IDS)[keyof typeof MECH_SOUND_IDS];

export interface SynthesizedMechClip {
  readonly id: MechSoundId;
  readonly loop: boolean;
  readonly volume: number;
  readonly dataUri: string;
  readonly sampleCount: number;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function bandpassFilter(
  input: Float32Array,
  lowCutHz: number,
  highCutHz: number,
  sampleRate: number,
): Float32Array {
  const out = new Float32Array(input.length);
  const dt = 1 / sampleRate;
  const rcHigh = 1 / (2 * Math.PI * highCutHz);
  const rcLow = 1 / (2 * Math.PI * lowCutHz);
  const alphaLp = dt / (rcHigh + dt);
  const alphaHp = rcLow / (rcLow + dt);

  let lp = 0;
  let hp = 0;
  let prevLp = 0;
  for (let i = 0; i < input.length; i += 1) {
    lp += alphaLp * (input[i]! - lp);
    hp = alphaHp * (hp + lp - prevLp);
    prevLp = lp;
    out[i] = hp;
  }
  return out;
}

function normalizeAndShape(samples: Float32Array, targetPeak = 0.88): Float32Array {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.abs(samples[i]!);
    if (v > maxAbs) maxAbs = v;
  }
  if (maxAbs < 1e-6) {
    return samples;
  }
  const gain = targetPeak / maxAbs;
  const fadeSamples = Math.min(48, Math.floor(samples.length * 0.08));
  for (let i = 0; i < samples.length; i += 1) {
    let val = Math.tanh(samples[i]! * gain * 1.15);
    if (i < fadeSamples) {
      val *= i / fadeSamples;
    } else if (i >= samples.length - fadeSamples) {
      val *= (samples.length - 1 - i) / fadeSamples;
    }
    samples[i] = val;
  }
  return samples;
}

/** Encodes a mono [-1, 1] float PCM buffer into a standard 16-bit RIFF WAV data URI. */
export function encodeMonoPcmWavDataUri(samples: Float32Array, sampleRate = SAMPLE_RATE): string {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return 'data:audio/wav;base64,' + btoa(binary);
}

function synthFootstep(variant: 'walkA' | 'walkB' | 'runA' | 'runB' | 'hard'): Float32Array {
  const duration = variant.startsWith('run') ? 0.19 : 0.23;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noiseRaw = new Float32Array(n);
  const rng = createRng(
    variant === 'walkA'
      ? 101
      : variant === 'walkB'
        ? 202
        : variant === 'runA'
          ? 303
          : variant === 'runB'
            ? 404
            : 505,
  );
  for (let i = 0; i < n; i += 1) {
    noiseRaw[i] = rng() * 2 - 1;
  }

  const grit = bandpassFilter(
    noiseRaw,
    variant === 'hard' ? 1100 : variant.startsWith('run') ? 750 : 520,
    variant === 'hard' ? 3200 : 2100,
    SAMPLE_RATE,
  );

  const isRun = variant.startsWith('run');
  const isHard = variant === 'hard';
  const fStart = isHard ? 168 : isRun ? 138 : variant === 'walkA' ? 96 : 88;
  const fEnd = isHard ? 52 : isRun ? 38 : variant === 'walkA' ? 34 : 31;
  const metallicHz = isHard ? 1480 : isRun ? 1720 : variant === 'walkA' ? 1140 : 1020;

  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const freq = fEnd + (fStart - fEnd) * Math.exp(-t * (isRun ? 34 : 26));
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;

    const attack = Math.min(1, t / 0.004);
    const sub = Math.sin(phase) * Math.exp(-t * (isRun ? 19 : 15)) * 0.95;
    const crunch = grit[i]! * Math.exp(-t * (isRun ? 24 : 20)) * (isHard ? 0.45 : 0.72);
    const clack =
      (Math.sin(2 * Math.PI * metallicHz * t) * 0.65 +
        Math.sin(2 * Math.PI * metallicHz * 1.72 * t) * 0.35) *
      Math.exp(-t * (isHard ? 32 : 52)) *
      (isHard ? 0.55 : isRun ? 0.34 : 0.24);

    // Subtle secondary actuator latch 18ms after pad impact
    const latchT = Math.max(0, t - 0.018);
    const latch =
      t >= 0.018
        ? Math.sin(2 * Math.PI * (isHard ? 680 : 410) * latchT) * Math.exp(-latchT * 48) * 0.22
        : 0;

    out[i] = attack * (sub + crunch + clack + latch);
  }
  return normalizeAndShape(out, 0.88);
}

function synthServoLift(): Float32Array {
  const duration = 0.14;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rng = createRng(606);
  for (let i = 0; i < n; i += 1) noise[i] = rng() * 2 - 1;
  const air = bandpassFilter(noise, 1400, 3600, SAMPLE_RATE);

  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const p = t / duration;
    const freq = 230 + p * 190;
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.sin(Math.PI * p);
    const motor = (Math.sin(phase) * 0.5 + Math.sin(phase * 2) * 0.28) * 0.48;
    const valve = air[i]! * 0.36;
    out[i] = env * (motor + valve);
  }
  return normalizeAndShape(out, 0.75);
}

function synthSprintLoop(): Float32Array {
  // Exact 1.0s at 60 Hz base harmonic ensures seamless phase alignment across loop boundary.
  const duration = 1.0;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rng = createRng(707);
  for (let i = 0; i < n; i += 1) noise[i] = rng() * 2 - 1;
  const jet = bandpassFilter(noise, 340, 1550, SAMPLE_RATE);

  const crossfadeLen = Math.floor(SAMPLE_RATE * 0.12);
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    // Periodic carrier (zero discontinuity from sample n-1 to 0)
    const hum =
      Math.sin(2 * Math.PI * 62 * t) * 0.42 +
      Math.sin(2 * Math.PI * 124 * t) * 0.24 +
      Math.sin(2 * Math.PI * 186 * t) * 0.1 +
      Math.sin(2 * Math.PI * 6 * t) * 0.08 * Math.sin(2 * Math.PI * 93 * t);

    // Circularly wrapped jet noise seam
    let jetSample = jet[i]!;
    if (i < crossfadeLen) {
      const w = i / crossfadeLen;
      const tailIdx = n - crossfadeLen + i;
      jetSample = jet[i]! * w + jet[tailIdx]! * (1 - w);
    }

    out[i] = Math.tanh((hum + jetSample * 0.65) * 0.85);
  }
  return out;
}

function synthJumpWindup(): Float32Array {
  const duration = 0.11;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rng = createRng(808);
  for (let i = 0; i < n; i += 1) noise[i] = rng() * 2 - 1;
  const hiss = bandpassFilter(noise, 950, 2900, SAMPLE_RATE);

  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const p = t / duration;
    const freq = 520 - p * 340;
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.sin(Math.PI * p * 0.9) * (0.4 + 0.6 * p);
    out[i] = env * (Math.sin(phase) * 0.45 + Math.sin(phase * 2.02) * 0.2 + hiss[i]! * 0.55);
  }
  return normalizeAndShape(out, 0.8);
}

function synthJumpLaunch(): Float32Array {
  const duration = 0.44;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rng = createRng(909);
  for (let i = 0; i < n; i += 1) noise[i] = rng() * 2 - 1;
  const thruster = bandpassFilter(noise, 280, 1950, SAMPLE_RATE);

  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const freq = 44 + 145 * Math.exp(-t * 16);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;

    const kick = Math.sin(phase) * Math.exp(-t * 11) * 0.88;
    const clang =
      (Math.sin(2 * Math.PI * 860 * t) + Math.sin(2 * Math.PI * 1580 * t) * 0.5) *
      Math.exp(-t * 28) *
      0.34;
    const whoosh = thruster[i]! * Math.min(1, t / 0.015) * Math.exp(-t * 5.8) * 1.15;
    out[i] = kick + clang + whoosh;
  }
  return normalizeAndShape(out, 0.9);
}

function synthLanding(heavy: boolean): Float32Array {
  const duration = heavy ? 0.5 : 0.24;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rng = createRng(heavy ? 1010 : 1111);
  for (let i = 0; i < n; i += 1) noise[i] = rng() * 2 - 1;

  const dust = bandpassFilter(noise, 240, 1400, SAMPLE_RATE);
  const reliefSteam = bandpassFilter(noise, 1500, 3800, SAMPLE_RATE);

  const offsets = heavy ? [0, 0.028, 0.055] : [0, 0.036];
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    let sum = 0;

    for (let k = 0; k < offsets.length; k += 1) {
      const dt = t - offsets[k]!;
      if (dt < 0) continue;
      const weight = 1 - k * 0.22;
      const f = (heavy ? 112 : 95) * Math.exp(-dt * 24) + (heavy ? 24 : 32);
      sum +=
        weight *
        (Math.sin(2 * Math.PI * f * dt) * Math.exp(-dt * (heavy ? 8.5 : 14)) * 0.72 +
          Math.sin(2 * Math.PI * (heavy ? 620 : 880) * dt) * Math.exp(-dt * 36) * 0.26);
    }

    sum += dust[i]! * Math.exp(-t * (heavy ? 9 : 16)) * (heavy ? 0.95 : 0.65);

    if (heavy && t > 0.06) {
      const steamT = t - 0.06;
      sum += reliefSteam[i]! * Math.min(1, steamT / 0.025) * Math.exp(-steamT * 6.5) * 0.55;
    }

    out[i] = sum;
  }
  return normalizeAndShape(out, 0.92);
}

function synthCannonFire(): Float32Array {
  const duration = 0.62;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rng = createRng(1212);
  for (let i = 0; i < n; i += 1) noise[i] = rng() * 2 - 1;
  const crack = bandpassFilter(noise, 480, 3400, SAMPLE_RATE);
  const muzzleBlast = bandpassFilter(noise, 140, 950, SAMPLE_RATE);

  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const f = 27 + 150 * Math.exp(-t * 20);
    phase += (2 * Math.PI * f) / SAMPLE_RATE;

    const attack = Math.min(1, t / 0.003);
    const punch = Math.sin(phase) * Math.exp(-t * 7.5) * 0.95;
    const breech =
      (Math.sin(2 * Math.PI * 690 * t) * 0.55 + Math.sin(2 * Math.PI * 1440 * t) * 0.45) *
      Math.exp(-t * 28) *
      0.32;
    const tail = muzzleBlast[i]! * Math.exp(-t * 5.2) * 1.1 + crack[i]! * Math.exp(-t * 15) * 0.85;
    // Secondary mechanical recoil return clack around 210ms
    const boltT = Math.max(0, t - 0.21);
    const bolt =
      t >= 0.21
        ? (Math.sin(2 * Math.PI * 520 * boltT) * 0.5 + Math.sin(2 * Math.PI * 1190 * boltT) * 0.5) *
          Math.exp(-boltT * 36) *
          0.2
        : 0;
    out[i] = attack * (punch + breech + tail + bolt);
  }
  return normalizeAndShape(out, 0.95);
}

function synthCannonReload(): Float32Array {
  const duration = 0.28;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const c1 =
      (Math.sin(2 * Math.PI * 460 * t) * 0.6 + Math.sin(2 * Math.PI * 1320 * t) * 0.4) *
      Math.exp(-t * 34);
    const t2 = Math.max(0, t - 0.13);
    const c2 =
      t >= 0.13
        ? (Math.sin(2 * Math.PI * 610 * t2) * 0.5 + Math.sin(2 * Math.PI * 1760 * t2) * 0.5) *
          Math.exp(-t2 * 40)
        : 0;
    out[i] = c1 * 0.65 + c2 * 0.85;
  }
  return normalizeAndShape(out, 0.72);
}

function synthShellImpact(): Float32Array {
  const duration = 0.56;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rng = createRng(1313);
  for (let i = 0; i < n; i += 1) noise[i] = rng() * 2 - 1;
  const rumble = bandpassFilter(noise, 110, 820, SAMPLE_RATE);
  const debris = bandpassFilter(noise, 1200, 3800, SAMPLE_RATE);

  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const f = 22 + 95 * Math.exp(-t * 14);
    phase += (2 * Math.PI * f) / SAMPLE_RATE;
    const sub = Math.sin(phase) * Math.exp(-t * 6.5) * 0.95;
    const burst = rumble[i]! * Math.exp(-t * 5.8) * 1.15 + debris[i]! * Math.exp(-t * 11) * 0.55;
    out[i] = Math.min(1, t / 0.005) * (sub + burst);
  }
  return normalizeAndShape(out, 0.92);
}

/** Generates all procedural mech locomotion sound effects as compact mono PCM WAV data URIs. */
export function buildSynthesizedMechAudioBank(): SynthesizedMechClip[] {
  const defs: Array<{
    id: MechSoundId;
    loop: boolean;
    volume: number;
    synth: () => Float32Array;
  }> = [
    {
      id: MECH_SOUND_IDS.WALK_STEP_A,
      loop: false,
      volume: 0.56,
      synth: () => synthFootstep('walkA'),
    },
    {
      id: MECH_SOUND_IDS.WALK_STEP_B,
      loop: false,
      volume: 0.56,
      synth: () => synthFootstep('walkB'),
    },
    {
      id: MECH_SOUND_IDS.RUN_STEP_A,
      loop: false,
      volume: 0.74,
      synth: () => synthFootstep('runA'),
    },
    {
      id: MECH_SOUND_IDS.RUN_STEP_B,
      loop: false,
      volume: 0.74,
      synth: () => synthFootstep('runB'),
    },
    { id: MECH_SOUND_IDS.STEP_HARD, loop: false, volume: 0.68, synth: () => synthFootstep('hard') },
    { id: MECH_SOUND_IDS.SERVO_LIFT, loop: false, volume: 0.26, synth: synthServoLift },
    { id: MECH_SOUND_IDS.SPRINT_LOOP, loop: true, volume: 0.34, synth: synthSprintLoop },
    { id: MECH_SOUND_IDS.JUMP_WINDUP, loop: false, volume: 0.45, synth: synthJumpWindup },
    { id: MECH_SOUND_IDS.JUMP_LAUNCH, loop: false, volume: 0.76, synth: synthJumpLaunch },
    { id: MECH_SOUND_IDS.LAND_LIGHT, loop: false, volume: 0.62, synth: () => synthLanding(false) },
    { id: MECH_SOUND_IDS.LAND_HEAVY, loop: false, volume: 0.88, synth: () => synthLanding(true) },
    { id: MECH_SOUND_IDS.CANNON_FIRE, loop: false, volume: 0.9, synth: synthCannonFire },
    { id: MECH_SOUND_IDS.CANNON_RELOAD, loop: false, volume: 0.36, synth: synthCannonReload },
    { id: MECH_SOUND_IDS.SHELL_IMPACT, loop: false, volume: 0.84, synth: synthShellImpact },
  ];

  return defs.map((d) => {
    const samples = d.synth();
    return {
      id: d.id,
      loop: d.loop,
      volume: d.volume,
      dataUri: encodeMonoPcmWavDataUri(samples, SAMPLE_RATE),
      sampleCount: samples.length,
    };
  });
}
