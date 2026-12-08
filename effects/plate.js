// Plate: a generated reverb of the plate or room kind, added under the sound.
//
// 15 ms of silence, then a dense tail of noise that dies away over `seconds` and gets darker as it does
// (bright at first; by a third of the way mostly what is under 1.5 kHz). The dry sound stays as it is.
// Put it on each track with a different `wet` to send more of one part than of another to the same room:
// the same `seconds` and `seed` give the same room.
import { butter, sosfilt, gaussian, rms } from '../core/dsp.js';
import { convolveFull } from '../core/fft.js';
import { convolveStereo } from './reverb.js';

function plateIR(seconds, rate, seed) {
  const n = Math.floor(seconds * rate);
  const delay = Math.floor(0.015 * rate);
  return [0, 1].map((side) => {
    const normal = gaussian(seed * 2 + side);
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) raw[i] = normal() * Math.exp((-6.9 * i) / rate / seconds);
    const dark = sosfilt(butter(1, 1500, 'low', rate), raw);
    const ir = new Float64Array(delay + n);
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const bright = Math.exp(-i / rate / (seconds / 3));
      const value = bright * raw[i] + (1 - bright) * dark[i];
      ir[delay + i] = value;
      energy += value * value;
    }
    return ir.map((value) => value / Math.sqrt(energy));
  });
}

/**
 *   wet      level of the reverb against the dry sound (0.15: the reverb is 16 dB under it)
 *   seconds  how long the reverb takes to die away (2.2: a room; 3 and more: a concert hall)
 */
export function plate({ wet = 0.15, seconds = 2.2, seed = 3 } = {}) {
  return {
    name: 'plate',
    params: { wet, seconds, seed },
    // turns: how many times the piece is repeated in what is given (3 when it runs round a loop)
    apply(input, rate, { turns = 1 } = {}) {
      const ir = plateIR(seconds, rate, seed);
      let tail;
      if (turns > 1 && input[0].length % turns === 0) {
        // a loop: the reverb of one turn, what rings past its end brought back to its start, is the reverb
        // of every turn
        const one = input[0].length / turns;
        tail = input.map((x, c) => {
          const full = convolveFull(x.subarray(0, one), ir[c]);
          const turn = new Float64Array(one);
          for (let i = 0; i < full.length; i++) turn[i % one] += full[i];
          const all = new Float64Array(x.length);
          for (let k = 0; k < turns; k++) all.set(turn, k * one);
          return all;
        });
      } else tail = convolveStereo(input, ir);
      const g = (wet * rms(...input)) / (rms(...tail) + 1e-12);
      return input.map((x, c) => Float32Array.from(x, (v, i) => v + g * tail[c][i]));
    },
  };
}
