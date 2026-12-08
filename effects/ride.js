// Ride: the level follows a line drawn through points in time, as a hand riding a fader would.
//
// Between two points the level moves in a straight line (in dB). Before the first point it stays at the
// first point's level, after the last at the last one's. The average level is not kept: that is the point.
import { fromDb } from '../core/dsp.js';
import { turnsOf } from './turns.js';

/**
 *   points  [[seconds, dB], ...] in time order, e.g. ride({ points: [[0, -6], [8, 0], [30, 0], [31, -60]] })
 */
export function ride({ points = [] } = {}) {
  if (!points.length || points.some((p) => !Array.isArray(p) || p.length !== 2))
    throw new Error('ride needs points: [[seconds, dB], ...]');
  if (points.some((p, k) => k > 0 && p[0] < points[k - 1][0]))
    throw new Error('ride: the points must be in time order');
  return {
    name: 'ride',
    params: { points },
    apply([L, R], rate, context) {
      const n = L.length;
      const { one } = turnsOf(n, context);
      const gain = new Float64Array(one);
      let k = 0;
      for (let i = 0; i < one; i++) {
        const t = i / rate;
        while (k + 1 < points.length && points[k + 1][0] <= t) k++;
        let d = points[k][1];
        if (t < points[0][0]) d = points[0][1];
        else if (k + 1 < points.length) {
          const [t0, d0] = points[k];
          const [t1, d1] = points[k + 1];
          d = d0 + ((d1 - d0) * (t - t0)) / (t1 - t0);
        }
        gain[i] = fromDb(d);
      }
      return [L, R].map((x) => Float32Array.from(x, (v, i) => v * gain[i % one]));
    },
  };
}
