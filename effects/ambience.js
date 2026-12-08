// Ambience: a plain reverb made of noise that dies away, added under the dry sound. Nothing in it moves.
//
// Unlike `room` (which also moves a part nearer or further) and `hall` (whose level follows the sound's
// average), this one is added at a fixed amount: `wet` 0.22 means the reverb of a steady noise would sit
// 13 dB under it. The dry sound is not changed, so the result is a little louder than what went in.
import { butter, sosfilt, gaussian } from '../core/dsp.js';
import { convolveStereo } from './reverb.js';

function response(seconds, rate, { before, dark, slope, fall, seed }) {
  const n = Math.floor(seconds * rate);
  const delay = Math.floor(before * rate);
  return [0, 1].map((side) => {
    const normal = gaussian(seed * 2 + side);
    const raw = new Float64Array(n);
    const perSample = (fall / 20) * Math.LN10; // `fall` dB over the whole length
    for (let i = 0; i < n; i++) raw[i] = normal() * Math.exp((-perSample * i) / n);
    const soft = sosfilt(butter(slope, Math.min(dark, 0.45 * rate), 'low', rate), raw);
    let energy = 0;
    for (const v of soft) energy += v * v;
    const ir = new Float64Array(delay + n);
    for (let i = 0; i < n; i++) ir[delay + i] = soft[i] / Math.sqrt(energy);
    return ir;
  });
}

/**
 *   wet      how much reverb is added (0 = none, 1 = as loud as the sound itself for a steady noise)
 *   seconds  length of the reverb
 *   fall     dB the reverb has died away by at the end of `seconds`
 *   before   seconds of silence before the reverb starts
 *   dark     Hz above which the reverb is cut
 *   slope    how steeply: 1 = 6 dB per octave, 2 = 12
 */
export function ambience({
  wet = 0.22,
  seconds = 1.1,
  fall = 60,
  before = 0.012,
  dark = 2600,
  slope = 1,
  seed = 3,
} = {}) {
  return {
    name: 'ambience',
    params: { wet, seconds, fall, before, dark, slope, seed },
    apply(input, rate) {
      const tail = convolveStereo(input, response(seconds, rate, { before, dark, slope, fall, seed }));
      return input.map((x, c) => Float32Array.from(x, (v, i) => v + wet * tail[c][i]));
    },
  };
}
