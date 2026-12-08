// "Paper Lanterns": an original example piece. It shows the three things FZ-Studio has, side by side:
//   physics   guitar       computed from the model, no recordings. Picking, then picking with a tune on top.
//   sampled   double_bass  a recorded double bass holds the root of each bar
//             violins      a recorded violin section holds two quiet notes per bar, the second time round
//             harp         a recorded harp answers the guitar's tune, the second time round
//   effects   room on the three sampled tracks, an echo on the harp. The guitar is left as computed.
//
// Get the recordings once:   fz samples fetch double_bass violins harp
// Render:                    fz render examples/paper_lanterns.js
import { build } from '../songs/lib/guitar.js';
import { room, echo } from '../effects/index.js';

export const meta = { title: 'Paper Lanterns', bpm: 80 };

// ---- guitar ------------------------------------------------------------------------------------------------
// grips { string: fret }, the thumb's main bass string and the one it alternates with
const Em = { ch: { 5: 0, 4: 2, 3: 2, 2: 0, 1: 0 }, bass: 5, alt: 3 };
const C = { ch: { 4: 3, 3: 2, 2: 0, 1: 1 }, bass: 4, alt: 3 };
const G = { ch: { 5: 3, 4: 2, 3: 0, 2: 0, 1: 0 }, bass: 5, alt: 3 };
const D = { ch: { 4: 0, 3: 0, 2: 2, 1: 3 }, bass: 3, alt: 4 };
const Am = { ch: { 4: 0, 3: 2, 2: 2, 1: 1 }, bass: 4, alt: 3 };

// a bar: a grip plus its tune on the high E string, written [beat, fret, length?]
const bar = (grip, tune = []) => ({ ...grip, mel: tune.map(([b, f, d]) => [b, 0, f, d]) });

const ROUND = [Em, C, G, D, Em, Am, C, D];
const TUNE = [
  [[0, 3], [2, 2], [3, 0]],
  [[0, 0], [1.5, 3], [2.5, 0]],
  [[0, 3, 2], [2.5, 2], [3, 3]],
  [[0, 2, 2], [2, 0], [3, 2]],
  [[0, 3], [1.5, 2], [2, 0, 2]],
  [[0, 1], [1.5, 0], [2.5, 1], [3, 3]],
  [[0, 3, 2], [2, 0], [3, 0]],
  [[0, 2, 3]],
];
// once round with picking alone, once with the tune, then a last chord
const BARS = [...ROUND.map((grip) => bar(grip)), ...ROUND.map((grip, i) => bar(grip, TUNE[i])), bar(Em, [[0, 0]])];

// [beat, string or 'bass' / 'alt', loudness]
const PICKING = [[0, 'bass', 1], [0.5, 2, 0.6], [1, 'alt', 0.8], [1.5, 1, 0.62], [2, 'bass', 0.95], [2.5, 2, 0.6], [3, 'alt', 0.8], [3.5, 1, 0.62]];
const LAST_CHORD = [[0, 'bass', 1.05], [0.08, 3, 0.8], [0.16, 2, 0.75], [0.24, 1, 0.75]];

const guitarNotes = () =>
  build(BARS, (_bar, i) => (i === BARS.length - 1 ? LAST_CHORD : PICKING), {
    swell: (i) => (i < 8 ? 0.88 : 1),
  }).notes;

// ---- double bass: the root of each bar ---------------------------------------------------------------------
const ROOTS = ['E2', 'C2', 'G2', 'D2', 'E2', 'A2', 'C2', 'D2'];
const bassNotes = () => [...ROOTS, ...ROOTS, 'E2'].map((m, i) => ({ b: i * 4, d: i === 16 ? 6 : 3.8, m, v: i < 8 ? 0.85 : 1 }));

// ---- violins: two notes of each chord, held, from the second round -----------------------------------------
const PAD = [['G4', 'B4'], ['G4', 'C5'], ['G4', 'B4'], ['F#4', 'A4'], ['G4', 'B4'], ['A4', 'C5'], ['G4', 'C5'], ['F#4', 'A4']];
const violinNotes = () => [
  ...PAD.flatMap((pair, i) => pair.map((m) => ({ b: (8 + i) * 4, d: 3.9, m, v: 0.7 }))),
  { b: 64, d: 6, m: 'G4', v: 0.7 },
  { b: 64, d: 6, m: 'B4', v: 0.7 },
];

// ---- harp: a three-note answer in the second half of every other bar, second round -------------------------
const ANSWERS = { 9: ['E4', 'G4', 'C5'], 11: ['D4', 'F#4', 'A4'], 13: ['E4', 'A4', 'C5'], 15: ['D4', 'A4', 'D5'] };
const harpNotes = () => [
  ...Object.entries(ANSWERS).flatMap(([barIndex, names]) => names.map((m, k) => ({ b: barIndex * 4 + 2 + k * 0.5, d: 2, m, v: 0.9 }))),
  ...['E3', 'B3', 'E4', 'G4', 'B4', 'E5'].map((m, k) => ({ b: 64 + k * 0.12, d: 6, m, v: 0.8 })), // rolled with the last chord
];

export const tracks = {
  guitar: { instrument: 'guitar', seed: 21, tail: 6, notes: guitarNotes },
  double_bass: { instrument: 'sampler', sound: 'double_bass', release: 0.8, notes: bassNotes },
  violins: { instrument: 'sampler', sound: 'violins', attack: 0.6, release: 1.5, pan: -0.25, notes: violinNotes },
  harp: { instrument: 'sampler', sound: 'harp', pan: 0.3, notes: harpNotes },
};

export const mix = {
  faders: { double_bass: -8, violins: -11, harp: -6 }, // dB
  effects: {
    double_bass: [room({ depth: 0.5 })],
    violins: [room({ depth: 0.9 })], // far back
    harp: [room({ depth: 0.6 }), echo({ ms: 370, feedback: 0.3, wet: -12 })],
  },
};

export const sections = [
  { beat: 0, name: 'guitar and bass' },
  { beat: 32, name: 'tune, violins, harp' },
  { beat: 64, name: 'last chord' },
];
