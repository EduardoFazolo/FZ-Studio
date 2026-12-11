// Runs the physics on the audio thread, live. Output channels: one per microphone (direct sound, Pa),
// then the room feed, then the bridge pickup.
// Every action, from the page or from a song, goes through hands that have to travel there.
import { Guitar } from '../src/engine.js';
import { Hands } from '../src/hands.js';
import { MIC_NOISE_PA } from '../src/studio.js';
import { initMicEngine, createMicFromEngine } from '../../microphones/wasm.js';
import { performNotes, notesEnd } from '../perform.js';
import { LEAD_IN } from '../../../../core/timing.js';
import { SONGS } from '/lab/songs.js'; // written by the server: every guitar track of every song in songs/

const BY_HAND = new Set([
  'touch',
  'pluck',
  'strum',
  'fret',
  'frets',
  'hammer',
  'pullOff',
  'bend',
  'slide',
  'tap',
  'mute',
  'palm',
]);

class GuitarProcessor extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const p = o.processorOptions;
    this.g = new Guitar(sampleRate, p.body, p.wasm, { mics: p.mics });
    this.H = new Hands(this.g, { live: true });
    this.nMic = p.mics.length;
    this.micEngine = p.micsWasm ? initMicEngine(p.micsWasm) : null;
    this.micProcs = new Array(this.nMic).fill(null);
    if (p.micSpecs) this.setMicModels(p.micSpecs);
    this.buf = [];
    for (let i = 0; i < this.nMic + 2; i++) this.buf.push(new Float32Array(128));
    this.blocks = 0;
    this.spent = 0;
    this.load = 0;
    this.seed = 1;
    this.songEnd = 0; // when the song being played ends, in the guitar's time
    // a string just left the touching finger (the phone buzzes)
    this.H.onSlip = (s, F) => this.port.postMessage({ type: 'slip', s, F });
    this.port.onmessage = (e) => {
      try {
        this.msg(e.data);
      } catch (err) {
        // tell the page instead of failing silently on the audio thread
        this.port.postMessage({
          type: 'error',
          what: e.data.type,
          message: String(err && err.stack ? err.stack : err),
        });
      }
    };
  }

  setMicModels(specs) {
    if (!this.micEngine) return;
    for (let i = 0; i < this.nMic; i++) {
      const sp = specs[i];
      if (!sp || !sp.model || sp.model === 'ideal') {
        this.micProcs[i] = null;
      } else {
        this.micProcs[i] = createMicFromEngine(this.micEngine, sp.model, {
          rate: sampleRate,
          pattern: sp.pattern ?? sp.a,
          incidence: sp.incidence ?? 1.0,
          seed: 99 + i,
          noise: true,
          slot: i,
        });
      }
    }
  }

  /** Play a list of notes ({ b, s, f, r, ... }, beats): the same code a render uses, starting `lead` seconds from now. */
  playNotes(notes, opts, lead) {
    const H = this.H;
    const start = this.g.time + lead - LEAD_IN; // performNotes counts from the start of a recording
    const player = H.player();
    const shifted = Object.create(player);
    shifted.at = (t, fn) => player.at(t + start, fn);
    performNotes(shifted, H, notes, opts);
    H.plan();
    return start + LEAD_IN + notesEnd(notes, opts.bpm);
  }

  msg(m) {
    const g = this.g,
      H = this.H;
    // playing by hand while a song is running stops the song: otherwise the hands would finish the whole
    // song first and only then do what was asked
    if (BY_HAND.has(m.type) && g.time < this.songEnd) {
      H.halt();
      this.songEnd = 0;
      this.port.postMessage({ type: 'interrupted' });
    }
    switch (m.type) {
      case 'touch':
        H.touch(m.ph, m);
        break;
      case 'pluck':
        H.do('pluck', { s: m.s, o: m.o || {} });
        break;
      case 'strum':
        H.do('strum', { strings: m.strings, o: { ...(m.o || {}), gap: m.gap } });
        break;
      case 'fret':
        H.do('fret', { s: m.s, f: m.f, o: m.o || {} });
        break;
      case 'frets': // a whole chord shape at once
        H._left(
          g.time,
          m.frets.map((f, s) => ({ k: 'fret', t: g.time, s, f, o: {} })),
        );
        break;
      case 'hammer':
        H.do('fret', { s: m.s, f: m.f, o: { time: 0.006 } });
        break;
      case 'pullOff':
        H.do('pullOff', { s: m.s, f: m.f, flick: 0.0025 });
        break;
      case 'bend':
        H.do('bend', { s: m.s, z: m.z, time: 0.08 });
        break;
      case 'slide':
        H.do('slide', { s: m.s, f: m.f, time: m.time ?? 0.12 });
        break;
      case 'tap':
        H.do('tap', { o: m.o || {} });
        break;
      case 'mute':
        H.stopStrings(g.time, 0.25);
        break;
      case 'palm':
        H.do('palm', { amt: m.amt });
        break;
      case 'mics':
        g.setMics(m.mics);
        if (m.micSpecs) this.setMicModels(m.micSpecs);
        break;
      case 'micModels':
        this.setMicModels(m.specs || []);
        break;
      case 'song': {
        // one guitar track of a song from songs/, played as a render plays it
        const track = SONGS[m.key];
        if (!track) break;
        H.halt();
        let end;
        if (track.play) {
          const played = track.play(H.player(), g.time + 0.5);
          end = typeof played === 'number' ? played : played.end;
          H.plan();
        } else {
          end = this.playNotes(track.notes(), track, 0.8);
        }
        this.songEnd = end;
        this.port.postMessage({ type: 'song', end, now: g.time, audit: H.audit() });
        break;
      }
      case 'notes': {
        // an imported file
        H.halt();
        const end = this.playNotes(m.notes, m.meta, 0.8);
        this.songEnd = end;
        this.port.postMessage({ type: 'song', end, now: g.time, audit: H.audit() });
        break;
      }
      case 'stop':
        this.songEnd = 0;
        H.halt();
        break;
    }
  }

  process(_, outputs) {
    const out = outputs[0],
      n = out[0].length,
      t = Date.now();
    try {
      this.g.process(n, this.buf);
    } catch (err) {
      // report it and keep the audio thread alive (silent for this block) instead of dying without a word
      if (!this.failed)
        this.port.postMessage({
          type: 'error',
          what: 'physics',
          message: String(err && err.stack ? err.stack : err),
        });
      this.failed = true;
      for (const b of this.buf) b.fill(0);
    }
    for (let c = 0; c < out.length && c < this.buf.length; c++) {
      const o = out[c],
        b = this.buf[c];
      if (c < this.nMic) {
        const proc = this.micProcs[c];
        if (proc) {
          proc.processInto(b, null, o, n);
        } else {
          // ideal reference microphone self-noise
          for (let i = 0; i < n; i++) {
            this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
            o[i] = b[i] + (this.seed / 4294967296 - 0.5) * 3.46 * MIC_NOISE_PA;
          }
        }
      } else o.set(n === 128 ? b : b.subarray(0, n));
    }
    this.spent += Date.now() - t;
    if (++this.blocks % 8 === 0) {
      if (this.blocks % 256 === 0) {
        this.load = this.spent / (((256 * n) / sampleRate) * 1000);
        this.spent = 0;
      }
      const s = this.g.snapshot(40);
      this.port.postMessage({
        type: 'state',
        strings: s.strings,
        q: s.q,
        load: this.load,
        time: this.g.time,
        fingers: this.g.strings.map((S) => S.fingers.map((F) => [F.x, F.p, F.touch ? 1 : 0])),
        hands: this.H.pose(this.g.time),
        late: this.H.late.length ? this.H.late[this.H.late.length - 1] : null,
        taps: this.g.taps.map((T) => (T.p[0] ? [T.at[0], T.at[1], T.p[9]] : null)),
      });
      if (this.blocks % 512 === 0) this.H.trim(this.g.time - 1);
    }
    return true;
  }
}
registerProcessor('guitar-physics', GuitarProcessor);
