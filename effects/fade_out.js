// Fade out: the end of the sound is brought down to silence in a straight line.

/**
 *   seconds  how long before the end the fade starts
 */
export function fadeOut({ seconds = 1 } = {}) {
  return {
    name: 'fadeOut',
    params: { seconds },
    apply(stereo, rate, { turns = 1 } = {}) {
      if (turns > 1) throw new Error('fadeOut: a loop has no end to fade; leave it out of a looping song');
      return stereo.map((x) => {
        const y = Float32Array.from(x);
        const k = Math.min(y.length, Math.floor(seconds * rate));
        for (let j = 0; j < k; j++) y[y.length - k + j] *= 1 - j / (k - 1);
        return y;
      });
    },
  };
}
