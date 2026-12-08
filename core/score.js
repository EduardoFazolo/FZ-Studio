// Reads a score file into plain notes: Standard MIDI (.mid, .midi) or MusicXML (.xml, .musicxml, uncompressed).
//
//   const score = readScore('piece.mid');
//   score.bpm                         tempo of the file
//   score.tracks                      [{ name, program, drums, notes: [{ t, e, m, v, s?, f?, tech? }] }]
//       t, e   start and end, seconds          m   MIDI note number          v   velocity 1..127
//       s, f   string and fret, when the file is a guitar tab (MusicXML)     tech  'hammer' | 'pull' | 'harm' | 'slide'
//   score.barTime(bar)                seconds at which bar `bar` starts (bar 1 = the start)
//   score.describe()                  one line per track, for choosing one
//   score.pick({ track, from, to, shift })   the notes of one track, cut to a section: see pick() below
import fs from 'node:fs';

// ---- MIDI ----------------------------------------------------------------------------------------------

function readMidi(buf) {
  let p = 0;
  const u8 = () => buf[p++];
  const u16 = () => (buf[p++] << 8) | buf[p++];
  const u32 = () => ((buf[p++] << 24) >>> 0) + (buf[p++] << 16) + (buf[p++] << 8) + buf[p++];
  // a variable-length number: 7 bits per byte, the top bit says another byte follows
  const variable = () => {
    let value = 0,
      byte;
    do {
      byte = buf[p++];
      value = (value << 7) | (byte & 0x7f);
    } while (byte & 0x80);
    return value;
  };

  if (buf.toString('latin1', 0, 4) !== 'MThd') throw new Error('not a MIDI file');
  p = 10;
  const trackCount = u16();
  const ticksPerBeat = u16();
  if (ticksPerBeat & 0x8000) throw new Error('MIDI files timed in film frames (SMPTE) are not supported');
  p = 14;

  const tracks = [];
  const tempos = []; // [tick, microseconds per beat]
  const signatures = []; // [tick, beats per bar, beat unit]
  for (let k = 0; k < trackCount && p < buf.length; k++) {
    // skip any chunk that is not a track
    while (p < buf.length && buf.toString('latin1', p, p + 4) !== 'MTrk') {
      p += 8 + ((buf[p + 4] << 24) | (buf[p + 5] << 16) | (buf[p + 6] << 8) | buf[p + 7]);
    }
    if (p >= buf.length) break;
    p += 4;
    const length = u32();
    const end = p + length;
    const track = { name: '', program: -1, channel: -1, notes: [] };
    const sounding = new Map(); // channel * 128 + note -> [tick, velocity]
    let tick = 0;
    let running = 0; // the last status byte: MIDI leaves it out when it repeats
    while (p < end) {
      tick += variable();
      let status = buf[p];
      if (status & 0x80) p++;
      else status = running;

      if (status === 0xff) {
        // a meta event: track name, tempo, time signature
        const type = u8();
        const length = variable();
        const data = buf.subarray(p, p + length);
        p += length;
        if (type === 0x03 && !track.name) track.name = data.toString('latin1').trim();
        if (type === 0x51) tempos.push([tick, (data[0] << 16) | (data[1] << 8) | data[2]]);
        if (type === 0x58) signatures.push([tick, data[0], 1 << data[1]]);
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        p += variable(); // system exclusive data: skipped
        continue;
      }
      running = status;
      const type = status & 0xf0;
      const channel = status & 15;
      if (type === 0xc0) {
        const program = u8();
        if (track.program < 0) track.program = program;
        track.channel = channel;
        continue;
      }
      if (type === 0xd0) {
        p++; // channel pressure: one data byte
        continue;
      }
      const a = u8();
      const b = u8();
      const key = channel * 128 + a;
      if (type === 0x90 && b > 0) {
        sounding.set(key, [tick, b]);
        track.channel = channel;
      } else if (type === 0x80 || type === 0x90) {
        const on = sounding.get(key);
        if (on) {
          track.notes.push({ from: on[0], to: tick, m: a, v: on[1], channel });
          sounding.delete(key);
        }
      }
    }
    p = end;
    tracks.push(track);
  }

  tempos.sort((x, y) => x[0] - y[0]);
  if (!tempos.length || tempos[0][0] > 0) tempos.unshift([0, 500000]); // MIDI's default: 120 BPM
  const seconds = (tick) => {
    let total = 0,
      last = 0,
      perBeat = tempos[0][1];
    for (const [at, micro] of tempos) {
      if (at >= tick) break;
      total += (((at - last) / ticksPerBeat) * perBeat) / 1e6;
      last = at;
      perBeat = micro;
    }
    return total + (((tick - last) / ticksPerBeat) * perBeat) / 1e6;
  };
  const [, beatsPerBar, beatUnit] = signatures[0] || [0, 4, 4];
  const ticksPerBar = (ticksPerBeat * 4 * beatsPerBar) / beatUnit;

  return {
    // the tempo the piece settles into: the second tempo mark when there is one (the first is often a placeholder)
    bpm: 60e6 / tempos[Math.min(1, tempos.length - 1)][1],
    barTime: (bar) => seconds((bar - 1) * ticksPerBar),
    tracks: tracks.map((track) => ({
      name: track.name,
      program: track.program,
      drums: (track.notes[0]?.channel ?? track.channel) === 9,
      notes: track.notes.map((n) => ({ t: seconds(n.from), e: seconds(n.to), m: n.m, v: n.v })),
    })),
  };
}

// ---- MusicXML ------------------------------------------------------------------------------------------

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function readMusicXml(text) {
  const parts = [...text.matchAll(/<score-part id="([^"]+)">[\s\S]*?<part-name[^>]*>([^<]*)</g)].map((m) => ({
    id: m[1],
    name: m[2],
  }));
  const bpm = +(text.match(/<sound[^>]*tempo="([\d.]+)"/)?.[1] ?? 120);
  const beat = 60 / bpm;
  const barStarts = []; // beat at which each bar starts, from the first part
  const tracks = [];

  for (const part of parts) {
    const body = text.match(new RegExp(`<part id="${part.id}">([\\s\\S]*?)</part>`))?.[1] || '';
    const notes = [];
    let divisions = 1; // how many <duration> units make one beat
    let position = 0; // beats
    let lastStart = 0; // where the previous note started: a <chord/> note starts there too
    let barIndex = 0;
    for (const measure of body.matchAll(/<measure[^>]*>([\s\S]*?)<\/measure>/g)) {
      if (tracks.length === 0) barStarts[barIndex] = position;
      barIndex++;
      for (const element of measure[1].matchAll(
        /<(note|backup|forward|divisions)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g,
      )) {
        const [, kind, inside] = element;
        if (kind === 'divisions') {
          divisions = +inside;
          continue;
        }
        const length = +(inside.match(/<duration>(\d+)/)?.[1] || 0) / divisions;
        if (kind === 'backup') {
          position -= length;
          continue;
        }
        if (kind === 'forward') {
          position += length;
          continue;
        }
        const grace = /<grace/.test(inside);
        const inChord = /<chord\s*\/>/.test(inside);
        const start = inChord ? lastStart : position;
        if (!/<rest/.test(inside) && !grace && /<pitch>/.test(inside)) {
          const step = inside.match(/<step>(\w)/)[1];
          const alter = +(inside.match(/<alter>(-?\d+)/)?.[1] || 0);
          const octave = +inside.match(/<octave>(\d+)/)[1];
          const note = { b: start, d: length, m: 12 * (octave + 1) + STEP[step] + alter };
          const string = inside.match(/<string>(\d+)/);
          const fret = inside.match(/<fret>(\d+)/);
          if (string && fret) {
            note.s = +string[1] - 1;
            note.f = +fret[1];
          }
          if (/<hammer-on type="stop"/.test(inside)) note.tech = 'hammer';
          if (/<pull-off type="stop"/.test(inside)) note.tech = 'pull';
          if (/<harmonic/.test(inside)) note.tech = 'harm';
          if (/<slide type="stop"|<glissando type="stop"/.test(inside)) note.tech = 'slide';

          // the second half of a tie makes the first note longer instead of sounding again
          const tied = /<tie type="stop"/.test(inside)
            ? [...notes].reverse().find((y) => y.m === note.m && Math.abs(y.b + y.d - start) < 1e-6)
            : null;
          if (tied) tied.d += length;
          else if (!/<tie type="stop"/.test(inside)) notes.push(note);
        }
        if (!inChord) {
          lastStart = position;
          position += grace ? 0 : length;
        }
      }
    }
    tracks.push({
      name: part.name,
      program: -1,
      drums: false,
      notes: notes.map((n) => ({
        t: n.b * beat,
        e: (n.b + n.d) * beat,
        m: n.m,
        v: 90,
        ...(n.s !== undefined ? { s: n.s, f: n.f } : {}),
        ...(n.tech ? { tech: n.tech } : {}),
      })),
    });
  }
  return { bpm, barTime: (bar) => (barStarts[bar - 1] ?? 0) * beat, tracks };
}

// ---- choosing what to play -----------------------------------------------------------------------------

const looksLikeGuitar = (track) =>
  /guit|gtr|lead|rhythm|solo/i.test(track.name) || (track.program >= 24 && track.program <= 31);

export function readScore(file) {
  const extension = file.toLowerCase().split('.').pop();
  let score;
  if (extension === 'mid' || extension === 'midi') score = readMidi(fs.readFileSync(file));
  else if (extension === 'xml' || extension === 'musicxml')
    score = readMusicXml(fs.readFileSync(file, 'utf8'));
  else throw new Error(`unknown score type .${extension} (use .mid or .musicxml)`);

  /** One line per track. */
  score.describe = () =>
    score.tracks.map((track, i) => {
      const pitches = track.notes.map((n) => n.m);
      return (
        `  ${i}: "${track.name}" ${track.notes.length} notes` +
        (track.program >= 0 ? `, program ${track.program}` : '') +
        (track.drums ? ' (drums)' : '') +
        (pitches.length ? `, MIDI ${Math.min(...pitches)}-${Math.max(...pitches)}` : '')
      );
    });

  /**
   * The notes of one track, cut to a section. Times come back counted from the start of the section.
   *   track  index, or part of the track's name. Default: the non-drum track with the most notes, guitars first.
   *   from, to  the section: seconds of the file (62.5) or a bar ('b33'; bar 1 is the start)
   *   shift  semitones added to every note
   * Returns { name, notes: [{ t, e, m, v, s?, f?, tech? }] } sorted by time, highest note first within a chord.
   */
  score.pick = ({ track, from, to, shift = 0 } = {}) => {
    let chosen;
    if (track !== undefined && track !== null) {
      chosen = /^\d+$/.test(String(track))
        ? score.tracks[+track]
        : score.tracks.find((t) => t.name.toLowerCase().includes(String(track).toLowerCase()));
    } else {
      chosen = score.tracks
        .filter((t) => !t.drums && t.notes.length)
        .sort((a, b) => looksLikeGuitar(b) - looksLikeGuitar(a) || b.notes.length - a.notes.length)[0];
    }
    if (!chosen) throw new Error(`no such track in ${file}. Tracks:\n${score.describe().join('\n')}`);
    const time = (value, fallback) =>
      value === undefined || value === null
        ? fallback
        : String(value).startsWith('b')
          ? score.barTime(+String(value).slice(1))
          : +value;
    const start = time(from, 0);
    const end = time(to, Infinity);
    const notes = chosen.notes
      .filter((n) => n.t >= start - 1e-6 && n.t < end - 1e-6)
      .map((n) => ({ ...n, t: n.t - start, e: n.e - start, m: n.m + shift }))
      .sort((a, b) => a.t - b.t || b.m - a.m);
    return { name: chosen.name, notes };
  };
  return score;
}
