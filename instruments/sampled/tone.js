// Changes to the tone of a whole sampled track, asked for by the track's own options. All are off unless
// the song asks: a recording is otherwise played as it was recorded.
import { butter, sosfilt, percentile, rms } from '../../core/dsp.js';

/**
 * Run a filter over a signal. In a loop the signal is given three times and the middle turn is kept, so
 * what the filter does at the end of the loop carries into its start.
 */
function filtered(sections, x, loop) {
  if (!loop) return sosfilt(sections, x);
  const n = x.length;
  const three = new Float64Array(3 * n);
  three.set(x, 0);
  three.set(x, n);
  three.set(x, 2 * n);
  return sosfilt(sections, three).subarray(n, 2 * n);
}

/** Add `amount` times a filtered copy of the signal to itself (amount -1 would remove that band). */
function addBand(stereo, sections, amount, loop) {
  return stereo.map((x) => {
    const band = filtered(sections, x, loop);
    return x.map((v, i) => v + amount * band[i]);
  });
}

/**
 * A compressor: turns the level down while the signal is louder than a threshold. The threshold is the
 * level that `quietPercent` of the track stays under, so it follows the track whatever its gain.
 *   ratio    how much is taken off above the threshold (3 = two thirds of the excess, in dB)
 *   attack, release   seconds it takes to react and to recover
 */
function compress([L, R], rate, ratio, attack, release, quietPercent, loop) {
  const n = L.length;
  const a = Math.exp(-1 / (attack * rate)),
    r = Math.exp(-1 / (release * rate));
  const level = new Float64Array(n);
  let slow = 0,
    fast = 0;
  const follow = () => {
    for (let i = 0; i < n; i++) {
      const v = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      slow = (1 - r) * v + r * slow;
      fast = (1 - a) * v + a * fast;
      level[i] = Math.max(slow, fast);
    }
  };
  if (loop) follow(); // once round the loop first, so the start knows how the end left it
  follow();
  const dB = level.map((v) => 20 * Math.log10(v + 1e-9));
  const threshold = percentile(dB, quietPercent);
  const gain = dB.map((d) => 10 ** ((-Math.max(d - threshold, 0) * (1 - 1 / ratio)) / 20));
  return [L.map((v, i) => v * gain[i]), R.map((v, i) => v * gain[i])];
}

/**
 * Through a clean guitar amplifier, for a recording taken straight from an instrument's pickup: a quick
 * compressor that takes the pluck's peak down, a soft saturation, then a speaker (a thump near 110 Hz,
 * nothing under 80 Hz or above `speaker` Hz). It comes out as loud as it went in.
 */
function amplifier(stereo, rate, { drive, squash, speaker }, loop) {
  const before = rms(...stereo) + 1e-12;
  let y = compress(stereo, rate, squash, 0.002, 0.12, 70, loop);
  const all = new Float64Array(2 * y[0].length);
  y.forEach((x, c) => {
    for (let i = 0; i < x.length; i++) all[c * x.length + i] = Math.abs(x[i]);
  });
  const top = percentile(all, 99.9) + 1e-12;
  y = y.map((x) => x.map((v) => Math.tanh((v / top) * drive) * top));
  y = addBand(y, butter(2, [95, 140], 'band', rate), 0.4, loop);
  y = y.map((x) => filtered(butter(2, 80, 'high', rate), x, loop));
  y = y.map((x) => filtered(butter(4, speaker, 'low', rate), x, loop));
  const after = rms(...y) + 1e-12;
  return y.map((x) => x.map((v) => (v * before) / after));
}

/**
 * Apply the track's tone options, in this order:
 *   amp       drive of a clean guitar amplifier (try 1.5), with squash (its compressor's ratio, 3) and
 *             speaker (Hz above which the speaker gives nothing, 4500)
 *   lowpass   Hz: everything above is taken down (further away, darker)
 *   highpass  Hz: everything below is taken down
 *   warm      dB added under 250 Hz
 *   bite      dB added between 1 and 3 kHz (negative softens a pick's edge)
 * loop: true when the signal is one turn of a loop. Returns [L, R] as Float32Array.
 */
export function shapeTone(
  stereo,
  rate,
  { amp, squash = 3, speaker = 4500, lowpass, highpass, warm, bite },
  loop,
) {
  let y = stereo.map((x) => Float64Array.from(x));
  if (amp) y = amplifier(y, rate, { drive: amp, squash, speaker }, loop);
  if (lowpass) y = y.map((x) => filtered(butter(2, lowpass, 'low', rate), x, loop));
  if (highpass) y = y.map((x) => filtered(butter(2, highpass, 'high', rate), x, loop));
  if (warm) y = addBand(y, butter(2, 250, 'low', rate), 10 ** (warm / 20) - 1, loop);
  if (bite) y = addBand(y, butter(2, [1000, 3000], 'band', rate), 10 ** (bite / 20) - 1, loop);
  return y.map((x) => Float32Array.from(x));
}

export const TONE_OPTIONS = ['amp', 'squash', 'speaker', 'lowpass', 'highpass', 'warm', 'bite'];
