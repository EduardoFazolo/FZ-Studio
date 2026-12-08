// Physics engine of a classical guitar. No samples, no filters shaped by ear:
// every sound comes out of the equations below.
//
//  strings   stiff, lossy strings, two polarisations, explicit finite differences
//            (Bilbao, "Numerical Sound Synthesis"), tension rises with stretch (Kirchhoff-Carrier)
//            string data: Woodhouse 2004 "Plucked guitar transients", table I (measured)
//  frets     rigid one-sided obstacles under the string; fingers are damped springs
//  body      modes of the braced spruce top + air cavity, computed by tools/body_modes.py
//  air       every piece of the top (and the soundhole) radiates to each microphone
//            with its own distance, delay and angle
//
// The per-sample loops live in kernel/kernel.rs (WebAssembly); this file owns the instrument set-up
// and the player's hands. Runs unchanged in Node (offline render, tests) and in an AudioWorklet (live play).

export const SCALE = 0.65;

// string 1 (high E) .. string 6 (low E). T (N), rho (kg/m), B = EI (N m^2), loss terms: Woodhouse 2004.
// EA (N) is an estimate (static nylon modulus x core area); it only matters for bends and pitch glide.
export const STRINGS = [
  {
    name: 'E4',
    f0: 329.63,
    T: 70.3,
    rho: 0.38e-3,
    B: 130e-6,
    etaF: 40e-5,
    etaB: 2.4e-2,
    etaA: 1.5,
    EA: 1700,
  },
  {
    name: 'B3',
    f0: 246.94,
    T: 53.4,
    rho: 0.52e-3,
    B: 160e-6,
    etaF: 40e-5,
    etaB: 2.0e-2,
    etaA: 1.2,
    EA: 2300,
  },
  { name: 'G3', f0: 196.0, T: 58.3, rho: 0.9e-3, B: 310e-6, etaF: 14e-5, etaB: 2.0e-2, etaA: 1.7, EA: 4000 },
  { name: 'D3', f0: 146.83, T: 71.2, rho: 1.95e-3, B: 51e-6, etaF: 5e-5, etaB: 2.0e-2, etaA: 1.2, EA: 1000 },
  { name: 'A2', f0: 110.0, T: 73.9, rho: 3.61e-3, B: 40e-6, etaF: 7e-5, etaB: 2.5e-2, etaA: 0.9, EA: 1200 },
  { name: 'E2', f0: 82.41, T: 71.6, rho: 6.24e-3, B: 57e-6, etaF: 2e-5, etaB: 2.0e-2, etaA: 1.2, EA: 1500 },
];

// Saddle compensation (m), set the way a luthier does it: a stiff string bent over a fret plays sharp
// (it behaves as if slightly shorter), so each saddle is moved back until fret 12 is in tune.
// Values found by tools/validate.mjs on the simulated strings; the G string needs most, as on real guitars.
export const SADDLE_COMP = [0.00052, 0.0011, 0.00174, 0.00038, 0.00053, 0.00061];
// A steel-string set (light gauge 12-53, phosphor bronze wound), for the same guitar body. Mass from the gauges and
// steel's density; stiffness B from the steel core; tension follows from the pitch (about 100-135 N per string).
// The loss numbers are ESTIMATES (plain steel loses less than nylon in bending; wound strings a little more
// friction): there is no measured table for these like Woodhouse's for nylon. The body is still the classical one,
// so this is "steel strings on our guitar", not a model of a dreadnought.
export const STEEL_STRINGS = [
  {
    name: 'E4',
    f0: 329.63,
    T: 104,
    rho: 0.573e-3,
    B: 85e-6,
    etaF: 25e-5,
    etaB: 0.4e-2,
    etaA: 1.2,
    EA: 14600,
  },
  {
    name: 'B3',
    f0: 246.94,
    T: 104,
    rho: 1.018e-3,
    B: 270e-6,
    etaF: 25e-5,
    etaB: 0.4e-2,
    etaA: 1.2,
    EA: 25900,
  },
  {
    name: 'G3',
    f0: 196.0,
    T: 134,
    rho: 2.095e-3,
    B: 160e-6,
    etaF: 12e-5,
    etaB: 1.0e-2,
    etaA: 1.2,
    EA: 19900,
  },
  {
    name: 'D3',
    f0: 146.83,
    T: 136,
    rho: 3.79e-3,
    B: 200e-6,
    etaF: 10e-5,
    etaB: 1.0e-2,
    etaA: 1.0,
    EA: 22800,
  },
  { name: 'A2', f0: 110.0, T: 133, rho: 6.6e-3, B: 340e-6, etaF: 8e-5, etaB: 1.0e-2, etaA: 0.9, EA: 29300 },
  { name: 'E2', f0: 82.41, T: 116, rho: 10.26e-3, B: 650e-6, etaF: 6e-5, etaB: 1.0e-2, etaA: 0.9, EA: 40500 },
];
export const STEEL_COMP = [0.00262, 0.00487, 0.00311, 0.00373, 0.00525, 0.00889]; // saddle set-back per string, chosen so fret 12 is in tune
export const NFRETS = 19;
export const fretX = (f) => SCALE * (1 - Math.pow(2, -f / 12)); // distance from the nut
// clearance between the resting string and the fret tops (m): 0.5 mm at the nut, 3.2 mm (treble) to 4 mm (bass) at fret 12
export const actionAt = (s, x) => 0.0005 + (0.0032 + 0.00016 * s - 0.0005) * (x / (SCALE / 2));

const TMAX = 1.05; // tension head-room the grid is sized for
const HOLD = 1e9; // a held right-hand contact sits at the top of its pluck envelope (see Guitar.hold)
const CTRL = 32; // samples between control updates (finger motion)
const RING = 4096,
  CHUNK = 128,
  MAXN = 512;
const C_AIR = 344,
  RHO_AIR = 1.21;
const MAXT = 4,
  NTAB = 65536,
  ROUGH_DX = 10e-6;
// winding wire of the three bass strings (m between windings; 0 = plain nylon), high E first. Classical basses are
// wound with silver-plated copper of roughly 0.2-0.33 mm.
const WINDING = [0, 0, 0, 0.0002, 0.00026, 0.00033],
  WINDING_RIPPLE = 0.05,
  FRICTION_RIPPLE = 0.3,
  SADDLE_H = 0.011,
  GUIDE = 0.12;
// how far a fingertip holds the string below its rest line: pressed (g = 1) it goes to the fret with ~4 N;
// as a light guide (g = GUIDE) it only leans on the string, clear of the frets
const OVER = 0.0018;
// A fingertip touches the string before it pushes it down, and its flesh damps the string the whole way to the
// fret (damping Rpress). Without that, pressing a fret set the string ringing with a short slide up to the note
// just before every pluck. The finger sits behind the fret, so this does not shorten the fretted note.
// A lifting finger damps only lightly (R): heavy damping on the lift choked every note that was let go.
// Rpress is a fitted number, chosen so the press is at least 46 dB under the note it prepares.
const fingerDepth = (s, F) => {
  const a = actionAt(s, F.x),
    g = F.g ?? 1,
    light = Math.min(0.00015, 0.3 * a);
  return -(light + (a + OVER - light) * Math.max(0, (g - GUIDE) / (1 - GUIDE)));
};

// The pieces of a hand that strike or rest on the soundboard. mass: what moves with the piece in a tap (kg).
// contact: how long it stays on a hard surface when it lands at 1 m/s (s); the contact stiffness follows from that
// (Hertz-type contact, F = K d^1.5, as for felt and flesh). loss: Hunt-Crossley damping (s/m); flesh hardly bounces
// (restitution about 0.3), a nail does. width: size of the contact patch (m). Drum-stick contacts last 3-8 ms
// (Dahl; Wagner 2006); a bare fingertip is in that range, a nail far shorter, the heel of the hand longer.
export const HAND_PARTS = {
  nail: { mass: 0.01, contact: 0.0007, loss: 0.3, width: 0.003 },
  finger: { mass: 0.015, contact: 0.003, loss: 1.0, width: 0.012 },
  fingers: { mass: 0.045, contact: 0.0035, loss: 1.1, width: 0.045 }, // index, middle and ring landing together
  thumb: { mass: 0.05, contact: 0.005, loss: 1.2, width: 0.022 }, // side of the thumb
  heel: { mass: 0.3, contact: 0.009, loss: 1.4, width: 0.05 }, // heel of the palm, the forearm behind it
};
const hertzK = (P) => 1.25 * P.mass * Math.pow(2.94 / P.contact, 2.5);
// min-jerk motion (Flash & Hogan 1985): how far along a move the hand is at fraction u of its duration, and its speed
export const minJerk = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 - 15 * u + 6 * u * u));
export const minJerkRate = (u) => (u <= 0 || u >= 1 ? 0 : 30 * u * u * (1 - u) * (1 - u));

// Roughness of lacquered wood under skin, as a height profile along the sliding path: close to white (measured skin
// friction noise is "almost white"), a little weaker at the finest scales, with a bump at the fingerprint ridge
// spacing (0.45 mm) and nothing slower than 5 cm (that is the shape of the top, not its roughness). Fixed seed.
function roughness() {
  const n = NTAB,
    re = new Float64Array(n),
    im = new Float64Array(n);
  let sd = 12345;
  const rnd = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let j = 1; j < n / 2; j++) {
    const kap = j / (n * ROUGH_DX),
      ph = 2 * Math.PI * rnd();
    const a =
      ((kap < 20 ? 0 : 1) / Math.sqrt(1 + kap / 4000)) *
      (1 + 1.5 * Math.exp(-0.5 * ((kap - 2222) / 330) ** 2));
    re[j] = a * Math.cos(ph);
    im[j] = a * Math.sin(ph);
    re[n - j] = re[j];
    im[n - j] = -im[j];
  }
  // inverse FFT (radix 2)
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI) / len,
      wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k,
          b = a + len / 2,
          tr = re[b] * cr - im[b] * ci,
          ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  let ss = 0;
  for (let i = 0; i < n; i++) ss += re[i] * re[i];
  const g = 1 / Math.sqrt(ss / n);
  return Float32Array.from(re, (v) => v * g);
}

/** decay rate (1/s) of string partial at frequency f, Woodhouse 2004 eq. 8 */
export function stringDecayTarget(S, f) {
  const w = 2 * Math.PI * f,
    c = Math.sqrt(S.T / S.rho),
    beta = w / c;
  const eta = (S.T * (S.etaF + S.etaA / w) + S.B * S.etaB * beta * beta) / (S.T + S.B * beta * beta);
  return (eta * w) / 2;
}

function solve(A, b) {
  // tiny dense solver
  const n = b.length,
    M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-300) return null;
    for (let r = 0; r < n; r++)
      if (r !== i) {
        const f = M[r][i] / M[i][i];
        for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
      }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** fit sigma(beta) = a0 + a1 beta^2 + a2 beta^4 (what the grid can do) to the measured loss law */
export function fitLoss(S, fmax) {
  const c = Math.sqrt(S.T / S.rho),
    pts = [];
  for (let n = 1; n * S.f0 < fmax; n++) {
    const f = n * S.f0;
    pts.push([(2 * Math.PI * f) / c, stringDecayTarget(S, f)]);
  }
  let best = null;
  for (let mask = 1; mask < 8; mask++) {
    const idx = [0, 1, 2].filter((i) => mask & (1 << i)),
      n = idx.length;
    const A = Array.from({ length: n }, () => new Array(n).fill(0)),
      b = new Array(n).fill(0);
    for (const [beta, sig] of pts) {
      const basis = [1, beta * beta, beta ** 4],
        w = 1 / (sig * sig);
      for (let i = 0; i < n; i++) {
        b[i] += w * basis[idx[i]] * sig;
        for (let j = 0; j < n; j++) A[i][j] += w * basis[idx[i]] * basis[idx[j]];
      }
    }
    const x = solve(A, b);
    if (!x || x.some((v) => v < 0)) continue;
    const a = [0, 0, 0];
    idx.forEach((i, k) => (a[i] = x[k]));
    let err = 0;
    for (const [beta, sig] of pts) err += ((a[0] + a[1] * beta * beta + a[2] * beta ** 4) / sig - 1) ** 2;
    if (!best || err < best.err) best = { a, err: err, rms: Math.sqrt(err / pts.length) };
  }
  return best;
}

class GString {
  constructor(idx, fs, K, comp = true, set = STRINGS, compSet = SADDLE_COMP) {
    // tune by tension, as a player does: keep the measured mass, set T for the pitch
    const L = (this.L = SCALE + (comp === true ? compSet[idx] : Array.isArray(comp) ? comp[idx] : 0));
    const S = { ...set[idx] };
    S.T = S.rho * (2 * L * S.f0) ** 2;
    this.S = S;
    this.idx = idx;
    this.K = K;
    const k = 1 / fs;
    this.k = k;
    const fit = fitLoss(S, Math.min(9000, 0.4 * fs));
    this.loss = fit;
    const [s0, s1, s2] = fit.a;
    const c2 = (S.T * TMAX) / S.rho,
      kap2 = S.B / S.rho;
    const a = c2 * k * k + 4 * s1 * k;
    let h = Math.sqrt(0.5 * (a + Math.sqrt(a * a + 16 * (kap2 * k * k + 4 * s2 * k)))) * 1.003;
    let N = Math.floor(L / h),
      lam2,
      mu2;
    // A coarse grid makes high overtones travel slightly slow. Instead of accepting that, the two grid
    // constants are solved so the grid reproduces the exact stiff-string frequencies at the fundamental
    // and at an overtone near 4 kHz (in between the error is then a fraction of a cent).
    for (; ; N--) {
      h = L / N;
      const exact = (n) => {
        const b = (n * Math.PI) / L;
        return Math.sqrt(S.T / S.rho) * b * Math.sqrt(1 + (kap2 * b * b * S.rho) / S.T);
      };
      const nd = Math.max(2, Math.round(Math.min(4000, 0.2 * fs) / S.f0));
      const row = (n) => {
        const x = (n * Math.PI * h) / (2 * L),
          sx = Math.sin(x) ** 2;
        return [4 * sx, 16 * sx * sx, 4 * Math.sin((exact(n) * k) / 2) ** 2];
      };
      const [a1, b1, r1] = row(1),
        [a2, b2, r2] = row(nd),
        det = a1 * b2 - a2 * b1;
      lam2 = (r1 * b2 - r2 * b1) / det;
      mu2 = (a1 * r2 - a2 * r1) / det;
      if (lam2 * TMAX + 4 * mu2 + (4 * s1 * k) / (h * h) + (16 * s2 * k) / h ** 4 < 0.995) break;
    }
    if (N + 3 > MAXN) throw new Error('sample rate too high for the kernel grid');
    this.N = N;
    this.h = h;
    this.s0k = s0 * k;
    this.mNode = S.rho * h;
    const f64 = (id, a = 0, b = 0, n = MAXN) => new Float64Array(K.mem, K.ptr(id, a, b), n);
    this.yb = [f64(0, idx, 0), f64(0, idx, 1)];
    this.zb = [f64(1, idx, 0), f64(1, idx, 1)];
    this.c0 = f64(3, idx);
    this.cm = f64(4, idx);
    this.cty = f64(5, idx);
    this.ctz = f64(6, idx);
    this.par = f64(7, idx, 0, 16);
    this.par.set([
      N,
      lam2,
      mu2,
      (2 * s1 * k) / (h * h),
      (2 * s2 * k) / h ** 4,
      S.T,
      h,
      S.EA / (L * S.T),
      (k * k) / this.mNode,
      1,
      0,
      0,
      0,
      0,
      0,
      TMAX,
    ]);
    // frets: the string is extrapolated to the fret crown from the two nodes on the bridge side
    const fi = new Int32Array(K.mem, K.ptr(8, idx, 0), NFRETS),
      fa = f64(9, idx, 0, NFRETS),
      fg = f64(10, idx, 0, NFRETS);
    for (let f = 1; f <= NFRETS; f++) {
      const x = fretX(f),
        i1 = Math.ceil(x / h - 1e-9);
      fi[f - 1] = i1 + 1;
      fa[f - 1] = i1 - x / h;
      fg[f - 1] = -actionAt(idx, x);
    }
    this.pl = [];
    for (let j = 0; j < 4; j++)
      this.pl.push({
        p: f64(13, idx, j, 8),
        i: new Int32Array(K.mem, K.ptr(14, idx, j), 16),
        w: f64(15, idx, j, 16),
      });
    this.sq = f64(39, idx, 0, 12); // a fingertip sliding along this string (see kernel)
    this.fingers = []; // left hand
    this.mutes = []; // damping pads (palm, stopping a note)
    this.rebuild();
  }
  get y() {
    return this.yb[this.K.cur[this.idx]];
  }
  get z() {
    return this.zb[this.K.cur[this.idx]];
  }
  get tfac() {
    return this.par[9];
  }
  get contact() {
    return this.K.contact[this.idx];
  }

  weights(x, width) {
    // spread a contact of given width (m) centred at x over nodes
    const h = this.h,
      N = this.N;
    let out = [];
    if (width < 2 * h) {
      // narrower than the grid: linear interpolation onto 2 nodes
      const i = Math.min(N - 2, Math.max(1, Math.floor(x / h))),
        a = Math.min(1, Math.max(0, x / h - i));
      out.push([i, 1 - a], [i + 1, a]);
    } else {
      let sum = 0;
      for (
        let i = Math.max(1, Math.ceil((x - width / 2) / h));
        i <= Math.min(N - 1, Math.floor((x + width / 2) / h));
        i++
      ) {
        const w = 0.5 * (1 + Math.cos((2 * Math.PI * (i * h - x)) / width));
        out.push([i, w]);
        sum += w;
      }
      out.forEach((o) => (o[1] /= sum));
    }
    out = out.filter((o) => o[0] >= 1 && o[0] <= N - 1);
    return out.slice(0, 16);
  }

  rebuild() {
    // per-node coefficients from all contacts currently on the string
    const n = this.N + 3,
      k = this.k,
      m = this.mNode;
    const sg = new Float64Array(n).fill(this.s0k),
      pa = new Float64Array(n),
      ty = new Float64Array(n),
      tz = new Float64Array(n);
    let foff = 0; // frets hidden under a fingertip are out of play
    let zpin = -1,
      zx = -1,
      zt = 0; // the fret the bridge-most pressing finger holds the string on
    for (const F of this.fingers) {
      if (F.p <= 0) continue;
      const on = Math.min(1, 3 * F.p);
      if (!F.touch && F.p > 0.5 && (F.g ?? 1) > 0.5 && F.x > zx) {
        let f = 1;
        while (f < NFRETS && fretX(f) < F.x - 1e-6) f++;
        zpin = f - 1;
        zx = F.x;
        zt = F.z;
      }
      let pad = this.weights(F.x, F.width);
      if (!F.touch) {
        // a fretting finger sits behind its fret: it must not reach nodes on the sounding side
        let f = 1;
        while (f < NFRETS && fretX(f) < F.x - 1e-6) f++;
        const lim = fretX(f) - 1e-9,
          kept = pad.filter(([i]) => i * this.h < lim);
        pad = kept.length ? kept : [[Math.max(1, Math.ceil(lim / this.h) - 1), 1]];
        const sum = pad.reduce((a, o) => a + o[1], 0);
        pad = pad.map(([i, w]) => [i, w / sum]);
      }
      if (!F.touch) {
        // a fret right behind the fingertip cannot be told apart from it on the grid: the finger wins
        const lo = pad[0][0] - 1,
          hi = pad[pad.length - 1][0] + 1;
        for (let f = 1; f <= NFRETS; f++) {
          const i1 = Math.ceil(fretX(f) / this.h - 1e-9);
          if (fretX(f) < F.x && i1 <= hi && i1 + 1 >= lo) foff |= 1 << (f - 1);
        }
      }
      for (const [i, w] of pad) {
        const K = F.touch ? 0 : F.K * on * w,
          R = (F.touch ? F.Rtouch : F.pT > 0 ? F.Rpress : F.R * on) * w;
        sg[i + 1] += (R * k) / (2 * m);
        const a = (K * k * k) / (2 * m);
        pa[i + 1] += a;
        ty[i + 1] += a * F.p * F.depthY;
        tz[i + 1] += a * F.z;
      }
    }
    for (const P of this.pl)
      if (P.p[0] && P.p[7]) for (let j = 0; j < P.p[6]; j++) sg[P.i[j] + 1] += (P.R * P.w[j] * k) / (2 * m);
    for (const M of this.mutes)
      for (const [i, w] of this.weights(M.x, M.width)) sg[i + 1] += (M.R * M.amt * w * k) / (2 * m);
    this.K.foff[this.idx] = foff;
    this.K.zpin[this.idx] = zpin;
    this.K.zt[this.idx] = zt;
    for (let i = 0; i < n; i++) {
      this.c0[i] = 1 / (1 + sg[i] + pa[i]);
      this.cm[i] = 1 - sg[i] + pa[i];
      this.cty[i] = 2 * ty[i];
      this.ctz[i] = 2 * tz[i];
    }
  }
}

export class Guitar {
  /** wasm: the bytes (or a compiled WebAssembly.Module) of src/kernel.wasm */
  constructor(fs, body, wasm, opts = {}) {
    this.fs = fs;
    this.k = 1 / fs;
    this.body = body;
    this.n = 0;
    const mod = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm);
    const ex = new WebAssembly.Instance(mod, {}).exports;
    const K = (this.K = { mem: ex.memory.buffer, ptr: ex.ptr, process: ex.process });
    K.cur = new Uint32Array(K.mem, K.ptr(2, 0, 0), 6);
    K.contact = new Uint32Array(K.mem, K.ptr(11, 0, 0), 6);
    K.dirty = new Uint32Array(K.mem, K.ptr(12, 0, 0), 6);
    K.foff = new Uint32Array(K.mem, K.ptr(32, 0, 0), 6);
    K.zpin = new Int32Array(K.mem, K.ptr(33, 0, 0), 6);
    K.zt = new Float64Array(K.mem, K.ptr(34, 0, 0), 6);
    const f64 = (id, a = 0, n = 192) => new Float64Array(K.mem, K.ptr(id, a, 0), n);
    const f32 = (id, a = 0, n = 96) => new Float32Array(K.mem, K.ptr(id, a, 0), n);
    const steel = opts.strings === 'steel'; // opts.strings: 'nylon' (default) or 'steel'; opts.compensate: false, or six saddle offsets (m)
    this.strings = STRINGS.map(
      (_, i) =>
        new GString(
          i,
          fs,
          K,
          opts.compensate ?? true,
          steel ? STEEL_STRINGS : STRINGS,
          steel ? STEEL_COMP : SADDLE_COMP,
        ),
    );
    const nm = (this.nm = Math.min(body.n, opts.maxModes || body.n));
    this.q = f64(16);
    const c1 = f64(18),
      omg = f64(19),
      ig = f64(20),
      pvel = f64(23);
    for (let m = 0; m < nm; m++) {
      const w = 2 * Math.PI * body.f[m],
        g = (w * this.k) / (2 * body.Q[m]);
      c1[m] = 2 - 4 * Math.sin((w * this.k) / 2) ** 2; // exact resonance frequency on the time grid
      omg[m] = 1 - g;
      ig[m] = 1 / (1 + g);
    }
    for (let s = 0; s < 6; s++) {
      const py = f64(21, s),
        pz = f64(22, s);
      for (let m = 0; m < nm; m++) {
        const a = (body.angle_deg[m] * Math.PI) / 180;
        py[m] = body.phi_saddle[s][m] * Math.cos(a);
        pz[m] = body.phi_saddle[s][m] * Math.sin(a);
        if (s === 2 || s === 3) pvel[m] += 0.5 * py[m];
      }
    }
    this.np = body.patches.length;
    for (let j = 0; j < this.np; j++) f32(24, j, 192).set(body.patch_vol[j].slice(0, nm));
    this.bp = f64(25, 0, 16);
    // 0 nm, 1 np, 2 k, 3 in-plane bridge mobility (m/s/N, ~18 dB under the normal one: Woodhouse 2004 fig 10), 4 coupled?
    this.bp.set([
      nm,
      this.np,
      this.k,
      opts.rigid ? 0 : 1.3e-3,
      opts.rigid ? 0 : 1,
      Math.exp((-2 * Math.PI * 350) / fs), // above ~350 Hz the body starts to baffle / shadow its own sound
      1 - (2 * Math.PI * 20) / fs,
      0,
      0,
      RHO_AIR / (4 * Math.PI),
      fs,
    ]);
    this.micBuf = [];
    for (let i = 0; i < 6; i++)
      this.micBuf.push({ d: f32(26, i), g1: f32(27, i), g2: f32(28, i), g3: f32(29, i) });
    this.outBuf = [];
    for (let i = 0; i < 8; i++) this.outBuf.push(f32(31, i, CHUNK));
    this.mics = [];
    this.events = [];
    // hands on the top (kernel slots) and the roughness the skin slides over
    this.taps = [];
    for (let t = 0; t < MAXT; t++)
      this.taps.push({ w: f64(35, t), wd: f64(36, t), p: f64(37, t, 24), glide: null });
    const tab = new Float32Array(K.mem, K.ptr(38, 0, 0), NTAB);
    tab.set(roughness());
    // a pull along a string reaches the top through the saddle, which stands SADDLE_H above it: it rocks the bridge
    if (body.tap)
      for (let s = 0; s < 6; s++) {
        const a = this.topShape(body.x_saddle + 0.0125, body.saddle_y[s], 0),
          b = this.topShape(body.x_saddle - 0.0125, body.saddle_y[s], 0),
          w = f64(40, s);
        for (let m = 0; m < nm; m++) w[m] = (SADDLE_H * (a[m] - b[m])) / 0.025;
      }
    this.setMics(opts.mics || [{ pos: [0.2, 0, 0.4], axis: [0, 0, -1], a: 1 }]);
  }

  // ---- microphones: positions in guitar coordinates (x along the body from the neck joint, y across, z out of the top)
  setMics(mics) {
    this.mics = mics.slice(0, 6);
    this.bp[7] = this.mics.length;
    this.mics.forEach((M, mi) => {
      const o = this.micBuf[mi],
        a = M.a ?? 1,
        ax = M.axis || [0, 0, -1];
      for (let j = 0; j < this.np; j++) {
        const P = this.body.patches[j],
          dx = P[0] - M.pos[0],
          dy = P[1] - M.pos[1],
          dz = 0 - M.pos[2];
        const R = Math.max(0.03, Math.hypot(dx, dy, dz));
        const cosPsi = (dx * ax[0] + dy * ax[1] + dz * ax[2]) / R; // angle off the mic axis
        const cosTh = -dz / R; // angle off the soundboard normal
        const pol = a + (1 - a) * cosPsi;
        o.d[j] = Math.min(RING - 4, (R / C_AIR) * this.fs);
        o.g1[j] = pol / R;
        o.g2[j] = (pol * cosTh) / R;
        o.g3[j] = ((1 - a) * cosPsi * C_AIR) / (R * R);
      }
    });
  }

  // ---- playing ----------------------------------------------------------
  at(t, fn) {
    // schedule fn at absolute time t (s)
    const ev = { n: Math.round(t * this.fs), fn };
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].n > ev.n) i--;
    this.events.splice(i, 0, ev);
  }
  get time() {
    return this.n / this.fs;
  }

  /** pluck string s (0 = high E). from: metres from the saddle. force in N. angle: degrees out of the plane of the top
   *  (+ pulls away from the top, - pushes toward the frets). nail 0..1: 0 = soft flesh, 1 = nail / pick. */
  pluck(s, o = {}) {
    const S = this.strings[s],
      nail = o.nail ?? 0.5;
    const from = o.from ?? 0.13,
      F = o.force ?? 1.0,
      ang = ((o.angle ?? 30) * Math.PI) / 180;
    // how fast the string leaves the finger decides how bright the note is. Measured on guitarists: about 0.5 ms for a
    // fingertip (Pavlidou), 0.4 ms in Derveaux et al.; a nail is quicker, a plectrum (o.pick) quicker still.
    const width = o.width ?? (o.pick ? 0.0008 : 0.01 - 0.0085 * nail),
      rel = o.release ?? (o.pick ? 0.00008 : 0.0007 - 0.0005 * nail),
      ramp = o.ramp ?? 0.012;
    const P = S.pl.find((P) => !P.p[0]) || S.pl[0];
    const w = S.weights(S.L - from, width);
    w.forEach(([i, wt], j) => {
      P.i[j] = i;
      P.w[j] = wt;
    });
    P.R = o.R ?? 1.2; // the fingertip rests on the string while it loads it: damps what was ringing
    P.p.set([
      1,
      0,
      Math.max(2, Math.round(ramp * this.fs)),
      Math.max(2, Math.round(rel * this.fs)),
      F * Math.sin(ang),
      F * Math.cos(ang) * (o.dir ?? 1),
      w.length,
      1,
    ]);
    S.rebuild();
  }
  /** a fingertip held against string s at `from` m from the saddle (live touch). It damps the string while it rests there.
   *  holdForce pushes it (N, y out of the top, z across); holdRelease lets the string slip off over `rel` seconds. */
  hold(s, from, o = {}) {
    const S = this.strings[s],
      width = o.width ?? 0.01 - 0.0085 * (o.nail ?? 0.5);
    const P = S.pl.find((P) => !P.p[0]) || S.pl[0],
      w = S.weights(S.L - from, width);
    w.forEach(([i, wt], j) => {
      P.i[j] = i;
      P.w[j] = wt;
    });
    P.R = o.R ?? 1.2;
    P.p.set([1, HOLD - 1e6, HOLD, 2, 0, 0, w.length, 1]);
    S.rebuild();
    return P;
  }
  holdForce(P, fy, fz) {
    P.p[4] = fy;
    P.p[5] = fz;
    P.p[1] = HOLD - 1e6;
  }
  holdRelease(P, rel) {
    P.p[1] = HOLD - 1e6;
    P.p[2] = P.p[1] + 1;
    P.p[3] = Math.max(2, Math.round(rel * this.fs));
  }
  /** stiffness a fingertip meets pushing string s sideways at `from` m from the saddle: the flesh in series with the string */
  pushStiffness(s, from) {
    const S = this.strings[s],
      x = Math.min(Math.max(from, 0.01), S.L - 0.01),
      k = (S.S.T * S.L) / (x * (S.L - x));
    return 1 / (1 / 2000 + 1 / k);
  }
  /** left hand: stop string s at fret f (0 = open). opts.touch = light touch on the string (natural harmonic). */
  fret(s, f, o = {}) {
    const S = this.strings[s];
    // (o.keep: the other fingers on this string stay down, as when a second finger lands above a held one)
    if (!o.keep)
      for (const F of S.fingers)
        if (F.fret !== f || !!o.touch !== F.touch) {
          F.pT = 0;
          F.rate = 1 / (o.lift ?? 0.03);
        }
    if (f > 0) {
      let F = S.fingers.find((F) => F.fret === f && !!F.touch === !!o.touch);
      const x = o.touch ? fretX(f) : fretX(f) - Math.min(0.009, (fretX(f) - fretX(f - 1)) * 0.4);
      // fingertip flesh: stiffness in the range measured on players' fingers (Chadefaux et al. 2013: 0.3-1.8 kN/m)
      if (!F) {
        F = {
          fret: f,
          x,
          u: 0,
          p: 0,
          z: 0,
          zT: 0,
          width: 0.012,
          K: 3000,
          R: 3.0,
          Rpress: 240,
          Rtouch: 0.25,
          touch: !!o.touch,
        };
        S.fingers.push(F);
      }
      if (F.sl || (F.g !== undefined && F.g < 1)) {
        F.gT = 1;
        F.gRate = 1 / (o.time ?? 0.025);
      } // a finger that was dragging along the string presses down where it is
      else {
        F.g = F.gT = 1;
        F.x = x;
      }
      F.depthY = o.touch ? 0 : fingerDepth(s, F); // the flesh gives ~1.3 mm, leaving ~4 N on the string
      F.pT = 1;
      F.rate = 1 / (o.time ?? 0.025);
    }
  }
  hammer(s, f) {
    this.fret(s, f, { time: 0.006 });
  }
  /** pull-off: the fretting finger flicks sideways as it leaves; a finger at toFret (if any) stays or lands */
  pullOff(s, toFret = 0, flick = 0.0025) {
    const S = this.strings[s];
    if (toFret > 0) this.fret(s, toFret, { keep: true });
    for (const F of S.fingers)
      if (F.fret !== toFret) {
        F.zT = flick;
        F.zRate = flick / 0.005;
        F.pT = 0;
        F.rate = 1 / 0.012;
        F.delay = 0.005;
      }
  }
  /** push the fretted string sideways by z metres (bend / vibrato) */
  bend(s, z, time = 0.08) {
    for (const F of this.strings[s].fingers)
      if (F.pT > 0) {
        F.zT = z;
        F.zRate = Math.abs(z - F.z) / time + 1e-9;
      }
  }
  /** slide the pressed finger to another fret. o.load: the share of its pressing force the finger keeps while it travels
   *  (a player eases off in a legato slide: about half the press still keeps the string on the frets; default 1) */
  slide(s, f, time = 0.12, delay = 0, o = {}) {
    for (const F of this.strings[s].fingers)
      if (F.pT > 0 && !F.touch) {
        const to = fretX(f) - Math.min(0.009, (fretX(f) - fretX(f - 1)) * 0.4),
          n0 = this.n + Math.round(delay * this.fs);
        F.sl = { from: F.x, to, n0, n1: n0 + Math.max(CTRL, Math.round(time * this.fs)), load: o.load ?? 1 };
        F.fret = f; // smooth start and stop, like any hand movement
      }
  }
  /** the pressing finger on string s eases off to a light touch and rides along the string to fret f (a guide finger
   *  in a change of position). The note stops; on a wound string the skin is heard running over the windings.
   *  It stays resting there until fret(s, f) presses it down again or fret(s, 0) lifts it.
   *  o.touch: what the eased finger still leans on the string with (N, default 1). o.lead: seconds the finger eases off
   *  before the hand starts to move (a player lightens the finger first, then shifts). */
  drag(s, f, time = 0.2, ease = 0.025, o = {}) {
    for (const F of this.strings[s].fingers)
      if (F.pT > 0 && !F.touch) {
        F.gT = GUIDE;
        F.gRate = 1 / ease;
        F.guideN = o.touch ?? 1;
      }
    this.slide(s, f, time, o.lead ?? 0);
  }
  /** lift a finger that is resting lightly on string s (the end of a guide) */
  liftGuides(s, lift = 0.03) {
    for (const F of this.strings[s].fingers)
      if (F.gT !== undefined && F.gT < 1) {
        F.pT = 0;
        F.rate = 1 / lift;
      }
  }
  /** damp a string with the flesh of a finger for `time` seconds (stopping a note) */
  mute(s, time = 0.06, from = 0.13) {
    const S = this.strings[s],
      M = { x: S.L - from, width: 0.012, R: 2.5, amt: 1, left: Math.round(time * this.fs) };
    S.mutes.push(M);
    S.rebuild();
  }
  /** rest the side of the hand on all strings next to the saddle. amt 0..1 */
  palm(amt) {
    for (const S of this.strings) {
      S.mutes = S.mutes.filter((M) => !M.palm);
      if (amt > 0) S.mutes.push({ x: S.L - 0.022, width: 0.03, R: 1.5, amt, palm: true, left: Infinity });
      S.rebuild();
    }
  }

  // ---- hands on the soundboard ---------------------------------------------
  /** shape of every mode under a contact patch of the given width centred at (x, y) on the top (guitar coordinates) */
  topShape(x, y, width = 0.012, out = new Float64Array(this.nm)) {
    const T = this.body.tap,
      g = T.g,
      pts = [];
    const step = Math.max(0.006, width / 4),
      r = width / 2;
    if (width <= step) pts.push([x, y]);
    else
      for (let a = -r; a <= r + 1e-9; a += step)
        for (let b = -r; b <= r + 1e-9; b += step)
          if (a * a + b * b <= r * r + 1e-9) pts.push([x + a, y + b]);
    out.fill(0);
    for (const [px, py] of pts) {
      const fx = px / g,
        fy = (py - T.y0) / g,
        i = Math.floor(fx),
        j = Math.floor(fy),
        a = fx - i,
        b = fy - j;
      if (i < 0 || j < 0 || i >= T.nx - 1 || j >= T.ny - 1) continue;
      const c = [
        [i * T.ny + j, (1 - a) * (1 - b)],
        [(i + 1) * T.ny + j, a * (1 - b)],
        [i * T.ny + j + 1, (1 - a) * b],
        [(i + 1) * T.ny + j + 1, a * b],
      ];
      for (const [q, wq] of c) if (wq > 0) for (let m = 0; m < this.nm; m++) out[m] += wq * T.shapes[m][q];
    }
    for (let m = 0; m < this.nm; m++) out[m] /= pts.length;
    return out;
  }
  /** is (x, y) on the wood of the top (not past the edge, not over the soundhole)? */
  onTop(x, y) {
    const V = this.body.viz,
      i = Math.round(x / V.g),
      j = Math.round((y - V.y0) / V.g);
    return i >= 0 && j >= 0 && i < V.nx && j < V.ny && V.mask[i * V.ny + j] === 1;
  }
  /** A piece of the hand arrives on the top at (x, y) moving at v m/s. part: a name from HAND_PARTS or its numbers.
   *  rest: force (N) the arm keeps pressing with after the impact: 0 = the hand bounces off and the top rings,
   *  more = it stays down and damps the top. Returns the slot, to slide or lift it later. */
  tap(o = {}) {
    const P = typeof o.part === 'object' ? o.part : HAND_PARTS[o.part || 'finger'];
    let t = this.taps.findIndex((T) => !T.p[0] && !T.glide);
    if (t < 0) t = 0;
    const T = this.taps[t],
      [x, y] = o.at || [0.4, 0.05],
      hold = o.rest || 0;
    this.topShape(x, y, o.width ?? P.width, T.w);
    let u = 0;
    for (let m = 0; m < this.nm; m++) u += T.w[m] * this.q[m];
    T.p.fill(0);
    T.glide = null;
    T.at = [x, y];
    T.width = o.width ?? P.width;
    T.part = P;
    T.p.set([1, u, -(o.v ?? 1), P.mass, o.K ?? hertzK(P), P.loss, hold, hold, 1]);
    T.p[18] = hold > 0 ? 0 : 1;
    T.p[20] = o.armDamping ?? 30; // a hand held down is backed by the arm, which is not springy: endpoint damping of a human arm is 10-40 N s/m
    return t;
  }
  /** change how hard a resting hand presses (N) over `time` seconds; 0 lifts it off */
  press(t, force, time = 0.03) {
    const p = this.taps[t].p;
    if (!p[0]) return;
    p[7] = force;
    p[8] = Math.abs(force - p[6]) / Math.max(1, time * this.fs) + 1e-12;
    if (force <= 0) p[18] = 1;
  }
  /** slide a resting hand over the top to (x, y), taking `time` seconds (smooth start and stop). The skin runs over
   *  the roughness of the wood: that is the soft dragging sound, higher and louder the faster the hand moves. */
  glide(t, to, time) {
    const T = this.taps[t];
    if (!T.p[0]) return;
    T.glide = {
      from: T.at.slice(),
      to,
      n0: this.n,
      n1: this.n + Math.max(CTRL, Math.round(time * this.fs)),
      next: new Float64Array(this.nm),
    };
  }
  controlTaps() {
    for (const T of this.taps) {
      if (T.p[0] && T.p[18] && T.p[6] === 0 && T.p[7] === 0 && T.p[9] === 0 && T.p[12] > 0 && !T.glide)
        T.p[0] = 0; // lifted clear of the top
      const G = T.glide;
      if (!G) continue;
      if (!T.p[0]) {
        T.glide = null;
        continue;
      }
      const dur = (G.n1 - G.n0) / this.fs,
        u1 = Math.min(1, (this.n + CTRL - G.n0) / (G.n1 - G.n0)),
        s1 = minJerk(u1),
        um = Math.min(1, (this.n + CTRL / 2 - G.n0) / (G.n1 - G.n0));
      const dist = Math.hypot(G.to[0] - G.from[0], G.to[1] - G.from[1]),
        v = (dist / dur) * minJerkRate(um);
      const x = G.from[0] + (G.to[0] - G.from[0]) * s1,
        y = G.from[1] + (G.to[1] - G.from[1]) * s1;
      this.topShape(x, y, T.width, G.next);
      for (let m = 0; m < this.nm; m++) T.wd[m] = (G.next[m] - T.w[m]) / CTRL;
      T.p[16] = CTRL;
      T.at = [x, y];
      // roughness noise: its level grows as speed^0.75 (Le Bot et al., measured on rubbed rough surfaces);
      // 0.4% of the load at 0.1 m/s is the one free number here, set so a soft slide sits about 30 dB under a plucked note at a close microphone
      T.p[15] = v / this.fs / ROUGH_DX;
      T.p[13] = (T.rough ?? 0.004) * Math.pow(v / 0.1, 0.75);
      if (this.n + CTRL >= G.n1) {
        T.glide = null;
        T.p[13] = 0;
        T.p[15] = 0;
      }
    }
  }

  control() {
    const dt = CTRL / this.fs;
    if (this.onControl) this.onControl(dt);
    this.controlTaps();
    for (const S of this.strings) {
      let dirty = this.K.dirty[S.idx] !== 0,
        sq = false;
      this.K.dirty[S.idx] = 0;
      for (let i = 0; i < S.fingers.length; i++) {
        const F = S.fingers[i];
        if (F.delay > 0) {
          F.delay -= dt;
        } else if (F.u !== F.pT) {
          const d = F.rate * dt;
          F.u = F.u < F.pT ? Math.min(F.pT, F.u + d) : Math.max(F.pT, F.u - d);
          F.p = F.u * F.u * (3 - 2 * F.u);
          dirty = true; // eased: a finger does not start or stop instantly
        }
        if (F.z !== F.zT) {
          const d = (F.zRate || 1) * dt;
          F.z = F.z < F.zT ? Math.min(F.zT, F.z + d) : Math.max(F.zT, F.z - d);
          dirty = true;
        }
        if (F.gT !== undefined && F.g !== F.gT) {
          const d = (F.gRate || 40) * dt;
          F.g = F.g < F.gT ? Math.min(F.gT, F.g + d) : Math.max(F.gT, F.g - d);
          F.depthY = fingerDepth(S.idx, F);
          dirty = true;
        }
        if (F.sl && this.n + CTRL > F.sl.n0) {
          const G = F.sl,
            u1 = Math.min(1, (this.n + CTRL - G.n0) / (G.n1 - G.n0)),
            um = Math.min(1, (this.n + CTRL / 2 - G.n0) / (G.n1 - G.n0));
          F.x = G.from + (G.to - G.from) * minJerk(u1);
          F.depthY = fingerDepth(S.idx, F);
          dirty = true;
          const v = (Math.abs(G.to - G.from) / ((G.n1 - G.n0) / this.fs)) * minJerkRate(um);
          if (!F.touch && F.p > 0 && v > 0) {
            sq = true;
            this.squeak(S, F, v);
          }
          if (u1 >= 1) F.sl = null;
        }
        if (F.u <= 0 && F.pT <= 0) {
          S.fingers.splice(i, 1);
          i--;
          dirty = true;
        }
      }
      for (let i = 0; i < S.mutes.length; i++) {
        const M = S.mutes[i];
        M.left -= CTRL;
        if (M.left <= 0) {
          S.mutes.splice(i, 1);
          i--;
          dirty = true;
        }
      }
      if (!sq) {
        S.sq[0] = 0;
        S.sq[8] = 0;
        S.sq[9] = 0;
      }
      if (dirty) S.rebuild();
    }
  }
  /** skin sliding along a string at v m/s. The fingertip's load rides over the windings (bass strings) and over the
   *  fine roughness of skin on the string. Load: about 4 N for a finger pressed to the fret, F.guideN (default 1 N) for a guide finger that has eased off.
   *  One free number: how much of the load turns into the bumping force (WINDING_RIPPLE). */
  squeak(S, F, v) {
    const q = S.sq,
      g = F.g ?? 1,
      L0 = F.guideN ?? 1,
      load =
        (L0 + ((4.0 - L0) * Math.max(0, g - GUIDE)) / (1 - GUIDE)) * F.p * (g >= 1 && F.sl ? F.sl.load : 1),
      d = WINDING[S.idx],
      i = Math.min(S.N - 2, Math.max(1, Math.floor(F.x / S.h)));
    const fade = Math.min(1, v / 0.03);
    q[3] = i;
    q[4] = Math.min(1, Math.max(0, F.x / S.h - i));
    q[7] = v / this.fs / ROUGH_DX;
    const along = FRICTION_RIPPLE * load * fade * (F.x / S.L); // the share of the pull that the saddle end of the string takes
    if (d) {
      q[0] = WINDING_RIPPLE * load * fade;
      q[8] = along;
      q[2] = Math.min(0.45, v / this.fs / d);
      q[5] = 0.5;
    } else {
      q[0] = 0.1 * WINDING_RIPPLE * load * fade;
      q[8] = 0.1 * along;
      q[1] = 0.5;
      q[2] = 0;
      q[5] = 1;
    } // plain nylon: smooth, only a faint hiss
  }

  /** advance n samples. out[c] are Float32Arrays: one per mic (Pa, direct sound), then the room feed
   *  (Pa at 1 m, the guitar seen as one point), then the bridge velocity (m/s, like a contact pickup). */
  process(n, out, off = 0) {
    const nc = Math.min(out.length, this.mics.length + 2);
    n = Math.floor(n);
    let done = 0;
    while (done < n) {
      while (this.events.length && this.events[0].n <= this.n) this.events.shift().fn(this);
      if (this.n % CTRL === 0) this.control();
      let m = Math.min(n - done, CTRL - (this.n % CTRL), CHUNK);
      if (this.events.length) m = Math.min(m, Math.max(1, this.events[0].n - this.n));
      this.K.process(m);
      for (let c = 0; c < nc; c++)
        if (out[c]) out[c].set(m === CHUNK ? this.outBuf[c] : this.outBuf[c].subarray(0, m), off + done);
      done += m;
      this.n += m;
    }
  }

  /** the instrument's state for a display: string displacements (m) and the top's modal amplitudes */
  snapshot(points = 48) {
    const strings = this.strings.map((S) => {
      const y = new Float32Array(points),
        z = new Float32Array(points),
        Y = S.y,
        Z = S.z;
      for (let i = 0; i < points; i++) {
        const x = (i / (points - 1)) * S.N,
          i0 = Math.min(S.N - 1, Math.floor(x)),
          a = x - i0;
        y[i] = Y[i0 + 1] * (1 - a) + Y[i0 + 2] * a;
        z[i] = Z[i0 + 1] * (1 - a) + Z[i0 + 2] * a;
      }
      return { y, z, contact: S.contact, tfac: S.tfac };
    });
    return { strings, q: Float32Array.from(this.q.subarray(0, Math.min(this.nm, this.body.viz.n))) };
  }
}
