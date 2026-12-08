// The band family: the sounds of a small band and of an orchestra's strings, each computed from a formula.
//
// None of this is physics and none of it is a recording. A "guitar" here is a burst of noise going round a
// delay line (the Karplus-Strong formula), a "piano" is a sum of decaying sines, a "violin section" is a few
// sawtooth-like waves read from a table. They are named after what they are meant to stand in for.
//
// Every sound here is computed a whole track at a time (`render`), because each has settings that need the
// whole track: a slide into a note needs the note before it, the guitar's amplifier needs the track's peak.
//
// Options of every sound except the orchestral ones:
//   lp      Hz: a low-pass on the whole track (further away, darker)
//   slide   seconds: a note that starts as the one before it ends, one to three semitones away, is slid into
//           (the pitch glides over this time and nothing is struck again)
//   droop   cents: every note sags this far by its end
//   scoop   cents: every note starts this far off and glides in over 160 ms
// Two more are not read here but by `chain` below, which builds the mix: rev (how much of the track goes to
// the shared reverb, 0..1) and, for eguitar, chorus (0: none).
// Each sound's own options are listed with it.
import { butter, sosfilt, resamplePoly, rng, gaussian } from '../../core/dsp.js';
import { adpcm } from '../../effects/chip.js';
import { chorus } from '../../effects/chorus.js';
import { plate } from '../../effects/plate.js';
import { polish } from '../../effects/polish.js';
import { OVERTONES, SHIFT, HABITS } from './band/players.js';
import { untilQuiet } from './tail.js';

const TAU = 2 * Math.PI;

// The settings that count in samples (how soft a pluck is, how much a string's loop loses per pass) and the
// levels of the noises were chosen at this sample rate. At any other rate they are converted, so a sound is
// the same whatever rate it is computed at.
const TUNED_AT = 44100;

const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
const attack = (t, seconds) => Math.min(t / seconds, 1);
const release = (t, held, seconds) => (t < held ? 1 : Math.exp(-(t - held) / seconds));

/** n samples of noise, as loud in every frequency band whatever the sample rate */
function noise(n, { normal, rate }) {
  const level = Math.sqrt(rate / TUNED_AT);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = normal() * level;
  return x;
}

/** A sine wave that is stepped forward one sample at a time (much cheaper than Math.sin for every sample). */
function sine(hz, phase, rate) {
  const step = (TAU * hz) / rate;
  return { s: Math.sin(phase), c: Math.cos(phase), ds: Math.sin(step), dc: Math.cos(step) };
}
function next(o) {
  const value = o.s;
  o.s = value * o.dc + o.c * o.ds;
  o.c = o.c * o.dc - value * o.ds;
  return value;
}

/** x read at a fractional position (straight line between samples); past the end it is silent */
function readOne(x, position) {
  if (position > x.length - 1) return 0;
  const k = Math.floor(position);
  return k + 1 < x.length ? x[k] + (x[k + 1] - x[k]) * (position - k) : x[k];
}

function checkOptions(sound, given, known) {
  for (const name of Object.keys(given)) {
    if (!known.includes(name)) {
      throw new Error(`band.${sound} has no option "${name}". It takes: ${known.join(', ')}`);
    }
  }
}

// ---- the plucked string ---------------------------------------------------------------------------------

/**
 * A plucked string (Karplus-Strong): one period of noise goes round a delay line as long as the note's period.
 * On every pass a small filter takes a little off the overtones (more the higher they are), so the tone
 * starts bright and ends as a plain hum, and the whole loop is turned down just enough for the note itself
 * to fade by 60 dB in `t60` seconds. A second small filter (an allpass) makes up the fraction of a sample the
 * delay line cannot, so the note is in tune.
 *   dark   0..1: how soft the pluck is (the noise is smoothed before it goes in); a harder note is brighter
 *   pick   where along the string it is plucked, as a fraction of its length (takes out every 1/pick-th overtone)
 *   s      how fast the overtones die (0..0.5)
 */
function string({ f, length, v }, { rate, random }, { t60, dark, pick, s }) {
  // the loss per pass, as a three-point average [a, 1 - 2a, a]. At a higher sample rate the same loss in Hz
  // needs a wider average: more than one in a row when a single one could not be that wide.
  const wanted = ((rate / TUNED_AT) ** 2 * s * (1 - s)) / 2;
  const stages = Math.max(1, Math.ceil(wanted / 0.2));
  const a = wanted / stages;
  let loss = [1];
  for (let k = 0; k < stages; k++) {
    const wider = new Array(loss.length + 2).fill(0);
    loss.forEach((c, j) => {
      wider[j] += c * a;
      wider[j + 1] += c * (1 - 2 * a);
      wider[j + 2] += c * a;
    });
    loss = wider;
  }
  const period = rate / f;
  const N = Math.floor(period - stages - 0.5); // whole samples of delay; the average adds `stages` more
  if (N < 2) throw new Error(`a plucked string cannot play ${f.toFixed(0)} Hz at ${rate} Hz`);
  const d = period - N - stages; // what is left for the allpass, 0.5 to 1.5 samples
  const ap = (1 - d) / (1 + d);
  const lossAtNote = (1 - 2 * a * (1 - Math.cos((TAU * f) / rate))) ** stages;
  const g = Math.min(0.99995, 10 ** (-3 / (t60 * f)) / lossAtNote);

  // the pluck: one period of noise, smoothed, minus itself a little later (the picking position). It is made
  // at the rate the settings were chosen at and then brought to the rate in use, so it is as bright at any rate.
  const made = Math.max(2, Math.round((N * TUNED_AT) / rate));
  let burst = new Float64Array(made);
  for (let i = 0; i < made; i++) burst[i] = 2 * random() - 1;
  const soft = clamp(dark - 0.35 * v, 0.05, 0.95);
  for (let i = 0, last = 0; i < made; i++) last = burst[i] = (1 - soft) * burst[i] + soft * last;
  const k = Math.max(1, Math.floor(pick * made));
  for (let i = made - 1; i >= k; i--) burst[i] -= burst[i - k];
  let top = 0;
  for (const value of burst) top = Math.max(top, Math.abs(value));
  if (rate !== TUNED_AT) {
    const stretched = resamplePoly(burst, rate, TUNED_AT);
    burst = new Float64Array(N);
    burst.set(stretched.subarray(0, N));
  }

  // round the loop: delay, loss, allpass. What comes back after N samples goes through loss * (ap + z^-1).
  const back = new Array(loss.length + 1).fill(0);
  loss.forEach((c, j) => {
    back[j] += g * c * ap;
    back[j + 1] += g * c;
  });
  const y = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    if (i < N) sum += burst[i] / (top + 1e-9);
    if (i >= 1) {
      if (i - 1 < N) sum += (ap * burst[i - 1]) / (top + 1e-9);
      sum -= ap * y[i - 1];
    }
    for (let j = 0; j < back.length && i - N - j >= 0; j++) sum += back[j] * y[i - N - j];
    y[i] = sum;
  }
  // take out anything constant (a high-pass at 35 Hz)
  const pole = 0.995 ** (TUNED_AT / rate);
  for (let i = 0, before = 0, out = 0; i < length; i++) {
    out = y[i] - before + pole * out;
    before = y[i];
    y[i] = out;
  }
  return y;
}

// ---- one note of each sound -----------------------------------------------------------------------------
// Each takes ({ f, held, v, length, midi }, ctx, opt) and returns `length` samples. opt(name, default) reads a
// track option. The note's loudness (v) is applied by the caller; here v only shapes the tone.

const NOTES = {
  eguitar({ f, held, v, length }, ctx, opt) {
    const y = string({ f, length, v }, ctx, {
      t60: opt('t60', 4.0) * (196 / f) ** 0.35,
      dark: 0.65,
      pick: 0.12,
      s: 0.45,
    });
    for (let i = 0; i < length; i++) y[i] *= release(i / ctx.rate, held, 0.06) * 0.6;
    return y;
  },
  aguitar({ f, held, v, length }, ctx, opt) {
    const y = string({ f, length, v }, ctx, {
      t60: opt('t60', 4.0) * (196 / f) ** 0.35,
      dark: 0.45,
      pick: 0.2,
      s: 0.35,
    });
    for (let i = 0; i < length; i++) y[i] *= release(i / ctx.rate, held, 0.06) * 0.6;
    return y;
  },
  bass({ f, held, v, length }, ctx, opt) {
    if (opt('real')) {
      throw new Error(
        'band.bass: real=1 starts each note with a recorded pluck, and the synth instrument has no recordings. ' +
          'Leave it out: the note then starts with a burst of noise.',
      );
    }
    const y = string({ f, length, v }, ctx, { t60: opt('t60', 5.0), dark: 0.7, pick: 0.25, s: 0.3 });
    let top = 0;
    for (const value of y) top = Math.max(top, Math.abs(value));
    // under the string, a plain sine at the note's pitch that dies over `hum` seconds
    const hum = opt('hum', 1.6);
    const under = sine(f, 0, ctx.rate);
    for (let i = 0; i < length; i++) {
      const t = i / ctx.rate;
      const low = 0.25 * next(under) * Math.exp(-t / hum) * attack(t, 0.006);
      y[i] = (y[i] / (top + 1e-9) + low) * release(t, held, 0.05) * 0.5;
    }
    return y;
  },
  piano({ f, held, v, length }, ctx) {
    const { rate, random } = ctx;
    const y = new Float64Array(length);
    const stretch = 0.0004; // the overtones sit a little higher than whole multiples, more so the higher they are
    const bright = 0.25 + 0.6 * v;
    const fast = 0.5 * (261 / f) ** 0.5; // each overtone dies in two stages: quickly at first, then slowly
    const slow = 7.0 * (261 / f) ** 0.6;
    const overtones = Math.min(16, Math.floor(9000 / f));
    for (let k = 1; k <= overtones; k++) {
      const fk = k * f * Math.sqrt(1 + stretch * k * k);
      const level = k ** -1.1 * Math.exp(-(k - 1) * (1 - bright) * 0.8);
      const fade1 = Math.exp(-1 / (rate * (fast / k ** 0.4)));
      const fade2 = Math.exp(-1 / (rate * (slow / k ** 0.7)));
      // three strings per note, a little out of tune with each other
      const three = [-0.7, 0.0, 0.8].map((cents) => sine(fk * 2 ** (cents / 1200), random() * 6.28, rate));
      let e1 = 0.65,
        e2 = 0.35;
      for (let i = 0; i < length; i++) {
        y[i] += (level * (e1 + e2) * (next(three[0]) + next(three[1]) + next(three[2]))) / 3;
        e1 *= fade1;
        e2 *= fade2;
      }
    }
    // the hammer: a few milliseconds of dull noise
    const hammer = sosfilt(butter(2, Math.min(2500, 4 * f), 'low', rate), noise(length, ctx));
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      y[i] =
        (y[i] + 0.08 * v * hammer[i] * Math.exp(-t / 0.008)) *
        attack(t, 0.002) *
        release(t, held, 0.12) *
        0.5;
    }
    return y;
  },
  epiano({ f, held, v, length }, { rate }) {
    const y = new Float64Array(length);
    const ring = 2.8 * (261 / f) ** 0.5;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const phase = TAU * f * t;
      // a sine whose phase is pushed around by another at the same pitch: hard at the strike, less as it rings
      const push = (0.4 + 2.2 * v) * Math.exp(-t / 0.35) + 0.25;
      const tone =
        Math.sin(phase + push * Math.sin(phase)) + 0.25 * v * Math.sin(7.03 * phase) * Math.exp(-t / 0.025);
      y[i] = tone * Math.exp(-t / ring) * attack(t, 0.002) * release(t, held, 0.15) * 0.45;
    }
    return y;
  },
  strings({ f, held, length }, { rate, random }) {
    const y = new Float64Array(length);
    const overtones = Math.floor(5000 / f);
    for (const cents of [-8, 0, 7]) {
      for (let k = 1; k <= overtones; k++) {
        const wave = sine(f * 2 ** (cents / 1200) * k, random() * 6.28, rate);
        for (let i = 0; i < length; i++) y[i] += next(wave) / k / 3;
      }
    }
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      y[i] *= attack(t, 0.45) * release(t, held, 0.6) * 0.35;
    }
    return y;
  },
  harp({ f, held, v, length }, ctx, opt) {
    const { rate } = ctx;
    const plucked = string({ f, length, v }, ctx, {
      t60: opt('t60', 3.5) * (196 / f) ** 0.3,
      dark: 0.9,
      pick: 0.5,
      s: 0.45,
    });
    const y = sosfilt(butter(2, Math.min(2500, 6 * f), 'low', rate), plucked);
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      y[i] *= attack(t, 0.006) * release(t, held, 1.2) * 0.5;
    }
    return y;
  },
  celesta({ f, held, v, length }, { rate }) {
    const y = new Float64Array(length);
    const strike = 0.3 + 0.7 * v;
    const ring = 1.6 * (523 / f) ** 0.5;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const phase = TAU * f * t;
      const tone =
        Math.sin(phase) +
        0.35 * strike * Math.sin(4 * phase) * Math.exp(-t / 0.12) +
        0.12 * Math.sin(2 * phase) * Math.exp(-t / 0.4);
      y[i] = tone * attack(t, 0.002) * Math.exp(-t / ring) * release(t, held, 0.35) * 0.4;
    }
    return y;
  },
  pad({ f, held, length }, { rate }) {
    const y = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const phase = TAU * f * t;
      const tone = Math.sin(phase) + 0.06 * Math.sin(2 * phase) + 0.03 * Math.sin(3 * phase);
      y[i] = tone * attack(t, 0.15) * release(t, held, 0.35) * 0.4;
    }
    return y;
  },
  box({ f, length }, { rate }) {
    const y = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const phase = TAU * f * t;
      const tone =
        Math.sin(phase) + 0.25 * Math.sin(5.4 * phase) * Math.exp(-t / 0.08) + 0.1 * Math.sin(2 * phase);
      y[i] = tone * attack(t, 0.004) * Math.exp(-t / 0.7) * 0.4;
    }
    return y;
  },
  fm({ f, held, v, length }, { rate }, opt) {
    const y = new Float64Array(length);
    const held_on = opt('sus') !== 0;
    const fadeIn = opt('att', 0.003);
    const ring = 1.4 * (523 / f) ** 0.5;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const phase = TAU * f * t;
      const push = (0.4 + 0.7 * v) * Math.exp(-t / 0.2) + 0.12;
      const tone = Math.sin(phase + push * Math.sin(phase));
      y[i] = tone * attack(t, fadeIn) * (held_on ? 1 : Math.exp(-t / ring)) * release(t, held, 0.3) * 0.4;
    }
    return y;
  },
  swell({ held, length }, ctx) {
    const { rate } = ctx;
    const raw = noise(length, ctx);
    const dark = sosfilt(butter(2, 500, 'low', rate), raw);
    const brighter = sosfilt(butter(2, [500, 3000], 'band', rate), raw);
    const y = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const u = clamp(t / held, 0, 1);
      y[i] = (dark[i] * (1 - u) + 0.7 * brighter[i] * u) * u ** 2.5 * clamp((held - t) / 0.02, 0, 1) * 0.5;
    }
    return y;
  },
  voice({ f, held, v, length }, ctx, opt) {
    const { rate, random } = ctx;
    const vibrato = opt('vib', 70);
    const vowel = opt('vowel', 0.45);
    const driftPhase = random() * 6.3;
    const vibratoHz = 5.3 + (random() * 0.5 - 0.25);
    const vibratoPhase = random() * 6.3;
    // one cycle of the buzz: overtones falling 12 dB an octave, none above 7 kHz
    const overtones = Math.max(1, Math.min(40, Math.floor(7000 / f)));
    const cycle = new Float64Array(4097);
    for (let j = 0; j <= 4096; j++) {
      const at = (j / 4096) * TAU;
      for (let k = 1; k <= overtones; k++) cycle[j] += Math.sin(k * at) / (k * k);
    }
    const buzz = new Float64Array(length);
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      // the pitch: a scoop up into the note, a slow drift, a vibrato that comes in late
      const cents =
        -45 * Math.exp(-t / 0.09) +
        6 * Math.sin(TAU * 0.23 * t + driftPhase) +
        vibrato * clamp((t - 0.45) / 0.9, 0, 1) * Math.sin(TAU * vibratoHz * t + vibratoPhase);
      phase = (phase + (f * 2 ** (cents / 1200)) / rate) % 1;
      buzz[i] = readOne(cycle, phase * 4096);
    }
    // four fixed resonances, between "oo" (vowel 0) and "ah" (vowel 1)
    const resonances = [
      [350 + 450 * vowel, 70, 1.0],
      [650 + 500 * vowel, 90, 0.7],
      [2750 + 150 * vowel, 130, 0.22],
      [3700, 160, 0.04],
    ];
    const y = new Float64Array(length);
    for (const [centre, half, level] of resonances) {
      const part = sosfilt(butter(2, [Math.max(60, centre - half), centre + half], 'band', rate), buzz);
      for (let i = 0; i < length; i++) y[i] += level * part[i];
    }
    const breath = sosfilt(butter(2, [600, 2800], 'band', rate), noise(length, ctx));
    const swell = opt('swell');
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      let level = (1 - Math.exp(-t / (0.32 - 0.15 * v))) * release(t, held, 0.5);
      if (swell) level *= 1 - swell + swell * Math.sin(Math.PI * clamp(t / Math.max(held, 0.1), 0, 1)) ** 0.7;
      y[i] = (y[i] + 0.03 * breath[i]) * level * 1.6;
    }
    return y;
  },
};

// seconds each sound is computed for after its note is let go
const RING = { eguitar: 3.0, aguitar: 2.5, bass: 1.5, piano: 2.5, epiano: 2.0, strings: 1.2 };
const ringOf = (kind) => RING[kind] ?? 0.8;

// ---- a sound held the way a 16-bit console held it --------------------------------------------------------

const HELD_SOUNDS = ['strings', 'pad']; // sounds that last as long as the note: stored with a loop
const STORED_PITCH = 523.25; // the one note that is stored (C5)
const stored = new Map();

/**
 * One note (C5) of a sound of this family, kept as a 1990s console's sound chip kept an instrument: at a low
 * sample rate, packed to 4 bits a sample. Every pitch is played by reading that one note faster or slower
 * (so high notes are also shorter and low ones longer), through the chip's soft four-point interpolation.
 */
function storedNote(source, chipRate, rate) {
  const key = `${source} ${chipRate} ${rate}`;
  if (stored.has(key)) return stored.get(key);
  // its own random numbers, so the stored note is the same whichever track asks for it first
  const ctx = { rate, random: rng(11), normal: gaussian(12), options: {} };
  const length = Math.floor((3.0 + ringOf(source)) * rate);
  const full = NOTES[source](
    { f: STORED_PITCH, held: 3.0, v: 0.5, length, midi: 72 },
    ctx,
    (name, fallback = 0) => fallback,
  );
  let low = resamplePoly(full, chipRate, rate);
  if (HELD_SOUNDS.includes(source)) {
    // the chip's loop: the note from 1.0 to 2.5 s, its end faded into its start, repeated
    const from = Math.floor(1.0 * chipRate);
    const to = Math.floor(2.5 * chipRate);
    const fade = Math.floor(0.25 * chipRate);
    const turn = low.slice(from, to - fade);
    for (let i = 0; i < fade; i++) {
      const w = i / (fade - 1);
      turn[i] = low[from + i] * Math.sqrt(w) + low[to - fade + i] * Math.sqrt(1 - w);
    }
    const turns = Math.floor((60 * chipRate) / turn.length) + 1;
    const looped = new Float64Array(from + turns * turn.length);
    looped.set(low.subarray(0, from));
    for (let k = 0; k < turns; k++) looped.set(turn, from + k * turn.length);
    low = looped;
  }
  let top = 0;
  for (const value of low) top = Math.max(top, Math.abs(value));
  const packed = adpcm(low.map((value) => (value / top) * 0.9));
  stored.set(key, packed);
  return packed;
}

function chipNote(source) {
  return ({ f, held, length }, { rate }, opt) => {
    const chipRate = Math.trunc(opt('rate', 16000));
    const b = storedNote(source, chipRate, rate);
    const y = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const p = (t * chipRate * f) / STORED_PITCH;
      const at = Math.floor(p);
      const d = p - at;
      let sum = 0,
        weights = 0;
      for (let k = -1; k <= 2; k++) {
        const w = Math.exp(-((d - k) ** 2) / 0.72);
        weights += w;
        if (at + k < b.length) sum += w * b[Math.max(0, at + k)];
      }
      y[i] = (sum / weights) * release(t, held, 0.35) * 0.4;
    }
    return y;
  };
}

// ---- the drum kit -----------------------------------------------------------------------------------------

const PIECES = '36 kick, 37 rim click, 38 snare, 42 closed hat, 46 open hat, 70 shaker';

function drum({ midi }, ctx) {
  const { rate } = ctx;
  const piece = midi === null ? null : Math.round(midi);
  const length = Math.floor(0.9 * rate);
  const y = new Float64Array(length);
  if (piece === 36) {
    // a sine falling from 120 to 56 Hz, and a soft click
    const click = sosfilt(butter(2, [1000, 4000], 'band', rate), noise(length, ctx));
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      phase += (TAU * (56 + 64 * Math.exp(-t / 0.03))) / rate;
      y[i] = (Math.sin(phase) * Math.exp(-t / 0.22) + 0.2 * click[i] * Math.exp(-t / 0.004)) * 0.45;
    }
  } else if (piece === 38) {
    const wires = sosfilt(butter(2, [1200, 7000], 'band', rate), noise(length, ctx));
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      y[i] =
        (0.6 * wires[i] * Math.exp(-t / 0.13) + 0.5 * Math.sin(TAU * 190 * t) * Math.exp(-t / 0.06)) * 0.6;
    }
  } else if (piece === 37) {
    const stick = sosfilt(butter(2, [1500, 5000], 'band', rate), noise(length, ctx));
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      y[i] =
        (0.7 * stick[i] * Math.exp(-t / 0.012) + 0.6 * Math.sin(TAU * 420 * t) * Math.exp(-t / 0.025)) * 0.6;
    }
  } else if (piece === 42 || piece === 46) {
    // six square waves that do not fit together, and noise, with everything under 7 kHz taken out
    const raw = noise(length, ctx);
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      let metal = 0;
      for (const hz of [205, 304, 369, 522, 540, 800]) metal += Math.sign(Math.sin(TAU * hz * t));
      raw[i] += 0.4 * metal;
    }
    const top = sosfilt(butter(2, 7000, 'high', rate), raw);
    const ring = piece === 42 ? 0.035 : 0.35;
    for (let i = 0; i < length; i++) y[i] = top[i] * Math.exp(-i / rate / ring) * 0.22;
  } else if (piece === 70) {
    const top = sosfilt(butter(2, 6000, 'high', rate), noise(length, ctx));
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      y[i] = top[i] * attack(t, 0.01) * Math.exp(-t / 0.05) * 0.2;
    }
  } else {
    throw new Error(`band.drums has no piece on note ${piece}. It has: ${PIECES}`);
  }
  return y;
}

// ---- a track of single notes ------------------------------------------------------------------------------

/**
 * A note read with its pitch gliding in from `semitones` away over `seconds` (a smooth curve, once), and
 * faded in over 25 ms instead of struck.
 */
function glide(x, semitones, seconds, rate) {
  const y = new Float64Array(x.length);
  let position = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    let u = clamp(t / seconds, 0, 1);
    u = u * u * (3 - 2 * u);
    if (i > 0) position += 2 ** ((semitones * (1 - u)) / 12);
    y[i] = readOne(x, position) * attack(t, 0.025);
  }
  return y;
}

/** A note read with its pitch sagging by `cents` over its last part. */
function sag(x, cents, held, rate) {
  const y = new Float64Array(x.length);
  let position = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    if (i > 0) position += 2 ** ((cents * clamp((t - 0.6 * held) / (0.4 * held + 0.2), 0, 1)) / 1200);
    y[i] = readOne(x, position);
  }
  return y;
}

const EVERY = ['lp', 'slide', 'droop', 'scoop', 'rev'];

/**
 * A sound made of single notes added up, then coloured as a whole track.
 *   note     one note (see NOTES)
 *   own      the option names this sound takes besides the ones every sound takes
 *   colour   (track, ctx, opt) -> track: what is done to the whole track (an amplifier, a body)
 */
function track(name, { about, ring, note, own = [], colour = null, cut = false }) {
  return {
    about,
    ring,
    cut,
    render(notes, ctx) {
      checkOptions(name, ctx.options, [...own, ...EVERY]);
      const opt = (option, fallback = 0) => ctx.options[option] ?? fallback;
      const { rate } = ctx;
      const memo = {};
      const pieces = notes.map((n, index) => {
        const before = notes[index - 1];
        const slidInto =
          opt('slide') &&
          before &&
          n.midi !== null &&
          Math.abs(n.t - (before.t + before.held)) < 0.03 &&
          Math.abs(n.midi - before.midi) > 0 &&
          Math.abs(n.midi - before.midi) <= 3;
        // computed until it has died away (../tail.js)
        let { out: y } = untilQuiet((length, rings, mine) => note({ ...n, length }, mine, opt), {
          held: n.held,
          ring,
          rate,
          cut,
          ctx,
          memo,
        });
        let loudness = n.v;
        if (slidInto) {
          y = glide(y, before.midi - n.midi, opt('slide'), rate);
          loudness *= 0.75; // nothing is struck again: the note carries on from the one before
        }
        if (opt('droop')) y = sag(y, opt('droop'), n.held, rate);
        if (opt('scoop')) y = glide(y, opt('scoop') / 100, 0.16, rate);
        return { at: Math.round(n.t * rate), y, loudness };
      });
      let sum = new Float64Array(
        Math.max(Math.ceil(ctx.seconds * rate), ...pieces.map((p) => p.at + p.y.length)),
      );
      for (const { at, y, loudness } of pieces)
        for (let i = 0; i < y.length; i++) sum[at + i] += y[i] * loudness;
      if (colour) sum = colour(sum, ctx, opt);
      if (opt('lp')) sum = sosfilt(butter(2, opt('lp'), 'low', rate), sum);
      return [Float32Array.from(sum), Float32Array.from(sum)];
    },
  };
}

// ---- orchestral strings -----------------------------------------------------------------------------------

// players, how far apart they tune (cents), brightness, how wide they sit, the body's resonances [Hz, level],
// the track's low-pass (Hz), a number that sets the players' fixed habits
const SECTIONS = {
  violins: {
    players: 8,
    apart: 2.0,
    bright: 1.0,
    width: 0.6,
    body: [
      [290, 0.9],
      [1050, 0.7],
      [2800, 0.6],
    ],
    top: 6500,
    id: 1,
  },
  violas: {
    players: 6,
    apart: 2.0,
    bright: 0.85,
    width: 0.5,
    body: [
      [230, 1.0],
      [800, 0.7],
      [2200, 0.4],
    ],
    top: 6500,
    id: 2,
  },
  cellos: {
    players: 6,
    apart: 1.8,
    bright: 0.8,
    width: 0.4,
    body: [
      [130, 1.0],
      [450, 0.8],
      [1500, 0.4],
    ],
    top: 4000,
    id: 3,
  },
  basses: {
    players: 4,
    apart: 1.5,
    bright: 0.65,
    width: 0.3,
    body: [
      [80, 1.0],
      [300, 0.6],
    ],
    top: 1800,
    id: 4,
  },
  solo: {
    players: 1,
    apart: 0.0,
    bright: 1.05,
    width: 0.0,
    body: [
      [290, 1.0],
      [1050, 0.8],
      [2800, 0.8],
    ],
    top: 6500,
    id: 5,
  },
};
const SECTION_OPTIONS = ['swell', 'mute', 'legato', 'vib', 'steady', 'spread', 'together', 'rev'];

const cycles = new Map();

/**
 * One cycle (4097 points) of a section's wave: overtone k at level 1 / k^slope. For a section, each player
 * has their own: every overtone 4 dB louder or softer at most, fixed per player, and shifted by a fixed
 * angle, so the players' overtones do not move against each other in step.
 */
function cycleOf(overtones, slope, player) {
  const key = `${overtones} ${slope} ${player}`;
  if (cycles.has(key)) return cycles.get(key);
  const levels = new Float64Array(overtones + 1).fill(1);
  let shift = 0;
  if (player !== null) {
    for (let k = 1; k <= overtones; k++) levels[k] = 10 ** ((OVERTONES[player][k - 1] * 8 - 4) / 20);
    levels[1] = 1;
    shift = SHIFT[player] * 6.3;
  }
  const cycle = new Float64Array(4097);
  for (let j = 0; j <= 4096; j++) {
    const at = (j / 4096) * TAU;
    for (let k = 1; k <= overtones; k++) {
      cycle[j] += (levels[k] * Math.sin(k * at + (k > 1 ? shift : 0))) / k ** slope;
    }
  }
  cycles.set(key, cycle);
  return cycle;
}

/** One note of a section: [left, right]. */
function bowed(kind, { f, held, v, length }, ctx, opt) {
  const { rate } = ctx;
  const section = SECTIONS[kind];
  const { players, bright } = section;
  const solo = kind === 'solo';
  // high notes lose their edge: above 600 Hz the overtones fall away faster, and none goes past 5 kHz
  const high = Math.round(clamp((f - 600) / 600, 0, 1) * 100) / 100;
  const overtones = Math.max(1, Math.min(64, Math.floor(5000 / f)));
  const mute = opt('mute') > 0;
  const slope = mute ? 1.9 + 0.9 * (1.1 - bright) + 0.6 * high : 1.0 + 0.9 * (1.1 - bright) + 0.9 * high;
  const vibrato = opt('vib', mute ? (solo ? 14 : 7) : solo ? 22 : 11);
  const legato = opt('legato') > 0;
  const slowBow = kind === 'cellos' || kind === 'basses' ? 1.4 : 1;
  const bowIn = legato ? 0.035 : (0.5 - 0.38 * v) * slowBow;
  const bowOut = legato ? 0.09 : solo ? 0.45 : 0.6;
  const swell = opt('swell');
  const steady = opt('steady', 1);
  const together = opt('together', 1) > 0;
  const width = section.width * opt('spread', 1.0);

  // steady: the players' habits (tuning, vibrato, place in their bow) are the same on every note. Otherwise
  // they are drawn again for each note.
  // The usual case (steady=1, playing together) uses the habits kept in band/players.js.
  let random = ctx.random;
  let normal = ctx.normal;
  if (steady === 1 && together) {
    const habits = HABITS[section.id - 1];
    let drawn = 0;
    random = () => habits[drawn++];
  } else if (steady) {
    random = rng(Math.trunc(steady * 1000) + section.id);
    normal = gaussian(Math.trunc(steady * 1000) + section.id + 500);
  }

  const vibratoHz = (solo ? 5.6 : 5.2) * (mute ? 0.88 : 1);
  const sharedPhase = random() * 6.3;
  const left = new Float64Array(length);
  const right = new Float64Array(length);
  for (let player = 0; player < players; player++) {
    const off = together || players === 1 ? 0 : normal() * section.apart;
    const hz = together ? vibratoHz : vibratoHz + (random() * 0.4 - 0.2);
    const depth = together ? 1 : 0.85 + 0.3 * random();
    const vibratoPhase = together ? sharedPhase : random() * 6.3;
    const start = random();
    const cycle = cycleOf(overtones, slope, players === 1 ? null : player);
    const bow = bowIn * (0.8 + 0.4 * random());
    const late = legato && players > 1 ? random() * 0.035 : 0; // each player a little out of step
    const place = players > 1 ? (player / (players - 1) - 0.5) * 2 * width : 0;
    const toLeft = Math.sqrt(1 - place);
    const toRight = Math.sqrt(1 + place);
    const rise = Math.max(0.012, bow / 3);
    let phase = start;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      // the vibrato starts after the note does
      const cents =
        off + vibrato * clamp((t - 0.18) / 0.55, 0, 1) * depth * Math.sin(TAU * hz * t + vibratoPhase);
      phase = (phase + (f * 2 ** (cents / 1200)) / rate) % 1;
      if (t < late) continue;
      const since = t - late;
      let level = (1 - Math.exp(-since / rise)) * release(since, held, bowOut);
      if (swell) level *= 1 - swell + swell * Math.sin(Math.PI * clamp(t / Math.max(held, 0.1), 0, 1)) ** 0.8;
      const value = readOne(cycle, phase * 4096) * level;
      left[i] += value * toLeft;
      right[i] += value * toRight;
    }
  }
  // the bow's hair on the string: a little noise around the note's lower overtones
  const hair = sosfilt(
    butter(2, [Math.min(1500, 2 * f), Math.min(4500, 6 * f)], 'band', rate),
    noise(length, ctx),
  );
  const scale = 0.22 / Math.sqrt(players);
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const rustle = hair[i] * 0.015 * (0.4 + v) * release(t, held, 0.1) * attack(t, 0.05);
    left[i] = (left[i] + rustle) * scale;
    right[i] = (right[i] + rustle) * scale;
  }
  return [left, right];
}

function section(kind, about) {
  const ring = 0.9;
  return {
    about,
    ring,
    render(notes, ctx) {
      checkOptions(kind, ctx.options, SECTION_OPTIONS);
      const opt = (option, fallback = 0) => ctx.options[option] ?? fallback;
      const { rate } = ctx;
      const memo = {};
      const pieces = notes.map((note) => {
        // computed until it has died away (../tail.js)
        const { out: both } = untilQuiet(
          (length, rings, mine) => bowed(kind, { ...note, length }, mine, opt),
          {
            held: note.held,
            ring,
            rate,
            ctx,
            memo,
          },
        );
        // a section bowing softly is much quieter than one bowing hard
        return { at: Math.round(note.t * rate), both, loudness: note.v ** 1.6 };
      });
      const n = Math.max(Math.ceil(ctx.seconds * rate), ...pieces.map((p) => p.at + p.both[0].length));
      const sides = [new Float64Array(n), new Float64Array(n)];
      for (const { at, both, loudness } of pieces) {
        both.forEach((y, c) => {
          for (let i = 0; i < y.length; i++) sides[c][at + i] += y[i] * loudness;
        });
      }
      // the instrument's body: three wide resonances on top of the plain sound, then a low-pass
      const { body, top } = SECTIONS[kind];
      // A section already sits across the stage, so panning it should only turn its far side down. The
      // instrument's pan (made for a single voice) turns the near side up as well: that is taken back here.
      const pan = ctx.pan || 0;
      const far = [
        Math.min(1, 1 - pan) / Math.sqrt(1 - pan || 1),
        Math.min(1, 1 + pan) / Math.sqrt(1 + pan || 1),
      ];
      return sides.map((x, c) => {
        const sum = x.map((value) => value * 0.6);
        for (const [centre, level] of body) {
          const part = sosfilt(butter(2, [centre / 1.5, centre * 1.5], 'band', rate), x);
          for (let i = 0; i < n; i++) sum[i] += level * part[i];
        }
        return Float32Array.from(sosfilt(butter(2, top, 'low', rate), sum), (value) => value * far[c]);
      });
    },
  };
}

// ---- the family -------------------------------------------------------------------------------------------

export const about =
  'a band and an orchestra, each sound a formula: plucked delay lines, sums of sines, noise';

export const sounds = {
  eguitar: track('eguitar', {
    about:
      'clean electric guitar: a plucked delay line through a touch of amplifier. Options: t60 (how long a note rings, s), drive (1.6), cab (speaker roll-off Hz, 3800)',
    ring: ringOf('eguitar'),
    note: NOTES.eguitar,
    own: ['t60', 'drive', 'cab', 'chorus'],
    colour(x, { rate }, opt) {
      // a touch of amplifier: the track's peaks are rounded off, then a speaker that passes 90 Hz to `cab`
      let top = 0;
      for (const value of x) top = Math.max(top, Math.abs(value));
      const drive = opt('drive', 1.6);
      const driven = x.map((value) => Math.tanh((drive * value) / (top + 1e-9)) * top);
      return sosfilt(butter(2, [90, opt('cab', 3800)], 'band', rate), driven);
    },
  }),
  aguitar: track('aguitar', {
    about: 'steel-string acoustic guitar: the same plucked delay line with a wooden body. Options: t60',
    ring: ringOf('aguitar'),
    note: NOTES.aguitar,
    own: ['t60'],
    colour(x, { rate }) {
      // the body: its low resonance added, and nothing under 70 Hz
      const body = sosfilt(butter(2, [95, 240], 'band', rate), x);
      return sosfilt(
        butter(1, 70, 'high', rate),
        x.map((value, i) => value + 0.6 * body[i]),
      );
    },
  }),
  bass: track('bass', {
    about:
      'fingered electric bass: a plucked delay line over a plain sine at the same pitch. Options: t60, hum (how long the sine lasts, s)',
    ring: ringOf('bass'),
    note: NOTES.bass,
    own: ['t60', 'hum', 'real'],
    colour: (x, { rate }) => sosfilt(butter(2, 900, 'low', rate), x),
  }),
  piano: track('piano', {
    about: 'soft piano: up to 16 overtones a little sharp, three strings a note, a hammer of dull noise',
    ring: ringOf('piano'),
    note: NOTES.piano,
  }),
  epiano: track('epiano', {
    about: 'electric piano: a sine bent by another at the same pitch, and a short high tine at the strike',
    ring: ringOf('epiano'),
    note: NOTES.epiano,
  }),
  strings: track('strings', {
    about: 'string pad: three sawtooth-like tones 7 and 8 cents apart, slow to start',
    ring: ringOf('strings'),
    note: NOTES.strings,
    colour: (x, { rate }) => sosfilt(butter(2, 2600, 'low', rate), x),
  }),
  harp: track('harp', {
    about: 'harp: the plucked delay line, plucked softly in the middle, a long ring. Options: t60',
    ring: ringOf('harp'),
    note: NOTES.harp,
    own: ['t60'],
  }),
  celesta: track('celesta', {
    about: 'celesta: a sine with a bright overtone two octaves up that dies in a tenth of a second',
    ring: ringOf('celesta'),
    note: NOTES.celesta,
  }),
  pad: track('pad', { about: 'a slow soft pad: almost a pure sine', ring: ringOf('pad'), note: NOTES.pad }),
  box: track('box', {
    about: "music box: a sine with the tine's out-of-tune overtone at the strike, dying quickly",
    ring: ringOf('box'),
    note: NOTES.box,
  }),
  fm: track('fm', {
    about:
      'a two-sine bell, as early-1990s sound chips made one. Options: sus=1 (held as long as the note: a pad), att (fade-in, s)',
    ring: ringOf('fm'),
    note: NOTES.fm,
    own: ['sus', 'att'],
  }),
  swell: track('swell', {
    about: 'a riser: noise growing from dark to brighter over the whole note, cut off at its end (no pitch)',
    ring: ringOf('swell'),
    cut: true,
    note: NOTES.swell,
  }),
  voice: track('voice', {
    about:
      'a wordless high voice: a buzz through four fixed resonances. Options: vowel (0 "oo" .. 1 "ah", 0.45), vib (cents, 70), swell (0..1)',
    ring: ringOf('voice'),
    note: NOTES.voice,
    own: ['vowel', 'vib', 'swell'],
  }),
  drums: track('drums', {
    about: `a soft kit, one piece per note number: ${PIECES}`,
    ring: 0.9,
    note: drum,
  }),
  violins: section('violins', 'violin section: 8 players spread left to right'),
  violas: section('violas', 'viola section: 6 players'),
  cellos: section('cellos', 'cello section: 6 players'),
  basses: section('basses', 'double bass section: 4 players'),
  solo: section('solo', 'a solo violin'),
  brr: track('brr', {
    about:
      'the celesta kept as a 1990s console kept a sound: one note at a low rate, 4 bits a sample, re-read for every pitch. Options: rate (Hz, 16000)',
    ring: 0.8,
    note: chipNote('celesta'),
    own: ['rate'],
  }),
};
// "brr:<sound>": any other single-note sound of the family kept the same way (brr:box, brr:pad, brr:piano ...)
for (const source of Object.keys(NOTES)) {
  sounds[`brr:${source}`] = track(`brr:${source}`, {
    about: `the ${source} kept the way brr keeps the celesta. Options: rate`,
    ring: 0.8,
    cut: source === 'swell',
    note: chipNote(source),
    own: ['rate'],
  });
}
// Options of the orchestral sounds (violins, violas, cellos, basses, solo):
//   swell     0..1: long notes rise and fall
//   mute      1: a mute on the bridge (darker, a calmer vibrato)
//   legato    1: the notes are joined (a fast start and end, each player a few ms out of step)
//   vib       vibrato depth in cents (11 for a section, 22 solo; with a mute 7 and 14)
//   steady    1 (default): the players keep the same habits on every note; 0: drawn again for each note
//   together  1 (default): one pitch and one vibrato for all players; 0: each a little out of tune, own vibrato
//   spread    0..1: how wide the section sits (1)

/**
 * The usual mix for these sounds, used when a MIDI file is rendered straight onto them:
 *   eguitar tracks through a chorus (unless the track says chorus=0);
 *   every track sent to one shared reverb, as much as its `rev` says (default 0.15; the bass 0; the
 *   orchestral sounds 0.35);
 *   the sum through `polish`.
 * tracks: the song's tracks by name, to read each one's sound, `rev` and `chorus`. Without it the sound is
 * taken from the track's name and the defaults are used.
 * settings: reverb (how loud the reverb is, 0.25), hall (its length, s), tone (dB: the 2-4 kHz band against
 * the 100-1000 Hz band after the master), width, dynamic (true: no compression), lowcut (Hz).
 */
export function chain(
  trackNames,
  tracks = {},
  { reverb = 0.25, hall = 2.2, tone = -22, width = 0.8, dynamic = false, lowcut = 30 } = {},
) {
  const effects = {};
  for (const name of trackNames) {
    const spec = tracks[name] || {};
    const kind = spec.sound ? String(spec.sound).split('.').pop() : name.replace(/_\d+$/, '');
    const send = spec.rev ?? (kind === 'bass' ? 0 : SECTIONS[kind] ? 0.35 : 0.15);
    const list = [];
    if (kind === 'eguitar' && (spec.chorus ?? 1)) list.push(chorus());
    if (reverb && send) list.push(plate({ wet: +(4 * reverb * send).toFixed(4), seconds: hall }));
    effects[name] = list;
  }
  return { effects, master: [polish({ tone, width, dynamic, lowcut })] };
}
