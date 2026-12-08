// Room: puts a track in a small room, nearer or further back.
//
// Parts that share one room sound like they were played together. A part further back (depth nearer 1) is a
// little quieter and darker, and more of it comes from the room than directly, the way distance sounds:
// a melody can sit inside the chords instead of on top of them. Use the same `seconds` and `seed` on every
// track that should share the room.
import { butter, sosfilt, rms, fromDb, setWidth } from '../core/dsp.js';
import { smallRoomIR, convolveStereo } from './reverb.js';

/**
 *   depth    0 = close, 1 = far
 *   seconds  length of the room's tail
 *   centre   true: the part is first put in the middle (its two sides added together), so that parts
 *            recorded left and right of each other stand in one place
 */
export function room({ depth = 0.3, seconds = 0.6, seed = 3, centre = false } = {}) {
  return {
    name: 'room',
    params: { depth, seconds, centre, seed },
    apply(stereo, rate) {
      const input = centre ? setWidth(stereo, 0) : stereo;
      const distance = fromDb(-4 * depth);
      const near = input.map((ch) =>
        sosfilt(butter(1, 9000 - 6000 * depth, 'low', rate), ch).map((v) => v * distance),
      );
      const sent = near.map((ch) => ch.map((v) => v * (0.3 + 0.7 * depth)));
      const reflected = convolveStereo(sent, smallRoomIR(seconds, rate, seed));
      const g = (0.8 * rms(...sent)) / (rms(...reflected) + 1e-12);
      return near.map((ch, c) =>
        Float32Array.from(ch, (v, i) => v * (1 - 0.6 * depth) + g * reflected[c][i]),
      );
    },
  };
}
