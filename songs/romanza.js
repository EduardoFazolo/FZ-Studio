// Romanza (Spanish Romance), anonymous, 19th century, public domain.
// Notes from the Mutopia Project edition (spanish-romance.ly, Mutopia-2006/08/03-795).
//
// The E minor part once, then the E major part, ending on a rolled E major chord and three natural
// harmonics. 3/4, every beat a triplet: the melody on the high E string, then two inner notes.
// Fingering: the standard one (bars 9-10 and 21-22 with the bass B on the 6th string, 7th fret).
export const meta = { title: 'Romanza', bpm: 76 };

// A bar: melody (three frets on string 0, or [string, fret] pairs), the two inner notes [[string, fret] x 2],
// and the bass [string, fret] (or three basses, one per beat). Extra fields:
//   early       beats before the bar that the whole grip goes down (a long jump of the left hand)
//   innerBeats  how many beats get their inner notes (2: the last beat is left free for a jump)
//   lastD       length in beats of the bar's last melody note (it is let go early)
const bar = (mel, inner, bass, extra = {}) => ({ mel, inner, bass, ...extra });
const Em = [[1, 0], [2, 0]];
const E = [[1, 0], [2, 1]];
const A5 = [[1, 5], [2, 5]]; // A minor at the 5th fret
const B7 = [[1, 7], [2, 8]]; // B7 at the 7th fret
const E9 = [[1, 9], [2, 9]]; // E major at the 9th fret
const A6 = [[1, 5], [2, 6]]; // A major at the 5th fret
const B7b = [[2, 8], [3, 9]]; // B7 with the melody on the B string

const BARS = [
  // E minor
  bar([7, 7, 7], Em, [5, 0]),
  bar([7, 5, 3], Em, [5, 0]),
  bar([3, 2, 0], Em, [5, 0]),
  bar([0, 3, 7], Em, [5, 0]),
  bar([12, 12, 12], Em, [5, 0]),
  bar([12, 10, 8], Em, [5, 0]),
  bar([8, 7, 5], A5, [4, 0]),
  bar([5, 7, 8], A5, [4, 0]),
  bar([7, 8, 7], B7, [5, 7]),
  bar([11, 8, 7], B7, [5, 7]),
  bar([7, 5, 3], Em, [5, 0]),
  bar([3, 2, 0], Em, [5, 0]),
  bar([2, 2, 2], [[1, 0], [2, 2]], [4, 2]),
  bar([2, 3, 2], [[1, 0], [2, 2]], [3, 1]),
  bar([0, 0, 0], Em, [[3, 2], [4, 2], [5, 3]]),
  bar([0], null, [5, 0]), // the E rings for the whole bar
  // E major
  bar([4, 4, 4], E, [5, 0]),
  bar([4, 2, 0], E, [5, 0]),
  bar([[0, 0], [1, 4], [1, 4]], [[2, 2], [3, 4]], [4, 0]),
  // bar 20 leaves out its last two inner notes: the hand jumps from the 1st position to the 7th (as players do)
  bar([[1, 4], [1, 3], [1, 4]], [[2, 2], [3, 4]], [4, 0], { innerBeats: 2 }),
  bar([9, 9, 9], B7, [5, 7], { early: 0.55 }),
  bar([9, 11, 9], B7, [5, 7]),
  bar([9, 7, 7], E9, [5, 0]),
  bar([7, 9, 11], E9, [5, 0]),
  bar([12, 12, 12], E9, [5, 0]),
  bar([12, 11, 10], E9, [5, 0], { innerBeats: 2 }),
  bar([9, 9, 9], A6, [4, 0], { early: 0.55 }),
  // the last A4 is let go: the melody moves to the B string
  bar([9, 7, 5], A6, [4, 0], { lastD: 0.3, innerBeats: 2 }),
  // bars 29-30 in the 7th position, melody on the B string (G#4 F#4 A4 at frets 9 7 10): one fret per finger
  bar([[1, 9], [1, 9], [1, 9]], B7b, [5, 7], { early: 0.55 }),
  bar([[1, 9], [1, 10], [1, 7]], B7b, [5, 7], { innerBeats: 2 }),
  bar([0, 0, 0], E, [[3, 2], [4, 2], [5, 4]]),
];

function notes() {
  const out = [];
  BARS.forEach((B, i) => {
    const b0 = i * 3;
    const major = i >= 16;
    const arch = 0.9 + 0.2 * Math.sin((Math.PI * ((i % 16) + 0.5)) / 16); // each part swells and settles
    const basses = Array.isArray(B.bass[0]) ? B.bass : [B.bass];

    // The whole grip goes down with the bar (or early, before a jump).
    const placeAt = b0 - (B.early || 0);
    const firstMelody = Array.isArray(B.mel[0]) ? B.mel[0] : [0, B.mel[0]];
    if (B.inner) B.inner.forEach(([s, f]) => out.push({ b: placeAt, s, f, tech: 'place' }));
    if (B.early) {
      out.push({ b: placeAt, s: firstMelody[0], f: firstMelody[1], tech: 'place' });
      out.push({ b: placeAt, s: B.bass[0], f: B.bass[1], tech: 'place' });
    }

    basses.forEach(([s, f], k) => out.push({ b: b0 + k, s, f, r: 'b', v: 0.85 * arch }));
    B.mel.forEach((m, k) => {
      const [s, f] = Array.isArray(m) ? m : [0, m];
      const v = (k === 0 ? 1.0 : 0.88) * arch * (major ? 1.04 : 1);
      const last = B.lastD && k === B.mel.length - 1;
      out.push({ b: b0 + k, s, f, r: 'm', v, ...(last ? { d: B.lastD } : {}) });
      if (B.inner && k < (B.innerBeats ?? 3)) {
        B.inner.forEach(([si, fi], j) => out.push({ b: b0 + k + (j + 1) / 3, s: si, f: fi, r: 'c', v: 0.85 * arch }));
      }
    });
  });

  // The ending: a rolled E major chord, then natural harmonics on the 12th fret.
  const end = BARS.length * 3;
  const chord = [[5, 0], [4, 2], [3, 2], [2, 1], [1, 0], [0, 0]];
  chord.forEach(([s, f], k) => out.push({ b: end + k * 0.07, s, f, r: k ? 'c' : 'b', v: 1.25 - 0.05 * k, strum: true }));
  const harmonics = [[2, 12], [1, 12], [0, 12]];
  harmonics.forEach(([s, f], k) => out.push({ b: end + 4 + k * 1.2, s, f, tech: 'harm', r: 'm', v: 0.9 }));
  return out;
}

export const tracks = {
  guitar: { instrument: 'guitar', seed: 11, tail: 6, notes },
};
