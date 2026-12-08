// Note names and MIDI numbers. Middle C is C4 = 60; A4 = 69 = 440 Hz.
const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** MIDI number of a note name: midi('E4') -> 64, midi('Bb2') -> 46. A number is returned as it is. */
export function midi(note) {
  if (typeof note === 'number') return note;
  const m = /^([A-G])([#b]?)(-?\d+)$/.exec(note);
  if (!m) throw new Error(`"${note}" is not a note name (expected e.g. C4, F#3, Bb2)`);
  return 12 * (+m[3] + 1) + STEP[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

/** Name of a MIDI number: noteName(64) -> 'E4' */
export const noteName = (number) =>
  `${NAMES[((Math.round(number) % 12) + 12) % 12]}${Math.floor(Math.round(number) / 12) - 1}`;

/** Frequency in Hz of a MIDI number (equal temperament, A4 = 440 Hz). */
export const frequency = (number) => 440 * 2 ** ((number - 69) / 12);
