// small helpers for measuring: spectrum, peak finding (FFT and the seeded random numbers come from core/)
import { fft, nextPow2 } from '../../../../core/fft.js';
export { fft, nextPow2 };
export { rng } from '../../../../core/dsp.js';

/** magnitude spectrum (Hann window), returns {mag, df} */
export function spectrum(x, fs, start = 0, len = x.length - start) {
  const n = nextPow2(len),
    re = new Float64Array(n),
    im = new Float64Array(n);
  for (let i = 0; i < len; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len));
  fft(re, im);
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = (Math.hypot(re[i], im[i]) * 4) / len;
  return { mag, df: fs / n };
}
/** refined frequency of the strongest peak in [f1, f2] (parabolic fit on log magnitude) */
export function peakIn(sp, f1, f2) {
  let b = Math.max(1, Math.round(f1 / sp.df)),
    e = Math.min(sp.mag.length - 2, Math.round(f2 / sp.df)),
    bi = b;
  for (let i = b; i <= e; i++) if (sp.mag[i] > sp.mag[bi]) bi = i;
  const l = Math.log(sp.mag[bi - 1] + 1e-300),
    c = Math.log(sp.mag[bi] + 1e-300),
    r = Math.log(sp.mag[bi + 1] + 1e-300);
  const d = (0.5 * (l - r)) / (l - 2 * c + r);
  return { f: (bi + d) * sp.df, a: sp.mag[bi] };
}
export const cents = (f, ref) => 1200 * Math.log2(f / ref);
export const db = (x) => 20 * Math.log10(Math.abs(x) + 1e-30);
