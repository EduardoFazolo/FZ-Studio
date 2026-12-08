// Effects that act at given times (a fade, a cut, a slide) are told those times in seconds from the start of
// the mix. When the song is a loop an effect is handed three turns of it end to end (see circular() in
// core/timing.js): the times then have to fall in every turn.

/** The sample at which each turn of the piece starts, and the length of one turn in samples. */
export function turnsOf(length, { turns = 1 } = {}) {
  const one = Math.floor(length / turns);
  return { one, starts: Array.from({ length: turns }, (_, k) => k * one) };
}
