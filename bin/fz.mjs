#!/usr/bin/env node
// fz: render songs headless. Run `fz help` for the commands.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSong, renderSong, mixSong } from '../core/render.js';
import { printReport } from '../core/report.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const HELP = `fz: let your agent make music

  fz render <song.js> [--force] [--out <dir>] [--verbose] [--repeat <n>]
      Render a song: one saved track per instrument, then the mix. Tracks whose inputs did not
      change are taken from disk. Prints each instrument's own report (hands audit, pitch).
      --repeat: a song that loops is written n times in a row, to hear its end run into its start.
  fz render <file.mid | file.musicxml> [--track <n | name>] [--from <s | bN>] [--to <s | bN>]
            [--shift <semitones>] [--strings steel] [--pick]
      Play one track of a MIDI or MusicXML file on the physics guitar. A guitar tab's own strings and
      frets are kept; other notes get a fingering worked out. --from/--to: seconds, or a bar (b33).
  fz render <file.mid> --synth <family> [--loop <seconds>]
      Play every track of a MIDI file on the synth sounds of one family. A track's name picks its sound
      and settings: "box pan=-0.25". --loop: the file is a loop this many seconds long.
  fz score <file.mid | file.musicxml>
      List the tracks of a score file.
  fz mix <song.js> [--fader <track>=<dB> ...] [--repeat <n>] [--out <dir>]
      Redo only the mix from the saved tracks (new faders or effects). Never recomputes an instrument.
  fz debug [<song.js>] [--out <dir>] [--port <n>]
      The song debugger: a local web page with every track of a song on its own lane, the notes each
      was given, mute / solo / volume per track. With a song: renders it (saved tracks are reused)
      and opens that song. Without: lists the songs already prepared. Ctrl+C stops it.
  fz lab [--port <n>]
      The guitar lab: a local 3D page where the physics guitar is played live, by mouse or touch, or
      by any guitar track from songs/. You see the strings, the top and the hands move, and can move the
      microphones. Needs "npm install" once (three.js, for the drawing). Ctrl+C stops it.
  fz validate [mics]
      Check the physics guitar (or "fz validate mics" for the physics microphones) against published
      measurements.
  fz mics
      List the physical studio microphone models (computed in Rust/WASM from capsule & circuit physics).
  fz samples
      List the sounds of the sampled instrument, the library and licence of each, and which are on
      this machine.
  fz samples <sound>
      What a sound is made of: its recorded notes, the names of its hits, or the pieces of the drum kit.
  fz samples fetch [<sound> ...]
      Download the recordings of those sounds (all sounds when none is named). All are public domain
      (CC0) recordings, fetched from each library's own site into samples/<library>/ (never committed).
  fz samples measure [<sound> ...]
      Measure the exact pitch of the recordings on this machine and write it to
      instruments/sampled/pitch.json. "fz samples check" measures and compares, and writes nothing.
  fz sounds
      List the sounds of the synth instrument (computed from formulas: not physics, no recordings).
  fz compare <render.wav> <reference.wav> [more.wav ...]
      Measure renders next to a reference: level per band, brightness, soft-to-loud range, stereo
      movement, pulsing. Flags TOO BRIGHT, BOOMY, THIN, MOVING STEREO, THROB.
  fz continue <in.mid> <loop beats> <bpm> <out.mid> --beats N --melody K [--echo A:B] [--seed S]
      Grow a loop longer from its own melody (a seeded Markov chain learned from that file only;
      not AI music generation).
  fz help

Output goes to <dir>/<song>/ (default: out/): <song>.wav, tracks/<track>.wav, meta.json, levels.json.
`;

function parse(argv) {
  const args = { _: [], fader: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force' || a === '--verbose' || a === '--pick') args[a.slice(2)] = true;
    else if (
      [
        '--track',
        '--from',
        '--to',
        '--shift',
        '--strings',
        '--synth',
        '--loop',
        '--beats',
        '--melody',
        '--echo',
        '--seed',
        '--repeat',
      ].includes(a)
    )
      args[a.slice(2)] = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--port') args.port = +argv[++i];
    else if (a === '--fader') args.fader.push(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else args._.push(a);
  }
  return args;
}

/** A song given by name ("romanza") is looked up in songs/; otherwise it is a path. */
function songPath(name) {
  if (!name) throw new Error('which song? e.g. fz render songs/romanza.js');
  return /[/\\.]/.test(name) ? name : path.join(ROOT, 'songs', `${name}.js`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parse(rest);
  const outDir = args.out || 'out';

  if (command === 'score') {
    const { readScore } = await import('../core/score.js');
    if (!args._[0]) throw new Error('which file? e.g. fz score piece.mid');
    const score = readScore(args._[0]);
    console.log(`${args._[0]}: ${score.bpm.toFixed(1)} BPM\n${score.describe().join('\n')}`);
    return 0;
  }
  if (command === 'render') {
    const song = await loadSong(songPath(args._[0]), args);
    if (song.imported) console.log(song.imported);
    const result = await renderSong(song, {
      outDir,
      force: args.force,
      repeat: args.repeat && +args.repeat,
      log: (line) => console.log(line),
    });
    printReport(song, result, { verbose: args.verbose });
    return result.ok ? 0 : 1;
  }
  if (command === 'mix') {
    const song = await loadSong(songPath(args._[0]));
    const faders = {};
    for (const f of args.fader) {
      const [name, value] = f.split('=');
      if (!(name in song.tracks)) throw new Error(`no track "${name}" in ${song.slug}`);
      faders[name] = value === 'off' ? null : +value;
    }
    const result = await mixSong(song, { outDir, faders, repeat: args.repeat && +args.repeat });
    console.log(`mix only, no instrument recomputed -> ${result.file}`);
    for (const [name, level] of Object.entries(result.levels))
      console.log(`  ${name.padEnd(14)} ${level} dBFS rms`);
    return 0;
  }
  if (command === 'debug') {
    const { writeDebug } = await import('../debugger/export.js');
    const { serveDebugger } = await import('../debugger/serve.js');
    let page = '';
    if (args._[0]) {
      const song = await loadSong(songPath(args._[0]), args);
      const result = await renderSong(song, {
        outDir,
        force: args.force,
        repeat: args.repeat && +args.repeat,
        log: (line) => console.log(line),
      });
      if (!printReport(song, result, { verbose: args.verbose }))
        console.log('\nThe hands rules failed (see above). The debugger opens anyway.');
      writeDebug(song, result);
      page = `?song=${song.slug}`;
    }
    const { url } = await serveDebugger(outDir, { port: args.port });
    console.log(`\nsong debugger: ${url}${page}   (Ctrl+C to stop)`);
    return null; // keep running
  }
  if (command === 'lab') {
    const { serveLab } = await import('../instruments/physics/guitar/lab/serve.js');
    const { url } = await serveLab({ port: args.port });
    console.log(`guitar lab: ${url}   (Ctrl+C to stop)`);
    return null; // keep running
  }
  if (command === 'compare') {
    const { runCompare } = await import('../tools/compare.js');
    return runCompare(args._);
  }
  if (command === 'continue') {
    const { runContinue } = await import('../tools/continue.js');
    return runContinue(args._, args);
  }
  if (command === 'validate') {
    if (args._[0] === 'mics') {
      await import('../instruments/physics/microphones/tools/validate.mjs');
      return null;
    }
    await import('../instruments/physics/guitar/tools/validate.mjs'); // prints its report and sets the exit code
    return null;
  }
  if (command === 'mics') {
    const { MIC_MODELS } = await import('../instruments/physics/microphones/index.js');
    for (const [key, m] of Object.entries(MIC_MODELS)) {
      console.log(
        `  ${key.padEnd(11)} ${m.name.padEnd(25)} ${m.kind.padEnd(22)} ${String(m.selfNoiseDba).padStart(4)} dB-A  ${m.summary}`,
      );
    }
    return 0;
  }
  if (command === 'samples') {
    const { listSounds, fetchSounds } = await import('../instruments/sampled/fetch.js');
    const { LIBRARIES, SOUNDS } = await import('../instruments/sampled/sounds.js');
    const { noteName } = await import('../core/pitch.js');
    const [action, ...names] = args._;
    if (action === 'fetch') {
      const result = await fetchSounds(names, { log: (line) => console.log(line) });
      console.log(
        `downloaded ${result.fetched} (${(result.bytes / 1e6).toFixed(0)} MB), already here ${result.kept}, failed ${result.failed.length}`,
      );
      for (const f of result.failed) console.log(`  FAILED ${f.file}: ${f.why}`);
      return result.failed.length ? 1 : 0;
    }
    if (action === 'measure' || action === 'check') {
      const { measureSounds } = await import('../instruments/sampled/measure.js');
      const write = action === 'measure';
      const { rows, skipped, unnamed } = measureSounds(names, { write, log: (line) => console.log(line) });
      for (const r of rows) {
        const moved =
          r.was === null ? 'new' : `${((r.pitch - r.was) * 100).toFixed(1)} cents from the saved number`;
        if (r.was === null || Math.abs(r.pitch - r.was) >= 0.02)
          console.log(`  ${r.library}/${r.file}: ${r.pitch} (${moved})`);
      }
      console.log(
        `${rows.length} recordings measured${write ? ' and written to instruments/sampled/pitch.json' : ', nothing written'}; ` +
          `${skipped} not on this machine, ${unnamed} whose name gives no note (left as they are)`,
      );
      return 0;
    }
    const state = (s) =>
      s.present === s.recordings
        ? 'ready'
        : s.present
          ? `${s.present} of ${s.recordings} fetched`
          : 'not fetched';
    const how = (s) => (s.play !== 'notes' ? s.play : s.rings ? 'rings' : 'held');
    if (action) {
      if (names.length || !SOUNDS[action]) throw new Error(`unknown: fz samples ${args._.join(' ')}`);
      const { recordingsOf } = await import('../instruments/sampled/bank.js');
      const s = listSounds().find((x) => x.name === action);
      const library = LIBRARIES[s.library];
      console.log(`${s.name}: ${s.about}`);
      console.log(`  recordings: ${s.recordings} (${state(s)}), played as: ${how(s)}`);
      console.log(`  library: ${library.name}, ${library.home}`);
      console.log(
        `  licence: ${library.licence}, stated at ${library.licencePage} (read ${library.checked})`,
      );
      const recordings = recordingsOf(action);
      if (s.play === 'kit') {
        const { Kit } = await import('../instruments/sampled/kit.js');
        console.log('  pieces and their hits ({ piece, hit } in a note):');
        for (const [piece, hits] of Object.entries(new Kit(recordings, { rate: 48000 }).describe()))
          console.log(`    ${piece.padEnd(6)} ${hits.join(', ')}`);
      } else if (s.play === 'hits') {
        console.log('  hits ({ hit } in a note):');
        for (const r of recordings) console.log(`    ${r.name}`);
      } else {
        console.log('  recorded notes (exact pitch as a MIDI number):');
        for (const r of [...recordings].sort((x, y) => x.midi - y.midi))
          console.log(`    ${noteName(Math.round(r.midi)).padEnd(4)} ${String(r.midi).padEnd(8)} ${r.name}`);
      }
      return 0;
    }
    console.log('Sounds of the sampled instrument. Every one is made of recordings of real players.\n');
    for (const s of listSounds()) {
      const range =
        s.lowest === null
          ? ''
          : s.recordings > 1
            ? `${noteName(s.lowest)}-${noteName(s.highest)}`
            : 'one pitch';
      console.log(
        `  ${s.name.padEnd(24)} ${how(s).padEnd(6)} ${range.padEnd(9)} ${state(s).padEnd(18)} ${s.library.padEnd(21)} ${s.about}`,
      );
    }
    console.log(
      '\nHow a sound is played (the notes each takes are at the top of instruments/sampled/index.js):',
    );
    console.log(
      '  held   lasts as long as the note      rings  struck, plucked or short: it rings out as recorded',
    );
    console.log(
      '  hits   each note names one recording  kit    a drum kit: each note names a piece and a hit',
    );
    console.log('  bass   a finger-played electric bass  pluck  a recorded pluck starting a computed string');
    console.log('\nLibraries (none is stored here; each is downloaded from its publisher):');
    for (const [id, library] of Object.entries(LIBRARIES))
      console.log(`  ${id.padEnd(21)} ${library.name}. ${library.licence}, ${library.licencePage}`);
    console.log('\nfz samples <sound>            its recordings: notes, hits, or the pieces of the kit');
    console.log('fz samples fetch [<sound> ...]  download them');
    return 0;
  }
  if (command === 'sounds') {
    const { listSynthSounds } = await import('../instruments/synth/sounds.js');
    console.log('Sounds of the synth instrument: computed from formulas. Not physics, and no recordings.\n');
    let family = '';
    for (const s of await listSynthSounds()) {
      if (s.family !== family) console.log(`${s.family}: ${s.familyAbout}`);
      family = s.family;
      console.log(`  ${s.name.padEnd(20)} ${s.about}`);
    }
    console.log('\nRecorded sounds are listed by: fz samples');
    return 0;
  }
  console.log(HELP);
  return command && command !== 'help' ? 1 : 0;
}

main().then(
  (code) => code === null || process.exit(code),
  (err) => {
    console.error(`fz: ${err.message}`);
    process.exit(1);
  },
);
