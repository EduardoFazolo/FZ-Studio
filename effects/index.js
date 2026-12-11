// Effects: things done to sound that already exists. They are separate from the instruments.
//
// An effect is { name, params, apply([left, right], rate) -> [left, right] }. A song lists them in its mix:
//   export const mix = { effects: { cello: [room({ depth: 0.6 })] }, master: [glue()] };
// They run when the mix is made, on a copy of the saved track: changing an effect never recomputes an instrument.
// Each effect keeps the average level of what goes in, unless its description says otherwise.
export { echo } from './echo.js';
export { breathe } from './breathe.js';
export { tv } from './tv.js';
export { haze } from './haze.js';
export { room } from './room.js';
export { glue } from './glue.js';
export { chip } from './chip.js';
export { hall } from './hall.js';
export { wow } from './wow.js';
export { hiss } from './hiss.js';
export { chorus } from './chorus.js';
export { plate } from './plate.js';
export { polish } from './polish.js';
export { buzz } from './buzz.js';
export { eq } from './eq.js';
export { drive } from './drive.js';
export { compress } from './compress.js';
export { ambience } from './ambience.js';
export { limit } from './limit.js';
export { monoBelow } from './mono_below.js';
export { ride } from './ride.js';
export { duck } from './duck.js';
export { slide } from './slide.js';
export { stutter } from './stutter.js';
export { master } from './master.js';
export { wideLows } from './wide_lows.js';
export { softClip } from './soft_clip.js';
export { fadeOut } from './fade_out.js';
export { shapeTone, shapeLevel } from './shape.js';
export { microphone } from './microphone.js';
