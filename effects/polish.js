// Polish: a gentle finish for a whole mix that sets how bright it is by a measured amount.
//
// In order: nothing below `lowcut` Hz; a light compressor (2.5:1, working on the louder 40% of the piece)
// and a touch of saturation; then everything above 1.2 kHz is turned down, not cut off, by just as much as
// puts the 2-4 kHz band `tone` dB under the 100-1000 Hz band; nothing above 16 kHz; the stereo width.
// Because the amount is searched for, the mix lands at the same brightness whatever went in. If the mix is
// already darker than `tone`, nothing is taken away (the top is never raised).
import { butter, sosfilt, welch, bandPower, percentile, rms, scale, setWidth } from '../core/dsp.js';

const filter = (stereo, sections) => stereo.map((x) => sosfilt(sections, x));

/** every sample turned down by how far the level is above a threshold, the level followed with two speeds */
function compress([L, R], rate, ratio, attack, release, kneePercent, from, count) {
  const n = L.length;
  const a = Math.exp(-1 / (attack * rate));
  const r = Math.exp(-1 / (release * rate));
  const levelDb = new Float64Array(n);
  let slow = 0,
    fast = 0;
  for (let i = 0; i < n; i++) {
    const level = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    slow = r * slow + (1 - r) * level;
    fast = a * fast + (1 - a) * level;
    levelDb[i] = 20 * Math.log10(Math.max(slow, fast) + 1e-9);
  }
  // the level the piece is under this percent of the time
  const threshold = percentile(levelDb.subarray(from, from + count), kneePercent);
  const gain = levelDb.map((e) => 10 ** ((-Math.max(e - threshold, 0) * (1 - 1 / ratio)) / 20));
  return [L.map((v, i) => v * gain[i]), R.map((v, i) => v * gain[i])];
}

/** what the sections do to a frequency: [real, imaginary] */
function response(sections, hz, rate) {
  const w = (2 * Math.PI * hz) / rate;
  let re = 1,
    im = 0;
  for (const [b0, b1, b2, a1, a2] of sections) {
    const tr = b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w);
    const ti = -b1 * Math.sin(w) - b2 * Math.sin(2 * w);
    const br = 1 + a1 * Math.cos(w) + a2 * Math.cos(2 * w);
    const bi = -a1 * Math.sin(w) - a2 * Math.sin(2 * w);
    const den = br * br + bi * bi;
    const qr = (tr * br + ti * bi) / den;
    const qi = (ti * br - tr * bi) / den;
    [re, im] = [re * qr - im * qi, re * qi + im * qr];
  }
  return [re, im];
}

/**
 *   tone     level of the 2-4 kHz band against the 100-1000 Hz band afterwards, dB (-22: warm and full)
 *   width    stereo width, 1 = unchanged
 *   dynamic  true: no compressor and no saturation, so soft and loud passages keep their sizes
 *   lowcut   Hz below which everything is cut
 */
export function polish({ tone = -22, width = 0.8, dynamic = false, lowcut = 30 } = {}) {
  return {
    name: 'polish',
    params: { tone, width, dynamic, lowcut },
    // turns: how many times the piece is repeated in what is given (3 when it runs round a loop)
    apply(input, rate, { turns = 1 } = {}) {
      // what is measured (how loud the piece is how much of the time) is measured on one turn
      const one = Math.floor(input[0].length / turns);
      const from = turns > 1 ? one : 0;
      let y = filter(input, butter(2, lowcut, 'high', rate));
      if (!dynamic) {
        y = compress(y, rate, 2.5, 0.01, 0.3, 60, from, one);
        const magnitudes = new Float64Array(one * 2);
        for (let i = 0; i < one; i++) {
          magnitudes[2 * i] = Math.abs(y[0][from + i]);
          magnitudes[2 * i + 1] = Math.abs(y[1][from + i]);
        }
        const top = percentile(magnitudes, 99.9) + 1e-12;
        y = y.map((x) => x.map((v) => Math.tanh((v / top) * 0.7) / Math.tanh(0.7)));
      }

      // split at 1.2 kHz; find how much of the upper part to keep. The search uses the mix's spectrum and
      // what "lower part + keep * upper part" does to each frequency, so nothing is filtered twice.
      const split = butter(2, 1200, 'low', rate);
      const low = filter(y, split);
      const middle = new Float64Array(one);
      for (let i = 0; i < one; i++) middle[i] = (y[0][from + i] + y[1][from + i]) / 2;
      const spectrum = welch(middle, rate, 8192);
      const lows = Array.from(spectrum.power, (_, k) => response(split, k * spectrum.df, rate));
      const toneWith = (keep) => {
        const power = spectrum.power.map((p, k) => {
          const [re, im] = lows[k];
          return p * ((re + keep * (1 - re)) ** 2 + (im - keep * im) ** 2);
        });
        const shaped = { power, df: spectrum.df };
        return 10 * Math.log10(bandPower(shaped, 2000, 4000) / bandPower(shaped, 100, 1000) + 1e-20);
      };
      let lo = 0.03,
        hi = 1.0;
      for (let k = 0; k < 14; k++) {
        const c = Math.sqrt(lo * hi);
        if (toneWith(c) < tone) lo = c;
        else hi = c;
      }
      y = y.map((x, c) => x.map((v, i) => low[c][i] + lo * (v - low[c][i])));
      if (rate > 2 * 16000) y = filter(y, butter(2, 16000, 'low', rate));

      y = setWidth(y, width);
      const keep = rms(...input) / (rms(...y) + 1e-12); // the same average level as before
      return y.map((x) => scale(x, keep));
    },
  };
}
