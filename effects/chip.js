// Chip: a sound stored the way a late-1990s game console's sound chip stored its instruments.
//
// The track is brought down to the chip's sample rate, packed to 4 bits per sample (ADPCM: each block of 28
// samples keeps only its difference from a simple prediction, at one of 13 step sizes) and unpacked again.
// What that leaves is a slight grit and a softer top. Put it on each track, not on the mix: the console
// stored every instrument on its own.
import { resample } from '../core/dsp.js';

// the five predictors a block can choose from: each predicts a sample from the two before it (in 64ths)
const PREDICTORS = [
  [0, 0],
  [60, 0],
  [115, -52],
  [98, -55],
  [122, -60],
];

/** round to the nearest whole number, halves to the even one (what the original encoder did) */
function roundEven(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Pack a signal (-1..1) to 4-bit ADPCM and unpack it. A last block shorter than 28 samples comes back silent. */
export function adpcm(x) {
  const n = x.length;
  const pcm = new Int32Array(n);
  for (let i = 0; i < n; i++) pcm[i] = Math.max(-32768, Math.min(32767, roundEven(x[i] * 32767)));
  const out = new Float32Array(n);
  const decoded = new Int32Array(28);
  const best = new Int32Array(28);
  let s1 = 0,
    s2 = 0;
  for (let b = 0; b + 28 <= n; b += 28) {
    let bestError = Infinity,
      best1 = 0,
      best2 = 0;
    for (const [f0, f1] of PREDICTORS) {
      // how far this predictor is off at worst sets the step size
      let p1 = s1,
        p2 = s2,
        worst = 0;
      for (let i = 0; i < 28; i++) {
        const v = pcm[b + i];
        worst = Math.max(worst, Math.abs(v - ((p1 * f0 + p2 * f1 + 32) >> 6)));
        p2 = p1;
        p1 = v;
      }
      const e = worst > 7 ? Math.ceil(Math.log2(worst / 7)) : 0;
      const step = 2 ** (12 - Math.max(0, Math.min(12, 12 - e)));
      // pack against what the decoder will have, so errors do not build up
      let t1 = s1,
        t2 = s2,
        error = 0;
      for (let i = 0; i < 28; i++) {
        const v = pcm[b + i];
        const predicted = (t1 * f0 + t2 * f1 + 32) >> 6;
        const nibble = Math.max(-8, Math.min(7, roundEven((v - predicted) / step)));
        const y = Math.max(-32768, Math.min(32767, nibble * step + predicted));
        error += (v - y) ** 2;
        decoded[i] = y;
        t2 = t1;
        t1 = y;
      }
      if (error < bestError) {
        bestError = error;
        best.set(decoded);
        best1 = t1;
        best2 = t2;
      }
    }
    for (let i = 0; i < 28; i++) out[b + i] = best[i] / 32768;
    s1 = best1;
    s2 = best2;
  }
  return out;
}

/**
 *   rate  the chip's sample rate in Hz (the consoles used 22050 to 32000)
 */
export function chip({ rate: chipRate = 32000 } = {}) {
  return {
    name: 'chip',
    params: { rate: chipRate },
    apply(stereo, rate) {
      return stereo.map((x) => {
        let top = 0;
        for (const v of x) top = Math.max(top, Math.abs(v));
        if (!top) return Float32Array.from(x);
        // stored at nearly full scale, as a sample on the chip would be, and brought back to its own level
        const stored = resample(
          x.map((v) => (v / top) * 0.9),
          rate,
          chipRate,
        );
        const back = resample(adpcm(stored), chipRate, rate);
        const y = new Float32Array(x.length);
        for (let i = 0; i < Math.min(y.length, back.length); i++) y[i] = (back[i] / 0.9) * top;
        return y;
      });
    },
  };
}
