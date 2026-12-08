// Hiss: steady faint noise under the sound, as from an old amplifier or a television left on.
import { gaussian, rms, fromDb } from '../core/dsp.js';

/**
 *   level  the noise's level against the sound's average level, dB
 */
export function hiss({ level = -34, seed = 7 } = {}) {
  return {
    name: 'hiss',
    params: { level, seed },
    apply(stereo, rate) {
      const normal = gaussian(seed);
      const g = rms(...stereo) * fromDb(level);
      const n = stereo[0].length;
      const out = [new Float32Array(n), new Float32Array(n)];
      for (let i = 0; i < n; i++) {
        out[0][i] = stereo[0][i] + g * normal();
        out[1][i] = stereo[1][i] + g * normal();
      }
      return out;
    },
  };
}
