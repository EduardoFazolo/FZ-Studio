// Microphone: runs a track through a matched stereo pair of the Rust/WASM physical studio microphones
// (diffraction, headbasket resonances, EMA transducer, tube/JFET preamp, Jiles-Atherton transformer,
// and calibrated thermal/flicker self-noise).
//
// Useful on sampled or synth tracks (or for re-miking in the mix) without recomputing any instrument.
// Note: the physics guitar can also choose physical microphones directly via `track.mic` / `track.mics`,
// which places them inside the 3D guitar + room simulation instead of after it.
import {
  createMicFromEngine,
  getMicEngine,
  initMicEngine,
} from '../instruments/physics/microphones/wasm.js';

// Browser-safe lazy Node loader: avoids static `node:fs` imports so songs importing `effects/index.js`
// still load cleanly inside the browser AudioWorklet (`fz lab`).
if (typeof process !== 'undefined' && process.versions?.node && !getMicEngine()) {
  const { default: fs } = await import('node:fs');
  initMicEngine(fs.readFileSync(new URL('../instruments/physics/microphones/mics.wasm', import.meta.url)));
}

const P_REF = 20e-6;

/**
 *   model     'u87' | 'u47' | 'km184' | 'c414' | 'coles4038' | 'r121' | 'sm57' | 'ideal'
 *   pattern   polar pattern ('omni' | 'wide_cardioid' | 'cardioid' | 'supercardioid' | 'hypercardioid' | 'figure8')
 *             or null to use the microphone's own default (ignored for fixed-pattern mics)
 *   angle     degrees off-axis (0 = straight on, 90 = side, 180 = rear)
 *   distance  metres from the source for spherical-wave proximity effect (0 = off / far field)
 *   spl       dB SPL corresponding to digital full scale 1.0 (default 100 dB SPL = 2 Pa;
 *             raise to 118–128 dB SPL to drive U 47 tube / BV8 transformer harmonics harder)
 *   noise     include calibrated physical self-noise (default true)
 *   seed      random seed for the matched stereo pair's uncorrelated self-noise
 */
export function microphone({
  model = 'u87',
  pattern = null,
  angle = 0,
  distance = 0,
  spl = 100,
  noise = true,
  seed = 1,
} = {}) {
  return {
    name: 'microphone',
    params: { model, pattern, angle, distance, spl, noise, seed },
    apply(stereo, rate) {
      const engine = getMicEngine();
      if (!engine) throw new Error('microphone effect: mics.wasm engine is not initialized');
      const paPerFs = P_REF * 10 ** (spl / 20);
      const invPa = 1 / paPerFs;
      const cosPsi = Math.cos((angle * Math.PI) / 180);
      return stereo.map((ch, c) => {
        const mic = createMicFromEngine(engine, model, {
          rate,
          pattern: pattern ?? undefined,
          seed: seed * 131 + c + 1,
          incidence: cosPsi,
          distance,
          noise,
          slot: c,
        });
        const pa = new Float32Array(ch.length);
        for (let i = 0; i < ch.length; i++) pa[i] = ch[i] * paPerFs;
        const out = mic.process(pa);
        for (let i = 0; i < out.length; i++) out[i] *= invPa;
        return out;
      });
    },
  };
}
