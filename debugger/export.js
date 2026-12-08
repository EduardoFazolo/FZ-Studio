// Writes what the song debugger shows: each track as it sits in the mix, and the notes each one was given.
//
//   <song folder>/debug/data.json     title, length, sections, and per part its notes and loudness
//   <song folder>/debug/NN-<part>.wav the part, 16-bit. Without master effects the parts add up to the mix.
//
// The notes are the ones the song wrote, not notes found by listening to the sound.
import fs from 'node:fs';
import path from 'node:path';
import { writeWav16 } from '../core/wav.js';
import { noteName } from '../core/pitch.js';
import { beatTime } from '../core/timing.js';

const STEP = 0.25; // seconds between loudness readings

/** Loudness every STEP seconds, dB. */
function loudness([L, R], rate) {
  const hop = Math.round(STEP * rate);
  const out = [];
  for (let start = 0; start + hop <= L.length; start += hop) {
    let e = 0;
    for (let i = start; i < start + hop; i++) e += ((L[i] + R[i]) / 2) ** 2;
    out.push(+(20 * Math.log10(Math.sqrt(e / hop) + 1e-9)).toFixed(1));
  }
  return out;
}

function sumOf(parts) {
  const n = Math.max(...parts.map(([l]) => l.length));
  const L = new Float32Array(n),
    R = new Float32Array(n);
  for (const [l, r] of parts) {
    for (let i = 0; i < l.length; i++) {
      L[i] += l[i];
      R[i] += r[i];
    }
  }
  return [L, R];
}

/** song: from loadSong(). result: from renderSong(). Returns the folder written. */
export function writeDebug(song, result) {
  const dir = path.join(result.dir, 'debug');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.wav')) fs.unlinkSync(path.join(dir, f));

  const rate = result.session.rate;
  const { inMix } = result.mixed;
  const parts = Object.keys(inMix).map((name, i) => {
    const file = `${String(i).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`;
    writeWav16(path.join(dir, file), inMix[name], rate);
    const score = result.prepared[name].score;
    return {
      id: name,
      instrument: song.tracks[name].instrument,
      kind: result.prepared[name].kind,
      file,
      has_notes: !!score,
      notes: (score || []).map((n) => ({
        t: +n.t.toFixed(3),
        d: +n.d.toFixed(3),
        m: n.m ?? null,
        n: n.m === null || n.m === undefined ? 'hit' : noteName(n.m),
        ...(n.label ? { label: n.label } : {}),
      })),
      level: loudness(inMix[name], rate),
    };
  });

  const master = (song.mix.master || []).map((fx) => fx.name);
  const data = {
    slug: song.slug,
    title: song.meta.title || song.slug,
    seconds: +Math.max(...Object.values(inMix).map(([l]) => l.length / rate)).toFixed(3),
    bpm: song.meta.bpm ?? null,
    // With master effects the mix is not the sum of the parts any more: the debugger plays the parts.
    note: master.length
      ? `The mix also has master effects (${master.join(', ')}). The parts here are heard before them.`
      : '',
    sections: (song.sections || []).map((s) => ({
      t: +(s.t ?? beatTime(s.beat, song.meta.bpm)).toFixed(3),
      name: s.name,
    })),
    parts,
    level: loudness(sumOf(Object.values(inMix)), rate),
  };
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data));
  return dir;
}
