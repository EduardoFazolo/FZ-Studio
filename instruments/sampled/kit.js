// A drum kit, played from recordings of a real kit in a real room.
//
// Every stroke was recorded by three microphones at once: one close to the drum, one overhead, one out in
// the room. A stroke here is the three recordings of the same stroke added together, so it is the drum in
// its room and not a dry hit with reverb put on.
//
// Each way of hitting a piece (a "hit": snare rimshot, hi-hat closed...) was recorded at several strengths,
// from soft to hard ("layers"), and some layers several times ("takes"). How hard a note is played picks the
// layer; a repeated note takes the next take, so the same recording is not heard twice running.
import { rng, rms, peak } from '../../core/dsp.js';
import { readAtRate } from './bank.js';
import { soundStart } from './hits.js';

// Which close microphone each piece has, and how loud each microphone is in the balance.
// Folder names of the library: kickmic, snaremic, mid (a close pair for everything else), oh (overhead), room.
const BALANCE = {
  kick: { close: ['kickmic', 1.0], overhead: ['oh', 0.3], room: ['room', 0.34] },
  snare: { close: ['snaremic', 1.0], overhead: ['oh', 0.42], room: ['room', 0.45] },
  other: { close: ['mid', 1.0], overhead: ['oh', 0.55], room: ['room', 0.42] },
};
export const MICROPHONES = ['close', 'overhead', 'room'];

export class Kit {
  /**
   * recordings  the kit sound's recordings (from recordingsOf)
   * mics        { close, overhead, room }: the level of each microphone, 1 = the kit's own balance, 0 = off
   * seed        for the one random choice made (see play)
   */
  constructor(recordings, { rate, mics = {}, seed = 1 }) {
    for (const name of Object.keys(mics)) {
      if (!MICROPHONES.includes(name))
        throw new Error(`drum kit: unknown microphone "${name}". Known: ${MICROPHONES.join(', ')}`);
    }
    this.rate = rate;
    this.mics = { close: 1, overhead: 1, room: 1, ...mics };
    this.random = rng(seed);
    this.files = new Map(); // "mic/piece/stroke" -> recording
    this.pieces = new Map(); // piece -> hit -> layer -> [stroke names, sorted]
    for (const r of recordings) {
      const [, mic, piece] = r.file.split('/');
      const stroke = r.name.slice(mic.length + 1); // "snare_rimshot_vl3": the same on every microphone
      this.files.set(`${mic}/${piece}/${stroke}`, r);
      if (mic !== this.balance(piece).close[0]) continue;
      const m = stroke.slice(piece.length + 1).match(/^(.+?)(?:_vl(\d+))?(?:_rr\d+)?$/);
      const hits = this.pieces.get(piece) || this.pieces.set(piece, new Map()).get(piece);
      const layers = hits.get(m[1]) || hits.set(m[1], new Map()).get(m[1]);
      const layer = +(m[2] || 1);
      layers.set(layer, [...(layers.get(layer) || []), stroke].sort());
    }
    this.strokes = new Map();
    this.levels = new Map();
    this.turn = new Map();
    this.last = new Map();
    this.used = new Set();
  }

  balance(piece) {
    return BALANCE[piece] || BALANCE.other;
  }

  /** { piece: [hit names] } */
  describe() {
    return Object.fromEntries([...this.pieces].map(([piece, hits]) => [piece, [...hits.keys()].sort()]));
  }

  layers(piece, hit) {
    const hits = this.pieces.get(piece);
    if (!hits)
      throw new Error(`drum kit: no piece "${piece}". Pieces: ${[...this.pieces.keys()].join(', ')}`);
    if (!hits.has(hit))
      throw new Error(
        `drum kit: no hit "${hit}" on ${piece}. Its hits: ${[...hits.keys()].sort().join(', ')}`,
      );
    return hits.get(hit);
  }

  /** The close microphone's recording of a stroke. */
  closeRecording(piece, stroke) {
    return this.files.get(`${this.balance(piece).close[0]}/${piece}/${stroke}`);
  }

  read(mic, piece, stroke) {
    const r = this.files.get(`${mic}/${piece}/${stroke}`);
    if (!r) throw new Error(`drum kit: the ${mic} microphone has no recording of ${stroke}`);
    this.used.add(r.file);
    return readAtRate(r.path, this.rate);
  }

  /**
   * The level every stroke of a hit is multiplied by on one microphone. It is set from the hardest stroke of
   * that hit, so softer strokes stay as soft as they were played.
   */
  level(piece, hit, mic) {
    const key = `${piece}/${hit}/${mic}`;
    if (!this.levels.has(key)) {
      const layers = this.layers(piece, hit);
      const hardest = layers.get(Math.max(...layers.keys()))[0];
      const [L, R] = this.read(mic, piece, hardest);
      const start = Math.floor(0.1 * this.rate);
      const loudness = rms(L.subarray(0, start), R.subarray(0, start));
      this.levels.set(key, 0.22 / (loudness * Math.sqrt(peak(L, R) / 0.5) + 1e-6));
    }
    return this.levels.get(key);
  }

  /** One stroke: its three microphones added, cut to where the close microphone's sound starts. [L, R] */
  stroke(piece, hit, name) {
    const key = `${piece}/${name}`;
    if (this.strokes.has(key)) return this.strokes.get(key);
    let mix = null;
    let start = null;
    for (const position of MICROPHONES) {
      const [mic, share] = this.balance(piece)[position];
      const x = this.read(mic, piece, name);
      // the same cut on every microphone keeps the time between them: the room hears the drum later
      if (start === null) start = soundStart(x, this.rate);
      const gain = share * this.mics[position] * this.level(piece, hit, mic);
      const n = Math.min(mix ? mix[0].length : Infinity, x[0].length - start);
      const sum = [new Float32Array(n), new Float32Array(n)];
      for (let c = 0; c < 2; c++) {
        for (let i = 0; i < n; i++) sum[c][i] = (mix ? mix[c][i] : 0) + x[c][start + i] * gain;
      }
      mix = sum;
    }
    this.strokes.set(key, mix);
    return mix;
  }

  /**
   * Choose the stroke for a hit: `hard` (0..1) picks the recorded layer, and each call takes the layer's
   * next take. A layer with one take would repeat itself: then a neighbouring layer stands in at random
   * (never the one just played). Returns the stroke's name; stroke() gives its sound.
   */
  pick(piece, hit, hard) {
    const layers = this.layers(piece, hit);
    const ids = [...layers.keys()].sort((a, b) => a - b);
    let at = Math.min(ids.length - 1, Math.floor(Math.min(0.999, Math.max(0, hard)) * ids.length));
    const last = this.last.get(`${piece}/${hit}`);
    if (layers.get(ids[at]).length === 1 && ids.length > 2) {
      const near = [];
      for (let j = Math.max(0, at - 1); j < Math.min(ids.length, at + 2); j++) {
        if (ids[j] !== last) near.push(j);
      }
      at = near[Math.floor(this.random() * near.length)];
    }
    const takes = layers.get(ids[at]);
    const key = `${piece}/${hit}/${ids[at]}`;
    const turn = (this.turn.get(key) ?? -1) + 1;
    this.turn.set(key, turn);
    this.last.set(`${piece}/${hit}`, ids[at]);
    return takes[turn % takes.length];
  }
}
