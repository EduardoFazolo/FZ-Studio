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

The 57 built-in sounds come from five libraries, all released under CC0 1.0 (public domain):

| Library (its id)                                   | What it gives                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| VSCO 2 Community Edition (`vsco2`)                 | 42 sounds: strings, winds, brass, keys, harp, orchestral drums     |
| Versilian Community Sample Library (`vcsl`)        | 10 sounds of single hits: anvil, gong, claps, woodblock, drums     |
| Virtuosity Drums (`virtuosity_drums`)              | `drum_kit`: a kit recorded by close, overhead and room microphones |
| FreePats Bass Guitar YR (`freepats_finger_bass`)   | `finger_bass`, and the plucks of `finger_bass_string`              |
| FreePats FSBS jazz guitar (`freepats_jazz_guitar`) | `jazz_guitar`, `jazz_guitar_soft`                                  |

Recordings are never stored in this repository; each is downloaded from its publisher's own site
into `samples/<library id>/`.

```sh
fz samples                       # every sound: how it is played, its range, its library, whether it is here
fz samples drum_kit              # one sound: its library and licence, and its notes, hits or pieces
fz samples fetch cellos flute    # download those sounds
fz samples fetch                 # everything: 1954 files, about 1.4 GB
```

Then, in a song:

```js
cellos: { instrument: 'sampler', sound: 'cellos', notes: () => [{ b: 0, d: 4, m: 'A2' }] }
```

Before writing notes for a sound, read its row in `fz samples`:

- **How it is played.** `held` and `rings` sounds take notes with a pitch. `hits` sounds take notes that
  name one recording (`{ b, hit: 'gong_fff' }`). The `kit` takes a piece and a hit
  (`{ b, piece: 'snare', hit: 'rimshot', v: 0.8 }`). The notes and options of each are listed at the
  top of `instruments/sampled/index.js`.
- **Range.** Notes between two recordings are re-pitched from the nearest one. The render report
  flags any note re-pitched by more than 3 semitones: stay inside the recorded range.
- **`held` or `rings`.** A held sound lasts as long as the note. A sound that rings (piano, harp,
  short bowed notes, drums) plays out as recorded; the note's length only says when it is damped.

Limits: every pitched sound has one recorded loudness, and no alternating takes (the drum kit has both:
how hard a note is played picks the recording, and repeated notes take turns). Notes can be joined only
by the options `skipStart`, `hammer` and `slide`, which start a note past its recorded beginning.

One sound is not only recordings: `finger_bass_string` uses a recorded finger pluck to start a computed
string. Say so when you use it: it is part recording, part formula.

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
- files that can be downloaded one by one from the publisher's own site, as WAV or FLAC. A library
  published only as an archive (zip, 7z, tar) cannot be fetched: nothing here unpacks archives. Look
  for the publisher's own repository of single files instead (FreePats keeps one per instrument at
  github.com/freepats).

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
   date you read it. It goes in the library's entry in `LIBRARIES` in `instruments/sampled/sounds.js`.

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

The five built-in rows are wired into the code. The others are not, and stay out until the owner decides.

## 4. Rules that always hold

- **Never commit audio.** Not recordings, not rendered songs. `samples/` and `out/` are ignored by git.
- **Never copy a library's files to another host.** Download only from the publisher's own site.
- **Never call a sampled sound physics.** It plays recordings, and the docs say so.
- **Never use a recording of a copyrighted performance** (a song, a film, a game) as a sample.

## 5. Add a sound or a library to the sampled instrument

Tell the owner which of the two you are doing before you start.

**A new sound from a library that is already there:**

1. List its recordings in `instruments/sampled/pitch.json`, under the library's id: the path of each
   file inside the library, with `null` as its pitch for now.
2. Add an entry to `SOUNDS` in `instruments/sampled/sounds.js`:
   `{ library, folder, files, rings?, play?, about }`. `folder` is the folder inside the library,
   `files` a pattern matching the file names to use, `rings: true` for struck, plucked and short
   notes. `play: 'hits'` for single hits that a note names one by one; leave `play` out for notes
   with a pitch.
3. Run `fz samples fetch <sound>`.
4. For a sound with pitches, run `fz samples measure <sound>`. It measures the exact pitch of every
   recording and writes it to `pitch.json` as a MIDI number with its cents (`56.58` is 42 cents below
   A3). The file name is trusted for which note it is, never for the cents: two recordings a few
   cents apart beat against each other when played together. A sound of single hits keeps `null`.
5. Render a short song that plays every recording once, and read the report.

**A new library** also needs, first:

- an entry in `LIBRARIES` in `instruments/sampled/sounds.js`: its name, licence, the page that states
  the licence, the date you read it, its home page, the address its files are downloaded from, and
  `noteOf`, which says how a file name gives the note played (`fz samples measure` needs it);
- its recordings as single WAV or FLAC files at that address (see 2).

Nothing else changes: the downloader, the listing and the players read `LIBRARIES`, `SOUNDS` and
`pitch.json`.

## 6. Report plainly

When you add or propose a library, say: where it is published, the licence and the page that states
it, how many recordings and how many megabytes, the range covered, and what you did not check.
