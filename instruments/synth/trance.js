// The trance family: the electronic sounds of late-1990s dance music. Sawtooth and square-wave leads, a bass
// whose filter snaps shut on every note, a pad chopped into sixteenths, chord stabs, a drum machine (kick,
// clap, snare, hats), a low boom, a rising noise sweep and a record-scratch chirp.
//
// Every sound is a formula: waveforms, noise and filters. None of it models a real instrument and none of
// it is a recording. The sawtooth and the square wave have their corners rounded just enough that no false
// tones appear at high pitches.
//
// A note can carry its own settings next to b, d, m, v (for example { b: 0, d: 1, m: 'A2', open: 1800 }).
// The same names work as track options, for every note of the track. A note's own setting wins.
// Every sound takes:
//   level  a plain multiplier on the note's loudness (1 = as it is)
//   pan    -1 (left) .. 1 (right): where this one note sits. Without it the track's own pan is used.
// The other settings are listed with each sound below.
//
// These sounds are dry. The usual finish is a short bright reverb on the whole mix (see `chain` at the end)
// and, for the glitch effect of repeating a slice, the `stutter` effect.
import { butter, sosfilt } from '../../core/dsp.js';
import { ambience } from '../../effects/index.js';

const TAU = 2 * Math.PI;

// how loud each sound is next to the others
const LEVEL = {
  kick: 0.9,
  clap: 0.45,
  snare: 0.5,
  hat: 0.1,
  ohat: 0.07,
  boom: 0.45,
  riser: 0.3,
  scratch: 0.22,
  saw: 0.2,
  square: 0.18,
  pluck: 0.2,
  bass: 0.32,
  sub: 0.4,
  pad: 0.1,
  stab: 0.22,
  bell: 0.25,
  rbell: 0.25,
  tone: 0.12,
};

// ---- building blocks ----------------------------------------------------------------------------------

const lowpass = (x, hz, rate, order = 2) => sosfilt(butter(order, Math.min(hz, 0.45 * rate), 'low', rate), x);
const highpass = (x, hz, rate) => sosfilt(butter(2, hz, 'high', rate), x);
const bandpass = (x, from, to, rate) =>
  sosfilt(butter(2, [from, Math.min(to, 0.45 * rate)], 'band', rate), x);

function noise(n, normal) {
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = normal();
  return x;
}

/**
 * A sawtooth wave: n samples at f Hz, starting `phase` (0..1) of the way through a cycle. The jump at the
 * end of each cycle is smoothed over one sample each side.
 */
function saw(f, n, rate, phase = 0) {
  const step = f / rate;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = (phase + step * i) % 1;
    let v = 2 * t - 1;
    if (t < step) {
      const x = t / step;
      v -= 2 * x - x * x - 1;
    }
    if (t > 1 - step) {
      const x = (t - 1) / step;
      v -= x * x + 2 * x + 1;
    }
    y[i] = v;
  }
  return y;
}

/** A square wave: two sawtooth waves half a cycle apart, one taken from the other. */
function square(f, n, rate, phase = 0) {
  const a = saw(f, n, rate, phase);
  const b = saw(f, n, rate, (phase + 0.5) % 1);
  for (let i = 0; i < n; i++) a[i] = 0.5 * (a[i] - b[i]);
  return a;
}

/** Three sawtooth waves `cents` apart, each starting somewhere else in its cycle: one fat tone. */
function threeSaws(f, n, rate, cents, random) {
  const y = new Float64Array(n);
  for (const c of [-cents, 0, cents]) {
    const one = saw(f * 2 ** (c / 1200), n, rate, random());
    for (let i = 0; i < n; i++) y[i] += one[i] / 3;
  }
  return y;
}

/**
 * The loudness of a held note at time t: up in `attack` seconds, settling towards `sustain` at the `decay`
 * speed, and down to nothing in `release` seconds once the key is let go (at `held`).
 */
function shape(t, held, attack, decay, sustain, release) {
  const up = t < attack ? t / attack : sustain + (1 - sustain) * Math.exp(-(t - attack) / decay);
  return up * Math.min(Math.max(1 - (t - held) / release, 0), 1);
}

/** Two low-passed copies of x, mixed: `open` (0..1) at each sample says how much of the bright one. */
function sweep(x, closedHz, openHz, rate, open) {
  const dark = lowpass(x, closedHz, rate);
  const bright = lowpass(x, openHz, rate);
  for (let i = 0; i < x.length; i++) dark[i] += (bright[i] - dark[i]) * open(i / rate);
  return dark;
}

/** A sine whose frequency is given for every sample by hz(t). */
function glidingSine(n, rate, hz) {
  const y = new Float64Array(n);
  let turns = 0;
  for (let i = 0; i < n; i++) {
    turns += hz(i / rate) / rate;
    y[i] = Math.sin(TAU * turns);
  }
  return y;
}

// ---- reading a note's settings --------------------------------------------------------------------------

const ALWAYS = ['t', 'held', 'midi', 'f', 'v', 'length', 'rings', 'level', 'pan'];
const checked = new WeakMap(); // the track options already checked, per sound

/**
 * The settings of one note of sound `name`: `defaults` lists what the sound takes. A note's own field wins
 * over the track's option, which wins over the default. Anything else is an error.
 */
function settings(name, defaults, note, ctx) {
  const options = ctx.options || {};
  const known = Object.keys(defaults);
  const complain = (what, keys) => {
    throw new Error(
      `trance.${name}: unknown ${what} ${keys.map((k) => `"${k}"`).join(', ')}. ` +
        `It takes: ${[...known, 'level', 'pan'].join(', ')}`,
    );
  };
  if (!checked.get(options)?.has(name)) {
    const bad = Object.keys(options).filter((k) => !known.includes(k) && k !== 'level');
    if (bad.length) complain('track option', bad);
    checked.set(options, (checked.get(options) || new Set()).add(name));
  }
  const bad = Object.keys(note).filter((k) => !known.includes(k) && !ALWAYS.includes(k));
  if (bad.length) complain('note field', bad);
  const out = {};
  for (const k of known) out[k] = note[k] ?? options[k] ?? defaults[k];
  out.level = (note.level ?? options.level ?? 1) * LEVEL[name];
  return out;
}

/** A sound: `make(note, settings, ctx)` returns the samples; this wraps it with the checks, level and pan. */
function sound(name, { about, ring, pitched = true, fixed = false, cut = false, takes = {}, make }) {
  return {
    about,
    ring,
    cut,
    note(note, ctx) {
      const set = settings(name, takes, note, ctx);
      if (pitched && !(note.f > 0)) throw new Error(`trance.${name}: a note needs a pitch (m)`);
      // a drum is as long as it rings, however long the note is written
      const n = fixed ? Math.floor((note.rings ?? ring) * ctx.rate) : note.length;
      const y = make({ ...note, n, heldSeconds: Math.floor(note.held * ctx.rate) / ctx.rate }, set, ctx);
      for (let i = 0; i < y.length; i++) y[i] *= set.level;
      if (note.pan === undefined) return y;
      // this note's own place, left to right, at equal power; the middle keeps the level as it is
      const angle = ((note.pan + 1) * Math.PI) / 4;
      const left = Math.SQRT2 * Math.cos(angle);
      const right = Math.SQRT2 * Math.sin(angle);
      return [y.map((v) => v * left), y.map((v) => v * right)];
    },
  };
}

export const about =
  'electronic dance sounds: saw and square leads, filter bass, gated pad, stabs, drum machine, risers';

export const sounds = {
  saw: sound('saw', {
    about: 'lead: three sawtooth waves a few cents apart, the filter closing after the attack',
    ring: 0.3,
    // spread: cents between the three waves. sweep: seconds the filter takes to close.
    // closed, open: Hz of the filter when closed and when open
    takes: { spread: 6, sweep: 0.2, closed: 900, open: 5000 },
    make({ f, n, heldSeconds }, set, { rate, random }) {
      const x = threeSaws(f, n, rate, set.spread, random);
      const y = sweep(x, set.closed, set.open, rate, (t) => 0.35 + 0.65 * Math.exp(-t / set.sweep));
      for (let i = 0; i < n; i++) y[i] *= shape(i / rate, heldSeconds, 0.004, 0.15, 0.7, 0.12);
      return y;
    },
  }),
  square: sound('square', {
    about: 'lead: a square wave, hollow, the filter closing quickly',
    ring: 0.3,
    // sweep: seconds the filter takes to close. open: Hz of the filter when open
    takes: { sweep: 0.12, open: 3500 },
    make({ f, n, heldSeconds }, set, { rate, random }) {
      const x = square(f, n, rate, random());
      const y = sweep(x, 800, set.open, rate, (t) => 0.3 + 0.7 * Math.exp(-t / set.sweep));
      for (let i = 0; i < n; i++) y[i] *= shape(i / rate, heldSeconds, 0.003, 0.1, 0.7, 0.08);
      return y;
    },
  }),
  pluck: sound('pluck', {
    about: 'a very short square-wave blip, for fast broken chords',
    ring: 0.3,
    // cutoff: Hz of the filter. decay: seconds it takes to die away
    takes: { cutoff: 2600, decay: 0.08 },
    make({ f, n }, set, { rate, random }) {
      const y = lowpass(square(f, n, rate, random()), set.cutoff, rate);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        y[i] *= Math.exp(-t / set.decay) * Math.min(t / 0.002, 1);
      }
      return y;
    },
  }),
  bass: sound('bass', {
    about: 'bass: a sawtooth over a sine, the filter snapping shut on every note',
    ring: 0.3,
    // sine: how much sine is under the sawtooth. sweep: seconds the filter takes to close.
    // open: Hz of the filter when open
    takes: { sine: 0.6, sweep: 0.07, open: 2500 },
    make({ f, n, heldSeconds }, set, { rate }) {
      const x = saw(f, n, rate);
      for (let i = 0; i < n; i++) x[i] += set.sine * Math.sin(TAU * f * (i / rate));
      const y = sweep(x, 250, set.open, rate, (t) => Math.exp(-t / set.sweep));
      for (let i = 0; i < n; i++) y[i] *= shape(i / rate, heldSeconds, 0.002, 0.15, 0.8, 0.04);
      return y;
    },
  }),
  sub: sound('sub', {
    about: 'the lowest bass: a plain sine',
    ring: 0.3,
    make({ f, n, heldSeconds }, set, { rate }) {
      const y = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        y[i] = Math.sin(TAU * f * t) * shape(t, heldSeconds, 0.005, 0.2, 0.9, 0.06);
      }
      return y;
    },
  }),
  pad: sound('pad', {
    about: 'a soft held chord sound; with `gate` it is chopped into even pulses',
    ring: 0.3,
    // spread: cents between the three waves. cutoff: Hz of the filter.
    // gate: seconds from one pulse to the next (a sixteenth note is 15 / bpm), counted from beat 0.
    //       The sound is let through for the first 55% of each. null: not chopped
    takes: { spread: 6, cutoff: 1400, gate: null },
    make({ f, n, heldSeconds, t: start }, set, { rate, random, start: beatZero = 0 }) {
      const y = lowpass(threeSaws(f, n, rate, set.spread, random), set.cutoff, rate);
      for (let i = 0; i < n; i++) y[i] *= shape(i / rate, heldSeconds, 0.03, 0.3, 0.9, 0.25);
      if (set.gate) {
        // the edges of each pulse are rounded over about a millisecond so they do not click
        const ease = 1 - 0.97 ** (44100 / rate);
        let open = 0;
        for (let i = 0; i < n; i++) {
          const place = (((start - beatZero + i / rate) % set.gate) + set.gate) % set.gate;
          open += ease * ((place < 0.55 * set.gate ? 1 : 0) - open);
          y[i] *= open;
        }
      }
      return y;
    },
  }),
  stab: sound('stab', {
    about: 'a short bright chord hit: three sawtooth waves, the filter closing at once',
    ring: 0.3,
    // spread: cents between the three waves. open: Hz of the filter when open.
    // decay: seconds it takes to die away
    takes: { spread: 6, open: 5500, decay: 0.3 },
    make({ f, n, held }, set, { rate, random }) {
      const x = threeSaws(f, n, rate, set.spread, random);
      const y = sweep(x, 700, set.open, rate, (t) => Math.exp(-t / 0.09));
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        y[i] *= Math.exp(-t / set.decay) * Math.min(Math.max(1 - (t - held) / 0.08, 0), 1);
      }
      return y;
    },
  }),
  bell: sound('bell', {
    about: 'bell-like: four tones that are not in tune with each other, ringing on after the note ends',
    // until the lowest tone is 40 dB down (4.6 times its decay)
    ring: (n, options) => Math.max(0.3, 4.6 * (n.decay ?? options.decay ?? 1.6) - n.held),
    // decay: seconds the lowest tone takes to die away. cutoff: Hz of the filter
    takes: { decay: 1.6, cutoff: 4500 },
    make: (note, set, ctx) => bellTone(note, set, ctx),
  }),
  rbell: sound('rbell', {
    about: 'the bell sound played backwards: it swells up to the end of the note and stops',
    ring: 0.3,
    cut: true,
    takes: { decay: 1.6, cutoff: 4500 },
    make(note, set, ctx) {
      const forward = bellTone(note, set, ctx);
      const length = Math.min(note.n, Math.floor(note.held * ctx.rate));
      const y = new Float64Array(note.n);
      for (let i = 0; i < length; i++) {
        const rise = length > 1 ? i / (length - 1) : 0;
        y[i] = forward[length - 1 - i] * rise * rise;
      }
      return y;
    },
  }),
  tone: sound('tone', {
    about:
      'a cold held tone: a sine with a little of its 3rd and 5th harmonic, slow to start, nothing moving',
    ring: 0.3,
    // attack: seconds it takes to come in
    takes: { attack: 0.4 },
    make({ f, n, heldSeconds }, set, { rate }) {
      const y = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        const p = TAU * f * t;
        y[i] =
          (Math.sin(p) + 0.3 * Math.sin(3 * p) + 0.12 * Math.sin(5 * p)) *
          shape(t, heldSeconds, set.attack, 0.5, 0.9, 0.3);
      }
      return y;
    },
  }),
  kick: sound('kick', {
    about: 'drum-machine kick: a sine dropping fast to a low note, with a click on top (no pitch)',
    // long enough for the drum to die away (35 dB down at the default decay); at 0.5 s it was cut while
    // still clearly sounding
    ring: 1.5,
    pitched: false,
    fixed: true,
    // pitch: Hz the drum settles at. decay: seconds it takes to die away. click: level of the click
    takes: { pitch: 52, decay: 0.33, click: 0.3 },
    make({ n }, set, { rate, normal }) {
      const y = glidingSine(n, rate, (t) => set.pitch + 120 * Math.exp(-t / 0.035));
      const click = lowpass(noise(n, normal), 4000, rate);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        y[i] = Math.tanh(
          1.5 * (y[i] * Math.exp(-t / set.decay) + set.click * click[i] * Math.exp(-t / 0.003)),
        );
      }
      return y;
    },
  }),
  clap: sound('clap', {
    about: 'drum-machine clap: three quick bursts of noise and a short tail (no pitch)',
    ring: 0.4,
    pitched: false,
    fixed: true,
    make({ n }, set, { rate, normal }) {
      const y = bandpass(noise(n, normal), 900, 2600, rate);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        let level = 0;
        for (const at of [0, 0.011, 0.022]) if (t >= at) level += Math.exp(-(t - at) / 0.008);
        if (t > 0.022) level += 0.6 * Math.exp(-(t - 0.022) / 0.12);
        y[i] *= level * 2;
      }
      return y;
    },
  }),
  snare: sound('snare', {
    about: 'drum-machine snare: a short low tone and a burst of noise (no pitch)',
    ring: 0.4,
    pitched: false,
    fixed: true,
    // body: level of the low tone. tone: its frequency, Hz. noiseFrom: Hz the noise starts at.
    // decay: seconds the noise takes to die away
    takes: { body: 0.6, tone: 190, noiseFrom: 1200, decay: 0.13 },
    make({ n }, set, { rate, normal }) {
      const y = bandpass(noise(n, normal), set.noiseFrom, 7000, rate);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        y[i] =
          set.body * Math.sin(TAU * set.tone * t) * Math.exp(-t / 0.07) + y[i] * Math.exp(-t / set.decay);
      }
      return y;
    },
  }),
  hat: sound('hat', {
    about: 'drum-machine closed hi-hat: a tick of high noise (no pitch)',
    ring: 0.1,
    pitched: false,
    fixed: true,
    // from: Hz the noise starts at
    takes: { from: 7500 },
    make({ n }, set, { rate, normal }) {
      const y = highpass(noise(n, normal), set.from, rate);
      for (let i = 0; i < n; i++) y[i] *= Math.exp(-i / rate / 0.03);
      return y;
    },
  }),
  ohat: sound('ohat', {
    about: 'drum-machine open hi-hat: high noise ringing for a moment (no pitch)',
    ring: 0.5,
    pitched: false,
    fixed: true,
    make({ n }, set, { rate, normal }) {
      const y = highpass(noise(n, normal), 6000, rate);
      for (let i = 0; i < n; i++) y[i] *= Math.exp(-i / rate / 0.22);
      return y;
    },
  }),
  boom: sound('boom', {
    about:
      'impact: a very low sine sinking and dying away over four seconds, with a thud of low noise (no pitch)',
    // long enough to die away (35 dB down); at 1.8 s it was cut while still clearly sounding
    ring: 4,
    pitched: false,
    fixed: true,
    make({ n }, set, { rate, normal }) {
      const y = glidingSine(n, rate, (t) => 42 + 40 * Math.exp(-t / 0.25));
      const thud = lowpass(noise(n, normal), 300, rate);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        y[i] = y[i] * Math.exp(-t) + 0.5 * thud[i] * Math.exp(-t / 0.15);
      }
      return y;
    },
  }),
  riser: sound('riser', {
    about:
      'a band of noise sweeping up from 300 Hz to 6 kHz over the note and getting louder, then cut dead. ' +
      'With a pitch (m) a tone rises an octave from it underneath',
    ring: 0.3,
    cut: true,
    pitched: false,
    make({ n, held, midi }, set, { rate, normal }) {
      const x = noise(n, normal);
      const y = new Float64Array(n);
      const length = Math.max(held, 1e-3);
      // the band moves up in small steps (about 12 ms), the filter carrying on from where it was
      const block = Math.max(1, Math.round((512 * rate) / 44100));
      const state = [
        [0, 0],
        [0, 0],
      ];
      const end = Math.min(n, Math.floor(held * rate));
      for (let s = 0; s < end; s += block) {
        const centre = 300 * 20 ** Math.min(s / rate / length, 1);
        const [low, high] = butter(
          2,
          [centre * 0.6, Math.min(centre * 1.6, 15000, 0.45 * rate)],
          'band',
          rate,
        );
        // the band-pass written as a low-pass section followed by a high-pass section. It is the same band;
        // which way it is written decides how the filter carries on when the band is moved
        const band = [
          [low[0], 2 * low[0], low[0], low[3], low[4]],
          [1, -2, 1, high[3], high[4]],
        ];
        y.set(sosfilt(band, x.subarray(s, Math.min(n, s + block)), state), s);
      }
      let tone = null;
      if (midi) {
        const hz = (t) => 440 * 2 ** ((midi + 12 * Math.min(t / length, 1) - 69) / 12);
        tone = lowpass(glidingSine(n, rate, hz), 3000, rate);
      }
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        const along = Math.min(t / length, 1);
        y[i] = t < held ? (y[i] * 3 + (tone ? 0.3 * tone[i] : 0)) * along * along : 0;
      }
      return y;
    },
  }),
  scratch: sound('scratch', {
    about:
      'a record-scratch chirp: a raw sawtooth whose pitch is thrown up and down (400 Hz without a pitch)',
    ring: 0,
    pitched: false,
    // wiggles: how many times the pitch swings over the note
    takes: { wiggles: 2 },
    make({ n, f, held }, set, { rate }) {
      const base = f || 400;
      const x = new Float64Array(n);
      let turns = 0;
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        turns += (base * 2 ** (1.2 * Math.sin(((Math.PI * t) / held) * set.wiggles) - 0.3)) / rate;
        x[i] = 2 * (turns % 1) - 1;
      }
      const y = lowpass(x, 3500, rate);
      for (let i = 0; i < n; i++) y[i] *= Math.sin(Math.PI * Math.min(i / rate / held, 1));
      return y;
    },
  }),
};

/** The bell's four tones, each higher one dying faster, each starting somewhere else in its cycle. */
function bellTone({ f, n }, set, { rate, random }) {
  const tones = [
    [1, 1],
    [2.76, 0.5],
    [5.4, 0.25],
    [8.93, 0.12],
  ];
  const y = new Float64Array(n);
  tones.forEach(([ratio, level], k) => {
    const phase = random() * 6.28;
    const decay = set.decay / (1 + 1.5 * k);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      y[i] += level * Math.sin(TAU * f * ratio * t + phase) * Math.exp(-t / decay);
    }
  });
  const soft = lowpass(y, set.cutoff, rate);
  for (let i = 0; i < n; i++) soft[i] *= Math.min(i / rate / 0.002, 1);
  return soft;
}

/**
 * The usual finish for these sounds, used when a MIDI file is rendered straight onto them: a short bright
 * reverb on the whole mix. A song module writes its own mix instead.
 */
export function chain() {
  return {
    effects: {},
    master: [ambience({ wet: 0.12, seconds: 1.2, fall: 34.74, before: 0, dark: 6000, slope: 2 })],
  };
}
