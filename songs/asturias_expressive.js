// Isaac Albéniz: Asturias (Leyenda), played with expression: bars 1-44 and the B chord of bar 45 held
// (about 1:24). The music is in the public domain. Same notes and fingerings as asturias.js (which follow the
// free edition revised by Eythor Thorlaksson); what changes is the playing:
//  - a feeling curve (ARC, 0 = empty ... 1 = full) runs through the piece and drives everything at once:
//    full -> louder, brighter (plucked nearer the bridge, more nail), moving forward, chords snapped;
//    empty -> soft, warm (nearer the soundhole, flesh), slower, the open B almost gone, chords rolled slowly
//  - breathing: each 4-bar phrase leans forward in its middle and breathes out at its end; the big turns get a
//    real held breath (before the storm at bar 17, after it at 24, the dark VIII section, into the last chord)
//  - legato: nothing is cut by the score's lengths. Notes ring until their string is played again or the hand
//    needs the finger: the open B under the melody, the low E pedal under the climax, the barre chords
//  - the score's slides are slower and lighter (the finger eases off as it travels)
// Andante, quarter = 96, 3/4.
export const meta = { title: 'Asturias (Albéniz), bars 1-45, with expression', bpm: 96 };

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
const C8 = [[5, 8], [4, 11], [3, 10], [2, 9], [0, 8]]; // barre VIII: C G# C E C (the score's chord: no 2nd string, no G)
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

function notes() {
  const N = [];
  // ---- the feeling along the bars (bar numbers from 1; smooth between the points)
  const ARC = [[1, 0.12], [4.6, 0.2], [8.6, 0.28], [9, 0.36], [12, 0.5], [15, 0.68], [16.4, 0.42], [17, 0.95], [20, 1.0],
    [23, 0.9], [24.6, 0.45], [25, 0.5], [28.5, 0.6], [32, 0.78], [33, 1.0], [36, 0.85], [36.8, 0.5], [37, 0.42],
    [40.5, 0.3], [41, 0.55], [43, 0.62], [44.6, 0.3], [46, 0.22]];
  const feel = (bar) => {
    for (let i = 1; i < ARC.length; i++)
      if (bar <= ARC[i][0]) {
        const [a, x] = ARC[i - 1],
          [b, y] = ARC[i],
          u = Math.max(0, (bar - a) / (b - a));
        return x + (y - x) * (u * u * (3 - 2 * u));
      }
    return ARC[ARC.length - 1][1];
  };
  // held breaths at the end of these bars (how far the tempo sinks there)
  const BREATH = { 8: 0.3, 12: 0.12, 16: 0.5, 20: 0.1, 24: 0.42, 28: 0.15, 32: 0.18, 36: 0.4, 40: 0.35, 44: 0.6 };

  // Bright, focused classical plucking geometry: crisp nail+flesh, nearer bridge (0.095-0.115 m), oblique angle (36-44 deg)
  // so strings sing with clear harmonics instead of pounding vertically into the 180 Hz top resonance.
  const MEL_O = { nail: 0.5, from: 0.11, angle: 38 };
  const BASS_O = { nail: 0.45, from: 0.115, angle: 36 };
  const TOP_O = { nail: 0.65, from: 0.105, angle: 40 };
  const CHORD_O = { nail: 0.68, from: 0.095, angle: 44 };

  const p1 = (bar, b0) =>
    bar.forEach(([s, f, tech], j) => {
      const b = b0 + j * 0.5,
        lean = j === 0 ? 1.12 : j === 2 ? 1.06 : j % 2 ? 0.92 : 0.98; // downbeat, then the sighing note on beat 2
      N.push({ b, s, f, r: 'b', v: 0.95 * lean, role: 'mel', ...(tech && tech !== 'short' ? { tech } : {}) });
      N.push({ b: b + 0.25, s: 1, f: 0, r: 'c', v: 0.72, role: 'ghost', finger: j % 2 ? 'm' : 'i' });
    });
  const chord = (ch, b, v, roll) => {
    ch.forEach(([s, f]) => N.push({ b: b - (s === 1 ? 0.06 : 0.15), s, f, tech: 'place' }));
    ch.forEach(([s, f], k) =>
      N.push({
        b: b + k * roll,
        s,
        f,
        r: k ? 'c' : 'b',
        v: v * (k === 0 ? 0.72 : 0.88 + 0.04 * k),
        role: 'chord',
        strum: true,
        finger: k ? 'i' : 'p',
        d: 0.45,
      }),
    ); // release before the triplets take over so barre grips stay clean
  };
  const trip = (B, b0, short) => {
    const I = feel(b0 / 3 + 1);
    if (B.ch) chord(B.ch, b0, 0.62 + 0.22 * I, 0.032 + 0.015 * (1 - I)); // graceful rolled Spanish chord, shimmering treble, no 180 Hz thwack
    if (B.pre) B.pre.forEach(([s, f]) => N.push({ b: b0 - 0.15, s, f, tech: 'place' }));
    if (B.bass) N.push({ b: b0, s: B.bass[0], f: B.bass[1], r: 'b', v: 0.92, role: 'mel' });
    B.mel.forEach((m, j) => {
      const b = b0 + j * 0.5,
        lean = j === 0 ? 1.12 : j === 2 ? 1.06 : j % 2 ? 0.92 : 0.98;
      if (m) {
        const [s, f, tech] = m;
        N.push({
          b,
          s,
          f,
          r: 'b',
          ...(j === 0 && B.bass ? { r: 'c', finger: 'i' } : {}),
          v: 0.95 * lean * (B.v || 1),
          role: 'mel',
          ...(tech ? { tech } : {}),
          ...(short ? { d: 0.5 } : {}),
        });
      }
      if (!m && j === 0) return;
      const fi = j === 0 && B.bass ? ['m', 'a'] : ['i', 'm'];
      B.top.forEach(([s, f], k) =>
        N.push({ b: b + (k + 1) / 6, s, f, r: 'c', v: (k ? 0.86 : 0.76) * (B.v || 1), role: 'top', finger: fi[k] }),
      );
    });
  };
  let bar = 0;
  P1.forEach((B) => {
    p1(B, bar * 3);
    bar++;
  }); // 1-16
  P23.slice(0, 28).forEach((B, k) => {
    trip(B, bar * 3, k < 8);
    bar++;
  }); // 17-44 (17-24 in 4th position: the melody lifts so the hand can move)
  const end = bar * 3;
  chord(BMAJ7, end, 0.95, 0.07); // 45: the B chord, rolled slowly, left to ring
  for (const x of N) if (x.b >= end - 0.2 && x.strum) delete x.d;

  // ---- the feeling turned into playing
  for (const x of N) {
    if (!x.r) continue;
    const bb = x.b / 3 + 1,
      I = feel(bb),
      u = ((Math.floor(bb - 1) % 4) + 0.5) / 4;
    const phrase = 0.94 + 0.12 * Math.sin(Math.PI * u); // each phrase swells to its middle
    const level = 0.75 + 0.3 * I; // empty ... full
    if (x.role !== 'chord') x.v *= level * phrase * (x.role === 'ghost' || x.role === 'top' ? 0.8 + 0.3 * I : 1); // the accompaniment thins out when it empties
    delete x.role;
  }
  // the thumb pulls the string at 35 degrees, not the usual flat 12: pulled that flat, the string starts swinging along the
  // top, which hardly moves it, and the sound swells in over 30-45 ms ("phew") at a third of the level (measured, out/phew)
  for (const x of N)
    if (x.r === 'b' && !x.strum) {
      x.o = { ...(x.o || {}), angle: 35 };
      x.v *= 0.6;
    }
  // a note whose time runs out long before its string plays again would be damped by a right-hand finger the triplets need
  const SPB = 60 / meta.bpm;
  for (const x of N)
    if (x.d && x.r && !x.strum && x.d < 2 && x.b >= 72) {
      const nx = N.filter((y) => y.s === x.s && y.r && y.b > x.b + 0.01).reduce((a, y) => Math.min(a, y.b), 1e9);
      if ((nx - x.b - x.d) * SPB >= 0.5) delete x.d;
    }
  // a string can only sound one note: when its next note is a different fret, this one is stopped just before it
  // (the finger eases off as the thumb comes), never lifted mid-ring, which flips the string to its open note for a moment
  for (const x of N)
    if (x.r && !x.strum && !x.tech) {
      const nx = N.filter((y) => y.s === x.s && y.r && y.b > x.b + 0.01).sort((a, c) => a.b - c.b)[0];
      if (!nx || nx.f === x.f || (x.f === 0 && nx.tech)) continue;
      const gap = nx.b - x.b,
        d = gap - 0.16 / SPB;
      if (gap * SPB < 1.6 && d > 0.15 && (!x.d || x.d > d)) x.d = d;
    }
  for (const x of N) if (x.tech === 'slide') delete x.tech; // the score's slide lines: the hand shifts (a light guide finger), the note is plucked
  for (const x of N) if (x.tech === 'place') delete x.role;

  // ---- time: the feeling sets the pace, phrases lean and breathe
  const tempo = (b) => {
    const bb = b / 3 + 1,
      I = feel(bb),
      barN = Math.floor(bb),
      u = bb - barN;
    let k = 0.86 + 0.2 * I; // full moves on, empty lingers
    const pu = (((barN - 1) % 4) + u) / 4;
    k *= 1 + 0.04 * Math.sin(Math.PI * pu);
    const R = BREATH[barN] ?? 0.06;
    if (u > 0.55) k *= 1 - R * ((u - 0.55) / 0.45) ** 2;
    if (bb < 1.4) k *= 0.85 + (0.15 * (bb - 1)) / 0.4; // out of silence
    if (barN >= 45) k = 0.5;
    return k;
  };
  const STEP = 0.01,
    W = [0];
  for (let i = 1; i * STEP <= end + 12; i++) W.push(W[i - 1] + STEP / tempo((i - 0.5) * STEP));
  const warp = (b) => {
    const i = Math.max(0, Math.min(W.length - 2, Math.floor(b / STEP))),
      a = b / STEP - i;
    return W[i] + (W[i + 1] - W[i]) * a;
  };
  for (const x of N) {
    const b2 = warp(x.b);
    if (x.d) x.d = warp(x.b + x.d) - b2;
    if (x.st) x.st /= tempo(x.b);
    x.b = b2;
  }
  return N.map((x) => {
    const y = { ...x };
    for (const k of Object.keys(y)) if (y[k] === undefined) delete y[k];
    return y;
  });
}

export const tracks = {
  guitar: { instrument: 'guitar', seed: 17, humanize: 5, tail: 6, notes },
};
