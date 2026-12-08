// Duck: lowers part of the spectrum during listed stretches of time, to leave room there for something else
// that has to be heard (another track's line, a sound that is added later).
//
// Only the band between `from` and `to` Hz is lowered: the bass and the top stay as they are. The level
// starts coming down a little before each stretch, so the band is already clear when the stretch begins.
// Stretches closer together than `bridge` count as one.
//
// The stretches are given as times. An effect only sees its own track, so it cannot follow another track's
// loudness by itself.
import { butter, sosfiltfilt, fromDb } from '../core/dsp.js';
import { turnsOf } from './turns.js';

/**
 * How far down the band is at every sample, as a gain. 1 sample = 1 / rate seconds.
 *   spans  [[start, end], ...] in seconds
 */
export function duckGain(spans, n, rate, { under, between = 0, ramp = 0.07, bridge = 0.26 }) {
  const stretches = [];
  for (const [a, b] of spans) {
    const last = stretches[stretches.length - 1];
    if (last && a - last[1] < bridge) last[1] = b;
    else stretches.push([a, b]);
  }
  // 1 during a stretch (from `ramp` before it), 0 outside, the corners rounded by a raised-cosine window
  const k = Math.max(3, Math.floor(ramp * rate)) | 1;
  const half = (k - 1) / 2;
  const window = new Float64Array(k);
  let total = 0;
  for (let j = 0; j < k; j++) total += window[j] = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (k - 1));
  const summed = new Float64Array(k + 1); // summed[j]: the share of the window before position j
  for (let j = 0; j < k; j++) summed[j + 1] = summed[j] + window[j] / total;
  const down = new Float64Array(n);
  for (const [a, b] of stretches) {
    const first = Math.min(n, Math.floor(Math.max(0, a - ramp) * rate));
    const end = Math.min(n, Math.floor((b + 0.03) * rate));
    for (let i = Math.max(0, first - half); i < Math.min(n, end + half); i++) {
      // the part of the window centred on i that lies inside [first, end)
      const lo = Math.max(0, i + half - end + 1);
      const hi = Math.min(k, i + half - first + 1);
      if (hi > lo) down[i] += summed[hi] - summed[lo];
    }
  }
  return down.map((x) => fromDb(between + (under - between) * Math.min(Math.max(x, 0), 1)));
}

/**
 *   spans    [[start, end], ...] the stretches, in seconds from the start of the mix
 *   under    dB the band is lowered by during a stretch (a negative number)
 *   between  dB the band sits at between the stretches (0 = untouched)
 *   ramp     seconds the level takes to come down and to come back; it starts this much early
 *   bridge   stretches closer than this many seconds are joined
 *   from, to the band that is lowered, Hz
 */
export function duck({
  spans = [],
  under,
  between = 0,
  ramp = 0.07,
  bridge = 0.26,
  from = 300,
  to = 3000,
} = {}) {
  if (typeof under !== 'number') throw new Error('duck needs `under`: dB the band is lowered by, e.g. -7');
  if (spans.some((s) => !Array.isArray(s) || s.length !== 2 || !(s[1] >= s[0])))
    throw new Error('duck needs spans: [[start, end], ...] in seconds');
  return {
    name: 'duck',
    params: { spans, under, between, ramp, bridge, from, to },
    apply(stereo, rate, context) {
      const n = stereo[0].length;
      const { one } = turnsOf(n, context);
      const gain = duckGain(spans, one, rate, { under, between, ramp, bridge });
      const below = butter(3, from, 'low', rate);
      const above = butter(3, to, 'high', rate);
      return stereo.map((x) => {
        const low = sosfiltfilt(below, x);
        const high = sosfiltfilt(above, x);
        return Float32Array.from(x, (v, i) => low[i] + high[i] + (v - low[i] - high[i]) * gain[i % one]);
      });
    },
  };
}
