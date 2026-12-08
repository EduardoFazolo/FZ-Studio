// Impulse responses made from decaying noise, and convolution with them. Shared by haze and room.
import { convolveFull } from '../core/fft.js';
import { butter, sosfilt, gaussian, rng } from '../core/dsp.js';

/** Convolve each side with its own impulse response. The result keeps the input's length (the tail is cut). */
export function convolveStereo([L, R], [irL, irR]) {
  return [
    Float64Array.from(convolveFull(L, irL).subarray(0, L.length)),
    Float64Array.from(convolveFull(R, irR).subarray(0, R.length)),
  ];
}

function normalise(ir) {
  let energy = 0;
  for (const v of ir) energy += v * v;
  const g = 1 / Math.sqrt(energy);
  return ir.map((v) => v * g);
}

/**
 * A long, dark, wide reverb: noise decaying 60 dB over `seconds`, a different one in each ear (a wide, still
 * image), darker as it decays (the highs die first, as in a big soft room), with a 60 ms bloom instead of a
 * sharp start and 20 ms of silence before it.
 */
export function washIR(seconds, rate, seed) {
  const n = Math.round(seconds * rate);
  const before = Math.round(0.02 * rate);
  return [0, 1].map((side) => {
    const noise = gaussian(seed * 2 + side);
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) raw[i] = noise() * Math.exp((-6.9 * i) / rate / seconds);
    const dark = sosfilt(butter(2, 900, 'low', rate), raw);
    const ir = new Float64Array(before + n);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const bright = Math.exp(-t / (seconds / 5)); // bright at first, dark in the tail
      ir[before + i] = (bright * raw[i] + (1 - bright) * dark[i]) * (1 - Math.exp(-t / 0.06));
    }
    return normalise(ir);
  });
}

/** A small room: ten early reflections (8-70 ms) and a short dark tail of `seconds`. */
export function smallRoomIR(seconds, rate, seed) {
  const random = rng(seed);
  const n = Math.round((0.08 + seconds) * rate);
  const times = Array.from({ length: 10 }, () => 8 + 62 * random());
  return [0, 1].map((side) => {
    const noise = gaussian(seed * 2 + 1 + side);
    const ir = new Float64Array(n);
    times.forEach((ms, k) => {
      const gain = 0.7 * (0.25 / 0.7) ** (k / 9); // from 0.7 down to 0.25
      const at = Math.round(((ms + (random() * 4 - 2)) * rate) / 1000);
      ir[at] += gain * (random() < 0.5 ? -1 : 1);
    });
    const tail = new Float64Array(n);
    for (let i = Math.round(0.06 * rate); i < n; i++)
      tail[i] = noise() * Math.exp((-6.9 * i) / rate / seconds) * 0.35;
    const dark = sosfilt(butter(2, 2500, 'low', rate), tail);
    for (let i = 0; i < n; i++) ir[i] += dark[i];
    return normalise(ir);
  });
}
