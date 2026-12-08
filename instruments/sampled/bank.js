// Finds and loads the recordings of a sound, ready to be played.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWav } from '../../core/wav.js';
import { readFlac } from './flac.js';
import { butter, sosfiltfilt, resample } from '../../core/dsp.js';
import { LIBRARIES, SOUNDS } from './sounds.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Where the recordings live: $FZ_SAMPLES, or samples/ at the top of the repository (never committed). */
export const samplesDir = () => process.env.FZ_SAMPLES || path.join(here, '..', '..', 'samples');

// Every recording of every library, with its exact pitch (MIDI number with its cents) measured from the
// recording itself: { library: { file: pitch } }. File names say which note it is, but not how many cents
// sharp or flat the player was; and two notes a few cents apart beat against each other. Recordings with
// no pitch to speak of (drums, single hits) are listed with null. `fz samples measure` writes the numbers.
export const pitchFile = path.join(here, 'pitch.json');
const PITCH = JSON.parse(fs.readFileSync(pitchFile, 'utf8'));

/** Does a recording (its path inside the library) belong to a sound? */
function belongs(spec, file) {
  const folder = path.posix.dirname(file);
  const inFolder = spec.folder instanceof RegExp ? spec.folder.test(folder) : folder === spec.folder;
  return inFolder && spec.files.test(path.posix.basename(file));
}

/**
 * The recordings a sound is made of:
 * [{ file (path inside the library), name (file name without its ending), midi (exact pitch, or null),
 *    path (on this machine), library }]
 */
export function recordingsOf(sound) {
  const spec = SOUNDS[sound];
  if (!spec) throw new Error(`unknown sound "${sound}". Run "fz samples" for the list.`);
  if (!LIBRARIES[spec.library])
    throw new Error(`sound "${sound}" names an unknown library "${spec.library}"`);
  return Object.entries(PITCH[spec.library] || {})
    .filter(([file]) => belongs(spec, file))
    .map(([file, midi]) => ({
      file,
      name: path.posix.basename(file).replace(/\.[a-z]+$/, ''),
      midi,
      path: path.join(samplesDir(), spec.library, ...file.split('/')),
      library: spec.library,
    }));
}

/** Read a recording from disk, WAV or FLAC: { channels: [left, right], rate }. */
export const readAudio = (file) => (/\.flac$/i.test(file) ? readFlac(file) : readWav(file));

/** A recording at the song's rate, as it is on disk otherwise: [left, right]. */
export function readAtRate(file, rate) {
  const audio = readAudio(file);
  return audio.channels.map((ch) => resample(ch, audio.rate, rate));
}

/** Level over time of a stereo recording: the square root of its power smoothed below `hz`. */
export function envelope([L, R], rate, hz) {
  const power = new Float64Array(L.length);
  for (let i = 0; i < L.length; i++) power[i] = (L[i] * L[i] + R[i] * R[i]) / 2;
  return sosfiltfilt(butter(2, hz, 'low', rate), power).map((p) => Math.sqrt(Math.max(0, p)));
}

export function rmsOf([L, R], from, to) {
  let e = 0;
  to = Math.min(to, L.length);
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
  let x = readAtRate(recording.path, rate);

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

const lengths = new Map();

/** How long a recording is, in seconds, read from the start of the file without decoding it. */
export function secondsOf(file) {
  if (lengths.has(file)) return lengths.get(file);
  const head = Buffer.alloc(4096);
  const fd = fs.openSync(file, 'r');
  const got = fs.readSync(fd, head, 0, head.length, 0);
  fs.closeSync(fd);
  let seconds = null;
  if (head.toString('latin1', 0, 4) === 'fLaC') {
    // the stream information block comes first: 20 bits of rate, then 36 bits of sample count at byte 21
    const rate = head.readUIntBE(18, 3) >> 4;
    const samples = (head[21] & 0x0f) * 2 ** 32 + head.readUInt32BE(22);
    if (samples) seconds = samples / rate;
  } else if (head.toString('latin1', 0, 4) === 'RIFF') {
    let bytesPerSecond = 0;
    for (let p = 12; p + 8 <= got;) {
      const id = head.toString('latin1', p, p + 4);
      const size = head.readUInt32LE(p + 4);
      if (id === 'fmt ') bytesPerSecond = head.readUInt32LE(p + 16);
      if (id === 'data' && bytesPerSecond) seconds = size / bytesPerSecond;
      p += 8 + size + (size & 1);
    }
  }
  if (seconds === null) {
    const audio = readAudio(file); // an unusual file: decode it to know
    seconds = audio.channels[0].length / audio.rate;
  }
  lengths.set(file, seconds);
  return seconds;
}
