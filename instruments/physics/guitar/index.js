// The physics guitar's public door. Import from here, not from src/.
export { Guitar, STRINGS, STEEL_STRINGS, SCALE, NFRETS, fretX, HAND_PARTS } from './src/engine.js';
export { Hands, LIMITS, moveTime } from './src/hands.js';
export * as studio from './src/studio.js';
export { performNotes } from './perform.js';
export { prepareGuitar } from './record.js';

/** How the song renderer uses this instrument (see core/render.js). */
export { prepareGuitar as prepare } from './record.js';
export const kind = 'physics';
