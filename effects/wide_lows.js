// Wide lows: under a frequency, the right side is turned a quarter of a cycle against the left.
// The lows then sound as wide as a speaker pair can make them, and because the two sides are neither the
// same nor opposite, adding them to mono loses 3 dB instead of cancelling.
import { butter, sosfiltfilt, quarterTurn } from '../core/dsp.js';

/**
 *   under  Hz below which the right side is turned
 */
export function wideLows({ under = 150 } = {}) {
  return {
    name: 'wideLows',
    params: { under },
    apply([L, R], rate) {
      const low = sosfiltfilt(butter(2, under, 'low', rate), R);
      const turned = quarterTurn(low);
      return [Float32Array.from(L), Float32Array.from(R, (v, i) => v + turned[i] - low[i])];
    },
  };
}
