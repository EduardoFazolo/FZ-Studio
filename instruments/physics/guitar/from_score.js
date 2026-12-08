// Turns the notes of a score (core/score.js) into guitar notes: a string and a fret for every note.
//
// A guitar tab (MusicXML with <string> and <fret>) keeps its own fingering. Other notes get one worked out:
// the path through the piece that keeps the fretting hand still, uses open strings when they fit, and keeps
// every chord inside a 5-fret stretch.
const OPEN = [64, 59, 55, 50, 45, 40]; // MIDI note of each open string, string 0 = high E
const LAST_FRET = 19;
const CHORD_WINDOW = 0.025; // notes starting within 25 ms of each other are one chord

/**
 * chords: [[midi, ...]] in time order. Returns for each chord [[string, fret], ...] in the same order as its
 * notes, or null when the chord cannot be played.
 * Every playable fingering of every chord is listed, and the cheapest path through them is taken
 * (dynamic programming: the best way to reach each fingering of a chord from the chord before).
 */
function chooseFingering(chords) {
  const candidates = chords.map((pitches) => {
    const places = pitches.map((m) =>
      OPEN.map((open, s) => [s, m - open]).filter(([, f]) => f >= 0 && f <= LAST_FRET),
    );
    let ways = [[]];
    for (const options of places) {
      const next = [];
      for (const way of ways) {
        for (const place of options) {
          if (!way.some((taken) => taken[0] === place[0])) next.push([...way, place]); // one note per string
        }
      }
      ways = next.slice(0, 400);
    }
    ways = ways.filter((way) => {
      const fretted = way.map((x) => x[1]).filter((f) => f > 0);
      return !fretted.length || Math.max(...fretted) - Math.min(...fretted) <= 4;
    });
    return ways.length ? ways : null;
  });

  // where the hand sits for a fingering: its lowest fretted note (null when all strings are open)
  const handAt = (way) => {
    const fretted = way.map((x) => x[1]).filter((f) => f > 0);
    return fretted.length ? Math.min(...fretted) : null;
  };
  // cost of a fingering on its own: open strings are cheap, high frets cost a little, the top of the first string more
  const ownCost = (way) =>
    way.reduce((c, [s, f]) => c + (f === 0 ? -0.3 : 0) + f * 0.04 + (s === 0 && f > 15 ? 0.5 : 0), 0);

  let previous = [{ cost: 0, hand: 1, way: [], back: null }];
  const history = [];
  for (const ways of candidates) {
    if (!ways) {
      history.push(null);
      continue;
    }
    const current = ways.map((way) => {
      const hand = handAt(way);
      let best = null;
      for (const before of previous) {
        const at = hand ?? before.hand;
        const move = Math.abs(at - before.hand);
        const cost = before.cost + ownCost(way) + (move > 3 ? 1 + move * 0.5 : move * 0.3);
        if (!best || cost < best.cost) best = { cost, hand: at, way, back: before };
      }
      return best;
    });
    history.push(current);
    previous = current;
  }
  let node = previous.reduce((x, y) => (y.cost < x.cost ? y : x));
  const result = new Array(chords.length).fill(null);
  for (let i = history.length - 1; i >= 0; i--) {
    if (!history[i]) continue;
    result[i] = node.way;
    node = node.back;
  }
  return result;
}

/**
 * picked: from score.pick(). bpm: the song's tempo (the notes come back in beats).
 * Returns { notes (the format perform.js plays), moved, dropped, densest }:
 *   moved    octave moves made to bring notes onto the neck (E2 to B5)
 *   dropped  notes that could not be fingered (or were a 7th note of a chord, or a doubled pitch)
 *   densest  the most notes in any one second
 */
export function guitarNotesFromScore(picked, bpm) {
  const beat = 60 / bpm;
  let moved = 0;
  const source = picked.notes.map((n) => ({ ...n }));
  for (const n of source) {
    while (n.m < OPEN[5]) {
      n.m += 12;
      moved++;
    }
    while (n.m > OPEN[0] + LAST_FRET) {
      n.m -= 12;
      moved++;
    }
    if (n.s !== undefined) {
      // a tab's own string is kept when the (possibly shifted) note is still on it
      const fret = n.m - OPEN[n.s];
      if (fret < 0 || fret > LAST_FRET) {
        delete n.s;
        delete n.f;
      } else n.f = fret;
    }
  }

  const chords = [];
  let skipped = 0;
  for (const n of source) {
    const chord = chords.at(-1);
    const together = chord && n.t - chord[0].t < CHORD_WINDOW;
    if (together && chord.length < 6 && !chord.some((x) => x.m === n.m)) chord.push(n);
    else if (!together) chords.push([n]);
    else skipped++;
  }
  const fingering = chooseFingering(chords.map((chord) => chord.map((n) => n.m)));

  const notes = [];
  let dropped = skipped;
  chords.forEach((chord, i) => {
    chord.forEach((n, k) => {
      let { s, f } = n;
      if (s === undefined) {
        const place = fingering[i]?.find((x) => x[1] === n.m - OPEN[x[0]]) || fingering[i]?.[k];
        if (!place) {
          dropped++;
          return;
        }
        [s, f] = place;
      }
      const lowestOfChord = chord.length > 1 && k === chord.length - 1;
      notes.push({
        b: n.t / beat,
        s,
        f,
        r: s >= 4 && lowestOfChord ? 'b' : 'm', // the bottom note of a chord on a bass string is the thumb's
        v: Math.max(0.5, Math.min(1.3, n.v / 90)),
        d: Math.max(0.05, (n.e - n.t) / beat),
        ...(n.tech ? { tech: n.tech } : {}),
      });
    });
  });

  let densest = 0;
  for (let i = 0, j = 0; i < source.length; i++) {
    while (source[i].t - source[j].t > 1) j++;
    densest = Math.max(densest, i - j + 1);
  }
  return { notes, moved, dropped, densest };
}
