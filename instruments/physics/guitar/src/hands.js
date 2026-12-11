// The player's two hands. Nothing here makes sound: it decides WHEN each contact on the instrument can happen,
// given that hands, arms and fingers have to travel to get there.
//
// The hard rule: nothing teleports. Every fingertip, the thumb, the heel of the palm and both hands have a position
// at every moment. To act somewhere else they move there along a smooth path (minimum jerk, the shape measured for
// human reaching: Flash & Hogan 1985) no faster than a person can. If a song asks for something sooner than the hand
// can get there, the contact happens late, as it would for a player; it is never moved in an instant.
//
// Consequences that come out of this, not written in by hand:
//   - a chord change takes time: fingers leave their strings early enough to fly to the new ones (old notes stop then)
//   - a note cannot be plucked before the left hand is down on it: the pluck waits
//   - a tap on the body needs the hand over that spot first; if the heel of the hand is resting on the top it slides
//     there, and the skin dragging over the wood is heard (engine.glide)
//   - how hard a tap can be is tied to how far the hand part can swing
//
// Songs and live play drive the guitar through this, never through the engine's contact methods directly.
// Hands.player() takes the same calls as the engine (pluck, fret, slide, tap...) as requests with a time.
import { SCALE, fretX, HAND_PARTS, minJerk } from './engine.js';

// What a hand can do. arm: the whole hand carried by the forearm. finger: a fingertip relative to its hand.
// a: peak acceleration (m/s^2), v: peak speed (m/s), tmin: shortest aimed movement (s).
// Fast reaches of 30 cm take about 0.2-0.3 s with peak speeds of 2-3 m/s; fingertips in fast playing reach 1-1.5 m/s
// over a few cm in 30-60 ms; the fastest repeated hand hit is about one every 40 ms.
export const LIMITS = {
  arm: { name: 'arm', a: 40, v: 2.5, tmin: 0.05 },
  finger: { name: 'finger', a: 80, v: 1.5, tmin: 0.03 },
  strike: { name: 'strike', a: 150, v: 4 }, // the last, accelerating part of a tap (wrist or finger flick)
};
// time a smooth point-to-point move of length D needs: a minimum-jerk move of duration T peaks at 1.875 D/T and 5.7735 D/T^2
export const moveTime = (D, L) =>
  D < 1e-6 ? 0 : Math.max(L.tmin, Math.sqrt((5.7735 * D) / L.a), (1.875 * D) / L.v);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], (a[2] || 0) + (b[2] || 0)],
  sub = (a, b) => [a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0)];

/** one moving thing: a hand, or a fingertip relative to its hand */
class Eff {
  constructor(name, lim, p, rel = null) {
    this.name = name;
    this.lim = lim;
    this.p = p.slice();
    this.tFree = -Infinity;
    this.segs = [];
    this.rel = rel;
  }
  /** be at p by time t, or as soon after as a person could. Returns the arrival time. */
  go(p, t, { earliest = -Infinity, comfort = 1.6, lim = this.lim, kind = 'move', vEnd = 0 } = {}) {
    const D = dist(this.p, p),
      start0 = Math.max(this.tFree, earliest);
    if (D < 1e-6) return Math.max(t, start0);
    const Tmin = kind === 'strike' ? (2 * D) / vEnd : moveTime(D, lim),
      ta = Math.max(t, start0 + Tmin);
    const T = kind === 'strike' ? Tmin : Math.min(Math.max(Tmin, comfort * Tmin), ta - start0);
    this.segs.push({ t0: ta - T, t1: ta, p0: this.p.slice(), p1: p.slice(), lim, kind, vEnd });
    this.p = p.slice();
    this.tFree = ta;
    return ta;
  }
  busy(t) {
    this.tFree = Math.max(this.tFree, t);
  }
  at(t) {
    let S = null;
    for (let i = this.segs.length - 1; i >= 0; i--)
      if (this.segs[i].t0 <= t) {
        S = this.segs[i];
        break;
      }
    if (!S) return this.segs.length ? this.segs[0].p0 : this.p;
    if (t >= S.t1) return S.p1;
    const u = (t - S.t0) / (S.t1 - S.t0),
      w = S.kind === 'strike' ? u * u : S.kind === 'sweep' || S.kind === 'track' ? u : minJerk(u);
    return [0, 1, 2].map((i) => S.p0[i] + (S.p1[i] - S.p0[i]) * w);
  }
  trim(t) {
    while (this.segs.length > 2 && this.segs[1].t1 < t) this.segs.shift();
  }
}

const RH_REST = { m: [0, 0, 0], i: [-0.004, 0.0116, 0], a: [0.004, -0.0116, 0], p: [-0.035, 0.04, 0] }; // fingertips relative to the hand
const RH_REACH = { m: 0.03, i: 0.03, a: 0.03, p: 0.045 };
// where the striking pieces of the hand sit relative to the fingertips (x toward the tail, y toward the bass side)
const PART_OFF = {
  heel: [0.045, 0.085],
  thumb: [-0.03, 0.045],
  fingers: [0, 0],
  finger: [0, 0],
  nail: [0, 0],
};
const PART_FINGER = { thumb: 'p', fingers: 'm', finger: 'm', nail: 'm' };
const ZS = 0.011; // strings above the top (m)

const TIP = 0.003; // half-width of a fingertip across the strings (m)
const PULL = 0.006; // how far a fingertip that came down on a string can pull it aside before it rolls off (m)
const HOVER = 0.004; // how high a touch finger floats over the strings between touches (m)
const GUIDE_LEAD = 0.03; // s the guide finger eases off before the hand starts a shift
const LIFT_OVERLAP = 0.5; // a finger starts travelling this far through its lift: it is moving on while it comes off the string
const SPEAK = 0.03; // s a held note sounds after its pluck before a shift may lift its finger
export class Hands {
  constructor(g, opts = {}) {
    this.g = g;
    this.XS = g.body.x_saddle;
    this.nutX = this.XS - SCALE;
    this.req = [];
    this.late = [];
    this.notes = [];
    this.count = 0;
    this.live = !!opts.live;
    this.look = opts.look || 0;
    this.sync = opts.sync !== false;
    this.guide = opts.guide !== false;
    this.firmGuide = !!opts.firmGuide;
    this.guides = 0;
    // right hand: its reference point is where the middle fingertip rests; it starts over the B string
    const x0 = this.XS - 0.13;
    this.rh = new Eff('right hand', LIMITS.arm, [x0, this.strY(1, x0), ZS]);
    this.rf = {};
    for (const k of 'pima') this.rf[k] = new Eff('right ' + k, LIMITS.finger, RH_REST[k], this.rh);
    this.heel = new Eff('right heel', LIMITS.finger, [0, 0, 0.012], this.rh); // height of the heel of the palm above the top
    this.heelDown = false;
    this.heelSlot = { i: -1 };
    // left hand: at the first position, fingers hovering over frets 1-4
    this.P = 1;
    this.lh = new Eff('left hand', LIMITS.arm, [this.fx(1), 0, 0.02]);
    this.lf = [null];
    for (let j = 1; j <= 4; j++) this.lf.push(new Eff('left ' + j, LIMITS.finger, this.lrest(j, 1), this.lh));
    this.grip = new Map(); // string -> [{ f, j, touch }]
    this.pressLate = [[], [], [], [], [], []];
  }
  // ---- geometry (guitar coordinates: x along the body from the neck joint, y across, bass side +, z out of the top)
  strY(s, x) {
    const u = Math.min(1, Math.max(0, (x - this.nutX) / SCALE));
    return (s - 2.5) * (0.0086 + (0.0116 - 0.0086) * u);
  }
  fx(f, touch = false) {
    return (
      this.nutX +
      (touch ? fretX(f) : fretX(f) - Math.min(0.009, (fretX(f) - fretX(Math.max(0, f - 1))) * 0.4))
    );
  }
  lrest(j, P) {
    return [this.fx(P + j - 1) - this.fx(P), 0, 0];
  }
  lloc(s, f, touch) {
    const x = this.fx(f, touch);
    return [x, this.strY(s, x), ZS];
  }
  now() {
    return this.live ? this.g.time : -Infinity;
  }
  _late(what, want, got, extra = {}) {
    this.count++;
    if (got - want > 0.0005) this.late.push({ what, t: want, by: got - want, ...extra });
  }

  // ---- requests (same names and meanings as the engine's, plus the time they are wanted) ----------------------
  /** A song calls player.at(t, fn) and then player.pluck(...) etc. inside fn: each call is kept as a request for time t. */
  player() {
    const H = this;
    let now = 0;
    const R = (k, a) => H.req.push({ t: now, k, n: H.req.length, ...a });
    return {
      at(t, fn) {
        const was = now;
        now = t;
        fn(this);
        now = was;
      },
      get time() {
        return now;
      },
      get fs() {
        return H.g.fs;
      },
      strings: H.g.strings,
      body: H.g.body,
      hands: H,
      pluck: (s, o = {}) => R('pluck', { s, o }),
      fret: (s, f, o = {}) => R('fret', { s, f, o }),
      hammer: (s, f) => R('fret', { s, f, o: { time: 0.006, keep: true } }),
      pullOff: (s, to = 0, flick = 0.0025) => R('pullOff', { s, f: to, flick }),
      slide: (s, f, time = 0.12, o = {}) => R('slide', { s, f, time, so: o }),
      drag: (s, f, time = 0.25) => R('drag', { s, f, time }),
      bend: (s, z, time = 0.08) => R('bend', { s, z, time }),
      mute: (s, time = 0.06, from = 0.13) => R('mute', { s, time, from }),
      palm: (amt) => R('palm', { amt }),
      strum: (strings, o = {}) => R('strum', { strings, o }),
      tap: (o = {}) => R('tap', { o }),
      rest: (o = {}) => R('rest', { o }),
      lift: () => R('lift', {}),
      glideTo: (at, dur = 0.4) => R('glide', { at, dur }),
    };
  }
  /** work out every movement for the requests gathered so far and hand the contacts to the engine */
  plan() {
    const R = this.req.sort((a, b) => a.t - b.t || a.n - b.n);
    this.req = [];
    const LH = R.filter((r) => ['fret', 'pullOff', 'slide', 'drag', 'bend'].includes(r.k)),
      RH = R.filter((r) => !LH.includes(r));
    // a run of quick plucks across neighbouring strings is one sweep of one finger (a strum or a rolled chord);
    // a chord the song fingers p-i-m-a (different fingers asked for) is not a sweep, however close the plucks land
    for (let i = 0; i < RH.length;) {
      const r = RH[i];
      let j = i + 1;
      if (r.k === 'pluck') {
        let dir = 0;
        while (
          j < RH.length &&
          RH[j].k === 'pluck' &&
          RH[j].t - RH[j - 1].t < 0.07 &&
          Math.abs(RH[j].s - RH[j - 1].s) === 1 &&
          (!dir || RH[j].s - RH[j - 1].s === dir) &&
          !(
            (RH[j].o.finger || RH[j - 1].o.finger) &&
            this._finger(RH[j].s, RH[j].o) !== this._finger(RH[j - 1].s, RH[j - 1].o)
          )
        ) {
          dir = RH[j].s - RH[j - 1].s;
          j++;
        }
      }
      if (j - i >= 3) this._strum(RH.slice(i, j));
      else {
        j = i + 1;
        this._right(r);
      }
      i = j;
    }
    // the left hand after the right: it knows when each note was really plucked, and lets none go before it has spoken
    for (let i = 0; i < LH.length;) {
      let j = i;
      while (j < LH.length && LH[j].k === 'fret' && LH[i].k === 'fret' && LH[j].t - LH[i].t < 0.002) j++;
      if (j === i) j = i + 1;
      // look: a player reads ahead. The frets wanted in the next `look` seconds help choose where the hand goes (opts.look)
      const fut = this.look
        ? LH.slice(j)
            .filter((r) => r.t < LH[i].t + this.look && r.k === 'fret' && r.f > 0 && !r.o.touch)
            .map((r) => r.f)
        : null;
      this._left(LH[i].t, LH.slice(i, j), fut);
      i = j;
    }
    return this;
  }
  /** live play: one action, starting now */
  // ---- live touch: the hand follows a finger on the screen (within what an arm can do) and its fingertip catches the
  // strings on the way. A caught string is pushed sideways by the fingertip flesh; the push grows as the finger keeps
  // going until the string slips off (that is the note). Resting on a string damps it; lifting off lets it go.
  // ph: 'down' | 'move' | 'up'; m.sc: position across the strings in string numbers (0 = high e, may be fractional);
  // m.from: metres from the saddle; m.o: { force (N, the slip force of an ordinary stroke), nail, angle }.
  touch(ph, m = {}) {
    if (!this.live) return;
    const g = this.g;
    let T = this.tc;
    if (!T || T.idle) {
      const p = this.rh.at(g.time).slice();
      T = this.tc = {
        pos: p,
        vel: [0, 0, 0],
        target: p.slice(),
        path: [],
        segT: g.time,
        segP: p.slice(),
        c: [null, null, null, null, null, null],
        prev: [],
        phase: 'up',
        o: T?.o || {},
      };
      g.onControl = (dt) => this._touchTick(dt);
    }
    if (m.o) T.o = m.o;
    // the hand goes through the drawn path in order: if it is still on its way, the rest of the gesture waits for it (a bit late, never skipped)
    if (ph === 'up') {
      T.path.push('up');
      return;
    }
    const x = this.XS - (m.from ?? 0.13),
      at = [x, this.strY(m.sc, x), ZS];
    if (ph === 'down') {
      if (T.phase === 'up' && !T.path.length) {
        T.phase = 'approach';
        T.t0 = g.time;
        T.slipped = false;
        T.target = at;
      } else T.path.push('down');
    }
    T.path.push(at);
  }
  _touchTick(dt) {
    const T = this.tc,
      g = this.g,
      L = LIMITS.arm,
      now = g.time,
      p = T.pos,
      v = T.vel;
    // the hand: heads for the target, never faster than an arm, and brakes in time
    const P = T.path,
      near = (q, r) => Math.hypot(q[0] - p[0], q[1] - p[1]) < r;
    if (T.phase === 'approach' && near(T.target, 0.0003) && Math.hypot(v[0], v[1]) < 0.05) T.phase = 'in'; // over the spot where the finger came down: come down
    if (T.phase === 'up' && P.length && Math.abs(p[2] - ZS - HOVER) < 0.0015) {
      // the next touch (it waited for the lift)
      while (P.length && !Array.isArray(P[0])) P.shift();
      if (P.length) {
        T.phase = 'approach';
        T.t0 = now;
        T.slipped = false;
        T.target = P[0].slice();
      }
    }
    if (T.phase === 'in') {
      while (P.length > 1 && Array.isArray(P[0]) && near(P[0], 0.0015)) P.shift(); // passed this point of the path
      if (P[0] === 'up' || P[0] === 'down') {
        if (T.wasIn || P[0] === 'down') {
          P.shift();
          T.phase = 'up';
        }
      } // a tap lands before it lifts
      else if (P.length) T.target = P[0].slice();
    }
    if (T.phase === 'up') T.target = [T.target[0], T.target[1], ZS + HOVER];
    T.target[2] = T.phase === 'in' ? ZS : ZS + HOVER;
    let D = Math.hypot(...sub(T.target, p));
    const e = sub(T.target, p);
    if (T.phase === 'in')
      for (let i = 1, q = P[0]; i < P.length && Array.isArray(P[i]); q = P[i], i++)
        D += Math.hypot(P[i][0] - q[0], P[i][1] - q[1]); // brake for the end of the path, not each point on it
    const De = Math.hypot(...e),
      want =
        De < 1e-7 ? [0, 0, 0] : e.map((c) => (c / De) * Math.min(D / 0.006, Math.sqrt(1.6 * L.a * D), L.v));
    let dv = sub(want, v);
    const n = Math.hypot(...dv),
      cap = L.a * dt;
    if (n > cap) dv = dv.map((c) => (c * cap) / n);
    for (let i = 0; i < 3; i++) {
      v[i] += dv[i];
      p[i] += v[i] * dt;
    }
    if (now - T.segT >= 0.006) this._touchSeg(now);
    // the fingertip against each string
    const inStr = T.phase === 'in' && p[2] - ZS < 0.0015, // (deeper than the strings is still touching them)
      landed = inStr && !T.wasIn,
      o = T.o,
      ang = ((o.angle ?? 30) * Math.PI) / 180;
    for (let s = 0; s < 6; s++) {
      const d = p[1] - this.strY(s, p[0]),
        C = T.c[s];
      if (C) {
        if (!C.dir && Math.abs(p[1] - C.y0) > 0.0003) C.dir = Math.sign(p[1] - C.y0);
        const pen = C.dir ? C.dir * (p[1] - C.y0) : 0;
        if (!inStr) {
          // lifted off: a string the finger came down on and pulled is let go from where it was pulled to (a pluck)
          T.c[s] = null;
          const tap = !T.slipped && now - T.t0 < 0.35,
            F = tap ? Math.max(C.F, 0.8 * (o.force ?? 1)) : C.F; // a quick tap pulls it a little as it leaves
          if (C.land && F > 0.03) {
            g.holdForce(C.P, F * Math.sin(ang), F * Math.cos(ang) * (C.dir || 1));
            g.holdRelease(C.P, 0.0007 - 0.0005 * (o.nail ?? 0.5));
            T.slipped = true;
            this.notes.push({ t: now, s });
            this.onSlip?.(s, F);
          } else g.holdRelease(C.P, C.F > 0.05 ? 0.004 : 0.012); // brushed past it: just lets go
          continue;
        }
        if (pen < -0.0005) {
          g.holdRelease(C.P, 0.012);
          T.c[s] = null;
          T.prev[s] = d;
          continue;
        } // backed off the way it came
        // came down on it: it is held and pulled as far as the finger goes (up to PULL); met from the side while dragging: it rolls off
        // sooner, harder the faster the drag (a strum)
        const F = C.K * Math.max(0, pen),
          slip = C.land
            ? C.K * PULL
            : (o.force ?? 1) * Math.min(2.2, Math.max(0.5, 0.5 + Math.abs(v[1]) / 0.4));
        if (F >= slip) {
          // the string rolls off the fingertip
          g.holdForce(C.P, slip * Math.sin(ang), slip * Math.cos(ang) * C.dir);
          g.holdRelease(C.P, 0.0007 - 0.0005 * (o.nail ?? 0.5));
          T.c[s] = null;
          T.prev[s] = d;
          T.slipped = true;
          this.count++;
          this.notes.push({ t: now, s });
          this.onSlip?.(s, slip);
          continue;
        }
        C.F = F;
        g.holdForce(C.P, F * Math.sin(ang), F * Math.cos(ang) * (C.dir || 1));
      } else if (inStr) {
        const q = T.prev[s],
          from = this.XS - p[0];
        if (landed && Math.abs(d) < TIP) {
          // came down on it: held to pull if the finger was still, caught in passing if it was already moving
          const still = Math.abs(v[1]) < 0.15;
          T.c[s] = {
            P: g.hold(s, from, o),
            K: g.pushStiffness(s, from),
            y0: p[1],
            dir: still ? 0 : Math.sign(v[1]),
            F: 0,
            land: still,
            from,
          };
        } else if (q !== undefined && Math.abs(q) >= TIP && Math.abs(d) < TIP) {
          // ran into it from the side
          const side = Math.sign(q);
          T.c[s] = {
            P: g.hold(s, from, o),
            K: g.pushStiffness(s, from),
            y0: this.strY(s, p[0]) + side * TIP,
            dir: -side,
            F: 0,
            from,
          };
        }
      }
      T.prev[s] = inStr ? d : undefined;
    }
    T.wasIn = inStr;
    if (T.phase === 'up' && !P.length && !T.c.some(Boolean) && Math.hypot(...v) < 1e-3 && D < 2e-4) {
      this._touchSeg(now);
      T.idle = true;
      g.onControl = null;
    }
  }
  _touchSeg(now) {
    const T = this.tc;
    if (now <= T.segT) return;
    this.rh.segs.push({
      t0: T.segT,
      t1: now,
      p0: T.segP.slice(),
      p1: T.pos.slice(),
      lim: LIMITS.arm,
      kind: 'track',
    });
    this.rh.p = T.pos.slice();
    this.rh.tFree = now;
    T.segT = now;
    T.segP = T.pos.slice();
  }
  do(k, a = {}) {
    const r = { t: this.g.time, k, n: 0, o: {}, ...a };
    if (['fret', 'pullOff', 'slide', 'drag', 'bend'].includes(k)) this._left(r.t, [r]);
    else if (k === 'strum')
      this._strum(
        a.strings.map((s) => ({ ...r, k: 'pluck', s, o: a.o || {} })),
        a.o && a.o.gap,
      );
    else if (k === 'pluck' && r.o.sweep) this._sweep(r);
    else this._right(r);
  }

  // ---- right hand ---------------------------------------------------------------------------------------------
  /** carry the right hand to p. If the heel of the palm is resting on the top it slides there (and is heard). */
  _moveRight(p, t, o = {}) {
    const D = dist(this.rh.p, p);
    if (D < 0.0015) return Math.max(t, this.rh.tFree, this.now());
    const ta = this.rh.go(p, t, { earliest: this.now(), comfort: o.comfort ?? 1.6 }),
      S = this.rh.segs[this.rh.segs.length - 1];
    if (this.heelDown) {
      const slot = this.heelSlot,
        to = [p[0] + PART_OFF.heel[0], p[1] + PART_OFF.heel[1]],
        dur = S.t1 - S.t0;
      this.g.at(S.t0, (g) => {
        if (slot.i >= 0) g.glide(slot.i, to, dur);
      });
    }
    return ta;
  }
  /** slide the resting hand so its heel is at `at` by time t + dur (as slowly as asked, never faster than an arm can) */
  slideTo(t, at, dur) {
    if (!this.heelDown) this._heel(true, t - 0.05);
    const p = [at[0] - PART_OFF.heel[0], at[1] - PART_OFF.heel[1], ZS];
    const need = moveTime(dist(this.rh.p, p), LIMITS.arm);
    return this._moveRight(p, t + Math.max(dur, need), { comfort: Math.max(1, dur / need) });
  }
  _heel(down, t) {
    // lay the heel of the palm on the top, or take it off
    if (down === this.heelDown) return t;
    const ta = this.heel.go([0, 0, down ? 0 : 0.012], t, { earliest: this.now() }),
      slot = this.heelSlot,
      at = [this.rh.p[0] + PART_OFF.heel[0], this.rh.p[1] + PART_OFF.heel[1]];
    if (down)
      this.g.at(ta, (g) => {
        slot.i = g.onTop(at[0], at[1]) ? g.tap({ part: 'heel', v: 0.03, at, rest: 0.5 }) : -1;
      });
    else
      this.g.at(ta - 0.04, (g) => {
        if (slot.i >= 0) g.press(slot.i, 0, 0.04);
        slot.i = -1;
      });
    this.heelDown = down;
    return ta;
  }
  _finger(s, o) {
    if (o.finger) return o.finger;
    const k = s >= 3 ? 'p' : s === 2 ? 'i' : s === 1 ? 'm' : 'a';
    return k;
  }
  _reach(k, target, t) {
    // bring fingertip k to a point: the finger alone if it can reach, else the hand comes too
    let th = -Infinity;
    if (dist(target, add(this.rh.p, RH_REST[k])) > RH_REACH[k])
      th = this._moveRight(sub(target, RH_REST[k]), t);
    return this.rf[k].go(sub(target, this.rh.p), Math.max(t, th), { earliest: this.now() });
  }
  _right(r) {
    const g = this.g,
      t = r.t;
    if (r.k === 'pluck') {
      const o = r.o,
        k = this._finger(r.s, o),
        x = this.XS - (o.from ?? 0.13),
        target = [x, this.strY(r.s, x), ZS];
      let want = t;
      if (this.sync) {
        const L = this.pressLate[r.s];
        for (let i = L.length - 1; i >= 0; i--)
          if (L[i][0] <= t + 0.03) {
            want = Math.max(t, L[i][1] + 0.02);
            break;
          }
      } // not before the left hand is down on it
      const ta = this._reach(k, target, want),
        F = this.rf[k],
        ramp = o.ramp ?? 0.012;
      g.at(ta, (G) => G.pluck(r.s, o));
      this._late('pluck', t, ta, { s: r.s });
      this.notes.push({ t: ta, s: r.s });
      // after letting go the fingertip carries on a little way, and has to come back before it can play that string again
      F.busy(ta + ramp);
      F.go(add(F.p, [0, k === 'p' ? -0.006 : 0.006, 0.004]), ta + ramp + 0.035, { earliest: ta + ramp });
    } else if (r.k === 'mute') {
      if (r.time >= 0.5) {
        g.at(Math.max(t, this.now()), (G) => G.mute(r.s, r.time, r.from));
        return;
      } // a resting part of the hand already lying there
      const x = this.XS - r.from,
        target = [x, this.strY(r.s, x), ZS];
      let k = 'p',
        best = 1e9;
      for (const c of 'pima') {
        const d = dist(target, add(this.rh.p, this.rf[c].p)) + (this.rf[c].tFree > t ? 0.05 : 0);
        if (d < best) {
          best = d;
          k = c;
        }
      }
      const ta = this._reach(k, target, t);
      g.at(ta, (G) => G.mute(r.s, r.time, r.from));
      this.rf[k].busy(ta + r.time);
      this._late('mute', t, ta, { s: r.s });
    } else if (r.k === 'palm') {
      const ta = r.amt > 0 ? this._moveRight([this.XS - 0.085, -0.02, ZS], t) : Math.max(t, this.now());
      g.at(ta, (G) => G.palm(r.amt));
      this._late('palm', t, ta);
    } else if (r.k === 'rest') {
      if (r.o.at) this._moveRight([r.o.at[0] - PART_OFF.heel[0], r.o.at[1] - PART_OFF.heel[1], ZS], t - 0.06);
      this._heel(true, t);
    } else if (r.k === 'lift') this._heel(false, t);
    else if (r.k === 'glide') this.slideTo(t, r.at, r.dur);
    else if (r.k === 'tap') this._tap(t, r.o);
  }
  /** a tap on the soundboard. o.at [x, y], o.part (HAND_PARTS), o.v impact speed (m/s), o.rest (N: stay down and damp),
   *  o.travel 'glide' (default: the heel of the hand rests on the top and slides there) or 'air' (the hand is lifted across) */
  _tap(t, o) {
    const g = this.g,
      part = o.part || 'finger',
      v = Math.min(o.v ?? 0.4, LIMITS.strike.v),
      off = PART_OFF[part],
      at = o.at || [0.4, 0.05];
    const handT = [at[0] - off[0], at[1] - off[1], ZS],
      D = dist(this.rh.p, handT);
    const h = Math.max(0.008, ((v * v) / (2 * LIMITS.strike.a)) * 1.2),
      Tstrike = (2 * h) / v; // the piece swings in from height h
    const E = part === 'heel' ? this.heel : this.rf[PART_FINGER[part]];
    const restP = part === 'heel' ? [0, 0, 0.012] : RH_REST[PART_FINGER[part]],
      up = part === 'heel' ? [0, 0, h] : add(restP, [0, 0, h - ZS]),
      down = part === 'heel' ? [0, 0, 0] : add(restP, [0, 0, -ZS]);
    let ready = t - Tstrike;
    if (D > 0.0015) {
      const glide = (o.travel ?? 'glide') === 'glide';
      if (part === 'heel' || !glide)
        this._heel(false, ready - moveTime(D, LIMITS.arm) * 1.6 - 0.02); // lifted across (a heel strike has to come off the top anyway)
      else if (!this.heelDown) this._heel(true, ready - moveTime(D, LIMITS.arm) * (o.comfort ?? 2.2) - 0.01);
      const th = this._moveRight(handT, ready, { comfort: o.comfort ?? 2.2 });
      ready = Math.max(ready, th);
    } else if (part === 'heel' && this.heelDown) this._heel(false, ready - 0.05);
    const tu = E.go(up, ready, { earliest: this.now() }); // raise the piece over the spot
    const ta = E.go(down, Math.max(t, tu + Tstrike), {
      earliest: tu,
      kind: 'strike',
      vEnd: v,
      lim: LIMITS.strike,
    });
    const slot = part === 'heel' ? this.heelSlot : { i: -1 },
      P = HAND_PARTS[part];
    g.at(ta, (G) => {
      slot.i = G.onTop(at[0], at[1]) ? G.tap({ part, v, at, rest: o.rest || 0 }) : -1;
    });
    this._late('tap', t, ta, { part });
    this.notes.push({ t: ta, tap: part, at });
    if (part === 'heel') {
      this.heelDown = (o.rest || 0) > 0;
      if (!this.heelDown) {
        E.busy(ta + P.contact * 1.5);
        E.go([0, 0, 0.012], ta + 0.08, { earliest: ta + P.contact * 1.5 });
      }
    } else if (o.rest) {
      const dur = o.hold ?? 0.15;
      g.at(ta + dur, (G) => {
        if (slot.i >= 0) G.press(slot.i, 0, 0.03);
      });
      E.busy(ta + dur + 0.03);
      E.go(restP, ta + dur + 0.09, { earliest: ta + dur + 0.03 });
    } else {
      E.busy(ta + P.contact * 1.5);
      E.go(restP, ta + 0.08, { earliest: ta + P.contact * 1.5 });
    }
  }
  /** live strumming, one string at a time as a swipe crosses them (o.sweep): if the same finger plucked the neighbouring
   *  string a moment ago it is still sweeping, so it carries straight on across (no return between strings), like _strum */
  _sweep(r) {
    const g = this.g,
      o = r.o,
      k = this._finger(r.s, o),
      F = this.rf[k],
      S = this._sw,
      x = this.XS - (o.from ?? 0.13),
      loc = [x, this.strY(r.s, x), ZS];
    const dir = S ? r.s - S.s : 0;
    if (!(
      S &&
      S.k === k &&
      Math.abs(dir) === 1 &&
      (!S.dir || dir === S.dir) &&
      r.t - S.t < 0.09 &&
      F.segs[F.segs.length - 1] === S.follow
    )) {
      this._right(r);
      this._sw = {
        k,
        s: r.s,
        t: r.t,
        ta: this.notes[this.notes.length - 1].t,
        dir: 0,
        follow: F.segs[F.segs.length - 1],
      };
      return;
    }
    F.segs.pop();
    F.p = S.follow.p0.slice();
    F.tFree = S.ta; // it never went back: the follow-through is replaced by the sweep
    const dt = 0.0116 / (LIMITS.finger.a * 0.012),
      ta = Math.max(r.t, S.ta + dt, this.now()),
      end = sub(loc, this.rh.p);
    F.segs.push({ t0: S.ta, t1: ta, p0: F.p.slice(), p1: end, lim: LIMITS.finger, kind: 'sweep' });
    F.p = end;
    F.tFree = ta + 0.012;
    g.at(ta, (G) => G.pluck(r.s, o));
    this._late('pluck', r.t, ta, { s: r.s });
    this.notes.push({ t: ta, s: r.s });
    F.go(add(end, [0, dir * 0.008, 0.004]), ta + 0.05, { earliest: ta + 0.012 });
    this._sw = { k, s: r.s, t: r.t, ta, dir, follow: F.segs[F.segs.length - 1] };
  }
  _strum(list, gap) {
    const g = this.g,
      n = list.length,
      dir = Math.sign(list[n - 1].s - list[0].s) || -1,
      k = list[0].o.finger || (dir < 0 ? 'p' : 'i');
    const loc = (r) => {
      const x = this.XS - (r.o.from ?? 0.13);
      return [x, this.strY(r.s, x), ZS];
    };
    const t0 = this._reach(k, loc(list[0]), list[0].t),
      F = this.rf[k];
    // crossing speed: what was asked, but a fingertip leaving a string can only be moving so fast
    let dt = gap ?? (list[n - 1].t - list[0].t) / (n - 1);
    const vmax = LIMITS.finger.a * 0.012;
    dt = Math.max(dt, 0.0116 / vmax);
    list.forEach((r, i) => {
      const ta = t0 + i * dt;
      g.at(ta, (G) => G.pluck(r.s, r.o));
      this._late('pluck', r.t, ta, { s: r.s });
      this.notes.push({ t: ta, s: r.s });
    });
    const end = sub(loc(list[n - 1]), this.rh.p),
      T = (n - 1) * dt;
    F.segs.push({ t0, t1: t0 + T, p0: F.p.slice(), p1: end, lim: LIMITS.finger, kind: 'sweep' });
    F.p = end;
    F.tFree = t0 + T + 0.012;
    F.go(add(end, [0, dir * 0.008, 0.004]), t0 + T + 0.05, { earliest: t0 + T + 0.012 });
  }

  // ---- left hand ----------------------------------------------------------------------------------------------
  /** can the four fingers hold these notes with the first finger at fret p? (the same rule the assignment below uses) */
  _fits(all, p) {
    const used = new Set(),
      top = (j) => p + j - 1 + (j === 4 ? 1 : 0),
      done = [];
    for (const e of [...all].sort((a, b) => a.f - b.f || b.s - a.s)) {
      const one = done.find((x) => x.j === 1),
        between = (x) =>
          all.every((y) => !(y.s > Math.min(x.s, e.s) && y.s < Math.max(x.s, e.s)) || y.f >= e.f);
      if (one && one.f === e.f && between(one)) {
        done.push({ ...e, j: 1 });
        continue;
      }
      let j = 0;
      for (let c = 1; c <= 4; c++)
        if (!used.has(c) && e.f >= p && e.f <= top(c) && (c > 1 || e.f === p)) {
          j = c;
          break;
        }
      if (!j) return false;
      used.add(j);
      done.push({ ...e, j });
    }
    return true;
  }
  _left(T, reqs, fut = null) {
    const g = this.g,
      r0 = reqs[0];
    if (r0.k === 'bend') {
      g.at(Math.max(T, this.now()), (G) => G.bend(r0.s, r0.z, r0.time));
      return;
    }
    if (r0.k === 'slide' || r0.k === 'drag') {
      // the finger stays on the string and the whole hand travels with it
      const L = this.grip.get(r0.s) || [],
        e = L[L.length - 1];
      if (!e) return;
      const Dx = Math.abs(this.fx(r0.f) - this.fx(e.f));
      // a short slide that stays inside the hand's reach (frets P..P+4): only that finger travels, the others keep their notes
      if (r0.k === 'slide' && r0.f >= this.P && r0.f <= this.P + 4 && e.j) {
        const F = this.lf[e.j],
          time = Math.max(r0.time, moveTime(Dx, LIMITS.finger)),
          ts = Math.max(T, this.now(), F.tFree);
        g.at(ts, (G) => G.slide(r0.s, r0.f, time, 0, r0.so));
        this._late('slide', T, ts, { s: r0.s });
        const p1 = sub(this.lloc(r0.s, r0.f, false), this.lh.p);
        F.segs.push({ t0: ts, t1: ts + time, p0: F.p.slice(), p1, lim: LIMITS.finger, kind: 'move' });
        F.p = p1;
        F.tFree = ts + time;
        e.f = r0.f;
        return;
      }
      const time = Math.max(r0.time, moveTime(Dx, LIMITS.arm)),
        ts = Math.max(T, this.now(), this.lh.tFree, this.lf[e.j].tFree);
      for (const [s, M] of this.grip)
        if (s !== r0.s && M.length) {
          g.at(ts, (G) => G.fret(s, 0, { lift: 0.03 }));
          this.grip.set(s, []);
        }
      g.at(ts, (G) => (r0.k === 'drag' ? G.drag(r0.s, r0.f, time) : G.slide(r0.s, r0.f, time, 0, r0.so)));
      this._late(r0.k, T, ts, { s: r0.s });
      const P2 = Math.max(1, this.P + (r0.f - e.f)),
        hp = [this.lh.p[0] + this.fx(r0.f) - this.fx(e.f), 0, 0.02];
      this.lh.segs.push({
        t0: ts,
        t1: ts + time,
        p0: this.lh.p.slice(),
        p1: hp,
        lim: LIMITS.arm,
        kind: 'move',
      });
      this.lh.p = hp;
      this.lh.tFree = ts + time;
      this.lf[e.j].busy(ts + time);
      e.f = r0.f;
      this.P = P2;
      return;
    }
    if (r0.k === 'pullOff') {
      const L = this.grip.get(r0.s) || [];
      if (r0.f > 0 && !L.some((e) => e.f === r0.f))
        this._left(T - 0.03, [{ k: 'fret', s: r0.s, f: r0.f, o: { keep: true }, t: T - 0.03 }]);
      const ts = Math.max(T, this.now());
      g.at(ts, (G) => G.pullOff(r0.s, r0.f, r0.flick));
      const M = this.grip.get(r0.s) || [];
      for (const e of M) if (e.f !== r0.f) this.lf[e.j].busy(ts + 0.02);
      this.grip.set(
        r0.s,
        M.filter((e) => e.f === r0.f),
      );
      this.notes.push({ t: ts, s: r0.s });
      return;
    }
    // presses and releases wanted at T
    const want = new Map();
    for (const [s, L] of this.grip)
      want.set(
        s,
        L.map((e) => ({ ...e })),
      );
    const liftOpt = {};
    for (const r of reqs) {
      if (r.f === 0) {
        want.set(r.s, []);
        liftOpt[r.s] = r.o.lift;
        continue;
      }
      const e = { f: r.f, touch: !!r.o.touch, r },
        L = want.get(r.s) || [];
      if (r.o.keep) {
        if (!L.some((x) => x.f === e.f && x.touch === e.touch)) L.push(e);
        want.set(r.s, L);
      } else {
        const same = L.find((x) => x.f === e.f && x.touch === e.touch);
        want.set(r.s, [same ? { ...same, r } : e]);
      }
    }
    let all = [];
    for (const [s, L] of want)
      for (const e of L) {
        e.s = s;
        all.push(e);
      }
    let frets = all.map((e) => e.f),
      P2 = this.P;
    if (frets.length && Math.max(...frets) - Math.min(...frets) > 4) {
      // one hand cannot span that: it goes where the new notes are, and whatever it was holding out of reach is let go
      const lo = Math.min(...all.filter((e) => e.r).map((e) => e.f));
      for (const [s, L] of want)
        want.set(
          s,
          L.filter((e) => e.r || (e.f >= lo && e.f <= lo + 4)),
        );
      all = all.filter((e) => e.r || (e.f >= lo && e.f <= lo + 4));
      frets = all.map((e) => e.f);
      this.letGo = (this.letGo || 0) + 1;
    }
    // reading ahead also means seeing a barre: three strings on one fret above the hand's first finger cannot be held
    const barre = this.look
      ? [...new Set(frets)].find(
          (f) => f > this.P && frets.filter((x) => x === f).length >= 3 && f === Math.min(...frets),
        )
      : undefined;
    if (frets.length) {
      const lo = Math.min(...frets),
        hi = Math.max(...frets);
      if (lo < this.P || hi > this.P + 3 || barre !== undefined) {
        P2 = Math.max(1, lo);
        // reading ahead (opts.look): of the positions that reach these notes, the one that also reaches most of the next ones
        // (a melody walking down 12-10-8 is played from one place, not with a shift per note); ties: the nearest one
        if (barre !== undefined && barre <= lo && barre >= hi - 4) P2 = barre;
        else if (fut && fut.length) {
          let best = -Infinity;
          for (let p = Math.max(1, hi - 4); p <= lo; p++) {
            if (!this._fits(all, p)) continue;
            const sc =
              fut.filter((f) => f >= p && f <= p + 3).length +
              0.5 * fut.filter((f) => f === p + 4).length -
              0.01 * Math.abs(p - this.P);
            if (sc > best) {
              best = sc;
              P2 = p;
            }
          }
        }
      }
    }
    // a one-fret move of the hand that keeps every wanted note in reach is a pivot: held fingers stay on their strings
    const pivot = P2 !== this.P && Math.abs(P2 - this.P) <= 1 && frets.every((f) => f >= P2 && f <= P2 + 4);
    let shift = P2 !== this.P && !pivot;
    const top = (j) => P2 + j - 1 + (j === 4 ? 1 : 0),
      keptJ = all.map((e) => e.j);
    // fingers: held notes keep theirs (unless the hand shifts); if a kept finger blocks a new note the grip is re-fingered
    // as a whole (those fingers lift and press again), and only a grip no hand can finger counts as out of reach
    const assign = (commit) => {
      const used = new Set();
      let bad = 0;
      all.forEach((e, i) => {
        e.j = keptJ[i];
        if (e.j && !shift) used.add(e.j);
        else e.j = 0;
      });
      for (const e of all.filter((x) => !x.j).sort((a, b) => a.f - b.f || b.s - a.s)) {
        const one = all.find((x) => x.j === 1);
        const between = (x) =>
          all.every((y) => !(y.s > Math.min(x.s, e.s) && y.s < Math.max(x.s, e.s)) || y.f >= e.f);
        if (one && one.f === e.f && between(one)) {
          e.j = 1;
          continue;
        } // a barre with the first finger
        let j = 0;
        for (let c = 1; c <= 4; c++)
          if (!used.has(c) && e.f >= P2 && e.f <= top(c) && (c > 1 || e.f === P2)) {
            j = c;
            break;
          }
        if (!j) {
          const sameFret = all.find((x) => x.j && x.f === e.f);
          j = sameFret ? sameFret.j : [4, 3, 2, 1].find((c) => !used.has(c)) || 4;
          if (!sameFret) {
            bad++;
            if (commit) {
              this.unplayable = (this.unplayable || 0) + 1;
              (this.unplayableAt ||= []).push({
                t: T,
                s: e.s,
                f: e.f,
                grip: all.map((x) => x.s + ':' + x.f).join(' '),
              });
            }
          }
        }
        e.j = j;
        used.add(j);
      }
      return bad;
    };
    if (!shift && assign(false)) shift = true;
    assign(true);
    // what each finger leaves and where it goes
    const now = this.now(),
      handP = shift || pivot ? [this.fx(P2), 0, 0.02] : this.lh.p,
      Dshift = dist(this.lh.p, handP),
      plans = [];
    for (let j = 1; j <= 4; j++) {
      const F = this.lf[j],
        before = [],
        after = all.filter((e) => e.j === j);
      for (const [s, L] of this.grip)
        for (const e of L) if (e.j === j) before.push({ s, f: e.f, touch: e.touch });
      const leave = before.filter(
        (b) => shift || !after.some((a) => a.s === b.s && a.f === b.f && a.touch === b.touch),
      );
      const arrive = after.filter(
        (a) => shift || !before.some((b) => a.s === b.s && a.f === b.f && a.touch === b.touch),
      );
      if (!leave.length && !arrive.length) continue;
      const roll = arrive.length && before.length && !leave.length; // the finger stays and lays down over one more string
      const tgt = arrive.length ? sub(this.lloc(arrive[0].s, arrive[0].f, arrive[0].touch), handP) : null;
      const liftDur = leave.length
        ? Math.max(
            ...leave.map((b) => liftOpt[b.s] ?? (arrive[0] && arrive[0].r && arrive[0].r.o.lift) ?? 0.03),
          )
        : 0;
      const offAfter = liftDur * LIFT_OVERLAP; // when the finger is free to travel
      const fly =
        tgt && !roll
          ? Math.max(moveTime(dist(F.p, tgt), LIMITS.finger), shift ? moveTime(Dshift, LIMITS.arm) : 0)
          : 0;
      const explicit = leave.length && leave.every((b) => b.s in liftOpt) && !arrive.length;
      // a finger leaves in time to fly to its new place; when the whole hand shifts, every finger must be off before it goes
      let start =
        explicit && !shift
          ? Math.max(T, now)
          : Math.max(T - Math.max(fly, shift ? moveTime(Dshift, LIMITS.arm) : 0) - offAfter, F.tFree, now);
      // ...but never before the note it holds has been plucked and spoken: a player plucks, then shifts (and lands a bit late).
      // (capped so the new notes are still stopped before their own plucks: the right hand is planned first, its times are known)
      if (leave.length) {
        // (a pluck within 10 ms of the new grip was played for the new grip)
        let wait = Math.max(...leave.map((b) => this._spoke(b.s, T - 0.01) + SPEAK));
        for (const a of arrive)
          wait = Math.min(
            wait,
            this._next(a.s, T - 0.05) -
              0.008 -
              Math.max(fly, shift ? moveTime(Dshift, LIMITS.arm) : 0) -
              offAfter,
          );
        start = Math.max(start, wait);
      }
      plans.push({ j, F, leave, arrive, tgt, liftDur, offAfter, fly, start, roll });
    }
    // a guide finger: in a change of position one finger does not lift. It eases off to a light touch, rides along its
    // string with the hand and is lifted (or pressed again) at the other end. On a wound string that is the squeak.
    let guide = null;
    if (shift && this.guide && moveTime(Dshift, LIMITS.arm) >= 0.08)
      for (const p of plans)
        for (const b of p.leave) if (!b.touch && (!guide || b.s > guide.b.s)) guide = { p, b };
    if (guide) {
      const f2 = Math.min(19, Math.max(1, guide.b.f + (P2 - this.P)));
      guide.f2 = f2;
      guide.stay = guide.p.arrive.some((a) => a.s === guide.b.s && a.f === f2 && !a.touch);
    }
    // a finger leaving a string another finger keeps holding: fret(s, 0) would lift that one too (the engine lifts every finger
    // on the string) while the grip still counts it as down, so the string is stopped at the kept fret instead
    const kept = (s) =>
      shift
        ? null
        : (want.get(s) || [])
            .filter(
              (e) =>
                !plans.some((p) => p.arrive.some((a) => a.s === s && a.f === e.f && a.touch === e.touch)),
            )
            .sort((a, b) => b.f - a.f)[0];
    for (const p of plans)
      for (const b of p.leave) {
        if (guide && guide.b === b) continue;
        const s = b.s,
          lift = p.liftDur || 0.03,
          K = kept(s);
        g.at(p.start, (G) =>
          K ? G.fret(s, K.f, { lift, touch: K.touch, time: 0.004 }) : G.fret(s, 0, { lift }),
        );
      }
    let th = -Infinity;
    if (pivot) this.lh.go(handP, T, { earliest: now, comfort: 1.3 }); // the hand eases over while the fingertips stay put
    if (shift) {
      const off = Math.max(now, ...plans.filter((p) => p.leave.length).map((p) => p.start + p.offAfter));
      th = this.lh.go(handP, T, { earliest: off === -Infinity ? now : off, comfort: 1.3 });
    }
    if (guide) {
      const sg = this.lh.segs[this.lh.segs.length - 1],
        s = guide.b.s,
        f2 = guide.f2,
        dur = sg.t1 - sg.t0,
        F = guide.p.F;
      const ff = guide.p.tgt && !guide.stay ? moveTime(dist(F.p, guide.p.tgt), LIMITS.finger) : 0;
      // a player wants the shift quiet: the finger lightens before the hand moves (lead), and the faster the hand goes the
      // lighter it leans, so the rub stays about as loud as a slow 0.5 m/s shift at 1 N (rubbing noise grows as speed^0.75)
      const lead = this.firmGuide ? 0 : Math.max(0, Math.min(GUIDE_LEAD, sg.t0 - now)),
        vpk = (1.875 * dist(this.lloc(s, guide.b.f, false), this.lloc(s, f2, false))) / Math.max(dur, 1e-3);
      const touch =
        Math.max(0.2, Math.min(1, Math.pow(0.5 / Math.max(vpk, 1e-3), 0.75))) * (s >= 3 ? 0.7 : 1); // wound strings: lighter still
      g.at(sg.t0 - lead, (G) => G.drag(s, f2, dur, 0.025, this.firmGuide ? {} : { touch, lead }));
      this.guides++;
      if (guide.stay) guide.p.free = sg.t0;
      else {
        const tl = Math.max(sg.t0 + 0.04, th - ff - 0.03);
        g.at(tl, (G) => G.liftGuides(s, 0.03));
        guide.p.free = tl + 0.03;
      }
    }
    for (const p of plans) {
      if (!p.arrive.length) {
        p.F.busy(p.free ?? p.start + p.offAfter);
        continue;
      }
      const ta = p.roll
        ? Math.max(T, now)
        : p.F.go(p.tgt, Math.max(T, th), { earliest: p.free ?? p.start + p.offAfter, comfort: 1.2 });
      for (const a of p.arrive) {
        const o = { ...(a.r ? a.r.o : {}) };
        if ((want.get(a.s) || []).length > 1) o.keep = true;
        const s = a.s,
          f = a.f;
        g.at(ta, (G) => G.fret(s, f, o));
        const tReq = a.r ? a.r.t : T;
        this.pressLate[s].push([tReq, ta]);
        this._late('fret', tReq, ta, { s, f });
        if (o.time !== undefined && o.time <= 0.01) this.notes.push({ t: ta, s });
      }
      p.F.busy(ta + 0.02);
    }
    this.grip = new Map();
    for (const [s, L] of want)
      this.grip.set(
        s,
        L.map((e) => ({ f: e.f, j: e.j, touch: e.touch })),
      );
    this.P = P2;
  }

  /** when string s was last plucked before t (a pluck at or after t belongs to the new grip) */
  _spoke(s, t) {
    const a = this._idx(s);
    let lo = 0,
      hi = a.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (a[m] < t) lo = m + 1;
      else hi = m;
    }
    return lo ? a[lo - 1] : -Infinity;
  }
  /** the first pluck of string s at or after t */
  _next(s, t) {
    const a = this._idx(s);
    let lo = 0,
      hi = a.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (a[m] < t) lo = m + 1;
      else hi = m;
    }
    return lo < a.length ? a[lo] : Infinity;
  }
  _idx(s) {
    const n = this.notes;
    if (!this._pk || this._pkN !== n.length) {
      this._pk = [[], [], [], [], [], []];
      for (const x of n) if (x.s >= 0 && x.s < 6) this._pk[x.s].push(x.t);
      for (const a of this._pk) a.sort((a, b) => a - b);
      this._pkN = n.length;
    }
    return this._pk[s];
  }

  /** the flat of the right hand comes down across all six strings and stops them */
  stopStrings(t, time = 0.25) {
    const x = this.XS - 0.13,
      ta = this._moveRight([x, 0, ZS], t);
    this.g.at(ta, (G) => {
      for (let s = 0; s < 6; s++) G.mute(s, time);
    });
    for (const k of 'pima') this.rf[k].busy(ta + time);
    return ta;
  }
  /** stop playing: nothing that has not started yet will happen; moves under way are finished (a hand cannot freeze in mid-air) */
  halt() {
    const now = this.g.time;
    this.g.events.length = 0;
    this.req = [];
    for (const E of this.effectors()) {
      E.segs = E.segs.filter((S) => S.t0 <= now);
      const L = E.segs[E.segs.length - 1];
      if (L) {
        E.p = L.p1.slice();
        E.tFree = Math.max(L.t1, now);
      } else E.tFree = now;
    }
    this.grip = new Map();
    for (let s = 0; s < 6; s++) {
      this.g.fret(s, 0);
      this.g.mute(s, 0.3);
    }
    if (this.heelDown) this._heel(false, now + 0.06);
  }

  // ---- looking at the result ----------------------------------------------------------------------------------
  /** where everything is at time t (guitar coordinates), for a display */
  pose(t) {
    const rh = this.rh.at(t),
      lh = this.lh.at(t),
      hz = this.heel.at(t)[2];
    return {
      rh,
      rf: Object.fromEntries([...'pima'].map((k) => [k, add(rh, this.rf[k].at(t))])),
      heel: [rh[0] + PART_OFF.heel[0], rh[1] + PART_OFF.heel[1], hz],
      lh,
      lf: [1, 2, 3, 4].map((j) => add(lh, this.lf[j].at(t))),
    };
  }
  trim(t) {
    for (const E of this.effectors()) E.trim(t);
    if (this.late.length > 200) this.late.splice(0, 100);
    for (const L of this.pressLate) if (L.length > 50) L.splice(0, 25);
  }
  effectors() {
    return [this.rh, ...Object.values(this.rf), this.heel, this.lh, ...this.lf.slice(1)];
  }
  /** the no-teleport check: every move of every hand and fingertip, against what a person can do */
  audit() {
    const out = { moves: 0, jumps: 0, tooFast: 0, overlaps: 0, worst: [], peak: {} };
    for (const E of this.effectors()) {
      let prev = null;
      for (const S of E.segs) {
        const D = dist(S.p0, S.p1),
          T = S.t1 - S.t0;
        out.moves++;
        if (prev && dist(prev.p1, S.p0) > 1e-9) out.jumps++;
        if (prev && S.t0 < prev.t1 - 1e-9) out.overlaps++;
        let v =
            S.kind === 'strike' ? S.vEnd : S.kind === 'sweep' || S.kind === 'track' ? D / T : (1.875 * D) / T,
          a =
            S.kind === 'strike'
              ? (S.vEnd * S.vEnd) / (2 * D)
              : S.kind === 'sweep'
                ? D / T / 0.012
                : (5.7735 * D) / (T * T);
        if (S.kind === 'track') {
          // followed a live finger: speed change from the segment before (they come every few ms)
          const vel = (Q) => sub(Q.p1, Q.p0).map((c) => c / Math.max(1e-9, Q.t1 - Q.t0)),
            joined = prev?.kind === 'track' && S.t0 - prev.t1 < 1e-6,
            pv = joined ? vel(prev) : [0, 0, 0];
          a = Math.hypot(...sub(vel(S), pv)) / Math.max(1e-9, (T + (joined ? prev.t1 - prev.t0 : T)) / 2);
        }
        const P = (out.peak[S.lim.name] ||= { v: 0, a: 0, vLimit: S.lim.v, aLimit: S.lim.a });
        P.v = Math.max(P.v, v);
        P.a = Math.max(P.a, a);
        if (v > S.lim.v * 1.001 || a > S.lim.a * 1.001) {
          out.tooFast++;
          out.worst.push({ who: E.name, t: S.t0, D, T, v, a });
        }
        prev = S;
      }
    }
    const L = this.late.map((x) => x.by);
    out.actions = this.count;
    out.late = L.length;
    out.latest = L.length ? Math.max(...L) : 0;
    out.unplayable = this.unplayable || 0;
    return out;
  }
}
