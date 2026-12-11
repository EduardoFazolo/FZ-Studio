// Node entry point for the Rust/WASM physical studio microphone engine (mics.wasm).
// Auto-loads mics.wasm from disk on first call; browser callers import ./wasm.js directly.
import fs from 'node:fs';
import {
  MIC_MODELS,
  POLAR_PATTERNS,
  resolveModel,
  resolvePatternId,
  patternAlpha,
  initMicEngine,
  getMicEngine,
  micDirectivity as _micDirectivity,
  micDefaultAlpha as _micDefaultAlpha,
  createMicFromEngine,
} from './wasm.js';

export { MIC_MODELS, POLAR_PATTERNS, resolveModel, resolvePatternId, patternAlpha, initMicEngine };

const here = (p) => new URL(p, import.meta.url);

export function loadMicEngine(wasmBytes) {
  if (!wasmBytes) {
    const existing = getMicEngine();
    if (existing) return existing;
    return initMicEngine(fs.readFileSync(here('./mics.wasm')));
  }
  return initMicEngine(wasmBytes);
}

export function micDirectivity(model, freq, cosPsi, pattern) {
  loadMicEngine();
  return _micDirectivity(model, freq, cosPsi, pattern);
}

export function micDefaultAlpha(model) {
  loadMicEngine();
  return _micDefaultAlpha(model);
}

export function createMic(model, opts = {}) {
  const engine = loadMicEngine(opts.wasmBytes);
  return createMicFromEngine(engine, model, opts);
}
