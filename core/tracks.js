// A song kept the way a studio keeps it: one saved track per instrument, and the mix made from the tracks.
//
//   <song folder>/
//     <song>.wav        the mix, stereo 16-bit
//     tracks/<name>.wav one file per instrument, stereo 32-bit float at its true level, no effects
//     tracks/keys.json  what each saved track was computed from (a hash of its inputs)
//     meta.json         length, faders, effects, what was computed and what was taken from disk
//     levels.json       loudness of each track in the mix
//
// A track is computed again only when its inputs change (the instrument's setup or its notes).
// A fader or effect change only redoes the mix, never an instrument.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeWavFloat, writeWav16, readWav } from './wav.js';
import { circular } from './timing.js';

const db = (x) => 20 * Math.log10(Math.abs(x) + 1e-30);
const round1 = (x) => +x.toFixed(1);
const PEAK_TARGET = 0.891; // the mix is scaled so its highest peak sits 1 dB under full scale

export class Song {
  constructor(dir, { rate = 48000 } = {}) {
    this.dir = dir;
    this.slug = path.basename(dir);
    this.rate = rate;
    this.tracksDir = path.join(dir, 'tracks');
    fs.mkdirSync(this.tracksDir, { recursive: true });
    this.keysFile = path.join(this.tracksDir, 'keys.json');
    this.keys = fs.existsSync(this.keysFile) ? JSON.parse(fs.readFileSync(this.keysFile, 'utf8')) : {};
    this.tracks = {}; // name -> [L, R]
    this.info = {}; // name -> { computed, ...notes from the instrument }
  }

  trackFile(name) {
    return path.join(this.tracksDir, `${name}.wav`);
  }

  key(inputs) {
    return crypto.createHash('sha1').update(JSON.stringify(inputs)).digest('hex');
  }

  /** True when this track is already saved for exactly these inputs. */
  has(name, inputs) {
    return this.keys[name] === this.key(inputs) && fs.existsSync(this.trackFile(name));
  }

  /** Save a freshly computed track (stereo, already placed left to right). */
  put(name, inputs, stereo, note = {}) {
    writeWavFloat(this.trackFile(name), stereo, this.rate);
    this.keys[name] = this.key(inputs);
    fs.writeFileSync(this.keysFile, JSON.stringify(this.keys, null, 1));
    this.tracks[name] = stereo;
    this.info[name] = { ...note, computed: true };
  }

  /** Take a saved track from disk. */
  load(name, note = {}) {
    const { channels, rate } = readWav(this.trackFile(name));
    if (rate !== this.rate)
      throw new Error(`${this.trackFile(name)} is at ${rate} Hz, the song at ${this.rate} Hz`);
    this.tracks[name] = channels;
    this.info[name] = { ...note, computed: false };
    return this.tracks[name];
  }

  /**
   * Mix the tracks to <song>.wav.
   *   faders:  { track: dB }       0 when not given; null leaves a track out of the mix (it stays on disk)
   *   effects: { track: [effect] } applied to a copy of that track, in order, before its fader
   *   master:  [effect]            applied to the sum
   *   loop:    true when the song is a loop
   *   repeat:  how many times a loop is written into the mix file, end to start (1)
   * An effect is { name, params, apply([L, R], rate) -> [L, R] } (see effects/).
   * The mix is as long as its longest track. A track effect has to keep the length; a master effect may
   * change it (a slowed-down tape is longer).
   */
  mix({ faders = {}, effects = {}, master = [], loop = false, repeat = 1 } = {}, meta = {}) {
    // in a loop every effect runs round the loop, so its tail at the end carries into the start
    if (loop) {
      effects = Object.fromEntries(Object.entries(effects).map(([k, list]) => [k, list.map(circular)]));
      master = master.map(circular);
    }
    const n = Math.max(0, ...Object.values(this.tracks).map(([l]) => l.length));
    let L = new Float32Array(n);
    let R = new Float32Array(n);
    const levels = {};
    const inMix = {}; // each track as it sits in the mix (after effects and fader, before the master gain)

    for (const [name, dry] of Object.entries(this.tracks)) {
      if (faders[name] === null) continue;
      let [l, r] = dry;
      for (const fx of effects[name] || []) {
        [l, r] = fx.apply([l, r], this.rate);
        if (l.length !== dry[0].length) {
          throw new Error(
            `effect "${fx.name}" changed the length of track "${name}": use it on the master instead`,
          );
        }
      }
      const gain = 10 ** ((faders[name] ?? 0) / 20);
      const m = Math.min(n, l.length);
      const tl = new Float32Array(n);
      const tr = new Float32Array(n);
      let energy = 0;
      for (let i = 0; i < m; i++) {
        tl[i] = gain * l[i];
        tr[i] = gain * r[i];
        L[i] += tl[i];
        R[i] += tr[i];
        energy += tl[i] ** 2 + tr[i] ** 2;
      }
      inMix[name] = [tl, tr];
      levels[name] = db(Math.sqrt(energy / (2 * m)));
    }

    // Master effects change the sum, so the per-track copies no longer add up to it exactly.
    for (const fx of master) [L, R] = fx.apply([L, R], this.rate);
    const seconds = L.length / this.rate;

    let peak = 0;
    for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const masterGain = peak > 0 ? PEAK_TARGET / peak : 1;
    for (let i = 0; i < L.length; i++) {
      L[i] *= masterGain;
      R[i] *= masterGain;
    }
    for (const [tl, tr] of Object.values(inMix)) {
      for (let i = 0; i < n; i++) {
        tl[i] *= masterGain;
        tr[i] *= masterGain;
      }
    }
    for (const k of Object.keys(levels)) levels[k] = round1(levels[k] + db(masterGain));

    const file = path.join(this.dir, `${this.slug}.wav`);
    // a loop can be written several times in a row, to hear how its end runs into its start
    const times = Math.max(1, Math.round(repeat));
    if (times > 1 && !loop) throw new Error('only a song that loops (meta.loop) can be repeated');
    const tile = (x) => {
      const y = new Float32Array(x.length * times);
      for (let k = 0; k < times; k++) y.set(x, k * x.length);
      return y;
    };
    writeWav16(file, times > 1 ? [tile(L), tile(R)] : [L, R], this.rate);
    fs.writeFileSync(
      path.join(this.dir, 'levels.json'),
      JSON.stringify({ unit: 'dBFS rms in the mix', levels }, null, 1),
    );
    const describe = (list) => list.map((fx) => ({ name: fx.name, ...fx.params }));
    fs.writeFileSync(
      path.join(this.dir, 'meta.json'),
      JSON.stringify(
        {
          name: this.slug,
          length_s: +(seconds * times).toFixed(2),
          ...(times > 1 ? { loop_written_times: times } : {}),
          rate: this.rate,
          ...meta,
          faders_db: faders,
          effects: Object.fromEntries(Object.entries(effects).map(([k, v]) => [k, describe(v)])),
          master_effects: describe(master),
          master_db: round1(db(masterGain)),
          tracks: this.info,
          files: {
            [`${this.slug}.wav`]: 'the mix, stereo 16-bit',
            'tracks/': 'one wav per instrument, 32-bit float, true level, no effects',
          },
        },
        null,
        1,
      ),
    );
    return { file, seconds: seconds * times, levels, masterDb: db(masterGain), mix: [L, R], inMix };
  }
}
