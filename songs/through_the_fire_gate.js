// "Through the Fire Gate": an original piece in a power-metal style (not a cover).
// Steel strings, a pick, 180 BPM, E harmonic minor (E F# G A B C D#).
// Palm-muted gallop riff -> lead melody -> triplet scale runs -> sweep-picked arpeggios -> the riff again
// -> an open E chord.
import { on } from './lib/guitar.js';

export const meta = { title: 'Through the Fire Gate', bpm: 180 };

// power chords on the three bass strings: { string: fret }
const POWER = { E: { 5: 0, 4: 2, 3: 2 }, C: { 5: 8, 4: 10, 3: 10 }, D: { 5: 10, 4: 12, 3: 12 }, B: { 5: 7, 4: 9, 3: 9 } };
const RIFF = ['E', 'C', 'D', 'B'];
// the gallop on the low string after each chord: [beat, loudness]
const GALLOP = [[0.5, 0.85], [0.75, 0.8], [1, 1], [1.5, 0.85], [1.75, 0.8], [2, 1], [2.5, 0.85], [2.75, 0.8], [3, 1], [3.5, 0.85], [3.75, 0.8]];

// the lead, on the high E string, bar by bar: [beat, note, beats]
const LEAD = [
  [[0, 'E5', 1], [1, 'D#5', 0.5], [1.5, 'E5', 0.5], [2, 'F#5', 1], [3, 'G5', 1]],
  [[0, 'A5', 1.5], [1.5, 'G5', 0.5], [2, 'F#5', 1], [3, 'E5', 1]],
  [[0, 'F#5', 1], [1, 'E5', 0.5], [1.5, 'F#5', 0.5], [2, 'G5', 1], [3, 'A5', 1]],
  [[0, 'F#5', 2], [2, 'G5', 0.5], [2.5, 'F#5', 0.5], [3, 'E5', 0.5], [3.5, 'D#5', 0.5]],
  [[0, 'E5', 1], [1, 'D#5', 0.5], [1.5, 'E5', 0.5], [2, 'F#5', 1], [3, 'G5', 1]],
  [[0, 'A5', 1.5], [1.5, 'G5', 0.5], [2, 'F#5', 1], [3, 'A5', 1]],
  [[0, 'G5', 1], [1, 'F#5', 0.5], [1.5, 'G5', 0.5], [2, 'A5', 1], [3, 'G5', 0.5], [3.5, 'F#5', 0.5]],
  [[0, 'E5', 2], [2, 'D#5', 1], [3, 'B4', 1]],
];

// E harmonic minor, three notes a string around frets 7-12, from the G string up to the high E: [string, fret]
const SCALE = [[3, 7], [3, 9], [3, 10], [2, 8], [2, 9], [2, 11], [1, 8], [1, 10], [1, 12], [0, 8], [0, 11], [0, 12]];

// sweep shapes: three strings plus a top note on the high E (hammered on, pulled back off): Em, C, Am7, B
const SWEEPS = [
  [[2, 12], [1, 12], [0, 12], [0, 15]],
  [[2, 12], [1, 13], [0, 12], [0, 15]],
  [[2, 14], [1, 13], [0, 12], [0, 15]],
  [[2, 11], [1, 12], [0, 11], [0, 14]],
];

let palm = []; // [beat, amount]: where the palm goes on and off the strings (filled by notes())

function notes() {
  const out = [];
  let b = 0;
  palm = [];

  const riff = (bars) => {
    palm.push([b, 0.35]);
    for (let i = 0; i < bars; i++) {
      const chord = POWER[RIFF[i % 4]];
      const root = chord[5];
      [5, 4, 3].forEach((s, k) => out.push({ b: b + k * 0.04, s, f: chord[s], r: 'c', v: 1.5, strum: true }));
      for (const [t, v] of GALLOP) out.push({ b: b + t, s: 5, f: root, r: 'b', v });
      b += 4;
    }
  };
  const place = (beat, list) => list.forEach(([s, f]) => out.push({ b: beat, s, f, tech: 'place' }));

  riff(4);
  palm.push([b - 0.1, 0]);

  // the lead, with the open low E struck under the first note of each bar
  LEAD.forEach((bar) => {
    out.push({ b, s: 5, f: 0, r: 'b', v: 0.9 });
    bar.forEach(([t, name, d]) => {
      const [s, f] = on(0, name);
      out.push({ b: b + t, s, f, r: 'm', v: 1, d: d * 0.95 });
    });
    b += 4;
  });

  // runs in triplets (9 notes a second): three-note groups up the scale, then down
  const run = [];
  for (let k = 0; k <= 7; k++) run.push(...SCALE.slice(k, k + 3).map((x, j) => [...x, j]));
  for (let k = 11; k >= 4; k--) run.push([...SCALE[k], 0], [...SCALE[k - 1], 1], [...SCALE[k - 2], 2]);
  run.pop(); // the last note is left out: the hand is already leaving for the 12th fret
  // each note is lifted as the next one comes
  run.forEach(([s, f, j], i) => out.push({ b: b + i / 3, s, f, r: 'm', v: j ? 0.85 : 1.05, d: 1 / 3 }));
  b += (run.length + 1) / 3;

  // sweeps: each shape up and back down in 16ths (one pick stroke across the strings each way).
  // The hand is on its way to the first shape during the run's last notes.
  place(b - 0.45, SWEEPS[0].slice(0, 3));
  SWEEPS.forEach((shape, n) => {
    const sequence = [...shape, shape[2], shape[1]];
    // The last 16th of each shape is left out: the hand moves to the next shape there.
    // Before the riff (a longer jump, to the open position) two are left out.
    const count = n < 3 ? 15 : 14;
    place(b + count / 4, n < 3 ? SWEEPS[n + 1].slice(0, 3) : [[4, 2], [3, 2]]);
    for (let i = 0; i < count; i++) {
      const j = i % 6;
      const [s, f] = sequence[j];
      // the top note is a hammer-on from the 3rd note, the 5th a pull-off back to it (as sweepers play it)
      const how = j === 3 ? { tech: 'hammer' } : j === 4 ? { tech: 'pull' } : j === 2 ? {} : { d: 0.25 };
      out.push({ b: b + i / 4, s, f, r: 'm', v: j ? 0.85 : 1.05, ...how });
    }
    b += 4;
  });

  riff(4);
  palm.push([b - 0.1, 0]);

  // the last chord: open E, strummed
  out.push({ b: b - 0.3, s: 4, f: 2, tech: 'place' }, { b: b - 0.3, s: 3, f: 2, tech: 'place' });
  const chord = [[5, 0], [4, 2], [3, 2], [2, 0], [1, 0], [0, 0]];
  chord.forEach(([s, f], k) => out.push({ b: b + k * 0.03, s, f, r: 'c', v: 1.6, strum: true }));
  return out;
}

// palm muting on and off, a little before the beat
const extra = (beatSeconds) => palm.map(([beat, amount]) => [beat * beatSeconds - 0.05, (player) => player.palm(amount)]);

export const tracks = {
  guitar: { instrument: 'guitar', strings: 'steel', pick: true, seed: 51, humanize: 3, tail: 5, notes, extra },
};
