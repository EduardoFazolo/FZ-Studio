// Hall: a large generated concert hall, the kind of reverb early game consoles and digital synthesizers had.
//
// A short silence, then a dense tail of noise that dies away over `seconds`, a little dark. The hall is
// added under the dry sound, at a level that follows the sound's own average level.
//
// As it comes, it is 20 ms of silence and a soft low-pass at 3.5 kHz. The other settings shape the tail
// (how dark, a top that dies sooner than the body, one shared tail in the lows) and how the dry sound and
// the hall are balanced, which can change over time.
import { butter, sosfilt, gaussian, rms, quarterTurn, curveAt } from '../core/dsp.js';
import { convolveStereo } from './reverb.js';
import { turnsOf } from './turns.js';

function hallIR(rate, { seconds, seed, before, rise, dark, slope, lows, turn, top }) {
  const normal = gaussian(seed);
  const n = Math.floor(seconds * rate);
  const delay = Math.floor(before * rate);
  let raw = [new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) {
    raw[0][i] = normal();
    raw[1][i] = normal();
  }
  if (lows) {
    // under `lows` Hz both sides get the left side's tail; the right side's copy is turned by `turn`
    const shared = sosfilt(butter(2, lows, 'low', rate), raw[0]);
    const quarter = turn ? quarterTurn(shared) : null;
    raw = raw.map((side, c) => {
      const rest = sosfilt(butter(2, lows, 'high', rate), side);
      for (let i = 0; i < n; i++) {
        rest[i] += c && turn ? Math.cos(turn) * shared[i] + Math.sin(turn) * quarter[i] : shared[i];
      }
      return rest;
    });
  }
  const dying = (side, over) => side.map((v, i) => v * Math.exp((-6.9 * i) / rate / over));
  const tails = raw.map((side) => {
    const tail = sosfilt(butter(slope, dark, 'low', rate), dying(side, seconds));
    if (top) {
      const above = sosfilt(butter(2, [dark, top.to], 'band', rate), dying(side, top.seconds));
      for (let i = 0; i < n; i++) tail[i] += top.level * above[i];
    }
    const swell = Math.floor(rise * rate);
    for (let i = 0; i < swell; i++) tail[i] *= i / (swell - 1);
    return tail;
  });
  const energies = tails.map((tail) => tail.reduce((sum, v) => sum + v * v, 0));
  // Two tails of their own are brought to the same level. With shared lows they are left as they come out
  // (the left a little under the right: its own lows meet the shared ones and partly cancel where they cross).
  if (lows) energies.fill((energies[0] + energies[1]) / 2);
  return tails.map((tail, c) => {
    const ir = new Float64Array(delay + n);
    for (let i = 0; i < n; i++) ir[delay + i] = tail[i] / Math.sqrt(energies[c]);
    return ir;
  });
}

/**
 *   wet      level of the hall against the dry sound (0.28: the hall is 11 dB under it)
 *   seconds  how long the hall takes to die away
 *   dry      level of the dry sound (1: left as it is)
 *            wet and dry can each be a drawn curve [[seconds, level], ...] instead of a number: the
 *            balance then changes over the piece (more hall is further away, less is nearer)
 *   before   seconds of silence before the hall starts
 *   rise     seconds over which the hall fades in at its start (0: it starts at once)
 *   dark     Hz above which the hall is cut
 *   slope    how steeply: 1 = 6 dB per octave, 2 = 12
 *   top      { to, seconds, level }: the band from `dark` up to `to` Hz is added back at `level`, dying
 *            over its own `seconds` (shorter than the body: the top goes first, as in a big soft room)
 *   lows     Hz under which the two sides share one tail instead of each having its own (null: they do not)
 *   turn     radians the right side's shared lows are turned: wide lows that do not cancel in mono
 */
export function hall({
  wet = 0.28,
  seconds = 1.9,
  seed = 3,
  dry = 1,
  before = 0.02,
  rise = 0,
  dark = 3500,
  slope = 1,
  top = null,
  lows = null,
  turn = 0,
} = {}) {
  const at = (level, t) => (typeof level === 'number' ? level : curveAt(level, t));
  return {
    name: 'hall',
    params: { wet, seconds, dry, before, rise, dark, slope, top, lows, turn, seed },
    apply(input, rate, context) {
      const tail = convolveStereo(
        input,
        hallIR(rate, { seconds, seed, before, rise, dark, slope, lows, turn, top }),
      );
      if (typeof wet === 'number' && typeof dry === 'number') {
        const g = (wet * rms(...input)) / (rms(...tail) + 1e-12);
        return input.map((x, c) => Float32Array.from(x, (v, i) => dry * v + g * tail[c][i]));
      }
      // a balance that changes over the piece (in a loop: over each turn of it)
      const { one } = turnsOf(input[0].length, context);
      const match = rms(...input) / (rms(...tail) + 1e-12);
      const dryAt = Float64Array.from({ length: one }, (_, i) => at(dry, i / rate));
      const wetAt = Float64Array.from({ length: one }, (_, i) => at(wet, i / rate) * match);
      return input.map((x, c) =>
        Float32Array.from(x, (v, i) => dryAt[i % one] * v + wetAt[i % one] * tail[c][i]),
      );
    },
  };
}
