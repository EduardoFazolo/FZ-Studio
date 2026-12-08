// The console family: the sounds of a late-1990s game console's start-up screen. All of it is computed from
// formulas (sine and sawtooth waves, frequency modulation, noise, filters): no recordings, and no model of a
// real instrument. A "choir" or "brass" here is a synthesizer preset of that name.
//
// Two groups of sounds:
//
//   chip samples   sweep, wide, air, sub, boom, chime, swoosh, choir, lowchoir, glass, blip, stab, wash, tine,
//                  bellpad, seq, riser, eh, lo
//     A short sound is computed once at one pitch and stored as the console's sound chip stored its
//     instruments (22.05 kHz, 4 bits per sample; see console/samples.js). A note is that sample read faster
//     or slower, so low notes are slower and darker and high notes shorter and brighter.
//
//   pure partials  pad, voiced, lowsine, bell, swell
//     Stacks of sine waves (and, for swell, noise) computed for each note at its own pitch. Nothing in them
//     moves in pitch.
//
// Every note can take these fields; the same names on the track set them for all its notes:
//   pan      where the note sits, -1 left .. 1 right, and it stays there (only on a note: a track's `pan`
//            moves the whole track)
//   just     a note name ('Bb1'): the note is tuned as a pure ratio above that note instead of in equal
//            temperament, so chords tuned from one root do not beat. Left out: equal temperament.
//   attack   seconds to reach full level
//   release  seconds to fade once the note is let go
// and, for the chip samples:
//   fade     { after, seconds, before }: from `after` seconds into the note its level falls by 1/e every
//            `seconds`, however long it is held (before: true runs the same curve backwards before that
//            point, so the note starts louder than written)
//   to, glide  the pitch slides once, smoothly, to the pitch `to` over `glide` seconds
// Each of the pure-partial sounds lists its own further settings in its `about`.
import { midi as toMidi, frequency } from '../../core/pitch.js';
import { butter, sosfilt, rng } from '../../core/dsp.js';
import { hall } from '../../effects/hall.js';
import { eq } from '../../effects/eq.js';
import { wideLows } from '../../effects/wide_lows.js';
import { softClip } from '../../effects/soft_clip.js';
import { fadeOut } from '../../effects/fade_out.js';
import { shapeTone, shapeLevel } from '../../effects/shape.js';
import { ride } from '../../effects/ride.js';
import { sample, CHIP_RATE, ROOT } from './console/samples.js';

const TAU = 2 * Math.PI;

export const about =
  "a late-1990s console's start-up sounds: chip samples re-pitched, and pads of pure partials";

// ---- tuning ---------------------------------------------------------------------------------------------

// the pure ratio for each number of semitones above the root
const PURE = [1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 16 / 9, 15 / 8];

/** Frequency of a pitch: in equal temperament, or (just = a root note) as a pure ratio above that root. */
export function tuned(pitch, just = null) {
  if (just === null || just === false || just === undefined) return frequency(pitch);
  const root = toMidi(just);
  if (!Number.isInteger(root)) throw new Error(`just: the root has to be a note, got ${just}`);
  const whole = Math.round(pitch);
  const octave = Math.floor((whole - root) / 12);
  const ratio = PURE[whole - root - 12 * octave];
  return frequency(root) * 2 ** octave * ratio * 2 ** ((pitch - whole) / 12);
}

// ---- settings -------------------------------------------------------------------------------------------

// what the instrument itself puts on every note
const NOTE_FIELDS = ['t', 'held', 'midi', 'f', 'v', 'length', 'rings'];

/**
 * The settings of one note: the sound's defaults, then the track's options, then the note's own fields.
 * A name the sound does not know is an error.
 */
function settings(name, defaults, n, options) {
  const known = Object.keys(defaults);
  for (const key of Object.keys(options)) {
    if (!known.includes(key))
      throw new Error(`console.${name}: unknown track option "${key}". It takes: ${known.join(', ')}`);
  }
  const out = { ...defaults };
  for (const key of Object.keys(options)) out[key] = options[key];
  for (const key of Object.keys(n)) {
    if (NOTE_FIELDS.includes(key) || n[key] === undefined) continue;
    if (!known.includes(key))
      throw new Error(`console.${name}: unknown note field "${key}". A note takes: ${known.join(', ')}`);
    out[key] = n[key];
  }
  const { fade } = out;
  if (fade && !(typeof fade.after === 'number' && fade.seconds > 0))
    throw new Error(`console.${name}: fade is { after: seconds, seconds: seconds, before: true | false }`);
  return out;
}

/** The note's frequency, or `unpitched` Hz when the note has no pitch. */
function pitchOf(name, n, just, unpitched = null) {
  if (n.midi === null || n.midi === undefined) {
    if (unpitched === null) throw new Error(`console.${name}: every note needs a pitch (m)`);
    return unpitched;
  }
  return tuned(n.midi, just);
}

/** Left and right levels for a place between -1 and 1, at equal power (the centre is within 0.03 dB of 1). */
const sides = (pan) => [Math.sqrt((1 - pan) / 2) * 1.41, Math.sqrt((1 + pan) / 2) * 1.41];

/** The same for a sound that is already stereo: both sides at 1 in the centre. */
const balance = (pan) => [Math.sqrt(1 - pan), Math.sqrt(1 + pan)];

// ---- chip samples ---------------------------------------------------------------------------------------

const CHIP_DEFAULTS = { pan: 0, just: null, attack: 0.005, release: 0.4, fade: null, to: null, glide: 0 };

/**
 * Read a stored sample at fractional positions, as the chip did: the four stored samples around each
 * position, weighted by a bell curve centred on the position.
 */
function readSample({ data, loop }, positions) {
  const out = new Float64Array(positions.length);
  const last = data.length - 1;
  const step = Math.exp(-1 / 0.72); // the bell curve one sample away from its centre
  for (let i = 0; i < positions.length; i++) {
    let q = positions[i];
    if (loop && q >= loop[1]) q = loop[0] + ((q - loop[0]) % (loop[1] - loop[0]));
    const whole = Math.floor(q);
    if (whole - 1 > last) continue;
    // weights of the samples at whole - 1, whole, whole + 1, whole + 2, relative to the one at `whole`
    const lean = Math.exp((2 * (q - whole)) / 0.72);
    const before = step / lean;
    const after = step * lean;
    const further = step ** 4 * lean * lean;
    const at = (k) => (k > last ? 0 : data[k < 0 ? 0 : k]);
    out[i] =
      (before * at(whole - 1) + at(whole) + after * at(whole + 1) + further * at(whole + 2)) /
      (before + 1 + after + further);
  }
  return out;
}

/**
 * One note of a chip sound: the sample (one, or one for each side) read at the note's speed, going round its
 * loop while the note is held, under the chip's envelope. Returns [left, right], `length` samples.
 */
function chipNote(name, names, f, held, length, o, rate) {
  const stored = names.map(sample);
  const base = stored[0].base;
  const positions = new Float64Array(length);
  if (o.to === null) {
    for (let i = 0; i < length; i++) positions[i] = ((i / rate) * CHIP_RATE * f) / base;
  } else {
    if (!(o.glide > 0)) throw new Error(`console.${name}: a note with "to" needs "glide" (seconds)`);
    const target = tuned(toMidi(o.to), o.just);
    let sum = 0;
    for (let i = 0; i < length; i++) {
      let u = Math.min(i / rate / o.glide, 1);
      u = u * u * (3 - 2 * u);
      sum += f * (target / f) ** u;
      positions[i] = ((sum / rate) * CHIP_RATE) / base;
    }
  }
  const read = stored.map((s) => readSample(s, positions));
  const [left, right] = sides(o.pan);
  const L = new Float64Array(length);
  const R = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    let level = Math.min(t / o.attack, 1) * (t < held ? 1 : Math.exp((-(t - held) / o.release) * 3));
    if (o.fade) {
      const past = t - o.fade.after;
      level *= Math.exp(-(o.fade.before ? past : Math.max(past, 0)) / o.fade.seconds);
    }
    L[i] = read[0][i] * level * left;
    R[i] = read[read.length - 1][i] * level * right;
  }
  return [L, R];
}

/**
 * A playable chip sound.
 *   names      the stored sample (two names: one for each side), or a function of the frequency that picks it
 *   defaults   settings that differ from the usual ones
 *   unpitched  Hz the sample is read at when a note has no pitch (null: every note needs one)
 */
function chipSound(name, names, about, defaults = {}, unpitched = null) {
  const all = { ...CHIP_DEFAULTS, ...defaults };
  return {
    about,
    ring: (n, options) => 4 * (n.release ?? options.release ?? all.release),
    note(n, { rate, options }) {
      const o = settings(name, all, n, options);
      const f = pitchOf(name, n, o.just, unpitched);
      return chipNote(name, typeof names === 'function' ? names(f) : names, f, n.held, n.length, o, rate);
    },
  };
}

// ---- pure partials --------------------------------------------------------------------------------------

/**
 * Where in its cycle a partial starts. Under 300 Hz both sides start together (the low end has to survive
 * being played in mono); above, each side has its own start, which is what makes these pads wide and still.
 * The same partial always gets the same start.
 */
function startOf(f, k, side) {
  if (f * k < 300) side = 0;
  return rng(Math.round(f * 1000) * 4096 + k * 2 + side)() * TAU;
}

/** How much a low-pass at `cutoff` with a bump at the cutoff lets through at `hz`. */
const through = (hz, cutoff, bump) =>
  (1 / Math.sqrt(1 + (hz / cutoff) ** 4)) * (1 + bump * Math.exp(-(Math.log2(hz / cutoff) ** 2) / 0.08));

const COARSE = 16; // the filter's level is worked out every 16 samples and drawn straight between

/**
 * Add a sawtooth made of sine partials (levels 1/k, up to `top` Hz) to [L, R], each partial passed through
 * a low-pass that follows `cutoff` (one value per sample) and scaled by `level` (one value per sample).
 * `from` is the sample of the whole recording that L[0] falls on: the partials are counted from the start
 * of the recording, so two notes of the same pitch are always in step.
 */
function addPartials([L, R], from, f, top, cutoff, bump, level, rate) {
  const count = Math.min(level.length, L.length);
  if (count <= 0) return;
  const steps = Math.ceil(count / COARSE) + 1;
  const gains = new Float64Array(steps);
  for (let k = 1; k <= Math.floor(top / f); k++) {
    const hz = f * k;
    for (let j = 0; j < steps; j++) gains[j] = through(hz, cutoff[Math.min(j * COARSE, count - 1)], bump) / k;
    const turn = (TAU * hz) / rate;
    const cosTurn = Math.cos(turn);
    const sinTurn = Math.sin(turn);
    [L, R].forEach((out, side) => {
      if (side === 1 && hz < 300) return;
      const start = startOf(f, k, side);
      let s = 0;
      let c = 1;
      for (let i = 0; i < count; i++) {
        if (i % 4096 === 0) {
          // the running sine is set exactly now and then, so rounding never builds up
          const angle = (TAU * hz * (from + i)) / rate + start;
          s = Math.sin(angle);
          c = Math.cos(angle);
        }
        const j = Math.floor(i / COARSE);
        const part = (i - j * COARSE) / COARSE;
        const gain = gains[j] + (gains[j + 1] - gains[j]) * part;
        const v = gain * s * level[i];
        out[i] += v;
        if (side === 0 && hz < 300) R[i] += v;
        const next = s * cosTurn + c * sinTurn;
        c = c * cosTurn - s * sinTurn;
        s = next;
      }
    });
  }
}

/** A note's level over time: up over `attack`, full until `held`, then falling over `release`. */
function levelAt(u, attack, held, release) {
  let e = 0;
  if (u >= 0 && u < attack) e += (u / attack) ** 1.5;
  if (u >= attack && u < held) e += 1;
  if (u >= held) e += Math.exp((-(u - held) / release) * 3);
  return e;
}

const RING = Math.log(1e4) / 3; // releases are computed until they are 80 dB down

const pad = {
  about:
    'a sawtooth of pure partials whose filter sweeps open and half-way back, each side starting its partials ' +
    'at its own point (wide, still), a breath of noise at the start. Settings: from, to (Hz the filter moves ' +
    'between), sweep (seconds it takes), q (the bump at the cutoff), breath (level of the breath, 0 = none). ' +
    'For a chord of N notes give each note v = level / sqrt(N)',
  defaults: {
    pan: 0,
    just: null,
    attack: 0.6,
    release: 0.5,
    from: 300,
    to: 2600,
    sweep: 2.4,
    q: 1.6,
    breath: 0.25,
  },
  ring(n, options) {
    const release = n.release ?? options.release ?? pad.defaults.release;
    const breath = n.breath ?? options.breath ?? pad.defaults.breath;
    return Math.max(RING * release, breath ? 0.25 + RING * 0.6 - n.held : 0) + 0.01;
  },
  note(n, { rate, options, normal }) {
    const o = settings('pad', pad.defaults, n, options);
    const f = pitchOf('pad', n, o.just);
    const from = Math.round(n.t * rate);
    const L = new Float64Array(n.length);
    const R = new Float64Array(n.length);
    const level = new Float64Array(n.length);
    const cutoff = new Float64Array(n.length);
    for (let i = 0; i < n.length; i++) {
      const u = (from + i) / rate - n.t;
      const e = levelAt(u, o.attack, n.held, o.release);
      level[i] = e > 1e-4 ? e : 0;
      const opening = Math.sin((Math.PI / 2) * Math.min(Math.max(u / o.sweep, 0), 1)) ** 2;
      cutoff[i] =
        u > o.sweep
          ? o.to - (o.to - o.from) * 0.5 * Math.min(Math.max((u - o.sweep) / (2 * o.sweep), 0), 1)
          : o.from + (o.to - o.from) * opening;
    }
    addPartials([L, R], from, f, 9000, cutoff, 0.6 * o.q, level, rate);
    if (o.breath) {
      const raw = [new Float64Array(n.length), new Float64Array(n.length)];
      for (let i = 0; i < n.length; i++) {
        const e = levelAt((from + i) / rate - n.t, 0.05, 0.25, 0.6);
        raw[0][i] = normal() * e;
        raw[1][i] = normal() * e;
      }
      const section = butter(2, [600, 2500], 'band', rate);
      [L, R].forEach((out, side) => {
        const breath = sosfilt(section, raw[side]);
        for (let i = 0; i < n.length; i++) out[i] += breath[i] * o.breath;
      });
    }
    const [left, right] = balance(o.pan);
    return [L.map((v) => v * left), R.map((v) => v * right)];
  },
};

const voicedDefaults = {
  pan: 0,
  just: null,
  voice: null,
  dies: 3.1,
  lift: null,
  dark: 700,
  bright: 3400,
  cross: 0.15,
};

const voiced = {
  about:
    'one pad whose voices step from note to note: notes with the same `voice` field form a line, each note ' +
    'crossfading into the next (no slide); the note lasts until the next one of its voice. The whole pad has ' +
    'one level: struck at its first note, dying by 1/e every `dies` seconds, and its filter closes from ' +
    '`bright` to `dark` Hz as it dies. Settings: voice, dies, dark, bright, cross (seconds of crossfade), ' +
    'lift { from, to, by } (the level swells by `by` between those seconds after the strike)',
  ring: 0.2,
  render(notes, { rate, options, seconds }) {
    const total = Math.ceil(seconds * rate);
    const out = [new Float64Array(total), new Float64Array(total)];
    const track = settings('voiced', voicedDefaults, {}, options);
    const strike = Math.min(...notes.map((n) => n.t));
    const level = new Float64Array(total);
    const cutoff = new Float64Array(total);
    for (let i = 0; i < total; i++) {
      const t = i / rate;
      const u = Math.max(t - strike, 0);
      let a = t >= strike ? Math.exp(-u / track.dies) * Math.min(u / 0.08, 1) : 0;
      if (track.lift) {
        const { from, to, by } = track.lift;
        const along = Math.min(Math.max((t - strike - from) / (to - from), 0), 1);
        a *= 1 + by * Math.sin(Math.PI * along) ** 2;
      }
      level[i] = a > 1e-4 ? a : 0;
      cutoff[i] = track.dark + (track.bright - track.dark) * Math.min(Math.max(a, 0), 1) ** 0.6;
    }
    // the lines: notes of one voice in order; a note without a voice is a line of its own
    const lines = new Map();
    notes.forEach((n, index) => {
      const key = n.voice ?? `note ${index}`;
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push(n);
    });
    for (const line of lines.values()) {
      line.forEach((n, j) => {
        const o = settings('voiced', voicedDefaults, n, options);
        const f = pitchOf('voiced', n, o.just);
        const end = j + 1 === line.length ? n.t + n.held : line[j + 1].t;
        const from = Math.max(0, Math.floor((n.t - o.cross) * rate));
        const count = Math.min(total, Math.ceil(end * rate) + 1) - from;
        if (count <= 0) return;
        const [left, right] = balance(o.pan);
        // each note comes in over the `cross` seconds before its beat, while the one before it leaves
        const share = new Float64Array(count);
        for (let i = 0; i < count; i++) {
          const t = (from + i) / rate;
          const coming = Math.min(Math.max((t - n.t) / o.cross + 1, 0), 1);
          const leaving = Math.min(Math.max((end - t) / o.cross, 0), 1);
          share[i] = (coming * leaving * level[from + i] * n.v) / Math.sqrt(lines.size);
        }
        const one = [new Float64Array(count), new Float64Array(count)];
        addPartials(one, from, f, 5200, cutoff.subarray(from, from + count), 0.8, share, rate);
        for (let i = 0; i < count; i++) {
          out[0][from + i] += one[0][i] * left;
          out[1][from + i] += one[1][i] * right;
        }
      });
    }
    return out;
  },
};

const lowsine = {
  about:
    'a sine with a little second and third harmonic, for under everything; the right side runs a fixed part of ' +
    'a cycle ahead, so it is wide but never cancels in mono. Settings: spread (radians the right side is ahead)',
  defaults: { pan: 0, just: null, attack: 0.05, release: 1, spread: 1.35 },
  ring: (n, options) => RING * (n.release ?? options.release ?? lowsine.defaults.release) + 0.01,
  note(n, { rate, options }) {
    const o = settings('lowsine', lowsine.defaults, n, options);
    const f = pitchOf('lowsine', n, o.just);
    const from = Math.round(n.t * rate);
    const levels = balance(o.pan);
    return [0, o.spread].map((ahead, side) => {
      const y = new Float64Array(n.length);
      for (let i = 0; i < n.length; i++) {
        const t = (from + i) / rate;
        const tone =
          Math.sin(TAU * f * t + ahead) +
          0.12 * Math.sin(2 * TAU * f * t + ahead) +
          0.04 * Math.sin(3 * TAU * f * t + ahead);
        y[i] = tone * levelAt(t - n.t, o.attack, n.held, o.release) * levels[side];
      }
      return y;
    });
  },
};

const bell = {
  about:
    'a soft chime: a few nearly harmonic partials, the upper ones dying first, nothing sharp on top. It rings ' +
    'as struck (the note length is not used). Settings: decay (seconds), ratios and amps (the partials), ' +
    'lp (Hz above which partials are softened)',
  defaults: {
    pan: 0,
    just: null,
    decay: 2.5,
    ratios: [1, 2.0, 3.01, 4.16, 5.43],
    amps: [1, 0.4, 0.22, 0.12, 0.06],
    lp: 3500,
  },
  ring: (n, options) => Math.max(0, 6.9 * (n.decay ?? options.decay ?? bell.defaults.decay) - n.held),
  note(n, { rate, options }) {
    const o = settings('bell', bell.defaults, n, options);
    const f = pitchOf('bell', n, o.just);
    const y = new Float64Array(n.length);
    o.ratios.forEach((ratio, k) => {
      const hz = f * ratio;
      if (hz > o.lp * 1.5) return;
      const amp = o.amps[k] / (1 + (hz / o.lp) ** 4);
      for (let i = 0; i < n.length; i++) {
        const u = i / rate;
        y[i] += amp * Math.sin(TAU * hz * u) * Math.exp((-u * ratio ** 0.7) / o.decay);
      }
    });
    for (let i = 0; i < n.length; i++) y[i] *= Math.min(i / rate / 0.004, 1);
    const [left, right] = sides(o.pan);
    return [y.map((v) => v * left), y.map((v) => v * right)];
  },
};

const swell = {
  about:
    'a wash of noise that swells over the length of the note, dark at first and brighter as it grows, and ' +
    'stops dead at the end (no pitch): put its end on the beat it leads into',
  defaults: { pan: 0 },
  ring: 0,
  note(n, { rate, options, normal }) {
    const o = settings('swell', swell.defaults, n, options);
    const count = Math.min(n.length, Math.floor(n.held * rate));
    const raw = [new Float64Array(count), new Float64Array(count)];
    for (let i = 0; i < count; i++) {
      raw[0][i] = normal();
      raw[1][i] = normal();
    }
    return balance(o.pan).map((level, side) => {
      const dark = sosfilt(butter(2, 400, 'low', rate), raw[side]);
      const bright = sosfilt(butter(2, [400, 2500], 'band', rate), raw[side]);
      const y = new Float64Array(n.length);
      for (let i = 0; i < count; i++) {
        const u = i / rate / n.held;
        y[i] = (dark[i] * (1 - u) + bright[i] * u) * u ** 3 * level;
      }
      return y;
    });
  },
};

const swoosh = {
  about:
    'chip sample: a chime and a breath through a reverb, played backwards: it swells and stops. The beat of ' +
    'the note is where it STOPS (the hit it leads into); it starts 2.2 s before. The length of the note is ' +
    'not used; a pitch is optional',
  ring: 0.2,
  render(notes, { rate, options, seconds }) {
    const total = Math.ceil(seconds * rate);
    const out = [new Float64Array(total), new Float64Array(total)];
    const defaults = { ...CHIP_DEFAULTS, attack: 0.01, release: 0.05 };
    for (const n of notes) {
      const o = settings('swoosh', defaults, n, options);
      const stored = sample('swoosh');
      const f = pitchOf('swoosh', n, o.just, stored.base);
      const lasts = (stored.data.length / CHIP_RATE) * (stored.base / f);
      const length = Math.floor((lasts + 4 * o.release) * rate);
      const [L, R] = chipNote('swoosh', ['swoosh'], f, lasts, length, o, rate);
      const from = Math.floor((n.t - lasts) * rate);
      for (let i = Math.max(0, -from); i < length && from + i < total; i++) {
        out[0][from + i] += L[i] * n.v;
        out[1][from + i] += R[i] * n.v;
      }
    }
    return out;
  },
};

export const sounds = {
  // chip samples
  sweep: chipSound(
    'sweep',
    ['sweep'],
    'chip sample: five sawtooths a few cents apart through a filter that opens and settles, a breath at the start, a slow phaser. Read low it is slow, dark and grainy',
  ),
  wide: chipSound(
    'wide',
    ['wideL', 'wideR'],
    'chip samples: the sweep pad as two samples, other sawtooths on each side, so it is wide and never moves',
  ),
  air: chipSound(
    'air',
    ['air'],
    'chip sample: three near-sines a few cents apart, for a shimmer high over a chord',
  ),
  sub: chipSound(
    'sub',
    ['sub'],
    'chip sample: a sine with a little second and third harmonic, for the bottom',
  ),
  boom: chipSound(
    'boom',
    ['boom'],
    'chip sample: a gong-like low hit with overtones that are not harmonics; read slow it rings long',
  ),
  chime: chipSound(
    'chime',
    ['chime'],
    'chip sample: a digital bell, glassy at the strike, rounder as it rings',
  ),
  swoosh,
  choir: chipSound(
    'choir',
    ['choirL', 'choirR'],
    'chip samples: a synthesizer choir pad (sawtooths through the three resonances of an "ah"), made at middle C',
  ),
  lowchoir: chipSound(
    'lowchoir',
    ['lowchoirL', 'lowchoirR'],
    'chip samples: the choir pad made an octave lower, for notes under about D3',
  ),
  glass: chipSound(
    'glass',
    ['glass'],
    'chip sample: a glass strike, bright at once, with an out-of-tune ring under it',
  ),
  blip: chipSound('blip', ['blip'], 'chip sample: a short sequencer blip (a soft square wave)'),
  stab: chipSound(
    'stab',
    ['stabL', 'stabR'],
    'chip samples: a synthesizer brass, its filter thrown open at the start and closing to a held warm tone',
  ),
  wash: chipSound(
    'wash',
    ['wash'],
    'chip sample: noise through very narrow bands on the partials of a major chord over the note; it glistens',
  ),
  tine: chipSound('tine', ['tine'], 'chip sample: an electric-piano tine with a click at the strike'),
  bellpad: chipSound(
    'bellpad',
    ['bellpad'],
    'chip sample: a digital bell as the attack, a sawtooth pad held under it',
  ),
  seq: chipSound(
    'seq',
    ['seq'],
    'chip sample: a sequencer pluck, two sawtooths through a filter that snaps shut',
  ),
  riser: chipSound(
    'riser',
    ['riser'],
    'chip sample: noise through a narrow band climbing from 200 Hz to 3 kHz over 2.7 s, growing louder (a pitch is optional)',
    {},
    ROOT,
  ),
  eh: chipSound(
    'eh',
    (f) => [f > ROOT * 1.41 ? 'ehHigh' : 'eh'],
    'chip sample: a synthesizer tone through filters set to the vowel shape "eh", a puff of noise at its start. Not speech: a filtered sawtooth. Taken from the nearer of two samples (middle C and the C above)',
    { attack: 0.03, release: 0.6 },
  ),
  lo: chipSound(
    'lo',
    (f) => [f > ROOT * 1.41 ? 'loHigh' : 'lo'],
    'chip sample: a synthesizer tone whose filters move from an "l" shape to an "oh" shape at its start. Not speech: a filtered sawtooth. Taken from the nearer of two samples',
    { attack: 0.03, release: 0.6 },
  ),
  // pure partials
  pad,
  voiced,
  lowsine,
  bell,
  swell,
};

// ---- the family's usual mix -----------------------------------------------------------------------------

/**
 * An early digital hall as these sounds were heard through: a tail of `seconds`, nothing above 7 kHz, 30 ms
 * of silence before it, one shared tail under 250 Hz (the right side's turned by `turn` radians).
 *   mix  0..1: how much of the result is hall. The dry sound is turned down by the same amount.
 */
export function digitalHall({ seconds = 4.5, mix = 0.5, turn = 1.3, seed = 3 } = {}) {
  return hall({
    seconds,
    wet: 1.6 * mix,
    dry: 1 - mix,
    before: 0.03,
    dark: 7000,
    slope: 2,
    lows: 250,
    turn,
    seed,
  });
}

/**
 * The usual master for these sounds: the lows made wide, a long early digital hall, nothing under 22 Hz, a
 * soft clip that leaves the highest peak 1 dB under full scale, and the last second faded out.
 *   curve  optional, [[seconds, height 0..1], ...]: a drawing of how the piece should rise and fall. The
 *          brightness, the nearness (less hall at the top) and the loudness all follow it.
 *   range  dB between the drawing's floor and its top
 *   trim   optional, [[seconds, dB], ...]: a level change over time made after the loudness is set and
 *          before the soft clip (see the `ride` effect)
 * Every step is on the whole mix, so the track names are not used. A sound that should stay out of the hall
 * (the lowest sine, as mixers keep the bass dry) needs a mix of its own with the hall on the other tracks.
 */
export function chain(trackNames, { curve = null, range = 24, trim = null, seconds = curve ? 5 : 5.5 } = {}) {
  if (!curve) {
    return {
      effects: {},
      master: [
        wideLows({ under: 150 }),
        digitalHall({ seconds, mix: 0.55, turn: 0 }),
        eq([{ highpass: 22 }]),
        softClip(),
        fadeOut({ seconds: 1 }),
      ],
    };
  }
  // far at the floor of the drawing (70 % hall), near at its top (40 %)
  const far = curve.map(([t, h]) => [t, 0.7 - 0.3 * h]);
  return {
    effects: {},
    master: [
      wideLows({ under: 150 }),
      shapeTone({ curve }),
      hall({
        seconds,
        wet: far.map(([t, m]) => [t, 1.6 * m]),
        dry: far.map(([t, m]) => [t, 1 - m]),
        before: 0.03,
        dark: 7000,
        slope: 2,
        lows: 250,
      }),
      eq([{ highpass: 22 }]),
      shapeLevel({ curve, range }),
      ...(trim ? [ride({ points: trim })] : []),
      softClip({ measure: false }),
      fadeOut({ seconds: 1 }),
    ],
  };
}
