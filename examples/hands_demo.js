// A ~15-second tour of what the hands can do on the physics guitar:
// 0–9 s: a note and a slide along the string, knocks on the top with different parts of the hand in
// different places, and the hand sliding over the wood.
// 9–14.5 s: a quick 5-second Spanish-flavored fingerstyle musical phrase in A minor.
// It drives the hands itself (track.play): it says what they should do and when, hands.js works out how.
export const meta = { title: 'Hands Demo', bpm: 60 };

// spots on the top (m; x from the neck joint toward the tail, y toward the bass side)
const SPOTS = { kick: [0.24, 0.07], slap: [0.215, -0.085], lower: [0.41, 0.03], upper: [0.105, -0.085] };

function play(g, t0) {
  const log = [];
  const pluck = (t, s, f, o) => {
    g.at(t0 + t, () => g.pluck(s, o));
    log.push({ t: t0 + t, s, f });
  };
  const bass = { force: 1.15, nail: 0.2, from: 0.145, angle: 16, finger: 'p' };
  const inner = (finger) => ({ force: 0.72, nail: 0.45, from: 0.125, angle: 28, finger });
  const mel = (finger, force = 0.96) => ({ force, nail: 0.6, from: 0.115, angle: 34, finger });

  // 0.0–2.6 s: a note, the finger slides up the string, and back down, then two quick notes
  g.at(t0 - 0.08, () => g.fret(2, 2));
  pluck(0, 2, 2, { force: 1.0, nail: 0.5, from: 0.12, angle: 30 });
  g.at(t0 + 0.55, () => g.slide(2, 7, 0.28));
  g.at(t0 + 1.25, () => g.drag(2, 2, 0.45));
  pluck(2.05, 4, 0, { force: 1.1, nail: 0.15, from: 0.15, angle: 12 });
  pluck(2.4, 2, 2, { force: 0.9, nail: 0.55, from: 0.125, angle: 32 });

  // 3.1–5.8 s: knocks with heel, fingers, thumb, fingertip, nail
  g.at(t0 + 3.1, () => g.tap({ part: 'heel', at: SPOTS.kick, v: 0.22 }));
  g.at(t0 + 3.65, () => g.tap({ part: 'fingers', at: SPOTS.slap, v: 0.28 }));
  g.at(t0 + 4.3, () => g.tap({ part: 'thumb', at: SPOTS.lower, v: 0.28 }));
  g.at(t0 + 4.95, () => g.tap({ part: 'finger', at: SPOTS.upper, v: 0.3 }));
  g.at(t0 + 5.35, () => g.tap({ part: 'nail', at: SPOTS.upper, v: 0.3 }));

  // 6.0–8.1 s: the hand rests on the top and slides over the wood, down to the lower bout and back
  g.at(t0 + 6.0, () => g.rest({ at: SPOTS.kick }));
  g.at(t0 + 6.2, () => g.glideTo(SPOTS.lower, 0.65));
  g.at(t0 + 7.05, () => g.glideTo([0.15, 0.06], 0.7));
  g.at(t0 + 7.95, () => g.lift());

  // 8.5–13.7 s: ~5-second Spanish-flavored fingerstyle phrase in A minor (Am → Dm → E7 → Am)
  // Pre-place Am grip (s2 f2, s1 f1) while the right hand returns to the strings
  g.at(t0 + 8.15, () => {
    g.fret(2, 2);
    g.fret(1, 1);
    g.fret(0, 0);
  });

  // Bar 1 (8.5–9.7 s): Am arpeggio with singing high E
  pluck(8.5, 4, 0, bass);
  pluck(8.5, 0, 0, mel('a', 0.95));
  pluck(8.7, 2, 2, inner('i'));
  pluck(8.9, 1, 1, inner('m'));
  pluck(9.1, 0, 0, mel('a', 0.88));
  pluck(9.3, 1, 1, inner('m'));
  pluck(9.5, 2, 2, inner('i'));

  // Bar 2 (9.7–10.9 s): Dm arpeggio (s3 f0, s2 f2, s1 f3, s0 f1)
  g.at(t0 + 9.52, () => {
    g.fret(1, 3);
    g.fret(0, 1);
  });
  pluck(9.7, 3, 0, bass);
  pluck(9.7, 0, 1, mel('a', 1.0));
  pluck(9.9, 2, 2, inner('i'));
  pluck(10.1, 1, 3, inner('m'));
  g.at(t0 + 10.16, () => g.fret(0, 0));
  pluck(10.35, 0, 0, mel('a', 0.92));
  pluck(10.55, 1, 3, inner('m'));

  // Bar 3 (10.9–12.1 s): E7 cadence (s5 f0, s2 f1, s1 f0, s0 f0 -> s1 f3 -> s1 f0)
  g.at(t0 + 10.74, () => {
    g.fret(2, 1);
    g.fret(1, 0);
  });
  pluck(10.95, 5, 0, bass);
  pluck(10.95, 0, 0, mel('a', 0.96));
  pluck(11.15, 2, 1, inner('i'));
  g.at(t0 + 11.24, () => g.fret(1, 3));
  pluck(11.42, 1, 3, mel('m', 0.96));
  g.at(t0 + 11.62, () => g.fret(1, 0));
  pluck(11.8, 1, 0, inner('m'));

  // Bar 4 (12.15–13.9 s): Resolved Am rolled chord + ringing high A (s0 f5)
  g.at(t0 + 11.98, () => {
    g.fret(3, 2);
    g.fret(2, 2);
    g.fret(1, 1);
  });
  pluck(12.2, 4, 0, bass);
  pluck(12.25, 2, 2, inner('i'));
  pluck(12.3, 1, 1, inner('m'));
  pluck(12.35, 0, 0, mel('a', 0.95));
  g.at(t0 + 12.75, () => {
    g.fret(3, 0);
    g.fret(2, 0);
    g.fret(1, 0);
    g.fret(0, 5);
  });
  pluck(12.98, 0, 5, mel('a', 1.05));

  return { end: t0 + 14.3, log };
}

export const tracks = { guitar: { instrument: 'guitar', tail: 0.4, play } };
