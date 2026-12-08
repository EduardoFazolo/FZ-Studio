// "Last One Online": an original piece for the physics guitar.
// 4/4, A Dorian, Travis picking: the thumb walks between two bass strings on every beat, the fingers fill
// the off-beats, and the melody sits on top on the high E string. The middle part moves up to frets 5-7.
import { build } from './lib/guitar.js';

export const meta = { title: 'Last One Online', bpm: 84 };

// grips: { string: fret }, the thumb's main bass string and the one it alternates with
const Am = { ch: { 4: 0, 3: 2, 2: 2, 1: 1 }, bass: 4, alt: 3 };
const D = { ch: { 4: 0, 3: 0, 2: 2, 1: 3 }, bass: 3, alt: 4 };
const C = { ch: { 4: 3, 3: 2, 2: 0, 1: 1 }, bass: 4, alt: 3 };
const G = { ch: { 5: 3, 4: 2, 3: 0, 2: 0, 1: 0 }, bass: 5, alt: 3 };
const Em = { ch: { 5: 0, 4: 2, 3: 2, 2: 0, 1: 0 }, bass: 5, alt: 3 };
const AmHi = { ch: { 4: 0, 3: 7, 2: 5, 1: 5 }, bass: 4, alt: 3 };
const DHi = { ch: { 4: 0, 3: 7, 2: 7, 1: 7 }, bass: 3, alt: 4 };

// a bar: a grip plus its melody, written [beat, fret, length?, string = 0]
const bar = (grip, melody) => ({ ...grip, mel: melody.map(([b, f, d, s = 0]) => [b, s, f, d]) });

const A = [
  bar(Am, [[0, 5], [1.5, 3], [2.5, 0], [3, 3]]),
  bar(D, [[0, 2], [1.5, 0], [2, 2], [3.5, 0]]),
  bar(Am, [[0, 3], [1.5, 0], [3, 1, null, 1]]),
  bar(D, [[0, 3, 2, 1], [2.5, 0], [3, 2]]),
  bar(C, [[0, 3], [1.5, 0], [2.5, 3], [3.5, 5]]),
  bar(G, [[0, 3], [1.5, 2], [2, 0, 1.5]]),
  bar(Em, [[0, 2], [1.5, 3], [2.5, 2], [3, 0]]),
  bar(Am, [[0, 0, 3]]),
];
const HIGH = [
  bar(AmHi, [[0, 8], [1.5, 7], [2.5, 5], [3, 7]]),
  bar(DHi, [[0, 10], [1.5, 8], [2, 7], [3.5, 8]]),
  bar(AmHi, [[0, 8, 1.5], [1.5, 7], [2.5, 5], [3, 7]]),
  bar(DHi, [[0, 8], [1.5, 7, 2]]),
];
// two bars of picking alone, the tune, the high part, the tune's second half, a last chord
const BARS = [{ ...Am }, { ...D }, ...A, ...HIGH, ...A.slice(4, 7), { ...Am, mel: [[0, 0, 0]] }];

// [beat, string or 'bass' / 'alt', loudness]
const TRAVIS = [[0, 'bass', 1], [0.5, 2, 0.6], [1, 'alt', 0.82], [1.5, 1, 0.62], [2, 'bass', 0.95], [2.5, 2, 0.6], [3, 'alt', 0.82], [3.5, 1, 0.62]];
const LAST_CHORD = [[0, 'bass', 1.05], [0.08, 3, 0.8], [0.16, 2, 0.75], [0.24, 1, 0.75]];

function pattern(_bar, i) {
  if (i === BARS.length - 1) return LAST_CHORD;
  // before a jump up or down the neck the last pinch is left out: the hand is travelling
  if (i === 9 || i === 13) return TRAVIS.filter(([beat]) => beat < 3.5);
  return TRAVIS;
}

function notes() {
  const { notes: out, end } = build(BARS, pattern, {
    early: { 10: 0.4, 14: 0.4 },
    swell: (i) => (i < 2 ? 0.85 : i >= 10 && i < 14 ? 1.07 : 1),
  });
  // two natural harmonics to finish
  [[2, 12], [0, 12]].forEach(([s, f], k) => out.push({ b: end + 0.5 + k * 1.5, s, f, tech: 'harm', r: 'm', v: 0.85 }));
  return out;
}

export const tracks = {
  guitar: { instrument: 'guitar', seed: 33, tail: 6, notes },
};
