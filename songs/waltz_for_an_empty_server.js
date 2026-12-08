// "Waltz for an Empty Server": an original piece for the physics guitar.
// 3/4, E minor, slow. Open-string chords (the G and B strings ring under everything) with the melody alone
// on the high E string, so it can climb to the 12th fret while the chords stay open.
import { build } from './lib/guitar.js';

export const meta = { title: 'Waltz for an Empty Server', bpm: 66 };

// grips: { string: fret } and the thumb's bass string
const Em = { ch: { 5: 0, 3: 0, 2: 0, 1: 0 }, bass: 5 };
const Cadd9 = { ch: { 4: 3, 3: 0, 2: 0, 1: 0 }, bass: 4 };
const Am = { ch: { 4: 0, 2: 0, 1: 0 }, bass: 4 };
const B7 = { ch: { 4: 2, 3: 1, 2: 2, 1: 0 }, bass: 4 };
const GD = { ch: { 3: 0, 2: 0, 1: 0 }, bass: 3 };

// a bar: a grip plus its melody on the high E string, written [beat, fret, length?]
const bar = (grip, melody) => ({ ...grip, mel: melody.map(([b, f, d]) => [b, 0, f, d]) });

const A = [
  bar(Em, [[0, 7], [2, 5]]),
  bar(Cadd9, [[0, 3], [1.5, 5], [2, 7]]),
  bar(Am, [[0, 8], [2, 7]]),
  bar(B7, [[0, 2], [1.5, 0], [2, 2]]),
  bar(Em, [[0, 0], [1, 3], [2, 7]]),
  bar(Cadd9, [[0, 7], [1.5, 5], [2, 3]]),
  bar(Am, [[0, 5], [1, 3], [2, 2]]),
  bar(Em, [[0, 0, 2.6]]),
];
const B = [
  bar(Em, [[0, 12], [1.5, 10], [2, 7]]),
  bar(Am, [[0, 8], [1, 7], [2, 5]]),
  bar(GD, [[0, 7], [1.5, 10], [2, 7]]),
  bar(Cadd9, [[0, 7], [2, 5]]),
  bar(Em, [[0, 12], [1, 10], [2, 12]]),
  bar(Am, [[0, 8], [1.5, 10], [2, 8]]),
  bar(B7, [[0, 2], [1.5, 0], [2, 2]]),
  bar(Em, [[0, 0, 2.6]]),
];
// two bars of chords alone, A, B, A again without its last bar, a last chord
const BARS = [{ ...Em }, { ...Cadd9 }, ...A, ...B, ...A.slice(0, 7), { ...Em, mel: [[0, 0, 0]] }];

// [beat, string or 'bass', loudness]
const WALTZ = [[0, 'bass', 1], [1, 3, 0.75], [1.5, 2, 0.68], [2, 1, 0.72], [2.5, 2, 0.62]];
const LAST_CHORD = [[0, 'bass', 1.05], [0.1, 3, 0.8], [0.2, 2, 0.75], [0.3, 1, 0.75]];
const pattern = (_bar, i) => (i === BARS.length - 1 ? LAST_CHORD : WALTZ);

function notes() {
  const { notes: out, end } = build(BARS, pattern, {
    beats: 3,
    swell: (i) => (i < 2 ? 0.85 : i >= 10 && i < 18 ? 1.08 : 1),
  });
  // three natural harmonics to finish
  [[2, 12], [1, 12], [0, 12]].forEach(([s, f], k) => out.push({ b: end + 0.5 + k * 1.3, s, f, tech: 'harm', r: 'm', v: 0.85 }));
  return out;
}

export const tracks = {
  guitar: { instrument: 'guitar', seed: 21, tail: 7, notes },
};
