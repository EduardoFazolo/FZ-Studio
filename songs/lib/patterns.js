// Helpers that turn a chord and a rhythm into notes for the synth and sampled instruments.
// Every helper returns a list of notes { b, d, m, v } ready for a track's `notes`. Any other field given
// (pan, attack, release, just, ...) is copied onto every note, for sounds that take such fields.

import { rng } from '../../core/dsp.js';

/** a setting that is either one number, or [first, last] to change steadily along the way (0..1) */
const along = (value, k) => (Array.isArray(value) ? value[0] + (value[1] - value[0]) * k : value);

/**
 * A chord: one note for each pitch, all starting on beat `b` and held `d` beats.
 *   pan  a list: where each note sits, in the order of the pitches (used again from the start if shorter)
 *
 *   chord(['C3', 'G3', 'E4'], { b: 8, d: 4, v: 0.3, pan: [-0.3, 0.3, 0] })
 */
export function chord(pitches, { b = 0, d = 1, v = 0.63, pan = null, ...fields } = {}) {
  return pitches.map((m, i) => ({ b, d, m, v, ...(pan ? { pan: pan[i % pan.length] } : {}), ...fields }));
}

/**
 * A run: short notes one after another from beat `from` up to (not on) beat `to`, going round the pitches
 * in turn. A sequencer line, an arpeggio, a figure that speeds up into a downbeat.
 *   pitches  the notes it goes round
 *   plan     instead of pitches: [[beat, pitches], ...]; from each of those beats on it goes round that list
 *   gap      beats from one note to the next: a number, or [first, last] to speed up or slow down
 *   v        loudness: a number, or [first, last]
 *   d        length of every note, in beats
 *   pan      a list: the notes take these places in turn, e.g. [-0.4, 0.4]
 *
 *   run({ from: 0, to: 8, pitches: ['C4', 'E4', 'G4', 'C5'], gap: [0.5, 0.125], v: [0.2, 0.6] })
 */
export function run({ from = 0, to, pitches, plan, gap = 0.25, v = 0.63, d = 0.1, pan = null, ...fields }) {
  if (!(to > from)) throw new Error('run needs from and to (beats), with to after from');
  if (!pitches && !plan) throw new Error('run needs pitches, or a plan [[beat, pitches], ...]');
  const notes = [];
  let b = from;
  for (let j = 0; b < to - 1e-9; j++) {
    const k = (b - from) / (to - from);
    const now = plan ? (plan.filter(([beat]) => beat <= b + 1e-6).pop() || plan[0])[1] : pitches;
    const place = pan ? { pan: pan[j % pan.length] } : {};
    notes.push({ b, d, m: now[j % now.length], v: along(v, k), ...place, ...fields });
    const step = along(gap, k);
    if (!(step > 0)) throw new Error('run: the gap between notes has to be more than 0 beats');
    b += step;
  }
  return notes;
}

/**
 * Scattered notes: from beat `from` to beat `to`, pitches picked at random from `pitches`, each gap picked
 * at random from `gaps`. The same seed always gives the same notes.
 *   gaps  the gaps to pick from, in beats; one listed twice is picked twice as often
 *   v     loudness: a number, or [first, last]
 *   pan   a list: each note takes one of these places at random
 *
 *   scatter({ from: 2, to: 10, pitches: ['D5', 'E5', 'F#5', 'A5'], gaps: [0.25, 0.25, 0.5, 0.75], seed: 4 })
 */
export function scatter({
  from = 0, to, pitches, gaps = [0.25, 0.25, 0.5, 0.75], v = 0.63, d = 0.2, pan = null, seed = 1, ...fields
}) {
  if (!(to > from)) throw new Error('scatter needs from and to (beats), with to after from');
  if (!pitches?.length) throw new Error('scatter needs pitches');
  if (gaps.some((g) => !(g > 0))) throw new Error('scatter: every gap has to be more than 0 beats');
  const random = rng(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const notes = [];
  for (let b = from; b < to; b += pick(gaps)) {
    const k = (b - from) / (to - from);
    notes.push({ b, d, m: pick(pitches), v: along(v, k), ...(pan ? { pan: pick(pan) } : {}), ...fields });
  }
  return notes;
}
