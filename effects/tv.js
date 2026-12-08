// TV: the sound of music coming out of an old television set.
//
// A small speaker (no bass), the set's automatic volume (heavy compression), a little distortion,
// then a muffled top and a narrower stereo image. The two filter corners are not given in Hz: they are
// searched for, so that the result has a set amount of bass and treble relative to its middle
// (the 100-1000 Hz band). That way the effect lands in the same place whatever goes in.
// The search uses the sound's spectrum and each candidate filter's response, so nothing is filtered twice.
import { butter, sosfilt, welch, bandPower, percentile, rms, scale, setWidth } from '../core/dsp.js';

/** spectrum of the two channels' average */
const spectrumOf = ([L, R], rate) =>
  welch(
    L.map((v, i) => (v + R[i]) / 2),
    rate,
    8192,
  );

/** level of a band relative to the 100-1000 Hz band, dB, as it would be after the filter `sections` */
const bandLevel = (spectrum, from, to, sections) =>
  10 * Math.log10(bandPower(spectrum, from, to, sections) / bandPower(spectrum, 100, 1000, sections) + 1e-20);

const filter = (stereo, sections) => stereo.map((x) => sosfilt(sections, x));

function compress([L, R], rate, ratio, attack, release, kneePercent) {
  const n = L.length;
  const a = Math.exp(-1 / (attack * rate));
  const r = Math.exp(-1 / (release * rate));
  const envelopeDb = new Float64Array(n);
  let slow = 0,
    fast = 0;
  for (let i = 0; i < n; i++) {
    const level = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    slow = r * slow + (1 - r) * level;
    fast = a * fast + (1 - a) * level;
    envelopeDb[i] = 20 * Math.log10(Math.max(slow, fast) + 1e-9);
  }
  const threshold = percentile(envelopeDb, kneePercent);
  const gain = envelopeDb.map((e) => 10 ** ((-Math.max(e - threshold, 0) * (1 - 1 / ratio)) / 20));
  return [L.map((v, i) => v * gain[i]), R.map((v, i) => v * gain[i])];
}

/**
 *   sub     level of the 40-80 Hz band relative to the middle after the high-pass, dB
 *   muffle  level of the 2-4 kHz band relative to the middle after the low-pass, dB
 *   ratio, attack, release, knee  the automatic volume; knee: percent of the time the sound is under the threshold
 *   drive, bias  the distortion (bias makes it asymmetric)
 *   width   stereo width, 1 = unchanged
 */
export function tv({
  sub = -8,
  muffle = -46,
  ratio = 8,
  attack = 0.002,
  release = 0.25,
  knee = 40,
  drive = 1.1,
  bias = 0.2,
  width = 0.8,
} = {}) {
  return {
    name: 'tv',
    params: { sub, muffle, ratio, attack, release, knee, drive, bias, width },
    apply(input, rate) {
      let y = input.map((x) => Float64Array.from(x));

      // the small speaker: raise the high-pass until the bass is down to `sub`
      let spectrum = spectrumOf(y, rate);
      let lo = 60,
        hi = 400;
      for (let k = 0; k < 12; k++) {
        const c = Math.sqrt(lo * hi);
        if (bandLevel(spectrum, 40, 80, butter(2, c, 'high', rate)) < sub) hi = c;
        else lo = c;
      }
      y = filter(y, butter(2, hi, 'high', rate));

      y = compress(y, rate, ratio, attack, release, knee);

      const magnitudes = new Float64Array(y[0].length * 2);
      for (let i = 0; i < y[0].length; i++) {
        magnitudes[2 * i] = Math.abs(y[0][i]);
        magnitudes[2 * i + 1] = Math.abs(y[1][i]);
      }
      const top = percentile(magnitudes, 99.9);
      y = y.map((x) => x.map((v) => Math.tanh((v / top) * drive + bias) - Math.tanh(bias)));
      y = filter(y, butter(1, 20, 'high', rate)); // the bias leaves a constant offset: take it out

      // the muffle: lower the low-pass until the treble is down to `muffle`
      spectrum = spectrumOf(y, rate);
      lo = 150;
      hi = 8000;
      for (let k = 0; k < 14; k++) {
        const c = Math.sqrt(lo * hi);
        if (bandLevel(spectrum, 2000, 4000, butter(2, c, 'low', rate)) < muffle) lo = c;
        else hi = c;
      }
      y = filter(y, butter(2, lo, 'low', rate));

      y = setWidth(y, width);
      const keep = rms(...input) / (rms(...y) + 1e-12); // the same average level as before
      return y.map((x) => scale(x, keep));
    },
  };
}
