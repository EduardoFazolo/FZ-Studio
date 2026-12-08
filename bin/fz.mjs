#!/usr/bin/env node
// fz: render songs headless. Run `fz help` for the commands.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSong, renderSong, mixSong } from '../core/render.js';
import { printReport } from '../core/report.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const HELP = `fz: let your agent make music

  fz render <song.js> [--force] [--out <dir>] [--verbose]
      Render a song: one saved track per instrument, then the mix. Tracks whose inputs did not
      change are taken from disk. Prints each instrument's own report (hands audit, pitch).
  fz render <file.mid | file.musicxml> [--track <n | name>] [--from <s | bN>] [--to <s | bN>]
            [--shift <semitones>] [--strings steel] [--pick]
      Play one track of a MIDI or MusicXML file on the physics guitar. A guitar tab's own strings and
      frets are kept; other notes get a fingering worked out. --from/--to: seconds, or a bar (b33).
  fz score <file.mid | file.musicxml>
      List the tracks of a score file.
  fz mix <song.js> [--fader <track>=<dB> ...] [--out <dir>]
      Redo only the mix from the saved tracks (new faders or effects). Never recomputes an instrument.
  fz debug [<song.js>] [--out <dir>] [--port <n>]
      The song debugger: a local web page with every track of a song on its own lane, the notes each
      was given, mute / solo / volume per track. With a song: renders it (saved tracks are reused)
      and opens that song. Without: lists the songs already prepared. Ctrl+C stops it.
  fz validate
      Check the physics guitar against published measurements (takes about two minutes).
  fz samples
      List the sounds of the sampled instrument and which are on this machine.
  fz samples fetch [<sound> ...]
      Download the recordings of those sounds (all sounds when none is named). They are CC0 recordings
      from VSCO 2 Community Edition, fetched from its own repository into samples/ (never committed).
  fz help

Output goes to <dir>/<song>/ (default: out/): <song>.wav, tracks/<track>.wav, meta.json, levels.json.
`;

function parse(argv) {
  const args = { _: [], fader: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force' || a === '--verbose' || a === '--pick') args[a.slice(2)] = true;
    else if (['--track', '--from', '--to', '--shift', '--strings', '--synth', '--loop'].includes(a))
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
    const result = await renderSong(song, { outDir, force: args.force, log: (line) => console.log(line) });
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
    const result = await mixSong(song, { outDir, faders });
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
      const result = await renderSong(song, { outDir, force: args.force, log: (line) => console.log(line) });
      if (!printReport(song, result, { verbose: args.verbose }))
        console.log('\nThe hands rules failed (see above). The debugger opens anyway.');
      writeDebug(song, result);
      page = `?song=${song.slug}`;
    }
    const { url } = await serveDebugger(outDir, { port: args.port });
    console.log(`\nsong debugger: ${url}${page}   (Ctrl+C to stop)`);
    return null; // keep running
  }
  if (command === 'validate') {
    await import('../instruments/physics/guitar/tools/validate.mjs'); // prints its report and sets the exit code
    return null;
  }
  if (command === 'samples') {
    const { listSounds, fetchSounds } = await import('../instruments/sampled/fetch.js');
    const { BANK } = await import('../instruments/sampled/sounds.js');
    const { noteName } = await import('../core/pitch.js');
    if (args._[0] === 'fetch') {
      const result = await fetchSounds(args._.slice(1), { log: (line) => console.log(line) });
      console.log(
        `downloaded ${result.fetched} (${(result.bytes / 1e6).toFixed(0)} MB), already here ${result.kept}, failed ${result.failed.length}`,
      );
      for (const f of result.failed) console.log(`  FAILED ${f.file}: ${f.why}`);
      return result.failed.length ? 1 : 0;
    }
    if (args._.length) throw new Error(`unknown: fz samples ${args._.join(' ')}`);
    console.log(
      `Sounds of the sampled instrument. All recordings: ${BANK.name}, ${BANK.licence}, ${BANK.home}\n`,
    );
    for (const s of listSounds()) {
      const here =
        s.present === s.recordings
          ? 'ready'
          : s.present
            ? `${s.present} of ${s.recordings} fetched`
            : 'not fetched';
      const range = s.recordings > 1 ? `${noteName(s.lowest)}-${noteName(s.highest)}` : 'one pitch';
      console.log(
        `  ${s.name.padEnd(24)} ${(s.rings ? 'rings' : 'held').padEnd(6)} ${range.padEnd(9)} ${here.padEnd(18)} ${s.about}`,
      );
    }
    console.log(
      '\nheld: lasts as long as the note. rings: struck, plucked or short, it rings out as recorded.',
    );
    console.log('Get them with: fz samples fetch [<sound> ...]');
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
