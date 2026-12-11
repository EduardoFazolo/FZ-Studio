//! Fundamental acoustic, thermodynamic, and DSP building blocks.
//!
//! All quantities are in SI units unless explicitly noted.
//! References:
//!   - Beranek & Mellow, "Acoustics: Sound Fields and Transducers" (2012/2019)
//!   - Brüel & Kjær, "Microphone Handbook", Vol. 1
//!   - ISO 9613-1 (standard atmospheric constants at 20 °C, 101.325 kPa)

use core::f64::consts::PI;

/// Speed of sound in dry air at 20 °C (m/s), matching instruments/physics/guitar/src/studio.js.
pub const C_AIR: f64 = 344.0;
/// Density of dry air at 20 °C, 101.325 kPa (kg/m³).
pub const RHO_AIR: f64 = 1.204;
/// Dynamic viscosity of air at 20 °C (Pa·s).
pub const MU_AIR: f64 = 1.825e-5;
/// Ratio of specific heats for diatomic air (dimensionless).
pub const GAMMA_AIR: f64 = 1.4;
/// Standard atmospheric pressure (Pa).
pub const P_ATM: f64 = 101_325.0;
/// Acoustic reference pressure 0 dB SPL (Pa).
pub const P_REF: f64 = 20.0e-6;
/// Permittivity of free space (F/m).
pub const EPS0: f64 = 8.854187817e-12;
/// Boltzmann constant (J/K).
pub const K_BOLTZMANN: f64 = 1.380649e-23;
/// Room temperature 20 °C (K).
pub const T_ROOM: f64 = 293.15;
/// Desk calibration matching studio.js: 2 Pa (100 dB SPL) = 1.0 digital full scale.
pub const PA_FULL_SCALE: f64 = 2.0;

/// Direct-Form II Transposed biquad filter (64-bit internal state for numeric stability
/// at low frequencies / high Q, e.g. 15–30 Hz ribbon resonance or 100 Hz high-pass).
#[derive(Clone, Copy, Debug)]
pub struct Biquad {
    pub b0: f64,
    pub b1: f64,
    pub b2: f64,
    pub a1: f64,
    pub a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    pub const fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }

    #[inline(always)]
    pub fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    /// Exact magnitude response |H(e^{jω})| at frequency f (Hz) and sample rate fs (Hz).
    pub fn mag_at(&self, f: f64, fs: f64) -> f64 {
        let w = 2.0 * PI * f / fs;
        let c1 = w.cos();
        let s1 = w.sin();
        let c2 = (2.0 * w).cos();
        let s2 = (2.0 * w).sin();
        let nr = self.b0 + self.b1 * c1 + self.b2 * c2;
        let ni = -(self.b1 * s1 + self.b2 * s2);
        let dr = 1.0 + self.a1 * c1 + self.a2 * c2;
        let di = -(self.a1 * s1 + self.a2 * s2);
        (nr * nr + ni * ni).sqrt() / (dr * dr + di * di).sqrt().max(1e-30)
    }

    /// Bilinear (Tustin) discretization of continuous-time 2nd-order transfer function:
    ///   H(s) = (B2 s² + B1 s + B0) / (A2 s² + A1 s + A0)
    /// using prewarping around `f_warp` (if > 0) or standard `k = 2 fs`.
    pub fn from_analog_2nd(
        b2: f64,
        b1: f64,
        b0: f64,
        a2: f64,
        a1: f64,
        a0: f64,
        fs: f64,
        f_warp: f64,
    ) -> Self {
        let k = if f_warp > 1.0 && f_warp < 0.45 * fs {
            let w0 = 2.0 * PI * f_warp;
            w0 / (w0 / (2.0 * fs)).tan()
        } else {
            2.0 * fs
        };
        let k2 = k * k;
        let d0 = a2 * k2 + a1 * k + a0;
        let d1 = 2.0 * a0 - 2.0 * a2 * k2;
        let d2 = a2 * k2 - a1 * k + a0;
        let n0 = b2 * k2 + b1 * k + b0;
        let n1 = 2.0 * b0 - 2.0 * b2 * k2;
        let n2 = b2 * k2 - b1 * k + b0;
        Self {
            b0: n0 / d0,
            b1: n1 / d0,
            b2: n2 / d0,
            a1: d1 / d0,
            a2: d2 / d0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// Bilinear discretization of 1st-order analog transfer function:
    ///   H(s) = (B1 s + B0) / (A1 s + A0)
    pub fn from_analog_1st(b1: f64, b0: f64, a1: f64, a0: f64, fs: f64) -> Self {
        let k = 2.0 * fs;
        let d0 = a1 * k + a0;
        let d1 = a0 - a1 * k;
        let n0 = b1 * k + b0;
        let n1 = b0 - b1 * k;
        Self {
            b0: n0 / d0,
            b1: n1 / d0,
            b2: 0.0,
            a1: d1 / d0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// Peaking / resonant acoustic cavity filter (derived from coupled RLC resonance
    /// with center frequency f0, quality factor Q, and gain in dB).
    pub fn peaking(f0: f64, q: f64, gain_db: f64, fs: f64) -> Self {
        if gain_db.abs() < 1e-4 || f0 >= 0.48 * fs || f0 <= 1.0 {
            return Self::identity();
        }
        let a = 10.0_f64.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f0 / fs;
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let cos_w0 = w0.cos();
        let b0 = 1.0 + alpha * a;
        let b1 = -2.0 * cos_w0;
        let b2 = 1.0 - alpha * a;
        let a0 = 1.0 + alpha / a;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha / a;
        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// High-shelf filter (1st or 2nd order with slope/Q, used for diffraction and RC de-emphasis).
    pub fn high_shelf(f0: f64, q: f64, gain_db: f64, fs: f64) -> Self {
        if gain_db.abs() < 1e-4 || f0 >= 0.48 * fs || f0 <= 1.0 {
            return Self::identity();
        }
        let a = 10.0_f64.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f0 / fs;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
        let b0 = a * ((a + 1.0) + (a - 1.0) * cos_w0 + two_sqrt_a_alpha);
        let b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0);
        let b2 = a * ((a + 1.0) + (a - 1.0) * cos_w0 - two_sqrt_a_alpha);
        let a0 = (a + 1.0) - (a - 1.0) * cos_w0 + two_sqrt_a_alpha;
        let a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cos_w0);
        let a2 = (a + 1.0) - (a - 1.0) * cos_w0 - two_sqrt_a_alpha;
        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// Low-pass 2nd-order filter with cutoff f0 and Q.
    pub fn lowpass(f0: f64, q: f64, fs: f64) -> Self {
        if f0 >= 0.48 * fs {
            return Self::identity();
        }
        let w0 = 2.0 * PI * f0 / fs;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let b0 = (1.0 - cos_w0) * 0.5;
        let b1 = 1.0 - cos_w0;
        let b2 = (1.0 - cos_w0) * 0.5;
        let a0 = 1.0 + alpha;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha;
        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    /// High-pass 2nd-order filter with cutoff f0 and Q.
    pub fn highpass(f0: f64, q: f64, fs: f64) -> Self {
        if f0 <= 0.5 {
            return Self::identity();
        }
        let w0 = 2.0 * PI * f0 / fs;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let b0 = (1.0 + cos_w0) * 0.5;
        let b1 = -(1.0 + cos_w0);
        let b2 = (1.0 + cos_w0) * 0.5;
        let a0 = 1.0 + alpha;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha;
        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }
}

/// Deterministic Xorshift64* PRNG for reproducible physical thermal/flicker noise.
#[derive(Clone, Copy, Debug)]
pub struct Rng {
    state: u64,
}

impl Rng {
    pub fn new(seed: u64) -> Self {
        let s = if seed == 0 { 0x9E3779B97F4A7C15 } else { seed };
        Self { state: s }
    }

    #[inline(always)]
    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.state = x;
        x.wrapping_mul(0x2545F4914F6CDD1D)
    }

    /// Uniform in (0, 1).
    #[inline(always)]
    pub fn uniform(&mut self) -> f64 {
        let u = (self.next_u64() >> 11) as f64 * (1.0 / ((1u64 << 53) as f64));
        u.max(1e-12)
    }

    /// Approximate unit-variance Gaussian via Irwin-Hall sum of 4 uniforms (fast, no trig).
    /// Variance of U(-0.5, 0.5) is 1/12; sum of 4 has variance 4/12 = 1/3 -> scale by sqrt(3).
    #[inline(always)]
    pub fn gaussian(&mut self) -> f64 {
        let s = (self.uniform() - 0.5)
            + (self.uniform() - 0.5)
            + (self.uniform() - 0.5)
            + (self.uniform() - 0.5);
        s * 1.7320508075688772
    }
}

/// IEC 61672-1 A-weighting magnitude at frequency `f` (Hz) for self-noise validation.
pub fn a_weighting_mag(f: f64) -> f64 {
    let f2 = f * f;
    let c1 = 12194.0_f64 * 12194.0;
    let c2 = 20.6_f64 * 20.6;
    let c3 = 107.7_f64 * 107.7;
    let c4 = 737.9_f64 * 737.9;
    let num = c1 * f2 * f2;
    let den = (f2 + c2) * ((f2 + c3) * (f2 + c4)).sqrt() * (f2 + c1);
    let r_a = num / den.max(1e-30);
    // Normalize so 1000 Hz = 1.0 (0 dB)
    let f1k2 = 1000.0_f64 * 1000.0;
    let r_1k = (c1 * f1k2 * f1k2) / ((f1k2 + c2) * ((f1k2 + c3) * (f1k2 + c4)).sqrt() * (f1k2 + c1));
    r_a / r_1k
}

/// First-order Bessel function J1(x) approximation (Abramowitz & Stegun 9.4.4/9.4.6),
/// used for circular diaphragm aperture directivity 2 * J1(ka sin θ) / (ka sin θ).
pub fn bessel_j1(x: f64) -> f64 {
    let ax = x.abs();
    if ax < 8.0 {
        let y = x * x;
        let ans1 = x
            * (72362614232.0
                + y * (-7895059235.0
                    + y * (242396853.1
                        + y * (-2972611.439 + y * (15704.48260 + y * (-30.16036606))))));
        let ans2 = 144725228442.0
            + y * (2300535178.0
                + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))));
        ans1 / ans2
    } else {
        let z = 8.0 / ax;
        let y = z * z;
        let xx = ax - 2.356194491;
        let ans1 = 1.0
            + y * (0.183105e-2
                + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * (-0.240337019e-6))));
        let ans2 = 0.04687499995
            + y * (-0.2002690873e-3
                + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
        let ans = (0.636619772 / ax).sqrt() * (xx.cos() * ans1 - z * xx.sin() * ans2);
        if x < 0.0 { -ans } else { ans }
    }
}

/// Circular piston/diaphragm spatial-averaging factor: 2 J1(u) / u, where u = k * r * sin(θ).
pub fn piston_aperture(ka_sin_theta: f64) -> f64 {
    let u = ka_sin_theta.abs();
    if u < 1e-5 {
        1.0 - (u * u) / 8.0
    } else {
        2.0 * bessel_j1(u) / u
    }
}
