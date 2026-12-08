// The rpg family: the small, plain instrument sounds of early-2000s console role-playing games (town and
// field themes). Each is a few sine waves and a little noise. They are meant to go through the `chip`
// effect (the console's sound chip) and a `hall`, which is where the era's character comes from.
import { butter, sosfilt } from '../../core/dsp.js';
import { chip, hall, wow, hiss, tv } from '../../effects/index.js';

const TAU = 2 * Math.PI;
const attack = (t, seconds) => Math.min(t / seconds, 1);
const release = (t, held, seconds) => (t < held ? 1 : Math.exp(-(t - held) / seconds));

/** n samples of noise with a normal distribution */
function noise(n, normal) {
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = normal();
  return x;
}

export const about = 'plain instrument sounds of early-2000s console role-playing games';

export const sounds = {
  harp: {
    about: 'plucked: eight harmonics, the higher ones dying faster',
    ring: 2.5,
    note({ f, length }, { rate }) {
      const y = new Float64Array(length);
      for (let k = 1; k <= 8; k++) {
        const level = k ** -1.4;
        const decay = 0.6 + 0.9 * k;
        for (let i = 0; i < length; i++) {
          const t = i / rate;
          y[i] += Math.sin(TAU * f * k * t) * level * Math.exp(-t * decay);
        }
      }
      for (let i = 0; i < length; i++) y[i] *= attack(i / rate, 0.003);
      return y;
    },
  },
  pizz: {
    about: 'plucked bass: short and round',
    ring: 1.2,
    note({ f, length }, { rate }) {
      const y = new Float64Array(length);
      for (let k = 1; k <= 5; k++) {
        const level = k ** -1.6;
        const decay = 5 + 3 * k;
        for (let i = 0; i < length; i++) {
          const t = i / rate;
          y[i] += Math.sin(TAU * f * k * t) * level * Math.exp(-t * decay);
        }
      }
      for (let i = 0; i < length; i++) y[i] *= attack(i / rate, 0.004);
      return y;
    },
  },
  flute: {
    about:
      'breathy: a sine with a little second and third harmonic, vibrato that comes in late, breath noise',
    ring: 1.2,
    note({ f, held, length }, { rate, normal }) {
      const breath = sosfilt(
        butter(2, [f * 0.8, Math.min(f * 3, rate / 2 - 100)], 'band', rate),
        noise(length, normal),
      );
      const y = new Float64Array(length);
      let phase = 0;
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        const depth = Math.min(Math.max((t - 0.25) / 0.3, 0), 1); // the vibrato starts after a quarter second
        phase += (TAU * f * 2 ** ((14 * Math.sin(TAU * 5.2 * t) * depth) / 1200)) / rate;
        const tone =
          Math.sin(phase) + 0.18 * Math.sin(2 * phase) + 0.06 * Math.sin(3 * phase) + 0.05 * breath[i];
        y[i] = tone * attack(t, 0.06) * release(t, held, 0.12);
      }
      return y;
    },
  },
  strings: {
    about: 'an ensemble: three bowed tones 7 cents apart, slow to start and to stop',
    ring: 1.2,
    note({ f, held, length }, { rate }) {
      const y = new Float64Array(length);
      for (const cents of [-7, 0, 7]) {
        const fc = f * 2 ** (cents / 1200);
        for (let k = 1; k <= 9; k++) {
          const level = (k < 7 ? 1 : 0.5) / k / 3;
          for (let i = 0; i < length; i++) y[i] += Math.sin(TAU * fc * k * (i / rate) + k * cents) * level;
        }
      }
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        y[i] *= 0.6 * attack(t, 0.35) * release(t, held, 0.5);
      }
      return y;
    },
  },
  shaker: {
    about: 'a soft tick of noise (no pitch)',
    ring: 1.2,
    note({ length }, { rate, normal }) {
      const y = sosfilt(butter(2, 6000, 'high', rate), noise(length, normal));
      for (let i = 0; i < length; i++) y[i] *= Math.exp(-i / rate / 0.035) * 0.5;
      return y;
    },
  },
  box: {
    about: "music box: a sine with the tine's out-of-tune overtone at the strike, dying quickly",
    ring: 1.2,
    note({ f, length }, { rate }) {
      const y = new Float64Array(length);
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        const phase = TAU * f * t;
        const tone =
          Math.sin(phase) + 0.25 * Math.sin(5.4 * phase) * Math.exp(-t / 0.08) + 0.1 * Math.sin(2 * phase);
        y[i] = tone * attack(t, 0.004) * Math.exp(-t / 0.7);
      }
      return y;
    },
  },
  pad: {
    about: 'a slow soft pad: almost a pure sine',
    ring: 1.2,
    note({ f, held, length }, { rate }) {
      const y = new Float64Array(length);
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        const phase = TAU * f * t;
        const tone = Math.sin(phase) + 0.06 * Math.sin(2 * phase) + 0.03 * Math.sin(3 * phase);
        y[i] = tone * attack(t, 0.15) * release(t, held, 0.35);
      }
      return y;
    },
  },
  sleigh: {
    about: 'sleigh bells: seven small high bells rattling for a moment (no pitch)',
    ring: 1.2,
    note({ length }, { rate, random }) {
      const bells = Array.from({ length: 7 }, () => 2600 + 3400 * random());
      const phases = Array.from({ length: 7 }, () => random() * 6.28);
      const delays = Array.from({ length: 7 }, () => random() * 0.03);
      const y = new Float64Array(length);
      for (let b = 0; b < 7; b++) {
        for (let i = Math.ceil(delays[b] * rate); i < length; i++) {
          const t = i / rate - delays[b];
          y[i] += (Math.sin(TAU * bells[b] * t + phases[b]) * Math.exp(-t / 0.09) * 0.8) / 7;
        }
      }
      return y;
    },
  },
};

/**
 * The usual effects for these sounds, used when a MIDI file is rendered straight onto them: every track
 * through the sound chip, then the whole mix in a hall, with a slow pitch drift, through a television of
 * that era (lighter than the muffled sets of the decade before). A song module writes its own mix instead.
 */
export function chain(trackNames) {
  return {
    effects: Object.fromEntries(trackNames.map((name) => [name, [chip({ rate: 32000 })]])),
    master: [
      hall({ wet: 0.28, seconds: 1.9 }),
      wow({ cents: 8 }),
      hiss({ level: -44.5 }),
      tv({ sub: -12, muffle: -36, width: 0.9, ratio: 2, drive: 0.98 }),
    ],
  };
}
