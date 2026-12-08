// Computes the room's reflections for one microphone, off the main thread.
import { roomIR } from '../src/studio.js';

onmessage = (e) => {
  const { id, mic, fs } = e.data;
  const h = roomIR(mic, fs);
  postMessage({ id, h }, [h.buffer]);
};
