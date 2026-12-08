// Plays one note from one recording.
import { butter, sosfiltfilt } from '../../core/dsp.js';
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
 * One note, stereo [L, R], lasting held + release seconds.
 *   recording  from loadRecording(): the nearest recorded note
 *   midi       the pitch wanted. The recording is re-pitched by playing it faster or slower.
 *   held       seconds until the note is let go
 *   release    seconds the note takes to fade once let go
 *   attack     seconds to fade in from nothing (0 = the player's own start)
 *   width      stereo width of the recording (0 = mono, 1 = as recorded). Narrow by default: each recording's
 *              microphone image is a little different, and at full width the image wanders from note to note.
 */
export function playNote(recording, midi, held, { rate, release = 0.9, attack = 0, width = 0.3 }) {
  const ratio = 2 ** ((midi - recording.midi) / 12);
  const seconds = held + release;
  const n = Math.floor(seconds * rate);
  let source = [recording.L, recording.R];
  const needed = seconds * ratio * rate;
  if (recording.middle && needed > source[0].length - 0.2 * rate) {
    source = source.map((x) => holdLonger(x, recording.middle, needed, rate));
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
