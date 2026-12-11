// The studio: a treated room, the guitar's place in it, microphones and a mixing desk.
// Room sound = image-source method (Allen & Berkley 1979) with per-band wall absorption,
// air absorption (ISO 9613-1) and slightly randomised images (De Sena et al. 2015).
import { fft, nextPow2, rng } from './util.js';
import { micDirectivity } from '../../microphones/wasm.js';

export const C_AIR = 344;
// world axes: x across the room (5 m), y up (2.8 m), z along the room (4 m)
export const ROOM = { size: [5.0, 2.8, 4.0] };
export const BANDS = [125, 250, 500, 1000, 2000, 4000, 8000];
const AIR_DB_PER_M = [0.0003, 0.001, 0.002, 0.0047, 0.0099, 0.0297, 0.105];
// absorption coefficients per octave band (published tables; 8 kHz taken equal to 4 kHz)
const MAT = {
  woodFloor: [0.15, 0.11, 0.1, 0.07, 0.06, 0.07, 0.07],
  rug: [0.08, 0.24, 0.57, 0.69, 0.71, 0.73, 0.73],
  tiles: [0.7, 0.66, 0.72, 0.92, 0.88, 0.75, 0.75],
  gypsum: [0.29, 0.1, 0.05, 0.04, 0.07, 0.09, 0.09],
  panel: [0.84, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99], // 10 cm glass-fibre absorber
  curtain: [0.14, 0.35, 0.55, 0.72, 0.7, 0.65, 0.65],
};
const mix = (parts) => BANDS.map((_, b) => parts.reduce((a, [m, w]) => a + MAT[m][b] * w, 0));
// surfaces in order: x=0, x=Lx, y=0 (floor), y=Ly (ceiling), z=0, z=Lz
export const SURFACES = [
  mix([
    ['gypsum', 0.7],
    ['panel', 0.3],
  ]),
  mix([
    ['gypsum', 0.7],
    ['panel', 0.3],
  ]),
  mix([
    ['woodFloor', 0.6],
    ['rug', 0.4],
  ]),
  mix([['tiles', 1]]),
  mix([
    ['gypsum', 0.5],
    ['curtain', 0.5],
  ]),
  mix([
    ['gypsum', 0.65],
    ['panel', 0.35],
  ]),
];

// ---- where the guitar sits ------------------------------------------------
// guitar coordinates: x along the body from the neck joint to the tail, y across (bass side +), z out of the top
const deg = Math.PI / 180,
  TILT = 25 * deg;
export const GUITAR = {
  ex: [Math.cos(TILT), -Math.sin(TILT), 0], // neck points up-left, as held by a seated player
  ey: [Math.sin(TILT), Math.cos(TILT), 0],
  ez: [0, 0, 1],
  origin: [2.3 - 0.152 * Math.cos(TILT), 0.95 + 0.152 * Math.sin(TILT), 1.3], // puts the soundhole at (2.3, 0.95, 1.3)
};
export const toWorld = (p) =>
  [0, 1, 2].map((i) => GUITAR.origin[i] + p[0] * GUITAR.ex[i] + p[1] * GUITAR.ey[i] + p[2] * GUITAR.ez[i]);
export const toLocal = (w) => {
  const d = [0, 1, 2].map((i) => w[i] - GUITAR.origin[i]);
  return [GUITAR.ex, GUITAR.ey, GUITAR.ez].map((e) => d[0] * e[0] + d[1] * e[1] + d[2] * e[2]);
};
export const dirToLocal = (v) =>
  [GUITAR.ex, GUITAR.ey, GUITAR.ez].map((e) => v[0] * e[0] + v[1] * e[1] + v[2] * e[2]);
const norm = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
export const SOURCE_LOCAL = [0.27, 0, 0]; // acoustic centre of the top (between hole and bridge)

/** point a mic at its target */
export function aimMic(M) {
  M.axis = norm([0, 1, 2].map((i) => M.aimAt[i] - M.pos[i]));
  return M;
}
/** default session: two close mics and a spaced room pair. pattern a: 1 omni, 0.5 cardioid, 0 figure-8 */
export function defaultMics() {
  const centre = toWorld(SOURCE_LOCAL);
  return [
    {
      name: 'Neck',
      a: 0.5,
      pos: toWorld([0.02, 0.0, 0.28]),
      aimAt: toWorld([0.0, 0, 0]),
      gain: 0,
      pan: -0.35,
      on: true,
    },
    {
      name: 'Body',
      a: 0.5,
      pos: toWorld([0.36, -0.03, 0.34]),
      aimAt: toWorld([0.325, 0, 0]),
      gain: -2,
      pan: 0.35,
      on: true,
    },
    { name: 'Room L', a: 1, pos: [1.9, 1.35, 2.9], aimAt: centre, gain: -5, pan: -1, on: true },
    { name: 'Room R', a: 1, pos: [2.7, 1.35, 2.9], aimAt: centre, gain: -5, pan: 1, on: true },
  ].map(aimMic);
}
/** mic description for the engine (guitar coordinates) */
export const micsForEngine = (mics) =>
  mics.map((M) => ({ pos: toLocal(M.pos), axis: dirToLocal(M.axis), a: M.a }));

/** impulse response of the room reflections (no direct sound) from the guitar to one mic.
 *  input: pressure the guitar would make at 1 m; output: pressure at the mic capsule. */
export function roomIR(mic, fs, seconds = 0.7, room = ROOM, rawBands = false) {
  const [Lx, Ly, Lz] = room.size,
    src = toWorld(SOURCE_LOCAL),
    n = nextPow2(Math.ceil(seconds * fs)),
    nb = BANDS.length;
  const beta = SURFACES.map((a) => a.map((v) => Math.sqrt(1 - v)));
  const h = BANDS.map(() => new Float64Array(n));
  const rmax = seconds * C_AIR,
    rand = rng(11);
  const Nx = Math.ceil(rmax / (2 * Lx)) + 1,
    Ny = Math.ceil(rmax / (2 * Ly)) + 1,
    Nz = Math.ceil(rmax / (2 * Lz)) + 1;
  const g = new Float64Array(nb),
    a = mic.a ?? 1;
  const useModel = Boolean(mic.model && mic.model !== 'ideal');
  // Pre-sample frequency-dependent Rust directivity D(f_b, cosPsi) on a 129-point grid over [-1, 1]
  // (7 * 129 = 903 WASM calls instead of ~700,000 inside the image-source triple loop; < 0.01 dB interp error).
  const LUT_N = 128;
  const polLut = useModel
    ? BANDS.map((f) => {
        const tbl = new Float64Array(LUT_N + 1);
        for (let k = 0; k <= LUT_N; k++) {
          tbl[k] = micDirectivity(mic.model, f, -1 + (2 * k) / LUT_N, mic.pattern ?? a);
        }
        return tbl;
      })
    : null;
  const gx = new Float64Array(nb),
    gy = new Float64Array(nb);
  for (let qx = 0; qx < 2; qx++)
    for (let nx = -Nx; nx <= Nx; nx++) {
      const ix = (1 - 2 * qx) * src[0] + 2 * nx * Lx,
        cx0 = Math.abs(nx - qx),
        cx1 = Math.abs(nx);
      for (let b = 0; b < nb; b++) gx[b] = Math.pow(beta[0][b], cx0) * Math.pow(beta[1][b], cx1);
      for (let qy = 0; qy < 2; qy++)
        for (let ny = -Ny; ny <= Ny; ny++) {
          const iy = (1 - 2 * qy) * src[1] + 2 * ny * Ly,
            cy0 = Math.abs(ny - qy),
            cy1 = Math.abs(ny);
          for (let b = 0; b < nb; b++) gy[b] = gx[b] * Math.pow(beta[2][b], cy0) * Math.pow(beta[3][b], cy1);
          for (let qz = 0; qz < 2; qz++)
            for (let nz = -Nz; nz <= Nz; nz++) {
              const order = cx0 + cx1 + cy0 + cy1 + Math.abs(nz - qz) + Math.abs(nz);
              if (order === 0) continue; // the direct sound comes from the engine itself
              let iz = (1 - 2 * qz) * src[2] + 2 * nz * Lz,
                jx = ix,
                jy = iy;
              if (order > 1) {
                jx += (rand() - 0.5) * 0.08;
                jy += (rand() - 0.5) * 0.08;
                iz += (rand() - 0.5) * 0.08;
              }
              const dx = jx - mic.pos[0],
                dy = jy - mic.pos[1],
                dz = iz - mic.pos[2],
                R = Math.hypot(dx, dy, dz);
              if (R > rmax) continue;
              const cosPsi = (dx * mic.axis[0] + dy * mic.axis[1] + dz * mic.axis[2]) / R,
                polScalar = a + (1 - a) * cosPsi;
              const uLut = Math.max(0, Math.min(LUT_N - 1e-6, (cosPsi + 1) * 0.5 * LUT_N)),
                kLut = uLut | 0,
                fLut = uLut - kLut;
              const cz0 = Math.abs(nz - qz),
                cz1 = Math.abs(nz),
                t = (R / C_AIR) * fs,
                i0 = Math.floor(t),
                fr = t - i0;
              if (i0 + 1 >= n) continue;
              for (let b = 0; b < nb; b++) {
                const pol = polLut ? polLut[b][kLut] * (1 - fLut) + polLut[b][kLut + 1] * fLut : polScalar;
                const amp =
                  ((gy[b] * Math.pow(beta[4][b], cz0) * Math.pow(beta[5][b], cz1) * pol) / R) *
                  Math.pow(10, (-AIR_DB_PER_M[b] * R) / 20);
                h[b][i0] += amp * (1 - fr);
                h[b][i0 + 1] += amp * fr;
              }
            }
        }
    }
  if (rawBands) return h;
  // glue the octave bands together with smooth crossovers
  const re = new Float64Array(n),
    im = new Float64Array(n);
  for (let b = 0; b < nb; b++) {
    const r = Float64Array.from(h[b]),
      i = new Float64Array(n);
    fft(r, i);
    for (let k = 0; k <= n / 2; k++) {
      const f = Math.max(1, (k * fs) / n),
        pos = Math.log2(f / BANDS[0]); // band index as a real number
      const w = Math.max(0, 1 - Math.abs(Math.min(nb - 1, Math.max(0, pos)) - b));
      if (w === 0) continue;
      const ws = w * w * (3 - 2 * w),
        o = 1 - w,
        os = o * o * (3 - 2 * o),
        wt = ws / (ws + os);
      re[k] += wt * r[k];
      im[k] += wt * i[k];
      if (k > 0 && k < n / 2) {
        re[n - k] += wt * r[n - k];
        im[n - k] += wt * i[n - k];
      }
    }
  }
  fft(re, im, true);
  return Float32Array.from(re);
}

/** predicted reverberation time per band (Eyring), to compare with what the image model gives */
export function eyringRT(room = ROOM) {
  const [Lx, Ly, Lz] = room.size,
    V = Lx * Ly * Lz,
    areas = [Ly * Lz, Ly * Lz, Lx * Lz, Lx * Lz, Lx * Ly, Lx * Ly],
    S = areas.reduce((a, b) => a + b);
  return BANDS.map((_, b) => {
    const am = SURFACES.reduce((s, a, i) => s + a[b] * areas[i], 0) / S;
    return (0.161 * V) / (-S * Math.log(1 - am) + (4 * V * AIR_DB_PER_M[b]) / 4.343);
  });
}
/** reverberation time of an impulse response (Schroeder integration, -5..-25 dB, x3) */
export function measureRT(h, fs) {
  const e = new Float64Array(h.length);
  let acc = 0;
  for (let i = h.length - 1; i >= 0; i--) {
    acc += h[i] * h[i];
    e[i] = acc;
  }
  const d = (i) => 10 * Math.log10(e[i] / e[0] + 1e-30);
  let t5 = 0,
    t25 = 0;
  for (let i = 0; i < h.length; i++) {
    if (!t5 && d(i) < -5) t5 = i;
    if (d(i) < -25) {
      t25 = i;
      break;
    }
  }
  return (3 * (t25 - t5)) / fs;
}

/** offline convolution (FFT, whole signal at once) */
export function convolve(x, h) {
  const n = nextPow2(x.length + h.length),
    ar = new Float64Array(n),
    ai = new Float64Array(n),
    br = new Float64Array(n),
    bi = new Float64Array(n);
  ar.set(x);
  br.set(h);
  fft(ar, ai);
  fft(br, bi);
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] - ai[i] * bi[i];
    ai[i] = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = r;
  }
  fft(ar, ai, true);
  return Float32Array.from(ar.subarray(0, x.length));
}

export const PA_FULL_SCALE = 2.0; // desk calibration: 2 Pa (100 dB SPL) = digital full scale at 0 dB trim
export const MIC_NOISE_PA = 1.2e-4; // self-noise of a good small condenser (13 dB-A) as wide-band pressure

/** the desk: per-channel trim (dB) and pan (constant power), stereo bus out */
export function mixdown(tracks, mics, masterDb = 0) {
  const n = tracks[0].length,
    L = new Float32Array(n),
    R = new Float32Array(n),
    m = Math.pow(10, masterDb / 20) / PA_FULL_SCALE;
  mics.forEach((M, c) => {
    if (!M.on) return;
    const g = Math.pow(10, M.gain / 20) * m,
      th = ((M.pan + 1) * Math.PI) / 4,
      gl = g * Math.cos(th),
      gr = g * Math.sin(th),
      x = tracks[c];
    for (let i = 0; i < n; i++) {
      L[i] += gl * x[i];
      R[i] += gr * x[i];
    }
  });
  return [L, R];
}
