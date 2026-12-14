/**
 * A small offline sound kit: noise, swept filters, struck-metal modes, shock
 * waves and the echo of an open valley. Everything works on plain arrays of
 * mono samples at RATE.
 */
import { writeFileSync } from 'node:fs';

export const RATE = 32000;
const TAU = Math.PI * 2;

export const samples = (seconds) => Math.max(1, Math.round(seconds * RATE));
export const silence = (seconds) => new Float64Array(samples(seconds));

export function dice(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mixes `source` into `target` starting at `at` seconds. */
export function mix(target, source, gain = 1, at = 0) {
  const start = Math.round(at * RATE);
  for (let i = Math.max(0, -start); i < source.length && i + start < target.length; i += 1) {
    target[i + start] += source[i] * gain;
  }
  return target;
}

/** Like `mix`, but anything past the end wraps to the start: for seamless loops. */
export function wrap(target, source, gain = 1, at = 0) {
  const start = Math.round(at * RATE);
  for (let i = 0; i < source.length; i += 1) {
    target[(((i + start) % target.length) + target.length) % target.length] += source[i] * gain;
  }
  return target;
}

export function white(seconds, rand) {
  const out = silence(seconds);
  for (let i = 0; i < out.length; i += 1) out[i] = rand() * 2 - 1;
  return out;
}

/** Noise that falls 3 dB per octave: closer to burning gas than a hiss. */
export function pink(seconds, rand) {
  const out = silence(seconds);
  let a = 0,
    b = 0,
    c = 0;
  for (let i = 0; i < out.length; i += 1) {
    const w = rand() * 2 - 1;
    a = 0.99765 * a + w * 0.099046;
    b = 0.963 * b + w * 0.2965164;
    c = 0.57 * c + w * 1.0526913;
    out[i] = (a + b + c + w * 0.1848) * 0.28;
  }
  return out;
}

/** Multiplies by a gain given per second. */
export function shape(input, gain) {
  const out = new Float64Array(input.length);
  for (let i = 0; i < input.length; i += 1) out[i] = input[i] * gain(i / RATE);
  return out;
}

/** A short linear rise followed by an exponential fall with time constant `decay`. */
export const strike = (attack, decay) => (t) =>
  t < attack ? t / attack : Math.exp(-(t - attack) / decay);

/** Second-order filter. `frequency` may be a function of time for sweeps. */
export function filter(input, type, frequency, q = 0.707) {
  const out = new Float64Array(input.length);
  const moving = typeof frequency === 'function';
  let b0 = 1,
    b1 = 0,
    b2 = 0,
    a1 = 0,
    a2 = 0;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  const tune = (hz) => {
    const w = (TAU * Math.min(RATE * 0.47, Math.max(12, hz))) / RATE;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    if (type === 'low') {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
    } else if (type === 'high') {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
    } else {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    b0 /= a0;
    b1 /= a0;
    b2 /= a0;
    a1 = (-2 * cos) / a0;
    a2 = (1 - alpha) / a0;
  };
  if (!moving) tune(frequency);
  for (let i = 0; i < input.length; i += 1) {
    if (moving && i % 16 === 0) tune(frequency(i / RATE));
    const x = input[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

export const low = (x, f, q) => filter(x, 'low', f, q);
export const high = (x, f, q) => filter(x, 'high', f, q);
export const band = (x, f, q = 1) => filter(x, 'band', f, q);

export function drive(input, amount) {
  const out = new Float64Array(input.length);
  const norm = Math.tanh(amount);
  for (let i = 0; i < input.length; i += 1) out[i] = Math.tanh(input[i] * amount) / norm;
  return out;
}

/** An oscillator with moving pitch. `wave` maps phase (0…1) to a sample. */
export function tone(seconds, frequency, gain, wave = (p) => Math.sin(p * TAU)) {
  const out = silence(seconds);
  let phase = 0;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / RATE;
    phase = (phase + (typeof frequency === 'function' ? frequency(t) : frequency) / RATE) % 1;
    out[i] = wave(phase) * (typeof gain === 'function' ? gain(t) : gain);
  }
  return out;
}
export const saw = (p) => p * 2 - 1;

/** Struck metal: each mode is [hertz, decay seconds, gain]. */
export function ring(seconds, modes, rand) {
  const out = silence(seconds);
  for (const [hz, decay, gain] of modes) {
    const phase = rand() * TAU;
    const bend = 1 + (rand() - 0.5) * 0.02;
    for (let i = 0; i < out.length; i += 1) {
      const t = i / RATE;
      out[i] += Math.sin(TAU * hz * bend * t + phase) * Math.exp(-t / decay) * gain;
    }
  }
  return out;
}

/** The pressure wave of a blast: an instant jump, then a dip below ambient. */
export function shock(positive, seconds = positive * 7) {
  const out = silence(seconds);
  for (let i = 0; i < out.length; i += 1) {
    const x = i / RATE / positive;
    out[i] = (1 - x) * Math.exp(-x * 0.9);
  }
  return out;
}

/** The N-shaped wave a supersonic body drags past the listener. */
export function sonicCrack(length) {
  const out = silence(length * 1.6);
  for (let i = 0; i < out.length; i += 1) {
    const x = i / RATE / length;
    out[i] = x < 1 ? 1 - 2 * x : Math.exp(-(x - 1) * 14) * -0.6;
  }
  return out;
}

/** Stones, splinters and casings: short filtered ticks scattered over time. */
export function grains(seconds, count, { rand, from = 900, to = 5200, when, size = 0.012 }) {
  const out = silence(seconds);
  for (let n = 0; n < count; n += 1) {
    const at = when(rand());
    const hz = from * (to / from) ** rand();
    const length = size * (0.4 + rand() * 1.6);
    const gain = 0.2 + rand() ** 2 * 0.8;
    const grain = shape(band(white(length * 4, rand), hz, 3), strike(0.0006, length));
    mix(out, grain, gain * 2, at);
  }
  return out;
}

function transform(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = ((inverse ? 1 : -1) * TAU) / size;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += size) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < size / 2; k += 1) {
        const a = i + k;
        const b = a + size / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

export function convolve(x, ir, length = x.length + ir.length) {
  let n = 1;
  while (n < x.length + ir.length) n <<= 1;
  const ar = new Float64Array(n);
  const ai = new Float64Array(n);
  const br = new Float64Array(n);
  const bi = new Float64Array(n);
  ar.set(x);
  br.set(ir);
  transform(ar, ai, false);
  transform(br, bi, false);
  for (let i = 0; i < n; i += 1) {
    const r = ar[i] * br[i] - ai[i] * bi[i];
    ai[i] = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = r;
  }
  transform(ar, ai, true);
  const out = new Float64Array(length);
  for (let i = 0; i < length; i += 1) out[i] = (ar[i] ?? 0) / n;
  return out;
}

/**
 * How the valley answers: a few hard echoes off walls and hillsides, then a
 * rolling tail that loses its treble as it travels.
 */
export function valley({ seconds, seed, echoes = 6, spread = 0.5, bright = 2600, dark = 260 }) {
  const rand = dice(seed);
  let tail = shape(white(seconds, rand), (t) => {
    const swell = 0.75 + 0.25 * Math.sin(t * 9 + Math.sin(t * 3.7) * 2);
    return Math.min(1, t / 0.05) * Math.exp((-t * 4.2) / seconds) * swell * 0.06;
  });
  tail = low(tail, (t) => dark + (bright - dark) * Math.exp((-t * 5) / seconds));
  for (let i = 0; i < echoes; i += 1) {
    const at = 0.03 + spread * ((i + 0.3 + rand() * 0.7) / echoes) ** 1.35;
    const puff = low(
      shape(white(0.05, rand), strike(0.001, 0.008 + at * 0.02)),
      bright * Math.exp(-at * 2.2),
    );
    mix(tail, puff, 0.34 * Math.exp(-at * 2.4) * (rand() < 0.5 ? -1 : 1), at);
  }
  return tail;
}

/** Evens out loud and quiet parts so a clip keeps its weight on small speakers. */
export function squeeze(input, { threshold = 0.3, ratio = 3, release = 0.09 } = {}) {
  const out = new Float64Array(input.length);
  const fall = Math.exp(-1 / (release * RATE));
  const rise = Math.exp(-1 / (0.0006 * RATE));
  let level = 0;
  for (let i = 0; i < input.length; i += 1) {
    const x = Math.abs(input[i]);
    level = x > level ? x + (level - x) * rise : x + (level - x) * fall;
    const gain = level > threshold ? (threshold / level) ** (1 - 1 / ratio) : 1;
    out[i] = input[i] * gain;
  }
  return out;
}

export function peak(input) {
  let top = 0;
  for (const value of input) top = Math.max(top, Math.abs(value));
  return top;
}

export function level(input, target = 0.94) {
  const top = peak(input) || 1;
  const out = new Float64Array(input.length);
  for (let i = 0; i < input.length; i += 1) out[i] = (input[i] * target) / top;
  return out;
}

/** Removes rumble below hearing and fades the ends so a clip never clicks. */
export function finish(input, { target = 0.94, floor = 28, fadeIn = 0.0005, fadeOut = 0.06 } = {}) {
  const clean = level(high(input, floor), target);
  const last = clean.length / RATE;
  return shape(clean, (t) => Math.min(1, t / fadeIn, (last - t) / fadeOut));
}

export function writeWav(path, data) {
  const bytes = Buffer.alloc(44 + data.length * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + data.length * 2, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(data.length * 2, 40);
  for (let i = 0; i < data.length; i += 1) {
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, data[i])) * 32767), 44 + i * 2);
  }
  writeFileSync(path, bytes);
  return bytes.length;
}
