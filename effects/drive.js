// Drive: an overdriven amplifier. The sound is pushed into a soft clip that is a little lopsided (so it adds
// even harmonics too, as a valve does), computed at four times the sample rate so the new harmonics do not
// fold back as false tones, and then optionally through a speaker that cuts the top.
// The more it is driven the more the result is turned down, so the level stays roughly where it was.
import { butter, sosfilt, resamplePoly, fromDb } from '../core/dsp.js';

/**
 *   amount   how hard the sound is pushed into the clip, dB (0 = barely, 26 = a heavy guitar amplifier)
 *   speaker  Hz above which the speaker cuts (24 dB per octave). null: no speaker
 *   cutLow   Hz below which the sound is cut before the clip (keeps the bass from turning to mud). null: none
 */
export function drive({ amount = 6, speaker = null, cutLow = null } = {}) {
  return {
    name: 'drive',
    params: { amount, speaker, cutLow },
    apply(stereo, rate) {
      const push = fromDb(amount);
      const offset = Math.tanh(0.05);
      const down = 1 / Math.sqrt(1 + 0.35 * push);
      return stereo.map((x) => {
        const before = cutLow === null ? x : sosfilt(butter(2, cutLow, 'high', rate), x);
        const fine = resamplePoly(before, 4, 1);
        for (let i = 0; i < fine.length; i++) fine[i] = Math.tanh(fine[i] * push + 0.05) - offset;
        let y = resamplePoly(fine, 1, 4).subarray(0, x.length);
        for (let i = 0; i < y.length; i++) y[i] *= down;
        if (speaker !== null) y = sosfilt(butter(4, speaker, 'low', rate), y);
        return Float32Array.from(y);
      });
    },
  };
}
