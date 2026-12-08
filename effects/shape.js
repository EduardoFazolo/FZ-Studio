// Shape: the piece follows a drawing. The drawing is a curve of height (0 = the floor, 1 = the top) over
// time, given as points [[seconds, height], ...] joined by straight lines. Two effects read it:
//
//   shapeTone   the brightness follows the drawing: dark at the floor, open at the top
//   shapeLevel  the loudness follows the drawing, the way an engineer rides a fader against a sketch
//
// They belong on the master, tone before level. Both change the level on purpose.
import { butter, sosfilt, curveAt } from '../core/dsp.js';
import { turnsOf } from './turns.js';

const BLOCK = 0.0058; // seconds between two settings of the moving filter

/**
 *   curve  the drawing, [[seconds, height 0..1], ...]
 *   dark   Hz of the low-pass at the floor of the drawing
 *   open   Hz of the low-pass at its top
 */
export function shapeTone({ curve, dark = 700, open = 14000 } = {}) {
  if (!Array.isArray(curve)) throw new Error('shapeTone needs curve: [[seconds, height], ...]');
  return {
    name: 'shapeTone',
    params: { curve, dark, open },
    apply(stereo, rate, context) {
      const size = Math.round(BLOCK * rate);
      // in a loop the drawing is read again on every turn
      const turn = context?.turns > 1 ? turnsOf(stereo[0].length, context).one / rate : Infinity;
      return stereo.map((x) => {
        const y = new Float32Array(x.length);
        const state = [[0, 0]];
        for (let b = 0; b < x.length; b += size) {
          const middle = (b + size / 2) / rate;
          const hz = dark * (open / dark) ** curveAt(curve, middle % turn);
          y.set(
            sosfilt(butter(2, Math.min(hz, rate * 0.45), 'low', rate), x.subarray(b, b + size), state),
            b,
          );
        }
        return y;
      });
    },
  };
}

/** the middle value of a list (the mean of the two middle ones when the count is even) */
function median(values) {
  const sorted = Float64Array.from(values).sort();
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/**
 * The loudness is measured ten times a second and a gain is drawn that brings it onto the curve: the top of
 * the drawing is the loudest the piece gets, its floor `range` dB under that. The gain never moves more than
 * `most` dB either way, so the playing still shows through. What comes out peaks at 1.
 *   curve  the drawing, [[seconds, height 0..1], ...]
 *   range  dB between the drawing's floor and its top
 *   most   the most the gain may raise or lower, dB
 *   after  seconds at the start that are left alone
 *   until  seconds up to which the piece is compared with the drawing (default: the drawing's last point)
 */
export function shapeLevel({ curve, range = 24, most = 9, after = 0.4, until = null } = {}) {
  if (!Array.isArray(curve)) throw new Error('shapeLevel needs curve: [[seconds, height], ...]');
  const window = 0.4;
  const hop = 0.1;
  return {
    name: 'shapeLevel',
    params: { curve, range, most, after, until },
    apply([L, R], rate, context) {
      const n = L.length;
      const turn = turnsOf(n, context).one / rate; // in a loop the drawing is read again every turn
      const size = Math.floor(window * rate);
      const count = Math.max(0, Math.ceil((n / rate - window) / hop));
      if (!count) return [Float32Array.from(L), Float32Array.from(R)];
      const centres = new Float64Array(count);
      const off = new Float64Array(count); // how far the piece is above the drawing, dB
      for (let k = 0; k < count; k++) {
        const from = Math.floor(k * hop * rate);
        const to = Math.min(n, from + size);
        let energy = 0;
        for (let i = from; i < to; i++) energy += ((L[i] + R[i]) / 2) ** 2;
        centres[k] = k * hop + window / 2;
        const loudness = 20 * Math.log10(Math.sqrt(energy / Math.max(1, to - from)) + 1e-9);
        off[k] = loudness + range * (1 - curveAt(curve, centres[k] % turn));
      }
      const last = until ?? curve[curve.length - 1][0];
      const compared = Array.from(off).filter((_, k) => centres[k] > after && centres[k] % turn < last);
      const usual = compared.length ? median(compared) : 0;
      const gain = off.map((d, k) => (centres[k] > after ? Math.max(-most, Math.min(most, usual - d)) : 0));
      // smoothed over nine measurements (a raised-cosine window), so the fader moves without steps
      const weights = Array.from({ length: 9 }, (_, j) => 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / 8));
      const total = weights.reduce((a, b) => a + b, 0);
      const smooth = gain.map((_, k) => {
        let sum = 0;
        for (let j = 0; j < 9; j++)
          if (k + j - 4 >= 0 && k + j - 4 < count) sum += gain[k + j - 4] * weights[8 - j];
        return sum / total;
      });
      const points = Array.from(centres, (t, k) => [t, smooth[k]]);
      const ride = new Float64Array(n);
      let top = 0;
      for (let i = 0; i < n; i++) {
        ride[i] = 10 ** (curveAt(points, i / rate) / 20);
        top = Math.max(top, Math.abs(L[i] * ride[i]), Math.abs(R[i] * ride[i]));
      }
      if (!top) return [Float32Array.from(L), Float32Array.from(R)];
      return [L, R].map((x) => Float32Array.from(x, (v, i) => (v * ride[i]) / top));
    },
  };
}
