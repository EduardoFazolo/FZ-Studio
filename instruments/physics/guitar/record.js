// Records one guitar performance in the simulated room and checks it.
//
// The engine computes the strings, the top and the air sample by sample. Each microphone hears the direct
// sound; the room's reflections are added per microphone; the desk pans the microphones to stereo.
// Nothing else is done to the sound: no EQ, no compression, no added reverb.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Guitar, STRINGS } from './src/engine.js';
import { Hands } from './src/hands.js';
import {
  defaultMics,
  micsForEngine,
  roomIR,
  convolve,
  mixdown,
  MIC_NOISE_PA,
  SOURCE_LOCAL,
  toWorld,
  aimMic,
} from './src/studio.js';
import {
  createMic,
  resolveModel,
  micDefaultAlpha,
  patternAlpha,
  loadMicEngine,
} from '../microphones/index.js';
import { spectrum, peakIn, cents } from './src/util.js';
import { performNotes, notesEnd } from './perform.js';
import { LEAD_IN } from '../../../core/timing.js';

const here = (p) => new URL(p, import.meta.url);
const BLOCK = 8; // samples per engine call
const FORCE_EVERY = 32; // each string's bridge force is kept at rate / 32 for the checks

let assets = null;
function loadAssets() {
  assets ??= {
    body: JSON.parse(fs.readFileSync(here('./data/body.json'), 'utf8')),
    wasm: fs.readFileSync(here('./kernel/kernel.wasm')),
  };
  return assets;
}

// Everything the sound depends on besides the performance: the engine's code, kernel and body data.
let codeHash = null;
function engineHash() {
  if (!codeHash) {
    const h = crypto.createHash('sha1');
    const files = [
      'src/engine.js',
      'src/hands.js',
      'src/studio.js',
      'src/util.js',
      'perform.js',
      'record.js',
    ];
    for (const f of [...files, 'kernel/kernel.wasm', 'data/body.json'])
      h.update(fs.readFileSync(here('./' + f)));
    h.update(fs.readFileSync(here('../microphones/mics.wasm')));
    h.update(fs.readFileSync(here('../microphones/index.js')));
    codeHash = h.digest('hex');
  }
  return codeHash;
}

/**
 * Get a guitar track ready: build the instrument, let the song ask the hands for everything, plan the hands.
 *   track.notes()            written notes (see perform.js), or
 *   track.play(player, t0)   the song drives the hands itself. Returns its end time in seconds, or
 *                            { end, seconds?, log? } (log: the notes played [{ t, s, f, harm?, late? }], for the pitch check)
 *   track options: bpm, seed, humanize, gain, pick, strings ('nylon' | 'steel'), tail (s),
 *                  pan (-1..1) or micPans [neck, body, room L, room R], lookAhead (s the left hand reads ahead),
 *                  extra, seconds (overrides the length)
 * Returns { inputs, seconds, record() }. `inputs` is what the sound depends on (used to tell whether a
 * saved track is still valid); record() computes it: { stereo: [L, R], report }. Level: 1.0 = 2 Pa at the mics.
 */
export function prepareGuitar(track, { rate = 48000 } = {}) {
  const { body, wasm } = loadAssets();
  const mics = defaultMics();
  // Optional physical studio microphone models:
  //   track.mic  = 'u47' | 'u87' | 'km184' | 'c414' | 'coles4038' | 'r121' | 'sm57'
  //   track.mics = ['u47', 'km184', 'coles4038', 'coles4038'] or [{ model, pattern, gain, pan, pos, aimAt, on }, ...]
  if (track.mic) {
    const info = resolveModel(track.mic);
    for (const m of mics) {
      m.model = info.id === 0 ? undefined : track.mic;
      if (info.fixedPattern) {
        m.pattern = info.defaultPattern;
        m.a = micDefaultAlpha(info.id);
      }
    }
  }
  if (Array.isArray(track.mics)) {
    track.mics.forEach((spec, i) => {
      if (!spec || i >= mics.length) return;
      const m = mics[i];
      if (typeof spec === 'string') {
        const info = resolveModel(spec);
        m.model = info.id === 0 ? undefined : spec;
        if (info.fixedPattern) {
          m.pattern = info.defaultPattern;
          m.a = micDefaultAlpha(info.id);
        }
      } else {
        if (spec.model !== undefined) {
          const info = resolveModel(spec.model);
          m.model = info.id === 0 ? undefined : spec.model;
          if (info.fixedPattern) {
            m.pattern = info.defaultPattern;
            m.a = micDefaultAlpha(info.id);
          }
        }
        if (spec.pattern !== undefined) {
          const info = m.model ? resolveModel(m.model) : null;
          if (!info || !info.fixedPattern) {
            m.pattern = spec.pattern;
            m.a = patternAlpha(spec.pattern);
          }
        }
        if (spec.gain !== undefined) m.gain = spec.gain;
        if (spec.pan !== undefined) m.pan = spec.pan;
        if (spec.on !== undefined) m.on = spec.on;
        if (spec.pos) m.pos = spec.pos;
        if (spec.aimAt) m.aimAt = spec.aimAt;
        if (spec.pos || spec.aimAt) aimMic(m);
      }
    });
  }
  if (track.pan !== undefined) {
    for (const m of mics) m.pan = Math.max(-1, Math.min(1, m.pan * 0.45 + track.pan));
  }
  (track.micPans || []).forEach((pan, i) => {
    if (pan !== null && pan !== undefined) mics[i].pan = pan;
  });
  const strings = track.strings || 'nylon';
  const g = new Guitar(rate, body, wasm, { mics: micsForEngine(mics), strings });
  const usesNotes = typeof track.notes === 'function';
  const lookAhead = track.lookAhead ?? (usesNotes ? 0.8 : 0);
  const hands = new Hands(g, { look: lookAhead });
  const player = hands.player();

  let log = null;
  let end;
  let seconds = track.seconds;
  if (usesNotes) {
    const notes = track.notes();
    log = performNotes(player, hands, notes, track);
    end = LEAD_IN + notesEnd(notes, track.bpm);
  } else {
    const played = track.play(player, LEAD_IN);
    if (typeof played === 'number') end = played;
    else ({ end, log = null, seconds = seconds } = played);
  }
  seconds ??= end + (track.tail ?? 5);
  const micConfig = mics.map((m) => ({
    model: m.model || null,
    pattern: m.pattern ?? null,
    a: m.a,
    gain: m.gain,
    pan: m.pan,
    on: m.on,
  }));
  const inputs = {
    engine: engineHash(),
    rate,
    seconds: +seconds.toFixed(4),
    strings,
    lookAhead,
    micPans: mics.map((m) => m.pan),
    ...(mics.some((m) => m.model) ? { mics: micConfig } : {}),
    requests: hands.req,
  };
  const inputsJson = JSON.stringify(inputs); // taken now: planning empties the request list
  hands.plan();
  return {
    inputs: JSON.parse(inputsJson),
    seconds,
    log,
    score: log && scoreOf(log),
    record: () => record({ g, hands, mics, log, seconds, rate }),
  };
}

// a natural harmonic sounds this many semitones above the open string, by the fret touched
const HARMONIC = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28 };

/** The notes played, for the song debugger: [{ t, d, m, label }]. A note lasts until the string's next one (2 s at most). */
function scoreOf(log) {
  const open = STRINGS.map((string) => Math.round(69 + 12 * Math.log2(string.f0 / 440)));
  return log.map((note, i) => {
    const next = log.find((other, j) => j > i && other.s === note.s && other.t > note.t);
    const m = open[note.s] + (note.harm ? (HARMONIC[note.f] ?? 12) : note.f);
    const how = note.harm ? `harmonic at fret ${note.f}` : note.f ? `fret ${note.f}` : 'open';
    return {
      t: note.t,
      d: Math.min(2, next ? next.t - note.t : 2),
      m,
      label: `string ${note.s + 1}, ${how}`,
    };
  });
}

function record({ g, hands, mics, log, seconds, rate }) {
  const n = Math.round(seconds * rate);

  // Watch what the hands do to the strings, to explain any sudden drop of a string's sound afterwards.
  const actions = [];
  for (const kind of ['fret', 'pluck', 'slide', 'pullOff', 'mute', 'liftGuides', 'drag']) {
    const original = g[kind].bind(g);
    g[kind] = (s, ...args) => {
      actions.push({ t: g.time, kind, s, args: JSON.stringify(args[0] ?? '') });
      return original(s, ...args);
    };
  }

  // Engine output channels: one per microphone (direct sound, Pa), then the room feed, then the bridge pickup.
  const channels = [];
  for (let i = 0; i < mics.length + 2; i++) channels.push(new Float32Array(n));
  const block = channels.map(() => new Float32Array(BLOCK));
  const force = STRINGS.map(() => new Float32Array(Math.ceil(n / FORCE_EVERY)));
  const started = performance.now();
  for (let i = 0; i < n; i += BLOCK) {
    const count = Math.min(BLOCK, n - i); // the last block may be shorter
    g.process(count, block);
    for (let c = 0; c < channels.length; c++) channels[c].set(block[c].subarray(0, count), i);
    for (let s = 0; s < 6; s++) {
      const par = g.strings[s].par; // par[13], par[14]: the string's force on the bridge, both directions
      force[s][(i / FORCE_EVERY) | 0] += ((par[13] + par[14]) * count) / FORCE_EVERY;
    }
  }
  const computeSeconds = (performance.now() - started) / 1000;

  // The room, physical microphone transducer + electronics (when opted in), and self-noise.
  const roomFeed = channels[mics.length];
  const srcWorld = toWorld(SOURCE_LOCAL);
  const micTracks = mics.map((mic, i) => {
    if (mic.model && mic.model !== 'ideal') loadMicEngine();
    const wet = convolve(roomFeed, roomIR(mic, rate));
    const x = channels[i];
    if (mic.model && mic.model !== 'ideal') {
      // Direct-field incidence cosine from guitar acoustic centre to this microphone
      const dx = srcWorld[0] - mic.pos[0],
        dy = srcWorld[1] - mic.pos[1],
        dz = srcWorld[2] - mic.pos[2];
      const R = Math.max(0.03, Math.hypot(dx, dy, dz));
      const cosPsi = (dx * mic.axis[0] + dy * mic.axis[1] + dz * mic.axis[2]) / R;
      const proc = createMic(mic.model, {
        rate,
        pattern: mic.pattern ?? mic.a,
        seed: 99 + i,
        incidence: cosPsi,
        distance: 0, // near-field proximity already computed per-patch in guitar kernel
        noise: true,
        slot: i,
      });
      return proc.process(x, wet);
    }
    let seed = 99 + i;
    for (let k = 0; k < n; k++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      x[k] += wet[k] + (seed / 4294967296 - 0.5) * 3.46 * MIC_NOISE_PA;
    }
    return x;
  });
  const stereo = mixdown(micTracks, mics, 0);

  const audit = hands.audit();
  const report = {
    seconds: +seconds.toFixed(2),
    compute_seconds: +computeSeconds.toFixed(1),
    compute_per_second: +(computeSeconds / seconds).toFixed(2),
    hands: {
      actions: audit.actions,
      moves: audit.moves,
      jumps: audit.jumps,
      too_fast: audit.tooFast,
      grips_out_of_reach: audit.unplayable,
      late: lateSummary(hands.late),
      notes_let_go_to_reach_others: hands.letGo || 0,
    },
  };
  if (log) {
    report.pitch = checkPitch(log, force, rate / FORCE_EVERY);
    report.drops = checkDrops(force, rate / FORCE_EVERY, actions);
  }
  return { stereo, report };
}

/** How many requested actions happened late (the hand could not get there in time), per kind. */
function lateSummary(late) {
  const by = {};
  for (const L of late) (by[L.what] ||= []).push(L.by * 1000);
  const out = {};
  for (const [what, ms] of Object.entries(by)) {
    ms.sort((a, b) => a - b);
    out[what] = {
      count: ms.length,
      median_ms: Math.round(ms[ms.length >> 1]),
      worst_ms: Math.round(ms.at(-1)),
    };
  }
  return out;
}

/**
 * Does every plucked note sound at the written pitch? Measured on the string's own force at the bridge,
 * from 30 ms after the note to just before the string's next note. Over 40 cents counts as off pitch.
 */
function checkPitch(log, force, forceRate) {
  let worst = 0;
  const off = [];
  for (const note of log) {
    if (note.harm) continue;
    const next = log.find((y) => y.s === note.s && y.t > note.t + 0.001);
    const window = Math.max(0.04, Math.min(0.12, next ? next.t - note.t - 0.035 : 0.12));
    const ref = STRINGS[note.s].f0 * 2 ** (note.f / 12);
    const start = Math.round((note.t + 0.03 + (note.late || 0)) * forceRate);
    const len = Math.round(window * forceRate);
    const x = new Float32Array(len);
    for (let i = 0; i < len; i++) x[i] = force[note.s][start + i] || 0;
    const mean = x.reduce((a, b) => a + b, 0) / len;
    for (let i = 0; i < len; i++) x[i] -= mean;
    // The force track is sampled at 1.5 kHz, so a note above 750 Hz shows up folded back at 1500 Hz minus its pitch.
    const folded = ref > 0.5 * forceRate;
    const sp = spectrum(x, forceRate);
    const found = folded
      ? forceRate - peakIn(sp, forceRate - ref * 1.06, Math.min(forceRate / 2, forceRate - ref * 0.94)).f
      : peakIn(sp, ref * 0.84, Math.min(forceRate / 2, ref * 1.19)).f;
    const deviation = Math.abs(cents(found, ref));
    if (deviation > 40) off.push({ t: +(note.t - LEAD_IN).toFixed(2), string: note.s, fret: note.f });
    else worst = Math.max(worst, deviation);
  }
  return {
    notes: log.length,
    off_pitch: off.length,
    off_pitch_notes: off,
    largest_deviation_cents: Math.round(worst),
  };
}

/**
 * Sudden drops of a string's own sound (6 dB or more inside 80 ms), each with the hand action that caused it.
 * A "hole" is a drop that leaves the string silent 60 ms or more before its next pluck: it is heard as a gap.
 */
function checkDrops(force, forceRate, actions) {
  const W = Math.round(0.01 * forceRate); // 10 ms windows
  const drops = [];
  for (let s = 0; s < 6; s++) {
    const level = [];
    for (let b = 0; (b + 1) * W <= force[s].length; b++) {
      let e = 0;
      for (let i = b * W; i < (b + 1) * W; i++) e += force[s][i] ** 2;
      level.push(10 * Math.log10(e / W + 1e-20));
    }
    const loudest = Math.max(...level);
    for (let b = 8; b < level.length; b++) {
      const fall = level[b - 8] - level[b];
      if (level[b - 8] < loudest - 30 || fall < 6) continue;
      const from = (b - 8) * 0.01;
      const to = b * 0.01;
      const near = actions.filter((a) => a.s === s && a.t > from - 0.12 && a.t <= to);
      const written = near.some(
        (a) => a.kind === 'mute' || (a.kind === 'fret' && a.args.includes('"lift":0.05')),
      );
      const nextPluck = actions.find((a) => a.kind === 'pluck' && a.s === s && a.t > to - 0.1);
      drops.push({
        string: s,
        t: +(to - LEAD_IN).toFixed(2),
        db: +fall.toFixed(1),
        written,
        cause: near.map((a) => `${a.kind}@${(a.t - LEAD_IN).toFixed(2)}`).join(' ') || 'none',
        gap: nextPluck ? nextPluck.t - to : 9,
      });
      b += 30;
    }
  }
  drops.sort((a, b) => a.t - b.t);
  const unwritten = drops.filter((d) => !d.written);
  const holes = unwritten.filter((d) => d.gap > 0.06 && d.gap < 2);
  return {
    written_stops: drops.length - unwritten.length,
    unwritten_drops: unwritten.length,
    drops_with_no_hand_action: unwritten.filter((d) => d.cause === 'none').length,
    holes: holes.length,
    hole_list: holes.map(({ string, t, db, cause, gap }) => ({
      string,
      t,
      db,
      cause,
      ms_before_next_note: Math.round(gap * 1000),
    })),
  };
}
