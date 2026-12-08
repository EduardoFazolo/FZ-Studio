// Echo: one delay line fed back into itself, each repeat a little darker than the one before.
//
// Modelled on the echo of early-1990s game consoles, which had no reverb, only this: a delay in 16 ms steps,
// fed back through a small 8-tap low-pass filter, mixed under the dry sound.
import { fromDb, rms, scale } from '../core/dsp.js';

// the filter in the feedback loop (sums to 1: a soft low-pass, about -6 dB at 5 kHz)
const FIR = [0.04, 0.1, 0.16, 0.2, 0.2, 0.16, 0.1, 0.04];

/**
 *   ms        delay time, rounded to 16 ms steps (16-240 on the original hardware)
 *   feedback  how much of each repeat feeds the next (0..1)
 *   wet       level of the echoes under the dry sound, dB
 *   keep      true: the result is brought back to the average level of what went in.
 *             false: the echoes are added on top, so it is a little louder
 */
export function echo({ ms = 240, feedback = 0.35, wet = -9, keep = false } = {}) {
  return {
    name: 'echo',
    params: { ms, feedback, wet, keep },
    // turns: how many times the piece is repeated in what is given (3 when it runs round a loop)
    apply(stereo, rate, { turns = 1 } = {}) {
      const delay = Math.round(((16 * Math.round(ms / 16)) / 1000) * rate);
      const wetGain = fromDb(wet);
      const out = stereo.map((x) => {
        const n = x.length;
        const fed = new Float64Array(n); // what goes into the filter: the delayed input plus the delayed echo
        const echoes = new Float64Array(n);
        const y = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          if (i >= delay) fed[i] = x[i - delay] + feedback * echoes[i - delay];
          let sum = 0;
          for (let k = 0; k < FIR.length && k <= i; k++) sum += FIR[k] * fed[i - k];
          echoes[i] = sum;
          y[i] = x[i] + wetGain * sum;
        }
        return y;
      });
      if (!keep) return out;
      // measured on the turn that is kept (the middle one of a loop): the first has no echoes coming in yet
      const one = Math.floor(stereo[0].length / turns);
      const kept = (list) =>
        list.map((x) => x.subarray(Math.floor(turns / 2) * one, (Math.floor(turns / 2) + 1) * one));
      const level = rms(...kept(stereo)) / (rms(...kept(out)) + 1e-12);
      return out.map((y) => scale(y, level));
    },
  };
}
