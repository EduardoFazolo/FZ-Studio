// Limit: never lets the sound go above a ceiling. It looks ahead: the gain starts coming down a few
// milliseconds before a peak arrives and returns as smoothly afterwards, so nothing clicks.
//
// Note: the mix is brought to 1 dB under full scale after the master effects, whatever its level. What the
// limiter changes is how much the highest peaks stand out above the rest, which `level` sets.
import { rms, fromDb } from '../core/dsp.js';

/** the highest (or lowest) value within `reach` samples either side of each sample */
function slidingExtreme(x, reach, highest) {
  const n = x.length;
  const out = new Float64Array(n);
  const queue = new Int32Array(n); // positions still in the running for the window, best first
  let head = 0,
    tail = 0;
  let next = 0;
  for (let i = 0; i < n; i++) {
    const end = Math.min(n - 1, i + reach);
    for (; next <= end; next++) {
      while (tail > head && (highest ? x[queue[tail - 1]] <= x[next] : x[queue[tail - 1]] >= x[next])) tail--;
      queue[tail++] = next;
    }
    while (queue[head] < i - reach) head++;
    out[i] = x[queue[head]];
  }
  return out;
}

/** the average of the values within `reach` samples either side (the ends count as repeated) */
function slidingMean(x, reach) {
  const n = x.length;
  const sums = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + x[i];
  const upTo = (i) => (i < 0 ? x[0] * (i + 1) : i >= n ? sums[n] + x[n - 1] * (i - n + 1) : sums[i + 1]); // sum of x[0..i]
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = (upTo(i + reach) - upTo(i - reach - 1)) / (2 * reach + 1);
  return out;
}

/**
 *   ceiling  dB below full scale that no sample may pass
 *   hold     seconds the limiter looks ahead and takes to let go
 *   level    average level (dB below full scale, rms) the sound is brought to before limiting.
 *            null: it is limited at the level it has
 */
export function limit({ ceiling = -1.5, hold = 0.012, level = null } = {}) {
  return {
    name: 'limit',
    params: { ceiling, hold, level },
    apply([L, R], rate) {
      const n = L.length;
      const push = level === null ? 1 : fromDb(level) / (rms(L, R) + 1e-12);
      const k = Math.floor(hold * rate) | 1;
      const top = new Float64Array(n);
      for (let i = 0; i < n; i++) top[i] = push * Math.max(Math.abs(L[i]), Math.abs(R[i]));
      const peak = slidingExtreme(top, k, true);
      const want = peak.map((p) => Math.min(1, fromDb(ceiling) / (p + 1e-9)));
      const gain = slidingMean(slidingExtreme(want, (k - 1) / 2, false), (k - 1) / 2);
      return [L, R].map((x) => Float32Array.from(x, (v, i) => v * push * gain[i]));
    },
  };
}
