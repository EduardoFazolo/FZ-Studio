// Glue: makes the parts of a mix sound like one thing. Meant for the master.
//
//   one tone      a gentle, slightly asymmetric saturation on the sum (the same faint harmonics on every part),
//                 a softer top (the clicks of the attacks) and a lighter low end
//   one movement  a slow compressor (2:1, 30 ms attack, 300 ms release) whose threshold is set so the
//                 loudest moments come down by about `reduce` dB
import { butter, sosfilt, sosfiltfilt, percentile, fromDb } from '../core/dsp.js';

function compress([L, R], rate, { ratio = 2, attack = 0.03, release = 0.3, reduce = 3 }) {
  const n = L.length;
  const power = new Float64Array(n);
  for (let i = 0; i < n; i++) power[i] = (L[i] * L[i] + R[i] * R[i]) / 2;
  const levelDb = sosfiltfilt(butter(1, 10, 'low', rate), power).map(
    (p) => 10 * Math.log10(Math.max(p, 1e-12)),
  );
  const threshold = percentile(levelDb, 98) - (reduce * ratio) / (ratio - 1);
  const a = Math.exp(-1 / (attack * rate));
  const r = Math.exp(-1 / (release * rate));
  const gain = new Float64Array(n);
  let current = 0;
  for (let i = 0; i < n; i++) {
    const want = Math.min(0, (threshold - levelDb[i]) * (1 - 1 / ratio));
    const k = want < current ? a : r; // attack when the gain must fall, release when it may rise
    current = k * current + (1 - k) * want;
    gain[i] = 10 ** (current / 20);
  }
  return [L.map((v, i) => v * gain[i]), R.map((v, i) => v * gain[i])];
}

/**
 *   drive   saturation, 0 = none
 *   soft    dB above 3 kHz (negative softens the attacks)
 *   low     dB below 150 Hz
 *   reduce  dB the compressor takes off the loudest moments, 0 = no compressor
 *   ratio, attack, release  the compressor: how much it turns down what is above its threshold (2 = half),
 *           and the seconds it takes to react and to let go
 */
export function glue({
  drive = 0.3,
  soft = -4,
  low = -3,
  reduce = 3,
  ratio = 2,
  attack = 0.03,
  release = 0.3,
} = {}) {
  return {
    name: 'glue',
    params: { drive, soft, low, reduce, ratio, attack, release },
    apply(input, rate) {
      let y = input.map((ch) => Float64Array.from(ch));
      const n = y[0].length;
      if (drive) {
        const magnitudes = new Float64Array(n * 2);
        for (let i = 0; i < n; i++) {
          magnitudes[2 * i] = Math.abs(y[0][i]);
          magnitudes[2 * i + 1] = Math.abs(y[1][i]);
        }
        const top = percentile(magnitudes, 99.5) + 1e-9;
        const offset = Math.tanh(0.05 * drive);
        const full = Math.tanh(1 + drive);
        y = y.map((ch) =>
          ch.map((v) => ((Math.tanh((v / top) * (1 + drive) + 0.05 * drive) - offset) / full) * top),
        );
      }
      const shelf = (band, amount) => {
        const extra = fromDb(amount) - 1;
        y = y.map((ch) => {
          const part = sosfilt(band, ch);
          return ch.map((v, i) => v + extra * part[i]);
        });
      };
      if (soft) shelf(butter(1, 3000, 'high', rate), soft);
      if (low) shelf(butter(1, 150, 'low', rate), low);
      if (reduce) y = compress(y, rate, { reduce, ratio, attack, release });
      return y.map((ch) => Float32Array.from(ch));
    },
  };
}
