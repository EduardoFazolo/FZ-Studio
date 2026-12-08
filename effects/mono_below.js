// Mono below: everything under a frequency is put in the centre, whatever the stereo image was.
// Small speakers and large rooms add the two sides together down there anyway; a bass that differs between
// the sides can partly cancel when they do.
import { butter, sosfiltfilt } from '../core/dsp.js';

/**
 *   hz  below this the two sides become the same
 */
export function monoBelow({ hz = 140 } = {}) {
  return {
    name: 'monoBelow',
    params: { hz },
    apply([L, R], rate) {
      const n = L.length;
      const side = new Float64Array(n);
      for (let i = 0; i < n; i++) side[i] = (L[i] - R[i]) / 2;
      const low = sosfiltfilt(butter(3, hz, 'low', rate), side);
      const l = new Float32Array(n);
      const r = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const mid = (L[i] + R[i]) / 2;
        const rest = side[i] - low[i];
        l[i] = mid + rest;
        r[i] = mid - rest;
      }
      return [l, r];
    },
  };
}
