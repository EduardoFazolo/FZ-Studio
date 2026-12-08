// The synth instrument: sounds computed from simple formulas (sine waves, noise, filters).
//
// It is a third kind of instrument, apart from the other two. It is not physics: nothing here models a real
// instrument's body or strings. It uses no recordings either. A "harp" here is a formula that sounds
// harp-like, the way a keyboard's harp preset does.
//
// A track:
//   { instrument: 'synth', sound: 'rpg.box', notes: () => [{ b, d, m, v }], ...options }
//     b  beat the note starts on            d  how long it is held, in beats
//     m  pitch: a MIDI number or a name ('C4'). Unpitched sounds (a shaker, a drum) ignore it.
//     v  loudness 0..1 (a MIDI velocity divided by 127). Default 0.63.
//     any other field of a note is passed to the sound (some sounds have their own per-note options)
//   options: gain (dB), pan (-1 left .. 1 right), detune (cents), seed, tail (s),
//            and any option the sound itself takes (see its family file)
//
// Sounds are grouped in families, one file each (see sounds.js). A family file exports
//   about   one line
//   sounds  { name: { about, ring, note(n, ctx) } }
//     ring          seconds computed after the note is let go: a number, or a function (note, options) of
//                   the note and the track's options when it depends on them
//     note(n, ctx)  one note: n = { f (Hz), midi, held (s), v, length (samples), ...the song's own note fields },
//                   ctx = { rate, random() 0..1, normal() (mean 0, deviation 1), options (the track's),
//                           start (the second at which beat 0 falls),
//                           pan (the track's: it is applied after the sound, this is only to know it) }
//                   returns a mono signal, or a stereo pair [left, right]
//   or, for a sound that needs all its notes at once (several players, an amplifier, its own room):
//     render(notes, ctx) -> [left, right]   with notes = [{ t (s), ...n }] and ctx.seconds
import fs from 'node:fs';
import crypto from 'node:crypto';
import { midi as toMidi, frequency } from '../../core/pitch.js';
import { clock } from '../../core/timing.js';
import { fromDb, db, rms, peak, rng, gaussian } from '../../core/dsp.js';
import { findSound } from './sounds.js';

export const kind = 'synth';

/** True when a note's signal is still within 20 dB of its loudest in its last 5 ms: it was chopped off. */
function stillSounding(x, rate) {
  let top = 0;
  for (let i = 0; i < x.length; i++) top = Math.max(top, Math.abs(x[i]));
  let end = 0;
  for (let i = Math.max(0, x.length - Math.floor(0.005 * rate)); i < x.length; i++)
    end = Math.max(end, Math.abs(x[i]));
  return top > 0 && end > 0.1 * top;
}

const hashes = new Map();
function codeOf(file) {
  if (!hashes.has(file)) {
    const h = crypto.createHash('sha1');
    h.update(fs.readFileSync(new URL('./index.js', import.meta.url)));
    h.update(fs.readFileSync(new URL(`./${file}`, import.meta.url)));
    // a family can keep more code in a folder of its own name
    const folder = new URL(`./${file.replace(/\.js$/, '')}/`, import.meta.url);
    if (fs.existsSync(folder)) {
      for (const name of fs.readdirSync(folder).sort()) h.update(fs.readFileSync(new URL(name, folder)));
    }
    hashes.set(file, h.digest('hex'));
  }
  return hashes.get(file);
}

export async function prepare(track, { rate = 48000 } = {}) {
  const { sound, file } = await findSound(track.sound);
  const { gain = 0, pan = 0, detune = 0, seed = 1, tail = 0.5, notes: write, ...rest } = track;
  // the track's own options, as the sound sees them (the song's clock and name are not options)
  const options = Object.fromEntries(
    Object.entries(rest).filter(
      ([k, v]) =>
        !['instrument', 'sound', 'bpm', 'time', 'lead', 'loop'].includes(k) && typeof v !== 'function',
    ),
  );
  const time = track.time || clock({ bpm: track.bpm }).time;
  const ring = (n) => (typeof sound.ring === 'function' ? sound.ring(n, options) : (sound.ring ?? 1));
  const notes = write()
    .map(({ b, d = 1, m, v = 0.63, ...own }) => {
      const t = time(b);
      const pitch = m === undefined ? null : toMidi(m) + detune / 100;
      return { t, held: time(b + d) - t, midi: pitch, f: pitch === null ? 0 : frequency(pitch), v, ...own };
    })
    .sort((a, b) => a.t - b.t);
  if (!notes.length) throw new Error(`track with sound "${track.sound}" has no notes`);
  const seconds = Math.max(...notes.map((n) => n.t + n.held + ring(n))) + tail;

  const inputs = { code: codeOf(file), sound: track.sound, rate, seconds, gain, pan, seed, options, notes };

  function record() {
    const started = performance.now();
    const n = Math.ceil(seconds * rate);
    const ctx = {
      rate,
      random: rng(seed),
      normal: gaussian(seed + 7919),
      options,
      seconds,
      start: time(0),
      pan,
    };
    let L, R;
    let cut = 0; // notes whose sound stops while it is still clearly sounding
    if (sound.render) {
      [L, R] = sound.render(notes, ctx);
    } else {
      L = new Float32Array(n);
      R = new Float32Array(n);
      for (const note of notes) {
        const length = Math.floor((note.held + ring(note)) * rate);
        const out = sound.note({ ...note, length }, ctx);
        const [l, r] = Array.isArray(out) ? out : [out, out];
        if (stillSounding(l, rate)) cut++;
        const at = Math.round(note.t * rate);
        for (let i = 0; i < l.length && at + i < n; i++) {
          L[at + i] += l[i] * note.v;
          R[at + i] += r[i] * note.v;
        }
      }
    }
    // placed left to right at equal power, as a mixing desk's pan does
    const level = fromDb(gain) * Math.SQRT2;
    const left = level * Math.sqrt((1 - pan) / 2);
    const right = level * Math.sqrt((1 + pan) / 2);
    for (let i = 0; i < L.length; i++) {
      L[i] *= left;
      R[i] *= right;
    }
    const report = {
      seconds: +seconds.toFixed(2),
      compute_seconds: +((performance.now() - started) / 1000).toFixed(2),
      sound: track.sound,
      notes: notes.length,
      level_db: +db(rms(L, R)).toFixed(1),
      peak: +peak(L, R).toPrecision(3),
      check: [],
    };
    // A formula plays exactly the pitch it is given, so there is no pitch to measure. What can go wrong is
    // a track nobody will hear, notes outside what an ear or a speaker gives back, and notes chopped off.
    if (report.peak < 1e-5) report.check.push('the track is silent');
    const low = notes.filter((x) => x.midi !== null && x.f < 30).length;
    const high = notes.filter((x) => x.midi !== null && x.f > 10000).length;
    if (low)
      report.check.push(
        `${low} of ${notes.length} notes are below 30 Hz (felt more than heard, lost on small speakers)`,
      );
    if (high) report.check.push(`${high} of ${notes.length} notes are above 10 kHz`);
    if (cut) {
      report.check.push(
        `${cut} of ${notes.length} notes stop while still sounding (within 20 dB of their loudest): the sound's ring is too short for them`,
      );
    }
    return { stereo: [L, R], report };
  }

  const score = notes.map((n) => ({ t: n.t, d: n.held, m: n.midi === null ? null : Math.round(n.midi) }));
  return { inputs, seconds, score, record };
}
