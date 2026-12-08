// EQ: raises or lowers chosen parts of the spectrum, and cuts what is below or above a frequency.
//
// A list of bands, each one of:
//   { bell: Hz, db, q }        a bump (or a dip) around a frequency; q is how narrow it is (1 by default)
//   { lowShelf: Hz, db }       everything below the frequency up or down by db
//   { highShelf: Hz, db }      everything above it
//   { lowpass: Hz, order }     cuts above the frequency, 6 dB per octave for each order (2 by default)
//   { highpass: Hz, order }    cuts below it
// The level is not brought back afterwards: a band lowered by 4 dB stays 4 dB lower.
import { butter, sosfilt } from '../core/dsp.js';

const KINDS = ['bell', 'lowShelf', 'highShelf', 'lowpass', 'highpass'];

/** One section [b0, b1, b2, a1, a2] of a bell: `gain` dB at `hz`, back to 0 dB away from it. */
export function bellSection(hz, gain, q, rate) {
  const a = 10 ** (gain / 40);
  const w = (2 * Math.PI * hz) / rate;
  const alpha = Math.sin(w) / (2 * q);
  const c = Math.cos(w);
  const a0 = 1 + alpha / a;
  return [(1 + alpha * a) / a0, (-2 * c) / a0, (1 - alpha * a) / a0, (-2 * c) / a0, (1 - alpha / a) / a0];
}

/** One section of a shelf: `gain` dB below `hz` (kind 'low') or above it (kind 'high'), 0 dB on the other side. */
export function shelfSection(hz, gain, kind, rate) {
  const a = 10 ** (gain / 40);
  const w = (2 * Math.PI * hz) / rate;
  const alpha = (Math.sin(w) / 2) * Math.SQRT2;
  const c = Math.cos(w);
  const r = 2 * Math.sqrt(a) * alpha;
  let b, den;
  if (kind === 'low') {
    b = [a * (a + 1 - (a - 1) * c + r), 2 * a * (a - 1 - (a + 1) * c), a * (a + 1 - (a - 1) * c - r)];
    den = [a + 1 + (a - 1) * c + r, -2 * (a - 1 + (a + 1) * c), a + 1 + (a - 1) * c - r];
  } else {
    b = [a * (a + 1 + (a - 1) * c + r), -2 * a * (a - 1 + (a + 1) * c), a * (a + 1 + (a - 1) * c - r)];
    den = [a + 1 - (a - 1) * c + r, 2 * (a - 1 - (a + 1) * c), a + 1 - (a - 1) * c - r];
  }
  return [b[0] / den[0], b[1] / den[0], b[2] / den[0], den[1] / den[0], den[2] / den[0]];
}

function sectionsOf(band, rate) {
  const kind = KINDS.find((k) => k in band);
  const unknown = Object.keys(band).filter((k) => !KINDS.includes(k) && !['db', 'q', 'order'].includes(k));
  if (!kind || unknown.length || KINDS.filter((k) => k in band).length > 1) {
    throw new Error(
      `eq: cannot read the band ${JSON.stringify(band)}. A band is one of ` +
        '{ bell: Hz, db, q }, { lowShelf: Hz, db }, { highShelf: Hz, db }, { lowpass: Hz, order }, { highpass: Hz, order }',
    );
  }
  const hz = band[kind];
  if (!(hz > 0 && hz < rate / 2)) throw new Error(`eq: ${kind} at ${hz} Hz is outside 0..${rate / 2} Hz`);
  if (kind === 'lowpass') return butter(band.order ?? 2, hz, 'low', rate);
  if (kind === 'highpass') return butter(band.order ?? 2, hz, 'high', rate);
  if (typeof band.db !== 'number') throw new Error(`eq: the ${kind} at ${hz} Hz needs db`);
  if (kind === 'bell') return [bellSection(hz, band.db, band.q ?? 1, rate)];
  return [shelfSection(hz, band.db, kind === 'lowShelf' ? 'low' : 'high', rate)];
}

/**
 *   bands  the list described at the top of this file, e.g.
 *          eq([{ highpass: 30, order: 3 }, { bell: 800, db: -5, q: 0.8 }, { highShelf: 6500, db: -3.5 }])
 */
export function eq(bands = []) {
  if (!Array.isArray(bands)) throw new Error('eq takes a list of bands, e.g. eq([{ bell: 800, db: -5 }])');
  return {
    name: 'eq',
    params: { bands },
    apply(stereo, rate) {
      const sections = bands.flatMap((band) => sectionsOf(band, rate));
      return stereo.map((x) => Float32Array.from(sosfilt(sections, x)));
    },
  };
}
