// Hall: a large generated concert hall, the kind of reverb early game consoles and digital synthesizers had.
//
// 20 ms of silence, then a dense tail of noise that dies away over `seconds`, a little dark (a soft low-pass
// at 3.5 kHz). The dry sound stays as it is and the hall is added under it.
import { butter, sosfilt, gaussian, rms } from '../core/dsp.js';
import { convolveStereo } from './reverb.js';

function hallIR(seconds, rate, seed) {
  const normal = gaussian(seed);
  const n = Math.floor(seconds * rate);
  const delay = Math.floor(0.02 * rate);
  const sides = [new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) {
    const fade = Math.exp((-6.9 * i) / rate / seconds);
    sides[0][i] = normal() * fade;
    sides[1][i] = normal() * fade;
  }
  return sides.map((side) => {
    const dark = sosfilt(butter(1, 3500, 'low', rate), side);
    let energy = 0;
    for (const v of dark) energy += v * v;
    const ir = new Float64Array(delay + n);
    for (let i = 0; i < n; i++) ir[delay + i] = dark[i] / Math.sqrt(energy);
    return ir;
  });
}

/**
 *   wet      level of the hall against the dry sound (0.28: the hall is 11 dB under it)
 *   seconds  how long the hall takes to die away
 */
export function hall({ wet = 0.28, seconds = 1.9, seed = 3 } = {}) {
  return {
    name: 'hall',
    params: { wet, seconds },
    apply(input, rate) {
      const tail = convolveStereo(input, hallIR(seconds, rate, seed));
      const g = (wet * rms(...input)) / (rms(...tail) + 1e-12);
      return input.map((x, c) => Float32Array.from(x, (v, i) => v + g * tail[c][i]));
    },
  };
}
