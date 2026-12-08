// Wow: the slow pitch drift of a tape or disc that does not turn quite evenly.
//
// The whole sound is read a little faster, then a little slower: two slow wobbles on top of each other,
// 2 and 5 turns over the whole piece, and if asked a third, faster one (11 turns). The length stays the same.
// Each wobble makes a whole number of turns, so the drift at the end of a loop meets the drift at its start:
// the effect is given a loop as it is (ownLoop), not three turns of it.
import { readAt } from '../core/dsp.js';

/**
 *   cents  how far the pitch drifts at most, in cents (hundredths of a semitone)
 *   fast   size of the third, faster wobble against the first (0: none; 0.3: a worn tape)
 */
export function wow({ cents = 8, fast = 0 } = {}) {
  return {
    name: 'wow',
    params: fast ? { cents, fast } : { cents },
    ownLoop: true,
    apply(stereo) {
      const n = stereo[0].length;
      const positions = new Float64Array(n);
      let position = 0;
      for (let i = 0; i < n; i++) {
        const turn = (2 * Math.PI * i) / n;
        const drift =
          (Math.sin(2 * turn) + 0.6 * Math.sin(5 * turn + 1.3) + fast * Math.sin(11 * turn + 0.4)) /
          (1.6 + fast);
        position += 2 ** ((cents * drift) / 1200);
        positions[i] = position;
      }
      const fit = (n - 1) / positions[n - 1]; // so the last sample read is the last sample there is
      for (let i = 0; i < n; i++) positions[i] *= fit;
      return stereo.map((x) => readAt(x, positions));
    },
  };
}
