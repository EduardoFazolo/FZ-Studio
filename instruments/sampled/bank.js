// Finds and loads the recordings of a sound, ready to be played.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav } from '../../core/wav.js';
import { butter, sosfiltfilt, resample } from '../../core/dsp.js';
import { BANK, SOUNDS } from './sounds.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Where the recordings live: $FZ_SAMPLES, or samples/ at the top of the repository (never committed). */
export const samplesDir = () => process.env.FZ_SAMPLES || path.join(here, '..', '..', 'samples');

// The exact pitch of every recording (MIDI number with its cents), measured from the recordings themselves.
// File names say which note it is, but not how many cents sharp or flat the player was; and two notes a few
// cents apart beat against each other.
const PITCH = JSON.parse(fs.readFileSync(path.join(here, 'pitch.json'), 'utf8'));

/** The recordings a sound is made of: [{ file (path inside the bank), midi (exact pitch), path (on this machine) }] */
export function recordingsOf(sound) {
  const spec = SOUNDS[sound];
  if (!spec) throw new Error(`unknown sound "${sound}". Run "fz samples" for the list.`);
  return Object.entries(PITCH)
    .filter(
      ([file]) => path.posix.dirname(file) === spec.folder && spec.files.test(path.posix.basename(file)),
    )
    .map(([file, midi]) => ({ file, midi, path: path.join(samplesDir(), BANK.id, ...file.split('/')) }));
}

/** Level over time of a stereo recording: the square root of its power smoothed below `hz`. */
function envelope([L, R], rate, hz) {
  const power = new Float64Array(L.length);
  for (let i = 0; i < L.length; i++) power[i] = (L[i] * L[i] + R[i] * R[i]) / 2;
  return sosfiltfilt(butter(2, hz, 'low', rate), power).map((p) => Math.sqrt(Math.max(0, p)));
}

function rmsOf([L, R], from, to) {
  let e = 0;
  for (let i = from; i < to; i++) e += L[i] * L[i] + R[i] * R[i];
  return Math.sqrt(e / (2 * Math.max(1, to - from)));
}

const cache = new Map();

/**
 * Load one recording at the song's rate, trimmed to 20 ms before the note starts and brought to a common
 * level, so every note of a sound is as loud as the next.
 * Returns { midi, L, R, middle }. middle is [from, to] in samples: the steady part of a sustained note (after
 * the start has settled, before it fades), which is what gets repeated when a note is held longer than the
 * recording. For a sound that rings (struck, plucked, short) middle is null.
 */
export function loadRecording(recording, sound, rate) {
  const key = `${recording.path}@${rate}@${sound}`;
  if (cache.has(key)) return cache.get(key);
  const wav = readWav(recording.path);
  let x = wav.channels.map((ch) => resample(ch, wav.rate, rate));

  let level = envelope(x, rate, 20);
  const top = level.reduce((a, v) => Math.max(a, v), 0);
  const start = Math.max(0, level.findIndex((v) => v > top * 0.03) - Math.floor(0.02 * rate));
  x = x.map((ch) => ch.subarray(start));
  level = level.subarray(start);
  const n = x[0].length;

  let middle = null;
  let reference; // the part whose level is brought to 0.1 rms
  if (SOUNDS[sound].rings) {
    reference = [0, Math.min(n, Math.floor(0.5 * rate))]; // the first half second
  } else {
    let first = 0,
      last = n - 1;
    while (first < n && !(level[first] > top * 0.2)) first++;
    while (last > 0 && !(level[last] > top * 0.2)) last--;
    const from = Math.floor(first + 0.6 * rate);
    const to = Math.floor(last - 0.5 * rate);
    reference = [from, to];
    middle = [from, Math.min(n, Math.max(from + rate, to))];
    if (to <= from || middle[1] - middle[0] < 0.5 * rate) {
      throw new Error(`${recording.file} is too short to hold as a sustained note`);
    }
  }
  const gain = 0.1 / (rmsOf(x, ...reference) + 1e-9);
  const loaded = { midi: recording.midi, L: x[0].map((v) => v * gain), R: x[1].map((v) => v * gain), middle };
  cache.set(key, loaded);
  return loaded;
}
