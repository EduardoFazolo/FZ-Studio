// Every track of a song shares one clock. Beat 0 sits LEAD_IN seconds into the recording:
// a player's hands need a moment to get into place before the first note.
export const LEAD_IN = 0.5;

/** seconds from the start of the recording for a beat */
export const beatTime = (beat, bpm) => LEAD_IN + (beat * 60) / bpm;
