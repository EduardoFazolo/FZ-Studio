# The physics guitar

A classical guitar where nothing is recorded. The sound is computed from a model of the strings, the
frets, the player's hands, the wooden top, the air inside the body, a room and its microphones.

It is one model of one guitar. It is not the first physical model of a guitar (see "Related work")
and it has not been compared with real guitars by listening.

## What is modelled

| Part                          | How                                                                                                                                                        | Numbers come from                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Six strings (nylon, or steel) | Stiff, lossy string on a grid, two directions of motion, tension rises when the string stretches                                                           | Woodhouse 2004, table I (measured tension, mass, stiffness, losses)    |
| Frets                         | Rigid one-sided obstacles; a pressed string is hinged on the fret and held sideways by friction                                                            | geometry of a classical neck                                           |
| Fingers on the strings        | Left hand: a soft damped pad behind the fret. Right hand: a fingertip loads the string, then lets go in 0.3-1.2 ms                                         | Chadefaux et al. 2013 (finger stiffness)                               |
| The hands                     | Both hands, each fingertip and the heel of the right hand have a position at every moment and move along smooth paths within human limits (`src/hands.js`) | minimum-jerk reaching, Flash & Hogan 1985                              |
| Soundboard                    | 180 vibration modes (up to 7 kHz) of a braced spruce plate, solved from geometry and wood constants by `tools/body_modes.py`                               | Bécache, Chaigne, Derveaux, Joly 2005 (spruce constants)               |
| Air in the body               | The soundhole's air plug and the box's air resonances, coupled to the top through the cavity pressure                                                      | Christensen & Vistisen 1980                                            |
| Radiation                     | 87 patches of the top plus the soundhole, each with its own delay and distance to each microphone                                                          | Rayleigh integral                                                      |
| Taps and rubbing on the top   | A piece of the hand meeting the wood is a collision solved in the kernel; skin sliding over the wood makes the rubbing noise                               | contact times from Dahl, Wagner 2006; rubbing noise from Le Bot et al. |
| Room                          | 5 x 2.8 x 4 m treated room, image-source reflections with per-band wall and air absorption                                                                 | Allen & Berkley 1979, De Sena 2015, published absorption tables        |
| Microphones                   | Omni to figure-8, proximity effect, the self-noise of a small condenser                                                                                    | a small-diaphragm condenser's data sheet                               |

Things that are not put in by hand and come out of the model: sympathetic strings, fret buzz when a
string is plucked too hard, natural harmonics, hammer-ons and pull-offs, finger noise at chord
changes, the fast-then-slow decay of a note, notes near a body resonance going slightly out of
tune, the boom of a microphone at the soundhole.

Nothing is done to the sound after the microphones: no EQ, no compression, no added reverb. Level:
1.0 in a track file is 2 Pa at the microphone.

## How it is checked

`fz validate` (about two minutes) runs 21 checks against published measurements and textbook
physics. Today **19 pass and 2 fail**.

Passing, for example:

- Open strings within 0.15 cent; frets 1 and 5 up to 2.4 cents sharp, as string stiffness predicts.
- Overtones of the stiff G string go sharp as theory says (+41.6 cents at the 20th; theory +41.8).
- Each overtone rings about as long as Woodhouse measured on real nylon strings.
- 0.2 N on the bridge gives 67 / 79 / 53 dB at 2 m (air resonance / top resonance / the dip between).
  Christensen & Vistisen measured about 70 / 81 / 55 dB.
- Body resonances at 94 Hz and 181 Hz with Q 29 and 28: inside the range of real classical guitars.
- Room reverberation 0.25-0.31 s: inside the studio standard (EBU Tech 3276).
- In the two test pieces no hand or finger jumps or moves faster than a person.
- All 64 notes of the test piece sound at the written pitch (largest deviation 5 cents).
- One second of sound takes 0.36 s to compute on the laptop it was developed on.

Failing:

- **How easily the bridge moves.** The peak near 182 Hz is -6.7 dB re 1 m/s/N; Woodhouse measured
  about -14 dB near 200 Hz. The top's main resonance is about 7 dB too lively.
- **Wolf notes.** Because of that, notes beside the resonance are pulled further off pitch than on a
  real guitar: F3 by -26 cents and F#3 by +30 cents between the two directions of string motion,
  where a real guitar shows about 10 at its worst note.

Every `fz render` also checks the performance itself (hands audit, pitch of every note, strings
that drop out) and prints it.

## Where it is still not a real guitar

- Back and sides are rigid; only the top and the air move.
- The top's main resonance is too lively (the two failing checks above).
- The wood constants were scaled (15% stiffer spruce) to place the resonances between notes, as a
  luthier would voice a top. That is a choice, not a measurement.
- Radiation is a simple blend (all-round at low frequency, forward at high frequency), not a full
  solution of sound bending around the body. For room reflections the guitar is one point source.
- No lengthwise string waves except the rubbing of a sliding finger; no twisting waves. Finger and
  nail are a force that ramps up and lets go, not a full stick-slip model.
- No fret squeak on bends, no rim knocks (sides and back do not move), no hand slapping the strings.
- Some notes in fast or awkward passages are measured more than 40 cents off pitch (for example 16
  of 269 in `songs/through_the_fire_gate.js`). The render report lists them.
- No listening test against recordings of real guitars has been done.

## Related work

Physical models of guitars are an active research field. This model borrows its numbers from the
first two groups below.

- Derveaux, Chaigne, Joly, Bécache (ENSTA/INRIA; JASA 2003): a full 3D guitar, strings + top + air.
- Woodhouse (Cambridge; Acta Acustica 2004, euphonics.org chapter 5): measured strings and bridge response.
- Bilbao, Russo, Webb, Ducceschi, "Real-Time Guitar Synthesis" (DAFx 2024): strings with frets and fingers in real time.
- Ducceschi, Russo, Webb, "65 Classical Guitars" (DAFx 2026): nonlinear strings with bodies fitted to measured guitars.
- The NESS project, Edinburgh (Bilbao, Torin): string / fret / finger collisions.
- Brauchler, Ziegler, Eberhard (Stuttgart): finite-element guitar body with air.
- Modartt's classical guitar for Pianoteq: a commercial modelled guitar.

Sources used for numbers:

- Woodhouse, "Plucked guitar transients" (Acta Acustica 2004): https://euphonics.org/wp-content/uploads/2022/03/Guitar_II.pdf
- Christensen & Vistisen (JASA 1980): https://backend.orbit.dtu.dk/ws/files/3580072/Vitsten.pdf
- Bécache et al., "Numerical simulation of a guitar" (2005): https://perso.ensta-paris.fr/~becache/guitare_CS.pdf
- Bilbao & Torin (DAFx-14): https://www.dafx14.fau.de/papers/dafx14_stefan_bilbao_numerical_simulation_of_s.pdf
- Chadefaux et al. 2013: https://www.lam.jussieu.fr/Membres/LeCarrou/Articles/A6_Chadefaux_HarpPluckingModeling.pdf
- EBU Tech 3276: https://tech.ebu.ch/files/live/sites/tech/files/shared/tech/tech3276.pdf
- Euphonics, sections 4.2.2 and 5.3: https://euphonics.org

Validation worth doing next: compare the computed body with Mores' 65 measured guitars
(https://zenodo.org/records/4604577) and the radiation with the TU Berlin directivity database
(https://arxiv.org/abs/2307.02110).

## Files

```
index.js            what the rest of FZ-Studio imports
record.js           records one performance in the room and measures it (the render report)
perform.js          written notes -> requests to the player's hands
from_score.js       string and fret for notes that come from a MIDI / MusicXML file
src/engine.js       the instrument: strings, frets, contacts, body, microphones' direct sound
src/hands.js        the player: where each hand and finger is, and when each action can really happen
src/studio.js       the room, the microphones, the desk
kernel/kernel.rs    the per-sample physics, Rust compiled to WebAssembly (kernel/build.sh)
kernel/kernel.wasm  the built kernel (committed)
data/body.json      the soundboard and air modes (committed)
tools/body_modes.py computes data/body.json (Python with numpy and scipy)
tools/validate.mjs  the 21 checks
lab/                the guitar lab: a 3D page where the guitar is played live (fz lab)
```

`tools/body_modes.py` gives the same mode frequencies and losses on every run, but the sign of a mode
shape is arbitrary and can come out flipped from one run to the next. A shape and its negative are
the same vibration, so the committed `body.json` is kept rather than regenerated.

## Using it directly

```js
import { prepareGuitar } from './record.js';

const track = prepareGuitar({ bpm: 90, notes: () => [{ b: 0, s: 4, f: 0, r: 'b' }] }, { rate: 48000 });
const { stereo, report } = track.record(); // stereo: [Float32Array, Float32Array]
```

Songs never call `Guitar.pluck` or `Guitar.fret` themselves. They ask `Hands.player()`, and the
hands decide when each contact can really happen (see AGENTS.md at the top of the repository).
