// "Garden of Wonders — Greatness & Discovery": an original cozy dark-fantasy piece for FZ-Studio.
// Built to lock to the 39.4 s 7-place adventure (96 BPM -> 2 bars = 5.0 s per place):
//   piano       sampled: continuous, hypnotic cascading arpeggio (warm nostalgic forward motion)
//   harp        sampled: luminous sweeping arpeggios & sparkling high discovery echoes
//   cellos      sampled: rich, cozy harmonic warmth & counter-motion
//   double_bass sampled: noble low foundation for cathedral-scale greatness
//   violins     sampled: soaring, heart-lifting melody peaking as the owl wakes (33.5-35.2 s)
//   shimmer     synth (console.bellpad): quiet nostalgic Yamaha-style halo underneath
import { room, hall, echo, polish, fadeOut } from '../effects/index.js';

export const meta = { title: 'Garden of Wonders — Greatness & Discovery', bpm: 96 };

// 16 bars at 96 BPM = 64 beats = 40.0 s (every 2 bars = 5.0 s, matching each place cut)
// Key: D minor / D Dorian with sweeping major-7th & add9 lifts (cozy, mysterious, awe-inspiring)
const PROGRESSION = [
  // 0.0 s (bars 0-1): Rain Garden — cozy, mysterious invitation
  { bass: 'D2', cello: ['D3', 'A3'],  arp: ['D3', 'A3', 'E4', 'F4', 'A4', 'E4', 'F4', 'A3'],  harp: ['D4', 'A4', 'E5', 'F5'] },
  { bass: 'Bb1', cello: ['Bb2', 'F3'], arp: ['Bb2', 'F3', 'C4', 'D4', 'F4', 'C4', 'D4', 'F3'], harp: ['Bb3', 'F4', 'C5', 'D5'] },

  // 5.0 s (bars 2-3): Violet Abbey — lantern warmth, cathedral depth
  { bass: 'F2', cello: ['F3', 'C4'],  arp: ['F3', 'C4', 'G4', 'A4', 'C5', 'G4', 'A4', 'C4'],  harp: ['F4', 'C5', 'G5', 'A5'] },
  { bass: 'C2', cello: ['C3', 'G3'],  arp: ['C3', 'G3', 'D4', 'E4', 'G4', 'D4', 'E4', 'G3'],  harp: ['C4', 'G4', 'D5', 'E5'] },

  // 10.0 s (bars 4-5): Forest Asylum — ancient wonder, deeper mystery
  { bass: 'G2', cello: ['G3', 'D4'],  arp: ['G3', 'D4', 'A4', 'Bb4', 'D5', 'A4', 'Bb4', 'D4'], harp: ['G4', 'D5', 'A5', 'Bb5'] },
  { bass: 'A1', cello: ['A2', 'E3'],  arp: ['A2', 'E3', 'C4', 'E4', 'G4', 'E4', 'C4', 'E3'],  harp: ['A3', 'E4', 'C5', 'G5'] },

  // 15.0 s (bars 6-7): Stag Lake — FIRST GREATNESS SWELL (soaring majesty)
  { bass: 'Bb1', cello: ['Bb2', 'F3'], arp: ['Bb2', 'F3', 'C4', 'D4', 'A4', 'F4', 'D4', 'C4'], harp: ['Bb3', 'F4', 'C5', 'D5', 'A5'] },
  { bass: 'C2', cello: ['C3', 'G3'],  arp: ['C3', 'G3', 'D4', 'E4', 'G4', 'E4', 'D4', 'G3'],  harp: ['C4', 'G4', 'D5', 'E5', 'G5'] },

  // 20.0 s (bars 8-9): Luna Moth Aurora — luminous discovery, floating skyward
  { bass: 'D2', cello: ['D3', 'A3'],  arp: ['D3', 'A3', 'E4', 'F4', 'C5', 'A4', 'F4', 'E4'],  harp: ['D4', 'A4', 'E5', 'F5', 'C6'] },
  { bass: 'F2', cello: ['F3', 'C4'],  arp: ['F3', 'C4', 'G4', 'A4', 'E5', 'C5', 'A4', 'G4'],  harp: ['F4', 'C5', 'G5', 'A5', 'E6'] },

  // 25.0 s (bars 10-11): Midnight Garden Snail-House — cozy hearth warmth, tender wonder
  { bass: 'G2', cello: ['G3', 'D4'],  arp: ['G3', 'D4', 'A4', 'Bb4', 'F4', 'D4', 'A3', 'D4'],  harp: ['G4', 'D5', 'A5', 'F5'] },
  { bass: 'Bb1', cello: ['Bb2', 'F3'], arp: ['Bb2', 'F3', 'C4', 'D4', 'F4', 'A4', 'F4', 'C4'], harp: ['Bb3', 'F4', 'C5', 'A5'] },

  // 30.0 s (bars 12-13): Owl-House on Snowy Lake — CLIMAX (33.5 s: owl's eyes open!)
  { bass: 'C2', cello: ['C3', 'G3'],  arp: ['C3', 'G3', 'D4', 'E4', 'G4', 'B4', 'G4', 'D4'],  harp: ['C4', 'G4', 'D5', 'E5', 'G5'] },
  { bass: 'Bb1', cello: ['Bb2', 'F3'], arp: ['Bb2', 'F3', 'C4', 'D4', 'A4', 'D5', 'A4', 'F4'], harp: ['Bb3', 'F4', 'C5', 'D5', 'A5', 'D6'] },

  // 35.0 s (bars 14-15): Owl fully awake, lingering in glowing cathedral awe to 39.4 s
  { bass: 'D2', cello: ['D3', 'A3'],  arp: ['D3', 'A3', 'E4', 'F#4', 'A4', 'E5', 'A4', 'F#4'], harp: ['D4', 'A4', 'E5', 'F#5', 'A5'] },
  { bass: 'D2', cello: ['D3', 'A3'],  arp: ['D3', 'A3', 'E4', 'A4'],                            harp: ['D4', 'A4', 'E5', 'A5'] },
];

// Continuous, hypnotic 8th-note cascading piano arpeggio (gentle dynamic wave per bar)
function pianoNotes() {
  const out = [];
  PROGRESSION.forEach((ch, bar) => {
    const b0 = bar * 4;
    const energy = bar < 2 ? 0.68 : bar < 6 ? 0.78 : bar < 12 ? 0.88 : bar < 15 ? 0.94 : 0.72;
    ch.arp.forEach((m, k) => {
      const b = b0 + k * 0.5;
      const isLast = bar === 15;
      const d = isLast ? 4.5 - k * 0.5 : k === 0 ? 2.2 : 1.35;
      // gentle metric pulse: beat 1 and the crest (step 4) bloom slightly
      const shape = k === 0 ? 1.05 : k === 4 ? 1.08 : 0.86 + (k % 2) * 0.06;
      out.push({ b, d, m, v: Math.min(1, energy * shape) });
    });
  });
  return out;
}

// Sweeping fantasy harp: rolled discovery arpeggio on chord changes + sparkling high echoes
function harpNotes() {
  const out = [];
  PROGRESSION.forEach((ch, bar) => {
    const b0 = bar * 4;
    const isGrand = bar >= 6 && bar <= 14;
    // luminous rolled sweep at the start of every bar (staggered 0.12 beats apart)
    const sweepLvl = bar < 2 ? 0.55 : isGrand ? 0.88 : 0.72;
    ch.harp.forEach((m, k) => {
      out.push({ b: b0 + k * 0.14, d: 3.4, m, v: sweepLvl * (0.9 + k * 0.04) });
    });
    // gentle twinkling answer on beat 2.5 & 3.5 (except final ring-out bar)
    if (bar >= 2 && bar < 15) {
      const top = ch.harp[ch.harp.length - 1];
      const mid = ch.harp[Math.max(0, ch.harp.length - 2)];
      out.push({ b: b0 + 2.5, d: 1.8, m: mid, v: sweepLvl * 0.68 });
      out.push({ b: b0 + 3.5, d: 1.8, m: top, v: sweepLvl * 0.74 });
    }
  });
  return out;
}

// Warm cello section: rich fifths holding the cozy heart of the harmony
function celloNotes() {
  const out = [];
  PROGRESSION.forEach((ch, bar) => {
    const b0 = bar * 4;
    const d = bar === 15 ? 5.2 : 3.92;
    const v = bar < 2 ? 0.48 : bar < 6 ? 0.66 : bar < 12 ? 0.80 : bar < 15 ? 0.88 : 0.62;
    ch.cello.forEach((m, k) => {
      out.push({ b: b0, d, m, v: v * (k === 0 ? 1 : 0.82) });
    });
  });
  return out;
}

// Double bass: enters at bar 2 (Violet Abbey) for cathedral-scale depth and greatness
function doubleBassNotes() {
  const out = [];
  PROGRESSION.forEach((ch, bar) => {
    if (bar < 2) return;
    const d = bar === 15 ? 5.2 : 3.9;
    const v = bar < 6 ? 0.68 : bar < 12 ? 0.84 : bar < 15 ? 0.92 : 0.65;
    out.push({ b: bar * 4, d, m: ch.bass, v });
  });
  return out;
}

// Soaring violin section: quiet shimmer at bar 4, then inspirational, sweeping dark-fantasy melody
function violinNotes() {
  const mel = [
    // Bars 4-5 (Forest Asylum): soft mysterious arrival
    [16, 3.8, 'A4', 0.50],
    [20, 2.0, 'G4', 0.54], [22, 1.9, 'A4', 0.60],

    // Bars 6-7 (Stag Lake): FIRST GREATNESS SWELL!
    [24, 2.5, 'D5', 0.76], [26.5, 1.4, 'C5', 0.72],
    [28, 2.0, 'E5', 0.82], [30, 1.9, 'G5', 0.86],

    // Bars 8-9 (Luna Moth Aurora): luminous skyward discovery
    [32, 2.5, 'F5', 0.84], [34.5, 1.4, 'E5', 0.78],
    [36, 2.5, 'A5', 0.90], [38.5, 1.4, 'G5', 0.82],

    // Bars 10-11 (Midnight Snail-House): tender, cozy descent
    [40, 2.5, 'F5', 0.76], [42.5, 1.4, 'D5', 0.72],
    [44, 2.0, 'C5', 0.74], [46, 1.9, 'D5', 0.78],

    // Bars 12-13 (Owl-House Snowy Lake -> 33.5 s waking eyes!): CLIMAX SWELL
    [48, 2.0, 'E5', 0.86], [50, 1.9, 'G5', 0.90],
    [52, 2.0, 'A5', 0.96], [54, 1.9, 'G5', 0.92], // 54 beats = 33.75 s (owl eyes opening!)

    // Bars 14-15 (35.0 s owl fully awake!): radiant Picardy-third Dadd9 resolution
    [56, 4.0, 'F#5', 0.90],
    [60, 5.0, 'A5', 0.72],
  ];
  // Warm harmony voice underneath during the soaring sections (bars 6..15)
  const harm = [
    [24, 3.9, 'F4', 0.54],
    [28, 3.9, 'G4', 0.58],
    [32, 3.9, 'A4', 0.60],
    [36, 3.9, 'C5', 0.64],
    [40, 3.9, 'Bb4', 0.54],
    [44, 3.9, 'F4', 0.54],
    [48, 3.9, 'G4', 0.62],
    [52, 3.9, 'D5', 0.68],
    [56, 4.0, 'A4', 0.64],
    [60, 5.0, 'D5', 0.52],
  ];
  return [
    ...mel.map(([b, d, m, v]) => ({ b, d, m, v })),
    ...harm.map(([b, d, m, v]) => ({ b, d, m, v })),
  ];
}

// Quiet nostalgic Yamaha-style shimmer pad underneath (keeps cozy retro-fantasy halo)
function shimmerNotes() {
  const out = [];
  PROGRESSION.forEach((ch, bar) => {
    const b0 = bar * 4;
    const d = bar === 15 ? 5.2 : 3.9;
    const notes = [ch.arp[1], ch.arp[2], ch.arp[3]];
    const v = (bar < 6 ? 0.34 : bar < 15 ? 0.44 : 0.32) / Math.sqrt(notes.length);
    notes.forEach((m) => out.push({ b: b0, d, m, v }));
  });
  return out;
}

export const tracks = {
  piano: {
    instrument: 'sampler',
    sound: 'piano',
    release: 1.4,
    pan: -0.14,
    notes: pianoNotes,
  },
  harp: {
    instrument: 'sampler',
    sound: 'harp',
    release: 1.6,
    pan: 0.24,
    notes: harpNotes,
  },
  cellos: {
    instrument: 'sampler',
    sound: 'cellos',
    attack: 0.45,
    release: 1.4,
    pan: -0.22,
    notes: celloNotes,
  },
  double_bass: {
    instrument: 'sampler',
    sound: 'double_bass',
    attack: 0.35,
    release: 1.1,
    notes: doubleBassNotes,
  },
  violins: {
    instrument: 'sampler',
    sound: 'violins',
    attack: 0.42,
    release: 1.5,
    pan: 0.16,
    notes: violinNotes,
  },
  shimmer: {
    instrument: 'synth',
    sound: 'console.bellpad',
    detune: -5,
    tail: 4,
    notes: shimmerNotes,
  },
};

export const mix = {
  faders: {
    piano: -3.5,
    harp: -2.0,
    cellos: -5.0,
    double_bass: -6.5,
    violins: -0.5,
    shimmer: -16.5,
  },
  effects: {
    piano: [room({ depth: 0.55 })],
    harp: [room({ depth: 0.65 }), echo({ ms: 312, feedback: 0.28, wet: -12 })],
    cellos: [room({ depth: 0.72 })],
    double_bass: [room({ depth: 0.45 })],
    violins: [room({ depth: 0.80 })],
  },
  master: [
    hall({ seconds: 3.4, wet: 0.40 }),
    polish({ tone: -6.0 }),
    fadeOut({ length: 2.8 }),
  ],
};

export const sections = [
  { beat: 0,  name: 'Rain Garden — cozy invitation' },
  { beat: 8,  name: 'Violet Abbey — bass enters' },
  { beat: 16, name: 'Forest Asylum — violins shimmer' },
  { beat: 24, name: 'Stag Lake — first greatness swell' },
  { beat: 32, name: 'Luna Moth Aurora — luminous discovery' },
  { beat: 40, name: 'Midnight Snail-House — cozy hearth warmth' },
  { beat: 48, name: 'Owl-House Snowy Lake — waking climax' },
  { beat: 56, name: 'Radiant Dadd9 resolution' },
];
