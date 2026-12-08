// Measures the exact pitch of recordings and writes it to pitch.json.
//
// The file name is trusted for which note was played; the measurement gives how many cents sharp or flat
// the player was. Some folders of a library are named an octave off: the octave is set per folder, by what
// most of its measurements say (one low note can be measured on an overtone, so a single file is not
// trusted for its octave). A recording whose name gives no note keeps the number it has.
import fs from 'node:fs';
import path from 'node:path';
import { fft } from '../../core/fft.js';
import { LIBRARIES, SOUNDS } from './sounds.js';
import { recordingsOf, readAudio, pitchFile } from './bank.js';

const FRAME = 4096; // samples looked at for each estimate
const WINDOW = 2048; // samples compared with themselves a little later
const STEP = 512; // samples between one estimate and the next
const LOWEST = 28, // Hz: the range searched
  HIGHEST = 2100;

/**
 * The pitch of a steady tone in Hz, by the YIN method (de Cheveigne and Kawahara, 2002): the signal is
 * compared with itself shifted by every period in the range, and the first shift at which the two nearly
 * match is the period. One estimate per frame; the median of the frames is returned, as a MIDI number.
 */
export function pitchOf(x, rate) {
  const shortest = Math.floor(rate / HIGHEST);
  const longest = Math.min(Math.ceil(rate / LOWEST), FRAME - WINDOW - 1);
  // half a frame of silence each side, so that the first and last frames are centred on the ends
  const padded = new Float64Array(x.length + FRAME);
  padded.set(x, FRAME / 2);
  const estimates = [];
  const re = new Float64Array(FRAME),
    im = new Float64Array(FRAME),
    re2 = new Float64Array(FRAME),
    im2 = new Float64Array(FRAME);
  for (let at = 0; at + FRAME <= padded.length; at += STEP) {
    const y = padded.subarray(at, at + FRAME);
    // sum over the window of y[j] * y[j + shift], for every shift at once
    re.set(y);
    im.fill(0);
    re2.fill(0);
    re2.set(y.subarray(0, WINDOW));
    im2.fill(0);
    fft(re, im);
    fft(re2, im2);
    for (let k = 0; k < FRAME; k++) {
      const r = re[k] * re2[k] + im[k] * im2[k];
      im[k] = im[k] * re2[k] - re[k] * im2[k];
      re[k] = r;
    }
    fft(re, im, true);
    // the squared difference between the window and itself `shift` samples later
    const difference = new Float64Array(longest + 1);
    let energy = 0;
    for (let j = 0; j < WINDOW; j++) energy += y[j] * y[j];
    const first = energy;
    for (let shift = 0; shift <= longest; shift++) {
      difference[shift] = first + energy - 2 * re[shift];
      energy += y[shift + WINDOW] ** 2 - y[shift] ** 2;
    }
    // divided by its own average up to that shift, so that a small shift does not win just by being small
    const count = longest - shortest + 1;
    const d = new Float64Array(count);
    let sum = 0;
    for (let shift = 1; shift <= longest; shift++) {
      sum += difference[shift];
      if (shift >= shortest) d[shift - shortest] = difference[shift] / (sum / shift + 1e-300);
    }
    // the first dip under 0.1, or the deepest point when there is none
    let pick = -1,
      deepest = 0;
    for (let i = 0; i < count; i++) {
      if (d[i] < d[deepest]) deepest = i;
      const dip = i === 0 ? d[0] < d[1] : i === count - 1 ? false : d[i] < d[i - 1] && d[i] <= d[i + 1];
      if (pick < 0 && dip && d[i] < 0.1) pick = i;
    }
    if (pick < 0) pick = deepest;
    // between samples: the bottom of the curve through the dip and its two neighbours
    let fine = 0;
    if (pick > 0 && pick < count - 1) {
      const a = d[pick + 1] + d[pick - 1] - 2 * d[pick];
      const b = (d[pick + 1] - d[pick - 1]) / 2;
      if (Math.abs(b) < Math.abs(a)) fine = -b / a;
    }
    estimates.push(69 + 12 * Math.log2(rate / (shortest + pick + fine) / 440));
  }
  estimates.sort((a, b) => a - b);
  const mid = estimates.length >> 1;
  return estimates.length % 2 ? estimates[mid] : (estimates[mid - 1] + estimates[mid]) / 2;
}

/** The pitch of a recording: measured over two seconds from 0.6 s after its start (a short note: its body). */
export function pitchOfFile(file) {
  const { channels, rate } = readAudio(file);
  const mono = Float64Array.from(channels[0], (v, i) => (v + channels[1][i]) / 2);
  const top = mono.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  const start = mono.findIndex((v) => Math.abs(v) > top * 0.1);
  let part = mono.subarray(start + Math.floor(0.6 * rate), start + Math.floor(2.6 * rate));
  if (part.length < Math.floor(rate / 4))
    part = mono.subarray(start + Math.floor(0.04 * rate), start + Math.floor(0.4 * rate));
  return pitchOf(part, rate);
}

/**
 * Measure the recordings of the named sounds (every sound with pitched notes when none is named) that are
 * on this machine. Returns { rows: [{ library, file, pitch, was }], skipped (not on this machine) }.
 * With write: true the numbers go into pitch.json.
 */
export function measureSounds(names, { write = false, log = () => {} } = {}) {
  const pitched = (name) => !['hits', 'kit'].includes(SOUNDS[name]?.play);
  const wanted = new Map();
  for (const name of names.length ? names : Object.keys(SOUNDS).filter(pitched)) {
    if (!SOUNDS[name]) throw new Error(`unknown sound "${name}". Run "fz samples" for the list.`);
    if (!pitched(name))
      throw new Error(`sound "${name}" is made of single hits: it has no pitches to measure`);
    for (const r of recordingsOf(name)) wanted.set(r.path, r);
  }
  const here = [...wanted.values()].filter((r) => fs.existsSync(r.path));
  const found = [];
  for (const r of here) {
    const named = LIBRARIES[r.library].noteOf?.(path.posix.basename(r.file)) ?? null;
    if (named === null) continue;
    found.push({ ...r, named, measured: pitchOfFile(r.path) });
    if (found.length % 50 === 0) log(`  ${found.length} of ${here.length} measured`);
  }
  // the octave of each folder: what most of its recordings say
  const octaves = new Map();
  for (const f of found) {
    const folder = `${f.library}/${path.posix.dirname(f.file)}`;
    const votes = octaves.get(folder) || octaves.set(folder, new Map()).get(folder);
    const octave = 12 * Math.round((f.measured - f.named) / 12);
    votes.set(octave, (votes.get(octave) || 0) + 1);
  }
  const rows = found.map((f) => {
    const votes = octaves.get(`${f.library}/${path.posix.dirname(f.file)}`);
    const note = f.named + [...votes].sort((a, b) => b[1] - a[1])[0][0];
    // a measurement more than half a semitone from the note is a wrong measurement: the note itself is kept
    const pitch = +(note + (Math.abs(f.measured - note) < 0.5 ? f.measured - note : 0)).toFixed(3);
    return { library: f.library, file: f.file, pitch, was: f.midi };
  });
  if (write) {
    const all = JSON.parse(fs.readFileSync(pitchFile, 'utf8'));
    for (const row of rows) all[row.library][row.file] = row.pitch;
    fs.writeFileSync(pitchFile, JSON.stringify(all, null, 1) + '\n');
  }
  return { rows, skipped: wanted.size - here.length, unnamed: here.length - found.length };
}
