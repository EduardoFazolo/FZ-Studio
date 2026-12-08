// Wow: the slow pitch drift of a tape or disc that does not turn quite evenly.
//
// The whole sound is read a little faster, then a little slower: two slow wobbles on top of each other,
// 2 and 5 turns over the whole piece. The length stays the same.
import { readAt } from '../core/dsp.js';

/**
 *   cents  how far the pitch drifts at most, in cents (hundredths of a semitone)
 */
export function wow({ cents = 8 } = {}) {
  return {
    name: 'wow',
    params: { cents },
    // turns: how many times the piece is repeated in what is given (3 when it runs round a loop)
    apply(stereo, rate, { turns = 1 } = {}) {
      const n = stereo[0].length;
      const positions = new Float64Array(n);
      let position = 0;
      for (let i = 0; i < n; i++) {
        const turn = (2 * Math.PI * turns * i) / n;
        const drift = (Math.sin(2 * turn) + 0.6 * Math.sin(5 * turn + 1.3)) / 1.6;
        position += 2 ** ((cents * drift) / 1200);
        positions[i] = position;
      }
      const fit = (n - 1) / positions[n - 1]; // so the last sample read is the last sample there is
      for (let i = 0; i < n; i++) positions[i] *= fit;
      return stereo.map((x) => readAt(x, positions));
    },
  };
}
