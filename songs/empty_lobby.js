// "Empty Lobby": an original piece for two physics guitars, recorded one at a time like overdubs.
//   picking: fingerpicked chord shapes held by the left hand, strings left ringing inside each chord
//   lead:    natural harmonics over the quiet sections, then the melody around the 7th fret with slides,
//            pull-offs and a twice-struck E
// Form: intro (A, 8 bars) once, then the loop (B: melody, 8 bars + C: 8 bars) LOOPS times.
//
// This song drives the hands itself (track.play) instead of giving a list of notes: it calls
// player.at(time, () => player.fret(...) / pluck(...) / slide(...)). See AGENTS.md, "Two ways to write a guitar part".
import { rng } from './lib/guitar.js';

const BPM = 70;
const BEAT = 60 / BPM;
const LOOPS = 2;
export const meta = { title: 'Empty Lobby', bpm: BPM };

const NOTE = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const midi = (n) => 12 * (+n.slice(-1) + 1) + NOTE[n.slice(0, -1)];
const OPEN = [64, 59, 55, 50, 45, 40]; // string 0 (high E) .. 5 (low E)

// chord shapes of the picking guitar: [string, fret] for the bass note, then the upper notes low to high
export const SHAPES = {
  Dm9:    [[3, 0], [2, 2], [1, 3], [0, 1], [0, 0]],      // D3 | A3 D4 F4 E4  (F and E share the top string: finger on, finger off)
  Bbmaj7: [[4, 1], [3, 3], [2, 2], [1, 3], [0, 1]],      // Bb2 | F3 A3 D4 F4
  Gm7:    [[5, 3], [3, 3], [2, 3], [1, 3]],              // G2 | F3 Bb3 D4
  A7sus4: [[4, 0], [3, 2], [2, 0], [1, 3], [0, 0]],      // A2 | E3 G3 D4 E4
  A7:     [[4, 0], [3, 2], [2, 0], [1, 2], [0, 0]],      // A2 | E3 G3 C#4 E4
  C:      [[4, 3], [3, 2], [2, 0], [1, 1], [0, 0]],      // C3 | E3 G3 C4 E4
  Am7:    [[4, 0], [3, 2], [2, 0], [1, 1], [0, 0]],      // A2 | E3 G3 C4 E4
  Gm9:    [[5, 3], [3, 3], [2, 3], [1, 3], [0, 5]],      // G2 | F3 Bb3 D4 A4
  'C/E':  [[5, 0], [4, 3], [3, 2], [2, 0], [1, 1], [0, 0]], // E2 | C3 E3 G3 C4 E4
  A7b9:   [[4, 0], [3, 2], [2, 3], [1, 2], [0, 3]],      // A2 | E3 Bb3 C#4 G4
};
const A = [['Dm9', 4], ['Bbmaj7', 4], ['Gm7', 4], ['A7sus4', 2], ['A7', 2], ['Dm9', 4], ['Bbmaj7', 4], ['Gm9', 4], ['A7', 4]];
const B = ['Bbmaj7', 'C', 'Am7', 'Dm9', 'Gm9', 'C/E', 'Gm7', 'A7b9'].map((c) => [c, 4]);
// the picking pattern: beat in the bar, which note of the shape
const PATTERN = [[0, 'bass'], [0.5, 1], [1, 2], [1.5, 3], [2, 0], [2.5, 2], [3, 'top'], [3.25, 3], [3.5, 1]];
// the melody as written: [note, beat, beats]. It is played an octave lower ("mid") or two ("deep").
const LEAD = [['A4', 0, 1], ['D5', 1, 1], ['F5', 2, 1.5], ['E5', 3.5, 0.5], ['E5', 4, 2], ['G5', 6, 1], ['E5', 7, 1],
  ['C5', 8, 1], ['E5', 9, 0.5], ['D5', 9.5, 0.5], ['C5', 10, 2], ['A4', 12, 4],
  ['A#4', 16, 1], ['D5', 17, 1], ['A5', 18, 1.5], ['G5', 19.5, 0.5], ['G5', 20, 1], ['E5', 21, 1], ['C5', 22, 2],
  ['G5', 24, 1.5], ['F5', 25.5, 0.5], ['D5', 26, 2], ['C#5', 28, 1], ['E5', 29, 1], ['A#5', 30, 1], ['A5', 31, 1]];
// where the left hand plays each melody note. "mid": around the 7th fret on the D, G and B strings,
// "deep": an octave lower on the wound strings. [string, fret, technique]
//   slideN = the finger lands N frets below and slides up into the note;  pull = sounded by pulling off the note before
const FINGER = {
  mid: {
    off: -12,
    map: {
      A3: [3, 7],
      'A#3': [3, 8],
      C4: [2, 5],
      'C#4': [2, 6],
      D4: [2, 7],
      E4: [1, 5],
      F4: [2, 10],
      G4: [1, 8],
      A4: [0, 5],
      'A#4': [0, 6],
    },
    special: {
      2: [2, 10, 'slide1'],
      10: [2, 5, 'pull'],
      18: [0, 5, 'slide2'],
      25.5: [1, 6, 'pull'],
      30: [0, 6, 'slide1'],
    },
  },
  deep: {
    off: -24,
    map: {
      A2: [5, 5],
      'A#2': [5, 6],
      C3: [5, 8],
      'C#3': [5, 9],
      D3: [4, 5],
      E3: [4, 7],
      F3: [4, 8],
      G3: [3, 5],
      A3: [3, 7],
      'A#3': [3, 8],
    },
    special: {
      2: [4, 8, 'slide1'],
      10: [4, 3, 'pull'],
      18: [3, 7, 'slide2'],
      25.5: [3, 3, 'pull'],
      30: [3, 8, 'slide1'],
    },
  },
};
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const name = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);

/** the bars of the whole performance: intro once, then the loop `loops` times. [section, bar in section, chord, beats, start beat] */
function timeline(loops = 2) {
  const out = [];
  let t = 0;
  const push = (sec, list) =>
    list.forEach(([ch, beats], bar) => {
      out.push({ sec, bar, ch, beats, t });
      t += beats;
    });
  push('A', A);
  for (let k = 0; k < loops; k++) {
    push('B', B);
    push('C', A);
  }
  return { bars: out, beats: t, seconds: t * BEAT };
}

/** the fingerpicking that opens the song and never stops */
function playPicking(g, { loops = 2, t0 = 0.5, register = 'mid', log } = {}) {
  const r = rng(5),
    TL = timeline(loops),
    off = FINGER[register].off,
    held = [0, 0, 0, 0, 0, 0];
  const at = (beat, dt, fn) => g.at(Math.max(0, t0 + beat * BEAT + dt), fn);
  let secB = 0;
  for (const bar of TL.bars) {
    if (bar.sec === 'B' && bar.bar === 0) secB = bar.t;
    const shape = SHAPES[bar.ch];
    // under the melody the chord drops any note a semitone away from it
    let up = shape.slice(1);
    if (bar.sec === 'B') {
      const mel = LEAD.filter(([, s, d]) => s < 4 * bar.bar + 4 && s + d > 4 * bar.bar).map(([n]) => midi(n) + off);
      const ok = up.filter(([s, f]) => !mel.some((m) => [1, 13].includes(Math.abs(m - (OPEN[s] + f)))));
      if (ok.length) up = ok;
    }
    const notes = [shape[0], ...up],
      used = new Set(notes.map(([s]) => s));
    // the left hand moves to the new shape just before the bar; strings the new chord does not use are stopped
    const first = {};
    for (const [s, f] of notes) if (!(s in first)) first[s] = f;
    for (let s = 0; s < 6; s++) {
      if (used.has(s)) {
        if (held[s] !== first[s]) {
          const f = first[s];
          at(bar.t, -0.075, () => g.fret(s, f));
          held[s] = f;
        }
      } else {
        if (held[s] !== 0) at(bar.t, -0.075, () => g.fret(s, 0));
        held[s] = 0;
      } // open strings are left to ring
    }
    const soft = bar.sec === 'B' ? 0.9 : 1,
      swell = 0.9 + 0.2 * Math.sin((Math.PI * (bar.bar + 0.5)) / 9); // a gentle arch over each section
    for (const [b, w] of PATTERN) {
      if (b >= bar.beats) continue;
      const [s, f] = w === 'bass' ? notes[0] : w === 'top' ? up[up.length - 1] : up[Math.min(w, up.length - 1)];
      const t = bar.t + b,
        hum = (r() - 0.5) * 0.012;
      if (held[s] !== f) {
        at(t, -0.07, () => g.fret(s, f, { time: 0.02 }));
        held[s] = f;
      }
      // thumb with the flesh on the bass, fingers with some nail, accents on beats 1 and 3
      const bass = w === 'bass',
        accent = bass ? 1.25 : b === 2 ? 1.0 : 0.82,
        force = soft * swell * accent * (0.95 + 0.25 * r());
      const o = bass
        ? { force: force * 1.15, nail: 0.15, from: 0.15, angle: 12 }
        : { force: force * 0.8, nail: 0.55, from: 0.115 + 0.02 * r(), angle: 32 };
      at(t, hum, () => g.pluck(s, o));
      if (log) log.push({ t: t0 + t * BEAT + hum, s, f });
    }
  }
  return t0 + TL.seconds;
}

/** natural harmonics at the top of the quiet sections, and the melody */
function playLead(g, { loops = 2, t0 = 0.5, register = 'mid', log } = {}) {
  const TL = timeline(loops),
    F = FINGER[register];
  const at = (beat, dt, fn) => g.at(Math.max(0, t0 + beat * BEAT + dt), fn);
  for (const bar of TL.bars) {
    if (bar.sec !== 'B' && bar.bar === 0) {
      // two natural harmonics: A4 on the D string's 7th fret, then E5 on the high E's 12th
      for (const [s, f, b, force] of [
        [3, 7, 0, 0.9],
        [0, 12, 1.5, 0.75],
      ]) {
        at(bar.t + b, -0.1, () => g.fret(s, f, { touch: true }));
        at(bar.t + b, 0, () => g.pluck(s, { force, nail: 0.7, from: 0.08, angle: 30 }));
        at(bar.t + b, 0.12, () => g.fret(s, 0, { lift: 0.02 }));
        if (log)
          log.push({ t: t0 + (bar.t + b) * BEAT, s, f, harm: true });
      }
      at(bar.t + 3.6, 0, () => {
        g.mute(3, 0.1);
        g.mute(0, 0.1);
      });
    }
    if (bar.sec !== 'B' || bar.bar !== 0) continue;
    const N = LEAD.map(([n, s, d], i) => {
      const [str, fr, tech] = F.special[s] || F.map[name(midi(n) + F.off)];
      return { n, s, d, str, fr, tech, i };
    });
    N.forEach((x, i) => {
      const prev = N[i - 1],
        p = x.s % 16;
      // the phrase swells to its middle and eases off; quick notes a hair early, the note after a long one a hair late
      let force = 0.95 + 0.45 * Math.sin((Math.PI * Math.min(p, 14)) / 14) + (x.s % 4 === 0 ? 0.08 : 0);
      if (x.d >= 2 && p >= 10) force -= 0.1;
      const lag = x.d <= 0.5 ? -0.025 : prev && prev.d >= 2 ? 0.035 : 0,
        t = bar.t + x.s;
      const next = N.slice(i + 1).find((y) => y.str === x.str);
      if (x.tech === 'pull') {
        at(t, lag, () => g.pullOff(x.str, x.fr, 0.0007)); // a small sideways flick: softer than a plucked note, as a pull-off is
      } else {
        const pullNext = N[i + 1] && N[i + 1].tech === 'pull' ? N[i + 1].fr : 0; // the lower finger is already down for the pull-off
        const land = x.tech && x.tech.startsWith('slide') ? x.fr - +x.tech.slice(5) : x.fr;
        if (pullNext) at(t, lag - 0.11, () => g.fret(x.str, pullNext));
        at(t, lag - 0.075, () => g.fret(x.str, land, { keep: !!pullNext }));
        at(t, lag, () => g.pluck(x.str, { force, nail: 0.55, from: 0.12, angle: 30 }));
        if (land !== x.fr) at(t, lag + 0.012, () => g.slide(x.str, x.fr, 0.075));
      }
      // a note that is slid into only reaches its pitch after the slide: its pitch is checked 90 ms later
      if (log) log.push({ t: t0 + t * BEAT + lag, s: x.str, f: x.fr, late: x.tech && x.tech !== 'pull' ? 0.09 : 0 });
      // the note is let go a little after its written end, unless the same string is already playing the next one
      const end = x.s + x.d + 1.0; // (left ringing a beat past its written end)
      if (!next || next.s > end + 0.2) at(bar.t + end, 0, () => g.fret(x.str, 0, { lift: 0.07 }));
    });
  }
  return t0 + TL.seconds;
}

// Where each guitar sits in the stereo picture: pans of its two close microphones (neck, body).
// Both tracks last as long as the whole form plus a tail, so they line up. Each returns the notes it
// played, so the renderer can check their pitch.
function part(playFn, micPans) {
  return {
    instrument: 'guitar',
    micPans,
    play(player, t0) {
      const log = [];
      const end = playFn(player, { loops: LOOPS, t0, log });
      return { end, seconds: t0 + timeline(LOOPS).seconds + 4, log };
    },
  };
}
export const tracks = {
  picking: part(playPicking, [-0.85, -0.45]),
  lead: part(playLead, [0.0, 0.4]),
};
