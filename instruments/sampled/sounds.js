// The sounds of the sampled instrument. Every one is made from recordings of real players.
//
// All of them come from one bank: VSCO 2 Community Edition by Versilian Studios, released under CC0 1.0
// (public domain). The recordings are not part of this repository: `fz samples fetch` downloads them.
//
// A sound is one way of playing one instrument at one loudness: { folder, files, rings?, about }.
//   folder, files  which recordings of the bank it uses
//   rings          true for struck, plucked and short notes: the note rings out as it was recorded.
//                  Otherwise the sound is sustained: it is held for as long as the note lasts.
export const BANK = {
  id: 'vsco2',
  name: 'VSCO 2 Community Edition (Versilian Studios)',
  licence: 'CC0 1.0 (public domain)',
  home: 'https://github.com/sgossner/VSCO-2-CE',
  files: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/',
};

export const SOUNDS = {
  // string sections, bowed and held, with the players' own gentle vibrato (soft layer)
  violins: { folder: 'Strings/Violin Section/susVib', files: /^.*_v1\.wav$/, about: 'violin section, held' },
  violas: { folder: 'Strings/Viola Section/susvib', files: /^.*_v1_1\.wav$/, about: 'viola section, held' },
  cellos: {
    folder: 'Strings/Cello Section/susvib',
    files: /^susvib_.*_v1_1\.wav$/,
    about: 'cello section, held',
  },
  // the sections bowing tremolo: the bow shaking on the string, steady in pitch (soft layer)
  violins_tremolo: {
    folder: 'Strings/Violin Section/Trem',
    files: /^VlnEns_Trem_.*_v1\.wav$/,
    about: 'violin section, tremolo',
  },
  violas_tremolo: {
    folder: 'Strings/Viola Section/trem',
    files: /^.*_v1.*\.wav$/,
    about: 'viola section, tremolo',
  },
  cellos_tremolo: {
    folder: 'Strings/Cello Section/trem',
    files: /^trem_.*_v1_1\.wav$/,
    about: 'cello section, tremolo',
  },
  // the sections playing spiccato (the bow bounced: short driving notes). _2 is the other bow stroke of each
  // note: played together with the first it is a second desk of players, not a copy.
  violins_spiccato: {
    folder: 'Strings/Violin Section/Spic',
    files: /^VlnEns_Spic_.*_v2_rr1\.wav$/,
    rings: true,
    about: 'violin section, short bounced notes',
  },
  violins_spiccato_2: {
    folder: 'Strings/Violin Section/Spic',
    files: /^VlnEns_Spic_.*_v2_rr2\.wav$/,
    rings: true,
    about: 'violin section, short notes, the other bow stroke',
  },
  violas_spiccato: {
    folder: 'Strings/Viola Section/spic',
    files: /^Violas_spic_.*_v2_rr1\.wav$/,
    rings: true,
    about: 'viola section, short bounced notes',
  },
  violas_spiccato_2: {
    folder: 'Strings/Viola Section/spic',
    files: /^Violas_spic_.*_v2_rr2\.wav$/,
    rings: true,
    about: 'viola section, short notes, the other bow stroke',
  },
  cellos_spiccato: {
    folder: 'Strings/Cello Section/spic',
    files: /^spic_.*_v2_RR1\.wav$/,
    rings: true,
    about: 'cello section, short bounced notes',
  },
  cellos_spiccato_2: {
    folder: 'Strings/Cello Section/spic',
    files: /^spic_.*_v2_RR2\.wav$/,
    rings: true,
    about: 'cello section, short notes, the other bow stroke',
  },

  // solo strings
  solo_violin: {
    folder: 'Strings/Solo Violin/Arco Vib',
    files: /^.*_[A-G]#?[3-6]_p\.wav$/,
    about: 'one violin, soft, with vibrato',
  },
  solo_violin_strong: {
    folder: 'Strings/Solo Violin/Arco Vib',
    files: /^.*_[A-G]#?[3-6]_f\.wav$/,
    about: 'one violin bowed strongly',
  },
  double_bass: {
    folder: 'Strings/Solo Contrabass/SusNV',
    files: /^.*_v1_rr1\.wav$/,
    about: 'double bass, held, no vibrato',
  },
  double_bass_strong: {
    folder: 'Strings/Solo Contrabass/SusNV',
    files: /^.*_v3_rr1\.wav$/,
    about: 'double bass bowed harder: fuller, a little brighter',
  },
  double_bass_spiccato: {
    folder: 'Strings/Solo Contrabass/Spic',
    files: /^.*_v1_rr1\.wav$/,
    rings: true,
    about: 'double bass, short bounced notes',
  },
  double_bass_spiccato_2: {
    folder: 'Strings/Solo Contrabass/Spic',
    files: /^.*_v1_rr2\.wav$/,
    rings: true,
    about: 'double bass, short notes, the other bow stroke',
  },
  harp: { folder: 'Strings/Harp', files: /^KSHarp_.*\.wav$/, rings: true, about: 'harp' },

  // woodwinds, held, no vibrato
  flute: { folder: 'Woodwinds/Flute/susNV', files: /^.*_v1_1\.wav$/, about: 'flute, no vibrato' },
  clarinet: {
    folder: 'Woodwinds/Clarinet/susLong',
    files: /^.*_v2_rr1_sum\.wav$/,
    about: 'clarinet, a soft round tone',
  },
  bassoon: { folder: 'Woodwinds/Bassoon/sus', files: /^.*_v1_1\.wav$/, about: 'bassoon' },

  // brass
  horn: { folder: 'Brass/F Horn/sus', files: /^.*_v1_1\.wav$/, about: 'French horn, held, soft' },
  horn_strong: {
    folder: 'Brass/F Horn/sus',
    files: /^.*_v3_1\.wav$/,
    about: 'French horn, held, strong (recorded up to C4)',
  },
  horn_staccato: {
    folder: 'Brass/F Horn/stac',
    files: /^.*_v2_rr1\.wav$/,
    rings: true,
    about: 'French horn, short notes',
  },
  horn_staccato_strong: {
    folder: 'Brass/F Horn/stac',
    files: /^.*_v3_rr1\.wav$/,
    rings: true,
    about: 'French horn, short notes, loudest layer',
  },
  trumpet: { folder: 'Brass/Trumpet/sus', files: /^.*_v3_rr1\.wav$/, about: 'trumpet, held, strong' },
  trombone: { folder: 'Brass/Tenor Trombone/sus', files: /^.*_v2_1\.wav$/, about: 'tenor trombone, held' },
  trombone_strong: {
    folder: 'Brass/Tenor Trombone/sus',
    files: /^.*_v3_1\.wav$/,
    about: 'tenor trombone, held, loudest layer',
  },
  tuba: { folder: 'Brass/Tuba/sus', files: /^.*_v2_rr1_Mid\.wav$/, about: 'tuba, held' },

  // keys
  piano: {
    folder: 'Keys/Upright Piano',
    files: /^Player_dyn1_rr1_\d+\.wav$/,
    rings: true,
    about: 'upright piano, softest layer',
  },
  piano_medium: {
    folder: 'Keys/Upright Piano',
    files: /^Player_dyn2_rr1_\d+\.wav$/,
    rings: true,
    about: 'upright piano, the next layer up',
  },
  organ: { folder: 'Keys/Organ/Quiet', files: /^NT5_Man3Quiet_.*\.wav$/, about: 'pipe organ, a quiet stop' },

  // percussion. The timpani are five drums, each re-pitched from its own tuning. The others have one
  // recording: leave the note's pitch out and it plays as recorded.
  timpani: {
    folder: 'Percussion/Timpani',
    files: /^Timpani\d_Hit_v3_rr1_Sum\.wav$/,
    rings: true,
    about: 'timpani, struck',
  },
  timpani_roll: {
    folder: 'Percussion/Timpani/Rolls',
    files: /^Timpani\d_Roll_v[45]_rr1_Sum\.wav$/,
    about: 'timpani, rolled (held)',
  },
  bass_drum: {
    folder: 'VSCO 1 Percussion/drums/bass',
    files: /^bdrum_ff_1\.wav$/,
    rings: true,
    about: 'concert bass drum',
  },
  taiko: {
    folder: 'VSCO 1 Percussion/drums/other/ethnic/giant/mallet',
    files: /^EthnicLargeMallet_hit_ff_1\.wav$/,
    rings: true,
    about: 'giant drum hit with mallets',
  },
  taiko_sticks: {
    folder: 'VSCO 1 Percussion/drums/other/ethnic/giant/sticks',
    files: /^EthnicLargeSticks_hit_fff_1\.wav$/,
    rings: true,
    about: 'giant drum hit with sticks',
  },
  tenor_drum: {
    folder: 'VSCO 1 Percussion/drums/tenor/tenor_lower',
    files: /^tenor_ff_1\.wav$/,
    rings: true,
    about: 'low marching tenor drum',
  },
  snare: {
    folder: 'VSCO 1 Percussion/drums/snare/drum3_marching',
    files: /^snare3_f_1\.wav$/,
    rings: true,
    about: 'marching snare',
  },
  crash_cymbals: {
    folder: 'VSCO 1 Percussion/varMetal/Cymbals/clash',
    files: /^crash_hit_mp_loose\.wav$/,
    rings: true,
    about: 'a pair of crash cymbals',
  },
  cymbal_swell: {
    folder: 'VSCO 1 Percussion/varMetal/Cymbals/susp',
    files: /^susp_hit_softmall_roll2_cresc\.wav$/,
    rings: true,
    about: 'suspended cymbal rolled with soft mallets, swelling (its peak 3.7 s after it starts)',
  },
};
