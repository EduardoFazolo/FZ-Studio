// Renders a song: every track on its own instrument, saved as its own file, then the mix.
//
// A song is a JS module:
//   export const meta = { title, bpm };
//   export const tracks = { <name>: { instrument: 'guitar', ...what that instrument needs } };
//   export const mix = { faders: { <name>: dB }, effects: { <name>: [effect] }, master: [effect] };   (optional)
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Song } from './tracks.js';
import { loadInstrument } from './instruments.js';
import { clock, fold } from './timing.js';

export const RATE = 48000;

const SCORE_FILE = /\.(mid|midi|xml|musicxml)$/i;

/**
 * A song from a score file: one track of it, played on the physics guitar.
 *   options: track, from, to, shift (see score.pick() in score.js), strings ('nylon' | 'steel'), pick (true: a plectrum)
 */
async function songFromScore(file, { track, from, to, shift, strings = 'nylon', pick = false } = {}) {
  const { readScore } = await import('./score.js');
  const { guitarNotesFromScore } = await import('../instruments/physics/guitar/from_score.js');
  const score = readScore(file);
  const picked = score.pick({ track, from, to, shift: +(shift || 0) });
  const result = guitarNotesFromScore(picked, score.bpm);
  const slug = path
    .basename(file)
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return {
    slug,
    meta: { title: picked.name || slug, bpm: score.bpm },
    tracks: {
      guitar: {
        instrument: 'guitar',
        strings,
        pick,
        seed: 5,
        humanize: 2,
        tail: 4,
        notes: () => result.notes,
      },
    },
    mix: {},
    sections: [],
    // what happened to the file's notes on the way to the guitar
    imported:
      `${path.basename(file)}: track "${picked.name}", ${result.notes.length} notes, ${score.bpm.toFixed(1)} BPM, ` +
      `densest second ${result.densest} notes, ${result.moved} octave moves to fit the neck, ` +
      `${result.dropped} notes dropped (no fingering, or more than one note on a pitch)`,
  };
}

/**
 * A song from a MIDI file written for the synth instrument: every track of the file becomes a synth track.
 * A track's name says which sound plays it and how: "<sound> key=value ...", for example "box pan=-0.25" or
 * "box pan=0.55 detune=-34". The sound is looked up in the synth family `synth`.
 *   options: synth (the family, e.g. 'rpg'), loop (seconds: the file is a loop this long)
 * The family's usual effects are used as the mix (see `chain` in the family's file).
 */
async function songFromLayers(file, { synth, loop } = {}) {
  const { readScore } = await import('./score.js');
  const { findFamily } = await import('../instruments/synth/sounds.js');
  const family = await findFamily(synth);
  const score = readScore(file);
  const beats = (seconds) => (seconds * score.bpm) / 60;
  const tracks = {};
  for (const layer of score.tracks) {
    if (!layer.notes.length) continue;
    const [sound, ...settings] = layer.name.trim().split(/\s+/);
    if (!family.sounds[sound]) {
      throw new Error(
        `${path.basename(file)}: track "${layer.name}" names no sound of the ${synth} family ` +
          `(it has: ${Object.keys(family.sounds).join(', ')})`,
      );
    }
    const options = Object.fromEntries(
      settings.filter((s) => s.includes('=')).map((s) => [s.split('=')[0], +s.split('=')[1]]),
    );
    let name = sound;
    for (let k = 2; tracks[name]; k++) name = `${sound}_${k}`;
    const notes = layer.notes.map((n) => ({ b: beats(n.t), d: beats(n.e - n.t), m: n.m, v: n.v / 127 }));
    tracks[name] = { instrument: 'synth', sound: `${synth}.${sound}`, ...options, notes: () => notes };
  }
  if (!Object.keys(tracks).length) throw new Error(`${file} has no notes`);
  const slug = path
    .basename(file)
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return {
    slug,
    meta: { title: slug, bpm: score.bpm, ...(loop ? { loop: beats(+loop) } : {}) },
    tracks,
    mix: family.chain ? family.chain(Object.keys(tracks), tracks) : {},
    sections: [],
    imported: `${path.basename(file)}: ${Object.keys(tracks).length} tracks on the ${synth} synth sounds, ${score.bpm.toFixed(1)} BPM`,
  };
}

/** Load a song: a JS module (see the top of this file), or a MIDI / MusicXML file (options: see songFromScore). */
export async function loadSong(file, options = {}) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`no such song file: ${file}`);
  if (SCORE_FILE.test(abs)) return options.synth ? songFromLayers(abs, options) : songFromScore(abs, options);
  const mod = await import(pathToFileURL(abs).href);
  if (!mod.tracks || !Object.keys(mod.tracks).length) throw new Error(`${file} exports no tracks`);
  const slug = path.basename(abs).replace(/\.[^.]+$/, '');
  return { slug, meta: mod.meta || {}, tracks: mod.tracks, mix: mod.mix || {}, sections: mod.sections || [] };
}

/**
 * Render `song` into `outDir`/<slug>/. Tracks already saved for the same inputs are taken from disk.
 *   force:  recompute every track
 *   repeat: write a loop this many times in a row into the mix file (default: meta.repeat, or once)
 * Returns { dir, file, reports, computed, reused, levels }.
 */
export async function renderSong(song, { outDir = 'out', force = false, repeat, log = () => {} } = {}) {
  const dir = path.join(outDir, song.slug);
  const prepared = {};
  const time = clock(song.meta);
  const loopSamples = time.loop ? Math.round(time.loop * RATE) : 0;
  for (const [name, spec] of Object.entries(song.tracks)) {
    const instrument = await loadInstrument(spec.instrument);
    // every track gets the song's clock: time(beat) in seconds, and the loop's length when the song loops
    const track = { bpm: song.meta.bpm, time: time.time, lead: time.lead, loop: time.loop, ...spec };
    if (spec.instrument === 'guitar' && (time.loop || !time.steady))
      throw new Error(`track "${name}": the physics guitar cannot play in a loop or over tempo changes yet`);
    const p = await instrument.prepare(track, { rate: RATE });
    prepared[name] = {
      ...p,
      inputs: time.loop ? { ...p.inputs, loop: time.loop } : p.inputs,
      instrument: spec.instrument,
      kind: instrument.kind,
    };
  }
  const session = new Song(dir, { rate: RATE });

  const reports = {};
  const computed = [];
  const reused = [];
  const reportFile = (name) => path.join(session.tracksDir, `${name}.report.json`);
  for (const [name, p] of Object.entries(prepared)) {
    const note = { instrument: p.instrument, kind: p.kind };
    if (!force && session.has(name, p.inputs)) {
      session.load(name, note);
      reports[name] = fs.existsSync(reportFile(name))
        ? JSON.parse(fs.readFileSync(reportFile(name), 'utf8'))
        : {};
      reused.push(name);
      log(`${name}: taken from disk`);
      continue;
    }
    log(`${name}: computing ${p.seconds.toFixed(1)} s on ${p.instrument} (${p.kind})`);
    const recorded = p.record();
    const report = recorded.report;
    // a loop: what rings past the end comes back in at the start
    const stereo = loopSamples ? fold(recorded.stereo, loopSamples) : recorded.stereo;
    session.put(name, p.inputs, stereo, note);
    fs.writeFileSync(reportFile(name), JSON.stringify(report, null, 1));
    reports[name] = report;
    computed.push(name);
  }

  const mixed = session.mix(
    { ...song.mix, loop: !!time.loop, repeat: repeat ?? song.meta.repeat ?? 1 },
    { title: song.meta.title, bpm: song.meta.bpm, ...(time.loop ? { loop_s: +time.loop.toFixed(3) } : {}) },
  );
  return {
    dir,
    file: mixed.file,
    seconds: mixed.seconds,
    reports,
    computed,
    reused,
    levels: mixed.levels,
    session,
    mixed,
    prepared,
  };
}

/** Redo only the mix from the saved tracks. Fails if a track was never rendered. */
export async function mixSong(song, { outDir = 'out', faders, repeat } = {}) {
  const dir = path.join(outDir, song.slug);
  const metaFile = path.join(dir, 'meta.json');
  if (!fs.existsSync(metaFile))
    throw new Error(`${song.slug} has not been rendered yet: run "fz render" first`);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const session = new Song(dir, { rate: meta.rate });
  for (const name of Object.keys(song.tracks)) {
    if (!fs.existsSync(session.trackFile(name)))
      throw new Error(`track "${name}" is not saved: run "fz render" first`);
    session.load(name, { instrument: song.tracks[name].instrument, kind: meta.tracks?.[name]?.kind });
  }
  const mix = {
    ...song.mix,
    faders: { ...(song.mix.faders || {}), ...(faders || {}) },
    loop: !!song.meta.loop,
    repeat: repeat ?? song.meta.repeat ?? 1,
  };
  const mixed = session.mix(mix, { title: song.meta.title, bpm: song.meta.bpm });
  return { dir, file: mixed.file, seconds: mixed.seconds, levels: mixed.levels, session, mixed };
}
