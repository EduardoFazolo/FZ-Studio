// Haze: makes dry instruments stop sounding "raw": a worn tape heard from inside a wide, dark wash.
//
// In order:
//   1. slow    play it back slower, so it is lower too, like a slowed-down tape. The attacks soften and
//              the instruments' own resonances move down with it. This changes the length: see the note below.
//   2. tape    a soft, slightly asymmetric saturation (even harmonics: warmth rather than distortion)
//   3. wash    the dry sound blurred by a short diffuser, plus a long dark reverb that is different in each ear.
//              Nothing in the image moves.
//   4. a steep low-pass (24 dB per octave) and a 45 Hz high-pass
//   5. a steady hiss, the same in both ears
// Nothing is compressed: the average level is kept, the peaks stay.
//
// Note on `slow`: anything other than 1 makes the sound longer and lower. Use it on the master (the mix gets
// longer) and not on a single track, which would drift out of time with the others.
import {
  butter,
  sosfilt,
  sosfiltfilt,
  gaussian,
  percentile,
  rms,
  scale,
  setWidth,
  fromDb,
} from '../core/dsp.js';
import { washIR, convolveStereo } from './reverb.js';

/** Play x at `ratio` speed (cubic Hermite interpolation: smoother than linear). */
function slowDown(x, ratio) {
  const n = x.length;
  const out = new Float64Array(Math.round(n / ratio));
  const at = (i) => x[Math.max(0, Math.min(n - 1, i))];
  for (let k = 0; k < out.length; k++) {
    const pos = k * ratio;
    const i = Math.floor(pos);
    const f = pos - i;
    const p0 = at(i - 1),
      p1 = at(i),
      p2 = at(i + 1),
      p3 = at(i + 2);
    out[k] = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  }
  return out;
}

/**
 *   slow   playback speed (1 = unchanged, 0.94 = 6% slower and about a semitone lower)
 *   drive  tape saturation, 0 = none
 *   hall   length of the reverb, seconds
 *   wet    level of the reverb against the dry sound (1 = as loud)
 *   width  width of the wash (0 = mono, 1 = each ear its own)
 *   lp     low-pass corner, Hz
 *   hiss   level of the hiss under the music, dB (null = none)
 *   lift   dB added above about 500 Hz before everything else (for small speakers)
 */
export function haze({
  slow = 1,
  drive = 0.5,
  hall = 4.5,
  wet = 1.0,
  width = 0.5,
  lp = 1500,
  hiss = -56,
  lift = 0,
  seed = 5,
} = {}) {
  return {
    name: 'haze',
    params: { slow, drive, hall, wet, width, lp, hiss, lift, seed },
    apply(input, rate) {
      let x = input.map((ch) => {
        const mean = ch.reduce((a, v) => a + v, 0) / ch.length;
        return Float64Array.from(ch, (v) => v - mean);
      });
      if (lift) {
        const extra = fromDb(lift) - 1;
        x = x.map((ch) => {
          const high = sosfiltfilt(butter(1, 500, 'high', rate), ch);
          return ch.map((v, i) => v + extra * high[i]);
        });
      }
      if (slow !== 1) x = x.map((ch) => slowDown(ch, slow));
      const n = x[0].length;

      if (drive) {
        const magnitudes = new Float64Array(n * 2);
        for (let i = 0; i < n; i++) {
          magnitudes[2 * i] = Math.abs(x[0][i]);
          magnitudes[2 * i + 1] = Math.abs(x[1][i]);
        }
        const top = percentile(magnitudes, 99.5) + 1e-9;
        const offset = Math.tanh(0.1 * drive);
        const full = Math.tanh(1 + 2 * drive);
        x = x.map((ch) =>
          ch.map((v) => ((Math.tanh((v / top) * (1 + 2 * drive) + 0.1 * drive) - offset) / full) * top),
        );
      }

      // the wash: each part brought to the dry sound's level, then narrowed
      const level = rms(...x);
      const wash = (ir) => {
        const w = convolveStereo(x, ir);
        const g = level / (rms(...w) + 1e-12);
        return setWidth(
          w.map((ch) => ch.map((v) => v * g)),
          width,
        );
      };
      const blur = wash(washIR(0.12, rate, seed + 1));
      const tail = wash(washIR(hall, rate, seed));
      let y = x.map((ch, c) => ch.map((v, i) => 0.45 * v + 0.55 * blur[c][i] + wet * tail[c][i]));

      y = y.map((ch) => sosfilt(butter(4, lp, 'low', rate), ch));
      y = y.map((ch) => sosfiltfilt(butter(2, 45, 'high', rate), ch));

      if (hiss !== null) {
        const noise = gaussian(seed + 2);
        const raw = new Float64Array(n);
        for (let i = 0; i < n; i++) raw[i] = noise();
        const dark = sosfilt(butter(1, 6000, 'low', rate), raw); // a little darker than white
        const g = (rms(...y) * fromDb(hiss)) / rms(dark);
        y = y.map((ch) => ch.map((v, i) => v + g * dark[i]));
      }
      const keep = rms(...input) / (rms(...y) + 1e-12); // the same average level as before
      return y.map((ch) => scale(ch, keep));
    },
  };
}
