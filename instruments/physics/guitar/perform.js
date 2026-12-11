// Turns written notes into requests to the player's hands.
//
// A note is { b, s, f, ... }:
//   b      beat it sounds on
//   s      string, 0 = high E ... 5 = low E
//   f      fret, 0 = open
//   r      role: 'b' bass (thumb), 'c' inner voice, 'm' melody. Sets how hard and where the string is plucked.
//   v      loudness, 1 = normal
//   d      length in beats; the hand stops the note there. Left out: it rings.
//   tech   'harm' natural harmonic | 'hammer' | 'pull' | 'slide' (the held finger slides to f, no pluck)
//          | 'place' (the left hand sets the fret, nothing is plucked)
//   finger 'p' | 'i' | 'm' | 'a' right-hand finger, when the song wants a specific one
//   palm   0..1 palm muting set just before this note
//   o      extra options passed to the pluck (force, nail, from, angle)
//
// Nothing here touches the engine. Every request goes to Hands.player(), and hands.js decides when each
// contact can really happen. Timing rules used (seconds):
//   - the right hand starts pushing the string PRESS early, so it lets go on the written time
//   - the left finger lands LAND before the note (LAND must stay above PRESS, or the pluck races the fret)
//   - a finger leaving a string rolls off over LIFT
import { rng } from './src/util.js';
import { LEAD_IN } from '../../../core/timing.js';

const PRESS = 0.012;
const LIFT = 0.015;
const FRET_TIME = 0.012;
const LAND = FRET_TIME + 0.008;

// which two fingers alternate on each string when notes repeat quickly
const ALTERNATE = {
  0: ['a', 'm'],
  1: ['m', 'i'],
  2: ['i', 'm'],
  3: ['i', 'm'],
  4: ['i', 'm'],
  5: ['p', 'i'],
};

/**
 * Schedule `notes` on `player` (from Hands.player()).
 *   opts: bpm, seed, humanize (ms of random timing, default 6), gain, pick (true: a plectrum), extra
 *   extra(beatSeconds) -> [[seconds, (player) => ...]]  anything else the song asks of the hands
 * Returns the log of sounding notes [{ t, s, f, harm? }] with t in seconds from the start of the recording.
 */
export function performNotes(player, hands, notes, opts) {
  const beat = 60 / opts.bpm;
  const random = rng(opts.seed ?? 7);
  const jitter = (ms) => ((random() - 0.5) * 2 * ms) / 1000;
  const at = (t, fn) => player.at(Math.max(0, LEAD_IN + t), fn);
  const g = player;
  const log = [];
  const held = [0, 0, 0, 0, 0, 0]; // the fret this score last asked for on each string
  const lastPluck = [0, 1, 2, 3, 4, 5].map(() => [-9, '']); // [time, finger] per string

  const ordered = notes.map((n, i) => ({ ...n, i })).sort((a, b) => a.b - b.b || b.s - a.s);
  const setFret = (s, f) =>
    f ? g.fret(s, f, { time: FRET_TIME, lift: LIFT }) : g.fret(s, 0, { lift: LIFT });

  ordered.forEach((x, k) => {
    const written = x.b * beat; // the left hand works to the written time
    const t = written + (x.tech ? 0 : jitter(opts.humanize ?? 6)); // the right hand plays a few ms around it
    const { s, f } = x;
    const force = (x.r === 'b' ? 0.95 : x.r === 'm' ? 1.15 : 0.62) * (x.v ?? 1) * (opts.gain ?? 1);

    if (x.tech === 'harm') {
      at(t - 0.09, () => g.fret(s, f, { touch: true }));
      at(t - PRESS, () => g.pluck(s, { force: force * 1.1, nail: 0.7, from: 0.07, angle: 30 }));
      at(t + 0.11, () => g.fret(s, 0, { lift: 0.02 }));
      held[s] = 0;
      log.push({ t: LEAD_IN + t, s, f: 12, harm: true });
      return;
    }
    if (x.tech === 'place') {
      if (held[s] !== f) {
        at(written - LAND, () => setFret(s, f));
        held[s] = f;
      }
      return;
    }

    if (x.tech === 'hammer') {
      at(t, () => g.hammer(s, f));
      held[s] = f;
      log.push({ t: LEAD_IN + t, s, f });
    } else if (x.tech === 'pull') {
      at(t, () => g.pullOff(s, f));
      held[s] = f;
      log.push({ t: LEAD_IN + t, s, f });
    } else if (x.tech === 'slide') {
      at(t - 0.06, () => g.slide(s, f, x.st ?? 0.07, { load: x.sload ?? 1 }));
      held[s] = f;
      log.push({ t: LEAD_IN + t + 0.02, s, f });
    } else {
      if (held[s] !== f) {
        at(written - LAND, () => setFret(s, f));
        held[s] = f;
      } else if (f) {
        // `held` is only what this score asked for. The hands may have let that finger go since, to reach
        // other notes, so a fretted note whose finger is not down is pressed again.
        at(written - LAND, () => {
          const down = (hands.grip.get(s) || []).some((e) => e.f === f && !e.touch);
          if (!down) setFret(s, f);
        });
      }
      let o;
      if (opts.pick) o = { force: force * 1.25, pick: true, from: 0.11, angle: x.r === 'b' ? 14 : 20 };
      else if (x.r === 'b')
        o = { force, nail: 0.15, from: 0.15, angle: 12 }; // thumb: flesh, nearly parallel to the top
      else o = { force, nail: 0.55, from: x.r === 'm' ? 0.12 : 0.125, angle: x.r === 'm' ? 30 : 32 };
      if (x.o) Object.assign(o, x.o);
      if (x.finger) o.finger = x.finger;
      else if (x.r !== 'b' && t - lastPluck[s][0] < 0.25 && !x.strum) {
        const [first, second] = ALTERNATE[s];
        o.finger = lastPluck[s][1] === first ? second : first;
      }
      lastPluck[s] = [t, o.finger || ALTERNATE[s][0]];
      if (x.palm) at(t - 0.03, () => g.palm(x.palm));
      at(t - PRESS, () => g.pluck(s, o));
      log.push({ t: LEAD_IN + t, s, f });
    }

    // A written length: the note is stopped there (finger lifted, or the open string damped),
    // unless the same string plays again right away.
    if (x.d) {
      const end = t + x.d * beat;
      const next = ordered.slice(k + 1).find((y) => y.s === s);
      const gap = next ? next.b * beat - end : 9;
      if (gap > 0.12) {
        if (held[s] && (!next?.tech || next.tech === 'place')) {
          at(end, () => g.fret(s, 0, { lift: 0.05 }));
          held[s] = 0;
        }
        if (gap >= 0.55) at(end + 0.03, () => g.mute(s, Math.min(gap - 0.08, 4)));
      }
    }
  });

  for (const [t, fn] of opts.extra?.(beat) || []) at(t, fn);
  return log;
}

/** Seconds of sound the notes need, before the tail. */
export function notesEnd(notes, bpm) {
  return (Math.max(...notes.map((n) => n.b + (n.d || 0))) * 60) / bpm;
}
