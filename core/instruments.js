// The instruments a song track can name, and which kind each one is.
//   physics: the sound is computed from a model of the instrument. No recordings are used.
//   sampled: the sound is made from recordings of real instruments (fetched by `fz samples fetch`).
//   synth:   the sound is computed from simple formulas (sine waves, noise, filters). Not a model of a real
//            instrument, and no recordings.
// Each instrument module exports prepare(track, { rate }) -> { inputs, seconds, score?, record() }.
// record() returns { stereo: [L, R], report }.
export const INSTRUMENTS = {
  guitar: { kind: 'physics', load: () => import('../instruments/physics/guitar/index.js') },
  sampler: { kind: 'sampled', load: () => import('../instruments/sampled/index.js') },
  synth: { kind: 'synth', load: () => import('../instruments/synth/index.js') },
};

export async function loadInstrument(name) {
  const entry = INSTRUMENTS[name];
  if (!entry) {
    throw new Error(`unknown instrument "${name}". Known: ${Object.keys(INSTRUMENTS).join(', ')}`);
  }
  return { ...(await entry.load()), kind: entry.kind };
}
