// Plays one note from one recording.
import { butter, sosfiltfilt } from '../../core/dsp.js';
import { envelope } from './bank.js';
import { frequency } from '../../core/pitch.js';

const CROSSFADE = 0.08; // seconds

/**
 * Make a sustained recording at least `length` samples long by playing its steady middle on: backwards,
 * then forwards again, and so on, crossfaded at each turn. Turning around (rather than jumping back to
 * the start of the middle) means the level never jumps at a join, so nothing pulses.
 */
function holdLonger(x, [from, to], length, rate) {
  const fade = Math.floor(CROSSFADE * rate);
  const middle = to - from;
  const step = middle - fade; // what each repeat adds
  const repeats = Math.max(0, Math.ceil((length + fade - to) / step));
  const out = new Float64Array(to + repeats * step);
  out.set(x.subarray(0, to));
  let end = to;
  for (let k = 0; k < repeats; k++) {
    const backwards = k % 2 === 0;
    const piece = (i) => (backwards ? x[to - 1 - i] : x[from + i]);
    for (let i = 0; i < fade; i++) {
      const w = Math.sin(((Math.PI / 2) * i) / (fade - 1));
      const j = end - fade + i;
      out[j] = out[j] * Math.sin(((Math.PI / 2) * (fade - 1 - i)) / (fade - 1)) + piece(i) * w;
    }
    for (let i = fade; i < middle; i++) out[end - fade + i] = piece(i);
    end += step;
  }
  return out;
}

/**
 * Make a note that rings (plucked, struck) die away evenly over a chosen time. Some recordings of an
 * instrument ring for ten seconds and others stop after two; with this every note fades the same way.
 * Up to 0.8 s the recording is untouched. From there on it is the recording's own sound between 0.3 s and
 * 1 s, brought to one level, played on and back again (crossfaded at each turn), fading by 60 dB every
 * `t60` seconds. At 0.8 s the two are the same sample, so there is no seam.
 * source: [L, R]; seconds: how much sound is needed. Returns [L, R].
 */
export function keepRinging(source, t60, seconds, rate) {
  const a = Math.floor(0.3 * rate),
    b = Math.floor(1.0 * rate),
    j = Math.floor(0.8 * rate);
  if (source[0].length < b) return source;
  const level = envelope(source, rate, 8).map((v) => Math.max(v, 1e-6));
  const fade = Math.floor(CROSSFADE * rate);
  const n = Math.floor(seconds * rate) + rate;
  const piece = b - a;
  return source.map((x) => {
    const flat = new Float64Array(piece);
    for (let i = 0; i < piece; i++) flat[i] = x[a + i] / level[a + i];
    // the body starts where the untouched recording stops, then turns around at each end
    let body = flat.subarray(j - a);
    let backwards = true;
    while (body.length < n) {
      const joined = new Float64Array(body.length + piece - fade);
      joined.set(body);
      const start = body.length - fade;
      for (let i = 0; i < piece; i++) {
        const v = backwards ? flat[piece - 1 - i] : flat[i];
        if (i < fade) {
          const w = Math.sin(((Math.PI / 2) * i) / (fade - 1));
          const down = Math.sin(((Math.PI / 2) * (fade - 1 - i)) / (fade - 1));
          joined[start + i] = joined[start + i] * down + v * w;
        } else joined[start + i] = v;
      }
      body = joined;
      backwards = !backwards;
    }
    const out = new Float64Array(j + n);
    out.set(x.subarray(0, j));
    for (let i = 0; i < n; i++) out[j + i] = body[i] * level[j] * 10 ** ((-3 * (i / rate)) / t60);
    return out;
  });
}

/**
 * A slide into a note, as a finger moving along a string from the note before: the pitch starts `semitones`
 * away and glides into the note over `seconds` (one smooth curve), and the note is not struck again (its
 * start fades in over 25 ms).
 */
export function slideInto(stereo, semitones, seconds, rate) {
  const n = stereo[0].length;
  const positions = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    let u = Math.min(1, i / rate / seconds);
    u = u * u * (3 - 2 * u);
    positions[i] = positions[i - 1] + 2 ** ((semitones * (1 - u)) / 12);
  }
  return stereo.map((x) => {
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.floor(positions[i]);
      if (positions[i] > n - 1) break;
      const next = k + 1 < n ? x[k + 1] : x[k];
      y[i] = (x[k] + (next - x[k]) * (positions[i] - k)) * Math.min(1, i / rate / 0.025);
    }
    return y;
  });
}

/**
 * One note, stereo [L, R], lasting held + release seconds.
 *   recording  from loadRecording(): the nearest recorded note
 *   midi       the pitch wanted. The recording is re-pitched by playing it faster or slower.
 *   held       seconds until the note is let go
 *   release    seconds the note takes to fade once let go
 *   attack     seconds to fade in from nothing (0 = the player's own start)
 *   skipStart  seconds of the recording to skip at its start (past the player's own start of the note)
 *   sustain    for a sound that rings: seconds for the ring to fade by 60 dB (see keepRinging). 0 = as recorded
 *   width      stereo width of the recording (0 = mono, 1 = as recorded). Narrow by default: each recording's
 *              microphone image is a little different, and at full width the image wanders from note to note.
 */
export function playNote(
  recording,
  midi,
  held,
  { rate, release = 0.9, attack = 0, width = 0.3, skipStart = 0, sustain = 0 },
) {
  const ratio = 2 ** ((midi - recording.midi) / 12);
  const seconds = held + release;
  const n = Math.floor(seconds * rate);
  let source = [recording.L, recording.R];
  let middle = recording.middle;
  if (skipStart) {
    const skipped = Math.floor(skipStart * rate);
    source = source.map((x) => x.subarray(skipped));
    if (middle) middle = [Math.max(0, middle[0] - skipped), Math.max(1, middle[1] - skipped)];
  }
  const needed = seconds * ratio * rate;
  if (!middle && sustain) source = keepRinging(source, sustain, seconds * ratio, rate);
  if (middle && needed > source[0].length - 0.2 * rate) {
    source = source.map((x) => holdLonger(x, middle, needed, rate));
  }
  // A sound that rings is not held: past the end of its recording there is silence.

  const cutoff = butter(2, 0.6 * frequency(midi), 'high', rate);
  const out = source.map((x) => {
    const y = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const pos = k * ratio;
      const i = Math.floor(pos);
      if (i >= x.length) break;
      const next = i + 1 < x.length ? x[i + 1] : 0;
      y[k] = x[i] + (next - x[i]) * (pos - i);
    }
    for (let k = 0; k < n; k++) {
      const t = k / rate;
      let gain = 1;
      if (t > held) gain = Math.cos((Math.PI / 2) * Math.min(1, (t - held) / release)) ** 2;
      if (attack) gain *= Math.sin((Math.PI / 2) * Math.min(1, t / attack)) ** 2;
      y[k] *= gain;
    }
    // Nothing below the note itself: soft recordings carry room rumble, raised with them by the level matching.
    return sosfiltfilt(cutoff, y);
  });

  const L = new Float32Array(n),
    R = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const mid = (out[0][k] + out[1][k]) / 2,
      side = ((out[0][k] - out[1][k]) / 2) * width;
    L[k] = mid + side;
    R[k] = mid - side;
  }
  return [L, R];
}
