// Breathe: the level swells and recedes like slow breathing.
//
// The level rises over the in-breath and falls over the longer out-breath, along a smooth cosine (no corners,
// nothing to hear as a pulse). Phrases about 10 s long (six a minute, the pace of slow relaxed breathing) are
// the ones listeners' own breathing and heart rate were found to follow most closely
// (Bernardi et al., Circulation 2009). The average level stays what it was.
import { rms, scale } from '../core/dsp.js';

/**
 *   period   seconds per breath
 *   breaths  instead of `period`: how many breaths fit in the whole piece (in a loop: in one turn of it),
 *            so a loop ends where a breath ends
 *   depth    dB from the bottom of a breath to its top
 *   inhale   share of each breath spent rising (0..1)
 *   peak     where in each breath the top falls (0..1). Default: at `inhale`, so the piece starts at the bottom.
 */
export function breathe({ period = 10, breaths = null, depth = 7, inhale = 0.4, peak = inhale } = {}) {
  return {
    name: 'breathe',
    params: { period, breaths, depth, inhale, peak },
    // turns: how many times the piece is repeated in what is given (3 when it runs round a loop)
    apply([L, R], rate, { turns = 1 } = {}) {
      const n = L.length;
      const each = breaths ? n / turns / breaths / rate : period; // seconds per breath
      const gain = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const phase = (((i / rate / each + inhale - peak) % 1) + 1) % 1;
        const shape =
          phase < inhale
            ? 0.5 - 0.5 * Math.cos((Math.PI * phase) / inhale)
            : 0.5 + 0.5 * Math.cos((Math.PI * (phase - inhale)) / (1 - inhale));
        gain[i] = 10 ** (((shape - 1) * depth) / 20);
      }
      const l = L.map((v, i) => v * gain[i]);
      const r = R.map((v, i) => v * gain[i]);
      const keep = rms(L, R) / (rms(l, r) + 1e-12); // the same average level as before
      return [scale(l, keep), scale(r, keep)];
    },
  };
}
