# FZ-Studio

Let your agent make music. A song is written as code (or loaded from MIDI / MusicXML), and FZ-Studio
renders it to audio from the command line: one saved track per instrument, plus the mix.

There is no editor and no window. The one visual tool is the song debugger, a local web page for
listening to a rendered song track by track.

## What is in it

**Two kinds of instrument, kept apart:**

| Kind    | Instrument | Where the sound comes from                                                                                                                                       |
| ------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| physics | `guitar`   | Computed from a model of a classical guitar: strings, frets, the player's hands, the wooden top, the air inside, a room and microphones. No recordings are used. |
| sampled | `sampler`  | Recordings of real players (strings, winds, brass, piano, harp, organ, percussion: 42 sounds), re-pitched and held to fit the notes.                             |

"No samples" is true of the physics guitar only. The sampled instrument is exactly what its name says:
it plays recordings.

**Effects** are a third, separate thing. They are applied when the mix is made, to any track of
either kind or to the whole mix: `echo`, `room`, `breathe`, `haze`, `tv`, `glue`. No effect is ever
applied unless the song asks for it.

Not in it: no voice or speech generation, and no AI music generation.

## From clone to a first rendered song

Needs [Node.js](https://nodejs.org) 20 or newer. Nothing else: there are no runtime dependencies to install.

```sh
git clone <this repository> fz-studio
cd fz-studio
node bin/fz.mjs render songs/romanza.js
```

That computes 85 seconds of guitar in about half a minute and prints the instrument's own report:

```
guitar (guitar, computed in 31.4 s)
  hands: 387 actions, jumps 0, faster than a person 0, grips out of reach 0
  late actions: pluck 2 (median 2 ms, worst 2 ms), fret 11 (median 20 ms, worst 80 ms)
  pitch: 307 notes, 1 off pitch (20.53s string 0 fret 7), largest deviation of the rest 9 cents
  string drops: 35 holes (sound gone 60+ ms before the string's next note), ...
  cost: 0.37 s of computing per second of sound (faster than real time)
  CHECK: 1 of 307 notes measured more than 40 cents off pitch

mix: out/romanza/romanza.wav (85.0 s)
```

and leaves this on disk:

```
out/romanza/
  romanza.wav          the mix (stereo, 16-bit)
  tracks/guitar.wav    the guitar alone (32-bit float, true level, no effects)
  tracks/guitar.report.json
  meta.json, levels.json
```

`npm link` makes the command available as `fz` (used below); `node bin/fz.mjs` always works.

### A song with both kinds of instrument and effects

`songs/small_hours.js` has the physics guitar, a sampled cello section and a sampled flute, with the
two sampled tracks placed in a small room by an effect. The recordings have to be fetched once:

```sh
fz samples fetch cellos flute     # 23 files, 56 MB, into samples/ (never committed)
fz render small_hours
```

### Change the mix without recomputing anything

```sh
fz mix small_hours --fader flute=-3 --fader cellos=off
```

A track is computed again only when its own notes or settings change. A fader or effect change
redoes the mix from the saved tracks, in a second or two.

### Listen track by track

```sh
fz debug small_hours
```

opens the song debugger at http://127.0.0.1:5395: every track on its own lane with the notes it was
given, mute / solo / volume per track, click a note to play from there.

### Play a MIDI or MusicXML file on the guitar

```sh
fz score piece.mid                # list its tracks
fz render piece.mid --track 1     # one track, on the physics guitar
```

A guitar tab (MusicXML with strings and frets) keeps its fingering; other notes get a fingering worked
out. The automatic fingering is not always playable: the report says so (`grips out of reach`,
`late actions`) and the command exits with an error instead of faking it.

## Writing a song

A song is one JavaScript module:

```js
import { room } from '../effects/index.js';

export const meta = { title: 'Two Notes', bpm: 90 };

export const tracks = {
  guitar: {
    instrument: 'guitar', // physics
    notes: () => [
      { b: 0, s: 4, f: 0, r: 'b' }, // beat 0: the open A string, with the thumb
      { b: 1, s: 1, f: 1, r: 'm' }, // beat 1: string 1 (B), fret 1
    ],
  },
  cellos: {
    instrument: 'sampler', // sampled
    sound: 'cellos',
    notes: () => [{ b: 0, d: 4, m: 'A2' }], // held for 4 beats
  },
};

export const mix = {
  faders: { cellos: -6 }, // dB
  effects: { cellos: [room({ depth: 0.6 })] },
};
```

[AGENTS.md](AGENTS.md) is the full guide for writing and rendering songs (it is written for an AI
agent, and reads fine for a person). `songs/` has ten complete pieces to start from.

## Commands

```
fz render <song.js | name>        render: tracks, then the mix; prints each instrument's report
fz render <file.mid | .musicxml>  play one track of a score on the physics guitar
fz mix <song> --fader t=dB ...    redo only the mix
fz debug [<song>]                 the song debugger (local web page)
fz score <file>                   list the tracks of a MIDI / MusicXML file
fz samples                        list the sampled sounds and which are fetched
fz samples fetch [<sound> ...]    download recordings (all sounds: 441 files, 736 MB)
fz validate                       check the physics guitar against published measurements
```

`fz render` exits with an error when a hands rule is broken (a hand jumped, moved faster than a
person can, or a grip is out of reach). Notes measured off pitch are printed as `CHECK`, not hidden.

## Layout

```
bin/fz.mjs                the command line
core/                     rendering, tracks and mixing, WAV files, signal processing, score files
instruments/physics/      instruments computed from a model (guitar)
instruments/sampled/      the instrument that plays recordings, and its downloader
effects/                  echo, room, breathe, haze, tv, glue
debugger/                 the song debugger: data export, page, local server
songs/                    example songs
examples/                 one more song, using four instruments
skills/                   written methods for agents (finding and adding sample libraries)
samples/                  downloaded recordings (ignored by git)
out/                      rendered audio (ignored by git)
```

## The physics guitar, honestly

- It is a model of one classical guitar (nylon; a steel-string setting exists) in one small room.
  What is modelled, which published measurements it was checked against, and where it is still
  not a real guitar are in [instruments/physics/guitar/README.md](instruments/physics/guitar/README.md).
- `fz validate` runs 21 checks against published measurements. 19 pass. The two that fail are both
  about the main resonance of the top near 181 Hz, which is too lively (details in that README).
- The hands are part of the model. Every hand, arm and finger move is travelled at human speed;
  nothing teleports. A song that asks for something a player cannot do is reported, not played anyway.
- It computes faster than it plays (about 0.37 s per second of sound on the laptop it was developed
  on). This repository has no live front end: rendering is offline.
- No listening test against recordings of real guitars has been done.

## The sampled sounds

All recordings are from [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) by Versilian
Studios, released under CC0 1.0 (public domain). They are downloaded from that project's own
repository by `fz samples fetch`; none are included here and none should ever be committed.
Each sound has one recorded loudness, a note every few semitones (the notes between are re-pitched
from the nearest one), and no added vibrato or reverb.

More sounds can come from other libraries with a licence that allows it.
[skills/samples/SKILL.md](skills/samples/SKILL.md) is the method: where to look, how to check the
licence, and how to add one.

## Development

```sh
npm install        # only installs prettier, for formatting
npm run format
```

The guitar's inner loop is Rust compiled to WebAssembly. The built `kernel.wasm` is committed, so
Rust is only needed to change `instruments/physics/guitar/kernel/kernel.rs` (then run `build.sh`
beside it). The soundboard data (`data/body.json`) comes from `tools/body_modes.py` (Python with
numpy and scipy) and is committed too.

## Licence

[Apache 2.0 with the Commons Clause](LICENSE). In plain words:

- Copy it, change it, share it, build your own things and free apps with it.
- The music you render is yours. Publish it, sell it, no conditions from this project.
- You may not sell this code, or a paid product or service whose value comes mainly from it,
  without a separate agreement with the author.

That last condition makes FZ-Studio source-available, not open source in the strict sense.

**Why Apache 2.0 / why source-available and not open?** Because the music industry is filled with
the most greedy people in the world and if they want to make money out of my code, they will have
to give back to me and to the world in some way.

The sampled recordings are not part of this repository and keep their own terms (CC0, see above).
