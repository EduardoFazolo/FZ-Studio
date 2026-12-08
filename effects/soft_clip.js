// Soft clip: the whole sound pressed gently against a curve that flattens towards the top, so the highest
// peaks are rounded off instead of cut. It sets the level: the highest peak comes out at `peak`.
// (No look-ahead and no gain riding: for that see `limit`.)

/**
 *   drive    how far into the curve the highest peak is pushed (1.3: the peak loses about 3.6 dB against
 *            the quiet parts)
 *   peak     where the highest peak ends up, 0..1 (0.89: 1 dB under full scale)
 *   measure  true: the highest peak of what comes in is found first. false: what comes in is taken to
 *            peak at 1 already (use it after an effect that says it leaves the peak at 1)
 */
export function softClip({ drive = 1.3, peak = 0.89, measure = true } = {}) {
  return {
    name: 'softClip',
    params: { drive, peak, measure },
    apply(stereo) {
      let top = 1;
      if (measure) {
        top = 0;
        for (const x of stereo) for (const v of x) top = Math.max(top, Math.abs(v));
        if (!top) return stereo.map((x) => Float32Array.from(x));
      }
      const out = peak / Math.tanh(drive);
      return stereo.map((x) => Float32Array.from(x, (v) => Math.tanh((v / top) * drive) * out));
    },
  };
}
