<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg" />
  <img alt="FZ-Studio" src="docs/logo-dark.svg" width="320" />
</picture>

<p>
  <strong>Let your AI coding agent make music.</strong><br />
  Write songs as small JavaScript files (or load MIDI / MusicXML), render real audio from the CLI<br />
  with a physics guitar, sampled recordings, and synth formulas — one saved track per instrument, plus the mix.
</p>

<p>
  <img src="https://img.shields.io/badge/node-%3E%3D20-3fb950?style=flat-square" alt="Node >= 20" />
  <img src="https://img.shields.io/badge/render%20deps-0-58a6ff?style=flat-square" alt="Zero render dependencies" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0%20%2B%20Commons%20Clause-f0883e?style=flat-square" alt="Apache 2.0 + Commons Clause" /></a>
</p>

<p>
  <a href="#listen">Listen</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#how-it-works-in-30-seconds">How it works</a> ·
  <a href="#for-agents">For Agents</a> ·
  <a href="AGENTS.md">AGENTS.md</a>
</p>

</div>

### Listen

**First Light** — physics guitar solo ([songs/first_light.js](songs/first_light.js))

https://github.com/user-attachments/assets/296fb04e-5158-41eb-a708-96bfba36be7f

**Paper Lanterns** — physics guitar + sampled double bass, violins & harp + room & echo
([examples/paper_lanterns.js](examples/paper_lanterns.js))

https://github.com/user-attachments/assets/aedd3b7c-5764-4676-b29c-89e6fe73f551

<div align="center">

![How FZ-Studio works](docs/how-it-works.svg)

</div>

### How it works in 30 seconds

1. **You describe the music; your agent writes code.** A song is a single file in `songs/` combining
   up to three separate kinds of instrument: a **physics guitar** (simulated strings, hands, wooden
   body and room), **sampled** recordings of real players, and **synth** formulas.
2. **FZ-Studio renders and measures.** `fz render` computes each instrument to its own dry WAV file,
   applies any effects to produce the mix, and prints a diagnostic report (hand playability, pitch
   accuracy, levels). Your agent cannot hear, so it reads that report to fix mistakes and iterate.
3. **You listen and steer.** There is no DAW or timeline editor. Instead, two local web pages come
   with it: **`fz debug`** lets you solo tracks and give timestamped feedback (_"at 0:21 the cellos
   are too loud"_), and **`fz lab`** lets you play the physics guitar live in 3D.

### Try it

Needs [Node.js](https://nodejs.org) 20 or newer. Nothing else — rendering has zero dependencies to
install.

```sh
git clone <this repository> fz-studio
cd fz-studio
node bin/fz.mjs render songs/romanza.js   # renders 85 s of physics guitar in ~30 s
node bin/fz.mjs debug romanza             # listen track-by-track at http://127.0.0.1:5395
```

> Want to play the guitar live in 3D? Run `npm install` once (for `three.js`), then
> `node bin/fz.mjs lab` and open http://127.0.0.1:5398.

### Author's notes

**1. Is this Slop?**
Currently, yes. This is a "better" version of my extremely slop agentic music studio. I'll try to
improve.

**2. Do you accept issues and Pull Requests?**
Yes, but I only have time for this during weekends, so expect slow updates. Feel free to fork it.

**3. SLOP ALERT**
`"3d-lab"` and `"music debugger"` are 100% slop. I just made them for myself, and kept them here in
case anyone else wants them.

---

## For Agents

> Read [AGENTS.md](AGENTS.md) before writing or editing songs — it is the full authoring guide
> (guitar note fields, hand API, report diagnostics, sampler/synth options, and repository rules).

### Core agent workflow

1. **Write or edit** one JS module in `songs/<name>.js` (see [Writing a song](#writing-a-song)).
2. **Render** with `node bin/fz.mjs render songs/<name>.js` (or `fz render <name>` after `npm link`).
   While iterating on a passage, return fewer bars to keep renders short (~0.4 s compute per 1 s of
   physics guitar).
3. **Read the stdout report.** It is the instrument's own measurement and your only evidence. Fix
   every error or `CHECK` line, then re-render. Only changed tracks recompute; mix/effect edits
   never recompute instruments (`fz mix <name>`).
4. **Hand off to the human** with `fz debug <name>` and ask for timestamped feedback
   (`"at 0:21 the cellos are too loud"`).

### Non-negotiable rules

- **Hands never teleport.** Guitar tracks must go through `track.notes` or `track.play`
  (`Hands.player()`), never the guitar engine directly. The report must read
  `jumps 0, faster than a person 0, grips out of reach 0`; otherwise `fz render` exits with an error.
- **Keep the three instrument kinds distinct** in code and prose: only `guitar` is physics;
  `sampler` plays recordings; `synth` is formulas (not physics, not samples).
- **Guitar is dry by default.** No EQ, compression, clipping, or reverb unless the song explicitly
  adds it in `mix.effects`.
- **Never commit audio:** never commit `out/` or `samples/`.
- **No voice/speech generation and no AI music generation.**
- **Report plainly:** state what was rendered, what the report measured, and what failed.

## What is in it

**Three kinds of instrument, kept apart:**

| Kind    | Instrument | Where the sound comes from                                                                                                                                                                                                                                 |
| ------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| physics | `guitar`   | Computed from a model of a classical guitar: strings, frets, the player's hands, the wooden top, the air inside, a room and microphones. No recordings are used.                                                                                           |
| sampled | `sampler`  | Recordings of real players (57 sounds: strings, winds, brass, piano, harp, organ, percussion, a drum kit, an electric bass, a jazz guitar), re-pitched and held to fit the notes.                                                                          |
| synth   | `synth`    | Simple formulas: sine waves, noise, filters (87 sounds in five families: a band and orchestra, soft loop sounds, console role-playing-game sounds, console start-up sounds, electronic dance sounds). Not a model of a real instrument, and no recordings. |

"No samples" is true of the physics guitar and of the synth sounds. Only the guitar is physics: a
synth "piano" is a formula that sounds piano-like, not a model of a piano. The sampled instrument is
exactly what its name says: it plays recordings.

**Effects** are a fourth, separate thing. They are applied when the mix is made, to any track of any
kind or to the whole mix: rooms and halls, echo, tape and television wear, a console sound chip,
equaliser, compressor, limiter and more (the list is in [AGENTS.md](AGENTS.md)). No effect is ever
applied unless the song asks for it.

A song can also be a **loop** (its end runs into its start with no seam) and can change tempo.

Not in it: no voice or speech generation, and no AI music generation.

## From clone to a first rendered song

Needs [Node.js](https://nodejs.org) 20 or newer. Nothing else: rendering has no dependencies to
install.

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

A guitar tab (MusicXML with strings and frets) keeps its fingering; other notes get a fingering
worked out. The automatic fingering is not always playable: the report says so (`grips out of reach`,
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
  box: {
    instrument: 'synth', // computed from a formula
    sound: 'rpg.box', // a music box
    notes: () => [{ b: 2, d: 1, m: 'E5' }],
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
fz render <file.mid> --synth rpg  play every track of a MIDI file on the synth sounds of one family
fz samples                        list the sampled sounds, their library and licence, and which are fetched
fz samples fetch [<sound> ...]    download recordings (all sounds: about 1950 files, 1.4 GB)
fz sounds                         list the synth sounds
fz compare <a.wav> <ref.wav>      measure a render next to a reference (tone balance, range, stereo)
fz continue <in.mid> ...          grow a loop longer from its own melody (a seeded rule, not AI)
fz validate                       check the physics guitar against published measurements
fz lab                            the guitar lab: play the physics guitar live in a 3D view
```

`fz render` exits with an error when a hands rule is broken (a hand jumped, moved faster than a
person can, or a grip is out of reach). Notes measured off pitch are printed as `CHECK`, not hidden.

## Layout

```
bin/fz.mjs                the command line
core/                     rendering, tracks and mixing, WAV files, signal processing, score files
instruments/physics/      instruments computed from a model (guitar)
instruments/sampled/      the instrument that plays recordings, and its downloader
instruments/synth/        the instrument that computes sounds from formulas, one file per family
effects/                  one file per effect
tools/                    compare two renders, continue a loop
debugger/                 the song debugger: data export, page, local server
songs/                    example songs
examples/                 one more song, using four instruments
skills/                   written methods for agents (finding and adding sample libraries)
docs/                     visuals and documentation assets
samples/                  downloaded recordings (ignored by git)
out/                      rendered audio (ignored by git)
```

## The physics guitar, honestly

- It is a model of one classical guitar (nylon; a steel-string setting exists) in one small room.
  What is modelled, which published measurements it was checked against, and where it is still not a
  real guitar are in [instruments/physics/guitar/README.md](instruments/physics/guitar/README.md).
- `fz validate` runs 21 checks against published measurements. 19 pass. The two that fail are both
  about the main resonance of the top near 181 Hz, which is too lively (details in that README).
- The hands are part of the model. Every hand, arm and finger move is travelled at human speed;
  nothing teleports. A song that asks for something a player cannot do is reported, not played
  anyway.
- It computes faster than it plays (about 0.37 s per second of sound on the laptop it was developed
  on), so it can be played live: `fz lab` opens a 3D view of the guitar in its room, where you pluck,
  strum, fret and tap with the mouse or on a phone, move the microphones, or let any guitar track
  from `songs/` play while you watch the strings, the top and the hands move. The lab needs
  `npm install` once (it draws with three.js).
- No listening test against recordings of real guitars has been done.

## The sampled sounds

The recordings come from five libraries, all released under CC0 1.0 (public domain) by their makers:
[VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) and
[VCSL](https://github.com/sgossner/VCSL) by Versilian Studios,
[Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios and
Karoryfer Samples, and the finger bass and jazz electric guitar of
[FreePats](https://freepats.zenvoid.org). `fz samples` shows which library each sound is from. They
are downloaded from each project's own site by `fz samples fetch`; none are included here and none
should ever be committed. Nothing is added to a recording unless the song asks for it.

More sounds can come from other libraries with a licence that allows it.
[skills/samples/SKILL.md](skills/samples/SKILL.md) is the method: where to look, how to check the
licence, and how to add one.

## Development

```sh
npm install        # prettier, for formatting, and three.js, for the guitar lab's drawing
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
- You may not sell this code, or a paid app/service built mainly on it (such as a paid DAW, plugin,
  or hosted renderer), without a separate agreement with the author — this restriction applies only
  to the software, never to music you render with it.

That last condition makes FZ-Studio source-available, not open source in the strict sense.

**Why Apache 2.0 / why source-available and not open?** Because the music industry is filled with
the most greedy people in the world and if they want to make money out of my code, they will have
to give back to me and to the world in some way.

The sampled recordings are not part of this repository and keep their own terms (CC0, see above).
