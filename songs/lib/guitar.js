// Helpers for writing guitar songs as notes (the note format is described in instruments/physics/guitar/perform.js).

export { rng } from '../../instruments/physics/guitar/src/util.js'; // seeded random numbers: rng(seed)() -> 0..1

export const OPEN = [64, 59, 55, 50, 45, 40]; // MIDI note of each open string, string 0 (high E) to 5 (low E)
const NOTE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

/** MIDI number of a note name: midi('E4') -> 64 */
export const midi = (name) => 12 * (+name.slice(-1) + 1) + NOTE[name.slice(0, -1)];

/** [string, fret] for a note name on a given string: on(0, 'G4') -> [0, 3] */
export const on = (string, name) => {
  const fret = midi(name) - OPEN[string];
  if (fret < 0 || fret > 19) throw new Error(`${name} is not on string ${string}`);
  return [string, fret];
};

/**
 * A fingerstyle song from bars. A bar is
 *   { ch: grip { string: fret }, bass: string, alt?: string, mel: [[beat, string, fret, length?, tech?, loudness?]], beats? }
 * pattern(bar, i) gives one bar's accompaniment: [[beat, string | 'bass' | 'alt', loudness, finger?]].
 * The grip goes down with the bar. The melody owns its string from its first note to the end of the bar:
 * the accompaniment leaves that string alone.
 *   opts.beats  beats per bar (default 4)
 *   opts.early  { barIndex: beats } puts that bar's grip down early (before a long jump)
 *   opts.swell  (barIndex, bar) -> loudness factor for the bar
 * Returns { notes, end } where end is the beat after the last bar.
 */
export function build(bars, pattern, { start = 0, beats = 4, early = {}, swell = () => 1 } = {}) {
  const out = [];
  let b0 = start;
  bars.forEach((bar, i) => {
    const length = bar.beats ?? beats;
    const grip = bar.ch;
    const loud = swell(i, bar);
    const placeAt = b0 - (early[i] || 0);

    // first beat of the bar on which the melody takes each string
    const melodyFrom = {};
    for (const [beat, s] of bar.mel || []) melodyFrom[s] = Math.min(melodyFrom[s] ?? 99, beat);

    // a string the melody starts the bar on belongs to the melody: it is not placed with the grip
    for (const [s, f] of Object.entries(grip)) {
      if (!(melodyFrom[s] < 0.01)) out.push({ b: placeAt, s: +s, f, tech: 'place' });
    }

    for (const [beat, which, v = 1, finger] of pattern(bar, i)) {
      if (beat >= length) continue;
      const s = which === 'bass' ? bar.bass : which === 'alt' ? (bar.alt ?? bar.bass) : which;
      if (!(s in grip) || (s in melodyFrom && beat >= melodyFrom[s] - 0.01)) continue;
      const thumb = which === 'bass' || which === 'alt';
      out.push({ b: b0 + beat, s, f: grip[s], r: thumb ? 'b' : 'c', v: v * loud, ...(finger ? { finger } : {}) });
    }

    const accompanied = new Set(
      out.filter((x) => x.r && x.r !== 'm' && x.b >= b0).map((x) => Math.round(x.b * 100)),
    );
    for (const [beat, s, f, d, tech, v = 1] of bar.mel || []) {
      // a melody note on a beat the accompaniment also plays: ring finger (a) on the top two strings,
      // middle finger (m) on the G string
      const together = accompanied.has(Math.round((b0 + beat) * 100)) && s <= 2;
      const finger = together ? (s <= 1 ? 'a' : 'm') : undefined;
      out.push({
        b: b0 + beat,
        s,
        f,
        r: 'm',
        v: v * loud,
        ...(d ? { d } : {}),
        ...(tech ? { tech } : {}),
        ...(finger ? { finger } : {}),
      });
    }
    b0 += length;
  });
  return { notes: out, end: b0 };
}
