// Prints what the instruments themselves measured about a render, plainly, including what failed.

/** Hard rules a physics track has to pass (hands never teleport). Returns a list of failures. */
export function failures(report) {
  const out = [];
  const h = report.hands;
  if (h) {
    if (h.jumps) out.push(`${h.jumps} hand jumps (a hand was in two places)`);
    if (h.too_fast) out.push(`${h.too_fast} moves faster than a person`);
    if (h.grips_out_of_reach) out.push(`${h.grips_out_of_reach} grips out of reach`);
  }
  return out;
}

/** Things to look at: measured, but not always a fault of the playing. */
export function warnings(report) {
  const out = [];
  if (report.pitch?.off_pitch) {
    out.push(
      `${report.pitch.off_pitch} of ${report.pitch.notes} notes measured more than 40 cents off pitch`,
    );
  }
  if (report.compute_per_second >= 1) out.push('slower than real time');
  out.push(...(report.check || []));
  return out;
}

export function printReport(song, result, { verbose = false } = {}) {
  let ok = true;
  for (const [name, report] of Object.entries(result.reports)) {
    const from = result.reused.includes(name) ? 'saved track' : `computed in ${report.compute_seconds} s`;
    console.log(`\n${name} (${song.tracks[name].instrument}, ${from})`);
    const h = report.hands;
    if (h) {
      const late = Object.entries(h.late || {})
        .map(([what, l]) => `${what} ${l.count} (median ${l.median_ms} ms, worst ${l.worst_ms} ms)`)
        .join(', ');
      console.log(
        `  hands: ${h.actions} actions, jumps ${h.jumps}, faster than a person ${h.too_fast}, ` +
          `grips out of reach ${h.grips_out_of_reach}`,
      );
      console.log(`  late actions: ${late || 'none'}`);
    }
    if (report.pitch) {
      const p = report.pitch;
      const where = p.off_pitch_notes
        .slice(0, verbose ? 1e9 : 8)
        .map((n) => `${n.t}s string ${n.string} fret ${n.fret}`)
        .join(', ');
      console.log(
        `  pitch: ${p.notes} notes, ${p.off_pitch} off pitch${where ? ` (${where})` : ''}, ` +
          `largest deviation of the rest ${p.largest_deviation_cents} cents`,
      );
    }
    if (report.drops) {
      const d = report.drops;
      console.log(
        `  string drops: ${d.holes} holes (sound gone 60+ ms before the string's next note), ` +
          `${d.unwritten_drops} unwritten drops of 6+ dB (${d.drops_with_no_hand_action} with no hand action), ` +
          `${d.written_stops} written stops`,
      );
      if (verbose) {
        for (const x of d.hole_list) {
          console.log(
            `    hole: string ${x.string} at ${x.t} s, ${x.ms_before_next_note} ms before its next note, -${x.db} dB, ${x.cause}`,
          );
        }
      }
    }
    if (report.compute_per_second !== undefined) {
      const live = report.compute_per_second < 1 ? 'faster than real time' : 'SLOWER than real time';
      console.log(`  cost: ${report.compute_per_second} s of computing per second of sound (${live})`);
    }
    if (report.sound && report.recordings_used === undefined) {
      console.log(`  ${report.notes} notes on "${report.sound}" (computed from formulas, no recordings)`);
    } else if (report.sound && report.recorded_range === 'as single hits') {
      console.log(
        `  ${report.notes} notes on "${report.sound}", from ${report.recordings_used} of its ${report.recordings_in_sound} recordings (single hits, played as recorded)`,
      );
    } else if (report.sound) {
      console.log(
        `  ${report.notes} notes from ${report.recordings_used} of the ${report.recordings_in_sound} recordings of ` +
          `"${report.sound}" (recorded ${report.recorded_range}); furthest re-pitch ${report.furthest_repitch_semitones} semitones`,
      );
    }
    const bad = failures(report);
    if (bad.length) {
      ok = false;
      console.log(`  FAILED: ${bad.join('; ')}`);
    }
    const check = warnings(report);
    if (check.length) console.log(`  CHECK: ${check.join('; ')}`);
  }
  console.log(`\nmix: ${result.file} (${result.seconds.toFixed(1)} s)`);
  for (const [name, level] of Object.entries(result.levels))
    console.log(`  ${name.padEnd(14)} ${level} dBFS rms`);
  // one track far above the others drowns them: say so (the instruments' own levels differ a lot)
  const sorted = Object.values(result.levels).sort((a, b) => a - b);
  if (sorted.length >= 3) {
    const middle = sorted[Math.floor(sorted.length / 2)];
    for (const [name, level] of Object.entries(result.levels)) {
      if (level - middle > 12) {
        console.log(
          `  CHECK: ${name} is ${(level - middle).toFixed(0)} dB louder than the middle track: lower its fader`,
        );
      }
    }
  }
  console.log(
    `tracks computed: ${result.computed.join(', ') || 'none'}; taken from disk: ${result.reused.join(', ') || 'none'}`,
  );
  result.ok = ok;
  return ok;
}
