// A sound that is part recording and part formula.
//
// The recording: the first 60 ms of a finger plucking an electric bass string, taken from recordings of a
// real bass. The formula: a string loop (a delay line with a filter in it, the Karplus-Strong method) that
// the pluck is fed into, plus a sine wave under it. So the start of every note is a real finger, and the
// ringing after it is computed. It is not a model of the instrument (not physics), and it is not a
// recording of the note either.
//
// How the pluck is taken out of a recording: the recorded note is run backwards through the same string
// loop (the loop's inverse filter). That removes the ringing string and leaves what is not the string: the
// finger and the pickup in the first instant. (J. O. Smith and others call this commuted synthesis:
// https://ccrma.stanford.edu/realsimple/vguitar/Computing_Excitation_Signal.html)
import { resamplePoly } from '../../core/dsp.js';
import { frequency } from '../../core/pitch.js';
import { readAtRate } from './bank.js';

/**
 * The string loop for a note at f Hz. One trip round the loop takes one period of the note. In the loop:
 * a filter that takes a little off the high overtones each trip (s: how much) and a small all-pass filter
 * that makes up the fraction of a sample the delay cannot (so the note is in tune). The loop's gain is set
 * so that the fundamental fades by 60 dB in t60 seconds.
 * Returns { N (whole samples of delay), allpass, back: [gain on N, N+1, N+2 samples ago] }.
 */
export function stringLoop(f, t60, rate, s = 0.3) {
  const period = rate / f;
  const N = Math.floor(period - s - 0.5);
  const fraction = period - N - s;
  const allpass = (1 - fraction) / (1 + fraction);
  const w = (2 * Math.PI * f) / rate;
  const filterLevel = Math.hypot(1 - s + s * Math.cos(w), s * Math.sin(w));
  const g = Math.min(0.99995, 10 ** (-3 / (t60 * f)) / filterLevel);
  return { N, allpass, back: [g * (1 - s) * allpass, g * (1 - s + s * allpass), g * s] };
}

/** Feed a signal into the string loop and let it ring for n samples. Anything steady (0 Hz) is removed. */
export function ringString(excitation, f, n, t60, rate, s = 0.3) {
  const { N, allpass, back } = stringLoop(f, t60, rate, s);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = i < excitation.length ? excitation[i] : 0;
    const before = i > 0 && i - 1 < excitation.length ? excitation[i - 1] : 0;
    let v = x + allpass * before - (i > 0 ? allpass * y[i - 1] : 0);
    if (i >= N) v += back[0] * y[i - N];
    if (i >= N + 1) v += back[1] * y[i - N - 1];
    if (i >= N + 2) v += back[2] * y[i - N - 2];
    y[i] = v;
  }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = y[i] - (i > 0 ? y[i - 1] : 0) + 0.995 * (i > 0 ? out[i - 1] : 0);
  return out;
}

/** The frequency of the strongest line of a signal between two frequencies, looked for every 1/32 Hz. */
function strongestLine(x, rate, from, to) {
  let best = from,
    bestPower = -1;
  for (let k = Math.floor(from * 32) + 1; k / 32 < to; k++) {
    // the power at one frequency (the Goertzel method)
    const turn = 2 * Math.cos((2 * Math.PI * (k / 32)) / rate);
    let s1 = 0,
      s2 = 0;
    for (let i = 0; i < x.length; i++) {
      const s0 = x[i] + turn * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const power = s1 * s1 + s2 * s2 - turn * s1 * s2;
    if (power > bestPower) {
      bestPower = power;
      best = k / 32;
    }
  }
  return best;
}

const cache = new Map();

/** The plucks taken from the recordings: [{ f (the recording's own frequency), pluck (60 ms, peak 1) }] */
export function plucks(recordings, rate) {
  const key = `${recordings.map((r) => r.path).join('|')}@${rate}`;
  if (cache.has(key)) return cache.get(key);
  const found = recordings.map((r) => {
    const [L, R] = readAtRate(r.path, rate);
    let x = Float64Array.from(L, (v, i) => (v + R[i]) / 2);
    const top = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    const start = Math.max(0, x.findIndex((v) => Math.abs(v) > 0.05 * top) - Math.floor(0.002 * rate));
    x = x.subarray(start);
    // the recording's own pitch: the strongest line within 5% of its note, in one second of its ring
    const from = Math.floor(0.3 * rate);
    const second = new Float64Array(rate);
    for (let i = 0; i < rate && from + i < x.length; i++)
      second[i] = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (rate - 1)));
    const named = frequency(Math.round(r.midi));
    const f = strongestLine(second, rate, named * 0.95, named * 1.05);
    // the string loop run backwards over the recording: what is left is the pluck
    const { N, allpass, back } = stringLoop(f, 8.0, rate);
    const n = Math.floor(0.06 * rate);
    const pluck = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let v = x[i] + (i > 0 ? allpass * x[i - 1] : 0);
      if (i >= N) v -= back[0] * x[i - N];
      if (i >= N + 1) v -= back[1] * x[i - N - 1];
      if (i >= N + 2) v -= back[2] * x[i - N - 2];
      pluck[i] = v - (i > 0 ? allpass * pluck[i - 1] : 0);
    }
    const half = Math.floor(n / 2); // faded out over its second half
    for (let i = half; i < n; i++) pluck[i] *= Math.cos(((Math.PI / 2) * (i - half)) / (n - half - 1)) ** 2;
    const loudest = pluck.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    return { f, pluck: pluck.map((v) => v / loudest), file: r.file };
  });
  cache.set(key, found);
  return found;
}

/**
 * One note: a recorded pluck re-pitched to f Hz, fed into the string loop, with a sine wave at f under it.
 *   which    -1..1: below 0.3 the pluck comes from the recording nearest in pitch, otherwise from the second
 *            nearest (so repeated notes do not all start the same way)
 *   held     seconds until the string is stopped (it then fades in a few hundredths of a second)
 *   sustain  seconds the string takes to fade by 60 dB if it is not stopped
 *   hum      seconds the sine wave under the note lasts
 * Returns { signal (mono, held + 1.5 s), from (the recording the pluck came from) }.
 */
export function pluckedString(recordings, f, held, { rate, which = 0, sustain = 5.0, hum = 1.6 }) {
  const [nearest, second] = [...plucks(recordings, rate)].sort(
    (a, b) => Math.abs(Math.log(f / a.f)) - Math.abs(Math.log(f / b.f)),
  );
  const source = which < 0.3 ? nearest : second;
  // played faster or slower so that the pluck fits the note
  const pluck = resamplePoly(source.pluck, 1000, Math.round((1000 * f) / source.f));
  const n = Math.floor((held + 1.5) * rate);
  const loudest = pluck.reduce((a, v) => Math.max(a, Math.abs(v)), 0) + 1e-9;
  const string = ringString(
    pluck.subarray(0, n).map((v) => v / loudest),
    f,
    n,
    sustain,
    rate,
  );
  const top = string.reduce((a, v) => Math.max(a, Math.abs(v)), 0) + 1e-9;
  const signal = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const sine = 0.25 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / hum) * Math.min(t / 0.006, 1);
    const stop = t < held ? 1 : Math.exp(-(t - held) / 0.05);
    signal[i] = (string[i] / top + sine) * stop * 0.5 * 0.56;
  }
  return { signal, from: source.file };
}
