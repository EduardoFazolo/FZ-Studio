---
name: samples
description: Use when a song needs a recorded sound: choosing and fetching one of the built-in sounds, or finding a new sample library on the internet, checking that its licence allows it, and adding it to the sampled instrument.
---

# Samples

How to work with the recordings the sampled instrument plays. Written for an AI agent; a person can
follow it the same way.

Words used here: a **recording** is one audio file of one note. A **sound** is one way of playing one
instrument (for example `cellos`, `flute`, `harp`), made of several recordings. A **library** is a
collection of sounds published by one source.

## 1. Use what is already there

All 42 built-in sounds come from one library: VSCO 2 Community Edition by Versilian Studios, released
under CC0 1.0 (public domain). Recordings are never stored in this repository; they are downloaded
from the library's own repository.

```sh
fz samples                       # every sound, its recorded range, and whether it is on this machine
fz samples fetch cellos flute    # download those sounds into samples/
fz samples fetch                 # everything: 441 files, 736 MB
```

Then, in a song:

```js
cellos: { instrument: 'sampler', sound: 'cellos', notes: () => [{ b: 0, d: 4, m: 'A2' }] }
```

Before writing notes for a sound, read its row in `fz samples`:

- **Range.** Notes between two recordings are re-pitched from the nearest one. The render report
  flags any note re-pitched by more than 3 semitones: stay inside the recorded range.
- **`held` or `rings`.** A held sound lasts as long as the note. A sound that rings (piano, harp,
  short bowed notes, drums) plays out as recorded; the note's length only says when it is damped.

Limits of every sound today: one recorded loudness, no joined notes, no alternating takes.

## 2. Find a new library

Look in places that publish recordings with a stated licence:

| Place                                          | What to know                                                                                                                                                |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Versilian Studios (VSCO 2 CE, VCSL, on GitHub) | CC0. VCSL is a large mixed collection: keyboards, percussion, plucked and wind instruments                                                                  |
| FreePats (freepats.zenvoid.org)                | The licence differs per instrument, from CC0 to GPL. Read each instrument's own page                                                                        |
| Freesound (freesound.org)                      | The licence differs per file. Use the CC0 licence filter in the search                                                                                      |
| University of Iowa Musical Instrument Samples  | Single notes of orchestral instruments. Free to use by the university's own statement; it is not a named licence, so quote that statement when recording it |
| Philharmonia Orchestra sound samples           | Free to use in music; the samples themselves may not be passed on. Opt-in only (see 3)                                                                      |

Search terms that work: the instrument name plus `CC0`, `public domain`, `SFZ` (an open text format
that lists which file plays which note, so a library published as SFZ is easy to read).

A library is worth adding only if it has, for one instrument:

- single notes, one per file, with nothing else playing;
- a note at least every 3 or 4 semitones across the instrument's range;
- no reverb or effects already added (the song adds its own);
- files that can be downloaded one by one from the publisher's own site (WAV or FLAC).

## 3. Check the licence

Do this before downloading anything. The answer decides whether the library can be used at all.

1. **Find the licence text on the publisher's own page or repository.** A forum post, a video
   description, a reseller's page or a "free download" label is not a licence.
2. **Read it and sort the library into one of three groups.**

| Group             | Licences                                                                                                             | What to do                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Built-in          | CC0, public domain dedication                                                                                        | May become a built-in sound                                               |
| Opt-in, with care | CC BY (the music must credit the source), GPL with an exception for music, "free to use, do not pass the samples on" | Never built in. Ask the owner first; show the terms to whoever fetches it |
| Not usable        | No licence stated, "royalty-free" or "free" with no named terms, non-commercial only, the publisher's site is gone   | Do not use, do not add                                                    |

3. **Three questions the licence must answer with yes:**
   - May the music made with it be published and sold?
   - May this tool download the files from the publisher's own site?
   - Is that true with no payment, account or sign-up?
4. **Write down what you found**: the licence name, the address of the page that states it, and the
   date you read it. It goes next to the library in `instruments/sampled/sounds.js`.

If any of this is unclear, the library is in the "not usable" group until the owner decides. Do not
guess a licence, and do not describe one from memory: open the page and read it.

Checked on 2026-12-08:

| Library                               | Licence                                     | Group      |
| ------------------------------------- | ------------------------------------------- | ---------- |
| VSCO 2 Community Edition              | CC0 1.0                                     | built-in   |
| VCSL (Versilian)                      | CC0 1.0                                     | built-in   |
| Virtuosity Drums (Versilian)          | CC0 1.0                                     | built-in   |
| FreePats finger bass                  | CC0 1.0                                     | built-in   |
| FreePats jazz electric guitar         | CC0 1.0                                     | built-in   |
| FreePats steel-string acoustic guitar | GPL 3 with an exception for music           | opt-in     |
| Philharmonia Orchestra samples        | free in music; samples may not be passed on | opt-in     |
| Sonatina Symphonic Orchestra          | CC Sampling Plus 1.0 (a retired licence)    | not usable |

Only the first row is wired into the code today.

## 4. Rules that always hold

- **Never commit audio.** Not recordings, not rendered songs. `samples/` and `out/` are ignored by git.
- **Never copy a library's files to another host.** Download only from the publisher's own site.
- **Never call a sampled sound physics.** It plays recordings, and the docs say so.
- **Never use a recording of a copyrighted performance** (a song, a film, a game) as a sample.

## 5. Add a library to the sampled instrument

The code reads one library today (`BANK` in `instruments/sampled/sounds.js`). Adding a sound from
the same library is a small edit; adding a second library needs the code changes listed below.
Tell the owner which of the two you are doing before you start.

**A new sound from VSCO 2:**

1. Add an entry to `SOUNDS` in `instruments/sampled/sounds.js`: `{ folder, files, rings?, about }`.
   `folder` is the folder inside the library, `files` a pattern matching the file names to use,
   `rings: true` for struck, plucked and short notes.
2. Add the exact pitch of each recording to `instruments/sampled/pitch.json`, as a MIDI number with
   its cents (`56.58` is 42 cents below A3). Measure it from the recording; do not trust the file
   name. Two recordings a few cents apart beat against each other when played together.
3. Run `fz samples fetch <sound>`, then render a short song that plays every recording once, and
   read the report.

**A second library** also needs:

- a description of the library beside `BANK` (name, licence, the page stating it, the date checked,
  the address the files are downloaded from), and each sound naming its library;
- `recordingsOf` in `bank.js` and `fetchSounds` in `fetch.js` to use the sound's own library
  instead of the single `BANK`;
- FLAC reading, if the library is not published as WAV (`core/wav.js` reads WAV only);
- the library's licence shown by `fz samples` and when fetching.

## 6. Report plainly

When you add or propose a library, say: where it is published, the licence and the page that states
it, how many recordings and how many megabytes, the range covered, and what you did not check.
