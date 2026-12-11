// Browser- and Node-compatible WASM wrapper for the Rust physical studio microphone engine.
// Has zero Node-only imports so it runs identically in Node, Web Workers (irworker.js),
// and AudioWorklet threads (worklet.js).

export const MIC_MODELS = {
  ideal: {
    id: 0,
    name: 'Ideal Reference',
    kind: 'reference',
    defaultPattern: 'cardioid',
    fixedPattern: false,
    selfNoiseDba: 13.0,
    summary: 'Flat point capsule matching FZ-Studio default studio.js mic',
  },
  u87: {
    id: 1,
    name: 'Neumann U 87 Ai',
    kind: 'condenser (LDC FET)',
    defaultPattern: 'cardioid',
    fixedPattern: false,
    selfNoiseDba: 12.0,
    summary: 'K87 dual-diaphragm (27 mm, 6 µm, 60 V), RC de-emphasis, JFET + output transformer',
  },
  u47: {
    id: 2,
    name: 'Neumann U 47',
    kind: 'condenser (LDC tube)',
    defaultPattern: 'cardioid',
    fixedPattern: false,
    selfNoiseDba: 10.0,
    summary: 'K47/M7 capsule, 58 mm cylindrical headbasket, VF14 triode + BV8 6.5:1 transformer',
  },
  km184: {
    id: 3,
    name: 'Neumann KM 184',
    kind: 'condenser (SDC FET)',
    defaultPattern: 'cardioid',
    fixedPattern: true,
    selfNoiseDba: 13.0,
    summary: '16 mm small diaphragm (5 µm), wide off-axis HF, transformerless FET stage',
  },
  c414: {
    id: 4,
    name: 'AKG C414 XLS',
    kind: 'condenser (LDC FET)',
    defaultPattern: 'cardioid',
    fixedPattern: false,
    selfNoiseDba: 6.0,
    summary: '1" edge-terminated CK12-heritage capsule, flattest LDC response, 6 dB-A noise',
  },
  coles4038: {
    id: 5,
    name: 'Coles 4038 (BBC PGS)',
    kind: 'ribbon (figure-8)',
    defaultPattern: 'figure8',
    fixedPattern: true,
    selfNoiseDba: 16.5,
    summary: '0.6 µm corrugated Al foil, BBC Monograph No. 4 perforated baffle, toroidal step-up',
  },
  r121: {
    id: 6,
    name: 'Royer R-121',
    kind: 'ribbon (figure-8)',
    defaultPattern: 'figure8',
    fixedPattern: true,
    selfNoiseDba: 15.5,
    summary: '2.5 µm offset Al ribbon, Neodymium magnet, 135 dB SPL headroom, toroidal step-up',
  },
  sm57: {
    id: 7,
    name: 'Shure SM57 (Unidyne III)',
    kind: 'dynamic (moving-coil)',
    defaultPattern: 'cardioid',
    fixedPattern: true,
    selfNoiseDba: 18.0,
    summary: 'Unidyne III moving coil, rear labyrinth, ~5.6 kHz front Helmholtz resonator, transformer',
  },
};

export const POLAR_PATTERNS = {
  omni: { id: 0, alpha: 1.0 },
  wide_cardioid: { id: 1, alpha: 0.7 },
  cardioid: { id: 2, alpha: 0.5 },
  supercardioid: { id: 3, alpha: 0.37 },
  hypercardioid: { id: 4, alpha: 0.25 },
  figure8: { id: 5, alpha: 0.0 },
};

export function resolveModel(model) {
  if (!model) return MIC_MODELS.ideal;
  if (typeof model === 'number') {
    const found = Object.values(MIC_MODELS).find((m) => m.id === model);
    if (!found) throw new Error(`unknown microphone model id: ${model}`);
    return found;
  }
  const key = String(model)
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (key in MIC_MODELS) return MIC_MODELS[key];
  const aliases = {
    neumannu87: 'u87',
    u87ai: 'u87',
    neumannu47: 'u47',
    neumannkm184: 'km184',
    akgc414: 'c414',
    c414xls: 'c414',
    4038: 'coles4038',
    bbc4038: 'coles4038',
    royerr121: 'r121',
    shuresm57: 'sm57',
  };
  if (key in aliases) return MIC_MODELS[aliases[key]];
  throw new Error(`unknown microphone model "${model}". Known: ${Object.keys(MIC_MODELS).join(', ')}`);
}

export function resolvePatternId(pattern) {
  if (pattern === undefined || pattern === null) return 255; // use model default
  if (typeof pattern === 'number') {
    if (pattern >= 0.85) return 0; // omni
    if (pattern >= 0.6) return 1; // wide_cardioid
    if (pattern >= 0.43) return 2; // cardioid
    if (pattern >= 0.31) return 3; // supercardioid
    if (pattern >= 0.12) return 4; // hypercardioid
    return 5; // figure8
  }
  const key = String(pattern)
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (key in POLAR_PATTERNS) return POLAR_PATTERNS[key].id;
  if (key === 'fig8' || key === 'bidirectional' || key === 'bi') return 5;
  throw new Error(`unknown polar pattern "${pattern}". Known: ${Object.keys(POLAR_PATTERNS).join(', ')}`);
}

export function patternAlpha(pattern) {
  if (typeof pattern === 'number') return Math.max(0, Math.min(1, pattern));
  const id = resolvePatternId(pattern);
  const found = Object.values(POLAR_PATTERNS).find((p) => p.id === id);
  return found ? found.alpha : 0.5;
}

let sharedEngine = null;

/** Initialize the Rust WASM microphone engine from raw ArrayBuffer / Uint8Array bytes. */
export function initMicEngine(wasmBytes) {
  const mod = new WebAssembly.Module(wasmBytes);
  const inst = new WebAssembly.Instance(mod, {});
  const ex = inst.exports;
  const cap = ex.mic_io_cap();
  const engine = {
    exports: ex,
    memory: ex.memory,
    cap,
    directView: () => new Float32Array(ex.memory.buffer, ex.mic_buf_direct_ptr(), cap),
    roomView: () => new Float32Array(ex.memory.buffer, ex.mic_buf_room_ptr(), cap),
    outView: () => new Float32Array(ex.memory.buffer, ex.mic_buf_out_ptr(), cap),
    nextSlot: 0,
  };
  sharedEngine = engine;
  return engine;
}

export function getMicEngine() {
  return sharedEngine;
}

/**
 * Analytical frequency-dependent directivity D(freq, cosPsi) computed in Rust.
 * Falls back to ideal first-order polar pattern if WASM is not yet initialized in this worker.
 */
export function micDirectivity(model, freq, cosPsi, pattern) {
  const engine = sharedEngine;
  if (!engine) {
    const a = patternAlpha(pattern ?? resolveModel(model).defaultPattern);
    return a + (1 - a) * cosPsi;
  }
  const m = resolveModel(model);
  const patId = m.fixedPattern ? 255 : resolvePatternId(pattern);
  return engine.exports.mic_directivity(m.id, freq, cosPsi, patId);
}

/** Default polar alpha (`a` in `a + (1 - a) cos ψ`) for a microphone model. */
export function micDefaultAlpha(model) {
  const m = resolveModel(model);
  if (sharedEngine) return sharedEngine.exports.mic_default_alpha(m.id);
  return patternAlpha(m.defaultPattern);
}

/** Instantiate a stateful Rust/WASM physical microphone processor using an initialized engine. */
export function createMicFromEngine(
  engine,
  model,
  {
    rate = 48000,
    pattern = undefined,
    seed = 1,
    incidence = 1.0,
    distance = 0.0,
    noise = true,
    slot = undefined,
  } = {},
) {
  const m = resolveModel(model);
  const patId = m.fixedPattern ? 255 : resolvePatternId(pattern);
  const s = slot ?? engine.nextSlot++ % 16;
  const ok = engine.exports.mic_init(s, m.id, patId, rate, seed >>> 0);
  if (!ok) throw new Error(`mic_init failed for slot ${s}, model ${m.name}`);
  engine.exports.mic_set_incidence(s, incidence);
  engine.exports.mic_set_noise(s, noise ? 1 : 0);
  if (distance > 0) engine.exports.mic_set_proximity(s, distance, incidence);

  return {
    model: m,
    slot: s,
    rate,
    reset() {
      engine.exports.mic_reset(s);
    },
    setIncidence(cosPsi) {
      engine.exports.mic_set_incidence(s, cosPsi);
    },
    setNoise(enabled) {
      engine.exports.mic_set_noise(s, enabled ? 1 : 0);
    },
    setProximity(distM, cosPsi = 1.0) {
      engine.exports.mic_set_proximity(s, distM, cosPsi);
    },
    onAxisMag(freq) {
      return engine.exports.mic_on_axis_mag(s, freq);
    },
    directivity(freq, cosPsi) {
      return engine.exports.mic_directivity(m.id, freq, cosPsi, patId);
    },
    /** Zero-allocation block processor for live AudioWorklet threads (writes into `out`). */
    processInto(direct, room, out, len = direct.length) {
      const hasRoom = room ? 1 : 0;
      engine.directView().set(len === direct.length ? direct : direct.subarray(0, len), 0);
      if (room) engine.roomView().set(len === room.length ? room : room.subarray(0, len), 0);
      engine.exports.mic_process(s, len, hasRoom);
      out.set(engine.outView().subarray(0, len), 0);
    },
    /** Offline buffer processor returning a new Float32Array. */
    process(direct, room = null) {
      const n = direct.length;
      const out = new Float32Array(n);
      const cap = engine.cap;
      const hasRoom = room ? 1 : 0;
      for (let off = 0; off < n; off += cap) {
        const len = Math.min(cap, n - off);
        engine.directView().set(direct.subarray(off, off + len), 0);
        if (room) engine.roomView().set(room.subarray(off, off + len), 0);
        engine.exports.mic_process(s, len, hasRoom);
        out.set(engine.outView().subarray(0, len), off);
      }
      return out;
    },
  };
}
