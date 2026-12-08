// The sounds of the sampled instrument. Every one is made from recordings of real players.
//
// The recordings come from libraries published by other people. None is part of this repository:
// `fz samples fetch` downloads each from its publisher's own site into samples/<library id>/.

// A library: who publishes it, under which licence, and where that is written.
//   licencePage  the publisher's own page that states the licence
//   checked      the day that page was read
//   files        the address its recordings are downloaded from, one file at a time
//   noteOf       how a file name says which note was played: (file name) -> MIDI number, or null when the
//                name does not say. Used when the exact pitch of each recording is measured (measure.js).
// Only libraries in the public domain (CC0) are listed here. skills/samples/SKILL.md says how to check one.
const SEMITONE = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const midiOf = (letter, octave) => 12 * (+octave + 1) + SEMITONE[letter];

export const LIBRARIES = {
  vsco2: {
    name: 'VSCO 2 Community Edition (Versilian Studios)',
    licence: 'CC0 1.0 (public domain)',
    licencePage: 'https://github.com/sgossner/VSCO-2-CE/blob/master/LICENSE',
    checked: '2026-12-08',
    home: 'https://github.com/sgossner/VSCO-2-CE',
    files: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/',
    noteOf(name) {
      // the upright piano is numbered from A0, a whole tone apart; the organ from C2, a minor third apart
      const piano = name.match(/Player_dyn\d_rr\d_(\d{3})/);
      if (piano) return Math.min(108, 21 + 2 * +piano[1]);
      const organ = name.match(/Quiet_(\d+)_/);
      if (organ) return 36 + +organ[1] - (name.includes('Man3') ? 122 : 64);
      const note = name.match(/_([A-G]#?)(-?\d)_/);
      return note ? midiOf(note[1], note[2]) : null;
    },
  },
  vcsl: {
    name: 'Versilian Community Sample Library (Versilian Studios)',
    licence: 'CC0 1.0 (public domain)',
    licencePage: 'https://github.com/sgossner/VCSL/blob/master/LICENSE',
    checked: '2026-12-08',
    home: 'https://github.com/sgossner/VCSL',
    files: 'https://raw.githubusercontent.com/sgossner/VCSL/master/',
  },
  virtuosity_drums: {
    name: 'Virtuosity Drums (Versilian Studios and Karoryfer Samples)',
    licence: 'CC0 1.0 (public domain)',
    licencePage: 'https://github.com/sfzinstruments/virtuosity_drums/blob/master/LICENSE',
    checked: '2026-12-08',
    home: 'https://github.com/sfzinstruments/virtuosity_drums',
    files: 'https://raw.githubusercontent.com/sfzinstruments/virtuosity_drums/master/',
  },
  freepats_finger_bass: {
    name: 'FreePats Bass Guitar YR, finger sounds (Andrea Biasior)',
    licence: 'CC0 1.0 (public domain)',
    licencePage: 'https://freepats.zenvoid.org/ElectricGuitar/clean-electric-bass.html',
    checked: '2026-12-08',
    home: 'https://github.com/freepats/electric-bass-YR',
    files: 'https://raw.githubusercontent.com/freepats/electric-bass-YR/main/',
    // one file per note name, from E1 up to D#2
    noteOf(name) {
      const note = name.match(/^([A-G]#?)\.flac$/);
      return note ? midiOf(note[1], SEMITONE[note[1]] >= 4 ? 1 : 2) : null;
    },
  },
  freepats_jazz_guitar: {
    name: 'FreePats FSBS Electric Guitar Clean #2 (Jazz)',
    licence: 'CC0 1.0 (public domain)',
    licencePage: 'https://freepats.zenvoid.org/ElectricGuitar/clean-electric-guitar.html',
    checked: '2026-12-08',
    home: 'https://github.com/freepats/electric-guitar-FSBS-jazz',
    files: 'https://raw.githubusercontent.com/freepats/electric-guitar-FSBS-jazz/main/',
    noteOf(name) {
      const note = name.match(/^([A-G]#?)(\d)_s\d/);
      return note ? midiOf(note[1], note[2]) : null;
    },
  },
};

// A sound is one way of playing one instrument: { library, folder, files, rings?, play?, about }.
//   library        which library its recordings come from
//   folder, files  which recordings of the library it uses (the folder, and a pattern for the file names)
//   rings          true for struck, plucked and short notes: the note rings out as it was recorded.
//                  Otherwise the sound is sustained: it is held for as long as the note lasts.
//   play           how its notes are written (see index.js). Left out: notes with a pitch, each played from
//                  the nearest recording. 'hits': each note names one recording. 'kit': a drum kit.
//                  'bass': the finger bass. 'pluck': a recorded pluck that starts a computed string.
export const SOUNDS = {
  // string sections, bowed and held, with the players' own gentle vibrato (soft layer)
  violins: {
    library: 'vsco2',
    folder: 'Strings/Violin Section/susVib',
    files: /^.*_v1\.wav$/,
    about: 'violin section, held',
  },
  violas: {
    library: 'vsco2',
    folder: 'Strings/Viola Section/susvib',
    files: /^.*_v1_1\.wav$/,
    about: 'viola section, held',
  },
  cellos: {
    library: 'vsco2',
    folder: 'Strings/Cello Section/susvib',
    files: /^susvib_.*_v1_1\.wav$/,
    about: 'cello section, held',
  },
  // the sections bowing tremolo: the bow shaking on the string, steady in pitch (soft layer)
  violins_tremolo: {
    library: 'vsco2',
    folder: 'Strings/Violin Section/Trem',
    files: /^VlnEns_Trem_.*_v1\.wav$/,
    about: 'violin section, tremolo',
  },
  violas_tremolo: {
    library: 'vsco2',
    folder: 'Strings/Viola Section/trem',
    files: /^.*_v1.*\.wav$/,
    about: 'viola section, tremolo',
  },
  cellos_tremolo: {
    library: 'vsco2',
    folder: 'Strings/Cello Section/trem',
    files: /^trem_.*_v1_1\.wav$/,
    about: 'cello section, tremolo',
  },
  // the sections playing spiccato (the bow bounced: short driving notes). _2 is the other bow stroke of each
  // note: played together with the first it is a second desk of players, not a copy.
  violins_spiccato: {
    library: 'vsco2',
    folder: 'Strings/Violin Section/Spic',
    files: /^VlnEns_Spic_.*_v2_rr1\.wav$/,
    rings: true,
    about: 'violin section, short bounced notes',
  },
  violins_spiccato_2: {
    library: 'vsco2',
    folder: 'Strings/Violin Section/Spic',
    files: /^VlnEns_Spic_.*_v2_rr2\.wav$/,
    rings: true,
    about: 'violin section, short notes, the other bow stroke',
  },
  violas_spiccato: {
    library: 'vsco2',
    folder: 'Strings/Viola Section/spic',
    files: /^Violas_spic_.*_v2_rr1\.wav$/,
    rings: true,
    about: 'viola section, short bounced notes',
  },
  violas_spiccato_2: {
    library: 'vsco2',
    folder: 'Strings/Viola Section/spic',
    files: /^Violas_spic_.*_v2_rr2\.wav$/,
    rings: true,
    about: 'viola section, short notes, the other bow stroke',
  },
  cellos_spiccato: {
    library: 'vsco2',
    folder: 'Strings/Cello Section/spic',
    files: /^spic_.*_v2_RR1\.wav$/,
    rings: true,
    about: 'cello section, short bounced notes',
  },
  cellos_spiccato_2: {
    library: 'vsco2',
    folder: 'Strings/Cello Section/spic',
    files: /^spic_.*_v2_RR2\.wav$/,
    rings: true,
    about: 'cello section, short notes, the other bow stroke',
  },

  // solo strings
  solo_violin: {
    library: 'vsco2',
    folder: 'Strings/Solo Violin/Arco Vib',
    files: /^.*_[A-G]#?[3-6]_p\.wav$/,
    about: 'one violin, soft, with vibrato',
  },
  solo_violin_strong: {
    library: 'vsco2',
    folder: 'Strings/Solo Violin/Arco Vib',
    files: /^.*_[A-G]#?[3-6]_f\.wav$/,
    about: 'one violin bowed strongly',
  },
  double_bass: {
    library: 'vsco2',
    folder: 'Strings/Solo Contrabass/SusNV',
    files: /^.*_v1_rr1\.wav$/,
    about: 'double bass, held, no vibrato',
  },
  double_bass_strong: {
    library: 'vsco2',
    folder: 'Strings/Solo Contrabass/SusNV',
    files: /^.*_v3_rr1\.wav$/,
    about: 'double bass bowed harder: fuller, a little brighter',
  },
  double_bass_spiccato: {
    library: 'vsco2',
    folder: 'Strings/Solo Contrabass/Spic',
    files: /^.*_v1_rr1\.wav$/,
    rings: true,
    about: 'double bass, short bounced notes',
  },
  double_bass_spiccato_2: {
    library: 'vsco2',
    folder: 'Strings/Solo Contrabass/Spic',
    files: /^.*_v1_rr2\.wav$/,
    rings: true,
    about: 'double bass, short notes, the other bow stroke',
  },
  harp: { library: 'vsco2', folder: 'Strings/Harp', files: /^KSHarp_.*\.wav$/, rings: true, about: 'harp' },

  // woodwinds, held, no vibrato
  flute: {
    library: 'vsco2',
    folder: 'Woodwinds/Flute/susNV',
    files: /^.*_v1_1\.wav$/,
    about: 'flute, no vibrato',
  },
  clarinet: {
    library: 'vsco2',
    folder: 'Woodwinds/Clarinet/susLong',
    files: /^.*_v2_rr1_sum\.wav$/,
    about: 'clarinet, a soft round tone',
  },
  bassoon: { library: 'vsco2', folder: 'Woodwinds/Bassoon/sus', files: /^.*_v1_1\.wav$/, about: 'bassoon' },

  // brass
  horn: {
    library: 'vsco2',
    folder: 'Brass/F Horn/sus',
    files: /^.*_v1_1\.wav$/,
    about: 'French horn, held, soft',
  },
  horn_strong: {
    library: 'vsco2',
    folder: 'Brass/F Horn/sus',
    files: /^.*_v3_1\.wav$/,
    about: 'French horn, held, strong (recorded up to C4)',
  },
  horn_staccato: {
    library: 'vsco2',
    folder: 'Brass/F Horn/stac',
    files: /^.*_v2_rr1\.wav$/,
    rings: true,
    about: 'French horn, short notes',
  },
  horn_staccato_strong: {
    library: 'vsco2',
    folder: 'Brass/F Horn/stac',
    files: /^.*_v3_rr1\.wav$/,
    rings: true,
    about: 'French horn, short notes, loudest layer',
  },
  trumpet: {
    library: 'vsco2',
    folder: 'Brass/Trumpet/sus',
    files: /^.*_v3_rr1\.wav$/,
    about: 'trumpet, held, strong',
  },
  trombone: {
    library: 'vsco2',
    folder: 'Brass/Tenor Trombone/sus',
    files: /^.*_v2_1\.wav$/,
    about: 'tenor trombone, held',
  },
  trombone_strong: {
    library: 'vsco2',
    folder: 'Brass/Tenor Trombone/sus',
    files: /^.*_v3_1\.wav$/,
    about: 'tenor trombone, held, loudest layer',
  },
  tuba: { library: 'vsco2', folder: 'Brass/Tuba/sus', files: /^.*_v2_rr1_Mid\.wav$/, about: 'tuba, held' },

  // keys
  piano: {
    library: 'vsco2',
    folder: 'Keys/Upright Piano',
    files: /^Player_dyn1_rr1_\d+\.wav$/,
    rings: true,
    about: 'upright piano, softest layer',
  },
  piano_medium: {
    library: 'vsco2',
    folder: 'Keys/Upright Piano',
    files: /^Player_dyn2_rr1_\d+\.wav$/,
    rings: true,
    about: 'upright piano, the next layer up',
  },
  organ: {
    library: 'vsco2',
    folder: 'Keys/Organ/Quiet',
    files: /^NT5_Man3Quiet_.*\.wav$/,
    about: 'pipe organ, a quiet stop',
  },

  // percussion. The timpani are five drums, each re-pitched from its own tuning. The others have one
  // recording: leave the note's pitch out and it plays as recorded.
  timpani: {
    library: 'vsco2',
    folder: 'Percussion/Timpani',
    files: /^Timpani\d_Hit_v3_rr1_Sum\.wav$/,
    rings: true,
    about: 'timpani, struck',
  },
  timpani_roll: {
    library: 'vsco2',
    folder: 'Percussion/Timpani/Rolls',
    files: /^Timpani\d_Roll_v[45]_rr1_Sum\.wav$/,
    about: 'timpani, rolled (held)',
  },
  bass_drum: {
    library: 'vsco2',
    folder: 'VSCO 1 Percussion/drums/bass',
    files: /^bdrum_ff_1\.wav$/,
    rings: true,
    about: 'concert bass drum',
  },
  taiko: {
    library: 'vsco2',
    folder: 'VSCO 1 Percussion/drums/other/ethnic/giant/mallet',
    files: /^EthnicLargeMallet_hit_ff_1\.wav$/,
    rings: true,
    about: 'giant drum hit with mallets',
  },
  taiko_sticks: {
    library: 'vsco2',
    folder: 'VSCO 1 Percussion/drums/other/ethnic/giant/sticks',
    files: /^EthnicLargeSticks_hit_fff_1\.wav$/,
    rings: true,
    about: 'giant drum hit with sticks',
  },
  tenor_drum: {
    library: 'vsco2',
    folder: 'VSCO 1 Percussion/drums/tenor/tenor_lower',
    files: /^tenor_ff_1\.wav$/,
    rings: true,
    about: 'low marching tenor drum',
  },
  snare: {
    library: 'vsco2',
    folder: 'VSCO 1 Percussion/drums/snare/drum3_marching',
    files: /^snare3_f_1\.wav$/,
    rings: true,
    about: 'marching snare',
  },
  crash_cymbals: {
    library: 'vsco2',
    folder: 'VSCO 1 Percussion/varMetal/Cymbals/clash',
    files: /^crash_hit_mp_loose\.wav$/,
    rings: true,
    about: 'a pair of crash cymbals',
  },
  cymbal_swell: {
    library: 'vsco2',
    folder: 'VSCO 1 Percussion/varMetal/Cymbals/susp',
    files: /^susp_hit_softmall_roll2_cresc\.wav$/,
    rings: true,
    about: 'suspended cymbal rolled with soft mallets, swelling (its peak 3.7 s after it starts)',
  },

  // an electric guitar through an amplifier, a clean jazz tone: every note plucked at normal strength (the
  // first of four takes), and the softer layer, which is recorded up to D5 only
  jazz_guitar: {
    library: 'freepats_jazz_guitar',
    folder: 'samples/bridge',
    files: /^[A-G]#?\d_s\d_01\.flac$/,
    rings: true,
    about: 'electric guitar through an amplifier, clean jazz tone',
  },
  jazz_guitar_soft: {
    library: 'freepats_jazz_guitar',
    folder: 'samples/bridge',
    files: /^[A-G]#?\d_s\d_soft_01\.flac$/,
    rings: true,
    about: 'the same guitar plucked softly (recorded up to D5)',
  },

  // an electric bass played with the fingers, twelve recordings from E1 to D#2
  finger_bass: {
    library: 'freepats_finger_bass',
    folder: 'samples/finger',
    files: /\.flac$/,
    play: 'bass',
    rings: true,
    about: 'electric bass played with the fingers; above D#2 it is re-pitched',
  },
  // Both a recording and a formula: the first 60 ms of each note is the finger's pluck, taken from seven of
  // the bass recordings; the string that rings after it is computed.
  finger_bass_string: {
    library: 'freepats_finger_bass',
    folder: 'samples/finger',
    files: /^(G|G#|B|C|C#|D|D#)\.flac$/,
    play: 'pluck',
    rings: true,
    about:
      'a recorded finger pluck (the first 60 ms) starting a computed string: part recording, part formula',
  },

  // a drum kit played with sticks, every stroke recorded by three microphones at once: one close to the
  // drum, one overhead, one out in the room
  drum_kit: {
    library: 'virtuosity_drums',
    folder: /^Samples\/(kickmic\/kick|snaremic\/snare|mid\/(ride|crash|ltom|htom|hh)|(oh|room)\/[a-z]+)$/,
    files: /\.flac$/,
    play: 'kit',
    rings: true,
    about:
      'drum kit: kick, snare, hh (hi-hat), ride, crash, ltom, htom; close, overhead and room microphones',
  },

  // single hits, each recording played as it is. A note names the recording it wants: { b, hit: '<name>' }.
  // `fz samples <sound>` lists the names.
  anvil: {
    library: 'vcsl',
    folder: 'Idiophones/Struck Idiophones/Anvil',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'anvil, three places struck at three strengths',
  },
  brake_drum: {
    library: 'vcsl',
    folder: 'Idiophones/Struck Idiophones/Brake Drum',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'two brake drums (metal): hammered, hit with yarn mallets, hung, bowed',
  },
  claps: {
    library: 'vcsl',
    folder: 'Idiophones/Struck Idiophones/Claps',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'hand claps: a group (Clap_rr1-6) and one person (SoloClap_vl1-4)',
  },
  clash_cymbals: {
    library: 'vcsl',
    folder: 'Idiophones/Struck Idiophones/Clash Cymbals 2',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'a pair of cymbals clashed, from medium soft to very loud',
  },
  gong: {
    library: 'vcsl',
    folder: 'Idiophones/Struck Idiophones/Gong 1',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'gong: hits from soft to very loud, and a scrape',
  },
  slit_drum: {
    library: 'vcsl',
    folder: 'Idiophones/Struck Idiophones/Slit Drum',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'wooden slit drum, a high and a low tongue',
  },
  woodblock: {
    library: 'vcsl',
    folder: 'Idiophones/Struck Idiophones/Woodblock',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'woodblock clicks',
  },
  bass_drum_2: {
    library: 'vcsl',
    folder: 'Membranophones/Struck Membranophones/Bass Drum 2',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'another concert bass drum: hits from pp to ff, rolls, swells, rubs',
  },
  frame_drum: {
    library: 'vcsl',
    folder: 'Membranophones/Struck Membranophones/Frame Drum',
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'two frame drums (HDrumL large, HDrumS small): open hits, muted hits, hand',
  },
  concert_tom: {
    library: 'vcsl',
    folder: /^Membranophones\/Struck Membranophones\/Tom 1(\/(Mallet|Stick))?$/,
    files: /\.wav$/,
    play: 'hits',
    rings: true,
    about: 'concert tom: mallet and stick hits, rolls, rim hits',
  },
};
