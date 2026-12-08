// How long a note is computed for after it is let go.
//
// A sound names a `ring`: the seconds it expects to need. That used to be the note's whole life, so a sound
// that had not died away by then was cut off while still sounding. Now it is a first guess: a note still
// sounding at its end is computed again twice as long, until it has died away. A sound that is meant to
// stop dead (a riser, a sound played backwards) says `cut: true` and is left as it is.

const QUIET = 0.01; // a note has died away when it is 40 dB below its loudest
const CUT = 0.1; // within 20 dB of its loudest at its end: it was chopped off
const LONGEST = 16; // times the sound's own ring, at most

/** Level in the note's last 5 ms against its loudest (0..1). `out` is one channel or [left, right]. */
export function levelAtEnd(out, rate) {
  const channels = Array.isArray(out) ? out : [out];
  let top = 0,
    end = 0;
  for (const x of channels) {
    const from = Math.max(0, x.length - Math.floor(0.005 * rate));
    for (let i = 0; i < x.length; i++) {
      const a = Math.abs(x[i]);
      if (a > top) top = a;
      if (i >= from && a > end) end = a;
    }
  }
  return top > 0 ? end / top : 0;
}

/** A source of random numbers that can be drawn again from its start: a longer try gets the same numbers. */
function again(draw) {
  const kept = [];
  let at = 0;
  const next = () => {
    if (at === kept.length) kept.push(draw());
    return kept[at++];
  };
  next.rewind = () => (at = 0);
  return next;
}

/**
 * One note, computed until it has died away.
 *   make(length, ring, ctx)  the note's samples for that many samples (ring: the seconds after it is let go)
 *   ctx                      the sound's context; its random numbers are given again to each longer try
 *   memo                     an object kept for the whole track: a note starts at the length the note
 *                            before it needed, so most notes are computed once
 * Returns { out, chopped }: chopped is true when it still stops while clearly sounding.
 */
export function untilQuiet(make, { held, ring, rate, cut = false, ctx = {}, memo = {} }) {
  const random = ctx.random && again(ctx.random);
  const normal = ctx.normal && again(ctx.normal);
  const mine = { ...ctx, random, normal };
  let times = cut ? 1 : (memo.times ?? 1);
  let out = make(Math.floor((held + ring * times) * rate), ring * times, mine);
  let level = levelAtEnd(out, rate);
  while (!cut && ring > 0 && level > QUIET && times < LONGEST) {
    times *= 2;
    random?.rewind();
    normal?.rewind();
    const longer = make(Math.floor((held + ring * times) * rate), ring * times, mine);
    const now = levelAtEnd(longer, rate);
    if (now > 0.98 * level) {
      times /= 2; // it does not die away at all: more time will not help
      break;
    }
    out = longer;
    level = now;
  }
  memo.times = times;
  // a sound with no ring at all stops with its note on purpose
  return { out, chopped: !cut && ring > 0 && level > CUT };
}
