// Stutter: a short slice of the sound is repeated several times in a row, in place of what was there
// (the "stuck record" glitch). Each repeat has its ends faded for a moment so the joins do not click.
import { turnsOf } from './turns.js';

/**
 *   at     seconds from the start of the mix where the slice begins
 *   slice  length of the slice, seconds
 *   reps   how many times it is heard in a row, the first one included
 */
export function stutter({ at, slice, reps = 4 } = {}) {
  if (typeof at !== 'number' || !(slice > 0))
    throw new Error(
      'stutter needs `at` and `slice` in seconds, e.g. stutter({ at: 12, slice: 0.107, reps: 4 })',
    );
  return {
    name: 'stutter',
    params: { at, slice, reps },
    apply(stereo, rate, context) {
      const { one, starts } = turnsOf(stereo[0].length, context);
      const length = Math.floor(slice * rate);
      const fade = Math.min(Math.round((64 * rate) / 44100), Math.floor(length / 4));
      return stereo.map((x) => {
        const y = Float32Array.from(x);
        for (const turn of starts) {
          const first = turn + Math.floor(at * rate);
          if (first + length > x.length) continue;
          for (let r = 0; r < reps; r++) {
            const to = first + r * length;
            if (to + length > Math.min(x.length, turn + one)) break;
            for (let i = 0; i < length; i++) {
              let w = 1;
              if (i < fade) w = fade > 1 ? i / (fade - 1) : 0;
              else if (i >= length - fade) w = fade > 1 ? (length - 1 - i) / (fade - 1) : 0;
              y[to + i] = x[first + i] * w;
            }
          }
        }
        return y;
      });
    },
  };
}
