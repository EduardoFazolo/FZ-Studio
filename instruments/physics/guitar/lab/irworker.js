// Computes the room's reflections for one microphone, off the main thread.
// When a physical microphone model is selected, applies both Rust frequency-dependent
// off-axis directivity (inside roomIR) and the capsule/transformer tone to the IR.
import { roomIR } from '../src/studio.js';
import { initMicEngine, getMicEngine, createMicFromEngine } from '../../microphones/wasm.js';

onmessage = (e) => {
  if (e.data.type === 'init') {
    initMicEngine(e.data.wasm);
    return;
  }
  const { id, mic, fs } = e.data;
  let h = roomIR(mic, fs);
  if (mic.model && mic.model !== 'ideal' && getMicEngine()) {
    const proc = createMicFromEngine(getMicEngine(), mic.model, {
      rate: fs,
      pattern: mic.pattern ?? mic.a,
      incidence: 1.0, // per-reflection off-axis directivity was already applied in roomIR
      noise: false,
      slot: 0,
    });
    h = proc.process(h);
  }
  postMessage({ id, h }, [h.buffer]);
};
