// Plays single recordings as they are: one hit of a drum or a piece of metal, one note of the finger bass.
// Nothing is narrowed or filtered here: a hit keeps its own stereo image and its own tone.
import { rmsOf, readAtRate } from './bank.js';

/** Where the sound starts in a recording: 1 ms before it first passes 5% of its loudest sample. */
export function soundStart([L, R], rate) {
  let top = 0;
  for (let i = 0; i < L.length; i++) top = Math.max(top, Math.abs(L[i]), Math.abs(R[i]));
  let first = 0;
  while (first < L.length && !(Math.max(Math.abs(L[first]), Math.abs(R[first])) > top * 0.05)) first++;
  if (first === L.length) first = 0;
  return Math.max(0, first - Math.floor(0.001 * rate));
}

/** Re-pitch by playing faster or slower, as a tape does: higher is also shorter. */
export function varispeed(stereo, semitones) {
  if (!semitones) return stereo;
  const ratio = 2 ** (semitones / 12);
  const n = Math.ceil((stereo[0].length - 1) / ratio);
  return stereo.map((x) => {
    const y = new Float32Array(Math.max(0, n));
    for (let k = 0; k < n; k++) {
      const pos = k * ratio;
      const i = Math.floor(pos);
      y[k] = x[i] + (x[i + 1] - x[i]) * (pos - i);
    }
    return y;
  });
}

const cache = new Map();

/**
 * One recording ready to be played as a hit: at the song's rate, cut to where its sound starts, and brought
 * to a common level (0.1 rms over its first quarter second). Returns [L, R].
 */
export function loadHit(recording, rate) {
  const key = `${recording.path}@${rate}`;
  if (cache.has(key)) return cache.get(key);
  let x = readAtRate(recording.path, rate);
  const start = soundStart(x, rate);
  x = x.map((ch) => ch.subarray(start));
  const gain = 0.1 / (rmsOf(x, 0, Math.floor(0.25 * rate)) + 1e-9);
  const hit = x.map((ch) => ch.map((v) => v * gain));
  cache.set(key, hit);
  return hit;
}

/** Fade a signal out from `held` seconds on, over `release` seconds, and stop it there. Returns [L, R]. */
export function letGo(stereo, held, release, rate) {
  const n = Math.floor((held + release) * rate);
  return stereo.map((x) => {
    const y = new Float32Array(n);
    for (let i = 0; i < n && i < x.length; i++) {
      const after = i / rate - held;
      y[i] = after > 0 ? x[i] * Math.cos((Math.PI / 2) * Math.min(1, after / release)) ** 2 : x[i];
    }
    return y;
  });
}

/**
 * One note of the finger bass. It is recorded on the twelve notes from E1 to D#2: a note in that octave
 * plays its own recording, any other note is re-pitched from the nearest end of it.
 *   recordings  the sound's recordings (each with its exact pitch in .midi)
 *   midi        the pitch wanted            held  seconds until the string is stopped
 *   v           how hard it is plucked, 0..1 (it only scales the level, from 0.35 to 1)
 *   release     seconds the note takes to stop once let go
 */
export function playBass(recordings, midi, held, v, { rate, release = 0.03 }) {
  const lowest = Math.min(...recordings.map((r) => Math.round(r.midi)));
  const highest = Math.max(...recordings.map((r) => Math.round(r.midi)));
  const wanted = Math.min(highest, Math.max(lowest, Math.round(midi)));
  const from = recordings.find((r) => Math.round(r.midi) === wanted);
  if (!from) throw new Error(`finger bass: no recording of note ${wanted}`);
  const note = letGo(varispeed(loadHit(from, rate), midi - from.midi), held, release, rate);
  const level = 0.35 + 0.65 * v;
  return { stereo: note.map((x) => x.map((s) => s * level)), from };
}

/**
 * A bass note whose pitch moves from `midi` to `to` over `seconds`, slowly at first and then faster, the
 * way a string goes slack (or is tightened), fading out as it goes. Returns { stereo, from }.
 */
export function slideBass(recordings, midi, to, seconds, v, { rate }) {
  const { stereo, from } = playBass(recordings, midi, seconds * 2.2, v, { rate });
  const n = Math.floor(seconds * rate);
  const positions = new Float64Array(n);
  let position = 0;
  for (let i = 0; i < n; i++) {
    const x = n > 1 ? i / (n - 1) : 0;
    position += 2 ** (((to - midi) * x ** 1.5) / 12);
    positions[i] = Math.min(position, stereo[0].length - 2);
  }
  return {
    from,
    stereo: stereo.map((y) => {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = n > 1 ? i / (n - 1) : 0;
        const level = x < 0.7 ? 1 - (0.4 * x) / 0.7 : (0.6 * (1 - x)) / 0.3;
        const k = Math.floor(positions[i]);
        out[i] = (y[k] + (y[k + 1] - y[k]) * (positions[i] - k)) * level;
      }
      return out;
    }),
  };
}
