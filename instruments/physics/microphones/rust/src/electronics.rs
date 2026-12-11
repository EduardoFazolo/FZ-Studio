//! Stage 3: Microphone head-amplifier, RC de-emphasis, vacuum tube / JFET nonlinearity,
//! Jiles-Atherton output transformer magnetic hysteresis, and calibrated physical self-noise.
//!
//! References:
//!   - N. Koren, "Improved Vacuum Tube Models for SPICE Simulations" (1996)
//!   - D. T. Yeh, "Automated Physical Modeling of Nonlinear Audio Circuits — Part II:
//!     BJT and Vacuum Tube Examples", IEEE TASLP 20(4), 1207–1216 (2011)
//!   - R. C. D. Paiva, J. Pakarinen, V. Välimäki, "Real-Time Audio Transformer Emulation
//!     for Virtual Tube Amplifiers", EURASIP JASP (2011)
//!   - R. Giampiccolo, A. Bernardini, G. Gruosso, "Multiphysics Modeling of Audio Circuits
//!     With Nonlinear Transformers", JAES 69(6) (2021)
//!   - J. Chowdhury, "Real-Time Physical Modelling for Analog Tape Machines" (DAFx-19 / ChowTapeModel)
//!   - Brüel & Kjær, "Microphone Handbook" Vol. 1 (thermal & electronic self-noise)

use core::f64::consts::PI;
use crate::physics::{Biquad, Rng, P_REF};

/// Active head-amplifier topology inside the microphone body.
#[derive(Clone, Copy, Debug)]
pub enum PreampSpec {
    /// No active electronics (passive ribbon or moving-coil dynamic).
    Passive,
    /// JFET impedance converter (e.g. Neumann U87 Ai 2N3819, KM 184, AKG C414 XLS).
    Jfet {
        /// Pinch-off voltage magnitude |V_p| (V), typically 2.0–4.0 V.
        v_pinch: f64,
        /// Input voltage sensitivity at 1 Pa hitting the JFET gate (V/Pa).
        /// Sets the exact SPL at which quadratic 2nd-harmonic distortion reaches spec THD.
        v_per_pa: f64,
        /// Local negative feedback factor β (0 = open-loop single FET, >0 = source follower / feedback).
        feedback: f64,
    },
    /// Vacuum tube triode-connected stage (e.g. Neumann U47 VF14 pentode wired as triode).
    TubeTriode {
        /// Amplification factor μ (e.g. ~18 for triode-connected VF14).
        mu: f64,
        /// Koren exponent γ (typically 1.35–1.5).
        ex: f64,
        /// Koren plate conductance scaling kg1 (higher = lower current).
        kg1: f64,
        /// Koren knee parameter kp.
        kp: f64,
        /// Koren kvb parameter (V).
        kvb: f64,
        /// Plate supply B+ (V), plate load R_p (Ω), quiescent grid bias V_g0 (V).
        v_bb: f64,
        r_plate: f64,
        v_g0: f64,
        /// Capsule signal voltage per Pa at the grid (V/Pa).
        v_per_pa: f64,
    },
}

/// Optional RC de-emphasis network inside the amplifier (notably Neumann U67/U87 K67/K87).
#[derive(Clone, Copy, Debug)]
pub struct DeEmphasisSpec {
    /// Corner frequency (Hz) where high-frequency rolloff/shelf begins. 0 = none.
    pub f0: f64,
    /// Shelf slope/Q.
    pub q: f64,
    /// Gain (dB, negative for high-frequency cut — e.g. -6.5 dB for U87 K67 compensation).
    pub gain_db: f64,
}

impl DeEmphasisSpec {
    pub const NONE: Self = Self {
        f0: 0.0,
        q: 0.707,
        gain_db: 0.0,
    };
}

/// Audio output transformer with Jiles-Atherton magnetic core hysteresis
/// (Paiva/Pakarinen/Välimäki 2011; Giampiccolo/Bernardini JAES 2021).
#[derive(Clone, Copy, Debug)]
pub struct TransformerSpec {
    pub enabled: bool,
    /// Turns ratio Np:Ns (informational / reflected impedance; e.g. 6.5 for BV8, 0.028 for 1:36 ribbon step-up).
    pub turns_ratio: f64,
    /// Low-frequency -3 dB corner from finite primary inductance L_p (Hz), typically 12–35 Hz.
    pub lf_hp_hz: f64,
    /// High-frequency -3 dB corner from leakage inductance L_l + winding capacitance C_w (Hz).
    pub hf_lp_hz: f64,
    /// High-frequency winding resonance Q (typically 0.65–0.85).
    pub hf_lp_q: f64,
    /// Core magnetic drive scaling: converts Pa-equivalent flux integral into normalized H/a field.
    /// Higher = core saturates earlier (vintage iron/nickel core); 0 = linear core.
    pub core_drive: f64,
    /// Jiles-Atherton saturation magnetization M_s (normalized = 1.0).
    pub m_sat: f64,
    /// Anhysteretic shape parameter `a` (controls knee sharpness).
    pub ja_a: f64,
    /// Domain wall pinning constant `k` (controls hysteresis loop width / coercivity).
    pub ja_k: f64,
    /// Reversibility coefficient `c` in (0, 1) (controls elastic vs irreversible wall motion).
    pub ja_c: f64,
    /// Mean-field inter-domain coupling α (small positive constant, e.g. 1e-3..1e-2).
    pub ja_alpha: f64,
    /// Core low-frequency magnetic flux leak corner (Hz) — keeps DC flux centered while making
    /// low frequencies build larger flux Φ ∝ V/ω (the exact physics of transformer bass saturation!).
    pub flux_corner_hz: f64,
}

impl TransformerSpec {
    pub const NONE: Self = Self {
        enabled: false,
        turns_ratio: 1.0,
        lf_hp_hz: 0.0,
        hf_lp_hz: 0.0,
        hf_lp_q: 0.707,
        core_drive: 0.0,
        m_sat: 1.0,
        ja_a: 1.0,
        ja_k: 0.25,
        ja_c: 0.2,
        ja_alpha: 0.002,
        flux_corner_hz: 40.0,
    };
}

/// Complete Stage 3 electronic & noise specification for one microphone.
#[derive(Clone, Copy, Debug)]
pub struct ElectronicsSpec {
    pub preamp: PreampSpec,
    pub deemphasis: DeEmphasisSpec,
    pub transformer: TransformerSpec,
    /// Published IEC 61672 A-weighted equivalent input noise (dB-A SPL re 20 µPa).
    /// e.g. 12.0 for U87 Ai, 13.0 for KM184, 10.0 for U47, 6.0 for C414 XLS.
    pub self_noise_dba: f64,
    /// Fraction of self-noise power from 1/f flicker (tube/JFET low-frequency noise, 0..0.5).
    pub flicker_ratio: f64,
    /// Optional bass-rolloff / low-cut switch (Hz), 0 = off.
    pub low_cut_hz: f64,
}

/// Langevin function L(x) = coth(x) - 1/x and its derivative L'(x), smooth near x = 0.
#[inline(always)]
fn langevin_and_deriv(x: f64) -> (f64, f64) {
    let ax = x.abs();
    if ax < 1e-3 {
        let x2 = x * x;
        let l = x / 3.0 - (x * x2) / 45.0 + (2.0 * x * x2 * x2) / 945.0;
        let dl = 1.0 / 3.0 - x2 / 15.0 + (2.0 * x2 * x2) / 189.0;
        (l, dl)
    } else if ax > 40.0 {
        let s = if x > 0.0 { 1.0 } else { -1.0 };
        let l = s - 1.0 / x;
        let dl = 1.0 / (x * x);
        (l, dl)
    } else {
        let ex = (-2.0 * ax).exp();
        let coth_ax = (1.0 + ex) / (1.0 - ex);
        let coth = if x > 0.0 { coth_ax } else { -coth_ax };
        let sinh = 0.5 * (x.exp() - (-x).exp());
        let l = coth - 1.0 / x;
        let dl = 1.0 / (x * x) - 1.0 / (sinh * sinh);
        (l, dl)
    }
}

/// Real-time Jiles-Atherton ferromagnetic core hysteresis solver (RK2 / midpoint integration).
#[derive(Clone, Debug)]
struct JilesAthertonCore {
    spec: TransformerSpec,
    fs: f64,
    /// Magnetic field state H (integrated flux proxy, leaky at flux_corner_hz).
    h_prev: f64,
    /// Magnetization state M.
    m_state: f64,
    /// Previous total flux B_prev (for differentiating back to induced secondary EMF v_out ∝ dB/dt).
    b_prev: f64,
    /// Leaky integrator pole for H from voltage.
    flux_alpha: f64,
    /// Small-signal permeability gain to normalize unity linear passband gain at 1 kHz.
    small_signal_scale: f64,
}

impl JilesAthertonCore {
    fn new(spec: TransformerSpec, fs: f64) -> Self {
        let wc = 2.0 * PI * spec.flux_corner_hz.max(5.0);
        let flux_alpha = (-wc / fs).exp();
        // Small-signal linear slope of M(H) around H=0:
        // dM_an/dH|_{0} = M_s / (3 a). For small reversible excursions, dM/dH ≈ c * (M_s / (3 a)) / (1 - c * alpha * M_s / (3 a)).
        // Plus linear air/vacuum flux term μ0 H (normalized = 1.0) so B = H + mu_r * M.
        let chi0 = (spec.m_sat / (3.0 * spec.ja_a.max(1e-4))).max(1e-6);
        let dmdh0 = (spec.ja_c * chi0) / (1.0 - spec.ja_c * spec.ja_alpha * chi0).max(0.2);
        // Total small-signal differential inductance scale: (1 + 3 * dmdh0)
        let small_signal_scale = 1.0 / (1.0 + 3.0 * dmdh0);
        Self {
            spec,
            fs,
            h_prev: 0.0,
            m_state: 0.0,
            b_prev: 0.0,
            flux_alpha,
            small_signal_scale,
        }
    }

    fn reset(&mut self) {
        self.h_prev = 0.0;
        self.m_state = 0.0;
        self.b_prev = 0.0;
    }

    #[inline(always)]
    fn dmdh(&self, h: f64, m: f64, dir: f64) -> f64 {
        let s = &self.spec;
        let h_eff = h + s.ja_alpha * m;
        let (l, dl) = langevin_and_deriv(h_eff / s.ja_a);
        let m_an = s.m_sat * l;
        let dm_an_dh = (s.m_sat / s.ja_a) * dl;
        let diff = m_an - m;
        // Irreversible component only activates when (M_an - M) agrees with sign(dH) (Jiles 1992)
        let delta_m = if dir * diff > 0.0 { 1.0 } else { 0.0 };
        let denom = (dir * s.ja_k - s.ja_alpha * diff * delta_m).abs().max(1e-4) * dir;
        let num = delta_m * diff / denom + s.ja_c * dm_an_dh;
        let den = (1.0 + s.ja_c) - s.ja_c * s.ja_alpha * dm_an_dh;
        (num / den.max(0.2)).clamp(0.0, 20.0)
    }

    /// Process one sample `v_in` (Pa-equivalent voltage).
    /// Low frequencies produce larger ΔH (since H = ∫v dt), naturally saturating the core in the bass first!
    #[inline(always)]
    fn process(&mut self, v_in: f64) -> f64 {
        if !self.spec.enabled || self.spec.core_drive <= 1e-9 {
            return v_in;
        }
        // Normalize drive so at 100 Hz, 1 Pa produces H_amp ~ core_drive / (2π * 100)
        let drive = self.spec.core_drive;
        let dt = 1.0 / self.fs;
        // Leaky Faraday integration: dH/dt + wc H = drive * v_in
        let h_new = self.flux_alpha * self.h_prev + drive * v_in * dt;
        let dh = h_new - self.h_prev;

        if dh.abs() > 1e-12 {
            let dir = if dh >= 0.0 { 1.0 } else { -1.0 };
            // 2nd-order midpoint (RK2) integration of dM/dH for smooth, alias-resistant hysteresis
            let k1 = self.dmdh(self.h_prev, self.m_state, dir);
            let m_mid = (self.m_state + 0.5 * dh * k1).clamp(-self.spec.m_sat, self.spec.m_sat);
            let k2 = self.dmdh(self.h_prev + 0.5 * dh, m_mid, dir);
            self.m_state = (self.m_state + dh * k2).clamp(-self.spec.m_sat, self.spec.m_sat);
        }

        // Total flux B ∝ H + 3 M (air flux + core magnetization).
        // Induced secondary EMF is proportional to (dB/dt + wc B) / drive, normalized by small_signal_scale
        // so tiny signals pass through at exact unity gain with zero DC offset!
        let b_new = h_new + 3.0 * self.m_state;
        let db = b_new - self.flux_alpha * self.b_prev;
        self.h_prev = h_new;
        self.b_prev = b_new;

        (db / (drive * dt)) * self.small_signal_scale
    }
}

/// Real-time Koren (1996) vacuum-tube triode stage solved via fast Newton-Raphson.
#[derive(Clone, Debug)]
struct TubeTriodeStage {
    mu: f64,
    ex: f64,
    kg1: f64,
    kp: f64,
    kvb: f64,
    v_bb: f64,
    r_plate: f64,
    v_g0: f64,
    v_per_pa: f64,
    /// Quiescent plate voltage V_p0 (V) and small-signal gain dV_p/dV_g at V_g0.
    v_p0: f64,
    inv_gain: f64,
    /// Coupling capacitor DC blocker (typically 0.5–1 µF into BV8 primary -> ~8 Hz HP).
    dc_block: Biquad,
}

impl TubeTriodeStage {
    #[inline(always)]
    fn plate_current(vp: f64, vg: f64, mu: f64, ex: f64, kg1: f64, kp: f64, kvb: f64) -> f64 {
        let vp_pos = vp.max(0.5);
        let arg = kp * (1.0 / mu + vg / (kvb + vp_pos * vp_pos).sqrt());
        // Smooth softplus log(1 + exp(arg)) avoiding overflow
        let l1e = if arg > 25.0 {
            arg
        } else if arg < -25.0 {
            arg.exp()
        } else {
            (1.0 + arg.exp()).ln()
        };
        let e1 = (vp_pos / kp) * l1e;
        if e1 <= 1e-12 {
            0.0
        } else {
            (2.0 * e1.powf(ex)) / kg1
        }
    }

    /// Solve V_p + R_p * I_p(V_p, V_g) = V_bb using 4 Newton-Raphson steps.
    #[inline(always)]
    fn solve_vp(
        vg: f64,
        vp_init: f64,
        mu: f64,
        ex: f64,
        kg1: f64,
        kp: f64,
        kvb: f64,
        v_bb: f64,
        r_plate: f64,
    ) -> f64 {
        let mut vp = vp_init.clamp(1.0, v_bb);
        for _ in 0..4 {
            let ip = Self::plate_current(vp, vg, mu, ex, kg1, kp, kvb);
            let f = vp + r_plate * ip - v_bb;
            let eps = 0.05;
            let ip2 = Self::plate_current(vp + eps, vg, mu, ex, kg1, kp, kvb);
            let df = 1.0 + r_plate * (ip2 - ip) / eps;
            let step = (f / df.max(1e-6)).clamp(-40.0, 40.0);
            vp = (vp - step).clamp(1.0, v_bb);
            if step.abs() < 1e-6 {
                break;
            }
        }
        vp
    }

    fn new(
        mu: f64,
        ex: f64,
        kg1: f64,
        kp: f64,
        kvb: f64,
        v_bb: f64,
        r_plate: f64,
        v_g0: f64,
        v_per_pa: f64,
        fs: f64,
    ) -> Self {
        let v_p0 = Self::solve_vp(v_g0, 0.5 * v_bb, mu, ex, kg1, kp, kvb, v_bb, r_plate);
        let dv = 1e-4;
        let vp_hi = Self::solve_vp(v_g0 + dv, v_p0, mu, ex, kg1, kp, kvb, v_bb, r_plate);
        let vp_lo = Self::solve_vp(v_g0 - dv, v_p0, mu, ex, kg1, kp, kvb, v_bb, r_plate);
        // Inverting triode gain dVp/dVg < 0; invert sign so positive acoustic pressure -> positive output
        let gain = -((vp_hi - vp_lo) / (2.0 * dv));
        let inv_gain = 1.0 / (gain.abs().max(1e-3) * v_per_pa.max(1e-6));
        Self {
            mu,
            ex,
            kg1,
            kp,
            kvb,
            v_bb,
            r_plate,
            v_g0,
            v_per_pa,
            v_p0,
            inv_gain,
            dc_block: Biquad::highpass(8.0, 0.707, fs),
        }
    }

    fn reset(&mut self) {
        self.dc_block.reset();
    }

    #[inline(always)]
    fn process(&mut self, x_pa: f64) -> f64 {
        // Grid voltage with gentle grid-current clamping when vg > 0
        let vg_raw = self.v_g0 + x_pa * self.v_per_pa;
        let vg = if vg_raw > 0.0 {
            0.25 * (vg_raw / 0.25).tanh()
        } else {
            vg_raw
        };
        let vp = Self::solve_vp(
            vg,
            self.v_p0,
            self.mu,
            self.ex,
            self.kg1,
            self.kp,
            self.kvb,
            self.v_bb,
            self.r_plate,
        );
        // Remove quiescent operating point & invert sign, normalize to 1.0 per Pa small-signal
        let v_ac = -(vp - self.v_p0) * self.inv_gain;
        self.dc_block.process(v_ac)
    }
}

/// Real-time Stage 3 processor: de-emphasis + preamp (passive/JFET/tube) + transformer + self-noise.
#[derive(Clone, Debug)]
pub struct ElectronicsStage {
    pub spec: ElectronicsSpec,
    fs: f64,
    deemphasis: Biquad,
    low_cut: Biquad,
    tube: Option<TubeTriodeStage>,
    tx_hp: Biquad,
    tx_lp: Biquad,
    tx_core: Option<JilesAthertonCore>,
    /// Noise generator + 1/f pinking filter (Paul Kellet 3-pole approximation) + calibration.
    rng: Rng,
    pink_b0: f64,
    pink_b1: f64,
    pink_b2: f64,
    white_rms_pa: f64,
    pink_rms_pa: f64,
    pub noise_enabled: bool,
}

impl ElectronicsStage {
    pub fn new(spec: ElectronicsSpec, fs: f64, seed: u64) -> Self {
        let deemphasis = if spec.deemphasis.f0 > 10.0 && spec.deemphasis.gain_db.abs() > 1e-3 {
            Biquad::high_shelf(spec.deemphasis.f0, spec.deemphasis.q, spec.deemphasis.gain_db, fs)
        } else {
            Biquad::identity()
        };

        let low_cut = if spec.low_cut_hz > 1.0 {
            Biquad::highpass(spec.low_cut_hz, 0.707, fs)
        } else {
            Biquad::identity()
        };

        let tube = match spec.preamp {
            PreampSpec::TubeTriode {
                mu,
                ex,
                kg1,
                kp,
                kvb,
                v_bb,
                r_plate,
                v_g0,
                v_per_pa,
            } => Some(TubeTriodeStage::new(
                mu, ex, kg1, kp, kvb, v_bb, r_plate, v_g0, v_per_pa, fs,
            )),
            _ => None,
        };

        let (tx_hp, tx_lp, tx_core) = if spec.transformer.enabled {
            let hp = if spec.transformer.lf_hp_hz > 0.5 {
                Biquad::highpass(spec.transformer.lf_hp_hz, 0.707, fs)
            } else {
                Biquad::identity()
            };
            let lp = if spec.transformer.hf_lp_hz > 100.0 && spec.transformer.hf_lp_hz < 0.48 * fs {
                Biquad::lowpass(spec.transformer.hf_lp_hz, spec.transformer.hf_lp_q, fs)
            } else {
                Biquad::identity()
            };
            let core = if spec.transformer.core_drive > 1e-9 {
                Some(JilesAthertonCore::new(spec.transformer, fs))
            } else {
                None
            };
            (hp, lp, core)
        } else {
            (Biquad::identity(), Biquad::identity(), None)
        };

        // Calibrate broadband white + pink self-noise so output-referred A-weighted RMS matches
        // `spec.self_noise_dba`, accounting for the exact electronics linear transfer |H_elec(f)|
        // (e.g., U87 K67 de-emphasis attenuating high-frequency JFET/resistor noise).
        let target_a_rms = P_REF * 10.0_f64.powf(spec.self_noise_dba / 20.0);
        let n_bins = 256;
        let mut a_white_pow = 0.0;
        let mut a_pink_pow = 0.0;
        let mut pink_tot_pow = 0.0;
        for i in 1..=n_bins {
            let f = (i as f64 / n_bins as f64) * (0.5 * fs);
            let mut h_e = deemphasis.mag_at(f, fs)
                * low_cut.mag_at(f, fs)
                * tx_hp.mag_at(f, fs)
                * tx_lp.mag_at(f, fs);
            if let Some(t) = &tube {
                h_e *= t.dc_block.mag_at(f, fs);
            }
            let w_a = crate::physics::a_weighting_mag(f) * h_e;
            let p_pink = 1000.0 / f.max(20.0);
            a_white_pow += w_a * w_a;
            a_pink_pow += p_pink * w_a * w_a;
            pink_tot_pow += p_pink;
        }
        let white_a_ratio = (a_white_pow / n_bins as f64).sqrt().max(0.05);
        let pink_a_ratio = (a_pink_pow / pink_tot_pow.max(1e-9)).sqrt().max(0.05);

        let fr = spec.flicker_ratio.clamp(0.0, 0.6);
        let white_rms_pa = if spec.self_noise_dba > -20.0 {
            target_a_rms * (1.0 - fr).sqrt() / white_a_ratio
        } else {
            0.0
        };
        let pink_rms_pa = if spec.self_noise_dba > -20.0 && fr > 1e-6 {
            target_a_rms * fr.sqrt() / pink_a_ratio
        } else {
            0.0
        };

        Self {
            spec,
            fs,
            deemphasis,
            low_cut,
            tube,
            tx_hp,
            tx_lp,
            tx_core,
            rng: Rng::new(seed),
            pink_b0: 0.0,
            pink_b1: 0.0,
            pink_b2: 0.0,
            white_rms_pa,
            pink_rms_pa,
            noise_enabled: true,
        }
    }

    pub fn reset(&mut self) {
        self.deemphasis.reset();
        self.low_cut.reset();
        if let Some(t) = &mut self.tube {
            t.reset();
        }
        self.tx_hp.reset();
        self.tx_lp.reset();
        if let Some(c) = &mut self.tx_core {
            c.reset();
        }
        self.pink_b0 = 0.0;
        self.pink_b1 = 0.0;
        self.pink_b2 = 0.0;
    }

    /// Small-signal linear magnitude response at frequency f (Hz) for validation.
    pub fn mag_at(&self, f: f64) -> f64 {
        let mut m = self.deemphasis.mag_at(f, self.fs)
            * self.low_cut.mag_at(f, self.fs)
            * self.tx_hp.mag_at(f, self.fs)
            * self.tx_lp.mag_at(f, self.fs);
        if let Some(t) = &self.tube {
            m *= t.dc_block.mag_at(f, self.fs);
        }
        m
    }

    #[inline(always)]
    fn next_noise_pa(&mut self) -> f64 {
        if !self.noise_enabled || (self.white_rms_pa == 0.0 && self.pink_rms_pa == 0.0) {
            return 0.0;
        }
        let g = self.rng.gaussian();
        let mut n = g * self.white_rms_pa;
        if self.pink_rms_pa > 0.0 {
            let g2 = self.rng.gaussian();
            // 3-pole -3 dB/oct pinking filter (Kellet economy), scaled to ~unit RMS
            self.pink_b0 = 0.99765 * self.pink_b0 + g2 * 0.0990460;
            self.pink_b1 = 0.96300 * self.pink_b1 + g2 * 0.2965164;
            self.pink_b2 = 0.57000 * self.pink_b2 + g2 * 1.0526913;
            let pink = (self.pink_b0 + self.pink_b1 + self.pink_b2 + g2 * 0.1848) * 0.25;
            n += pink * self.pink_rms_pa;
        }
        n
    }

    #[inline(always)]
    pub fn process(&mut self, x_pa: f64) -> f64 {
        // 1. Add physical input-referred thermal/acoustic/flicker noise
        let mut x = x_pa + self.next_noise_pa();

        // 2. Internal RC de-emphasis (e.g. U87 Ai K67 compensation) & optional low-cut
        x = self.deemphasis.process(x);
        x = self.low_cut.process(x);

        // 3. Active impedance converter nonlinearity (JFET or Tube Triode)
        x = match self.spec.preamp {
            PreampSpec::Passive => x,
            PreampSpec::Jfet {
                v_pinch,
                v_per_pa,
                feedback,
            } => {
                // Square-law JFET drain current I_d = I_dss (1 - v_gs / V_p)^2
                // Normalized around bias V_gs0 = 0.35 V_p with local degeneration `feedback`:
                //   ac_norm = u - (1 / (2 * (1 + feedback))) * u^2, where u = v_in / (0.65 V_p)
                let v_eff = (0.65 * v_pinch).max(0.2);
                let u = ((x * v_per_pa) / v_eff).clamp(-0.95, 0.95);
                let k2 = 1.0 / (2.0 * (1.0 + feedback.max(0.0)));
                // Smooth soft-clipping beyond pinch-off + quadratic 2nd harmonic inside linear window
                let y_u = (u - k2 * u * u).tanh();
                // Restore unity small-signal slope (since d/du tanh(u - k2 u^2)|_0 = 1)
                (y_u * v_eff) / v_per_pa.max(1e-6)
            }
            PreampSpec::TubeTriode { .. } => {
                if let Some(t) = &mut self.tube {
                    t.process(x)
                } else {
                    x
                }
            }
        };

        // 4. Output transformer (primary inductance HP + Jiles-Atherton hysteresis + winding LP)
        if self.spec.transformer.enabled {
            x = self.tx_hp.process(x);
            if let Some(core) = &mut self.tx_core {
                x = core.process(x);
            }
            x = self.tx_lp.process(x);
        }

        x
    }
}
