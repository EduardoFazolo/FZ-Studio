// Compare: measure a render next to a reference recording before anyone listens to it.
//
//   fz compare <render.wav> <reference.wav> [more renders.wav ...]
//
// For each file it measures
//   bands     where the weight of the sound sits: the level of six bands (80 Hz to 8 kHz) against the
//             100-1000 Hz band, dB
//   centroid  the average brightness: the frequency the spectrum balances on, Hz
//   range     how far apart soft and loud are: the level of half-second pieces, 95th percentile minus 10th, dB
//   swing     how much the left-right balance moves from one tenth of a second to the next (90th percentile), dB
//   throb     how much the loudness pulses 0.5 to 4 times a second, dB
// and it flags a render that is, next to the reference,
//   TOO BRIGHT     more than 3 dB above it somewhere from 500 Hz up, or a centroid 20% higher
//   BOOMY          more than 4 dB above it from 80 to 200 Hz
//   THIN           more than 4 dB under it from 200 to 500 Hz
//   MOVING STEREO  a balance that swings more than the reference's (or more than 3 dB)
//   THROB          a loudness that pulses more than 0.5 dB more than the reference's
import path from 'node:path';
import { readWav } from '../core/wav.js';
import { welch, bandPower, percentile, butter, sosfiltfilt } from '../core/dsp.js';

export const BANDS = [
  [80, 200],
  [200, 500],
  [500, 1000],
  [1000, 2000],
  [2000, 4000],
  [4000, 8000],
];

/** the average level (rms) of x[from..to) */
const levelOf = (x, from, to) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (to - from));
};
const levelDb = (x, from, to, floor) => 20 * Math.log10(levelOf(x, from, to) + floor);

/** the average of the `size` values around each one (the ends count what is there as zero beyond them) */
function smooth(x, size) {
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let sum = 0;
    for (let j = Math.max(0, i - size / 2); j < Math.min(x.length, i + size / 2); j++) sum += x[j];
    out[i] = sum / size;
  }
  return out;
}

/** The measurements of one file: { bands, centroid, range, swing, throb }. */
export function measure(file) {
  const {
    channels: [L, R],
    rate,
  } = readWav(file);
  const n = L.length;
  if (n < 3 * rate) throw new Error(`${file}: too short to measure (it needs at least 3 seconds)`);
  const mono = new Float64Array(n);
  for (let i = 0; i < n; i++) mono[i] = (L[i] + R[i]) / 2;

  const spectrum = welch(mono, rate, 8192);
  const middle = bandPower(spectrum, 100, 1000);
  const bands = BANDS.map(([a, b]) => 10 * Math.log10(bandPower(spectrum, a, b) / middle + 1e-20));
  let weighted = 0,
    total = 0;
  for (let k = 0; k < spectrum.power.length; k++) {
    // every frequency but the lowest and the highest stands for two (its mirror image above half the rate)
    const p = spectrum.power[k] * (k === 0 || k === spectrum.power.length - 1 ? 1 : 2);
    weighted += k * spectrum.df * p;
    total += p;
  }

  let w = Math.floor(0.5 * rate);
  const pieces = [];
  for (let i = 0; i < n - w; i += w) pieces.push(levelDb(mono, i, i + w, 1e-12));
  const range = percentile(pieces, 95) - percentile(pieces, 10);

  // the balance between left and right every tenth of a second, where the sound is not near silence
  w = Math.floor(0.1 * rate);
  let count = Math.floor(n / w);
  const left = new Float64Array(count);
  const right = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    left[k] = levelOf(L, k * w, (k + 1) * w) + 1e-9;
    right[k] = levelOf(R, k * w, (k + 1) * w) + 1e-9;
  }
  const both = left.map((v, k) => v + right[k]);
  const quiet = percentile(both, 30);
  const balance = [];
  for (let k = 0; k < count; k++) if (both[k] > quiet) balance.push(20 * Math.log10(left[k] / right[k]));
  const steps = balance.slice(1).map((v, k) => Math.abs(v - balance[k]));
  const swing = steps.length ? percentile(steps, 90) : 0;

  // the loudness twenty times a second, and how much of its movement is 0.5 to 4 times a second
  w = Math.floor(0.05 * rate);
  count = Math.floor(n / w);
  const loudness = new Float64Array(count);
  for (let k = 0; k < count; k++) loudness[k] = levelDb(mono, k * w, (k + 1) * w, 1e-9);
  const around = smooth(loudness, 40);
  const floor = percentile(around, 30);
  const pulse = sosfiltfilt(butter(2, [0.5, 4], 'band', 20), loudness);
  const kept = [];
  for (let k = 0; k < count; k++) if (around[k] > floor) kept.push(pulse[k]);
  const mean = kept.reduce((a, v) => a + v, 0) / kept.length;
  const throb = Math.sqrt(kept.reduce((a, v) => a + (v - mean) ** 2, 0) / kept.length);

  return { bands, centroid: weighted / total, range, swing, throb };
}

/** What would feel wrong in `x` next to `ref` (two results of measure()): [{ name, text }]. */
export function flagsOf(x, ref) {
  const flags = [];
  const high = Math.max(...[2, 3, 4, 5].map((i) => x.bands[i] - ref.bands[i]));
  if (high > 3 || x.centroid > 1.2 * ref.centroid)
    flags.push({
      name: 'TOO BRIGHT',
      text: `+${high.toFixed(1)} dB above 500 Hz, centroid ${x.centroid.toFixed(0)} vs ${ref.centroid.toFixed(0)}`,
    });
  const low = x.bands[0] - ref.bands[0];
  if (low > 4) flags.push({ name: 'BOOMY', text: `+${low.toFixed(1)} dB at 80-200 Hz` });
  const warm = x.bands[1] - ref.bands[1];
  if (-warm > 4) flags.push({ name: 'THIN', text: `200-500 Hz is ${warm.toFixed(1)} dB` });
  if (x.swing > Math.min(3, ref.swing))
    flags.push({
      name: 'MOVING STEREO',
      text: `the balance swings ${x.swing.toFixed(1)} dB in 0.1 s, the reference ${ref.swing.toFixed(1)}; at most 3`,
    });
  if (x.throb > ref.throb + 0.5)
    flags.push({
      name: 'THROB',
      text: `the loudness pulses ${x.throb.toFixed(1)} dB, the reference ${ref.throb.toFixed(1)}`,
    });
  return flags;
}

/**
 * Measure the renders and the reference.
 * Returns { reference: { file, ...measurements }, renders: [{ file, ...measurements, flags }] }.
 */
export function compare(renders, reference) {
  const ref = measure(reference);
  return {
    reference: { file: reference, ...ref },
    renders: renders.map((file) => {
      const x = measure(file);
      return { file, ...x, flags: flagsOf(x, ref) };
    }),
  };
}

/** The command: fz compare <render.wav> <reference.wav> [more renders.wav ...]. Returns the exit code. */
export function runCompare(files, print = console.log) {
  if (files.length < 2)
    throw new Error('usage: fz compare <render.wav> <reference.wav> [more renders.wav ...]');
  const result = compare([files[0], ...files.slice(2)], files[1]);
  const row = (name, x) =>
    `${name.slice(0, 28).padEnd(28)} ` +
    x.bands.map((v) => v.toFixed(1).padStart(7)).join('  ') +
    `   ${x.centroid.toFixed(0).padStart(7)}  ${x.range.toFixed(1).padStart(6)} dB  ${x.swing.toFixed(1).padStart(4)}  ${x.throb.toFixed(1).padStart(5)}`;
  print(
    `${''.padEnd(28)} ${BANDS.map(([a, b]) => `${a}-${b}`).join('  ')}   centroid  soft-loud  swing  throb dB`,
  );
  print(row(`REFERENCE ${path.basename(result.reference.file)}`, result.reference));
  for (const x of result.renders) {
    print(row(path.basename(x.file), x));
    print(
      `   ${x.flags.length ? x.flags.map((f) => `${f.name} (${f.text})`).join('; ') : 'ok: balanced next to the reference'}`,
    );
  }
  return 0;
}
