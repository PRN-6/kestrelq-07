/**
 * node assets-source/audio/build.mjs renders every sound effect of the game
 * into public/assets/audio.
 *
 * All clips are original: they are built from physical parts (shock waves,
 * burning gas, struck steel, an echoing valley) and tuned towards the sound
 * world of "86": dry, hard cannon cracks, skittering metal feet, machine guns
 * that hammer, and a Tide that sounds colder than you do.
 */
import { mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  RATE,
  band,
  convolve,
  dice,
  drive,
  finish,
  grains,
  high,
  level,
  low,
  mix,
  pink,
  ring,
  samples,
  saw,
  shape,
  shock,
  silence,
  sonicCrack,
  squeeze,
  strike,
  tone,
  valley,
  white,
  wrap,
  writeWav,
} from './dsp.mjs';

const OUT = fileURLToPath(new URL('../../public/assets/audio/', import.meta.url));
const TAU = Math.PI * 2;
const ease = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

const field = valley({ seconds: 2.6, seed: 41, echoes: 7, spread: 0.75 });
const street = valley({ seconds: 1.1, seed: 43, echoes: 8, spread: 0.26, bright: 4200, dark: 420 });
const horizon = valley({
  seconds: 4.2,
  seed: 47,
  echoes: 5,
  spread: 1.6,
  bright: 900,
  dark: 130,
});

/** Burning gas leaving a barrel: bright for a moment, then only the low roar. */
function gas(seconds, seed, { open = 9000, close = 160, sweep = 0.045, quick = 0.04, slow = 0.2 }) {
  const rand = dice(seed);
  const source = mix(white(seconds, rand), pink(seconds, rand), 1.4);
  const swept = low(source, (t) => close + (open - close) * Math.exp(-t / sweep), 0.8);
  return shape(swept, (t) =>
    t < 0.0012 ? t / 0.0012 : 0.68 * Math.exp(-t / quick) + 0.32 * Math.exp(-t / slow),
  );
}

/**
 * The ragged middle of a blast: gas tearing itself apart. Small speakers cannot
 * play the thump underneath, so this is what carries the size of a shot.
 */
function tear(seconds, seed, { from = 3400, to = 700, sweep = 0.2, decay = 0.14, rough = 70 }) {
  const rand = dice(seed);
  const flutter = level(low(white(seconds, rand), rough));
  const source = band(white(seconds, rand), (t) => to + (from - to) * Math.exp(-t / sweep), 0.55);
  const ragged = new Float64Array(source.length);
  for (let i = 0; i < source.length; i += 1)
    ragged[i] = source[i] * (0.35 + Math.abs(flutter[i]) * 2.1);
  return shape(ragged, strike(0.002, decay));
}

/** A falling bass note. It is gone by the end of its length, so it never clicks. */
const thump = (seconds, from, to, drop, decay) =>
  tone(
    seconds,
    (t) => to + (from - to) * Math.exp(-t / drop),
    (t) => strike(0.002, decay)(t) * Math.min(1, (seconds - t) / (seconds * 0.4)),
  );

/** Dry sound plus its echo. */
function outdoors(dry, ir, amount, seconds) {
  const out = silence(seconds);
  mix(out, dry);
  return mix(out, level(convolve(dry, ir, samples(seconds))), amount);
}

// --- The main gun ---------------------------------------------------------
function cannon(seed, pitch = 1) {
  const rand = dice(seed);
  const dry = silence(1.4);
  // The shell outruns its own sound, so the crack arrives first.
  mix(dry, sonicCrack(0.0011), 0.9, 0.001);
  mix(dry, sonicCrack(0.0009), 0.4, 0.0093);
  mix(dry, shock(0.0034 / pitch), 1.5, 0.004);
  mix(dry, shock(0.0085 / pitch), 1.1, 0.006);
  mix(dry, gas(1.3, seed + 1, { open: 11000, close: 190, sweep: 0.036 }), 1.7, 0.004);
  mix(
    dry,
    tear(1, seed + 5, { from: 4600, to: 620, sweep: 0.11, decay: 0.12, rough: 90 }),
    2.3,
    0.005,
  );
  mix(dry, thump(0.9, 170 * pitch, 41 * pitch, 0.034, 0.13), 1.15, 0.004);
  const hot = drive(dry, 1.9);
  // Barrel and breech ring while the recoil carriage slams back and returns.
  const steel = [
    [212 * pitch, 0.16, 0.5],
    [467 * pitch, 0.11, 0.55],
    [893 * pitch, 0.075, 0.5],
    [1510 * pitch, 0.05, 0.4],
    [2740 * pitch, 0.032, 0.26],
    [4120 * pitch, 0.02, 0.16],
  ];
  mix(hot, ring(0.6, steel, rand), 0.24, 0.028);
  mix(hot, ring(0.4, steel, rand), 0.15, 0.205);
  mix(hot, high(gas(0.5, seed + 2, { open: 7000, close: 900, quick: 0.1 }), 700), 0.16, 0.06);
  return finish(
    squeeze(outdoors(hot, field, 0.42, 2.7), { threshold: 0.32, ratio: 2.6, release: 0.12 }),
    { fadeOut: 0.5, target: 0.97 },
  );
}

/** The same gun from a few hundred metres away: the crack is gone, the valley rolls. */
function cannonFar(seed) {
  const dry = silence(1.2);
  mix(dry, shock(0.011), 1, 0.01);
  mix(
    dry,
    gas(1, seed, { open: 1500, close: 120, sweep: 0.09, quick: 0.09, slow: 0.3 }),
    1.6,
    0.01,
  );
  mix(dry, thump(0.9, 92, 38, 0.07, 0.22), 1, 0.012);
  return finish(low(outdoors(drive(dry, 1.2), horizon, 0.85, 3.6), 1500), {
    fadeIn: 0.006,
    fadeOut: 0.9,
  });
}

function cannonReload() {
  const rand = dice(301);
  const out = silence(0.72);
  const clack = (at, pitch, gain) => {
    const modes = [
      [340 * pitch, 0.035, 0.7],
      [815 * pitch, 0.028, 0.8],
      [1630 * pitch, 0.02, 0.7],
      [3180 * pitch, 0.012, 0.45],
      [5200 * pitch, 0.007, 0.25],
    ];
    mix(out, ring(0.25, modes, rand), gain * 0.5, at);
    mix(out, shape(band(white(0.05, rand), 2600 * pitch, 0.7), strike(0.0005, 0.008)), gain, at);
    mix(out, thump(0.12, 190 * pitch, 80 * pitch, 0.02, 0.03), gain * 0.7, at);
  };
  clack(0.004, 1.15, 0.6); // breech opens
  clack(0.052, 1.5, 0.28);
  // The shell slides off the rack and along the tray.
  const slide = shape(
    band(white(0.22, rand), (t) => 1500 + t * 7000, 1.6),
    (t) => Math.sin((Math.PI * t) / 0.22),
  );
  mix(out, slide, 0.36, 0.1);
  mix(
    out,
    tone(
      0.2,
      (t) => 310 + t * 900,
      (t) => Math.sin((Math.PI * t) / 0.2) * 0.1,
      saw,
    ),
    1,
    0.1,
  );
  clack(0.318, 0.78, 1); // rammed home
  clack(0.392, 1.05, 0.75); // breech locks
  return finish(outdoors(drive(out, 1.4), street, 0.07, 0.72), { target: 0.9 });
}

// --- The nose minigun -----------------------------------------------------
const ROUNDS_PER_SECOND = 24;

function round(seed, pitch = 1, seconds = 0.34) {
  const rand = dice(seed);
  const out = silence(seconds);
  const jitter = 0.94 + rand() * 0.12;
  mix(out, sonicCrack(0.00062), 0.75, 0.0004);
  mix(out, shock(0.0016 / (pitch * jitter)), 1.25, 0.001);
  mix(
    out,
    gas(0.16, seed * 7 + 1, { open: 9800, close: 420, sweep: 0.011, quick: 0.011, slow: 0.034 }),
    1.5,
    0.001,
  );
  mix(
    out,
    tear(0.2, seed * 7 + 3, { from: 5200, to: 1300, sweep: 0.02, decay: 0.02, rough: 400 }),
    1.9,
    0.001,
  );
  mix(out, thump(0.14, 235 * pitch * jitter, 92 * pitch, 0.011, 0.02), 0.95, 0.001);
  mix(
    out,
    ring(
      0.07,
      [
        [1240 * jitter, 0.012, 0.3],
        [2810 * jitter, 0.008, 0.26],
        [4630 * jitter, 0.005, 0.18],
      ],
      rand,
    ),
    0.45,
    0.006,
  );
  return drive(out, 1.7);
}

const motor = (p) => saw(p) * 0.4 + Math.sin(p * TAU * 2) * 0.35 + Math.sin(p * TAU * 6) * 0.25;

/** Turns noise into a seamless loop by fading its end into its beginning. */
function seamless(seconds, make) {
  const fade = samples(0.1);
  const source = make(seconds + 0.1);
  const out = source.slice(0, samples(seconds));
  for (let i = 0; i < fade; i += 1) {
    const angle = ((i / fade) * Math.PI) / 2;
    out[i] = source[i] * Math.sin(angle) + (source[out.length + i] ?? 0) * Math.cos(angle);
  }
  return out;
}

function centred(input) {
  const mean = input.reduce((sum, value) => sum + value, 0) / input.length;
  return input.map((value) => value - mean);
}

function minigunFire() {
  const seconds = 2;
  const out = silence(seconds);
  const shots = seconds * ROUNDS_PER_SECOND;
  const rand = dice(77);
  for (let i = 0; i < shots; i += 1) {
    const shot = round(900 + i, 1 + (i % 6) * 0.012);
    wrap(out, shot, 0.84 + rand() * 0.16, i / ROUNDS_PER_SECOND + (rand() - 0.5) * 0.0016);
  }
  // Echoes of the burst blur into one continuous roar behind the hammering.
  const roar = level(convolve(out, street));
  const looped = silence(seconds);
  wrap(looped, out);
  wrap(looped, roar, 0.2);
  wrap(looped, low(tone(seconds, 144, 0.6, motor), 1900), 0.2);
  return level(centred(squeeze(looped, { threshold: 0.42, ratio: 2.2, release: 0.02 })), 0.95);
}

/** Barrels already turning: a hard electric whine with the bearings in it. */
function minigunSpin() {
  const seconds = 1;
  const rand = dice(81);
  const out = silence(seconds);
  wrap(out, tone(seconds, 144, 0.5, saw));
  wrap(out, tone(seconds, 432, 0.34));
  wrap(out, tone(seconds, 866, 0.22));
  wrap(out, tone(seconds, 1728, 0.12));
  const whirl = seamless(seconds, (length) =>
    shape(band(white(length, rand), 2300, 1.2), (t) => 0.7 + 0.3 * Math.sin(TAU * 24 * t)),
  );
  wrap(out, whirl, 0.4);
  return level(low(out, 5200), 0.8);
}

function minigunStart() {
  const seconds = 0.36;
  const rand = dice(83);
  const rise = (t) => ease(t / 0.3);
  const out = silence(seconds);
  mix(
    out,
    tone(
      seconds,
      (t) => 34 + 110 * rise(t),
      (t) => 0.25 + 0.4 * rise(t),
      saw,
    ),
  );
  mix(
    out,
    tone(
      seconds,
      (t) => 110 + 756 * rise(t),
      (t) => 0.3 * rise(t),
    ),
  );
  mix(
    out,
    shape(
      band(white(seconds, rand), (t) => 700 + 1900 * rise(t), 1.4),
      rise,
    ),
    0.5,
  );
  mix(
    out,
    ring(
      0.1,
      [
        [910, 0.02, 0.6],
        [2350, 0.012, 0.5],
      ],
      rand,
    ),
    0.7,
    0.002,
  );
  return finish(low(out, 5600), { target: 0.8, fadeOut: 0.05 });
}

function minigunStop() {
  const seconds = 1.25;
  const rand = dice(85);
  const fall = (t) => Math.exp(-t / 0.3);
  const spin = silence(0.9);
  mix(
    spin,
    tone(
      0.9,
      (t) => 26 + 118 * fall(t),
      (t) => 0.42 * fall(t),
      saw,
    ),
  );
  mix(
    spin,
    tone(
      0.9,
      (t) => 80 + 786 * fall(t),
      (t) => 0.26 * fall(t),
    ),
  );
  mix(
    spin,
    shape(
      band(white(0.9, rand), (t) => 500 + 2000 * fall(t), 1.4),
      fall,
    ),
    0.4,
  );
  const out = silence(seconds);
  const last = outdoors(round(999), field, 0.62, seconds);
  mix(out, last, 0.8);
  mix(out, low(spin, 5000), 0.7, 0.01);
  mix(
    out,
    grains(0.7, 22, { rand, from: 2600, to: 7200, size: 0.006, when: (r) => 0.04 + r * 0.6 }),
    0.26,
  );
  return finish(out, { target: 0.88, fadeOut: 0.3 });
}

function overheat() {
  const rand = dice(87);
  const steam = shape(
    band(white(1.3, rand), (t) => 5200 - t * 2300, 0.8),
    (t) => Math.min(1, t / 0.02) * Math.exp(-t / 0.42),
  );
  const out = silence(1.3);
  mix(out, steam, 1);
  for (const at of [0, 0.13, 0.26]) {
    mix(
      out,
      tone(0.07, 880, strike(0.002, 0.04), (p) => (p < 0.5 ? 1 : -1)),
      0.22,
      at,
    );
  }
  return finish(out, { target: 0.8, fadeOut: 0.3 });
}

function weaponSwap() {
  const rand = dice(89);
  const out = silence(0.46);
  mix(
    out,
    tone(
      0.24,
      (t) => 240 + 1500 * ease(t / 0.2),
      (t) => Math.sin((Math.PI * t) / 0.24) * 0.24,
      saw,
    ),
  );
  mix(
    out,
    shape(
      band(white(0.24, rand), (t) => 900 + t * 9000, 2),
      (t) => Math.sin((Math.PI * t) / 0.24),
    ),
    0.35,
  );
  for (const [at, pitch, gain] of [
    [0.004, 1.4, 0.5],
    [0.235, 0.9, 1],
  ]) {
    mix(
      out,
      ring(
        0.2,
        [
          [520 * pitch, 0.03, 0.7],
          [1370 * pitch, 0.022, 0.8],
          [2980 * pitch, 0.014, 0.6],
        ],
        rand,
      ),
      gain * 0.6,
      at,
    );
    mix(out, shape(white(0.02, rand), strike(0.0004, 0.003)), gain * 0.7, at);
  }
  return finish(drive(out, 1.3), { target: 0.85 });
}

// --- Explosions -----------------------------------------------------------
// A broad, uneven low end with enough upper harmonics to survive laptop speakers.
function rumble(seconds, seed, pitch) {
  const rand = dice(seed);
  const bed = pink(seconds, rand);
  const bass = band(bed, (t) => pitch * (0.76 + 0.63 * Math.exp(-t * 4)), 1.5);
  const grain = band(bed, pitch * 2.8, 1);
  const swell = level(low(white(seconds, rand), 8));
  const roar = drive(mix(level(bass), level(grain), 0.55), 1.8);
  return shape(
    roar,
    (t) => (0.78 + 0.4 * swell[Math.round(t * RATE)]) * Math.exp((-4 * t) / seconds),
  );
}

function blast(seed, size = 1, artillery = false) {
  const rand = dice(seed);
  const seconds = 2.2 + size * 1.15;
  const dry = silence(1.7 + size * 0.6);
  // Keep the attack separate from the slower wash of bass.
  mix(dry, shock(0.0025 * size), 1.35, 0.001);
  mix(dry, shock(0.011 * size), 1.2, 0.005);
  mix(
    dry,
    gas(1.6, seed + 3, {
      open: 10500,
      close: 180,
      sweep: 0.048 * size,
      quick: 0.044,
      slow: 0.24 * size,
    }),
    1.9,
    0.001,
  );
  mix(
    dry,
    tear(1.9, seed + 5, {
      from: 3600,
      to: 340,
      sweep: 0.19 * size,
      decay: 0.19 * size,
      rough: 42,
    }),
    2.25,
    0.006,
  );
  mix(dry, thump(1.1, 148 / Math.sqrt(size), 43, 0.037 * size, 0.14 * size), 1.22, 0.009);
  mix(dry, rumble(1.55 * size, seed + 7, 93 / Math.sqrt(size)), 0.84, 0.032);

  // A cluster of shorter collapses breaks up the continuous roar.
  const folds = artillery ? [0.058, 0.17, 0.32, 0.49] : [0.042, 0.125, 0.26];
  for (const offset of folds) {
    const at = offset * (0.8 + rand() * 0.4);
    const body = gas(0.82, Math.floor(rand() * 90000), {
      open: 900 + 2600 * rand(),
      close: 140,
      sweep: 0.045,
      quick: 0.042,
      slow: 0.16,
    });
    mix(body, shock(0.004 + 0.005 * rand()), 0.6);
    mix(dry, body, 1.22 * Math.exp(-at * 3.5), at);
  }
  if (artillery) {
    // A short, very wide crack followed by a second low concussion.
    mix(dry, sonicCrack(0.0018), 1.6, 0.015);
    mix(dry, thump(1.2, 105, 40, 0.046, 0.22), 1.1, 0.145);
    mix(dry, tear(1.35, seed + 8, { from: 1900, to: 240, decay: 0.26, rough: 24 }), 1.1, 0.14);
  }
  const hot = drive(dry, 1.32);
  const out = outdoors(hot, field, 0.42, seconds);
  mix(out, low(hot, 1500), 0.17, 0.22 + rand() * 0.15);
  mix(out, low(hot, 620), 0.1, 0.59 + rand() * 0.18);
  // Early grit and much sparser, heavier fragments hitting the ground.
  const debris = grains(seconds, Math.round(100 * size), {
    rand,
    from: 850,
    to: 7200,
    size: 0.008,
    when: (r) => 0.14 + r ** 1.7 * 1.46 * size,
  });
  mix(
    out,
    shape(debris, (t) => Math.exp(-t / (0.95 * size))),
    0.28,
  );
  for (let i = 0; i < 10; i++) {
    const at = 0.34 + rand() * size * 1.2;
    const hz = 190 + rand() * 480;
    const chunk = shape(band(white(0.15, rand), hz, 1.4), strike(0.0008, 0.023));
    mix(
      chunk,
      ring(
        0.14,
        [
          [hz * 2.3, 0.018, 0.14],
          [hz * 6, 0.024, 0.06],
        ],
        rand,
      ),
    );
    mix(out, chunk, 0.25 * Math.exp(-at * 0.68), at);
  }
  if (artillery) mix(out, rumble(3.5, seed + 15, 67), 0.28, 0.54);
  return finish(squeeze(out, { threshold: 0.39, ratio: 2.6, release: 0.18 }), {
    target: 0.96,
    fadeOut: 0.8,
  });
}

function blastFar(seed) {
  const dry = silence(2.6);
  mix(dry, shock(0.012), 1, 0.014);
  mix(
    dry,
    gas(1.5, seed, { open: 1600, close: 80, sweep: 0.1, quick: 0.12, slow: 0.49 }),
    2,
    0.015,
  );
  mix(dry, thump(1.4, 98, 39, 0.065, 0.28), 1.1, 0.02);
  mix(dry, rumble(2.5, seed + 1, 78), 0.92, 0.045);
  const out = outdoors(drive(dry, 1.3), horizon, 0.85, 4.6);
  mix(out, low(dry, 390), 0.26, 0.45 + dice(seed)() * 0.32);
  return finish(low(out, 1150), { fadeIn: 0.012, fadeOut: 1.2 });
}

// --- Bullets and hull -----------------------------------------------------
function bulletDirt(seed) {
  const rand = dice(seed);
  const out = silence(0.3);
  mix(
    out,
    shape(
      low(white(0.3, rand), (t) => 600 + 3800 * Math.exp(-t / 0.02)),
      strike(0.0006, 0.026),
    ),
    1.1,
  );
  mix(out, thump(0.12, 210, 90, 0.012, 0.022), 0.8);
  mix(out, grains(0.3, 12, { rand, when: (r) => 0.02 + r * 0.2, size: 0.005 }), 0.4);
  return finish(out, { target: 0.85 });
}

function bulletMetal(seed, pitch) {
  const rand = dice(seed);
  const out = silence(0.42);
  mix(out, shape(high(white(0.03, rand), 1800), strike(0.0003, 0.0035)), 1);
  mix(
    out,
    ring(
      0.42,
      [
        [690 * pitch, 0.05, 0.35],
        [1580 * pitch, 0.07, 0.6],
        [2790 * pitch, 0.06, 0.6],
        [4410 * pitch, 0.035, 0.4],
        [6230 * pitch, 0.02, 0.25],
      ],
      rand,
    ),
    0.55,
  );
  mix(out, thump(0.08, 320, 140, 0.01, 0.015), 0.7);
  return finish(drive(out, 1.5), { target: 0.85 });
}

/** A round glancing off armour and whining away. */
function ricochet(seed) {
  const rand = dice(seed);
  const out = silence(0.75);
  mix(out, bulletMetal(seed + 1, 1.2), 0.6);
  const fall = (t) => 3600 * Math.exp(-t * 2.1) + 500;
  mix(
    out,
    tone(
      0.7,
      (t) => fall(t) * (1 + 0.035 * Math.sin(TAU * 47 * t)),
      (t) => Math.min(1, t / 0.01) * Math.exp(-t / 0.2) * 0.5,
    ),
    1,
    0.008,
  );
  mix(
    out,
    shape(
      band(white(0.7, rand), (t) => fall(t) * 1.4, 5),
      strike(0.01, 0.15),
    ),
    0.7,
    0.008,
  );
  return finish(outdoors(out, street, 0.12, 0.75), { target: 0.8, fadeOut: 0.2 });
}

/** Our own hull being struck, heard from inside it. */
function hullHit() {
  const rand = dice(401);
  const out = silence(1.1);
  mix(out, shock(0.006), 1.2, 0.001);
  mix(out, gas(0.6, 402, { open: 5200, close: 150, sweep: 0.03, quick: 0.04, slow: 0.12 }), 1.3);
  mix(out, thump(0.7, 140, 48, 0.03, 0.11), 1);
  mix(out, tear(0.6, 403, { from: 3000, to: 700, sweep: 0.06, decay: 0.07 }), 1.6);
  mix(
    out,
    ring(
      1.1,
      [
        [143, 0.3, 0.7],
        [268, 0.26, 0.6],
        [431, 0.21, 0.6],
        [782, 0.15, 0.5],
        [1325, 0.1, 0.4],
        [2210, 0.06, 0.3],
      ],
      rand,
    ),
    0.5,
    0.002,
  );
  return finish(drive(out, 1.8), { target: 0.95, fadeOut: 0.3 });
}

/** A shell against concrete: a dull, dense crash and falling blocks. */
function wallHit() {
  const rand = dice(411);
  const out = silence(1.9);
  mix(out, blast(412, 0.8), 0.8);
  for (let i = 0; i < 9; i += 1) {
    const at = 0.16 + rand() * 0.85;
    const pitch = 0.6 + rand() * 0.7;
    const block = silence(0.2);
    mix(block, thump(0.2, 150 * pitch, 62 * pitch, 0.02, 0.04), 1);
    mix(block, shape(band(white(0.2, rand), 620 * pitch, 0.9), strike(0.002, 0.03)), 1.5);
    mix(out, block, 0.34 * (1 - at * 0.6), at);
  }
  return finish(out, { target: 0.95, fadeOut: 0.6 });
}

// --- The Juggernaut's legs ------------------------------------------------
/**
 * Sharp steel toes: a tick, a dull knock through the strut and grit after it.
 * Short and dry, because four of them land several times a second.
 */
function footstep(seed, { weight = 1, hard = false }) {
  const rand = dice(seed);
  const out = silence(0.34);
  const pitch = (0.92 + rand() * 0.16) / weight ** 0.25;
  mix(out, shape(high(white(0.02, rand), 1500), strike(0.0003, 0.0026)), hard ? 1.15 : 0.85);
  mix(out, thump(0.16, 230 * pitch, 84 * pitch, 0.01, 0.019 * weight), 0.8 * weight);
  mix(
    out,
    ring(
      0.3,
      [
        [318 * pitch, 0.032, 0.55],
        [742 * pitch, 0.026, 0.55],
        [1385 * pitch, hard ? 0.045 : 0.018, 0.5],
        [2460 * pitch, hard ? 0.032 : 0.012, 0.36],
        [4080 * pitch, hard ? 0.018 : 0.007, 0.24],
      ],
      rand,
    ),
    hard ? 0.85 : 0.62,
  );
  const grit = shape(
    band(white(0.3, rand), hard ? 3400 : 1700, 0.8),
    (t) => Math.min(1, t / 0.006) * Math.exp(-t / (hard ? 0.022 : 0.045)),
  );
  mix(out, grit, 1.05 * weight, 0.004);
  mix(
    out,
    grains(0.3, 7, { rand, from: 1400, to: 5200, size: 0.004, when: (r) => 0.02 + r * 0.14 }),
    0.4,
  );
  return finish(drive(out, 1.5), { target: 0.9, fadeOut: 0.08 });
}

/** One leg actuator: a quick rising whirr with a valve tick at the end. */
function servo(seed, pitch) {
  const rand = dice(seed);
  const seconds = 0.17;
  const bow = (t) => Math.sin(Math.PI * Math.min(1, t / seconds)) ** 0.8;
  const run = (t) => pitch * (360 + 620 * ease(t / 0.1) - 260 * ease((t - 0.1) / 0.07));
  const out = silence(seconds + 0.05);
  mix(
    out,
    low(
      tone(seconds, run, (t) => bow(t) * 0.5, saw),
      3600,
    ),
    0.7,
  );
  mix(
    out,
    tone(
      seconds,
      (t) => run(t) * 3.02,
      (t) => bow(t) * 0.24,
    ),
  );
  mix(
    out,
    shape(
      band(white(seconds, rand), (t) => run(t) * 4, 2.5),
      bow,
    ),
    0.55,
  );
  mix(out, shape(high(white(0.02, rand), 2500), strike(0.0004, 0.003)), 0.4, 0.155);
  return finish(out, { target: 0.75, fadeOut: 0.03 });
}

/** The power pack under load, built from whole cycles so it loops exactly. */
function sprintLoop() {
  const seconds = 1.5;
  const out = silence(seconds);
  const rand = dice(503);
  for (const [hz, gain] of [
    [58, 0.22],
    [116, 0.34],
    [174, 0.24],
    [348, 0.26],
    [696, 0.2],
    [1392, 0.14],
    [2088, 0.08],
  ]) {
    const phase = rand();
    for (let i = 0; i < out.length; i += 1) {
      const t = i / RATE;
      const tremble = 1 + 0.16 * Math.sin(TAU * 12 * t + phase * 9);
      out[i] += Math.sin(TAU * (hz * t + phase)) * gain * tremble;
    }
  }
  wrap(
    out,
    seamless(seconds, (length) => band(white(length, rand), 1700, 0.7)),
    0.42,
  );
  return level(centred(drive(out, 1.1)), 0.8);
}

/** Toes dragged sideways through gravel. */
function skid() {
  const rand = dice(511);
  const seconds = 0.85;
  const out = silence(seconds);
  const grind = (t) => Math.min(1, t / 0.03) * Math.exp(-t / 0.26);
  mix(
    out,
    shape(
      band(pink(seconds, rand), (t) => 2100 - t * 1300, 0.8),
      grind,
    ),
    2.2,
  );
  mix(
    out,
    shape(
      band(white(seconds, rand), 5200, 1.2),
      (t) => grind(t) * (0.6 + 0.4 * Math.sin(TAU * 61 * t)),
    ),
    0.5,
  );
  mix(
    out,
    tone(
      seconds,
      (t) => 900 - t * 420 + 40 * Math.sin(TAU * 33 * t),
      (t) => grind(t) * 0.1,
      saw,
    ),
  );
  mix(
    out,
    grains(seconds, 46, { rand, from: 900, to: 5200, size: 0.006, when: (r) => r ** 1.5 * 0.7 }),
    0.55,
  );
  return finish(out, { target: 0.82, fadeOut: 0.2 });
}

function jumpWindup() {
  const rand = dice(521);
  const out = silence(0.24);
  mix(
    out,
    low(
      tone(
        0.22,
        (t) => 520 - 300 * ease(t / 0.2),
        (t) => Math.sin((Math.PI * t) / 0.22) * 0.5,
        saw,
      ),
      2600,
    ),
  );
  mix(
    out,
    shape(
      band(white(0.22, rand), (t) => 2600 - t * 8000, 1.6),
      (t) => Math.sin((Math.PI * t) / 0.22),
    ),
    0.6,
  );
  mix(out, thump(0.2, 120, 64, 0.04, 0.06), 0.6, 0.02);
  return finish(out, { target: 0.8 });
}

function jumpLaunch() {
  const rand = dice(523);
  const out = silence(0.95);
  mix(out, thump(0.5, 210, 46, 0.035, 0.11), 1.3);
  mix(out, gas(0.7, 524, { open: 6800, close: 320, sweep: 0.07, quick: 0.06, slow: 0.16 }), 1.2);
  mix(
    out,
    ring(
      0.4,
      [
        [410, 0.05, 0.6],
        [930, 0.04, 0.6],
        [2150, 0.025, 0.4],
      ],
      rand,
    ),
    0.5,
  );
  mix(
    out,
    shape(
      band(white(0.9, rand), (t) => 3900 - t * 2500, 0.9),
      (t) => Math.min(1, t / 0.02) * Math.exp(-t / 0.2),
    ),
    0.5,
  );
  return finish(drive(outdoors(out, street, 0.12, 0.95), 1.4), { fadeOut: 0.2 });
}

function landing(heavy) {
  const seed = heavy ? 531 : 533;
  const rand = dice(seed);
  const out = silence(heavy ? 1.15 : 0.6);
  // Four feet never land at quite the same moment.
  for (let i = 0; i < 4; i += 1) {
    mix(
      out,
      footstep(seed * 10 + i, { weight: heavy ? 1.5 : 1 }),
      0.8,
      i * (heavy ? 0.013 : 0.018),
    );
  }
  mix(
    out,
    thump(0.7, heavy ? 128 : 150, heavy ? 36 : 52, 0.04, heavy ? 0.13 : 0.05),
    heavy ? 1.3 : 0.7,
  );
  mix(
    out,
    tear(0.8, seed + 7, { from: 1900, to: 420, sweep: 0.08, decay: heavy ? 0.1 : 0.04 }),
    heavy ? 2 : 0.9,
  );
  mix(
    out,
    gas(0.8, seed + 1, {
      open: 3200,
      close: 140,
      sweep: 0.05,
      quick: 0.05,
      slow: heavy ? 0.2 : 0.08,
    }),
    heavy ? 1.2 : 0.6,
  );
  if (heavy) {
    const relief = shape(
      band(white(0.6, rand), (t) => 4300 - t * 2400, 1),
      (t) => Math.min(1, t / 0.03) * Math.exp(-t / 0.15),
    );
    mix(out, relief, 0.36, 0.16);
    mix(
      out,
      ring(
        0.5,
        [
          [186, 0.12, 0.7],
          [402, 0.09, 0.6],
          [1120, 0.05, 0.4],
        ],
        rand,
      ),
      0.5,
      0.01,
    );
  }
  return finish(drive(out, 1.6), { target: heavy ? 0.96 : 0.9, fadeOut: 0.25 });
}

// --- The Tide -----------------------------------------------------------
/**
 * Their guns keep the weight of a real cannon but the discharge underneath is
 * electric: a falling, slightly detuned howl nothing with a crew would make.
 */
function tideGun(seed, size) {
  const out = silence(1.1 + size * 0.4);
  const pitch = 1 / size ** 0.6;
  mix(out, sonicCrack(0.0012), 0.6, 0.001);
  mix(out, shock(0.005 * size), 1.3, 0.003);
  mix(
    out,
    gas(1, seed, {
      open: 6200,
      close: 170,
      sweep: 0.04 * size,
      quick: 0.05 * size,
      slow: 0.2 * size,
    }),
    1.6,
    0.002,
  );
  mix(
    out,
    tear(0.9, seed + 5, { from: 2600, to: 520, sweep: 0.12 * size, decay: 0.12 * size, rough: 60 }),
    2,
    0.002,
  );
  mix(out, thump(0.9, 150 * pitch, 40 * pitch + 6, 0.045 * size, 0.14 * size), 1.1, 0.002);
  const howl = (detune) =>
    tone(
      0.6,
      (t) => pitch * detune * (170 + 900 * Math.exp(-t / 0.06)),
      strike(0.004, 0.1 * size),
      saw,
    );
  mix(out, low(howl(1), 3200), 0.28, 0.003);
  mix(out, low(howl(1.031), 3200), 0.28, 0.003);
  return finish(
    squeeze(outdoors(drive(out, 1.8), field, 0.4, 2 + size * 0.4), {
      threshold: 0.32,
      ratio: 2.5,
      release: 0.12,
    }),
    { target: 0.95, fadeOut: 0.5 },
  );
}

/** The Squall's howitzer, always far off: a double thud that rolls for seconds. */
function squallLaunch(seed = 611) {
  const rand = dice(seed);
  const dry = silence(2);
  mix(dry, shock(0.01), 1.2, 0.006);
  mix(
    dry,
    gas(1.6, seed, {
      open: 4400,
      close: 130,
      sweep: 0.055,
      quick: 0.085,
      slow: 0.35,
    }),
    1.88,
    0.007,
  );
  mix(dry, thump(1.6, 129, 39, 0.065, 0.26), 1.42, 0.01);
  mix(dry, rumble(1.8, seed + 1, 106), 0.72, 0.05);
  // A metallic bark and the rising rush that distinguishes a launch from a hit.
  mix(
    dry,
    ring(
      0.9,
      [
        [171, 0.11, 0.31],
        [389, 0.14, 0.16],
        [958, 0.08, 0.1],
      ],
      rand,
    ),
    1,
    0.02,
  );
  const lift = band(pink(1.32, rand), (t) => 180 + 1160 * ease(t / 0.94), 2.5);
  mix(dry, shape(level(lift), strike(0.21, 0.25)), 0.68, 0.04);
  const hot = drive(dry, 1.45);
  const out = outdoors(hot, horizon, 0.62, 4.2);
  mix(out, low(hot, 990), 0.41, 0.27 + rand() * 0.1);
  mix(out, low(hot, 460), 0.16, 0.69 + rand() * 0.19);
  return finish(low(out, 2600), { fadeIn: 0.004, fadeOut: 1 });
}

// Both takes have the same length so the last rush meets the impact.
function incoming(seed = 621, detune = 1) {
  const rand = dice(seed);
  const seconds = 2.6;
  const out = silence(seconds);
  const near = (t) => t / seconds;
  const flutter = level(low(white(seconds, rand), 12));
  const pitch = (t) =>
    detune *
    (1520 - 640 * near(t) - 555 * near(t) ** 4) *
    (1 + 0.015 * Math.sin(TAU * 18 * t) + 0.032 * flutter[Math.round(t * RATE)]);
  const swell = (t) => 0.065 + 0.84 * near(t) ** 1.65;
  const wind = pink(seconds, rand);
  // Air resonance carries the whistle, with a quieter pitched edge behind it.
  mix(out, shape(level(band(wind, pitch, 13)), swell), 0.68);
  mix(
    out,
    tone(seconds, pitch, (t) => swell(t) * (1 - 0.7 * near(t) ** 7)),
    0.27,
  );
  mix(
    out,
    tone(seconds, (t) => pitch(t) * (1.53 - near(t) * 0.07), swell),
    0.083,
  );
  const rush = band(white(seconds, rand), (t) => 3100 - near(t) ** 2 * 2400, 0.81);
  mix(
    out,
    shape(level(rush), (t) => 0.04 + 0.72 * near(t) ** 3.6),
  );
  mix(
    out,
    shape(level(low(wind, 350)), (t) => near(t) ** 6),
    0.92,
  );
  return finish(squeeze(out, { threshold: 0.23, ratio: 2 }), {
    target: 0.89,
    fadeIn: 0.23,
    fadeOut: 0.018,
  });
}

/** A shell passing close by without hitting. */
function flyby() {
  const rand = dice(631);
  const seconds = 0.9;
  const out = silence(seconds);
  const pass = (t) => 1 / (1 + ((t - 0.3) / 0.085) ** 2);
  const pitch = (t) => 900 - 420 * Math.tanh((t - 0.3) / 0.07);
  mix(
    out,
    shape(
      band(white(seconds, rand), (t) => pitch(t) * 1.6, 1.8),
      pass,
    ),
    1.6,
  );
  mix(
    out,
    tone(seconds, pitch, (t) => pass(t) * 0.3),
  );
  mix(out, sonicCrack(0.0016), 0.9, 0.296);
  return finish(outdoors(out, street, 0.2, seconds), { target: 0.85, fadeOut: 0.25 });
}

// --- The fortress ---------------------------------------------------------
/** A rotor siren winding up over the walls. */
function siren() {
  const seconds = 6;
  const turn = (t) => ease(t / 1.7) * (1 - ease((t - 3.7) / 2.2)) + 0.28 * ease((t - 3.7) / 2.2);
  const loud = (t) => Math.min(1, t / 0.5) * (1 - ease((t - 4.3) / 1.7));
  const rotor = (ratio, gain) =>
    tone(
      seconds,
      (t) => ratio * (95 + 345 * turn(t)),
      (t) => loud(t) * gain,
      (p) => (p < 0.46 ? 1 : -1),
    );
  const out = silence(seconds);
  mix(out, rotor(1, 0.5));
  mix(out, rotor(1.2, 0.42));
  const horn = silence(seconds);
  mix(horn, band(out, 640, 0.8), 1);
  mix(horn, band(out, 1500, 1.3), 0.55);
  return finish(low(outdoors(drive(horn, 1.2), horizon, 0.5, seconds), 3400), {
    target: 0.85,
    fadeIn: 0.05,
    fadeOut: 0.8,
  });
}

/** The core is failing: two hard tones, made to be unpleasant. */
function alarm() {
  const square = (p) => (p < 0.5 ? 1 : -1);
  const out = silence(0.62);
  mix(
    out,
    tone(0.22, 988, (t) => Math.min(1, t / 0.004, (0.22 - t) / 0.01), square),
    0.5,
  );
  mix(
    out,
    tone(0.22, 740, (t) => Math.min(1, t / 0.004, (0.22 - t) / 0.01), square),
    0.5,
    0.24,
  );
  return finish(outdoors(band(out, 1300, 0.6), street, 0.2, 0.62), { target: 0.7, fadeOut: 0.1 });
}

/** A low field horn when a wave has been broken. */
function horn() {
  const seconds = 3.4;
  const out = silence(seconds);
  const note = (hz, at, length, gain) => {
    const swell = (t) => Math.min(1, t / 0.14) * (1 - ease((t - length + 0.5) / 0.5));
    for (const [ratio, part] of [
      [1, 1],
      [1.004, 0.8],
      [0.5, 0.7],
    ]) {
      mix(
        out,
        low(
          tone(length, hz * ratio, (t) => swell(t) * part * gain, saw),
          (t) => 260 + 1300 * swell(t),
        ),
        0.4,
        at,
      );
    }
  };
  note(146.8, 0, 1.2, 1);
  note(220, 0.62, 2.4, 1);
  note(293.7, 0.66, 2.3, 0.55);
  return finish(outdoors(out, horizon, 0.45, seconds), { target: 0.8, fadeIn: 0.02, fadeOut: 0.7 });
}

/**
 * The godown doors: two blasts of a warning buzzer, a motor taking the strain,
 * steel wheels over the joints of a rail, and a stop that shakes the building.
 */
function doorRoll() {
  const rand = dice(691);
  const seconds = 6.4;
  const travel = 4.6;
  const out = silence(seconds);
  // Half a sine, so the wheels gather way and slow down like the doors do.
  const speed = (t) => Math.sin(Math.PI * Math.min(1, Math.max(0, t / travel)));
  const run = (t) => Math.min(1, speed(t) * 1.5);

  for (const at of [0, 0.42]) {
    const gate = (t) => Math.min(1, t / 0.01, (0.3 - t) / 0.02);
    const buzz = silence(0.3);
    for (const hz of [196, 247])
      mix(
        buzz,
        tone(0.3, hz, gate, (p) => (p < 0.3 ? 1 : -1)),
        0.5,
      );
    mix(out, band(buzz, 900, 0.7), 0.55, at);
  }
  mix(
    out,
    low(
      tone(
        travel,
        (t) => 46 + 52 * speed(t),
        (t) => run(t) * 0.5,
        saw,
      ),
      (t) => 320 + 620 * speed(t),
    ),
    0.75,
  );
  mix(
    out,
    shape(
      low(pink(travel, rand), (t) => 180 + 420 * speed(t)),
      run,
    ),
    2.2,
  );
  mix(
    out,
    shape(
      band(white(travel, rand), (t) => 900 + 1500 * speed(t), 1.6),
      (t) => run(t) * (0.5 + 0.5 * Math.sin(TAU * 11 * t) ** 2),
    ),
    0.34,
  );
  // Wheels over the joints. They come quicker in the middle of the run.
  let rolled = 0;
  for (let t = 0.12; t < travel - 0.1; t += 0.01) {
    rolled += speed(t) * 0.01;
    if (rolled < 0.21) continue;
    rolled -= 0.21;
    const pitch = 0.9 + rand() * 0.25;
    const knock = silence(0.4);
    mix(knock, thump(0.2, 170 * pitch, 70 * pitch, 0.012, 0.03), 0.9);
    const modes = [
      [236 * pitch, 0.07, 0.5],
      [587 * pitch, 0.05, 0.4],
      [1320 * pitch, 0.03, 0.3],
    ];
    mix(knock, ring(0.4, modes, rand), 0.5);
    mix(out, knock, 0.5 + rand() * 0.25, t);
  }
  // One dry bearing complains on the way.
  mix(
    out,
    tone(
      1.5,
      (t) => 1180 + 260 * Math.sin(t * 2.1) + 24 * Math.sin(TAU * 17 * t),
      (t) => Math.sin((Math.PI * t) / 1.5) ** 2 * 0.1,
      saw,
    ),
    0.5,
    1.7,
  );
  const stop = silence(1.6);
  mix(stop, thump(0.9, 120, 38, 0.04, 0.14), 1.5);
  mix(stop, shape(band(white(0.5, rand), 700, 0.7), strike(0.001, 0.05)), 1.1);
  mix(
    stop,
    ring(
      1.6,
      [
        [94, 0.5, 0.7],
        [171, 0.42, 0.6],
        [263, 0.3, 0.5],
        [498, 0.2, 0.35],
        [911, 0.1, 0.25],
      ],
      rand,
    ),
    0.7,
  );
  mix(out, stop, 1, travel - 0.06);
  return finish(
    squeeze(outdoors(drive(out, 1.3), street, 0.34, seconds), { threshold: 0.36, ratio: 2.4 }),
    { target: 0.9, fadeIn: 0.004, fadeOut: 0.5 },
  );
}

/** Wind over the valley with a front line somewhere behind the hills. */
function front() {
  const seconds = 14;
  const overlap = 2;
  const rand = dice(701);
  const total = seconds + overlap;
  const long = silence(total);
  const gust = (t) => 0.55 + 0.25 * Math.sin(t * 0.83) + 0.2 * Math.sin(t * 1.9 + 1.3);
  mix(
    long,
    shape(
      low(pink(total, rand), (t) => 260 + 260 * gust(t)),
      gust,
    ),
    1.1,
  );
  mix(
    long,
    shape(
      band(pink(total, rand), (t) => 620 + 420 * gust(t + 4), 1.4),
      (t) => gust(t + 4) ** 2,
    ),
    0.5,
  );
  for (const [at, gain, seed] of [
    [1.1, 0.5, 11],
    [1.5, 0.34, 13],
    [4.7, 0.62, 17],
    [7.2, 0.3, 19],
    [7.5, 0.42, 23],
    [7.9, 0.3, 29],
    [10.6, 0.5, 31],
  ]) {
    mix(long, low(blastFar(700 + seed), 260), gain, at);
  }
  // Fade the last stretch into the first so the loop has no seam.
  return level(loopFade(long, seconds, overlap), 0.85);
}

function loopFade(long, seconds, overlap) {
  const out = silence(seconds);
  const fade = samples(overlap);
  for (let i = 0; i < out.length; i += 1) out[i] = long[i];
  for (let i = 0; i < fade; i += 1) {
    const k = Math.sin(((i / fade) * Math.PI) / 2);
    const j = Math.cos(((i / fade) * Math.PI) / 2);
    out[i] = long[i] * k + long[out.length + i] * j;
  }
  return out;
}

/** Steady rain across the open valley: warm curtain wash with fine ground patter. */
function rainLoop() {
  const seconds = 12;
  const overlap = 2;
  const rand = dice(709);
  const total = seconds + overlap;
  const swell = (t) =>
    0.84 +
    0.1 * Math.sin((TAU * t) / seconds + 0.5) +
    0.06 * Math.sin((TAU * 2 * t) / seconds + 2.1);
  const wash = shape(
    low(high(pink(total, rand), 190), (t) => 3100 + 600 * swell(t), 0.6),
    swell,
  );
  const mist = shape(
    band(pink(total, rand), (t) => 2400 + 500 * swell(t + 3), 0.75),
    (t) => 0.36 * swell(t + 3),
  );
  const long = silence(total);
  mix(long, wash, 1);
  mix(long, mist, 1);
  mix(
    long,
    grains(total - 0.1, 420, {
      rand,
      from: 1100,
      to: 4400,
      size: 0.0045,
      when: (r) => 0.02 + r * (total - 0.14),
    }),
    0.11,
  );
  mix(
    long,
    grains(total - 0.1, 140, {
      rand,
      from: 420,
      to: 1150,
      size: 0.009,
      when: (r) => 0.02 + r * (total - 0.14),
    }),
    0.13,
  );
  const tamed = squeeze(long, { threshold: 0.42, ratio: 2.2, release: 0.06 });
  return level(centred(loopFade(tamed, seconds, overlap)), 0.82);
}

/** Rain heard under a roof or inside an armored cockpit: warm roar and metal patter. */
function rainCoverLoop() {
  const seconds = 12;
  const overlap = 2;
  const rand = dice(719);
  const total = seconds + overlap;
  const swell = (t) =>
    0.86 +
    0.08 * Math.sin((TAU * t) / seconds + 0.5) +
    0.06 * Math.sin((TAU * 2 * t) / seconds + 2.1);
  const wash = shape(
    low(high(pink(total, rand), 95), (t) => 560 + 90 * swell(t), 0.65),
    swell,
  );
  const long = silence(total);
  mix(long, wash, 1);
  mix(long, shape(band(pink(total, rand), 920, 1.1), swell), 0.16);
  mix(
    long,
    low(
      grains(total - 0.1, 210, {
        rand,
        from: 680,
        to: 2100,
        size: 0.006,
        when: (r) => 0.02 + r * (total - 0.14),
      }),
      2200,
    ),
    0.18,
  );
  mix(
    long,
    grains(total - 0.1, 75, {
      rand,
      from: 340,
      to: 720,
      size: 0.011,
      when: (r) => 0.02 + r * (total - 0.14),
    }),
    0.14,
  );
  const tamed = squeeze(long, { threshold: 0.42, ratio: 2.2, release: 0.06 });
  return level(centred(loopFade(tamed, seconds, overlap)), 0.8);
}

const CLIPS = {
  'cannon-a': () => cannon(101),
  'cannon-b': () => cannon(131, 0.965),
  'cannon-far': () => cannonFar(151),
  'cannon-reload': cannonReload,
  'minigun-start': minigunStart,
  'minigun-spin': minigunSpin,
  'minigun-fire': minigunFire,
  'minigun-stop': minigunStop,
  overheat,
  'weapon-swap': weaponSwap,
  'blast-a': () => blast(201),
  'blast-b': () => blast(231, 1.12),
  'blast-heavy': () => blast(261, 1.7),
  'blast-heavy-b': () => blast(267, 1.55),
  'blast-artillery-a': () => blast(271, 1.9, true),
  'blast-artillery-b': () => blast(277, 1.78, true),
  'blast-far': () => blastFar(281),
  'blast-far-b': () => blastFar(287),
  'bullet-dirt': () => bulletDirt(321),
  'bullet-metal-a': () => bulletMetal(331, 1),
  'bullet-metal-b': () => bulletMetal(341, 1.22),
  ricochet: () => ricochet(351),
  'hull-hit': hullHit,
  'wall-hit': wallHit,
  'step-a': () => footstep(451, {}),
  'step-b': () => footstep(453, {}),
  'step-c': () => footstep(457, {}),
  'step-run-a': () => footstep(461, { weight: 1.3 }),
  'step-run-b': () => footstep(463, { weight: 1.35 }),
  'step-hard': () => footstep(467, { weight: 1.15, hard: true }),
  'servo-a': () => servo(471, 1),
  'servo-b': () => servo(473, 1.16),
  'sprint-loop': sprintLoop,
  skid,
  'jump-windup': jumpWindup,
  'jump-launch': jumpLaunch,
  'land-light': () => landing(false),
  'land-heavy': () => landing(true),
  'tide-gun': () => tideGun(601, 1),
  'tide-cannon': () => tideGun(641, 1.7),
  'squall-launch': squallLaunch,
  'squall-launch-b': () => squallLaunch(617),
  incoming,
  'incoming-b': () => incoming(631, 0.89),
  flyby,
  siren,
  alarm,
  horn,
  'door-roll': doorRoll,
  'front-loop': front,
  'rain-loop': rainLoop,
  'rain-cover-loop': rainCoverLoop,
};

mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
let bytes = 0;
for (const [name, build] of Object.entries(CLIPS)) {
  const path = `${OUT}${name}.wav`;
  if (only.length && !only.includes(name)) continue;
  writeWav(path, build());
  bytes += statSync(path).size;
}
console.log(`${Object.keys(CLIPS).length} clips, ${(bytes / 1e6).toFixed(1)} MB written to ${OUT}`);
