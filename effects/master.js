// Master: the last steps before a finished mix, in one effect, for the whole mix (`mix.master`).
//
// In order:
//   1. a compressor that pulls the loud and the soft a little closer together (see compress)
//   2. nothing below `low` Hz, and a softer top: a shelf of `top` dB from 6.5 kHz up (see eq)
//   3. everything under `mono` Hz in the centre (see monoBelow)
//   4. the average brought to `level`, and a limiter at `ceiling` (see limit)
// A step set to null is left out. The compressor's threshold is an absolute level, so how much it does
// depends on how loud the tracks are.
import { compress } from './compress.js';
import { eq } from './eq.js';
import { monoBelow } from './mono_below.js';
import { limit } from './limit.js';

/**
 *   threshold, ratio, attack, release  the compressor (threshold null: none)
 *   low      Hz below which everything is cut, 18 dB per octave (null: no cut)
 *   top      dB from 6.5 kHz up (0: untouched)
 *   mono     Hz below which the two sides become one (null: left as it is)
 *   level    average level, dB below full scale (rms), the mix is brought to before the limiter (null: as it is)
 *   ceiling  dB below full scale no sample may pass (null: no limiter)
 */
export function master({
  threshold = -14,
  ratio = 2,
  attack = 0.01,
  release = 0.15,
  low = 30,
  top = -3.5,
  mono = 140,
  level = -19,
  ceiling = -1.5,
} = {}) {
  const steps = [];
  if (threshold !== null) steps.push(compress({ threshold, ratio, attack, release }));
  const bands = [];
  if (low !== null) bands.push({ highpass: low, order: 3 });
  if (top) bands.push({ highShelf: 6500, db: top });
  if (bands.length) steps.push(eq(bands));
  if (mono !== null) steps.push(monoBelow({ hz: mono }));
  if (ceiling !== null) steps.push(limit({ ceiling, level }));
  return {
    name: 'master',
    params: { threshold, ratio, attack, release, low, top, mono, level, ceiling },
    apply(stereo, rate, context) {
      return steps.reduce((sound, step) => step.apply(sound, rate, context), stereo);
    },
  };
}
