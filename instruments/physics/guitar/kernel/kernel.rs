// Hot loops of the guitar physics (strings, frets, soundboard modes, radiation to the mics),
// compiled to WebAssembly so the full model runs faster than real time.
// The JavaScript side (src/engine.js) owns the playing gestures and writes the per-node
// coefficients; the equations stepped here are documented there.
#![no_std]
#![allow(static_mut_refs)]
use core::arch::wasm32::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}

const NS: usize = 6;
const MAXN: usize = 512;
const MAXM: usize = 192;
const MAXP: usize = 96;
const MAXMIC: usize = 6;
const RING: usize = 4096;
const NF: usize = 19;
const MAXPL: usize = 4;
const PLW: usize = 16;
const CHUNK: usize = 128;
const MAXT: usize = 4; // hand parts that can be on the top at once
const NTAB: usize = 65536; // surface roughness profile (one sample per 10 micrometres of sliding)

static mut Y: [[[f64; MAXN]; 2]; NS] = [[[0.0; MAXN]; 2]; NS];
static mut Z: [[[f64; MAXN]; 2]; NS] = [[[0.0; MAXN]; 2]; NS];
static mut CUR: [u32; NS] = [0; NS];
static mut LY: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
static mut QY: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
static mut LZ: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
static mut QZ: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
static mut C0: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
static mut CM: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
static mut CTY: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
static mut CTZ: [[f64; MAXN]; NS] = [[0.0; MAXN]; NS];
// 0 N, 1 lam2_0, 2 mu2, 3 s1, 4 s2, 5 T, 6 h, 7 EA/(L T), 8 fk, 9 tfac, 10 by, 11 bz, 12 zd, 13 Fy, 14 Fz, 15 tmax
static mut PAR: [[f64; 16]; NS] = [[0.0; 16]; NS];
static mut FI: [[i32; NF]; NS] = [[0; NF]; NS];
static mut FA: [[f64; NF]; NS] = [[0.0; NF]; NS];
static mut FG: [[f64; NF]; NS] = [[0.0; NF]; NS];
static mut CONTACT: [u32; NS] = [0; NS];
static mut FOFF: [u32; NS] = [0; NS]; // frets out of play (hidden under a fingertip)
static mut ARMED: [u32; NS] = [0x7ffff; NS];
static mut ZPIN: [i32; NS] = [-1; NS]; // fret the string is pressed on by a finger (friction holds it sideways too)
static mut ZT: [f64; NS] = [0.0; NS]; // sideways offset there (bends)
static mut DIRTY: [u32; NS] = [0; NS];
// pluck slots: 0 active, 1 n, 2 nRamp, 3 nRel, 4 Fy, 5 Fz, 6 count, 7 touching
static mut PL: [[[f64; 8]; MAXPL]; NS] = [[[0.0; 8]; MAXPL]; NS];
static mut PLI: [[[i32; PLW]; MAXPL]; NS] = [[[0; PLW]; MAXPL]; NS];
static mut PLWT: [[[f64; PLW]; MAXPL]; NS] = [[[0.0; PLW]; MAXPL]; NS];

static mut Q: [f64; MAXM] = [0.0; MAXM];
static mut Q1: [f64; MAXM] = [0.0; MAXM];
static mut C1: [f64; MAXM] = [0.0; MAXM];
static mut OMG: [f64; MAXM] = [0.0; MAXM];
static mut IG: [f64; MAXM] = [0.0; MAXM];
static mut FM: [f64; MAXM] = [0.0; MAXM];
static mut ACC: [f32; MAXM] = [0.0; MAXM];
static mut PY: [[f64; MAXM]; NS] = [[0.0; MAXM]; NS];
static mut PZ: [[f64; MAXM]; NS] = [[0.0; MAXM]; NS];
static mut PVEL: [f64; MAXM] = [0.0; MAXM];
static mut PV: [[f32; MAXM]; MAXP] = [[0.0; MAXM]; MAXP];
static mut RINGB: [[f32; RING]; MAXP] = [[0.0; RING]; MAXP];
// 0 nm, 1 np, 2 k, 3 Yz, 4 couple, 5 hpA, 6 liA, 7 nmic, 8 rp, 9 cRad, 10 fs
static mut BP: [f64; 16] = [0.0; 16];
static mut MD: [[f32; MAXP]; MAXMIC] = [[0.0; MAXP]; MAXMIC];
static mut MG1: [[f32; MAXP]; MAXMIC] = [[0.0; MAXP]; MAXMIC];
static mut MG2: [[f32; MAXP]; MAXMIC] = [[0.0; MAXP]; MAXMIC];
static mut MG3: [[f32; MAXP]; MAXMIC] = [[0.0; MAXP]; MAXMIC];
static mut MST: [[f64; 4]; MAXMIC] = [[0.0; 4]; MAXMIC];
static mut OUT: [[f32; CHUNK]; MAXMIC + 2] = [[0.0; CHUNK]; MAXMIC + 2];
// Hands on the soundboard. Each slot is one piece of the hand (fingertip, nail, thumb, heel of the palm): a mass that
// meets the top through its own flesh (a stiffening, lossy spring), at a spot given by TW = the shape of every mode
// under the contact patch. The collision is solved here sample by sample, so the force, how long the hand stays on
// the wood, the bounce and the damping of a resting hand all come out of the mechanics.
// 0 active, 1 z (m, hand surface above the resting top), 2 v (m/s), 3 mass (kg), 4 K (N/m^1.5), 5 c (s/m),
// 6 hold (N, the arm pressing in), 7 hold target, 8 hold change per sample, 9 force now (out), 10 peak force (out),
// 11 impulse (out, N s), 12 samples in contact (out), 13 roughness gain, 14 place in the roughness profile,
// 15 profile samples per audio sample (= sliding speed), 16 samples of sliding left, 17 top displacement there (out),
// 18 leave when it bounces off, 19 work done on the top (out, J), 20 damping of the arm holding the hand down (N s/m)
static mut TW: [[f64; MAXM]; MAXT] = [[0.0; MAXM]; MAXT];
static mut TWD: [[f64; MAXM]; MAXT] = [[0.0; MAXM]; MAXT];
static mut TP: [[f64; 24]; MAXT] = [[0.0; 24]; MAXT];
static mut RTAB: [f32; NTAB] = [0.0; NTAB];
static mut EXTF: [f64; MAXM] = [0.0; MAXM];
static mut EXTON: u32 = 0;
// A fingertip sliding along a string. On a wound string the skin rides over the windings: a force on the string that
// repeats once per winding passed, plus the finer roughness of skin on wire.
// 0 force amplitude (N; 0 = off), 1 place within one winding (0..1), 2 windings passed per sample (= sliding speed),
// 3 node, 4 how far past that node (0..1), 5 share of unperiodic roughness, 6 place in the roughness profile, 7 its step
// The rubbing also pulls the string along its length (friction). The string passes that pull to the saddle, which
// stands above the top, so it rocks the bridge: 8 that force's amplitude at the saddle (N), 9 the signal now (out),
// SQW = how a force along the string at saddle height drives every mode (the slope of the mode there x saddle height)
static mut SQ: [[f64; 12]; NS] = [[0.0; 12]; NS];
static mut SQW: [[f64; MAXM]; NS] = [[0.0; MAXM]; NS];

#[no_mangle]
pub unsafe extern "C" fn ptr(id: u32, a: u32, b: u32) -> *mut u8 {
    let (a, b) = (a as usize, b as usize);
    match id {
        0 => Y[a][b].as_mut_ptr() as *mut u8,
        1 => Z[a][b].as_mut_ptr() as *mut u8,
        2 => CUR.as_mut_ptr() as *mut u8,
        3 => C0[a].as_mut_ptr() as *mut u8,
        4 => CM[a].as_mut_ptr() as *mut u8,
        5 => CTY[a].as_mut_ptr() as *mut u8,
        6 => CTZ[a].as_mut_ptr() as *mut u8,
        7 => PAR[a].as_mut_ptr() as *mut u8,
        8 => FI[a].as_mut_ptr() as *mut u8,
        9 => FA[a].as_mut_ptr() as *mut u8,
        10 => FG[a].as_mut_ptr() as *mut u8,
        11 => CONTACT.as_mut_ptr() as *mut u8,
        12 => DIRTY.as_mut_ptr() as *mut u8,
        13 => PL[a][b].as_mut_ptr() as *mut u8,
        14 => PLI[a][b].as_mut_ptr() as *mut u8,
        15 => PLWT[a][b].as_mut_ptr() as *mut u8,
        16 => Q.as_mut_ptr() as *mut u8,
        17 => Q1.as_mut_ptr() as *mut u8,
        18 => C1.as_mut_ptr() as *mut u8,
        19 => OMG.as_mut_ptr() as *mut u8,
        20 => IG.as_mut_ptr() as *mut u8,
        21 => PY[a].as_mut_ptr() as *mut u8,
        22 => PZ[a].as_mut_ptr() as *mut u8,
        23 => PVEL.as_mut_ptr() as *mut u8,
        24 => PV[a].as_mut_ptr() as *mut u8,
        25 => BP.as_mut_ptr() as *mut u8,
        26 => MD[a].as_mut_ptr() as *mut u8,
        27 => MG1[a].as_mut_ptr() as *mut u8,
        28 => MG2[a].as_mut_ptr() as *mut u8,
        29 => MG3[a].as_mut_ptr() as *mut u8,
        30 => MST[a].as_mut_ptr() as *mut u8,
        31 => OUT[a].as_mut_ptr() as *mut u8,
        32 => FOFF.as_mut_ptr() as *mut u8,
        33 => ZPIN.as_mut_ptr() as *mut u8,
        34 => ZT.as_mut_ptr() as *mut u8,
        35 => TW[a].as_mut_ptr() as *mut u8,
        36 => TWD[a].as_mut_ptr() as *mut u8,
        37 => TP[a].as_mut_ptr() as *mut u8,
        38 => RTAB.as_mut_ptr() as *mut u8,
        39 => SQ[a].as_mut_ptr() as *mut u8,
        40 => SQW[a].as_mut_ptr() as *mut u8,
        _ => core::ptr::null_mut(),
    }
}

#[inline(always)]
unsafe fn stencil(
    y: *const f64,
    yp: *mut f64,
    l: *mut f64,
    q: *mut f64,
    cm: *const f64,
    c0: *const f64,
    ct: *const f64,
    n: usize,
    aa: f64,
    bq: f64,
    s1: f64,
    s2: f64,
) -> f64 {
    let (va, vb, vs1, vs2) = (f64x2_splat(aa), f64x2_splat(bq), f64x2_splat(s1), f64x2_splat(s2));
    let (two, four, six) = (f64x2_splat(2.0), f64x2_splat(4.0), f64x2_splat(6.0));
    let mut acc = f64x2_splat(0.0);
    let mut a = 2usize;
    while a + 1 <= n {
        let ym2 = v128_load(y.add(a - 2) as *const v128);
        let ym1 = v128_load(y.add(a - 1) as *const v128);
        let yc = v128_load(y.add(a) as *const v128);
        let y1 = v128_load(y.add(a + 1) as *const v128);
        let y2 = v128_load(y.add(a + 2) as *const v128);
        let dxx = f64x2_add(f64x2_sub(y1, f64x2_mul(two, yc)), ym1);
        let d4 = f64x2_add(
            f64x2_sub(
                f64x2_add(y2, f64x2_mul(six, yc)),
                f64x2_mul(four, f64x2_add(y1, ym1)),
            ),
            ym2,
        );
        let old = v128_load(yp.add(a) as *const v128);
        let lo = v128_load(l.add(a) as *const v128);
        let qo = v128_load(q.add(a) as *const v128);
        let mut r = f64x2_sub(
            f64x2_mul(two, yc),
            f64x2_mul(old, v128_load(cm.add(a) as *const v128)),
        );
        r = f64x2_add(r, f64x2_mul(va, dxx));
        r = f64x2_sub(r, f64x2_mul(vb, d4));
        r = f64x2_sub(r, f64x2_mul(vs1, lo));
        r = f64x2_add(r, f64x2_mul(vs2, qo));
        r = f64x2_add(r, v128_load(ct.add(a) as *const v128));
        r = f64x2_mul(r, v128_load(c0.add(a) as *const v128));
        v128_store(yp.add(a) as *mut v128, r);
        v128_store(l.add(a) as *mut v128, dxx);
        v128_store(q.add(a) as *mut v128, d4);
        let dy = f64x2_sub(yc, ym1);
        acc = f64x2_add(acc, f64x2_mul(dy, dy));
        a += 2;
    }
    let mut st = f64x2_extract_lane::<0>(acc) + f64x2_extract_lane::<1>(acc);
    while a <= n {
        let (ym2, ym1, yc, y1, y2) = (
            *y.add(a - 2),
            *y.add(a - 1),
            *y.add(a),
            *y.add(a + 1),
            *y.add(a + 2),
        );
        let dxx = y1 - 2.0 * yc + ym1;
        let d4 = y2 + 6.0 * yc - 4.0 * (y1 + ym1) + ym2;
        let r = (2.0 * yc - *yp.add(a) * *cm.add(a) + aa * dxx - bq * d4 - s1 * *l.add(a)
            + s2 * *q.add(a)
            + *ct.add(a))
            * *c0.add(a);
        *yp.add(a) = r;
        *l.add(a) = dxx;
        *q.add(a) = d4;
        st += (yc - ym1) * (yc - ym1);
        a += 1;
    }
    st
}

#[inline(always)]
unsafe fn step_string(s: usize) {
    let p = &mut PAR[s];
    let n = p[0] as usize;
    let e = n + 1;
    let cur = CUR[s] as usize;
    let (y, yp) = {
        let b = Y[s].as_mut_ptr();
        ((*b.add(cur)).as_mut_ptr(), (*b.add(1 - cur)).as_mut_ptr())
    };
    let (z, zp) = {
        let b = Z[s].as_mut_ptr();
        ((*b.add(cur)).as_mut_ptr(), (*b.add(1 - cur)).as_mut_ptr())
    };
    *y.add(e) = p[10];
    *z.add(e) = p[11];
    *y = -*y.add(2);
    *z = -*z.add(2);
    *y.add(e + 1) = 2.0 * *y.add(e) - *y.add(e - 1);
    *z.add(e + 1) = 2.0 * *z.add(e) - *z.add(e - 1);
    let lam2 = p[1] * p[9];
    let (aa, bq) = (lam2 + p[3], p[2] + p[4]);
    let mut st = stencil(
        y,
        yp,
        LY[s].as_mut_ptr(),
        QY[s].as_mut_ptr(),
        CM[s].as_ptr(),
        C0[s].as_ptr(),
        CTY[s].as_ptr(),
        n,
        aa,
        bq,
        p[3],
        p[4],
    );
    st += stencil(
        z,
        zp,
        LZ[s].as_mut_ptr(),
        QZ[s].as_mut_ptr(),
        CM[s].as_ptr(),
        C0[s].as_ptr(),
        CTZ[s].as_ptr(),
        n,
        aa,
        bq,
        p[3],
        p[4],
    );
    let dy = *y.add(e) - *y.add(n);
    let dz = *z.add(e) - *z.add(n);
    st += dy * dy + dz * dz;
    let t = p[5] * p[9];
    p[13] = t * (*y.add(n) - *y.add(e)) / p[6];
    p[14] = t * (*z.add(n) - *z.add(e)) / p[6];
    let tf = 1.0 + p[7] * st / (2.0 * p[6]);
    p[9] = if tf > p[15] { p[15] } else { tf };
    // right hand contacts
    for k in 0..MAXPL {
        let pl = &mut PL[s][k];
        if pl[0] == 0.0 {
            continue;
        }
        let env = if pl[1] < pl[2] {
            0.5 * (1.0 - cosf(core::f64::consts::PI * pl[1] / pl[2]))
        } else {
            let r = (pl[1] - pl[2]) / pl[3];
            if r >= 1.0 {
                0.0
            } else {
                0.5 * (1.0 + cosf(core::f64::consts::PI * r))
            }
        };
        let cnt = pl[6] as usize;
        for j in 0..cnt {
            let a = PLI[s][k][j] as usize + 1;
            let g = env * PLWT[s][k][j] * p[8] * C0[s][a];
            *yp.add(a) += g * pl[4];
            *zp.add(a) += g * pl[5];
        }
        pl[1] += 1.0;
        if pl[7] != 0.0 && pl[1] >= pl[2] {
            pl[7] = 0.0;
            DIRTY[s] = 1;
        }
        if pl[1] >= pl[2] + pl[3] {
            pl[0] = 0.0;
        }
    }
    // a fingertip sliding along the string
    {
        let q = &mut SQ[s];
        if q[0] != 0.0 || q[8] != 0.0 {
            q[1] += q[2];
            if q[1] >= 1.0 {
                q[1] -= 1.0;
            }
            q[6] += q[7];
            if q[6] >= NTAB as f64 {
                q[6] -= NTAB as f64;
            }
            let x = 2.0 * q[1] - 1.0;
            let ax = if x < 0.0 { -x } else { x };
            let w = 4.0 * x * (1.0 - ax); // one smooth bump per winding
            let i0 = q[6] as usize;
            let fr = q[6] - i0 as f64;
            let r = RTAB[i0 & (NTAB - 1)] as f64 * (1.0 - fr) + RTAB[(i0 + 1) & (NTAB - 1)] as f64 * fr;
            q[9] = w + q[5] * r;
            let g = q[0] * q[9] * p[8];
            let a = q[3] as usize + 1;
            if a >= 2 && a + 1 <= n {
                *yp.add(a) += g * (1.0 - q[4]) * C0[s][a];
                *yp.add(a + 1) += g * q[4] * C0[s][a + 1];
            }
        }
    }
    // frets: one-sided rigid obstacles. A string resting on a fret is hinged there: the first node past
    // the fret is slaved to the crown (the string runs straight from the crown to the next node), and the
    // bending term of the node after it is rebuilt from the bending energy of the free part only, so the
    // contact neither creates nor destroys energy.
    let mut contact = 0u32;
    let off = FOFF[s];
    let mut armed = ARMED[s] & !off;
    for f in 0..NF {
        if off & (1 << f) != 0 {
            continue;
        }
        let a = FI[s][f] as usize;
        let al = FA[s][f];
        let yf = (1.0 + al) * *yp.add(a) - al * *yp.add(a + 1);
        if yf < FG[s][f] {
            if a + 2 <= n {
                let k1 = *y.add(a + 1) - 2.0 * *y.add(a) + *y.add(a - 1);
                let k2 = *y.add(a + 2) - 2.0 * *y.add(a + 1) + *y.add(a);
                let corr = k1 - al / (1.0 + al) * k2;
                *yp.add(a + 1) += bq * corr * C0[s][a + 1];
                QY[s][a + 1] -= corr;
            }
            let target = (FG[s][f] + al * *yp.add(a + 1)) / (1.0 + al);
            if armed & (1 << f) != 0 {
                *yp.add(a) = target;
            } else {
                // a fret that comes back into play under a string already pressed below it
                // takes the string up gently instead of snapping it
                let lim = *y.add(a) + 1.0e-5;
                if target <= lim {
                    *yp.add(a) = target;
                    armed |= 1 << f;
                } else if *yp.add(a) < lim {
                    *yp.add(a) = lim;
                }
            }
            contact |= 1 << f;
        } else {
            armed |= 1 << f;
        }
    }
    ARMED[s] = armed;
    // a string pressed on a fret by a fingertip cannot slide sideways on it (static friction):
    // the same hinge, applied to the motion parallel to the fingerboard
    if ZPIN[s] >= 0 {
        let f = ZPIN[s] as usize;
        let a = FI[s][f] as usize;
        let al = FA[s][f];
        if a + 2 <= n {
            let k1 = *z.add(a + 1) - 2.0 * *z.add(a) + *z.add(a - 1);
            let k2 = *z.add(a + 2) - 2.0 * *z.add(a + 1) + *z.add(a);
            let corr = k1 - al / (1.0 + al) * k2;
            *zp.add(a + 1) += bq * corr * C0[s][a + 1];
            QZ[s][a + 1] -= corr;
        }
        *zp.add(a) = (ZT[s] + al * *zp.add(a + 1)) / (1.0 + al);
    }
    CONTACT[s] = contact;
    *yp.add(1) = 0.0;
    *zp.add(1) = 0.0;
    CUR[s] = 1 - cur as u32;
}

// cosine on [0, pi] without libm (max error ~1e-9): cos(x) = sin(pi/2 - x), odd polynomial
#[inline(always)]
fn cosf(x: f64) -> f64 {
    let t = core::f64::consts::FRAC_PI_2 - x;
    let t2 = t * t;
    t * (1.0
        + t2 * (-1.0 / 6.0
            + t2 * (1.0 / 120.0
                + t2 * (-1.0 / 5040.0
                    + t2 * (1.0 / 362880.0 + t2 * (-1.0 / 39916800.0 + t2 * (1.0 / 6227020800.0)))))))
}

#[no_mangle]
pub unsafe extern "C" fn process(nframes: u32) {
    let nm = BP[0] as usize;
    let np = BP[1] as usize;
    let k = BP[2];
    let k2 = k * k;
    let ik2 = 1.0 / k2;
    let nmic = BP[7] as usize;
    let c_rad = BP[9] as f32;
    let couple = BP[4] != 0.0;
    let mut rp = BP[8] as usize;
    let nm2 = (nm + 1) & !1usize;
    let nm4 = (nm + 3) & !3usize;
    for i in 0..(nframes as usize) {
        for s in 0..NS {
            step_string(s);
        }
        // soundboard + air modes driven at the saddle
        let mut fy = [0.0f64; NS];
        let mut fz = [0.0f64; NS];
        for s in 0..NS {
            fy[s] = PAR[s][13];
            fz[s] = PAR[s][14];
        }
        // hands on the top
        if EXTON != 0 {
            for m in 0..nm2 {
                EXTF[m] = 0.0;
            }
            EXTON = 0;
        }
        for t in 0..MAXT {
            let tp = &mut TP[t];
            if tp[0] == 0.0 {
                continue;
            }
            if tp[16] > 0.0 {
                for m in 0..nm {
                    TW[t][m] += TWD[t][m];
                }
                tp[16] -= 1.0;
            }
            let (mut u, mut ud) = (0.0f64, 0.0f64);
            for m in 0..nm {
                u += TW[t][m] * Q[m];
                ud += TW[t][m] * (Q[m] - Q1[m]);
            }
            ud /= k;
            if tp[6] != tp[7] {
                let d = tp[7] - tp[6];
                tp[6] += if d > tp[8] {
                    tp[8]
                } else if d < -tp[8] {
                    -tp[8]
                } else {
                    d
                };
            }
            let pen = u - tp[1];
            let mut fc = 0.0f64;
            if pen > 0.0 {
                let root = f64x2_extract_lane::<0>(f64x2_sqrt(f64x2_splat(pen)));
                fc = tp[4] * pen * root * (1.0 + tp[5] * (ud - tp[2]));
                if fc < 0.0 {
                    fc = 0.0;
                }
                if tp[13] != 0.0 {
                    // sliding: the skin runs over the roughness of the surface
                    let pos = tp[14];
                    let i0 = pos as usize;
                    let fr = pos - i0 as f64;
                    let r =
                        RTAB[i0 & (NTAB - 1)] as f64 * (1.0 - fr) + RTAB[(i0 + 1) & (NTAB - 1)] as f64 * fr;
                    fc *= 1.0 + tp[13] * r;
                    if fc < 0.0 {
                        fc = 0.0;
                    }
                }
                tp[12] += 1.0;
            } else if tp[18] != 0.0 && tp[2] > 0.0 && tp[6] == 0.0 && tp[7] == 0.0 && tp[12] > 0.0 {
                tp[0] = 0.0;
            }
            tp[14] += tp[15];
            if tp[14] >= NTAB as f64 {
                tp[14] -= NTAB as f64;
            }
            tp[2] = (tp[2] + k * (fc - tp[6]) / tp[3])
                / (1.0 + if tp[6] > 0.0 { k * tp[20] / tp[3] } else { 0.0 });
            tp[1] += k * tp[2];
            tp[9] = fc;
            if fc > tp[10] {
                tp[10] = fc;
            }
            tp[11] += fc * k;
            tp[17] = u;
            tp[19] -= fc * ud * k;
            if fc != 0.0 {
                for m in 0..nm {
                    EXTF[m] -= TW[t][m] * fc;
                }
                EXTON = 1;
            }
        }
        for s in 0..NS {
            let fl = SQ[s][8] * SQ[s][9];
            if fl != 0.0 {
                for m in 0..nm {
                    EXTF[m] += SQW[s][m] * fl;
                }
                EXTON = 1;
            }
        }
        let mut m = 0;
        let vk2 = f64x2_splat(k2);
        let vik2 = f64x2_splat(ik2);
        let two = f64x2_splat(2.0);
        let mut bsum = [f64x2_splat(0.0); NS];
        let mut dsum = [f64x2_splat(0.0); NS];
        let mut vsum = f64x2_splat(0.0);
        while m < nm2 {
            let mut f = f64x2_splat(0.0);
            for s in 0..NS {
                f = f64x2_add(
                    f,
                    f64x2_mul(
                        v128_load(PY[s].as_ptr().add(m) as *const v128),
                        f64x2_splat(fy[s]),
                    ),
                );
                f = f64x2_add(
                    f,
                    f64x2_mul(
                        v128_load(PZ[s].as_ptr().add(m) as *const v128),
                        f64x2_splat(fz[s]),
                    ),
                );
            }
            f = f64x2_add(f, v128_load(EXTF.as_ptr().add(m) as *const v128));
            let qo = v128_load(Q.as_ptr().add(m) as *const v128);
            let q1 = v128_load(Q1.as_ptr().add(m) as *const v128);
            let mut qn = f64x2_sub(
                f64x2_mul(v128_load(C1.as_ptr().add(m) as *const v128), qo),
                f64x2_mul(v128_load(OMG.as_ptr().add(m) as *const v128), q1),
            );
            qn = f64x2_mul(
                f64x2_add(qn, f64x2_mul(vk2, f)),
                v128_load(IG.as_ptr().add(m) as *const v128),
            );
            let acc = f64x2_mul(f64x2_add(f64x2_sub(qn, f64x2_mul(two, qo)), q1), vik2);
            ACC[m] = f64x2_extract_lane::<0>(acc) as f32;
            ACC[m + 1] = f64x2_extract_lane::<1>(acc) as f32;
            v128_store(Q1.as_mut_ptr().add(m) as *mut v128, qo);
            v128_store(Q.as_mut_ptr().add(m) as *mut v128, qn);
            vsum = f64x2_add(
                vsum,
                f64x2_mul(v128_load(PVEL.as_ptr().add(m) as *const v128), f64x2_sub(qn, qo)),
            );
            for s in 0..NS {
                bsum[s] = f64x2_add(
                    bsum[s],
                    f64x2_mul(v128_load(PY[s].as_ptr().add(m) as *const v128), qn),
                );
                dsum[s] = f64x2_add(
                    dsum[s],
                    f64x2_mul(v128_load(PZ[s].as_ptr().add(m) as *const v128), qn),
                );
            }
            m += 2;
        }
        let ky = k * BP[3];
        for s in 0..NS {
            let p = &mut PAR[s];
            p[12] = (p[12] + ky * fz[s]) * 0.99995;
            if couple {
                p[10] = f64x2_extract_lane::<0>(bsum[s]) + f64x2_extract_lane::<1>(bsum[s]);
                p[11] = f64x2_extract_lane::<0>(dsum[s]) + f64x2_extract_lane::<1>(dsum[s]) + p[12];
            }
        }
        let vel = f64x2_extract_lane::<0>(vsum) + f64x2_extract_lane::<1>(vsum);
        // radiation: volume acceleration of each patch of the top goes into its delay line
        let mut src = 0.0f32;
        for j in 0..np {
            let mut a4 = f32x4_splat(0.0);
            let pv = PV[j].as_ptr();
            let mut m = 0;
            while m < nm4 {
                a4 = f32x4_add(
                    a4,
                    f32x4_mul(
                        v128_load(pv.add(m) as *const v128),
                        v128_load(ACC.as_ptr().add(m) as *const v128),
                    ),
                );
                m += 4;
            }
            let a = f32x4_extract_lane::<0>(a4)
                + f32x4_extract_lane::<1>(a4)
                + f32x4_extract_lane::<2>(a4)
                + f32x4_extract_lane::<3>(a4);
            RINGB[j][rp] = a;
            src += a;
        }
        for mi in 0..nmic {
            let (mut s1, mut s2, mut s3) = (0.0f32, 0.0f32, 0.0f32);
            for j in 0..np {
                let d = MD[mi][j];
                let di = d as usize;
                let fr = d - di as f32;
                let x = RINGB[j][(rp + RING - di) & (RING - 1)] * (1.0 - fr)
                    + RINGB[j][(rp + RING - di - 1) & (RING - 1)] * fr;
                s1 += MG1[mi][j] * x;
                s2 += MG2[mi][j] * x;
                s3 += MG3[mi][j] * x;
            }
            let st = &mut MST[mi];
            st[0] = BP[5] * (st[0] + s2 as f64 - st[1]);
            st[1] = s2 as f64;
            st[2] = BP[6] * st[2] + k * s3 as f64;
            OUT[mi][i] = c_rad * (s1 + st[0] as f32 + st[2] as f32);
        }
        OUT[nmic][i] = c_rad * src;
        OUT[nmic + 1][i] = (vel * BP[10]) as f32;
        rp = (rp + 1) & (RING - 1);
    }
    BP[8] = rp as f64;
}
