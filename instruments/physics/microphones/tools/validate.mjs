// Checks the Rust/WASM physical studio microphones against published datasheets,
// textbook electroacoustics, and the DirPat CC0 anechoic SOFA database (IEM Graz).
// Run with: `fz validate mics`
import fs from 'node:fs';
import { createMic, micDirectivity, MIC_MODELS } from '../index.js';
import { fft } from '../../guitar/src/util.js';

const here = (p) => new URL(p, import.meta.url);

const FS = 48000;
const P_REF = 20e-6;
const R = [];
const db = (x) => 20 * Math.log10(Math.max(1e-12, Math.abs(x)));
const say = (name, got, want, ok) => {
  R.push({ name, got, want, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}\n      got: ${got}\n      ref: ${want}`);
};

// IEC 61672 A-weighting magnitude at f (Hz)
function aWeight(f) {
  const f2 = f * f;
  const c1 = 12194 ** 2,
    c2 = 20.6 ** 2,
    c3 = 107.7 ** 2,
    c4 = 737.9 ** 2;
  const ra = (c1 * f2 * f2) / ((f2 + c2) * Math.sqrt((f2 + c3) * (f2 + c4)) * (f2 + c1));
  const f1 = 1000 ** 2;
  const r1 = (c1 * f1 * f1) / ((f1 + c2) * Math.sqrt((f1 + c3) * (f1 + c4)) * (f1 + c1));
  return ra / r1;
}

// Measure steady-state impulse response magnitude via FFT (clean small-signal impulse, noise off)
function impulseMag(model, opts = {}) {
  const mic = createMic(model, { rate: FS, noise: false, ...opts });
  const N = 8192;
  const imp = new Float32Array(N);
  imp[0] = 0.05; // 0.05 Pa (~68 dB SPL): purely linear regime
  const out = mic.process(imp);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = out[i] / 0.05;
  fft(re, im);
  return (f) => {
    const k = Math.round((f * N) / FS);
    return Math.hypot(re[k], im[k]);
  };
}

// Measure THD (%) of a sine wave at frequency f0 (Hz) and RMS pressure pRms (Pa)
function measureTHD(model, f0, pRms) {
  const mic = createMic(model, { rate: FS, noise: false });
  const N = FS; // 1.0 s
  const x = new Float32Array(N);
  const peak = pRms * Math.SQRT2;
  for (let i = 0; i < N; i++) x[i] = peak * Math.sin((2 * Math.PI * f0 * i) / FS);
  const y = mic.process(x);
  const start = N >> 1;
  const len = N - start;
  const tone = (freq) => {
    let re = 0,
      im = 0;
    for (let k = 0; k < len; k++) {
      const ph = (2 * Math.PI * freq * k) / FS;
      re += y[start + k] * Math.cos(ph);
      im -= y[start + k] * Math.sin(ph);
    }
    return (Math.hypot(re, im) * 2) / len;
  };
  const h1 = tone(f0),
    h2 = tone(2 * f0),
    h3 = tone(3 * f0),
    h4 = tone(4 * f0),
    h5 = tone(5 * f0);
  const thd = (100 * Math.hypot(h2, h3, h4, h5)) / Math.max(1e-12, h1);
  return { thd, h2Pct: (100 * h2) / h1, h3Pct: (100 * h3) / h1 };
}

// 1. Ideal reference mic is completely flat
{
  const H = impulseMag('ideal');
  const errs = [50, 200, 1000, 5000, 15000].map((f) => Math.abs(db(H(f))));
  const maxErr = Math.max(...errs);
  say(
    'ideal reference flatness',
    `max deviation ${maxErr.toFixed(4)} dB across 50 Hz–15 kHz`,
    '< 0.01 dB (transparent baseline)',
    maxErr < 0.01,
  );
}

// 2. Neumann U 87 Ai on-axis response (K67 + RC de-emphasis + headbasket)
{
  const H = impulseMag('u87');
  const d100 = db(H(100)),
    d1k = db(H(1000)),
    d7k = db(H(7000)),
    d16k = db(H(16000));
  const ok = Math.abs(d100 - d1k) < 1.5 && d7k - d1k > 1.0 && d7k - d1k < 4.0 && d16k - d1k > -6.0;
  say(
    'Neumann U 87 Ai on-axis curve',
    `100 Hz: ${d100.toFixed(1)} dB, 1 kHz: ${d1k.toFixed(1)} dB, 7 kHz: ${d7k.toFixed(1)} dB, 16 kHz: ${d16k.toFixed(1)} dB`,
    'flat bass (±1.5 dB), +1 to +4 dB presence @ 7 kHz, smooth top (Neumann U 87 Ai datasheet)',
    ok,
  );
}

// 3. Neumann U 47 on-axis curve (58 mm cylindrical headbasket + K47 + BV8)
{
  const H = impulseMag('u47');
  const d100 = db(H(100)),
    d5k = db(H(5500)),
    d16k = db(H(16000));
  const ok = Math.abs(d100) < 1.5 && d5k > 1.5 && d5k < 6.0 && d16k < d5k - 2.0;
  say(
    'Neumann U 47 on-axis curve',
    `100 Hz: ${d100.toFixed(1)} dB, 5.5 kHz: ${d5k.toFixed(1)} dB, 16 kHz: ${d16k.toFixed(1)} dB`,
    'flat lows, +2 to +5 dB upper-mid presence, gentle vintage HF rolloff (Neumann U 47 specs)',
    ok,
  );
}

// 4. Neumann KM 184 on-axis curve
{
  const H = impulseMag('km184');
  const d100 = db(H(100)),
    d10k = db(H(10000));
  const ok = Math.abs(d100) < 1.0 && d10k > 1.0 && d10k < 4.0;
  say(
    'Neumann KM 184 on-axis curve',
    `100 Hz: ${d100.toFixed(1)} dB, 10 kHz: ${d10k.toFixed(1)} dB`,
    'flat 100 Hz (±1 dB), gentle +1.5 to +3.5 dB lift @ 10 kHz (Neumann KM 184 datasheet)',
    ok,
  );
}

// 5. AKG C414 XLS on-axis flatness
{
  const H = impulseMag('c414');
  const vals = [60, 200, 1000, 4000, 10000].map((f) => db(H(f)));
  const span = Math.max(...vals) - Math.min(...vals);
  say(
    'AKG C414 XLS on-axis neutrality',
    `60 Hz–10 kHz range: ${Math.min(...vals).toFixed(1)} to +${Math.max(...vals).toFixed(1)} dB (span ${span.toFixed(1)} dB)`,
    'flattest LDC, span < 3.5 dB across 60 Hz–10 kHz (AKG C414 XLS datasheet)',
    span < 3.5,
  );
}

// 6. Coles 4038 vs Royer R-121 ribbon treble rolloff (BBC Monograph No. 4 & Royer datasheet)
{
  const Hc = impulseMag('coles4038');
  const Hr = impulseMag('r121');
  const c200 = db(Hc(200)),
    c15k = db(Hc(15000));
  const r200 = db(Hr(200)),
    r15k = db(Hr(15000));
  const ok = Math.abs(c200) < 1.0 && Math.abs(r200) < 1.0 && c15k < -4.0 && c15k > -13.0 && r15k > c15k;
  say(
    'ribbon high-frequency baffle rolloff (Coles 4038 vs Royer R-121)',
    `Coles 4038: 200 Hz ${c200.toFixed(1)} dB, 15 kHz ${c15k.toFixed(1)} dB | R-121: 200 Hz ${r200.toFixed(1)} dB, 15 kHz ${r15k.toFixed(1)} dB`,
    'both flat in mids, silky treble rolloff at 15 kHz, R-121 slightly more extended than 4038',
    ok,
  );
}

// 7. Shure SM57 Unidyne III presence peak & far-field bass rolloff
{
  const H = impulseMag('sm57');
  const d60 = db(H(60)),
    d5k6 = db(H(5600)),
    d16k = db(H(16000));
  const ok = d60 < -2.0 && d5k6 > 4.0 && d5k6 < 8.5 && d16k < -2.0;
  say(
    'Shure SM57 (Unidyne III) presence & rolloffs',
    `60 Hz: ${d60.toFixed(1)} dB, 5.6 kHz: +${d5k6.toFixed(1)} dB, 16 kHz: ${d16k.toFixed(1)} dB`,
    'far-field bass < -2 dB @ 60 Hz, +4 to +8 dB presence @ 5–6.5 kHz, HF rolloff above 14 kHz (Shure datasheet)',
    ok,
  );
}

// 8. Off-axis high-frequency narrowing: LDC (27 mm U 87) vs SDC (16 mm KM 184) (Schneider AES 8124)
{
  const u87_90_1k = db(micDirectivity('u87', 1000, 0.0, 'cardioid'));
  const u87_90_8k = db(micDirectivity('u87', 8000, 0.0, 'cardioid'));
  const km_90_1k = db(micDirectivity('km184', 1000, 0.0, 'cardioid'));
  const km_90_8k = db(micDirectivity('km184', 8000, 0.0, 'cardioid'));
  const u87Drop = u87_90_1k - u87_90_8k;
  const kmDrop = km_90_1k - km_90_8k;
  say(
    'off-axis HF narrowing: 27 mm LDC (U 87) vs 16 mm SDC (KM 184)',
    `90° off-axis drop 1->8 kHz: U 87 ${u87Drop.toFixed(1)} dB vs KM 184 ${kmDrop.toFixed(1)} dB`,
    'LDC narrows substantially more off-axis at 8 kHz than SDC (Schneider, Neumann AES 8124)',
    u87Drop > kmDrop + 2.0 && kmDrop < 3.0,
  );
}

// 9. Ribbon figure-8 90° null rejection (Olson 1931)
{
  const nulls = [250, 1000, 4000, 8000].map((f) => db(micDirectivity('coles4038', f, 0.0, 'figure8')));
  const worstNull = Math.max(...nulls);
  say(
    'Coles 4038 figure-8 90° side null',
    `worst 90° null across 250 Hz–8 kHz: ${worstNull.toFixed(1)} dB`,
    '< -40 dB rejection at 90° (pure pressure-gradient figure-8, Olson 1931)',
    worstNull < -40.0,
  );
}

// 10. Standalone spherical-wave proximity boost vs analytical 1/r wave theory
{
  const Hnear = impulseMag('coles4038', { distance: 0.1 }); // 10 cm figure-8
  const Hfar = impulseMag('coles4038', { distance: 2.0 }); // 2.0 m figure-8
  const boost100 = db(Hnear(100)) - db(Hfar(100));
  // Theory: 20 log10(sqrt(1 + (c/(2π f r))^2)) at f=100 Hz, r=0.1 m vs 2.0 m -> ~15.0 - 0.3 = ~14.7 dB
  const theory =
    10 * Math.log10(1 + (344 / (2 * Math.PI * 100 * 0.1)) ** 2) -
    10 * Math.log10(1 + (344 / (2 * Math.PI * 100 * 2.0)) ** 2);
  say(
    'spherical-wave proximity effect (figure-8 @ 10 cm vs 2 m)',
    `100 Hz boost = +${boost100.toFixed(1)} dB`,
    `+${theory.toFixed(1)} dB ± 2.0 dB (exact spherical-wave pressure-gradient law)`,
    Math.abs(boost100 - theory) < 2.0,
  );
}

// 11. Jiles-Atherton transformer frequency-dependent bass saturation + VF14 tube harmonics (U 47)
{
  // 120 dB SPL = 20 Pa RMS
  const bass120 = measureTHD('u47', 60, 20.0);
  const mid120 = measureTHD('u47', 1000, 20.0);
  const clean80 = measureTHD('u47', 100, 0.2); // 80 dB SPL (normal guitar)
  const ok = bass120.thd > mid120.thd * 1.15 && bass120.thd > 0.3 && clean80.thd < 0.08;
  say(
    'U 47 VF14 tube + BV8 transformer hysteresis (bass saturates first)',
    `120 dB SPL: 60 Hz THD ${bass120.thd.toFixed(2)}% (H2 ${bass120.h2Pct.toFixed(2)}%, H3 ${bass120.h3Pct.toFixed(2)}%) vs 1 kHz ${mid120.thd.toFixed(2)}% | 80 dB SPL: ${clean80.thd.toFixed(4)}%`,
    '60 Hz THD > 1 kHz THD (Φ ∝ V/ω core physics), clean < 0.08% at 80 dB SPL',
    ok,
  );
}

// 12. High-SPL headroom ordering (KM 184 & C414 vs U 87 Ai & U 47 at 125 dB SPL = 35.6 Pa)
{
  const u47 = measureTHD('u47', 1000, 35.6).thd;
  const u87 = measureTHD('u87', 1000, 35.6).thd;
  const km184 = measureTHD('km184', 1000, 35.6).thd;
  const c414 = measureTHD('c414', 1000, 35.6).thd;
  const ok = km184 < u87 && c414 < u87 && km184 < u47;
  say(
    'high-SPL headroom ordering at 125 dB SPL (1 kHz)',
    `C414 ${c414.toFixed(2)}%, KM 184 ${km184.toFixed(2)}% < U 87 Ai ${u87.toFixed(2)}%, U 47 ${u47.toFixed(2)}%`,
    'transformerless high-headroom FET mics (138–140 dB max) stay cleaner than U 87 (117 dB) & U 47',
    ok,
  );
}

// 13. Calibrated IEC 61672 A-weighted self-noise vs published datasheets
{
  const checks = [
    ['c414', 6.0],
    ['u47', 10.0],
    ['u87', 12.0],
    ['km184', 13.0],
  ];
  const results = [];
  let allOk = true;
  const N = 16384;
  const zero = new Float32Array(N);
  for (const [name, spec] of checks) {
    const mic = createMic(name, { rate: FS, seed: 123, noise: true });
    const y = mic.process(zero);
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = y[i];
    fft(re, im);
    let aPow = 0;
    for (let k = 1; k < N / 2; k++) {
      const f = (k * FS) / N;
      const binRmsSq = (2 * (re[k] * re[k] + im[k] * im[k])) / (N * N);
      const wa = aWeight(f);
      aPow += binRmsSq * wa * wa;
    }
    const dba = 20 * Math.log10(Math.sqrt(aPow) / P_REF);
    results.push(`${name}: ${dba.toFixed(1)} (spec ${spec})`);
    if (Math.abs(dba - spec) > 2.0) allOk = false;
  }
  say(
    'IEC 61672 A-weighted self-noise calibration',
    results.join(', ') + ' dB-A',
    'each within ±2.0 dB of published manufacturer spec',
    allOk,
  );
}

// 14. Real-time performance (4 simultaneous physical studio mics: U 47 + U 87 + Coles 4038 + KM 184)
{
  const N = FS * 4; // 4 seconds of audio
  const sig = new Float32Array(N);
  const rm = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    sig[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / FS);
    rm[i] = 0.08 * Math.sin((2 * Math.PI * 330 * i) / FS);
  }
  const rig = ['u47', 'u87', 'coles4038', 'km184'].map((m, i) => createMic(m, { rate: FS, slot: i }));
  const t0 = performance.now();
  for (const m of rig) m.process(sig, rm);
  const dt = (performance.now() - t0) / 1000;
  const perSec = dt / 4;
  say(
    'real-time compute cost (4 physical mics: U 47 + U 87 + Coles 4038 + KM 184)',
    `${(perSec * 1000).toFixed(1)} ms per second of sound (${(1 / perSec).toFixed(0)}× faster than real time)`,
    '< 50 ms per second of sound (well under FZ-Studio 1.0 s real-time rule)',
    perSec < 0.05,
  );
}

// 15. Direct validation vs real anechoic 3D measurements: DirPat IEM Graz AKG C414 (CC0 SOFA)
{
  const dirpat = JSON.parse(fs.readFileSync(here('../data/dirpat_akg_c414.json'), 'utf8'));
  const pats = [
    ['c414_omni', 'omni'],
    ['c414_cardioid', 'cardioid'],
    ['c414_supercardioid', 'supercardioid'],
    ['c414_figure8', 'figure8'],
  ];
  const rmses = [];
  let maxRmse = 0;
  for (const [key, pat] of pats) {
    let sq = 0,
      n = 0;
    for (const f of [250, 500, 1000, 2000, 4000]) {
      for (const deg of [0, 30, 60, 90, 120, 150, 180]) {
        const meas = dirpat.mics[key][String(f)][String(deg)];
        if (meas < -14) continue; // deep null floor in IEM CUBE measurements
        const pred = db(micDirectivity('c414', f, Math.cos((deg * Math.PI) / 180), pat));
        const err = pred - meas;
        sq += err * err;
        n++;
      }
    }
    const rmse = Math.sqrt(sq / n);
    maxRmse = Math.max(maxRmse, rmse);
    rmses.push(`${pat} ${rmse.toFixed(2)} dB`);
  }
  say(
    'AKG C414 3D polar directivity vs DirPat IEM Graz anechoic SOFA (250 Hz–4 kHz)',
    `RMSE across 4 patterns: ${rmses.join(', ')}`,
    '< 2.0 dB RMSE per pattern against real anechoic chamber measurements (Brandner et al., AES 2018, CC0)',
    maxRmse < 2.0,
  );
}

const passed = R.filter((r) => r.ok).length;
console.log(`\n${passed}/${R.length} microphone physics checks passed.`);
if (passed < R.length) process.exitCode = 1;
