// Checks the simulated guitar against published measurements and textbook physics, and prints a report.
// Run it with `fz validate` (or node instruments/physics/guitar/tools/validate.mjs). Exits 1 when a check fails.
import fs from 'node:fs';
import { Guitar, STRINGS, SCALE, stringDecayTarget, HAND_PARTS } from '../src/engine.js';
import { Hands, LIMITS } from '../src/hands.js';
import { tracks as firstLight } from '../../../../songs/first_light.js';
import { tracks as knock } from '../../../../songs/knock.js';
import { defaultMics, micsForEngine, roomIR, eyringRT, measureRT, BANDS, toWorld } from '../src/studio.js';
import { spectrum, peakIn, cents, db } from '../src/util.js';
const here = (p) => new URL(p, import.meta.url);
const body = JSON.parse(fs.readFileSync(here('../data/body.json'))),
  wasm = fs.readFileSync(here('../kernel/kernel.wasm'));
const FS = 48000,
  R = [],
  say = (name, got, want, ok) => {
    R.push({ name, got, want, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}\n      got: ${got}\n      ref: ${want}`);
  };
function run(sec, setup, opts = {}) {
  const g = new Guitar(FS, body, wasm, opts),
    n = Math.round(sec * FS),
    ch = [0, 1, 2].map(() => new Float32Array(n));
  setup(g);
  g.process(n, ch);
  return { mic: ch[0], src: ch[1], pick: ch[2], g };
}
// decay rate (1/s) of the partial near f: least-squares slope of log amplitude over short frames
function decayOf(x, f, t0, t1) {
  const pts = [],
    w = Math.round(0.12 * FS);
  for (let t = t0; t + 0.12 < t1; t += 0.06) {
    let re = 0,
      im = 0;
    const o = Math.round(t * FS);
    for (let i = 0; i < w; i++) {
      const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / w),
        ph = (2 * Math.PI * f * i) / FS;
      re += x[o + i] * h * Math.cos(ph);
      im -= x[o + i] * h * Math.sin(ph);
    }
    pts.push([t, Math.log(Math.hypot(re, im) + 1e-300)]);
  }
  const n = pts.length,
    sx = pts.reduce((a, p) => a + p[0], 0),
    sy = pts.reduce((a, p) => a + p[1], 0),
    sxx = pts.reduce((a, p) => a + p[0] * p[0], 0),
    sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
  return -(n * sxy - sx * sy) / (n * sxx - sx * sx);
}

// 1 tuning ------------------------------------------------------------------
{
  const worst = { open: 0, f12: 0, low: 0 };
  for (const [fret, key] of [
    [0, 'open'],
    [12, 'f12'],
    [1, 'low'],
    [5, 'low'],
  ])
    for (let s = 0; s < 6; s++) {
      const o = run(
        2,
        (g) => {
          g.fret(s, fret);
          g.at(0.05, () => g.pluck(s, { force: 0.5 }));
        },
        { rigid: true },
      );
      const ref = STRINGS[s].f0 * 2 ** (fret / 12),
        p = peakIn(spectrum(o.pick, FS, 0.3 * FS, 1.5 * FS), ref * 0.95, ref * 1.05);
      worst[key] = Math.max(worst[key], Math.abs(cents(p.f, ref)));
    }
  say(
    'Tuning of the strings alone (bridge held still)',
    `open ${worst.open.toFixed(2)} c, fret 12 ${worst.f12.toFixed(2)} c, frets 1 and 5 up to +${worst.low.toFixed(1)} c`,
    'open and 12th fret exact; low frets a few cents sharp on a real guitar (string stiffness, worst on G)',
    worst.open < 0.5 && worst.f12 < 1 && worst.low < 5,
  );
}

// 2 string damping vs Woodhouse's measured law --------------------------------
{
  const rows = [];
  let worst = 0;
  for (const s of [0, 2, 5]) {
    const S = STRINGS[s],
      o = run(3.2, (g) => g.at(0.02, () => g.pluck(s, { force: 0.3, from: 0.037, nail: 1, angle: 90 })), {
        rigid: true,
      });
    for (const n of [1, 2, 3, 5, 8, 12, 16]) {
      const f =
        n * S.f0 * Math.sqrt(1 + (S.B * ((n * Math.PI) / SCALE) ** 2) / (S.rho * (2 * SCALE * S.f0) ** 2));
      if (f > 6000) continue;
      const got = decayOf(o.pick, f, 0.25, n > 8 ? 1.2 : 3.0),
        want = stringDecayTarget(S, f);
      rows.push(`${S.name} n=${n}: ${(6.91 / got).toFixed(2)}s/${(6.91 / want).toFixed(2)}s`);
      worst = Math.max(worst, Math.abs(Math.log(got / want)));
    }
  }
  say(
    'How long each overtone rings (T60, simulated/measured law)',
    rows.join('  '),
    'Woodhouse 2004 eq. 8 with his measured loss numbers for nylon strings',
    worst < Math.log(1.6),
  );
}

// 3 inharmonicity -------------------------------------------------------------
{
  const s = 2,
    S = STRINGS[s],
    o = run(1.6, (g) => g.at(0.02, () => g.pluck(s, { force: 0.4, from: 0.03, nail: 1 })), { rigid: true });
  const sp = spectrum(o.pick, FS, 0.1 * FS, 1.4 * FS),
    T = S.rho * (2 * SCALE * S.f0) ** 2,
    rows = [];
  let worst = 0;
  const f1 = peakIn(sp, S.f0 * 0.97, S.f0 * 1.03).f;
  for (const n of [5, 10, 15, 20]) {
    const th =
      n *
      Math.sqrt((1 + (S.B * ((n * Math.PI) / SCALE) ** 2) / T) / (1 + (S.B * (Math.PI / SCALE) ** 2) / T));
    const p = peakIn(sp, f1 * th * 0.985, f1 * th * 1.015);
    const c = cents(p.f / f1, n),
      ct = cents(th, n);
    rows.push(`n=${n}: +${c.toFixed(1)} c (theory +${ct.toFixed(1)})`);
    worst = Math.max(worst, Math.abs(c - ct));
  }
  say(
    'Overtones of the stiff G string go progressively sharp',
    rows.join('  '),
    'f_n = n f0 sqrt(1 + B n^2 pi^2 / T L^2), B from Woodhouse',
    worst < 4,
  );
}

// 4 where you pluck decides which overtones are missing ----------------------
{
  const s = 4,
    S = STRINGS[s],
    o = run(1.0, (g) => g.at(0.02, () => g.pluck(s, { force: 0.5, from: SCALE / 5, nail: 1, angle: 90 })), {
      rigid: true,
    });
  const sp = spectrum(o.pick, FS, 0.06 * FS, 0.5 * FS),
    a = (n) => db(peakIn(sp, n * S.f0 * 0.98, n * S.f0 * 1.02).a);
  const d5 = a(5) - (a(4) + a(6)) / 2,
    d10 = a(10) - (a(9) + a(11)) / 2;
  say(
    'Plucking at 1/5 of the string removes the 5th and 10th overtones',
    `5th is ${d5.toFixed(0)} dB and 10th is ${d10.toFixed(0)} dB below their neighbours`,
    'textbook: overtones with a node at the plucking point are not excited',
    d5 < -15 && d10 < -12,
  );
}

// 5 natural harmonic ----------------------------------------------------------
{
  const s = 0,
    S = STRINGS[s],
    o = run(1.5, (g) => {
      g.fret(s, 12, { touch: true });
      g.at(0.1, () => g.pluck(s, { force: 0.6, from: 0.07 }));
      g.at(0.2, () => g.fret(s, 0));
    });
  const sp = spectrum(o.pick, FS, 0.4 * FS, 1.0 * FS),
    a1 = db(peakIn(sp, S.f0 * 0.97, S.f0 * 1.03).a),
    a2 = db(peakIn(sp, 2 * S.f0 * 0.97, 2 * S.f0 * 1.03).a);
  say(
    'Touching the string over fret 12 gives the octave harmonic',
    `octave is ${(a2 - a1).toFixed(0)} dB above the fundamental`,
    'a light finger at the midpoint kills every odd overtone, so the note jumps an octave',
    a2 - a1 > 20,
  );
}

// 6 body: admittance and radiated level (straight from the computed modes) ---
{
  const nm = body.n,
    ph = body.phi_saddle[2].map((v, m) => (v + body.phi_saddle[3][m]) / 2);
  const Snet = body.patch_vol.reduce((acc, row) => acc.map((v, m) => v + row[m]), new Array(nm).fill(0));
  const resp = (f) => {
    const w = 2 * Math.PI * f;
    let yr = 0,
      yi = 0,
      pr = 0,
      pi = 0;
    for (let m = 0; m < nm; m++) {
      const wm = 2 * Math.PI * body.f[m],
        dr = wm * wm - w * w,
        di = (w * wm) / body.Q[m],
        d2 = dr * dr + di * di,
        hr = dr / d2,
        hi = -di / d2;
      yr += ph[m] * ph[m] * (-w * hi);
      yi += ph[m] * ph[m] * (w * hr);
      pr += Snet[m] * ph[m] * hr;
      pi += Snet[m] * ph[m] * hi;
    }
    return { Y: Math.hypot(yr, yi), p: ((1.21 * w * w) / (4 * Math.PI * 2)) * Math.hypot(pr, pi) };
  };
  let pk = 0,
    pkf = 0;
  for (let f = 150; f < 260; f += 0.25) {
    const y = resp(f).Y;
    if (y > pk) {
      pk = y;
      pkf = f;
    }
  }
  let hi = 0,
    nh = 0;
  for (let f = 1000; f < 3000; f += 5) {
    hi += db(resp(f).Y);
    nh++;
  }
  const spl = (f) => 94 + db((resp(f).p * 0.2) / Math.SQRT2);
  let trough = 999;
  for (let f = body.f[0] + 5; f < body.f[1] - 5; f += 0.5) trough = Math.min(trough, spl(f));
  say(
    'How easily the bridge moves (admittance)',
    `peak ${db(pk).toFixed(1)} dB re 1 m/s/N at ${pkf.toFixed(0)} Hz; average 1-3 kHz ${(hi / nh).toFixed(1)} dB`,
    'Woodhouse measured about -14 dB near 200 Hz and about -40 dB above 1 kHz',
    Math.abs(db(pk) + 14) < 6 && Math.abs(hi / nh + 40) < 8,
  );
  say(
    'Loudness for 0.2 N on the bridge, heard at 2 m',
    `${spl(body.f[0]).toFixed(0)} dB at the air resonance, ${spl(body.f[1]).toFixed(0)} dB at the top resonance, ${trough.toFixed(0)} dB in the dip between`,
    'Christensen & Vistisen 1980 measured about 70, 81 and 55 dB',
    Math.abs(spl(body.f[0]) - 70) < 6 && Math.abs(spl(body.f[1]) - 81) < 6,
  );
  say(
    'Body resonances',
    `air ${body.f[0].toFixed(0)} Hz, top ${body.f[1].toFixed(0)} Hz, Q ${body.Q[0].toFixed(0)} and ${body.Q[1].toFixed(0)}; mean spacing above 1 kHz ${((body.f[nm - 1] - body.f.find((f) => f > 1000)) / (body.f.filter((f) => f > 1000).length - 1)).toFixed(0)} Hz`,
    'classical guitars: 90-120 Hz and 170-250 Hz, Q 29 and 26 (Christensen); spacing 38 Hz (Woodhouse)',
    body.f[0] > 90 && body.f[0] < 120 && body.f[1] > 170 && body.f[1] < 250,
  );
}

// 7 strings talk to each other through the bridge -----------------------------
{
  const o = run(2.0, (g) => g.at(0.02, () => g.pluck(5, { force: 1 })));
  const S = o.g.strings[0],
    sp = 0;
  let m = 0;
  for (const v of S.y) m = Math.max(m, Math.abs(v));
  say(
    'Sympathetic strings',
    `after plucking low E, the untouched high E string is moving by ${(m * 1e6).toFixed(1)} micrometres`,
    'on a real guitar open strings that share overtones ring along',
    m > 2e-7,
  );
}

// 8 two decay rates ---------------------------------------------------------
{
  const o = run(4.0, (g) => g.at(0.02, () => g.pluck(0, { force: 0.6, angle: 45 })));
  const f = peakIn(spectrum(o.pick, FS, 0.2 * FS, 2 * FS), 320, 340).f,
    early = decayOf(o.pick, f, 0.1, 0.9),
    late = decayOf(o.pick, f, 2.4, 3.9);
  say(
    'The note dies fast at first, then slowly',
    `high E fundamental: T60 ${(6.91 / early).toFixed(1)} s in the first second, ${(6.91 / late).toFixed(1)} s later`,
    'known double decay: the motion across the top lasts longer than the motion into it (Woodhouse 2004)',
    late < early * 0.9,
  );
}

// 8b no note may feed itself: every fretted note must die away ----------------
{
  let worst = 0,
    where = '';
  for (let s = 0; s < 6; s++)
    for (const f of [1, 2, 3, 5, 7, 9, 12]) {
      const o = run(2.6, (g) => {
        g.fret(s, f);
        g.at(0.08, () => g.pluck(s, { force: 0.8 }));
      });
      const e = (a, b) => {
        let v = 0;
        for (let i = Math.round(a * FS); i < b * FS; i++) v += o.pick[i] ** 2;
        return v;
      };
      const r = Math.sqrt(e(2.1, 2.6) / e(0.3, 0.8));
      if (r > worst) {
        worst = r;
        where = `${STRINGS[s].name} string fret ${f}`;
      }
    }
  say(
    'Every fretted note dies away (no energy created at the frets)',
    `slowest: ${where}, still at ${(worst * 100).toFixed(0)}% of its level after 2 s`,
    'a passive instrument can only lose energy',
    worst < 0.75,
  );
}

// 8c-8e: a note must never vanish or come back on its own -------------------
// the string's pull on the bridge, into the top (y) and along it (z), 3 kHz sampling
function pull(s, f, angle, opts, sec = 2.4) {
  const g = new Guitar(FS, body, wasm, opts),
    n = Math.round(sec * FS),
    D = 16,
    y = new Float32Array(n / D),
    z = new Float32Array(n / D),
    blk = [0, 1, 2].map(() => new Float32Array(8));
  g.at(0.05, () => g.fret(s, f));
  g.at(0.2, () => g.pluck(s, { force: 0.6, from: 0.125, angle }));
  for (let i = 0; i + 8 <= n; i += 8) {
    g.process(8, blk);
    const S = g.strings[s];
    y[(i / D) | 0] += (S.par[13] * 8) / D;
    z[(i / D) | 0] += (S.par[14] * 8) / D;
  }
  const ref = STRINGS[s].f0 * 2 ** (f / 12),
    fsd = FS / D,
    a = Math.round(0.35 * fsd),
    x = (angle > 45 ? y : z).slice(a),
    m = x.reduce((p, q) => p + q, 0) / x.length;
  for (let i = 0; i < x.length; i++) x[i] -= m;
  return cents(peakIn(spectrum(x, fsd), ref * 0.96, ref * 1.04).f, ref);
}
const NN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
  OPENM = [64, 59, 55, 50, 45, 40],
  nn = (s, f) => NN[(OPENM[s] + f) % 12] + (Math.floor((OPENM[s] + f) / 12) - 1);
{
  let worst = 0;
  for (const [s, f] of [
    [0, 5],
    [1, 3],
    [2, 2],
    [3, 3],
    [4, 1],
    [5, 3],
  ])
    worst = Math.max(worst, Math.abs(pull(s, f, 90, { rigid: true }) - pull(s, f, 0, { rigid: true })));
  say(
    'A fretted string is in tune with itself (bridge held still)',
    `its two directions of vibration differ by at most ${worst.toFixed(2)} cents on six fretted notes`,
    'one string has one pitch; a difference here would be a bug at the fret or the saddle and would make notes beat',
    worst < 0.5,
  );
}
{
  let worst = 0,
    where = '';
  const rows = [];
  for (const [s, f] of [
    [3, 0],
    [3, 2],
    [3, 3],
    [3, 4],
    [2, 0],
    [5, 3],
  ]) {
    const d = pull(s, f, 90, {}) - pull(s, f, 0, {});
    rows.push(`${nn(s, f)} ${d.toFixed(0)}`);
    if (Math.abs(d) > worst) {
      worst = Math.abs(d);
      where = nn(s, f);
    }
  }
  say(
    'How far the body pulls a note off pitch (wolf notes)',
    `motion into the top against motion along it, cents: ${rows.join(', ')}; worst ${where}`,
    'real guitars: a few cents, around 10 at the worst note beside the main top resonance; more means the top is too lively there',
    worst < 15,
  );
}
{
  const lv = (s, f, damp) => {
    const g = new Guitar(FS, body, wasm, { mics: micsForEngine(defaultMics()) }),
      n = Math.round(2.4 * FS),
      ch = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(n));
    g.at(0.01, () => {
      if (damp) for (let k = 0; k < 6; k++) if (k !== s) g.mute(k, 20);
    });
    g.at(0.05, () => g.fret(s, f));
    g.at(0.2, () => g.pluck(s, { force: 0.8, from: 0.125 }));
    g.process(n, ch);
    const W = 1920,
      L = [];
    for (let i = Math.round(0.26 * FS); i + W <= n; i += W) {
      let e = 0;
      for (let j = 0; j < W; j++) e += ch[1][i + j] ** 2;
      L.push(10 * Math.log10(e + 1e-30));
    }
    let back = 0;
    for (let i = 0; i < L.length && L[i] > L[0] - 35; i++)
      for (let j = i + 1; j < Math.min(L.length, i + 30); j++) back = Math.max(back, L[j] - L[i]);
    return back;
  };
  let alone = 0,
    free = 0,
    where = '';
  for (const [s, f] of [
    [0, 5],
    [1, 5],
    [2, 2],
    [3, 2],
    [0, 0],
    [4, 0],
  ]) {
    alone = Math.max(alone, lv(s, f, true));
    const b = lv(s, f, false);
    if (b > free) {
      free = b;
      where = nn(s, f);
    }
  }
  say(
    'An untouched note only fades, it never drops out and returns',
    `other strings damped: largest come-back ${alone.toFixed(1)} dB. Other strings left open: ${free.toFixed(1)} dB (${where}), from open strings ringing in sympathy`,
    'a single string on a passive body decays steadily; open strings that share an overtone do trade energy with it on a real guitar too',
    alone < 1.5,
  );
}

// 8f-8h: hands on the body (taps, sliding) and hands that have to travel -------
{
  const rows = [];
  let ok = true;
  for (const [part, lo, hi] of [
    ['nail', 0.3, 2.5],
    ['finger', 2, 6],
    ['thumb', 3, 9],
    ['heel', 6, 18],
  ]) {
    const v = 0.5,
      g = new Guitar(FS, body, wasm),
      ch = [0, 1, 2].map(() => new Float32Array(FS / 2));
    for (let s = 0; s < 6; s++) g.mute(s, 5);
    const t = g.tap({ part, v, at: [0.4, 0.05] });
    g.process(FS / 2, ch);
    const p = g.taps[t].p,
      ke = 0.5 * HAND_PARTS[part].mass * v * v,
      ms = (p[12] / FS) * 1000;
    rows.push(
      `${part} ${ms.toFixed(1)} ms, ${p[10].toFixed(0)} N, ${((100 * p[19]) / ke).toFixed(0)}% of its energy`,
    );
    if (!(ms > lo && ms < hi) || p[19] > ke || p[19] <= 0 || p[0] !== 0) ok = false;
  }
  say(
    'A tap on the top is a real collision',
    `landing at 0.5 m/s: ${rows.join('; ')} goes into the wood, and every piece bounces off again`,
    'contact lasts a fraction of a millisecond for a nail, a few for a fingertip (drum-stick strokes: 3-8 ms, Dahl; Wagner 2006), longer for the heel of the hand; the top can never receive more energy than the hand carried',
    ok,
  );
}
{
  const lev = (dur) => {
    const g = new Guitar(FS, body, wasm, { mics: micsForEngine(defaultMics()) }),
      n = Math.round((1 + dur) * FS),
      ch = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(n));
    for (let s = 0; s < 6; s++) g.mute(s, 9);
    let t;
    g.at(0.05, () => {
      t = g.tap({ part: 'heel', v: 0.03, at: [0.24, 0.07], rest: 0.5 });
    });
    if (dur) g.at(0.7, () => g.glide(t, [0.41, 0.03], dur));
    g.process(n, ch);
    let e = 0;
    const a = Math.round(0.7 * FS),
      b = Math.round((0.7 + (dur || 0.3)) * FS);
    for (let i = a; i < b; i++) e += ch[1][i] ** 2;
    return 94 + db(Math.sqrt(e / (b - a)) + 1e-12);
  };
  const still = lev(0),
    slow = lev(0.9),
    fast = lev(0.25);
  say(
    'A hand sliding on the top is heard, a hand lying still is not',
    `at the body microphone: lying still ${still.toFixed(0)} dB SPL, sliding 17 cm in 0.9 s ${slow.toFixed(0)} dB, in 0.25 s ${fast.toFixed(0)} dB`,
    'rubbing noise comes from skin running over the roughness of the surface: none at rest, louder and higher with speed (level grows about as speed^0.75, Le Bot et al.)',
    still < slow - 15 && fast > slow + 2 && slow > 30 && slow < 60,
  );
}
{
  const rows = [];
  let ok = true;
  for (const [name, fn] of [
    ['First Light', (p) => firstLight.guitar.play(p, 0.5)],
    ['Knock (taps)', (p) => knock.guitar.play(p, 0.5)],
  ]) {
    const g = new Guitar(FS, body, wasm),
      H = new Hands(g);
    fn(H.player());
    H.plan();
    const A = H.audit();
    rows.push(
      `${name}: ${A.moves} moves, ${A.jumps} jumps, ${A.tooFast} faster than a person, hand up to ${A.peak.arm.v.toFixed(1)} m/s, fingertips up to ${A.peak.finger.v.toFixed(1)} m/s, ${A.late} of ${A.actions} actions late${A.late ? ` (worst ${(A.latest * 1000).toFixed(0)} ms)` : ''}`,
    );
    if (A.jumps || A.tooFast || A.overlaps) ok = false;
  }
  say(
    'No hand or finger ever jumps',
    rows.join('; '),
    `every move is a smooth reach within human limits: the hand ${LIMITS.arm.v} m/s and ${LIMITS.arm.a} m/s2, a fingertip ${LIMITS.finger.v} m/s and ${LIMITS.finger.a} m/s2 (minimum-jerk reaching, Flash & Hogan 1985)`,
    ok,
  );
}

// 9 the room ------------------------------------------------------------------
{
  const mics = defaultMics(),
    hb = roomIR(mics[2], FS, 0.7, undefined, true),
    rt = hb.slice(0, 6).map((h) => measureRT(h, FS)),
    ey = eyringRT(),
    mid = (rt[2] + rt[3] + rt[4]) / 3;
  say(
    'Room reverberation',
    `image model: ${rt.map((v) => v.toFixed(2)).join(' ')} s at ${BANDS.slice(0, 6).join(', ')} Hz (Eyring formula: ${ey
      .slice(0, 6)
      .map((v) => v.toFixed(2))
      .join(' ')})`,
    'small treated studio: 0.2-0.4 s, a little longer in the bass (EBU Tech 3276)',
    mid > 0.12 && mid < 0.45 && rt[0] < 0.7,
  );
}

// 10 mic placement ------------------------------------------------------------
{
  const pos = { hole: [0.152, 0, 0.08], fret12: [0.0, 0, 0.25] },
    lev = {};
  for (const [k, p] of Object.entries(pos)) {
    const o = run(
      2.0,
      (g) => {
        for (let s = 0; s < 6; s++) g.at(0.02 + s * 0.25, () => g.pluck(s, { force: 0.8 }));
      },
      { mics: [{ pos: p, axis: [0, 0, -1], a: 0.5 }] },
    );
    const sp = spectrum(o.mic, FS);
    const band = (a, b) => {
      let e = 0;
      for (let i = Math.round(a / sp.df); i < b / sp.df; i++) e += sp.mag[i] ** 2;
      return 10 * Math.log10(e);
    };
    lev[k] = band(70, 140) - band(400, 4000);
  }
  say(
    'Microphone at the soundhole sounds boomy',
    `bass-to-treble balance is ${(lev.hole - lev.fret12).toFixed(1)} dB heavier at the soundhole (8 cm away) than at the 12th fret (25 cm away), same cardioid mic`,
    'engineers avoid the soundhole: "booming", air resonance near 100 Hz (Sound On Sound)',
    lev.hole - lev.fret12 > 3,
  );
}

// 10b the whole song, note by note -----------------------------------------
// Plays First Light and checks every plucked note: does the string vibrate at the pitch the song asks for?
// (Measured on the string's force on the saddle, over the first 0.2 s of each note.)
{
  const g = new Guitar(FS, body, wasm);
  const asked = STRINGS.map(() => ({ fret: 0, touch: false })); // what the song last asked of each string
  const notes = [];
  const fret = g.fret.bind(g),
    pluck = g.pluck.bind(g);
  g.fret = (s, f, o = {}) => {
    asked[s] = { fret: f, touch: !!o.touch };
    fret(s, f, o);
  };
  g.hammer = (s, f) => {
    asked[s] = { fret: f, touch: false };
    fret(s, f, { time: 0.006 });
  };
  g.pluck = (s, o) => {
    notes.push({ t: g.time, s, ...asked[s] });
    pluck(s, o);
  };
  const hands = new Hands(g);
  const played = firstLight.guitar.play(hands.player(), 0.5);
  hands.plan();

  const every = 32; // the force is averaged down to rate / 32 (1.5 kHz)
  const n = Math.round((played.seconds ?? played.end ?? played) * FS);
  const force = STRINGS.map(() => new Float32Array(n));
  const block = [0, 1, 2].map(() => new Float32Array(4));
  for (let i = 0; i + every <= n; i += every) {
    for (let j = 0; j < every; j += 4) {
      g.process(4, block);
      for (let s = 0; s < 6; s++) force[s][i] += ((g.strings[s].par[13] + g.strings[s].par[14]) * 4) / every;
    }
  }
  const rate = FS / every;
  let worst = 0,
    wrong = 0;
  for (const note of notes) {
    const want = STRINGS[note.s].f0 * (note.touch ? 2 : 2 ** (note.fret / 12)); // a touched string sounds its harmonic
    const from = Math.round((note.t + 0.03) * rate),
      length = Math.round(0.2 * rate);
    const x = new Float32Array(length);
    for (let i = 0; i < length; i++) x[i] = force[note.s][(from + i) * every] || 0;
    const mean = x.reduce((a, b) => a + b, 0) / length;
    for (let i = 0; i < length; i++) x[i] -= mean;
    const off = Math.abs(cents(peakIn(spectrum(x, rate), want * 0.84, want * 1.19).f, want));
    if (off > 45) wrong++;
    worst = Math.max(worst, off);
  }
  say(
    'Every note of the test song sounds at the written pitch',
    `${notes.length} notes played, ${wrong} at the wrong pitch, largest deviation ${worst.toFixed(0)} cents`,
    'a real guitar in tune: within a few cents (notes near a body resonance drift most)',
    wrong === 0 && worst <= 12,
  );
}

// 11 speed --------------------------------------------------------------------
{
  const g = new Guitar(FS, body, wasm, { mics: micsForEngine(defaultMics()) }),
    ch = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(FS));
  for (let s = 0; s < 6; s++) g.pluck(s);
  g.process(FS, ch);
  const t = performance.now();
  g.process(FS, ch);
  const dt = (performance.now() - t) / 1000;
  say(
    'Fast enough to play live',
    `one second of sound takes ${dt.toFixed(2)} s to compute (4 microphones)`,
    'must be well under 1',
    dt < 0.5,
  );
}

const failed = R.filter((r) => !r.ok);
console.log(`\n${R.length - failed.length} of ${R.length} checks pass`);
for (const r of failed) console.log(`  FAIL  ${r.name}`);
process.exitCode = failed.length ? 1 : 0;
