// Continue: make a loop longer by letting its melody go on from its own material.
//
//   fz continue <in.mid> <loop beats> <bpm> <out.mid> --beats N --melody K [--echo A:B] [--seed S]
//
// This is a fixed rule with a seeded random choice, learned from the one file it is given and nothing else:
// it is not AI music generation.
//
// How it works (after Pachet's Continuator, 2003: a Markov chain whose context can be one to three notes):
//   - The melody (track K, counting only tracks that have notes, from 0) is read as a chain of steps:
//     pitch, time to the next note, length. It is read round the loop, so the last note leads into the first.
//   - The loop is played as it is. Then, note by note, the melody goes on: the last three notes are looked
//     up in the melody; whatever followed them there can follow now. If that leaves only one choice (it
//     would just replay the original), the last two notes are tried, then the last one.
//   - A note is only taken if the melody ever played that note name over this bar's chord. A chord here is
//     one 4-beat bar of the other tracks.
//   - The other tracks go round bar by bar as in the loop, except that the last bar is always the loop's
//     last bar, so the way back into the loop's start is the original's.
//   - The melody has to end exactly at N beats on the loop's closing note, which is never used before
//     that. Seeds S, S + 1, S + 2 ... are tried in turn and the first that fits is taken, so the same
//     command always gives the same notes.
//   - --echo A:B: track A copies the melody B beats late, and is rebuilt from the new melody.
//
// The random choices come from the Mersenne Twister, seeded and drawn from the way Python's `random`
// module does it, so a result can be checked against a few lines of Python.
import { readScore, writeMidi } from '../core/score.js';
import { noteName } from '../core/pitch.js';

/** Python's random.Random(seed).choice for whole-number seeds below 2^32. */
function pythonRandom(seed) {
  const mt = new Uint32Array(624);
  mt[0] = 19650218;
  for (let i = 1; i < 624; i++) mt[i] = Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i;
  let i = 1;
  for (let k = 0; k < 624; k++) {
    mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + (seed >>> 0);
    if (++i >= 624) {
      mt[0] = mt[623];
      i = 1;
    }
  }
  for (let k = 0; k < 623; k++) {
    mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i;
    if (++i >= 624) {
      mt[0] = mt[623];
      i = 1;
    }
  }
  mt[0] = 0x80000000;
  let at = 624;
  const next = () => {
    if (at >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      at = 0;
    }
    let y = mt[at++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  };
  return {
    choice(list) {
      const bits = 32 - Math.clz32(list.length);
      let r = next() >>> (32 - bits);
      while (r >= list.length) r = next() >>> (32 - bits);
      return list[r];
    },
  };
}

const round4 = (x) => Math.round(x * 1e4) / 1e4;
const same = (a, b) => a !== undefined && b !== undefined && a.p === b.p && a.gap === b.gap;

/**
 * The melody as steps, in time order: { p pitch, gap beats to the next note (round the loop), d length,
 * v velocity, b the beat it starts on }.
 */
export function steps(notes, loop) {
  const sorted = [...notes].sort((a, b) => a.b - b.b);
  return sorted.map((n, i) => {
    const next = sorted[(i + 1) % sorted.length];
    const gap = (((next.b - n.b) % loop) + loop) % loop || loop;
    return { p: n.m, gap: round4(gap), d: round4(n.d), v: n.v, b: n.b };
  });
}

/**
 * The notes after the loop, up to `beats`: [{ p, b, d, v }], or null when this seed does not end on the
 * loop's closing note.
 *   allowed  for each bar of the loop, the note names (0..11) the melody may play there
 *   barOf    the bar of the loop whose chord sounds at a beat
 */
export function generate(melody, loop, beats, allowed, barOf, seed, longest = 3) {
  const n = melody.length;
  const key = (list) => list.map((s) => `${s.p}:${s.gap}`).join(' ');
  const followers = new Map(); // the last k notes -> which steps followed them in the melody
  for (let k = 1; k <= longest; k++) {
    for (let i = 0; i < n; i++) {
      const context = Array.from({ length: k }, (_, j) => melody[(((i - k + 1 + j) % n) + n) % n]);
      const list = followers.get(key(context)) || [];
      list.push((i + 1) % n);
      followers.set(key(context), list);
    }
  }
  const closing = melody[n - 1]; // the step that leads into the loop's first note
  const random = pythonRandom(seed);
  const played = [...melody];
  const out = [];
  let t = loop;
  while (t < beats - 1e-6) {
    const back = (k) => played[played.length - k];
    const fits = (candidates) =>
      candidates.filter((j) => {
        const s = melody[j];
        return (
          allowed[barOf(t)].has(((s.p % 12) + 12) % 12) &&
          t + s.gap <= beats + 1e-6 &&
          (!same(s, closing) || Math.abs(t + s.gap - beats) < 1e-6) && // the closing note only closes
          !(same(s, back(2)) && same(back(1), back(3)) && same(back(2), back(4))) // no a-b-a-b going on and on
        );
      });
    let candidates = null;
    let fallback = null;
    for (let k = longest; k >= 1; k--) {
      const c = fits(followers.get(key(played.slice(-k))) || []);
      if (new Set(c.map((j) => key([melody[j]]))).size >= 2) {
        candidates = c;
        break;
      }
      if (!fallback && c.length) fallback = c;
    }
    // no real choice anywhere: the only follower; failing that, any note of the melody that fits
    candidates = candidates || fallback || fits(melody.map((_, j) => j));
    if (!candidates.length) return null;
    const s = melody[random.choice(candidates)];
    if (t + s.gap > beats + 1e-6) return null;
    out.push({ p: s.p, b: t, d: Math.min(s.d, s.gap + 0.5), v: s.v });
    played.push(s);
    t += s.gap;
    if (Math.abs(t - beats) < 1e-6 && !same(s, closing)) return null;
  }
  return out;
}

/**
 * Grow the loop in a MIDI file to `beats`.
 *   file    the loop, a MIDI file           loop    its length in beats         bpm   its tempo
 *   beats   the length wanted               melody  which track is the melody (0 = the first with notes)
 *   echo    optional { track, beats }: a track that copies the melody that many beats late
 *   seed    the first seed tried
 * Returns { seed, added: [{ p, b, d, v }], bpm, ticksPerBeat, tracks } with tracks ready for writeMidi().
 */
export function continueLoop(file, { loop, bpm, beats, melody, echo = null, seed = 0 }) {
  const score = readScore(file);
  const layers = score.tracks.filter((track) => track.notes.length);
  if (!layers[melody])
    throw new Error(
      `${file} has ${layers.length} tracks with notes (0..${layers.length - 1}): no track ${melody}`,
    );
  if (echo && !layers[echo.track]) throw new Error(`${file}: no track ${echo.track} for the echo`);
  if (!(beats > loop)) throw new Error(`--beats (${beats}) has to be more than the loop (${loop} beats)`);
  const beat = 60 / bpm;
  const ticks = score.ticksPerBeat || 480;
  const inBeats = (track) =>
    track.notes.map((n) => ({ b: n.t / beat, d: n.e / beat - n.t / beat, m: n.m, v: n.v }));
  const tune = steps(inBeats(layers[melody]), loop);

  // the harmony: one chord a bar (4 beats)
  const bars = Math.round(loop / 4) - (loop % 8 === 2 ? 1 : 0); // a half bar rounds to the even number
  const lastBar = beats - 4;
  const loopBar = (bar) => (bar * 4 >= lastBar - 1e-6 ? bars - 1 : bar % bars); // bar of the result -> bar of the loop
  const barOf = (t) => (t >= loop ? loopBar(Math.floor(t / 4)) : Math.floor(t / 4));
  const allowed = Array.from({ length: bars }, () => new Set());
  const past = tune.find((s) => s.b >= bars * 4);
  if (past)
    throw new Error(`${file}: the melody has a note at beat ${past.b}, after the loop's ${loop} beats`);
  for (const s of tune) allowed[barOf(s.b)].add(s.p % 12); // what the melody played over each bar
  const others = layers.filter((_, i) => i !== melody && i !== echo?.track);
  for (const track of others) {
    for (const n of inBeats(track)) allowed[Math.floor(n.b / 4) % bars].add(n.m % 12); // and the bar's own notes
  }

  let added = null;
  let used = seed;
  for (; used < seed + 10000 && !added; used++) added = generate(tune, loop, beats, allowed, barOf, used);
  if (!added) throw new Error('no continuation fits; try another --beats');
  used--;

  const whole = [...tune.map((s) => ({ p: s.p, b: s.b, d: s.d, v: s.v })), ...added];
  const tracks = layers.map((track, i) => {
    const notes = [];
    if (i === melody || i === echo?.track) {
      const late = i === echo?.track ? echo.beats : 0;
      for (const n of whole) {
        const b = (n.b + late) % beats;
        const v = i === echo?.track ? track.notes[0].v : n.v;
        notes.push({ t: b * beat, e: (b + n.d) * beat, m: n.p, v });
      }
    } else {
      // the other tracks keep going round, bar by bar
      const source = inBeats(track);
      for (let bar = 0; bar < Math.ceil(beats / 4); bar++) {
        const from = loopBar(bar) * 4;
        for (const n of source) {
          if (n.b >= from - 1e-6 && n.b < from + 4 - 1e-6) {
            const b = n.b - from + bar * 4;
            notes.push({ t: b * beat, e: (b + n.d) * beat, m: n.m, v: n.v });
          }
        }
      }
    }
    return { name: track.name, program: track.program, drums: track.drums, notes };
  });
  return { seed: used, added, bpm, ticksPerBeat: ticks, tracks, seconds: beats * beat };
}

/**
 * The command: fz continue <in.mid> <loop beats> <bpm> <out.mid> --beats N --melody K [--echo A:B] [--seed S].
 *   positional  [in, loop beats, bpm, out]        options  { beats, melody, echo, seed }
 * Returns the exit code.
 */
export function runContinue(positional, options = {}, print = console.log) {
  const [file, loop, bpm, out] = positional;
  const usage =
    'usage: fz continue <in.mid> <loop beats> <bpm> <out.mid> --beats N --melody K [--echo A:B] [--seed S]';
  if (!out || options.beats === undefined || options.melody === undefined) throw new Error(usage);
  const numbers = {
    loop: +loop,
    bpm: +bpm,
    beats: +options.beats,
    melody: +options.melody,
    seed: +(options.seed ?? 0),
  };
  for (const [name, value] of Object.entries(numbers)) {
    if (!Number.isFinite(value)) throw new Error(`${name} is not a number\n${usage}`);
  }
  let echo = null;
  if (options.echo !== undefined && options.echo !== null) {
    const [track, late] = String(options.echo).split(':').map(Number);
    if (!Number.isInteger(track) || !Number.isFinite(late))
      throw new Error(`--echo takes <track>:<beats late>, e.g. --echo 3:1\n${usage}`);
    echo = { track, beats: late };
  }
  const result = continueLoop(file, { ...numbers, echo });
  writeMidi(out, result);
  print("not AI music generation: a seeded rule that reuses this file's own melody");
  print(`seed ${result.seed}`);
  print(result.added.map((n) => `${noteName(n.p)}@${+n.b.toPrecision(6)}`).join(' '));
  print(`${out} ${+result.seconds.toFixed(3)} s`);
  return 0;
}
