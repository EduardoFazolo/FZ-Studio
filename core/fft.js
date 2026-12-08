// Fast Fourier transform (radix 2, in place) and what is built on it.

/** In place. re and im have a power-of-two length. inverse = true divides by n. */
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len,
      wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j,
          b = a + len / 2,
          xr = re[b] * cr - im[b] * ci,
          xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  if (inverse)
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
}

export const nextPow2 = (n) => {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
};

/**
 * Convolution of x with h. Returns x.length + h.length - 1 samples (Float64Array).
 * x is taken in blocks about as long as h (overlap-add), so a long signal with a short h stays fast.
 */
export function convolveFull(x, h) {
  const out = new Float64Array(x.length + h.length - 1);
  const block = Math.min(nextPow2(h.length), nextPow2(x.length));
  const n = nextPow2(block + h.length - 1);
  const hr = new Float64Array(n),
    hi = new Float64Array(n),
    re = new Float64Array(n),
    im = new Float64Array(n);
  hr.set(h);
  fft(hr, hi);
  for (let start = 0; start < x.length; start += block) {
    re.fill(0);
    im.fill(0);
    re.set(x.subarray(start, Math.min(x.length, start + block)));
    fft(re, im);
    for (let i = 0; i < n; i++) {
      const r = re[i] * hr[i] - im[i] * hi[i];
      im[i] = re[i] * hi[i] + im[i] * hr[i];
      re[i] = r;
    }
    fft(re, im, true);
    const count = Math.min(n, out.length - start);
    for (let i = 0; i < count; i++) out[start + i] += re[i];
  }
  return out;
}
