// The soft family: three plain, soft sounds for slow loops, each a sine with a little on top.
// They are meant to go through a slow pitch drift and an old television (see `chain`), which is where
// their character comes from.
//
// Options of every sound here (in cents, hundredths of a semitone):
//   slide   each note starts this far off its pitch and glides in (about 80 ms)
//   droop   each note sags this far by its end
import { wow } from '../../effects/wow.js';
import { hiss } from '../../effects/hiss.js';
import { buzz } from '../../effects/buzz.js';
import { tv } from '../../effects/tv.js';

const TAU = 2 * Math.PI;
const attack = (t, seconds) => Math.min(t / seconds, 1);
const release = (t, held, seconds) => (t < held ? 1 : Math.exp(-(t - held) / seconds));

/**
 * A sound from its wave and its loudness over time.
 *   wave(phase, t)  the wave at an angle of the note's cycle
 *   level(t, held)  how loud it is t seconds in
 */
function sound(name, about, wave, level) {
  return {
    about,
    ring: 1.0,
    note({ f, held, length }, { rate, options }) {
      for (const option of Object.keys(options)) {
        if (option !== 'slide' && option !== 'droop')
          throw new Error(`soft.${name} has no option "${option}". It takes: slide, droop`);
      }
      const { slide = 0, droop = 0 } = options;
      const y = new Float64Array(length);
      let turned = 0;
      for (let i = 0; i < length; i++) {
        const t = i / rate;
        let phase = TAU * f * t;
        if (slide || droop) {
          const sag = Math.min(Math.max((t - 0.6 * held) / (0.4 * held + 0.2), 0), 1);
          const cents = slide * Math.exp(-t / 0.08) + droop * sag;
          turned += (f * 2 ** (cents / 1200)) / rate;
          phase = TAU * turned;
        }
        y[i] = wave(phase, t) * level(t, held);
      }
      return y;
    },
  };
}

export const about = 'three plain soft sounds for slow loops: a pad, a music box, soft keys';

export const sounds = {
  pad: sound(
    'pad',
    'a slow soft pad: almost a pure sine, 150 ms to come in',
    (p) => Math.sin(p) + 0.06 * Math.sin(2 * p) + 0.03 * Math.sin(3 * p),
    (t, held) => attack(t, 0.15) * release(t, held, 0.35),
  ),
  box: sound(
    'box',
    "music box: a sine with the tine's out-of-tune overtone at the strike, dying quickly",
    (p, t) => Math.sin(p) + 0.25 * Math.sin(5.4 * p) * Math.exp(-t / 0.08) + 0.1 * Math.sin(2 * p),
    (t) => attack(t, 0.004) * Math.exp(-t / 0.7),
  ),
  keys: sound(
    'keys',
    'soft keys: a sine with a second harmonic that fades in a third of a second, dying over a second',
    (p, t) => Math.sin(p) + 0.2 * Math.sin(2 * p) * Math.exp(-t / 0.3) + 0.08 * Math.sin(3 * p),
    (t, held) => attack(t, 0.03) * Math.exp(-t / 1.2) * release(t, held, 0.25),
  ),
};

/**
 * The usual mix for these sounds, used when a MIDI file is rendered straight onto them: the whole mix
 * drifting in pitch like a worn tape, then through an old television, with the set's own faint hiss and
 * mains hum under the music.
 * settings: wow (cents of drift), sub and muffle (the television's bass and treble, see tv), width,
 * worn (0..1: how far gone the set is: more distortion, more hiss and hum; 0: none of the three).
 */
export function chain(
  trackNames,
  tracks = {},
  { wow: cents = 14, sub = -14, muffle = -48, width = 0.5, worn = 0.6 } = {},
) {
  const master = [];
  if (cents) master.push(wow({ cents, fast: 0.3 }));
  if (worn) {
    const quieter = 20 * Math.log10(worn);
    master.push(hiss({ level: +(-30 + quieter).toFixed(1) }), buzz({ level: +(-38 + quieter).toFixed(1) }));
  }
  master.push(tv({ sub, muffle, width, ratio: 2.5, drive: 1 + 0.8 * worn }));
  return { effects: {}, master };
}
