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
 *   bpm     the tempo
 *   tempo   optional tempo changes: [{ beat, bpm }, ...]. Each holds from its beat until the next one.
 *   loop    optional: the song is a loop this many beats long
 * Returns { time(beat) -> seconds, lead, loop } where loop is the loop's length in seconds (or null).
 */
export function clock({ bpm, tempo, loop } = {}) {
  if (!(bpm > 0)) throw new Error('a song needs meta.bpm');
  const lead = loop ? 0 : LEAD_IN;
  const changes = [{ beat: 0, bpm }, ...(tempo || []).filter((c) => c.beat > 0)].sort(
    (a, b) => a.beat - b.beat,
  );
  let t = lead;
  const marks = changes.map((c, i) => {
    if (i > 0) t += ((c.beat - changes[i - 1].beat) * 60) / changes[i - 1].bpm;
    return { beat: c.beat, bpm: c.bpm, t };
  });
  const time = (beat) => {
    let k = 0;
    while (k + 1 < marks.length && marks[k + 1].beat <= beat) k++;
    return marks[k].t + ((beat - marks[k].beat) * 60) / marks[k].bpm;
  };
  return { time, lead, loop: loop ? time(loop) : null, steady: marks.length === 1 };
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
 * what it does at the end carries into the start.
 */
export function circular(fx) {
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
      if (out[0].length !== 3 * n)
        throw new Error(`effect "${fx.name}" changes the length, so it cannot run on a loop`);
      return out.map((x) => x.slice(n, 2 * n));
    },
  };
}
