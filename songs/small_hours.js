// "Small Hours": an original piece that uses both kinds of instrument and the effects.
//   guitar  physics: computed, no recordings. Fingerpicked chords all the way through.
//   cellos  sampled: a recorded cello section holds the bass note of each bar.
//   flute   sampled: a recorded flute plays the tune the second time round.
// The two sampled tracks are put in a small room (an effect). The guitar is left exactly as it was computed.
//
// Before rendering, get the recordings:   fz samples fetch cellos flute
import { build } from './lib/guitar.js';
import { room } from '../effects/index.js';

export const meta = { title: 'Small Hours', bpm: 76 };

// ---- guitar: grips { string: fret } and the thumb's two bass strings ---------------------------------------
const Am = { ch: { 4: 0, 3: 2, 2: 2, 1: 1 }, bass: 4, alt: 3 };
const C = { ch: { 4: 3, 3: 2, 2: 0, 1: 1 }, bass: 4, alt: 3 };
const G = { ch: { 5: 3, 4: 2, 3: 0, 2: 0, 1: 0 }, bass: 5, alt: 3 };
const Em = { ch: { 5: 0, 4: 2, 3: 2, 2: 0, 1: 0 }, bass: 5, alt: 3 };
const Dm = { ch: { 3: 0, 2: 2, 1: 3, 0: 1 }, bass: 3, alt: 2 };

const ROUND = [Am, C, G, Em, Am, Dm, Em, Am];
const BARS = [...ROUND, ...ROUND, Am]; // twice round, then a last chord

// [beat, string or 'bass' / 'alt', loudness]
const PICKING = [[0, 'bass', 1], [0.5, 2, 0.6], [1, 1, 0.65], [1.5, 2, 0.6], [2, 'alt', 0.85], [2.5, 2, 0.6], [3, 1, 0.65], [3.5, 2, 0.6]];
const LAST_CHORD = [[0, 'bass', 1.05], [0.08, 3, 0.8], [0.16, 2, 0.75], [0.24, 1, 0.75]];

const guitarNotes = () =>
  build(BARS, (_bar, i) => (i === BARS.length - 1 ? LAST_CHORD : PICKING), {
    swell: (i) => (i < 8 ? 0.9 : 1), // a little louder the second time
  }).notes;

// ---- cellos: the root of each bar, held for the whole bar --------------------------------------------------
const ROOTS = ['A2', 'C3', 'G2', 'E2', 'A2', 'D3', 'E2', 'A2'];
const celloNotes = () =>
  [...ROOTS, ...ROOTS, 'A2'].map((m, bar) => ({ b: bar * 4, d: bar === 16 ? 6 : 3.9, m, v: bar < 8 ? 0.8 : 1 }));

// ---- flute: the tune, bar by bar, [beat, note, beats]. It comes in the second time round. ------------------
const TUNE = [
  [[0, 'E5', 2], [2, 'C5', 1], [3, 'D5', 1]],
  [[0, 'E5', 1.5], [1.5, 'G5', 0.5], [2, 'E5', 2]],
  [[0, 'D5', 2], [2, 'B4', 1], [3, 'D5', 1]],
  [[0, 'E5', 3]],
  [[0, 'A5', 1.5], [1.5, 'G5', 0.5], [2, 'E5', 2]],
  [[0, 'F5', 2], [2, 'D5', 1], [3, 'F5', 1]],
  [[0, 'E5', 2], [2, 'D5', 1], [3, 'B4', 1]],
  [[0, 'A4', 4]],
];
const fluteNotes = () =>
  TUNE.flatMap((bar, i) => bar.map(([beat, m, d]) => ({ b: (8 + i) * 4 + beat, d: d * 0.95, m })));

export const tracks = {
  guitar: { instrument: 'guitar', seed: 12, tail: 6, notes: guitarNotes },
  cellos: { instrument: 'sampler', sound: 'cellos', release: 1.2, notes: celloNotes },
  flute: { instrument: 'sampler', sound: 'flute', release: 0.4, pan: 0.2, notes: fluteNotes },
};

export const mix = {
  faders: { cellos: -9, flute: -7 }, // dB
  effects: {
    cellos: [room({ depth: 0.7 })], // further back
    flute: [room({ depth: 0.45 })],
  },
};

export const sections = [
  { beat: 0, name: 'guitar and cellos' },
  { beat: 32, name: 'the flute comes in' },
  { beat: 64, name: 'last chord' },
];
