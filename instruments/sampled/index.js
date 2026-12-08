// The sampled instrument: notes played from recordings of real players.
//
// A track:
//   { instrument: 'sampler', sound: 'cellos', notes: () => [{ b, d, m, v }], ...options }
//
// `fz samples` lists the sounds; each row says how its notes are written (one of the five ways below).
// What is never added unless the song asks: vibrato, chorus, reverb, filtering, compression.
//
// Options of every track
//   gain      dB                          pan    -1 left .. 1 right
//   tail      seconds kept after the last note
//   width     stereo width of the recordings, 0 = mono, 1 = as recorded (default 0.3 for 'notes' sounds,
//             whose image would otherwise wander from note to note; 1 for the others)
//   lowpass   Hz: everything above is taken down (further away, darker)
//   highpass  Hz: everything below is taken down
//   warm      dB added under 250 Hz        bite   dB added between 1 and 3 kHz (negative softens a pick)
//   amp       through a clean guitar amplifier, for a guitar recorded straight from its pickup: the drive
//             (try 1.5). With it: squash (its compressor's ratio, 3), speaker (Hz the speaker stops at, 4500)
//
// 1. notes (most sounds: strings, winds, brass, keys, harp, guitar, timpani)
//    The nearest recorded note is re-pitched to the exact pitch wanted, held for the note's length (a
//    sustained sound) or left to ring (a struck or plucked one), and faded when let go.
//      b  beat the note starts on            d  how long it is held, in beats
//      m  pitch: a MIDI number or a name ('C4'). Leave it out and the recording plays at its own pitch
//         (sounds with one recording: bass_drum, snare, taiko...)
//      v  loudness, 1 = normal (it only scales the level: every sound has one recorded loudness)
//    Options (on the track, or on one note to change it for that note):
//      release    seconds the note takes to fade once let go (0.9)
//      attack     seconds to fade in from nothing (0 = the player's own start)
//      skipStart  seconds of the recording skipped at its start: the note begins past the player's own
//                 start, as a note joined to the one before with no new bow stroke or breath
//      hammer     seconds: as skipStart for a plucked sound (a note hammered on or pulled off, not plucked
//                 again), with a 12 ms fade in; the note still starts on its beat
//      sustain    for a sound that rings: every note fades evenly, 60 dB in this many seconds, instead of
//                 each recording dying at its own time
//    Options on the track only:
//      slide      seconds: a note that follows the one before at once (under 30 ms apart) and 1 to 3
//                 semitones away is slid into over this time and not struck again
//      detune     cents added to every note
//
// 2. hits (anvil, gong, claps, woodblock...): each note names the recording it plays, as it was recorded
//      b    beat                              hit   the recording's name (`fz samples <sound>` lists them)
//      v    level, 1 = normal                 pan   -1..1, for this hit
//      d    beats after which the hit is stopped (left out: it rings out as recorded)
//      tune semitones up or down, by playing faster or slower (higher is also shorter)
//      damp seconds: the hit dies away this fast (it falls to about a third in this time)
//      lowpass, highpass  Hz, for this hit
//    Track options: release (seconds a stopped hit takes to fade, 0.05), and tune, damp for every hit.
//
// 3. kit (drum_kit): a drum kit recorded by three microphones at once
//      b     beat          piece  kick, snare, hh, ride, crash, ltom, htom
//      hit   how the piece is struck: `fz samples drum_kit` lists the hits of each piece
//      v     how hard, 0..1 (0.8): picks the recorded strength; a repeated note takes the next take
//      gain  dB for this note, and d, tune, damp, lowpass, highpass, pan as for hits
//    Track options:
//      mics  { close, overhead, room }: the level of each microphone, 1 = the kit's own balance, 0 = off
//      seed  for the one random choice (which neighbouring strength stands in when a hit has one take)
//      release, tune, damp as for hits
//
// 4. bass (finger_bass): an electric bass played with the fingers, recorded from E1 to D#2
//      b, d, m as for notes; v how hard, 0..1 (0.8; it only scales the level)
//      slideTo  a pitch: the note slides from m to it over its length, fading out (a string going slack)
//    Track options: release (seconds a stopped note takes to fade, 0.03), detune (cents)
//
// 5. pluck (finger_bass_string): part recording, part formula. The first 60 ms of each note is a recorded
//    finger pluck; the string that rings after it is computed (see pluck.js).
//      b, d, m as for notes; v level, 1 = normal
//    Track options: sustain (seconds the string takes to fade by 60 dB, 5), hum (seconds a sine wave under
//      the note lasts, 1.6), seed (which of two recorded plucks each note gets), detune (cents)
import fs from 'node:fs';
import crypto from 'node:crypto';
import { midi as toMidi, noteName, frequency } from '../../core/pitch.js';
import { clock, fold } from '../../core/timing.js';
import { fromDb, rng, butter, sosfilt, setWidth } from '../../core/dsp.js';
import { SOUNDS } from './sounds.js';
import { recordingsOf, loadRecording, secondsOf } from './bank.js';
import { playNote, slideInto } from './note.js';
import { loadHit, varispeed, letGo, playBass, slideBass } from './hits.js';
import { Kit } from './kit.js';
import { pluckedString } from './pluck.js';
import { shapeTone, TONE_OPTIONS } from './tone.js';

export const kind = 'sampled';
export { SOUNDS, LIBRARIES } from './sounds.js';
export { recordingsOf, samplesDir } from './bank.js';

const here = (p) => new URL(p, import.meta.url);
const CODE = ['index.js', 'note.js', 'bank.js', 'sounds.js', 'pitch.json'];
const CODE_OF = {
  hits: ['hits.js'],
  kit: ['hits.js', 'kit.js', 'flac.js'],
  bass: ['hits.js', 'flac.js'],
  pluck: ['pluck.js', 'flac.js'],
};
const hashes = new Map();
function code(files) {
  const key = files.join();
  if (!hashes.has(key)) {
    const h = crypto.createHash('sha1');
    for (const f of files) h.update(fs.readFileSync(here('./' + f)));
    hashes.set(key, h.digest('hex'));
  }
  return hashes.get(key);
}

// what a track and a note may say, for each way of playing
const EVERY_TRACK = ['gain', 'pan', 'tail', 'width', ...TONE_OPTIONS];
const TRACK_OPTIONS = {
  notes: ['release', 'attack', 'skipStart', 'sustain', 'hammer', 'slide', 'detune'],
  hits: ['release', 'tune', 'damp'],
  kit: ['release', 'tune', 'damp', 'mics', 'seed'],
  bass: ['release', 'detune'],
  pluck: ['sustain', 'hum', 'seed', 'detune'],
};
const NOTE_FIELDS = {
  notes: ['b', 'd', 'm', 'v', 'release', 'attack', 'skipStart', 'sustain', 'hammer', 'width'],
  hits: ['b', 'd', 'hit', 'v', 'tune', 'damp', 'lowpass', 'highpass', 'pan'],
  kit: ['b', 'd', 'piece', 'hit', 'v', 'gain', 'tune', 'damp', 'lowpass', 'highpass', 'pan'],
  bass: ['b', 'd', 'm', 'v', 'slideTo'],
  pluck: ['b', 'd', 'm', 'v'],
};
const NOT_OPTIONS = ['instrument', 'sound', 'notes', 'bpm', 'time', 'lead', 'loop'];

/** The recording nearest to a pitch. Of two equally near, the higher one. */
function nearest(recordings, pitch) {
  return recordings.reduce((best, r) => {
    const d = Math.abs(r.midi - pitch),
      bd = Math.abs(best.midi - pitch);
    return d < bd || (d === bd && r.midi > best.midi) ? r : best;
  });
}

/** A hit as the note asks for it: re-tuned, filtered, dying away faster, stopped. */
function shapeHit(stereo, note, rate) {
  let y = varispeed(stereo, note.tune);
  if (note.lowpass) y = y.map((x) => sosfilt(butter(2, note.lowpass, 'low', rate), x));
  if (note.highpass) y = y.map((x) => sosfilt(butter(2, note.highpass, 'high', rate), x));
  if (note.damp) y = y.map((x) => x.map((v, i) => v * Math.exp(-i / rate / note.damp)));
  if (note.held !== null) y = letGo(y, note.held, note.release, rate);
  return y;
}

export function prepare(track, { rate = 48000 } = {}) {
  const spec = SOUNDS[track.sound];
  if (!spec) throw new Error(`unknown sound "${track.sound}". Run "fz samples" for the list.`);
  const way = spec.play || 'notes';
  const where = `sound "${track.sound}"`;
  const recordings = recordingsOf(track.sound);
  const missing = recordings.filter((r) => !fs.existsSync(r.path));
  if (missing.length) {
    throw new Error(
      `${where}: ${missing.length} of its ${recordings.length} recordings are not on this machine. ` +
        `Run: fz samples fetch ${track.sound}`,
    );
  }
  if (way !== 'hits' && way !== 'kit' && recordings.some((r) => r.midi === null))
    throw new Error(`${where}: the pitch of its recordings is not measured. Run: fz samples measure`);

  const allowed = [...EVERY_TRACK, ...TRACK_OPTIONS[way]];
  const options = {};
  for (const [name, value] of Object.entries(track)) {
    if (NOT_OPTIONS.includes(name) || value === undefined) continue;
    if (!allowed.includes(name))
      throw new Error(`${where}: unknown option "${name}". It takes: ${allowed.join(', ')}`);
    options[name] = value;
  }
  const { gain = 0, pan = 0, tail = 1, detune = 0 } = options;
  const width = options.width ?? (way === 'notes' ? 0.3 : 1);
  const tone = Object.fromEntries(TONE_OPTIONS.filter((k) => options[k]).map((k) => [k, options[k]]));
  const shaped = Object.keys(tone).length > 0;

  const time = track.time || clock({ bpm: track.bpm }).time;
  const written = track.notes();
  if (!written.length) throw new Error(`track with ${where} has no notes`);
  for (const note of written) {
    const unknown = Object.keys(note).find((k) => !NOTE_FIELDS[way].includes(k));
    if (unknown)
      throw new Error(
        `${where}: a note at beat ${note.b} has an unknown field "${unknown}". ` +
          `A note takes: ${NOTE_FIELDS[way].join(', ')}`,
      );
  }
  const starts = (note) => time(note.b);
  const heldFor = (note, d = note.d ?? 1) => time(note.b + d) - time(note.b);

  // Each way of playing gives its notes as [{ t, ends (seconds from t), from, ... }] and a function that
  // makes one of them: play(note) -> [L, R].
  let notes, play;
  let kit = null;
  if (way === 'notes') {
    notes = written.map((note) => {
      const own = note.m === undefined;
      if (own && recordings.length > 1)
        throw new Error(`${where}: a note at beat ${note.b} has no pitch (m)`);
      const named = own ? recordings[0].midi : toMidi(note.m);
      const pitch = named + detune / 100;
      const o = (name, otherwise) => note[name] ?? options[name] ?? otherwise;
      const n = {
        t: starts(note),
        held: heldFor(note),
        named,
        pitch,
        v: note.v ?? 1,
        from: nearest(recordings, pitch),
        release: o('release', 0.9),
        attack: o('attack', 0),
        skipStart: o('skipStart', 0),
        sustain: o('sustain', 0),
        hammer: o('hammer', 0),
        width: o('width', 0.3),
        slideFrom: 0,
      };
      return { ...n, ends: n.held + n.release };
    });
    notes.sort((a, b) => a.t - b.t);
    if (options.slide) {
      for (let i = 1; i < notes.length; i++) {
        const before = notes[i - 1],
          step = before.named - notes[i].named;
        if (Math.abs(notes[i].t - (before.t + before.held)) < 0.03 && step !== 0 && Math.abs(step) <= 3)
          notes[i].slideFrom = step;
      }
    }
    play = (n) => {
      const recording = loadRecording(n.from, track.sound, rate);
      let out = playNote(recording, n.pitch, n.held + n.hammer, { rate, ...n });
      if (n.hammer) {
        const skipped = Math.floor(n.hammer * rate);
        out = out.map((x) => x.subarray(skipped).map((v, i) => v * Math.min(1, i / (0.012 * rate))));
      }
      if (n.slideFrom)
        out = slideInto(out, n.slideFrom, options.slide, rate).map((x) => x.map((v) => v * 0.75));
      return out;
    };
  } else if (way === 'hits' || way === 'kit') {
    const byName = new Map(recordings.map((r) => [r.name, r]));
    if (way === 'kit') kit = new Kit(recordings, { rate, mics: options.mics, seed: options.seed ?? 1 });
    const inOrder = [...written].sort((a, b) => time(a.b) - time(b.b));
    notes = inOrder.map((note) => {
      const n = {
        t: starts(note),
        held: note.d === undefined ? null : heldFor(note),
        release: options.release ?? 0.05,
        tune: note.tune ?? options.tune ?? 0,
        damp: note.damp ?? options.damp ?? 0,
        lowpass: note.lowpass ?? 0,
        highpass: note.highpass ?? 0,
        pan: note.pan ?? 0,
      };
      if (way === 'kit') {
        if (!note.piece || !note.hit) {
          const hits = Object.entries(kit.describe()).map(([piece, list]) => `${piece}: ${list.join(' ')}`);
          throw new Error(
            `${where}: a note at beat ${note.b} needs a piece and a hit.\n  ${hits.join('\n  ')}`,
          );
        }
        const hard = note.v ?? 0.8;
        n.piece = note.piece;
        n.hit = note.hit;
        n.stroke = kit.pick(note.piece, note.hit, hard);
        n.from = kit.closeRecording(note.piece, n.stroke);
        n.v = fromDb(note.gain ?? 0);
      } else {
        if (note.hit === undefined && recordings.length > 1)
          throw new Error(
            `${where}: a note at beat ${note.b} does not say which hit. Run: fz samples ${track.sound}`,
          );
        n.from = note.hit === undefined ? recordings[0] : byName.get(note.hit);
        if (!n.from)
          throw new Error(`${where}: no hit "${note.hit}". Run "fz samples ${track.sound}" for its hits.`);
        n.v = note.v ?? 1;
      }
      const rings = secondsOf(n.from.path) / 2 ** (n.tune / 12);
      n.ends = n.held === null ? rings : Math.min(rings, n.held + n.release);
      return n;
    });
    play = (n) => {
      const hit = way === 'kit' ? kit.stroke(n.piece, n.hit, n.stroke) : loadHit(n.from, rate);
      return shapeHit(hit, n, rate);
    };
  } else {
    const random = rng(options.seed ?? 1);
    notes = written.map((note) => {
      if (note.m === undefined) throw new Error(`${where}: a note at beat ${note.b} has no pitch (m)`);
      const n = { t: starts(note), held: heldFor(note), pitch: toMidi(note.m) + detune / 100 };
      if (way === 'bass') {
        const slideTo = note.slideTo === undefined ? null : toMidi(note.slideTo) + detune / 100;
        const ends = slideTo === null ? n.held + (options.release ?? 0.03) : n.held;
        return { ...n, v: 1, hard: note.v ?? 0.8, slideTo, ends };
      }
      return { ...n, v: note.v ?? 1, ends: n.held + 1.5 };
    });
    notes.sort((a, b) => a.t - b.t);
    if (way === 'pluck') for (const n of notes) n.which = random() * 2 - 1;
    play = (n) => {
      if (way === 'bass') {
        const { stereo, from } =
          n.slideTo === null
            ? playBass(recordings, n.pitch, n.held, n.hard, { rate, release: options.release ?? 0.03 })
            : slideBass(recordings, n.pitch, n.slideTo, n.held, n.hard, { rate });
        n.from = from;
        return stereo;
      }
      const { signal, from } = pluckedString(recordings, frequency(n.pitch), n.held, {
        rate,
        which: n.which,
        sustain: options.sustain ?? 5,
        hum: options.hum ?? 1.6,
      });
      n.from = recordings.find((r) => r.file === from);
      return [signal, signal];
    };
  }
  const seconds = Math.max(...notes.map((n) => n.t + n.ends)) + tail;

  const inputs = {
    code: code([...CODE, 'tone.js', ...(CODE_OF[way] || [])]),
    sound: track.sound,
    rate,
    seconds,
    options: { ...options, gain, pan, width },
    notes: notes.map(({ from, ...n }) => ({ ...n, from: from?.file })),
    files: recordings.map((r) => fs.statSync(r.path).size),
  };

  function record() {
    const started = performance.now();
    let n = Math.ceil(seconds * rate);
    let L = new Float32Array(n),
      R = new Float32Array(n);
    const level = fromDb(gain);
    const left = level * Math.min(1, 1 - pan),
      right = level * Math.min(1, 1 + pan);
    // Gain and pan go on while the notes are added, unless the tone is shaped first.
    const [early, late] = shaped
      ? [
          [1, 1],
          [left, right],
        ]
      : [[left, right], null];
    const used = new Set();
    let furthest = 0; // semitones the furthest re-pitched note was moved
    for (const note of notes) {
      let [l, r] = play(note);
      if (way !== 'notes' && width !== 1) [l, r] = setWidth([l, r], width);
      const at = Math.floor(note.t * rate);
      const noteLeft = early[0] * Math.min(1, 1 - (note.pan ?? 0)),
        noteRight = early[1] * Math.min(1, 1 + (note.pan ?? 0));
      for (let i = 0; i < l.length && at + i < n; i++) {
        L[at + i] += l[i] * note.v * noteLeft;
        R[at + i] += r[i] * note.v * noteRight;
      }
      if (note.from) used.add(note.from.file);
      if (note.from && note.pitch !== undefined && note.from.midi !== null)
        furthest = Math.max(furthest, Math.abs(note.pitch - note.from.midi));
    }
    if (shaped) {
      // In a loop the shaping runs round the loop: what rings past the end is brought back to the start first.
      const loop = track.loop ? Math.round(track.loop * rate) : 0;
      if (loop) [L, R] = fold([L, R], loop);
      [L, R] = shapeTone([L, R], rate, tone, !!loop);
      for (let i = 0; i < L.length; i++) {
        L[i] *= late[0];
        R[i] *= late[1];
      }
    }
    const pitches = recordings.map((r) => r.midi).filter((m) => m !== null);
    const pitched = pitches.length > 0 && way !== 'hits' && way !== 'kit';
    const lowest = Math.min(...pitches),
      highest = Math.max(...pitches);
    const report = {
      seconds: +seconds.toFixed(2),
      compute_seconds: +((performance.now() - started) / 1000).toFixed(2),
      sound: track.sound,
      notes: notes.length,
      recordings_used: kit ? kit.used.size : used.size,
      recordings_in_sound: recordings.length,
      furthest_repitch_semitones: +furthest.toFixed(2),
      recorded_range: pitched ? `${noteName(lowest)}-${noteName(highest)}` : 'as single hits',
      check: [],
    };
    // Re-pitching a recording far changes its character (it is the same sound played faster or slower).
    if (way === 'notes' && furthest > 3) {
      report.check.push(
        `a note is ${furthest.toFixed(1)} semitones away from the nearest recording ` +
          `(the sound is recorded from ${noteName(lowest)} to ${noteName(highest)})`,
      );
    }
    return { stereo: [L, R], report };
  }

  // for the song debugger: what is played when
  const score = notes.map((n) => ({
    t: n.t,
    d: n.held ?? n.ends,
    m: n.pitch === undefined ? null : Math.round(n.pitch),
  }));
  return { inputs, seconds, score, record };
}
