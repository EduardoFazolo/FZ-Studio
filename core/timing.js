// Every track of a song shares one clock.
//
// Beat 0 sits LEAD_IN seconds into the recording: a player's hands need a moment to get into place before
// the first note. A song that loops (meta.loop) has no lead-in: beat 0 is the first sample, so the end
// meets the start.
export const LEAD_IN = 0.5;

/** seconds from the start of the recording for a beat, at one steady tempo */
export const beatTime = (beat, bpm) => LEAD_IN + (beat * 60) / bpm;

/**
 * The clock of a song, from its meta:
 *   bpm     the tempo at beat 0
 *   tempo   optional tempo marks, each at a beat: [{ beat, bpm }, ...]. A mark holds until the next one.
 *           A mark can also say:
 *             glide: true   from this mark the tempo moves evenly to the next mark's, instead of jumping
 *                           there (each beat a little shorter, or longer, than the one before)
 *             at: seconds   this beat falls exactly this many seconds after beat 0 (to meet a moment in a
 *                           film, say). The stretch before it then runs at whatever steady tempo gets there
 *                           on time, and the song goes on at that tempo unless the mark names a new bpm.
 *                           With glide on the mark before, the tempo starts at that mark's bpm and moves
 *                           evenly to whatever gets there on time.
 *           A mark at beat 0 can only say glide: the tempo there is meta.bpm.
 *   loop    optional: the song is a loop this many beats long
 * Returns { time(beat) -> seconds, bpm(beat) -> the tempo at that beat, lead, loop, steady } where loop is
 * the loop's length in seconds (or null) and steady says there is one tempo throughout.
 */
export function clock({ bpm, tempo, loop } = {}) {
  if (!(bpm > 0)) throw new Error('a song needs meta.bpm');
  const lead = loop ? 0 : LEAD_IN;
  const given = tempo || [];
  const changes = [
    { beat: 0, bpm, glide: given.some((c) => c.beat === 0 && c.glide), first: true },
    ...given.filter((c) => c.beat > 0),
  ].sort((a, b) => a.beat - b.beat);

  // each mark: its beat, its time, the tempo as it leaves the mark (bpm, and `from`: seconds per beat),
  // the length of a beat as it reaches the next mark (to), and the seconds and beats until the next mark
  const marks = [];
  let t = lead;
  let arriving = 60 / bpm; // seconds per beat on reaching the mark
  changes.forEach((c, i) => {
    const next = changes[i + 1];
    const from = c.bpm > 0 ? 60 / c.bpm : arriving;
    const mark = {
      beat: c.beat,
      t,
      bpm: c.bpm > 0 ? c.bpm : 60 / from,
      from,
      to: from,
      seconds: 0,
      beats: 0,
    };
    marks.push(mark);
    if (!next) {
      if (c.glide) throw new Error(`meta.tempo: the mark at beat ${c.beat} glides, but no mark follows it`);
      return;
    }
    const beats = next.beat - c.beat;
    if (!(beats > 0)) throw new Error(`meta.tempo: two marks at beat ${next.beat}`);
    let seconds;
    if (next.at !== undefined) {
      seconds = lead + next.at - t;
      if (!(seconds > 0))
        throw new Error(
          `meta.tempo: beat ${next.beat} cannot fall at ${next.at} s: beat ${c.beat} is already later`,
        );
      if (c.glide) {
        mark.to = (2 * seconds) / beats - from;
        if (!(mark.to > 0))
          throw new Error(
            `meta.tempo: gliding from beat ${c.beat}, beat ${next.beat} cannot be reached by ${next.at} s`,
          );
      } else {
        if (c.bpm > 0 && !c.first)
          throw new Error(
            `meta.tempo: the mark at beat ${c.beat} names a bpm, and the next mark says when it falls (at): ` +
              'give one or the other, or add glide: true',
          );
        mark.from = mark.to = seconds / beats;
        mark.bpm = (60 * beats) / seconds;
      }
    } else if (c.glide) {
      if (!(next.bpm > 0))
        throw new Error(`meta.tempo: the mark at beat ${c.beat} glides, so the mark after it needs a bpm`);
      mark.to = 60 / next.bpm;
      seconds = (beats * (mark.from + mark.to)) / 2;
    } else {
      seconds = (beats * 60) / mark.bpm;
    }
    mark.seconds = seconds;
    mark.beats = beats;
    t += seconds;
    arriving = mark.to;
  });

  const find = (beat) => {
    let k = 0;
    while (k + 1 < marks.length && marks[k + 1].beat <= beat) k++;
    return marks[k];
  };
  const time = (beat) => {
    const m = find(beat);
    const x = m.beats ? (beat - m.beat) / m.beats : 0;
    if (m.from === m.to || x <= 0) return m.t + ((beat - m.beat) * 60) / m.bpm;
    // the beat length moves in a straight line from `from` to `to` across the stretch
    return m.t + m.seconds * (x + ((m.from - m.to) / (m.from + m.to)) * x * (1 - x));
  };
  const bpmAt = (beat) => {
    const m = find(beat);
    const x = m.beats ? Math.max(0, (beat - m.beat) / m.beats) : 0;
    return 60 / (m.from + (m.to - m.from) * x);
  };
  return { time, bpm: bpmAt, lead, loop: loop ? time(loop) : null, steady: marks.length === 1 };
}

/**
 * meta.bpm and meta.tempo for a tempo map written as stretches that each start and end at a known second:
 *   spans  [[first beat, last beat, first second, last second, push], ...], end to end, from beat 0 at 0 s.
 *          push 0 is a steady tempo; push 0.1 speeds up through the stretch: its first beat is 10% longer
 *          than the stretch's average beat and its last 10% shorter.
 * Returns { bpm, tempo }.
 */
export function tempoFromSpans(spans) {
  if (!spans.length || spans[0][0] !== 0 || spans[0][2] !== 0)
    throw new Error('the first span has to start at beat 0 and second 0');
  const tempo = [];
  let bpm;
  spans.forEach(([b0, b1, t0, t1, push = 0], i) => {
    if (i > 0 && (b0 !== spans[i - 1][1] || t0 !== spans[i - 1][3]))
      throw new Error(`span ${i} does not start where span ${i - 1} ends`);
    const starts = (60 * (b1 - b0)) / ((t1 - t0) * (1 + push));
    if (i === 0) {
      bpm = starts;
      if (push) tempo.push({ beat: 0, glide: true });
    } else {
      // the mark that ends the stretch before also starts this one
      const mark = tempo[tempo.length - 1];
      if (push) Object.assign(mark, { bpm: starts, glide: true });
    }
    tempo.push({ beat: b1, at: t1 });
  });
  return { bpm, tempo };
}

/** Fold a recording onto a loop of `n` samples: whatever rings past the end comes back in at the start. */
export function fold([L, R], n) {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < L.length; i++) {
    l[i % n] += L[i];
    r[i % n] += R[i];
  }
  return [l, r];
}

/**
 * An effect made to run round a loop: it is given three turns of the loop and the middle one is kept, so
 * what it does at the end carries into the start. An effect marked `ownLoop: true` already does that by
 * itself and is given the loop as it is.
 */
export function circular(fx) {
  if (fx.ownLoop) return fx; // it runs round a loop by itself
  return {
    ...fx,
    apply([L, R], rate) {
      const n = L.length;
      const three = (x) => {
        const y = new Float32Array(3 * n);
        y.set(x, 0);
        y.set(x, n);
        y.set(x, 2 * n);
        return y;
      };
      const out = fx.apply([three(L), three(R)], rate, { turns: 3 });
      // an effect that changes the length (a slowed-down tape) changes all three turns alike: the loop
      // becomes a third of what comes back
      const turn = Math.round(out[0].length / 3);
      return out.map((x) => x.slice(turn, 2 * turn));
    },
  };
}
