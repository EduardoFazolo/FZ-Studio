// The chip samples of the console family: a few short sounds, each computed once at one pitch and stored the
// way a late-1990s console's sound chip stored its instruments (22.05 kHz, 4 bits per sample). Every note
// of the family is one of these read faster or slower (see ../console.js).
//
// Nothing here is a recording and nothing models a real instrument: each sample is a formula (sawtooth and
// sine waves, frequency modulation, noise, filters).
import { butter, sosfilt, rng, gaussian, resamplePoly } from '../../../core/dsp.js';
import { convolveFull } from '../../../core/fft.js';
import { adpcm } from '../../../effects/chip.js';

/** the rate the chip stores its samples at */
export const CHIP_RATE = 22050;
/** the samples are computed at twice the chip's rate and then brought down to it */
const RATE = 2 * CHIP_RATE;
/** the pitch the samples are made at: middle C */
export const ROOT = 261.63;

const TAU = 2 * Math.PI;

/** seconds since the start of the sample, for each of its samples */
function times(seconds) {
  const n = Math.floor(seconds * RATE);
  const t = new Float64Array(n);
  for (let i = 0; i < n; i++) t[i] = i / RATE;
  return t;
}

const noise = (n, normal) => Float64Array.from({ length: n }, () => normal());
const peakOf = (x) => x.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
const band = (from, to, x) => sosfilt(butter(2, [from, to], 'band', RATE), x);
const low = (hz, x) => sosfilt(butter(2, hz, 'low', RATE), x);

/** A sawtooth with no partial above 10 kHz, starting at a random point of its cycle. */
function saw(f, n, random) {
  const start = random();
  const y = new Float64Array(n);
  for (let k = 1; k <= Math.floor(10000 / f); k++) {
    for (let i = 0; i < n; i++) y[i] += Math.sin(TAU * k * ((f * i) / RATE + start)) / k;
  }
  return y;
}

/** Several sawtooths a few cents apart, averaged: an ensemble that never moves in pitch. */
function saws(f, cents, n, random) {
  const y = new Float64Array(n);
  for (const c of cents) {
    const one = saw(f * 2 ** (c / 1200), n, random);
    for (let i = 0; i < n; i++) y[i] += one[i] / cents.length;
  }
  return y;
}

/**
 * A band-pass for a filter that moves while it runs. Same filter as butter(2, [from, to], 'band'), with its
 * two sections arranged so that the first cuts the top and the second cuts the bottom: when the settings
 * change between blocks, what is left inside the filter carries over differently for each arrangement, and
 * this is the one these samples were made with.
 */
function movingBand(from, to) {
  const [[gain, , , a1, a2], [, , , b1, b2]] = butter(2, [from, to], 'band', RATE);
  return [
    [gain, 2 * gain, gain, a1, a2],
    [1, -2, 1, b1, b2],
  ];
}

/** One filter section that passes a narrow band around `hz` (the wider the lower `q`): level 1 at `hz`. */
function peakSection(hz, q, rate) {
  const w = (TAU * hz) / rate;
  const gain = 1 / (1 + Math.tan(w / q / 2));
  return [1 - gain, 0, -(1 - gain), -2 * gain * Math.cos(w), 2 * gain - 1];
}

/**
 * A low-pass falling 24 dB per octave whose cutoff moves (one value of `cutoff` per sample, read every 64
 * samples), with a bump at the cutoff: the filter of an analog synthesizer. `resonance` 0..1 sets the bump.
 */
function sweepingLowpass(x, cutoff, resonance) {
  const y = new Float64Array(x.length);
  const lowState = [
    [0, 0],
    [0, 0],
  ];
  const bumpState = [[0, 0]];
  for (let b = 0; b < x.length; b += 64) {
    const hz = Math.min(cutoff[b], RATE * 0.45);
    const section = butter(2, hz, 'low', RATE)[0];
    const passed = sosfilt([section, section], x.subarray(b, b + 64), lowState);
    const bump = sosfilt([peakSection(hz, 1.2 + 4 * resonance, RATE)], passed, bumpState);
    for (let i = 0; i < passed.length; i++) y[b + i] = passed[i] + resonance * 0.6 * bump[i];
  }
  return y;
}

// ---- the samples: each returns { x, loop } with loop = [from, to] in seconds, or null ---------------------

/** Sawtooths through a filter that opens to about 2.3 kHz and settles near 1 kHz, a breath at the start, and
 *  a slow phaser: notches that climb through the tone once over the sample. */
function sweep(cents, random, normal) {
  const t = times(4);
  const n = t.length;
  const cutoff = t.map(
    (s) =>
      300 +
      2200 * (1 - Math.exp(-s / 0.55)) * Math.exp(-Math.max(s - 1, 0) / 1.6) +
      450 * Math.min(Math.max(s, 0), 1),
  );
  const tone = sweepingLowpass(saws(ROOT, cents, n, random), cutoff, 0.7);
  const breath = band(1500, 5000, noise(n, normal));
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++)
    x[i] = tone[i] * Math.min(t[i] / 0.04, 1) + breath[i] * Math.exp(-t[i] / 0.07) * 0.5;
  // the phaser: four all-pass stages whose turning point climbs from 250 Hz to 2.5 kHz, mixed with the tone
  const turned = Float64Array.from(x);
  const state = [0, 0, 0, 0];
  for (let b = 0; b < n; b += 32) {
    const c = Math.tan((Math.PI * 250 * 10 ** (t[b] / 4)) / RATE);
    const a = (c - 1) / (c + 1);
    for (let stage = 0; stage < 4; stage++) {
      let z = state[stage];
      for (let i = b; i < Math.min(n, b + 32); i++) {
        const out = a * turned[i] + z;
        z = turned[i] - a * out;
        turned[i] = out;
      }
      state[stage] = z;
    }
  }
  for (let i = 0; i < n; i++) x[i] = 0.6 * x[i] + 0.4 * turned[i];
  return { x, loop: [1.6, 3.6] };
}

/** Three near-sines a few cents apart with a little second harmonic, two octaves above the root. */
function air(random) {
  const t = times(3);
  const f = ROOT * 4;
  const x = new Float64Array(t.length);
  for (const c of [-5, 0, 5]) {
    const fc = f * 2 ** (c / 1200);
    const start = random() * 6.28;
    for (let i = 0; i < t.length; i++)
      x[i] += Math.sin(TAU * fc * t[i] + start) + 0.2 * Math.sin(2 * TAU * fc * t[i]);
  }
  return { x: x.map((v, i) => v * Math.min(t[i] / 0.03, 1)), loop: [1.0, 2.8] };
}

/** A sine with a little second and third harmonic, so a small speaker still hints at it. */
function sub() {
  const t = times(2);
  const x = t.map(
    (s) =>
      Math.sin(TAU * ROOT * s) + 0.15 * Math.sin(2 * TAU * ROOT * s) + 0.05 * Math.sin(3 * TAU * ROOT * s),
  );
  return { x, loop: [0.5, 1.5] };
}

/** A gong-like low hit an octave under the root: a sine whose phase is driven by another 1.414 times higher
 *  (so its overtones are not harmonics), over a plain sine, with a short thud of noise. */
function boom(random, normal) {
  const t = times(2.6);
  const f = ROOT / 2;
  const thud = band(200, 1500, noise(t.length, normal));
  const x = t.map((s, i) => {
    const depth = 2.4 * Math.exp(-s / 0.22) + 0.7;
    const metal = Math.sin(TAU * f * s + depth * Math.sin(TAU * f * 1.414 * s)) * Math.exp(-s / 0.6);
    const body = 0.9 * Math.sin(TAU * f * s) * Math.exp(-s / 0.75);
    return (metal + body + thud[i] * Math.exp(-s / 0.03) * 0.6) * Math.min(s / 0.004, 1);
  });
  return { x, loop: null };
}

/** A digital bell an octave above the root: a sine whose phase is driven by another 3.5 times higher,
 *  glassy at the strike and rounder as it rings. */
function chime() {
  const t = times(3);
  const f = ROOT * 2;
  const x = t.map((s) => {
    const depth = 2.2 * Math.exp(-s / 0.15) + 0.35;
    const strike = Math.sin(TAU * f * s + depth * Math.sin(TAU * f * 3.5 * s)) * Math.exp(-s / 1.1);
    const ring = 0.5 * Math.sin(TAU * f * s + 0.6 * Math.sin(TAU * f * s)) * Math.exp(-s / 1.6);
    return (strike + ring) * Math.min(s / 0.002, 1);
  });
  return { x, loop: null };
}

/** The chime and a breath of noise through two seconds of reverb, turned backwards: it swells and stops. */
function swoosh(random, normal) {
  const t = times(2.2);
  const n = t.length;
  const x = new Float64Array(n);
  const bell = chime().x;
  for (let i = 0; i < n; i++) x[i] = bell[i] * 0.6;
  const breathLength = Math.floor(0.3 * RATE);
  const breath = band(300, 3000, noise(breathLength, normal));
  for (let i = 0; i < breathLength; i++) x[i] += breath[i] * Math.exp(-i / RATE / 0.08);
  const reverb = t.map((s) => normal() * Math.exp((-s * 6.9) / 2));
  const wet = convolveFull(x, reverb).subarray(0, n);
  const top = peakOf(wet);
  return { x: Float64Array.from(wet, (v) => v / top).reverse(), loop: null };
}

/** Sawtooths through the three resonances of an open "ah" vowel, with a breath at the start: a synthesizer's
 *  choir pad. `f` is the pitch it is made at. */
function choir(f, cents, random, normal) {
  const t = times(3.5);
  const n = t.length;
  const x = saws(f, cents, n, random);
  const v = new Float64Array(n);
  for (const [hz, level] of [
    [730, 1.0],
    [1090, 0.5],
    [2440, 0.18],
  ]) {
    const passed = band(hz / 1.25, hz * 1.25, x);
    for (let i = 0; i < n; i++) v[i] += level * passed[i];
  }
  const under = low(400, x);
  for (let i = 0; i < n; i++) v[i] += 0.35 * under[i];
  const breath = band(800, 3500, noise(n, normal));
  const top = peakOf(v);
  return {
    x: v.map((s, i) => s / top + breath[i] * (0.25 * Math.exp(-t[i] / 0.25) + 0.03)),
    loop: [1.2, 3.2],
  };
}

/** A glass strike an octave above the root: bright at once and rounding off, with an out-of-tune ring under it. */
function glass() {
  const t = times(3);
  const f = ROOT * 2;
  const x = t.map((s) => {
    const depth = 1.8 * Math.exp(-s / 0.08) + 0.3;
    const strike = Math.sin(TAU * f * s + depth * Math.sin(TAU * f * s)) * Math.exp(-s / 1.3);
    const ring = 0.25 * Math.sin(TAU * f * 2.76 * s) * Math.exp(-s / 0.4);
    return (strike + ring) * Math.min(s / 0.001, 1);
  });
  return { x, loop: null };
}

/** A sequencer blip an octave above the root: a soft square wave (odd harmonics), its brightness gone at once. */
function blip() {
  const t = times(0.6);
  const f = ROOT * 2;
  const x = t.map((s) => {
    let tone = 0;
    for (const k of [1, 3, 5, 7]) tone += (Math.sin(TAU * k * f * s) / k) * Math.exp((-s * k) / 0.25);
    return tone * Math.min(s / 0.002, 1) * Math.exp(-s / 0.15);
  });
  return { x, loop: null };
}

/** A synthesizer brass: sawtooths whose filter is thrown open at the start and closes to a held warm tone. */
function stab(cents, random) {
  const t = times(3);
  const cutoff = t.map((s) => 700 + 2300 * Math.exp(-s / 0.18));
  const tone = sweepingLowpass(saws(ROOT, cents, t.length, random), cutoff, 0.35);
  return { x: tone.map((v, i) => v * Math.min(t[i] / 0.012, 1)), loop: [1.0, 2.8] };
}

/** Noise through five very narrow bands on the partials of a major chord (8, 10, 12, 15 and 16 times the
 *  root): it glistens without being a note. */
function wash(random, normal) {
  const t = times(3);
  const x = new Float64Array(t.length);
  for (const k of [8, 10, 12, 15, 16]) {
    const passed = band(ROOT * k * 0.995, ROOT * k * 1.005, noise(t.length, normal));
    for (let i = 0; i < x.length; i++) x[i] += passed[i];
  }
  return { x, loop: [0.5, 2.8] };
}

/** An electric-piano tine: a sine whose phase is driven by another at the same pitch, with a click 14 times
 *  higher at the strike. */
function tine() {
  const t = times(2.5);
  const f = ROOT;
  const x = t.map((s) => {
    const depth = 1.4 * Math.exp(-s / 0.35) + 0.15;
    const tone = Math.sin(TAU * f * s + depth * Math.sin(TAU * f * s)) * Math.exp(-s / 1.2);
    const click = 0.12 * Math.sin(TAU * 14 * f * s) * Math.exp(-s / 0.015);
    return (tone + click) * Math.min(s / 0.002, 1);
  });
  return { x, loop: null };
}

/** A digital bell as the attack and a sawtooth pad held under it. */
function bellpad(random) {
  const t = times(3.5);
  const f = ROOT;
  const pad = low(1600, saws(f, [-6, 0, 6], t.length, random));
  const top = peakOf(pad);
  const x = t.map((s, i) => {
    const depth = 2.0 * Math.exp(-s / 0.25) + 0.3;
    const bell = Math.sin(TAU * f * s + depth * Math.sin(TAU * 3.5 * f * s)) * Math.exp(-s / 0.9);
    return 0.8 * bell * Math.min(s / 0.002, 1) + ((0.6 * pad[i]) / top) * Math.min(s / 0.3, 1);
  });
  return { x, loop: [1.5, 3.3] };
}

/** A sequencer pluck: two sawtooths through a filter with a strong bump that snaps shut. */
function seq(random) {
  const t = times(0.6);
  const n = t.length;
  const a = saw(ROOT * 2 ** (-4 / 1200), n, random);
  const b = saw(ROOT * 2 ** (4 / 1200), n, random);
  const cutoff = t.map((s) => 300 + 3000 * Math.exp(-s / 0.06));
  const tone = sweepingLowpass(
    a.map((v, i) => (v + b[i]) / 2),
    cutoff,
    0.6,
  );
  return { x: tone.map((v, i) => v * Math.min(t[i] / 0.002, 1) * Math.exp(-t[i] / 0.18)), loop: null };
}

// the three resonances [Hz, level] of the vowel shapes the vowel-filter synth uses
const EH = [
  [530, 1.0],
  [1840, 0.5],
  [2480, 0.2],
];
const L = [
  [360, 1.0],
  [1000, 0.4],
  [2700, 0.15],
];
const OH = [
  [570, 1.0],
  [840, 0.6],
  [2410, 0.15],
];

/**
 * A synthesizer tone with a vowel's colour: sawtooths at `f` through three band filters set to a vowel
 * shape. The filters move from shape `a` to shape `b` over `glide` seconds (the pitch never moves).
 * `breath`: a puff of noise at the start. This is a filtered synthesizer wave, not speech.
 */
function vowel(f, a, b, glide, breath, random, normal) {
  const t = times(2.6);
  const n = t.length;
  const x = saws(f, [-6, 0, 6], n, random);
  const v = new Float64Array(n);
  const states = a.map(() => [
    [0, 0],
    [0, 0],
  ]);
  for (let start = 0; start < n; start += 256) {
    let u = glide ? Math.min(start / RATE / glide, 1) : 1;
    u = u * u * (3 - 2 * u);
    a.forEach(([fromHz, fromLevel], j) => {
      const hz = fromHz * (b[j][0] / fromHz) ** u;
      const level = fromLevel + (b[j][1] - fromLevel) * u;
      const passed = sosfilt(movingBand(hz / 1.2, hz * 1.2), x.subarray(start, start + 256), states[j]);
      for (let i = 0; i < passed.length; i++) v[start + i] += level * passed[i];
    });
  }
  const under = low(350, x);
  for (let i = 0; i < n; i++) v[i] += 0.3 * under[i];
  const top = peakOf(v);
  const puff = breath ? band(1200, 3500, noise(n, normal)) : null;
  const out = v.map((s, i) => {
    const tone = (s / top) * Math.min(t[i] / 0.04, 1) * (breath ? 1 : Math.min(0.5 + t[i] / 0.2, 1));
    return breath ? tone + puff[i] * 0.35 * Math.exp(-t[i] / 0.06) : tone;
  });
  return { x: out, loop: [1.2, 2.4] };
}

/** Noise through a narrow band that climbs from 200 Hz to 3 kHz while it grows louder. */
function riser(random, normal) {
  const t = times(2.7);
  const n = t.length;
  const x = noise(n, normal);
  const y = new Float64Array(n);
  const state = [[0, 0]];
  for (let b = 0; b < n; b += 128) {
    const passed = sosfilt([peakSection(200 * 15 ** (t[b] / 2.7), 6, RATE)], x.subarray(b, b + 128), state);
    y.set(passed, b);
  }
  const soft = low(4000, y);
  return { x: soft.map((v, i) => v * (t[i] / 2.7) ** 2), loop: null };
}

// name -> how it is made, the pitch it is made at, and its own seed for the random numbers
const SAMPLES = {
  sweep: { make: (r, g) => sweep([-7, -3, 0, 3, 7], r, g), base: ROOT, seed: 101 },
  wideL: { make: (r, g) => sweep([-9, -4, 1], r, g), base: ROOT, seed: 102 },
  wideR: { make: (r, g) => sweep([-1, 4, 9], r, g), base: ROOT, seed: 103 },
  air: { make: air, base: ROOT * 4, seed: 104 },
  sub: { make: sub, base: ROOT, seed: 105 },
  boom: { make: boom, base: ROOT / 2, seed: 106 },
  chime: { make: chime, base: ROOT * 2, seed: 107 },
  swoosh: { make: swoosh, base: ROOT, seed: 108 },
  choirL: { make: (r, g) => choir(ROOT, [-8, -3, 2], r, g), base: ROOT, seed: 109 },
  choirR: { make: (r, g) => choir(ROOT, [-2, 3, 8], r, g), base: ROOT, seed: 110 },
  lowchoirL: { make: (r, g) => choir(ROOT / 2, [-8, -3, 2], r, g), base: ROOT / 2, seed: 111 },
  lowchoirR: { make: (r, g) => choir(ROOT / 2, [-2, 3, 8], r, g), base: ROOT / 2, seed: 112 },
  glass: { make: glass, base: ROOT * 2, seed: 113 },
  blip: { make: blip, base: ROOT * 2, seed: 114 },
  stabL: { make: (r) => stab([-8, -2, 5], r), base: ROOT, seed: 115 },
  stabR: { make: (r) => stab([-5, 2, 8], r), base: ROOT, seed: 116 },
  wash: { make: wash, base: ROOT, seed: 117 },
  tine: { make: tine, base: ROOT, seed: 118 },
  bellpad: { make: bellpad, base: ROOT, seed: 119 },
  seq: { make: seq, base: ROOT, seed: 120 },
  riser: { make: riser, base: ROOT, seed: 121 },
  eh: { make: (r, g) => vowel(ROOT, EH, EH, 0, true, r, g), base: ROOT, seed: 122 },
  lo: { make: (r, g) => vowel(ROOT, L, OH, 0.18, false, r, g), base: ROOT, seed: 123 },
  ehHigh: { make: (r, g) => vowel(ROOT * 2, EH, EH, 0, true, r, g), base: ROOT * 2, seed: 124 },
  loHigh: { make: (r, g) => vowel(ROOT * 2, L, OH, 0.18, false, r, g), base: ROOT * 2, seed: 125 },
};

/**
 * Store a sample as the chip did: brought down to the chip's rate, at nearly full scale, packed to 4 bits per
 * sample and unpacked. A sample with a loop gets the quarter second before the loop's end crossfaded into
 * what comes before the loop's start, so going round the loop does not click.
 * Returns { data, loop: [from, to] in stored samples or null }.
 */
function store(x, loop) {
  const stored = resamplePoly(x, 1, RATE / CHIP_RATE);
  let points = null;
  if (loop) {
    points = [Math.floor(loop[0] * CHIP_RATE), Math.floor(loop[1] * CHIP_RATE)];
    const [from, to] = points;
    const fade = Math.floor(0.25 * CHIP_RATE);
    for (let i = 0; i < fade; i++) {
      const w = i / (fade - 1);
      stored[to - fade + i] =
        stored[to - fade + i] * Math.sqrt(1 - w) + stored[from - fade + i] * Math.sqrt(w);
    }
  }
  const top = peakOf(stored);
  return { data: adpcm(stored.map((v) => (v / top) * 0.9)), loop: points };
}

const made = new Map();

/** A stored sample by name: { data, loop, base (Hz it was made at) }. Made the first time it is asked for. */
export function sample(name) {
  if (!made.has(name)) {
    const spec = SAMPLES[name];
    if (!spec) throw new Error(`unknown chip sample "${name}". Known: ${Object.keys(SAMPLES).join(', ')}`);
    const { x, loop } = spec.make(rng(spec.seed), gaussian(spec.seed + 7919));
    made.set(name, { ...store(x, loop), base: spec.base });
  }
  return made.get(name);
}

/** The sample before it is stored, for checks: { x (at twice the chip's rate), loop (seconds) }. */
export function unstored(name) {
  const spec = SAMPLES[name];
  return spec.make(rng(spec.seed), gaussian(spec.seed + 7919));
}
