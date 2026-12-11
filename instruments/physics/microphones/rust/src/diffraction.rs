//! Stage 1: External acoustic diffraction, finite-aperture off-axis shadowing,
//! baffle path-length gradient, and headbasket/grille cavity resonances.
//!
//! References:
//!   - S. Ballantine, "Effect of Diffraction Around the Microphone in Sound Measurements",
//!     Phys. Rev. 32, 988 (1928)
//!   - H. F. Olson, "Elements of Acoustical Engineering" (1957), Ch. 1–8
//!   - L. L. Beranek & T. J. Mellow, "Acoustics: Sound Fields and Transducers" (2012/2019),
//!     Ch. 5 (diffraction around cylinders/spheres) & Ch. 8 (microphones)
//!   - M. Schneider (Neumann), "Microphone Choice: Large or Small, Single or Double?",
//!     AES Convention Paper 8124 (2010)
//!   - D. E. L. Shorter & H. D. Harwood, "The Design of a Ribbon-Type Pressure-Gradient
//!     Microphone for Broadcast Transmission", BBC Monograph No. 4 (1955)

use core::f64::consts::PI;
use crate::physics::{bessel_j1, piston_aperture, Biquad, C_AIR};

/// Polar pattern selector for multi-pattern capsules (e.g. Neumann U87 Ai, U47, AKG C414).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum PolarPattern {
    Omni = 0,
    WideCardioid = 1,
    Cardioid = 2,
    Supercardioid = 3,
    Hypercardioid = 4,
    Figure8 = 5,
}

impl PolarPattern {
    /// Ideal first-order mixing coefficient `a` in `D(θ) = a + (1 - a) cos(θ)`.
    pub fn alpha(self) -> f64 {
        match self {
            PolarPattern::Omni => 1.0,
            PolarPattern::WideCardioid => 0.7,
            PolarPattern::Cardioid => 0.5,
            PolarPattern::Supercardioid => 0.37,
            PolarPattern::Hypercardioid => 0.25,
            PolarPattern::Figure8 => 0.0,
        }
    }

    pub fn from_alpha(a: f64) -> Self {
        if a >= 0.85 {
            PolarPattern::Omni
        } else if a >= 0.60 {
            PolarPattern::WideCardioid
        } else if a >= 0.43 {
            PolarPattern::Cardioid
        } else if a >= 0.31 {
            PolarPattern::Supercardioid
        } else if a >= 0.12 {
            PolarPattern::Hypercardioid
        } else {
            PolarPattern::Figure8
        }
    }
}

/// Physical external acoustic geometry of a microphone headbasket / housing / baffle.
#[derive(Clone, Copy, Debug)]
pub struct BodyGeometry {
    /// Active diaphragm or ribbon half-width (m): determines aperture phase averaging 2 J1(ka sin θ)/(ka sin θ).
    pub diaphragm_radius: f64,
    /// Outer capsule / body obstacle radius (m): determines pressure-doubling diffraction frequency ka ≈ 1.
    pub body_radius: f64,
    /// Fraction of rigid-sphere pressure doubling (+6 dB max) realized by this capsule/headbasket (0..1).
    /// An unbaffled small cylinder realizes ~0.5–0.7; a solid body behind a side-address grille ~0.4–0.65;
    /// an open figure-8 ribbon realizes 0 for on-axis pressure buildup (handled by baffle path length instead).
    pub diffraction_strength: f64,
    /// Effective front-to-back acoustic path length Δd (m) for pressure-gradient / dual-diaphragm mics.
    /// Sets the upper half-wavelength cancellation limit f_null = c / (2 Δd) for ribbon baffles
    /// and high-frequency cardioid tightening. 0 = pressure-only.
    pub gradient_path: f64,
    /// Primary headbasket / grille cavity resonance frequency (Hz), derived from wire-mesh enclosure geometry.
    /// 0 = acoustically transparent / negligible.
    pub grille_f0: f64,
    /// Headbasket cavity Q factor.
    pub grille_q: f64,
    /// Headbasket cavity acoustic boost/dip (dB).
    pub grille_db: f64,
    /// Secondary grille / mesh high-frequency reflection resonance (Hz), 0 = none.
    pub grille2_f0: f64,
    pub grille2_q: f64,
    pub grille2_db: f64,
    /// Whether this transducer is a pure pressure-gradient ribbon (uses sin(k Δd / 2) baffle diffraction).
    pub is_ribbon_baffle: bool,
}

impl BodyGeometry {
    /// Evaluate analytical frequency-dependent directivity magnitude D(f, cos_psi)
    /// normalized so D(f, cos_psi = 1) = 1.0 (the on-axis diffraction curve is modeled separately
    /// in the capsule/body transfer filter so direct + room paths never double-count it).
    ///
    /// This directly drives octave-band image-source room reflections in studio.js AND
    /// off-axis direct sound coloration!
    pub fn directivity_at(&self, freq: f64, cos_psi: f64, pattern: PolarPattern) -> f64 {
        let cos_p = cos_psi.clamp(-1.0, 1.0);
        let sin_p = (1.0 - cos_p * cos_p).max(0.0).sqrt();
        let k = 2.0 * PI * freq / C_AIR;

        // 1. First-order nominal polar pattern: a + (1 - a) cos(ψ)
        let a = pattern.alpha();

        // 2. Finite-aperture spatial integration across circular diaphragm (Beranek & Mellow):
        //    2 J1(k r_d sin ψ) / (k r_d sin ψ). At 90° for a 27 mm LDC at 8 kHz (ka ≈ 1.97),
        //    this yields ~0.58 (-4.7 dB), whereas a 16 mm SDC yields ~0.84 (-1.5 dB).
        let aperture = piston_aperture(k * self.diaphragm_radius * sin_p);

        // 3. Rigid-body high-frequency acoustic shadowing primarily in the rear hemisphere
        //    (Ballantine 1928; Schneider AES 8124). Wire-mesh headbaskets are partially
        //    acoustically transparent, so shadowing scales smoothly with ((1 - cos ψ)/2)²
        //    (strongest at 180°, mild at 90°, zero on-axis) using an effective solid radius.
        let ka_eff = k * (0.6 * self.body_radius);
        let rear_w = 0.25 * (1.0 - cos_p) * (1.0 - cos_p); // 0 at 0°, 0.25 at 90°, 1.0 at 180°
        let shadow_factor = 1.0 / (1.0 + 0.35 * ka_eff * ka_eff * rear_w);

        if self.is_ribbon_baffle {
            // Pressure-gradient ribbon around baffle of path length Δd (Olson 1931; BBC Monograph 4):
            // Δp(ω, ψ) ∝ sin(0.5 * k * Δd * cos ψ) / sin(0.5 * k * Δd)
            let half_kd = 0.5 * k * self.gradient_path;
            let on_axis = if half_kd < 1e-4 {
                half_kd.max(1e-8)
            } else {
                half_kd.sin().abs().max(0.05)
            };
            let at_angle = if half_kd < 1e-4 {
                half_kd * cos_p
            } else {
                (half_kd * cos_p).sin()
            };
            let ribbon_dir = (at_angle / on_axis).clamp(-1.0, 1.0);
            // Multiply by narrow-ribbon horizontal aperture
            return ribbon_dir * aperture;
        }

        // For condenser & dynamic capsules:
        // Pressure component experiences body shadowing at high ka;
        // Pressure-gradient component experiences path-length phase & mild HF narrowing
        // (dual-diaphragm Braunmühl-Weber capsules narrow above ~4 kHz; Schneider AES 8124).
        let p_term = a * shadow_factor;
        let g_term = (1.0 - a) * cos_p * (1.0 / (1.0 + 0.08 * ka_eff * ka_eff * sin_p * sin_p));

        // Combine signed polar response with finite diaphragm aperture averaging
        let raw = (p_term + g_term) * aperture;

        // Real physical cardioids have a finite rear null (~-15 to -25 dB at mid/high f,
        // never an infinite -∞ dB mathematical zero because of diffraction around the housing).
        // Preserve sign for phase-accurate image-source summation.
        raw.clamp(-1.0, 1.0)
    }

    /// On-axis diffraction pressure ratio |p_diaphragm / p_free_field| at frequency f (Hz),
    /// combining rigid-obstacle pressure buildup (Ballantine 1928 / Beranek & Mellow)
    /// and ribbon baffle path-length factor sin(k Δd / 2) / (k Δd / 2).
    pub fn on_axis_diffraction_mag(&self, freq: f64) -> f64 {
        let k = 2.0 * PI * freq / C_AIR;
        if self.is_ribbon_baffle {
            // For a pressure-gradient ribbon, the driving pressure difference Δp = 2 j p0 sin(k Δd / 2).
            // Since the mass-controlled ribbon divides by jω, the transfer function relative to low-freq
            // flat region is sinc(k Δd / 2) = sin(k Δd / 2) / (k Δd / 2)!
            // At f = c / (2 Δd), sin(π/2) / (π/2) = 0.637 (-3.9 dB); above f = c / Δd it nulls.
            // Baffle diffraction slightly lifts the region around k Δd ≈ 1.5 before the rolloff
            // (Shorter & Harwood, BBC Monograph No. 4).
            let u = 0.5 * k * self.gradient_path;
            let sinc = if u < 1e-5 { 1.0 } else { (u.sin() / u).abs() };
            let _ = bessel_j1(0.0); // keep import clean
            return sinc;
        }
        // Cylinder/sphere on-axis pressure buildup: rises smoothly from 1.0 (0 dB) at ka << 1
        // toward (1 + diffraction_strength) (+3 to +6 dB) around ka ≈ 1.5–2.5.
        let ka = k * self.body_radius;
        let ka2 = ka * ka;
        let buildup = 1.0 + self.diffraction_strength * (ka2 / (ka2 + 2.25));
        buildup
    }
}

/// Time-domain Stage 1 filter chain: on-axis diffraction + headbasket cavity resonances +
/// angle-dependent off-axis coloration (dynamically updated when incidence angle changes).
#[derive(Clone, Debug)]
pub struct DiffractionStage {
    pub geom: BodyGeometry,
    fs: f64,
    /// On-axis body diffraction high-shelf (ka pressure buildup) or ribbon baffle low-pass.
    on_axis_diff: Biquad,
    /// Primary headbasket / wire-mesh cavity resonance.
    grille_res1: Biquad,
    /// Secondary headbasket / mesh resonance (or high-frequency rolloff).
    grille_res2: Biquad,
    /// Off-axis frequency-dependent coloration filter (derived from BodyGeometry::directivity_at).
    off_axis_shelf: Biquad,
    /// Cached incidence angle cosine and pattern.
    last_cos_psi: f64,
    last_pattern: PolarPattern,
}

impl DiffractionStage {
    pub fn new(geom: BodyGeometry, pattern: PolarPattern, fs: f64) -> Self {
        let on_axis_diff = if geom.is_ribbon_baffle {
            // Approximate sinc(k Δd / 2) baffle rolloff as a smooth 2nd-order low-pass
            // whose -3 dB point matches the exact analytical sinc(u) = 0.707 (u ≈ 1.39 rad => f = 0.443 c / Δd).
            let f_3db = (0.443 * C_AIR / geom.gradient_path.max(0.005)).min(0.46 * fs);
            Biquad::lowpass(f_3db, 0.72, fs)
        } else if geom.diffraction_strength > 1e-4 && geom.body_radius > 1e-4 {
            // Rigid body diffraction corner frequency: ka = 1.5 => f = 1.5 c / (2π r)
            let f_diff = (1.5 * C_AIR / (2.0 * PI * geom.body_radius)).min(0.45 * fs);
            let gain_db = 20.0 * (1.0 + geom.diffraction_strength).log10();
            Biquad::high_shelf(f_diff, 0.65, gain_db, fs)
        } else {
            Biquad::identity()
        };

        let grille_res1 = if geom.grille_f0 > 10.0 && geom.grille_db.abs() > 1e-3 {
            Biquad::peaking(geom.grille_f0, geom.grille_q, geom.grille_db, fs)
        } else {
            Biquad::identity()
        };

        let grille_res2 = if geom.grille2_f0 > 10.0 && geom.grille2_db.abs() > 1e-3 {
            Biquad::peaking(geom.grille2_f0, geom.grille2_q, geom.grille2_db, fs)
        } else {
            Biquad::identity()
        };

        let mut s = Self {
            geom,
            fs,
            on_axis_diff,
            grille_res1,
            grille_res2,
            off_axis_shelf: Biquad::identity(),
            last_cos_psi: 1.0,
            last_pattern: pattern,
        };
        s.set_incidence(1.0, pattern);
        s
    }

    pub fn reset(&mut self) {
        self.on_axis_diff.reset();
        self.grille_res1.reset();
        self.grille_res2.reset();
        self.off_axis_shelf.reset();
    }

    /// Update off-axis coloration filter for a given incidence cosine `cos_psi` and polar pattern.
    /// Fits a smooth physical high-shelf to the exact ratio D(f_hi, cos_psi) / D(f_lo, cos_psi)
    /// computed from `BodyGeometry::directivity_at`.
    pub fn set_incidence(&mut self, cos_psi: f64, pattern: PolarPattern) {
        let c = cos_psi.clamp(-1.0, 1.0);
        if (c - self.last_cos_psi).abs() < 1e-4 && pattern == self.last_pattern {
            return;
        }
        self.last_cos_psi = c;
        self.last_pattern = pattern;

        let d_lo = self.geom.directivity_at(250.0, c, pattern).abs();
        let d_hi = self.geom.directivity_at(8000.0, c, pattern).abs();
        if d_lo < 1e-3 || self.geom.diaphragm_radius < 1e-4 {
            self.off_axis_shelf = Biquad::identity();
            return;
        }
        let ratio = (d_hi / d_lo).clamp(0.15, 2.0);
        let gain_db = 20.0 * ratio.log10();
        if gain_db.abs() < 0.05 {
            self.off_axis_shelf = Biquad::identity();
        } else {
            // Transition frequency scales inversely with capsule + body diameter (ka ≈ 1)
            let r_eff = 0.5 * (self.geom.diaphragm_radius + self.geom.body_radius);
            let f_trans = (C_AIR / (2.0 * PI * r_eff.max(0.005))).clamp(1200.0, 12000.0);
            self.off_axis_shelf = Biquad::high_shelf(f_trans, 0.65, gain_db, self.fs);
        }
    }

    #[inline(always)]
    pub fn process(&mut self, p_free_pa: f64) -> f64 {
        let mut x = self.on_axis_diff.process(p_free_pa);
        x = self.grille_res1.process(x);
        x = self.grille_res2.process(x);
        x = self.off_axis_shelf.process(x);
        x
    }

    /// Exact steady-state magnitude response at frequency f (Hz) for validation.
    pub fn mag_at(&self, f: f64) -> f64 {
        self.on_axis_diff.mag_at(f, self.fs)
            * self.grille_res1.mag_at(f, self.fs)
            * self.grille_res2.mag_at(f, self.fs)
            * self.off_axis_shelf.mag_at(f, self.fs)
    }
}
