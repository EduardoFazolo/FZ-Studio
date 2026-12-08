# AGENTS.md

How to write and render a song with FZ-Studio, and the rules of this repository. Written for an AI
agent; a person can follow it the same way.

## What you are working with

- A **song** is one JS module in `songs/`. It names its tracks; each track is played by an instrument.
- There are **three kinds of instrument**, and they must stay clearly apart in code and in words:
  - `guitar` is a **physics** instrument: the sound is computed from a model of a real guitar. No recordings.
  - `sampler` is a **sampled** instrument: it plays recordings of real players.
  - `synth` is a **synth** instrument: the sound is computed from simple formulas (sine waves, noise,
    filters). It is not a model of a real instrument and it uses no recordings.
- **Effects** are separate from all three. They run when the mix is made.
- Everything is rendered from the command line. Each instrument's track is saved on its own;
  the mix is made from the saved tracks.

## The loop

```sh
node bin/fz.mjs render songs/my_song.js     # or: fz render my_song
```

1. Write or edit the song.
2. Render it.
3. **Read the report it prints.** It is the instrument's own measurement of what happened, and it is
   the only evidence you have: you cannot hear the result.
4. Fix what the report shows, render again. Only changed tracks are recomputed.

The physics guitar takes about 0.4 s to compute one second of sound. Keep test renders short: while
working on one passage, render only that passage (a song file can return fewer bars), not the whole piece.

## A song file

```js
import { build } from './lib/guitar.js'; // optional helpers for fingerstyle guitar
import { room, echo } from '../effects/index.js';

export const meta = { title: 'My Song', bpm: 84 };

export const tracks = {
  guitar: { instrument: 'guitar', notes: () => [/* guitar notes */] },
  cellos: { instrument: 'sampler', sound: 'cellos', notes: () => [/* sampler notes */] },
};

// optional
export const mix = {
  faders: { cellos: -6 }, // dB per track; null leaves a track out of the mix
  effects: { cellos: [room({ depth: 0.6 })] }, // per track, in order
  master: [], // effects on the whole mix
};

// optional, shown in the song debugger
export const sections = [
  { beat: 0, name: 'intro' },
  { beat: 32, name: 'tune' },
];
```

All tracks share one clock: beat 0 is 0.5 s into the recording (the hands need a moment to get into place).

`meta` can also hold:

- `tempo: [{ beat: 32, bpm: 96 }, ...]`: tempo changes. Add `glide: true` to reach a tempo gradually.
- `loop: 64`: the song is a loop of that many beats. Beat 0 is then the first sample, whatever rings past
  the end comes back in at the start, and every effect runs round the loop, so the file repeats with no seam.
- `repeat: 2`: a looping song is written that many times in a row, so the seam can be heard (or
  `fz render <song> --repeat 2`). The saved tracks stay one loop long.

The physics guitar cannot play in a loop or over tempo changes yet.

## The physics guitar

Strings are numbered 0 (high E) to 5 (low E). Frets 0 (open) to 19. Standard tuning: E4 B3 G3 D3 A2 E2.

Track options: `strings: 'nylon' | 'steel'`, `pick: true` (a plectrum instead of fingers), `seed`,
`humanize` (ms of random timing, default 6), `gain`, `tail` (seconds after the last note),
`pan` (-1..1), `lookAhead` (seconds the left hand reads ahead).

### Two ways to write a guitar part

**1. Notes** (`track.notes`). Use this unless you need something it cannot say. Return a list of:

```js
{
  (b, s, f, r, v, d, tech, finger, palm);
}
```

| field    | meaning                                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `b`      | beat the note sounds on                                                                                                                                           |
| `s`, `f` | string and fret                                                                                                                                                   |
| `r`      | role: `'b'` bass (thumb), `'c'` inner voice, `'m'` melody. Sets how hard and where the string is plucked                                                          |
| `v`      | loudness, 1 = normal                                                                                                                                              |
| `d`      | length in beats; the hand stops the note there. Left out: it rings                                                                                                |
| `tech`   | `'harm'` natural harmonic, `'hammer'`, `'pull'`, `'slide'` (the held finger slides to `f`, no pluck), `'place'` (the left hand sets the fret, nothing is plucked) |
| `finger` | `'p' 'i' 'm' 'a'`: a specific right-hand finger                                                                                                                   |
| `palm`   | 0..1: palm muting set just before this note                                                                                                                       |

`songs/lib/guitar.js` has `build(bars, pattern)`, which turns chord grips plus a picking pattern plus a
melody into such a list (see `songs/last_one_online.js`), and `on(string, 'G4')` for note names.

**2. Driving the hands** (`track.play`). The song asks the player's hands for each action at a time:

```js
function play(player, t0) {
  // t0: seconds at which beat 0 falls
  player.at(t0 - 0.02, () => player.fret(1, 1));
  player.at(t0, () => player.pluck(1, { force: 0.8, nail: 0.5, from: 0.12, angle: 30 }));
  return t0 + 4; // when the piece ends, seconds
}
```

The player has `pluck`, `fret`, `hammer`, `pullOff`, `slide`, `drag`, `bend`, `mute`, `palm`, `strum`,
and for the body of the guitar `tap`, `rest`, `lift`, `glideTo` (see `songs/first_light.js` and
`songs/knock.js`). To get a pitch check for such a track, return `{ end, log }` with
`log: [{ t, s, f }]` for each plucked note (see `songs/empty_lobby.js`).

### The guitar's report, line by line

```
hands: 387 actions, jumps 0, faster than a person 0, grips out of reach 0
```

All three numbers must be 0. Anything else is a failure of the song (the render exits with an error).
Fix it in the song: give the hand time to travel (an earlier `'place'`, a rest, a nearer fingering,
an open string), do not look for a way around the check.

```
late actions: pluck 6 (median 95 ms, worst 99 ms), fret 13 (...)
```

The hands could not do something on time and did it as soon as they could. A few milliseconds is a
player's normal looseness. Tens of milliseconds means the passage is too fast or the fingering too far apart.

```
pitch: 307 notes, 1 off pitch (20.53s string 0 fret 7), largest deviation of the rest 9 cents
```

Each note's pitch, measured from the string's force on the bridge. "Off pitch" is more than 40 cents
from the written note. Usual causes: the fretting finger had not landed when the string was plucked,
or the note was cut off before it could be measured. Look at that time in the song.

```
string drops: 35 holes (sound gone 60+ ms before the string's next note), ...
```

Places where a string's sound was gone well before its next note. Some are the music (a written
stop); many in a legato passage mean the left hand is letting go early to reach something else.
`--verbose` lists each one with its cause.

```
cost: 0.37 s of computing per second of sound (faster than real time)
```

Must stay under 1 (see the rules).

## The sampled instrument

```js
cellos: { instrument: 'sampler', sound: 'cellos', notes: () => [{ b: 0, d: 4, m: 'A2', v: 1 }] }
```

- `b` beat, `d` length in beats, `m` pitch (a MIDI number or a name like `'F#3'`), `v` loudness (1 = normal).
- Track options: `gain` (dB), `pan`, `width` (stereo width of the recordings, default 0.3),
  `attack` (seconds to fade in), `release` (seconds to fade once let go, default 0.9), `tail`.
- `fz samples` lists the sounds, their recorded range, and whether they are on this machine.
  `fz samples fetch <sound> ...` downloads them. A render that needs a missing sound stops and names
  the command to run.
- Sounds marked `held` last as long as the note. Sounds marked `rings` (piano, harp, short bowed
  notes, drums) ring out as recorded; `d` only says when they are damped.
- Drums with one recording (`bass_drum`, `snare`, `taiko`, ...) take notes without `m`.
- Its report says how many recordings were used and how far the furthest note was re-pitched. More
  than 3 semitones is flagged: write within the recorded range.

That is the short form. The sampled instrument has five ways of writing notes (pitched notes, single
hits, a drum kit, an electric bass, a recorded pluck on a computed string) and more options (slides,
hammer-ons, joined notes, tone, an amplifier). They are all described at the top of
`instruments/sampled/index.js`, and `fz samples <sound>` lists what one sound takes.

Finding a new sample library, checking that its licence allows it, and adding it: follow
[skills/samples/SKILL.md](skills/samples/SKILL.md).

Limits to keep in mind: one recorded loudness per sound (`v` only turns the level up or down), no
legato between notes, no round-robin variation.

## The synth instrument

```js
box: { instrument: 'synth', sound: 'rpg.box', pan: -0.25, detune: -34, notes: () => [{ b: 0, d: 1, m: 'E5', v: 0.6 }] }
```

- `b` beat, `d` length in beats, `m` pitch, `v` loudness 0..1 (a MIDI velocity divided by 127; default 0.63).
- Track options: `gain` (dB), `pan`, `detune` (cents), `seed`, `tail`, plus the sound's own.
- `fz sounds` lists every sound. A sound is named `<family>.<sound>`; a family is one file in
  `instruments/synth/`, and the options of its sounds are described there:
  - `band`: a band and an orchestra (guitars, bass, pianos, strings, a soft kit, string sections)
  - `soft`: three plain sounds for slow loops
  - `rpg`: the small instrument sounds of early-2000s console role-playing games
  - `console`: a late-1990s console's start-up sounds (short stored samples re-pitched, pads of pure partials)
  - `trance`: electronic dance sounds (leads, filter bass, gated pad, drum machine, risers)
- Each family file exports `chain(trackNames, tracks)`: the mix those sounds are usually heard through.
  `export const mix = chain(Object.keys(tracks), tracks)` uses it; or write your own mix.
- `fz render file.mid --synth rpg --loop 90` plays a MIDI file straight onto one family: each track's
  name picks its sound and settings (`"box pan=-0.25 detune=-34"`).
- A note is computed until it has died away, however short it was written. Only sounds meant to stop
  dead (risers, sounds played backwards) end with their note.
- Its report gives the track's level and flags a silent track, notes below 30 Hz or above 10 kHz, and
  notes cut off while still sounding. The mix flags a track more than 12 dB louder than the middle one:
  the families' own levels differ a lot, so set faders.
- These sounds are not physics. Do not describe a synth sound as a model of an instrument. Some sounds
  shape a tone with vowel-like filters (`band.voice`, `console.eh`): that is a synthesizer tone, not
  speech, and nothing here generates a voice.

## Effects

`import { echo, room, hall, ... } from '../effects/index.js'`. Each effect is one file in `effects/`; its
settings are described at the top of that file.

| effect                               | what it does                                                             |
| ------------------------------------ | ------------------------------------------------------------------------ |
| `room`, `ambience`, `plate`, `hall`  | a space: a small room, a short ambience, a plate reverb, a large hall    |
| `echo`                               | one delay line fed back, each repeat darker                              |
| `chorus`                             | a slow stereo shimmer, as on a clean electric guitar                     |
| `breathe`, `ride`, `duck`, `fadeOut` | level over time: slow swells, drawn points, lowered during spans, a fade |
| `shapeLevel`, `shapeTone`            | loudness or brightness of the whole piece following a drawn curve        |
| `eq`                                 | high-pass, low-pass, shelves and bells                                   |
| `compress`, `limit`, `glue`          | a compressor, a limiter, and gentle saturation with a slow compressor    |
| `drive`, `softClip`                  | an amplifier's distortion; soft clipping of peaks                        |
| `monoBelow`, `wideLows`              | the bass made mono, or made wide                                         |
| `chip`                               | the track stored the way a 1990s console's sound chip stored a sound     |
| `tv`, `haze`, `wow`, `hiss`, `buzz`  | wear: an old television, worn tape in a long reverb, pitch drift, noise  |
| `slide`, `stutter`                   | a pitch slide or a repeated slice at one moment of a saved track         |
| `polish`, `master`                   | for the whole mix: tone, width and level in one step                     |

An effect goes on a track (`mix.effects.<track>`) or on the whole mix (`mix.master`). Effects never
change the saved tracks. `haze` with `slow` changes the length, so it belongs on the master only.

To try a mix change: edit `mix` in the song and run `fz mix <song>` (or `fz render`, which will take
every unchanged track from disk). `fz mix <song> --fader cellos=-9` tries a fader without editing.

## The song debugger

`fz debug <song>` renders the song (reusing saved tracks) and serves a page on
http://127.0.0.1:5395 with each track on its own lane and the notes it was given. It is for the
person you work with: they can solo a track, find the moment that sounds wrong, and tell you the
time and the track. Ask for reports in that form ("at 0:21 the cellos are too loud").

## The guitar lab

`fz lab` serves a 3D page on http://127.0.0.1:5398 where the physics guitar runs live in the browser
(after `npm install`, for three.js). The person you work with can play it by mouse or touch, move the
microphones, and play any guitar track from `songs/` while watching the hands. It runs the same guitar
code as a render, through the same hands. It is for looking and trying; songs are still rendered with
`fz render`.

## Rules of this repository

These come from the owner. They are not style preferences.

1. **Hands never teleport.** Every hand, arm and finger move is physically travelled. Songs reach the
   guitar through `Hands.player()` (`track.notes` or `track.play`), never by calling the engine's
   contacts (`Guitar.pluck`, `Guitar.fret`, ...) directly. The audit must read 0 jumps, 0 too fast,
   0 out of reach.
2. **Real time is required.** A physics instrument has to be able to play live: its cost must stay
   under 1 s of computing per second of sound. A slower, more exact simulation may be kept as a
   reference to compare against, never as the instrument.
3. **One saved track per instrument. A mix change never recomputes an instrument.** Effects and
   faders work on the saved tracks.
4. **Read the published research before building or changing instrument physics.** The guitar's
   README lists what it is built on. Numbers come from measurements, with the source named.
5. **Do not rebuild the physical drums.** They were built, rejected repeatedly and deleted on
   purpose. Percussion comes from the sampled instrument or the synth instrument.
6. **"No samples" is never a claim about the sampled instrument, and "physics" is a claim about the
   guitar only.** Never write docs, comments or messages that suggest the sampled sounds or the synth
   sounds are physics, or that this is the first physics instrument ever made. Other people have built physical models of guitars; the guitar's README
   lists them.
7. **The simulated guitar is left as computed.** No compression, clipping, EQ or added reverb on it
   by default. Effects are opt-in, per song.
8. **No voice generation**, and no AI music generation, in this repository.
9. **Never commit audio**: not rendered songs (`out/`), not recordings (`samples/`).
10. **Report plainly.** Say what you rendered, what the report measured, and what failed. Do not
    describe a render you did not run, do not round a failure into a success, do not pad. The owner
    is impatient with slow renders and with vague or inflated reports.

## When you change the code

- After changing anything under `instruments/physics/guitar/`, render a song before and after and
  compare the tracks: a cleanup must not change the sound. `fz validate` runs the guitar's 21 checks
  against published measurements (19 pass today; do not make it fewer).
- Run `npm run format` (prettier) before committing. `songs/` is left out of it on purpose: music
  tables read better laid out by hand.
- Songs that arrange someone else's music: check that the music is in the public domain (or
  licensed for this) before adding one, and say in its header where the notes came from.
