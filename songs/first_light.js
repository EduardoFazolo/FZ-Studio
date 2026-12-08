// "First Light": a short original fingerstyle study that exercises the physics guitar:
// arpeggios with a ringing bass, a slide, a hammer-on and pull-off, a rolled chord and natural harmonics.
// It only tells the hands what to do; every sound is made by the physics.
//
// This song drives the hands itself (track.play). See AGENTS.md, "Two ways to write a guitar part".
import { rng } from './lib/guitar.js';

const SHAPES = {
  // string (0 = high E) -> fret
  Am: { 4: 0, 3: 2, 2: 2, 1: 1, 0: 0 },
  F: { 3: 3, 2: 2, 1: 1, 0: 0 },
  C: { 4: 3, 3: 2, 2: 0, 1: 1, 0: 0 },
  G: { 5: 3, 4: 2, 3: 0, 2: 0, 1: 0, 0: 3 },
  Dm: { 3: 0, 2: 2, 1: 3, 0: 1 },
  E: { 5: 0, 4: 2, 3: 2, 2: 1, 1: 0, 0: 0 },
};
// each bar: chord, then eight eighth-notes: string, or [string, fret, technique]
const BARS = [
  ['Am', 4, 2, 1, 0, 1, 2, 0, 1],
  ['F', 3, 2, 1, [0, 1], 1, 2, 0, 1],
  ['C', 4, 2, 1, [0, 3], 1, 2, 0, 1],
  ['G', 5, 2, 1, 0, 1, 2, [0, 1], 1],
  ['Am', 4, 2, 1, 0, 1, 2, [0, 3, 'slide5'], 1],
  ['Dm', 3, 2, 1, 0, 1, 2, [0, 1, 'hammer3'], 1],
  ['E', 5, 3, 2, 1, 2, 3, 0, 2],
];
const BPM = 72;
export const meta = { title: 'First Light', bpm: BPM };

/** schedule the whole piece on the player `g`, starting at time t0 (s). Returns its end time. */
function play(g, t0) {
  const beat = 60 / BPM,
    e = beat / 2,
    r = rng(3);
  const hum = (ms) => ((r() - 0.5) * 2 * ms) / 1000;
  const prep = 0.02; // the left hand lands a little before the right hand plays
  BARS.forEach(([chord, ...slots], bi) => {
    const tb = t0 + bi * 4 * beat,
      shape = SHAPES[chord];
    g.at(Math.max(0, tb - prep), () => {
      for (let s = 0; s < 6; s++) g.fret(s, shape[s] ?? 0);
    });
    const swell = 0.85 + 0.3 * Math.sin((Math.PI * (bi + 0.5)) / BARS.length); // gentle arch over the piece
    slots.forEach((slot, i) => {
      const [s, f, tech] = Array.isArray(slot) ? slot : [slot, undefined, undefined];
      const t = tb + i * e + hum(7),
        bass = i === 0;
      if (f !== undefined) {
        g.at(t - 0.06, () => g.fret(s, f));
        // the melody note rings until that string is played again in the bar (then the chord's note comes back); else until the bar changes
        const nxt = slots.findIndex((x, k) => k > i && (Array.isArray(x) ? x[0] : x) === s);
        if (nxt > 0 && !Array.isArray(slots[nxt])) g.at(tb + nxt * e - 0.06, () => g.fret(s, shape[s] ?? 0));
      }
      const accent = bass ? 1.25 : i === 4 ? 1.0 : 0.82,
        force = swell * accent * (0.95 + 0.25 * r());
      g.at(t, () =>
        g.pluck(
          s,
          bass
            ? { force: force * 1.15, nail: 0.15, from: 0.15, angle: 12 } // thumb: flesh, nearly parallel to the top
            : { force: force * 0.8, nail: 0.55, from: 0.115 + 0.02 * r(), angle: 32 },
        ),
      );
      if (tech === 'slide5') g.at(t + 0.16, () => g.slide(s, 5, 0.13));
      if (tech === 'hammer3') {
        g.at(t + 0.2, () => g.hammer(s, 3));
        g.at(t + 0.48, () => g.pullOff(s, 1));
      }
    });
  });
  // ending: rolled A minor, then three natural harmonics at the 12th fret
  let t = t0 + BARS.length * 4 * beat;
  g.at(t - prep, () => {
    for (let s = 0; s < 6; s++) g.fret(s, SHAPES.Am[s] ?? 0);
  });
  [4, 3, 2, 1, 0].forEach((s, i) =>
    g.at(t + i * 0.055, () => g.pluck(s, { force: 1.1 - 0.06 * i, nail: 0.2, from: 0.16, angle: 10 })),
  );
  t += 4 * beat;
  [2, 1, 0].forEach((s, i) => {
    const th = t + i * beat;
    g.at(th - 0.09, () => g.fret(s, 12, { touch: true }));
    g.at(th, () => g.pluck(s, { force: 0.9, nail: 0.7, from: 0.07, angle: 30 }));
    g.at(th + 0.11, () => g.fret(s, 0, { lift: 0.02 }));
  });
  return t + 5.5 * beat;
}

export const tracks = {
  guitar: { instrument: 'guitar', tail: 0, play },
};
