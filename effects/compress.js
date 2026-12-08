// Compress: turns the sound down while it is louder than a threshold, so loud and soft come closer together.
//
// The level is followed in small steps (the highest sample of every 0.7 ms): it rises at the `attack` speed and
// falls at the `release` speed. What is above the threshold is brought down by the ratio.
// The threshold is an absolute level (dB below full scale), so the result depends on how loud the track is.
// The level is not brought back up afterwards unless `makeup` says so.
import { fromDb } from '../core/dsp.js';

/**
 *   threshold  dB below full scale; louder than this is turned down
 *   ratio      how much: 2 leaves half of what is above the threshold (in dB), 4 a quarter
 *   attack     seconds to react when the sound gets louder
 *   release    seconds to let go when it gets softer
 *   makeup     dB added to everything afterwards
 */
export function compress({ threshold = -14, ratio = 2, attack = 0.005, release = 0.08, makeup = 0 } = {}) {
  return {
    name: 'compress',
    params: { threshold, ratio, attack, release, makeup },
    apply([L, R], rate) {
      const n = L.length;
      const step = Math.max(1, Math.round((32 * rate) / 44100));
      const steps = Math.floor(n / step);
      const up = Math.exp(-step / (attack * rate));
      const down = Math.exp(-step / (release * rate));
      const change = new Float64Array(steps); // dB, zero or below
      let level = 0;
      for (let k = 0; k < steps; k++) {
        let top = 0;
        for (let i = k * step; i < (k + 1) * step; i++) top = Math.max(top, Math.abs(L[i]), Math.abs(R[i]));
        const c = top > level ? up : down;
        level = c * level + (1 - c) * top;
        change[k] = Math.min(0, (threshold - 20 * Math.log10(level + 1e-7)) * (1 - 1 / ratio));
      }
      const l = new Float32Array(n);
      const r = new Float32Array(n);
      if (!steps) return [Float32Array.from(L), Float32Array.from(R)];
      for (let i = 0; i < n; i++) {
        // each step's value sits at the middle of the step; straight lines between them
        const p = Math.min(Math.max((i - step / 2) / step, 0), steps - 1);
        const k = Math.floor(p);
        const next = Math.min(k + 1, steps - 1);
        const g = fromDb(change[k] + (change[next] - change[k]) * (p - k) + makeup);
        l[i] = L[i] * g;
        r[i] = R[i] * g;
      }
      return [l, r];
    },
  };
}
