// "Knock": a short original study for the percussive side of the guitar. The heel of the hand thumps the top
// (a kick), the fingers slap it beside the strings (a backbeat), and every second bar the hand slides down to
// the lower bout for a deeper knock and slides back. The slide is heard: skin dragging over the wood.
// Chords are picked in between.
//
// How hard: a player balances taps against notes by ear. At these speeds (0.13-0.28 m/s) the taps peak about
// 8 dB over the picked notes at the microphones; at 0.5 m/s they were 15 dB over and buried the chords.
//
// This song drives the hands itself (track.play). It only says what the hands should do and when;
// hands.js decides how they get there.
import { SHAPES } from './empty_lobby.js';

const BPM = 92;
const BEAT = 60 / BPM;
export const meta = { title: 'Knock', bpm: BPM };
const BARS = ['Dm9', 'Bbmaj7', 'Gm7', 'A7', 'Dm9', 'Bbmaj7', 'Gm7', 'A7'];
// spots on the top (m; x from the neck joint toward the tail, y toward the bass side)
const SPOTS = { kick: [0.24, 0.07], slap: [0.215, -0.085], knock: [0.41, 0.03], tak: [0.105, -0.085] };

/** schedule the piece on the player `g`, starting at t0 (s). Returns its end time. */
function play(g, t0, { taps = true, picking = true } = {}) {
  const B = BEAT,
    held = [0, 0, 0, 0, 0, 0];
  BARS.forEach((ch, bi) => {
    const tb = t0 + bi * 4 * B,
      shape = SHAPES[ch],
      first = {};
    for (const [s, f] of shape) if (!(s in first)) first[s] = f;
    for (let s = 0; s < 6; s++) {
      const f = first[s] ?? 0;
      if (held[s] !== f) {
        g.at(tb - 0.03, () => g.fret(s, f, { lift: 0.06 }));
        held[s] = f;
      }
    }
    const bass = shape[0][0],
      up = shape
        .slice(1)
        .map(([s]) => s)
        .filter((s, i, a) => a.indexOf(s) === i),
      last = bi === BARS.length - 1;
    const pick = (beat, s, force, thumb) =>
      picking &&
      g.at(tb + beat * B, () =>
        g.pluck(
          s,
          thumb ? { force, nail: 0.15, from: 0.15, angle: 12 } : { force, nail: 0.55, from: 0.125, angle: 32 },
        ),
      );
    const tap = (beat, o) => taps && g.at(tb + beat * B, () => g.tap(o));
    tap(0, { part: 'heel', at: SPOTS.kick, v: 0.18 });
    pick(0, bass, 1.25, true);
    pick(0.5, up[0], 0.8);
    tap(1, { part: 'fingers', at: SPOTS.slap, v: 0.26 });
    pick(1.5, up[Math.min(1, up.length - 1)], 0.8);
    tap(2, { part: 'heel', at: SPOTS.kick, v: 0.13 });
    pick(2, bass, 1.0, true);
    pick(2.5, up[Math.min(2, up.length - 1)], 0.85);
    tap(3, { part: 'fingers', at: SPOTS.slap, v: 0.26 });
    if (bi % 2 === 1 && !last)
      tap(3.5, { part: 'thumb', at: SPOTS.knock, v: 0.28 }); // the hand slides down the top to get there, and back
    else pick(3.5, up[0], 0.75);
  });
  const te = t0 + BARS.length * 4 * B;
  g.at(te - 0.03, () => {
    for (const [s, f] of [
      [3, 0],
      [2, 2],
      [1, 3],
      [0, 1],
    ])
      g.fret(s, f, { lift: 0.06 });
  });
  if (taps) g.at(te, () => g.tap({ part: 'heel', at: SPOTS.kick, v: 0.16 }));
  if (picking)
    [3, 2, 1, 0].forEach((s, i) =>
      g.at(te + i * 0.05, () => g.pluck(s, { force: 1.0 - 0.05 * i, nail: 0.2, from: 0.16, angle: 10 })),
    );
  return te + 4;
}

export const tracks = {
  guitar: { instrument: 'guitar', tail: 0, play },
};
