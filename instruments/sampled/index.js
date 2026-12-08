// The sampled instrument: notes played from recordings of real players.
//
// A track:
//   { instrument: 'sampler', sound: 'cellos', notes: () => [{ b, d, m, v }], ...options }
//     b  beat the note starts on            d  how long it is held, in beats
//     m  pitch: a MIDI number or a name ('C4'). Leave it out and the recording plays at its own pitch (drums).
//     v  loudness, 1 = normal (it only scales the level: every sound has one recorded loudness)
//   options: gain (dB), pan (-1 left .. 1 right), width (0..1), attack (s), release (s), tail (s)
//
// What it does: takes the nearest recorded note, re-pitches it to the exact pitch wanted, holds it for the
// note's length, fades it when let go. Nothing is added: no vibrato, detune, chorus or reverb.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { midi as toMidi, noteName } from '../../core/pitch.js';
import { clock } from '../../core/timing.js';
import { fromDb } from '../../core/dsp.js';
import { SOUNDS } from './sounds.js';
import { recordingsOf, loadRecording } from './bank.js';
import { playNote } from './note.js';

export const kind = 'sampled';
export { SOUNDS, BANK } from './sounds.js';
export { recordingsOf, samplesDir } from './bank.js';

const here = (p) => new URL(p, import.meta.url);
let codeHash = null;
function code() {
  if (!codeHash) {
    const h = crypto.createHash('sha1');
    for (const f of ['index.js', 'note.js', 'bank.js', 'sounds.js', 'pitch.json'])
      h.update(fs.readFileSync(here('./' + f)));
    codeHash = h.digest('hex');
  }
  return codeHash;
}

/** The recording nearest to a pitch. Of two equally near, the higher one. */
function nearest(recordings, pitch) {
  return recordings.reduce((best, r) => {
    const d = Math.abs(r.midi - pitch),
      bd = Math.abs(best.midi - pitch);
    return d < bd || (d === bd && r.midi > best.midi) ? r : best;
  });
}

export function prepare(track, { rate = 48000 } = {}) {
  if (!SOUNDS[track.sound]) {
    throw new Error(`unknown sound "${track.sound}". Run "fz samples" for the list.`);
  }
  const recordings = recordingsOf(track.sound);
  const missing = recordings.filter((r) => !fs.existsSync(r.path));
  if (missing.length) {
    throw new Error(
      `sound "${track.sound}": ${missing.length} of its ${recordings.length} recordings are not on this machine. ` +
        `Run: fz samples fetch ${track.sound}`,
    );
  }
  const { release = 0.9, attack = 0, width = 0.3, gain = 0, pan = 0, tail = 1 } = track;
  const time = track.time || clock({ bpm: track.bpm }).time;
  const notes = track
    .notes()
    .map((note) => {
      const own = note.m === undefined;
      if (own && recordings.length > 1)
        throw new Error(`sound "${track.sound}": a note at beat ${note.b} has no pitch (m)`);
      const pitch = own ? recordings[0].midi : toMidi(note.m);
      const from = nearest(recordings, pitch);
      const t = time(note.b);
      return { t, held: time(note.b + (note.d ?? 1)) - t, pitch, v: note.v ?? 1, from };
    })
    .sort((a, b) => a.t - b.t);
  if (!notes.length) throw new Error(`track with sound "${track.sound}" has no notes`);
  const seconds = Math.max(...notes.map((n) => n.t + n.held + release)) + tail;

  const inputs = {
    code: code(),
    sound: track.sound,
    rate,
    seconds,
    options: { release, attack, width, gain, pan },
    notes: notes.map((n) => [n.t, n.held, n.pitch, n.v, n.from.file, fs.statSync(n.from.path).size]),
  };

  function record() {
    const started = performance.now();
    const n = Math.ceil(seconds * rate);
    const L = new Float32Array(n),
      R = new Float32Array(n);
    const level = fromDb(gain);
    const left = level * Math.min(1, 1 - pan),
      right = level * Math.min(1, 1 + pan);
    let furthest = 0; // semitones the furthest re-pitched note was moved
    for (const note of notes) {
      const recording = loadRecording(note.from, track.sound, rate);
      const [l, r] = playNote(recording, note.pitch, note.held, { rate, release, attack, width });
      const at = Math.floor(note.t * rate);
      for (let i = 0; i < l.length && at + i < n; i++) {
        L[at + i] += l[i] * note.v * left;
        R[at + i] += r[i] * note.v * right;
      }
      furthest = Math.max(furthest, Math.abs(note.pitch - recording.midi));
    }
    const used = new Set(notes.map((x) => x.from.file));
    const lowest = Math.min(...recordings.map((r) => r.midi)),
      highest = Math.max(...recordings.map((r) => r.midi));
    const report = {
      seconds: +seconds.toFixed(2),
      compute_seconds: +((performance.now() - started) / 1000).toFixed(2),
      sound: track.sound,
      notes: notes.length,
      recordings_used: used.size,
      recordings_in_sound: recordings.length,
      furthest_repitch_semitones: +furthest.toFixed(2),
      recorded_range: `${noteName(lowest)}-${noteName(highest)}`,
      check: [],
    };
    // Re-pitching a recording far changes its character (it is the same sound played faster or slower).
    if (furthest > 3) {
      report.check.push(
        `a note is ${furthest.toFixed(1)} semitones away from the nearest recording ` +
          `(the sound is recorded from ${noteName(lowest)} to ${noteName(highest)})`,
      );
    }
    return { stereo: [L, R], report };
  }

  // for the song debugger: what is played when
  const score = notes.map((n) => ({ t: n.t, d: n.held, m: Math.round(n.pitch) }));
  return { inputs, seconds, score, record };
}
