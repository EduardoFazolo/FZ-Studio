// Chorus: the sound doubled by a copy of itself whose delay drifts slowly, a different drift in each ear.
//
// Each side is the sound plus a copy delayed by about 8 ms; the delay swings 2 ms either way, slowly, and
// the two sides swing in opposite directions, which spreads a mono part across the stereo image.
// The swing makes a whole number of turns over the piece, so on a loop the end meets the start.
// The level is not corrected: the copy adds about 1 dB.

/**
 *   depth  how far the delay swings, ms
 *   base   the delay it swings around, ms
 *   speed  swings per second (rounded so the piece holds a whole number of them)
 */
export function chorus({ depth = 2, base = 8, speed = 0.6 } = {}) {
  return {
    name: 'chorus',
    params: { depth, base, speed },
    // turns: how many times the piece is repeated in what is given (3 when it runs round a loop)
    apply(stereo, rate, { turns = 1 } = {}) {
      const n = stereo[0].length;
      const piece = n / turns;
      const swings = Math.max(1, Math.round((piece / rate) * speed));
      return stereo.map((x, side) => {
        const y = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const swing = Math.sin((2 * Math.PI * swings * i) / piece + side * Math.PI);
          let p = i - ((base + depth * swing) * rate) / 1000;
          if (p < 0) p += n; // before the start: taken from the end, as on a loop
          const k = Math.floor(p);
          const after = x[(k + 1) % n];
          y[i] = 0.75 * x[i] + 0.5 * (x[k] + (after - x[k]) * (p - k));
        }
        return y;
      });
    },
  };
}
