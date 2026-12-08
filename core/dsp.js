// Signal-processing building blocks shared by the effects and the sampled instruments.
// A signal is a Float32Array or Float64Array of samples; stereo audio is a pair [left, right].
import { fft, nextPow2 } from './fft.js';

export const db = (x) => 20 * Math.log10(Math.abs(x) + 1e-30);
export const fromDb = (d) => 10 ** (d / 20);

// ---- random numbers -----------------------------------------------------------------------------------

/** Seeded random numbers in 0..1 (mulberry32): the same seed always gives the same sound. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded random numbers with a normal distribution (mean 0, deviation 1). */
export function gaussian(seed) {
  const uniform = rng(seed);
  return () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform());
}

// ---- levels -------------------------------------------------------------------------------------------

export function rms(...signals) {
  let e = 0,
    n = 0;
  for (const x of signals) {
    for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    n += x.length;
  }
  return Math.sqrt(e / Math.max(1, n));
}

export function peak(...signals) {
  let p = 0;
  for (const x of signals) for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

/** The value below which `percent` of the values fall (linear interpolation, as numpy.percentile). */
export function percentile(values, percent) {
  const sorted = Float64Array.from(values).sort();
  const pos = (percent / 100) * (sorted.length - 1);
  const i = Math.floor(pos);
  const frac = pos - i;
  return sorted[i] + (sorted[Math.min(sorted.length - 1, i + 1)] - sorted[i]) * frac;
}

export function scale(x, gain) {
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] * gain;
  return y;
}

/** Mid and side of a stereo pair, and back. width scales the side (0 = mono, 1 = unchanged). */
export function setWidth([L, R], width) {
  const l = new Float32Array(L.length),
    r = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) {
    const mid = (L[i] + R[i]) / 2,
      side = ((L[i] - R[i]) / 2) * width;
    l[i] = mid + side;
    r[i] = mid - side;
  }
  return [l, r];
}

// ---- Butterworth filters as second-order sections -----------------------------------------------------

/**
 * Butterworth low-pass or high-pass of the given order at `cutoff` Hz. Returns sections [b0, b1, b2, a1, a2].
 * (The analog prototype through the bilinear transform with pre-warping: the same filter scipy.signal.butter gives.)
 */
export function butter(order, cutoff, type, rate) {
  if (type === 'band') return butterBand(order, cutoff[0], cutoff[1], rate);
  const K = Math.tan((Math.PI * cutoff) / rate);
  const high = type === 'high';
  const sections = [];
  for (let k = 0; k < Math.floor(order / 2); k++) {
    // the pole pair at angle theta from the negative real axis has Q = 1 / (2 cos theta)
    const Q = 1 / (2 * Math.cos((Math.PI * (order - 2 * k - 1)) / (2 * order)));
    const norm = 1 / (1 + K / Q + K * K);
    const a1 = 2 * (K * K - 1) * norm;
    const a2 = (1 - K / Q + K * K) * norm;
    if (high) sections.push([norm, -2 * norm, norm, a1, a2]);
    else sections.push([K * K * norm, 2 * K * K * norm, K * K * norm, a1, a2]);
  }
  if (order % 2) {
    const a1 = (K - 1) / (K + 1);
    if (high) sections.push([1 / (1 + K), -1 / (1 + K), 0, a1, 0]);
    else sections.push([K / (1 + K), K / (1 + K), 0, a1, 0]);
  }
  return sections;
}

/**
 * Butterworth band-pass between `from` and `to` Hz: `order` sections (twice the order of a low-pass, as in
 * scipy.signal.butter(order, [from, to], 'band')). Level 1 at the centre of the band.
 */
function butterBand(order, from, to, rate) {
  const w1 = 2 * rate * Math.tan((Math.PI * from) / rate);
  const w2 = 2 * rate * Math.tan((Math.PI * to) / rate);
  const width = w2 - w1;
  const centre2 = w1 * w2;
  // each pole of the low-pass prototype becomes two poles of the band-pass: s = h +- sqrt(h^2 - centre^2), h = p * width / 2
  const poles = [];
  for (let k = 0; k < order; k++) {
    const angle = (Math.PI * (2 * k + order + 1)) / (2 * order);
    const hr = (Math.cos(angle) * width) / 2;
    const hi = (Math.sin(angle) * width) / 2;
    const dr = hr * hr - hi * hi - centre2; // h^2 - centre^2
    const di = 2 * hr * hi;
    const m = Math.hypot(dr, di);
    const sr = Math.sqrt((m + dr) / 2);
    const si = Math.sign(di || 1) * Math.sqrt(Math.max(0, (m - dr) / 2));
    poles.push([hr + sr, hi + si], [hr - sr, hi - si]);
  }
  // move every pole to the z plane, z = (2 rate + s) / (2 rate - s), and pair them into sections:
  // a complex pole with its mirror image, real poles two by two
  const sections = [];
  const real = [];
  for (const [pr, pi] of poles) {
    const br = 2 * rate - pr;
    const den = br * br + pi * pi;
    const zr = ((2 * rate + pr) * br - pi * pi) / den;
    const zi = (4 * rate * pi) / den;
    if (Math.abs(zi) < 1e-12) real.push(zr);
    else if (zi > 0) sections.push([1, 0, -1, -2 * zr, zr * zr + zi * zi]); // zeros at 0 Hz and at half the rate
  }
  for (let k = 0; k + 1 < real.length; k += 2) {
    sections.push([1, 0, -1, -(real[k] + real[k + 1]), real[k] * real[k + 1]]);
  }
  // level 1 at the centre of the band
  const centre = (rate / Math.PI) * Math.atan(Math.sqrt(centre2) / (2 * rate));
  const gain = 1 / Math.sqrt(powerResponse(sections, centre, rate));
  sections[0] = [gain, 0, -gain, sections[0][3], sections[0][4]];
  return sections;
}

/** Run a signal through the sections. state (optional) is one [z1, z2] per section and is updated. */
export function sosfilt(sections, x, state = null) {
  let y = Float64Array.from(x);
  sections.forEach(([b0, b1, b2, a1, a2], k) => {
    let z1 = state ? state[k][0] : 0,
      z2 = state ? state[k][1] : 0;
    for (let i = 0; i < y.length; i++) {
      const input = y[i];
      const out = b0 * input + z1;
      z1 = b1 * input - a1 * out + z2;
      z2 = b2 * input - a2 * out;
      y[i] = out;
    }
    if (state) state[k] = [z1, z2];
  });
  return y;
}

/** Filter state that a constant input of 1 settles to, so filtering can start without a transient. */
function steadyState(sections) {
  let level = 1;
  return sections.map(([b0, b1, b2, a1, a2]) => {
    const gain = (b0 + b1 + b2) / (1 + a1 + a2);
    const z = [(gain - b0) * level, (b2 - a2 * gain) * level];
    level *= gain;
    return z;
  });
}

/** Zero-phase filtering: forward, then backward. The ends are padded with a mirrored copy to avoid edge transients. */
export function sosfiltfilt(sections, x) {
  const n = x.length;
  // the same padding length scipy.signal.sosfiltfilt uses
  const firstOrder = Math.min(
    sections.filter((c) => c[2] === 0).length,
    sections.filter((c) => c[4] === 0).length,
  );
  const pad = Math.min(n - 1, 3 * (2 * sections.length + 1 - firstOrder));
  const ext = new Float64Array(n + 2 * pad);
  for (let i = 0; i < pad; i++) {
    ext[i] = 2 * x[0] - x[pad - i];
    ext[pad + n + i] = 2 * x[n - 1] - x[n - 2 - i];
  }
  ext.set(x, pad);
  const zi = steadyState(sections);
  let y = sosfilt(
    sections,
    ext,
    zi.map(([a, b]) => [a * ext[0], b * ext[0]]),
  );
  y.reverse();
  y = sosfilt(
    sections,
    y,
    zi.map(([a, b]) => [a * y[0], b * y[0]]),
  );
  y.reverse();
  return y.subarray(pad, pad + n);
}

/** How much the sections pass at a frequency, as a power ratio (|H|^2). */
export function powerResponse(sections, hz, rate) {
  const w = (2 * Math.PI * hz) / rate;
  const c1 = Math.cos(w),
    s1 = Math.sin(w),
    c2 = Math.cos(2 * w),
    s2 = Math.sin(2 * w);
  let power = 1;
  for (const [b0, b1, b2, a1, a2] of sections) {
    const top = (b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2;
    const bottom = (1 + a1 * c1 + a2 * c2) ** 2 + (a1 * s1 + a2 * s2) ** 2;
    power *= top / bottom;
  }
  return power;
}

// ---- spectrum -----------------------------------------------------------------------------------------

/**
 * Average power per frequency (Welch: Hann windows of `size` samples, half overlapping).
 * Returns { power, df }: power[k] is the power near k * df Hz.
 */
export function welch(x, rate, size = 8192) {
  size = Math.min(size, nextPow2(x.length + 1) >> 1);
  const power = new Float64Array(size / 2 + 1);
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  let count = 0;
  for (let start = 0; start + size <= x.length; start += size / 2) {
    const re = new Float64Array(size),
      im = new Float64Array(size);
    let mean = 0;
    for (let i = 0; i < size; i++) mean += x[start + i];
    mean /= size;
    for (let i = 0; i < size; i++) re[i] = (x[start + i] - mean) * window[i];
    fft(re, im);
    for (let k = 0; k <= size / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    count++;
  }
  for (let k = 0; k < power.length; k++) power[k] /= Math.max(1, count);
  return { power, df: rate / size };
}

/**
 * Mean power between two frequencies of a welch() result.
 * through: filter sections the sound is imagined to have passed (the band's level after that filter,
 * without running the filter).
 */
export function bandPower({ power, df }, from, to, through = null) {
  let sum = 0,
    count = 0;
  for (let k = Math.ceil(from / df); k * df < to && k < power.length; k++) {
    if (k * df > from) {
      sum += through ? power[k] * powerResponse(through, k * df, (power.length - 1) * 2 * df) : power[k];
      count++;
    }
  }
  return sum / Math.max(1, count);
}

// ---- resampling ---------------------------------------------------------------------------------------

/**
 * Change the sample rate of a signal (windowed-sinc interpolation, 16 zero crossings each side).
 * Used when a recording is at another rate than the song: without it the recording would play at the wrong pitch.
 */
export function resample(x, fromRate, toRate) {
  if (fromRate === toRate) return Float32Array.from(x);
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(fromRate, toRate);
  const up = toRate / g; // output sample i sits at input position i * down / up
  const down = fromRate / g;
  const cutoff = Math.min(1, up / down); // lower the cutoff when going down in rate
  const half = Math.ceil(16 / cutoff);
  const taps = 2 * half;

  // The fraction of a sample between an output sample and the input sample before it takes only `up`
  // different values: one row of filter weights for each.
  const weights = new Float64Array(up * taps);
  for (let phase = 0; phase < up; phase++) {
    for (let j = 0; j < taps; j++) {
      const distance = phase / up - (j - half + 1); // from input sample (centre + j - half + 1) to the output
      const t = distance * cutoff;
      const sinc = Math.abs(t) < 1e-9 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      const window = 0.5 + 0.5 * Math.cos((Math.PI * distance) / half); // Hann
      weights[phase * taps + j] = sinc * window * cutoff;
    }
  }

  const n = Math.floor((x.length * up) / down);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const centre = Math.floor((i * down) / up);
    const row = ((i * down) % up) * taps;
    const first = centre - half + 1;
    let sum = 0;
    for (let j = Math.max(0, -first); j < taps && first + j < x.length; j++)
      sum += x[first + j] * weights[row + j];
    y[i] = sum;
  }
  return y;
}

/** Read a signal at fractional positions (linear interpolation). positions must stay inside the signal. */
export function readAt(x, positions) {
  const y = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i],
      k = Math.floor(p),
      f = p - k;
    y[i] = x[k] + (x[Math.min(x.length - 1, k + 1)] - x[k]) * f;
  }
  return y;
}

/** The modified Bessel function I0 (the Kaiser window is made from it). */
function besselI0(x) {
  let sum = 1,
    term = 1;
  for (let k = 1; k < 500; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

/**
 * Change the sample rate by the whole-number ratio up / down: `up - 1` zeros are put between the samples, the
 * result is low-passed (a sinc under a Kaiser window, beta 5, ten cycles of the lower rate each side) and
 * every `down`-th sample is kept. Returns ceil(length * up / down) samples (Float64Array).
 * Gives what scipy.signal.resample_poly(x, up, down) gives.
 */
export function resamplePoly(x, up, down) {
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(up, down);
  up /= g;
  down /= g;
  if (up === 1 && down === 1) return Float64Array.from(x);
  const most = Math.max(up, down);
  const half = 10 * most;
  const taps = new Float64Array(2 * half + 1);
  let sum = 0;
  for (let j = 0; j <= 2 * half; j++) {
    const m = j - half;
    const t = m / most;
    const sinc = m === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    const window = besselI0(5 * Math.sqrt(1 - (m / half) ** 2)) / besselI0(5);
    taps[j] = (sinc / most) * window;
    sum += taps[j];
  }
  for (let j = 0; j <= 2 * half; j++) taps[j] *= up / sum;
  const n = Math.ceil((x.length * up) / down);
  const y = new Float64Array(n);
  for (let m = 0; m < n; m++) {
    // input sample i sits at position i * up of the higher rate, output sample m at m * down
    const centre = m * down;
    const first = Math.max(0, Math.ceil((centre - half) / up));
    const last = Math.min(x.length - 1, Math.floor((centre + half) / up));
    let v = 0;
    for (let i = first; i <= last; i++) v += x[i] * taps[centre - i * up + half];
    y[m] = v;
  }
  return y;
}

/**
 * The signal with every frequency turned a quarter of a cycle (90 degrees) later: a sine comes back as
 * minus its cosine. This is the imaginary part of the analytic signal (scipy.signal.hilbert(x).imag).
 * Mixed with the signal itself it turns the phase by any angle without changing the level of any frequency.
 */
export function quarterTurn(x) {
  const n = x.length;
  const size = nextPow2(2 * n); // room after the end, so the end does not leak into the start
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  re.set(x);
  fft(re, im);
  // keep the positive frequencies (doubled) and drop the negative ones
  for (let k = 1; k < size / 2; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = size / 2 + 1; k < size; k++) {
    re[k] = 0;
    im[k] = 0;
  }
  fft(re, im, true);
  return im.slice(0, n);
}

/**
 * Height of a drawn curve at `t`. The curve is a list of points [[t, height], ...] in rising order of t,
 * joined by straight lines; before the first point and after the last it stays at their heights
 * (as numpy.interp).
 */
export function curveAt(points, t) {
  if (t <= points[0][0]) return points[0][1];
  for (let k = 1; k < points.length; k++) {
    if (t <= points[k][0]) {
      const [t0, h0] = points[k - 1];
      const [t1, h1] = points[k];
      return h0 + ((h1 - h0) * (t - t0)) / (t1 - t0);
    }
  }
  return points[points.length - 1][1];
}
