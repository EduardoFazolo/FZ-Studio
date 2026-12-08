// Isaac Albéniz: Asturias (Leyenda), bars 1-62: the first three parts, up to the coda sign, before the
// Andante tranquillo. The music is in the public domain (Albéniz died in 1909). Fingerings follow the free
// edition revised by Eythor Thorlaksson (The Guitar School - Iceland). Andante, quarter = 92, 3/4.
//
//  part 1 (bars 1-16, p):   each beat p i p m. The thumb plays the melody, i/m the open B between its notes.
//  part 2 (bars 17-36, f):  16th triplets p i m: thumb melody, open B, high B (1st string, 7th fret). From bar 25
//                           a rasgueado chord on each bar's downbeat and two open Bs after each thumb note.
//  part 3 (bars 37-62):     the same triplets on chords at the VIII/VII position, the opening returns (bars 49-52),
//                           a held low B under D#/F# triplets (53-58), a pizzicato arpeggio up the neck, a harmonic
//                           at the 19th fret and the E chord at the coda sign.
export const meta = { title: 'Asturias (Albéniz), bars 1-62', bpm: 92 };

// thumb notes [string, fret] (0 = high E ... 5 = low E); SL = slide into it on the same string (the score's line)
const E3 = [4, 7],
  B3 = [3, 9],
  C4 = [3, 10],
  A3 = [3, 7],
  G3 = [4, 10],
  Fs3 = [4, 9],
  D4 = [3, 12],
  B2 = [5, 7],
  D3 = [5, 10],
  C3 = [5, 8],
  A3b = [4, 12];
const As3 = [3, 8],
  Gop = [2, 0],
  D4b = [2, 7],
  D3o = [3, 0],
  E2 = [5, 0];
const SL = (n) => [...n, 'slide'];
const THEME = [E3, B3, C4, A3, B3, G3];
const THEME4 = [E3, [2, 4], [2, 5], A3, [2, 4], [2, 0]]; // bars 17-23: 4th position (B, C on the 3rd string, open G)

// ---- part 1: bars 1-16 (p i p m)
const P1 = [
  THEME,
  THEME,
  THEME,
  [A3, Fs3, G3, A3, Fs3, G3],
  THEME,
  THEME,
  THEME,
  [A3, Fs3, G3, E3, D3, C3],
  [B2, B3, C4, A3, B3, Fs3],
  [B2, B3, C4, A3, B3, Fs3],
  [B2, Fs3, A3, SL(B3), C4, D4],
  [B3, C4, A3, B3, G3, Fs3],
  [B2, B3, C4, A3, B3, Fs3],
  [B2, B3, C4, A3, B3, Fs3],
  [B2, A3, SL(B3), C4, D4, B3],
  [C4, A3b, B3, G3, A3, [4, 9, 'short']],
];
// part-1 style bars that come back (49-52)
const P1B = [[B2, B3, C4, A3, B3, Fs3], [A3, Fs3, G3, A3, Fs3, G3], [E3, Fs3, G3, A3, Fs3, G3], [E3, Fs3, G3, E3, D3, C3]];

// chords (rasgueado, upward: low string first)
const BMAJ7 = [[5, 7], [4, 9], [3, 9], [2, 8], [1, 7], [0, 7]]; // B major, barre VII
const E9 = [[5, 0], [4, 10], [3, 9], [2, 0], [1, 0], [0, 12]]; // bar 33: E, G G B B (unisons), high E
const C8 = [[5, 8], [4, 11], [3, 10], [2, 9], [1, 8], [0, 8]]; // barre VIII: C G# C E G C
// triplet tops (i, m)
const HB = [[1, 0], [0, 7]], BB = [[1, 0], [1, 0]], EC = [[2, 9], [0, 8]], FC = [[1, 7], [0, 8]], DB = [[2, 8], [0, 7]];
const DF = [[2, 8], [1, 7]], GE = [[1, 8], [0, 0]];

// bars 17-58 in triplets: { ch: chord on beat 1 (replaces the first thumb note), bass: extra low note with beat 1,
//   hold: bass held for the bar, mel: 6 thumb notes (null = the chord's eighth), top: [i, m] notes, v }
const T = (mel, top, o = {}) => ({ mel, top, ...o });
const P23 = [
  // 17-24 (f)
  T(THEME4, HB, { bass: E2 }), T(THEME4, HB, { bass: E2 }), T(THEME4, HB, { bass: E2 }), T([A3, [3, 4], [3, 5], A3, [3, 4], [3, 5]], HB),
  T(THEME4, HB, { bass: E2 }), T(THEME4, HB, { bass: E2 }), T(THEME4, HB, { bass: E2 }), T([A3, [3, 4], [3, 5], E3, [4, 5], [4, 3]], HB, { v: 0.85 }),
  // 25-32 (mf): B chord, then the bar-9 line in triplets
  T([null, B3, C4, A3, B3, Fs3], BB, { ch: BMAJ7 }), T([null, B3, C4, A3, B3, Fs3], BB, { ch: BMAJ7 }),
  T([null, Fs3, A3, SL(B3), C4, D4], BB, { ch: BMAJ7 }), T([B3, C4, A3, B3, G3, Fs3], BB),
  T([null, B3, C4, A3, B3, Fs3], BB, { ch: BMAJ7 }), T([null, B3, C4, A3, B3, Fs3], BB, { ch: BMAJ7 }),
  T([null, Fs3, A3, SL(B3), C4, D4], BB, { ch: BMAJ7 }), T([B3, C4, A3b, B3, G3, B3], BB),
  // 33-36 (f): E chord at IX
  T([null, B3, C4, A3b, B3, G3], BB, { ch: E9, v: 1.12 }), T([null, B3, C4, A3b, B3, G3], BB, { ch: E9, v: 1.12 }),
  T([null, B3, C4, A3b, B3, G3], BB, { ch: E9, v: 1.12 }), T([A3b, Fs3, G3, A3b, Fs3, G3], BB),
  // 37-45: VIII / VII
  T([null, C4, D4, B3, SL(C4), [4, 11]], EC, { ch: C8 }), T([null, C4, D4, B3, C4, [4, 11]], EC, { ch: C8 }), T([null, C4, D4, B3, C4, [4, 11]], EC, { ch: C8 }),
  T([A3, Fs3, G3, A3, E3, Fs3], FC, { pre: [[3, 7], [1, 7], [0, 8]] }),
  T([null, B3, C4, As3, SL(B3), Fs3], DB, { ch: BMAJ7 }),
  T([null, C4, D4, B3, SL(C4), [4, 11]], EC, { ch: C8 }),
  T([null, B3, C4, As3, B3, Fs3], DB, { ch: BMAJ7 }),
  T([null, C4, D4, B3, C4, [4, 11]], EC, { ch: C8 }),
  T([null, B3, C4, A3, B3, G3], HB, { ch: BMAJ7 }),
  // 46-48 (dim.)
  T([A3, Fs3, G3, A3, Fs3, G3], HB, { v: 0.95 }), T([E3, Fs3, G3, A3, Fs3, G3], HB, { v: 0.9 }), T([E3, Fs3, G3, E3, D3o, C3], HB, { v: 0.8 }),
];
const P3B = [
  // 53-58 (mf, VII): low B held, D#/F# or G/E above
  T([B2, Fs3, B3, C4, As3, SL(B3)], DF, { hold: true }),
  T([B2, Gop, C4, D4b, B3, C4], GE, { hold: true }),
  T([B2, Fs3, B3, C4, As3, SL(B3)], DF, { hold: true }),
  T([B2, Gop, C4, D4b, B3, C4], GE, { hold: true }),
  T([B2, Fs3, B3, C4, As3, C4], DF, { hold: true }),
  T([B3, C4, As3, C4, B3, Fs3], DF, { v: 0.85 }),
];

let PALM_OFF = 0; // beat at which the pizzicato run ends (set by notes())
// the palm comes off the strings after the pizzicato run (before the harmonic)
const extra = (beatSeconds) => [[PALM_OFF * beatSeconds - 0.05, (player) => player.palm(0)]];

function notes() {
  const N = [];
  const p1 = (bar, b0, v) =>
    bar.forEach(([s, f, tech], j) => {
      const b = b0 + j * 0.5;
      N.push({
        b,
        s,
        f,
        r: 'b',
        v: v * 1.1,
        d: tech === 'short' ? 0.25 : 0.5,
        ...(tech && tech !== 'short' ? { tech } : {}),
      }); // p: the melody
      N.push({ b: b + 0.25, s: 1, f: 0, r: 'c', v: v * 0.72, finger: j % 2 ? 'm' : 'i' }); // i / m: the open B
    });
  const chord = (ch, b, v) => {
    ch.forEach(([s, f]) => N.push({ b: b - (s === 1 ? 0.06 : 0.15), s, f, tech: 'place' })); // the grip goes down just before the beat
    ch.forEach(([s, f], k) =>
      N.push({
        b: b + k * 0.018,
        s,
        f,
        r: k ? 'c' : 'b',
        v: v * (1.05 - 0.03 * k),
        strum: true,
        finger: k ? 'i' : 'p',
        d: 0.45,
      }),
    );
  };
  const trip = (B, b0, v) => {
    if (B.ch) chord(B.ch, b0, v * 1.15);
    if (B.pre) B.pre.forEach(([s, f]) => N.push({ b: b0 - 0.15, s, f, tech: 'place' }));
    if (B.bass) N.push({ b: b0, s: B.bass[0], f: B.bass[1], r: 'b', v: v * 1.05, d: 0.5 });
    B.mel.forEach((m, j) => {
      const b = b0 + j * 0.5;
      if (m) {
        const [s, f, tech] = m;
        N.push({
          b,
          s,
          f,
          r: 'b',
          ...(j === 0 && B.bass ? { r: 'c', finger: 'i' } : {}),
          v: v * (j === 0 && B.hold ? 1.15 : 1.05),
          ...(tech ? { tech } : {}),
          ...(j === 0 && B.hold ? { d: 2.9 } : { d: 0.5 }),
        });
      }
      if (!m && j === 0) return; // the chord's eighth
      const fi = j === 0 && B.bass ? ['m', 'a'] : ['i', 'm'];
      B.top.forEach(([s, f], k) =>
        N.push({ b: b + (k + 1) / 6, s, f, r: 'c', v: v * (k ? 0.8 : 0.72), finger: fi[k] }),
      );
    });
  };
  let bar = 0;
  P1.forEach((B) => {
    p1(B, bar * 3, bar < 8 ? 0.85 : 1.05);
    bar++;
  }); // 1-16
  P23.forEach((B, k) => {
    const v = (k < 8 ? 1.1 : k < 16 ? 1.0 : 1.05) * (B.v || 1);
    trip(B, bar * 3, v);
    bar++;
  }); // 17-48
  P1B.forEach((B, k) => {
    p1(B, bar * 3, 0.82 + 0.06 * k);
    bar++;
  }); // 49-52 (p, cresc.)
  P3B.forEach((B) => {
    trip(B, bar * 3, 1.0 * (B.v || 1));
    bar++;
  }); // 53-58
  // 59-60: pizzicato arpeggio up the B major chord, thumb (pulgar), accelerating
  const arp = [[5, 7], [4, 6], [4, 9], [3, 9], [2, 8], [1, 7], [0, 7], [3, 13], [2, 11], [1, 12], [0, 11], [0, 14]];
  let t = bar * 3,
    step = 0.5;
  arp.forEach(([s, f], k) => {
    N.push({ b: t, s, f, r: 'b', v: 0.95 + 0.02 * k, palm: 0.55 });
    t += step + (k === 6 ? 0.25 : 0);
    step = Math.max(0.38, step * 0.95);
  });
  PALM_OFF = t;
  // 61: harmonic at the 19th fret (fermata)
  N.push({ b: t + 0.6, s: 0, f: 19, tech: 'harm', r: 'm', v: 1.0 });
  // 62: E chord over G# at the coda sign (p), let ring
  const e = t + 4.2;
  [
    [5, 4, 'p'],
    [3, 2, 'i'],
    [2, 1, 'm'],
    [1, 0, 'a'],
  ].forEach(([s, f, fi]) => N.push({ b: e, s, f, r: fi === 'p' ? 'b' : 'c', v: 0.75, finger: fi }));
  // a note whose time runs out long before its string plays again would be damped by a right-hand finger the
  // triplets need (i/m): let those ring instead (the left finger lifting is enough)
  const SPB = 60 / meta.bpm;
  for (const x of N)
    if (x.d && x.r && !x.strum && x.d < 2 && x.b >= 72) {
      const nx = N.filter((y) => y.s === x.s && y.r && y.b > x.b + 0.01).reduce((a, y) => Math.min(a, y.b), 1e9);
      if ((nx - x.b - x.d) * SPB >= 0.5) delete x.d;
    }
  return N.map((x) => {
    const y = { ...x };
    for (const k of Object.keys(y)) if (y[k] === undefined) delete y[k];
    return y;
  });
}

export const tracks = {
  guitar: { instrument: 'guitar', seed: 17, humanize: 5, tail: 6, notes, extra },
};
