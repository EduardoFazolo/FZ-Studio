// Slide: from a moment on, the track's pitch falls (or rises) and the sound fades out, the way a string
// goes slack. The track is read faster or slower over the length of the slide, so it works on any saved
// track: put it on a track whose note is still sounding at that moment.
import { turnsOf } from './turns.js';

/**
 *   at         seconds from the start of the mix at which the slide begins
 *   seconds    how long the slide takes
 *   semitones  where the pitch ends up, against where it started (-12: an octave down)
 *   curve      1 = the pitch moves evenly; above 1 it starts slowly and falls away at the end
 *   rest       seconds of silence on the track after the slide (the rest of the note that was slid)
 */
export function slide({ at, seconds = 1, semitones = -12, curve = 1.5, rest = 1.2 * seconds } = {}) {
  if (typeof at !== 'number') throw new Error('slide needs `at`: the second at which it begins');
  return {
    name: 'slide',
    params: { at, seconds, semitones, curve, rest },
    apply(stereo, rate, context) {
      const { one, starts } = turnsOf(stereo[0].length, context);
      const n = Math.floor(seconds * rate);
      const quiet = Math.floor(rest * rate);
      return stereo.map((x) => {
        const y = Float32Array.from(x);
        for (const turn of starts) {
          const from = turn + Math.floor(at * rate);
          const last = Math.min(x.length, turn + one) - 2; // the furthest sample that may be read
          let position = 0;
          for (let i = 0; i < n && from + i < x.length; i++) {
            const part = n > 1 ? i / (n - 1) : 0;
            position += 2 ** ((semitones * part ** curve) / 12);
            const p = Math.min(from + position, last);
            const k = Math.floor(p);
            const fade = part < 0.7 ? 1 - (0.4 * part) / 0.7 : 0.6 * (1 - (part - 0.7) / 0.3);
            y[from + i] = (x[k] + (x[k + 1] - x[k]) * (p - k)) * fade;
          }
          for (let i = from + n; i < Math.min(x.length, from + n + quiet); i++) y[i] = 0;
        }
        return y;
      });
    },
  };
}
