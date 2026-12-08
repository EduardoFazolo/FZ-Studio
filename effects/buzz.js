// Buzz: the faint hum of mains electricity under the sound, as an old television or amplifier carries it.
//
// Two steady tones, one at `hz` and a quieter one a fifth above it (120 and 180 Hz: twice and three times a
// 60 Hz mains). Each makes a whole number of cycles over the piece, so on a loop the end meets the start.
import { rms, fromDb } from '../core/dsp.js';

/**
 *   level  the lower tone's level against the sound's average level, dB
 *   hz     the lower tone (120 where the mains is 60 Hz, 100 where it is 50 Hz)
 */
export function buzz({ level = -38, hz = 120 } = {}) {
  return {
    name: 'buzz',
    params: { level, hz },
    // turns: how many times the piece is repeated in what is given (3 when it runs round a loop)
    apply(stereo, rate, { turns = 1 } = {}) {
      const n = stereo[0].length;
      const seconds = n / turns / rate;
      const low = Math.round(hz * seconds) / seconds;
      const high = Math.round(1.5 * hz * seconds) / seconds;
      const g = rms(...stereo) * fromDb(level);
      const out = [new Float32Array(n), new Float32Array(n)];
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        const tone = g * (Math.sin(2 * Math.PI * low * t) + 0.5 * Math.sin(2 * Math.PI * high * t));
        out[0][i] = stereo[0][i] + tone;
        out[1][i] = stereo[1][i] + tone;
      }
      return out;
    },
  };
}
