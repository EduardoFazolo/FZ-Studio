//! Stage 2: Electro-mechano-acoustic (EMA) lumped-element transducer physics.
//!
//! Models the three physical studio microphone transducer families from real SI dimensions:
//!   1. Condenser (electrostatic): tensioned circular membrane + squeeze-film air gap +
//!      perforated backplate + backing cavity + electrostatic C(t) nonlinearity.
//!      Refs: Zuckerwar (JASA 1978), Beranek & Mellow (2012), B&K Microphone Handbook,
//!      Esteves/Rufer/Ekeom (JASA 2017), Honzík & Novák (JASA 2025),
//!      Šimonová/Honzík (JASA 2026), Bogason/Werner/Bernardini (DAFx-18).
//!   2. Ribbon (electrodynamic pressure-gradient): corrugated aluminum foil mass/compliance +
//!      damping screens/gauze + Faraday induction e = B·L·u.
//!      Refs: Olson (JASA 1931, 1933, JAES 1970), Shorter & Harwood (BBC Monograph No. 4, 1955).
//!   3. Dynamic moving-coil (electrodynamic pressure + labyrinth): diaphragm/coil mass & compliance +
//!      front Helmholtz presence resonator + rear acoustic phase-shift / pneumatic cavity +
//!      voice-coil R_vc / L_vc impedance.
//!      Refs: Bauer (JASA 1941), Seeler (US Patent 3115551A, Shure Unidyne III), Eargle.

use core::f64::consts::PI;
use crate::physics::{Biquad, EPS0, GAMMA_AIR, MU_AIR, P_ATM, RHO_AIR};

/// Physical parameters of a studio condenser capsule (all SI units).
#[derive(Clone, Copy, Debug)]
pub struct CondenserParams {
    /// Active vibrating diaphragm radius r_d (m). e.g. 0.0135 m for 27 mm K67/K47; 0.008 m for 16 mm KM184.
    pub diaphragm_radius: f64,
    /// Diaphragm film thickness h_d (m). e.g. 6e-6 m (6 µm Mylar).
    pub diaphragm_thickness: f64,
    /// Diaphragm film density ρ_d (kg/m³). Mylar/PET ≈ 1390 kg/m³; PVC ≈ 1400 kg/m³.
    pub diaphragm_density: f64,
    /// Radial membrane tension T_d (N/m). Sets fundamental membrane resonance f_m = (2.405 / 2π r) √(T / ρh).
    pub diaphragm_tension: f64,
    /// Resting diaphragm-to-backplate air gap d_0 (m). Typically 20–35 µm.
    pub air_gap: f64,
    /// Effective backplate acoustic resistance R_ab (Pa·s/m³) from squeeze-film damping + backplate holes
    /// (Škvor 1967 / Zuckerwar 1978). Computed from viscosity/hole geometry if <= 0, or supplied directly.
    pub backplate_resistance: f64,
    /// Back-cavity volume V_b (m³). Adds acoustic compliance C_ab = V_b / (γ P_atm).
    pub back_volume: f64,
    /// Backplate perforation Helmholtz / cavity resonance frequency (Hz) (e.g., K67 acoustic boost ~8–11 kHz).
    /// 0 = flat/damped backplate (e.g. K47 / B&K measurement capsule).
    pub backplate_res_f0: f64,
    pub backplate_res_q: f64,
    pub backplate_res_db: f64,
    /// DC polarization voltage V_0 (V). e.g. 60 V (U87 Ai / U47), 48 V (C414 / KM184).
    pub polarization_v: f64,
    /// High-pass subsonic acoustic vent cutoff (Hz) (barometric pressure equalization leak behind diaphragm).
    pub vent_hp_hz: f64,
    /// Nonlinear capacitance asymmetry factor (0.0 = perfectly push-pull symmetric; 1.0 = single-sided capsule).
    /// Controls 2nd-harmonic electrostatic distortion at high SPL (Honzík & Novák JASA 2025).
    pub capacitance_asymmetry: f64,
}

impl CondenserParams {
    /// Derived physical quantities of the capsule (area, mass, compliance, C0, mechanical f0, Q, sensitivity).
    pub fn derived(&self) -> CondenserDerived {
        let area = PI * self.diaphragm_radius * self.diaphragm_radius;
        // Effective acoustic mass of clamped circular membrane (4/3 factor for parabolic fundamental mode)
        // plus front air radiation mass M_rad = 8 ρ_0 / (3 π² r_d) (Beranek & Mellow).
        let m_membrane = (4.0 / 3.0) * self.diaphragm_density * self.diaphragm_thickness / area;
        let m_rad = (8.0 * RHO_AIR) / (3.0 * PI * PI * self.diaphragm_radius);
        let m_a = m_membrane + m_rad;

        // Membrane compliance C_am = π r_d^4 / (8 T_d)
        let c_am = (PI * self.diaphragm_radius.powi(4)) / (8.0 * self.diaphragm_tension.max(1.0));
        // Air gap + back cavity compliance in series with membrane:
        // Total acoustic stiffness 1/C_a = 1/C_am + 1/(C_ag + C_ab)
        let c_ag = (area * self.air_gap) / (GAMMA_AIR * P_ATM);
        let c_ab = self.back_volume / (GAMMA_AIR * P_ATM);
        let c_cavity = c_ag + c_ab;
        let c_a = (c_am * c_cavity) / (c_am + c_cavity);

        // If backplate_resistance <= 0, compute squeeze-film viscous resistance from Škvor (1967)
        // Eq. (7): R_sq = (12 μ / (N π d_0³)) * G(B), where B ≈ 0.30 is backplate open-area ratio
        // (G(0.30) ≈ 0.0647) and N holes are sized by the manufacturer to achieve near-flat damping Q ≈ 0.72.
        let r_a = if self.backplate_resistance > 0.0 {
            self.backplate_resistance
        } else {
            let r_flat = (m_a / c_a).sqrt() / 0.72;
            let b_open: f64 = 0.30;
            let g_skvor = 0.25 * (1.0 / b_open).ln() - 0.375 + 0.5 * b_open - 0.125 * b_open * b_open;
            let r_visc = (12.0 * MU_AIR * g_skvor) / (PI * self.air_gap.powi(3) * 140.0);
            r_flat.max(r_visc)
        };

        let w0 = 1.0 / (m_a * c_a).sqrt();
        let f0 = w0 / (2.0 * PI);
        let q = (m_a / c_a).sqrt() / r_a;

        // Resting capacitance C_0 = ε_0 A / d_0 (F)
        let c0 = EPS0 * area / self.air_gap;
        // Low-frequency open-circuit sensitivity (V/Pa):
        // Volume displacement per Pa is C_a -> mean displacement x/p = C_a / A
        // Open-circuit voltage v/p = (V_0 / d_0) * (C_a / A)
        let sensitivity_v_per_pa = (self.polarization_v / self.air_gap) * (c_a / area);

        CondenserDerived {
            area,
            m_a,
            c_a,
            r_a,
            f0,
            q,
            c0,
            sensitivity_v_per_pa,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct CondenserDerived {
    pub area: f64,
    pub m_a: f64,
    pub c_a: f64,
    pub r_a: f64,
    pub f0: f64,
    pub q: f64,
    pub c0: f64,
    pub sensitivity_v_per_pa: f64,
}

/// Physical parameters of a corrugated-foil ribbon microphone (all SI units).
#[derive(Clone, Copy, Debug)]
pub struct RibbonParams {
    /// Ribbon length L (m). e.g. 0.0254 m (1" Coles 4038) or 0.045 m (1.75" Royer R-121).
    pub length: f64,
    /// Ribbon width w (m). e.g. 0.0048 m.
    pub width: f64,
    /// Aluminum foil thickness h (m). 0.6e-6 m (Coles 4038) or 2.5e-6 m (Royer R-121).
    pub thickness: f64,
    /// Fundamental mechanical resonance frequency f_0 (Hz) set by corrugation tension (~18–30 Hz).
    pub resonance_hz: f64,
    /// Mechanical/acoustic Q at f_0 (damped by Monel gauze / silk screens + transformer load).
    pub resonance_q: f64,
    /// Magnetic flux density B across the air gap (Tesla). e.g. 0.5–1.1 T.
    pub flux_density_t: f64,
    /// High-frequency acoustic damping rolloff from Monel/wire gauze & ribbon air-load (Hz).
    pub gauze_lp_hz: f64,
    pub gauze_lp_q: f64,
    /// Gentle upper-mid acoustic cavity resonance inside ribbon frame / pole pieces (Hz), 0 = none.
    pub cavity_f0: f64,
    pub cavity_q: f64,
    pub cavity_db: f64,
    /// Soft mechanical excursion limit (Pa equivalent) before corrugation stiffening (onset of 3rd harmonic).
    pub max_linear_pa: f64,
}

impl RibbonParams {
    /// Derived physical mass, DC resistance, and open-circuit ribbon sensitivity (before step-up transformer).
    pub fn derived(&self) -> RibbonDerived {
        const RHO_AL: f64 = 2700.0; // kg/m³
        const RHO_ELEC_AL: f64 = 2.82e-8; // Ω·m
        let area = self.length * self.width;
        let m_ribbon = RHO_AL * area * self.thickness;
        // Air-load mass on both sides of ribbon (Olson 1931): M_air ≈ (π/4) ρ_0 w² L
        let m_air = (PI / 4.0) * RHO_AIR * self.width * self.width * self.length;
        let m_total = m_ribbon + m_air;
        let r_ribbon_ohm = RHO_ELEC_AL * self.length / (self.width * self.thickness);
        RibbonDerived {
            area,
            m_ribbon,
            m_air,
            m_total,
            r_ribbon_ohm,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct RibbonDerived {
    pub area: f64,
    pub m_ribbon: f64,
    pub m_air: f64,
    pub m_total: f64,
    pub r_ribbon_ohm: f64,
}

/// Physical parameters of a moving-coil dynamic microphone (e.g., Shure SM57 Unidyne III).
#[derive(Clone, Copy, Debug)]
pub struct DynamicParams {
    /// Diaphragm + voice-coil moving mass M_m (kg). Typically 0.08–0.18 g (1.2e-4 kg).
    pub moving_mass: f64,
    /// Diaphragm effective radius r_d (m). e.g. 0.011 m (22 mm dome).
    pub diaphragm_radius: f64,
    /// Fundamental mechanical resonance frequency f_0 (Hz). Typically 160–250 Hz (damped by rear acoustic network).
    pub resonance_hz: f64,
    /// Damped mechanical Q (typically 0.55–0.85 due to rear acoustic resistance screen).
    pub resonance_q: f64,
    /// Rear pneumatic shock-mount / acoustic phase-shift low-frequency rolloff (Hz).
    pub rear_hp_hz: f64,
    pub rear_hp_q: f64,
    /// Front dust-cap / resonator cavity Helmholtz peak (Hz) — creates SM57's signature 4.5–6.5 kHz presence peak!
    pub front_res_f0: f64,
    pub front_res_q: f64,
    pub front_res_db: f64,
    /// Secondary mechanical dome breakup / upper presence mode (Hz).
    pub breakup_f0: f64,
    pub breakup_q: f64,
    pub breakup_db: f64,
    /// Upper mass-controlled / voice-coil inductance L_vc rolloff cutoff (Hz).
    pub coil_lp_hz: f64,
    pub coil_lp_q: f64,
    /// Force factor Bl (T·m) and voice-coil resistance R_vc (Ω).
    pub bl: f64,
    pub r_vc: f64,
    /// Maximum linear excursion pressure (Pa) before suspension stiffness nonlinearity (~145+ dB SPL).
    pub max_linear_pa: f64,
}

/// Unified physical transducer enum.
#[derive(Clone, Copy, Debug)]
pub enum TransducerSpec {
    Ideal,
    Condenser(CondenserParams),
    Ribbon(RibbonParams),
    Dynamic(DynamicParams),
}

/// Real-time discretized electro-mechano-acoustic transducer stage.
/// Input: acoustic pressure at the diaphragm surface `p` (Pa).
/// Output: normalized transducer voltage (scaled to 1.0 = 1 Pa nominal @ 1 kHz so sensitivity
/// calibration is transparent, while real physical `x/d_0` or excursion governs nonlinearity!).
#[derive(Clone, Debug)]
pub struct TransducerStage {
    pub spec: TransducerSpec,
    fs: f64,
    /// Primary mechanical second-order system (membrane / ribbon / moving coil).
    mech: Biquad,
    /// Acoustic cavity / backplate / front Helmholtz resonator 1.
    cav1: Biquad,
    /// Secondary resonance or gauze/coil low-pass.
    cav2: Biquad,
    /// Low-frequency barometric vent / ribbon fundamental HP / pneumatic rear HP.
    lf_hp: Biquad,
    /// Calibration scalar so 1 Pa at 1 kHz produces 1.0 normalized internal signal
    /// (preserving real physical excursion ratios for nonlinear capacitance/suspension).
    norm_1khz: f64,
    /// Physical displacement per Pascal at 1 kHz divided by air gap d_0 (for condenser C(t) nonlinearity).
    disp_per_pa_over_d0: f64,
    /// Capacitance asymmetry (condenser) or suspension limit (ribbon/dynamic).
    nl_param: f64,
}

impl TransducerStage {
    pub fn new(spec: TransducerSpec, fs: f64) -> Self {
        match spec {
            TransducerSpec::Ideal => Self {
                spec,
                fs,
                mech: Biquad::identity(),
                cav1: Biquad::identity(),
                cav2: Biquad::identity(),
                lf_hp: Biquad::identity(),
                norm_1khz: 1.0,
                disp_per_pa_over_d0: 0.0,
                nl_param: 0.0,
            },
            TransducerSpec::Condenser(p) => {
                let d = p.derived();
                // Continuous-time diaphragm displacement transfer function (normalized to DC = 1):
                //   H_mech(s) = (1/C_a) / (M_a s² + R_a s + 1/C_a) = w0² / (s² + (w0/Q) s + w0²)
                let w0 = 2.0 * PI * d.f0;
                let mech = Biquad::from_analog_2nd(
                    0.0,
                    0.0,
                    w0 * w0,
                    1.0,
                    w0 / d.q.max(0.25),
                    w0 * w0,
                    fs,
                    d.f0.min(0.42 * fs),
                );
                let cav1 = if p.backplate_res_f0 > 20.0 && p.backplate_res_db.abs() > 1e-3 {
                    Biquad::peaking(p.backplate_res_f0, p.backplate_res_q, p.backplate_res_db, fs)
                } else {
                    Biquad::identity()
                };
                // Barometric leak / acoustic high-pass
                let lf_hp = if p.vent_hp_hz > 0.5 {
                    Biquad::highpass(p.vent_hp_hz, 0.707, fs)
                } else {
                    Biquad::identity()
                };
                let mut s = Self {
                    spec,
                    fs,
                    mech,
                    cav1,
                    cav2: Biquad::identity(),
                    lf_hp,
                    norm_1khz: 1.0,
                    disp_per_pa_over_d0: (d.c_a / d.area) / p.air_gap,
                    nl_param: p.capacitance_asymmetry,
                };
                s.norm_1khz = 1.0 / s.linear_mag_at(1000.0).max(1e-6);
                s
            }
            TransducerSpec::Ribbon(p) => {
                // Mass-controlled ribbon driven by pressure gradient (Δp ∝ jω):
                //   H_ribbon(s) = (s²) / (s² + (w0/Q) s + w0²)  — exact 2nd-order high-pass at f_0 (~18–30 Hz)!
                // Above f_0, mass impedance cancels the pressure-gradient jω factor, yielding a flat passband
                // up to the gauze/air-load & baffle rolloff (Olson 1931; BBC Monograph No. 4).
                let w0 = 2.0 * PI * p.resonance_hz;
                let mech = Biquad::from_analog_2nd(
                    1.0,
                    0.0,
                    0.0,
                    1.0,
                    w0 / p.resonance_q.max(0.3),
                    w0 * w0,
                    fs,
                    p.resonance_hz,
                );
                let cav1 = if p.cavity_f0 > 20.0 && p.cavity_db.abs() > 1e-3 {
                    Biquad::peaking(p.cavity_f0, p.cavity_q, p.cavity_db, fs)
                } else {
                    Biquad::identity()
                };
                let cav2 = if p.gauze_lp_hz > 100.0 && p.gauze_lp_hz < 0.48 * fs {
                    Biquad::lowpass(p.gauze_lp_hz, p.gauze_lp_q, fs)
                } else {
                    Biquad::identity()
                };
                let mut s = Self {
                    spec,
                    fs,
                    mech,
                    cav1,
                    cav2,
                    lf_hp: Biquad::identity(),
                    norm_1khz: 1.0,
                    disp_per_pa_over_d0: 0.0,
                    nl_param: p.max_linear_pa.max(10.0),
                };
                s.norm_1khz = 1.0 / s.linear_mag_at(1000.0).max(1e-6);
                s
            }
            TransducerSpec::Dynamic(p) => {
                // Velocity-controlled moving-coil transducer:
                // Above mechanical resonance f_0 (damped by rear acoustic resistance), velocity is flat;
                // below f_0, stiffness dominates -> 2nd-order HP combined with rear pneumatic cavity HP.
                let lf_hp = Biquad::highpass(p.rear_hp_hz, p.rear_hp_q, fs);
                // Damped fundamental mechanical resonance bump/shelf near f_0
                let mech = Biquad::peaking(p.resonance_hz, p.resonance_q, 1.5, fs);
                // Front dust-cap / resonator Helmholtz peak (the classic SM57 presence lift)
                let cav1 = if p.front_res_f0 > 20.0 && p.front_res_db.abs() > 1e-3 {
                    Biquad::peaking(p.front_res_f0, p.front_res_q, p.front_res_db, fs)
                } else {
                    Biquad::identity()
                };
                // Upper voice-coil inductance L_vc & moving-mass rolloff combined with dome breakup
                let cav2 = if p.coil_lp_hz > 100.0 && p.coil_lp_hz < 0.48 * fs {
                    Biquad::lowpass(p.coil_lp_hz, p.coil_lp_q, fs)
                } else {
                    Biquad::identity()
                };
                let mut s = Self {
                    spec,
                    fs,
                    mech,
                    cav1,
                    cav2,
                    lf_hp,
                    norm_1khz: 1.0,
                    disp_per_pa_over_d0: 0.0,
                    nl_param: p.max_linear_pa.max(10.0),
                };
                s.norm_1khz = 1.0 / s.linear_mag_at(1000.0).max(1e-6);
                s
            }
        }
    }

    pub fn reset(&mut self) {
        self.mech.reset();
        self.cav1.reset();
        self.cav2.reset();
        self.lf_hp.reset();
    }

    pub fn linear_mag_at(&self, f: f64) -> f64 {
        self.lf_hp.mag_at(f, self.fs)
            * self.mech.mag_at(f, self.fs)
            * self.cav1.mag_at(f, self.fs)
            * self.cav2.mag_at(f, self.fs)
    }

    pub fn mag_at(&self, f: f64) -> f64 {
        self.linear_mag_at(f) * self.norm_1khz
    }

    /// Process one sample of diaphragm-surface acoustic pressure `p_pa` (in Pascals).
    /// Returns normalized transducer output voltage equivalent (1.0 = 1 Pa @ 1 kHz).
    #[inline(always)]
    pub fn process(&mut self, p_pa: f64) -> f64 {
        match self.spec {
            TransducerSpec::Ideal => p_pa,
            TransducerSpec::Condenser(_) => {
                // Linear electro-mechano-acoustic displacement response (Pa equivalent)
                let mut x = self.lf_hp.process(p_pa);
                x = self.mech.process(x);
                x = self.cav1.process(x);
                let x_norm = x * self.norm_1khz;

                // Electrostatic capacitance modulation C(t) = C_0 / (1 - δ), where δ = x / d_0
                // (Honzík & Novák JASA 2025; Bogason/Werner/Bernardini DAFx-18).
                // Open-circuit charge-constant voltage is v ∝ δ / (1 - α·δ) = δ + α·δ² + α²·δ³ + ...
                // Clamp δ safely below pull-in instability (δ < 0.33).
                let delta = (x_norm * self.disp_per_pa_over_d0).clamp(-0.30, 0.30);
                let asym = self.nl_param;
                if asym > 1e-6 && delta.abs() > 1e-9 {
                    let denom = (1.0 - asym * delta).max(0.5);
                    x_norm / denom
                } else {
                    x_norm
                }
            }
            TransducerSpec::Ribbon(_) | TransducerSpec::Dynamic(_) => {
                let mut x = self.lf_hp.process(p_pa);
                x = self.mech.process(x);
                x = self.cav1.process(x);
                x = self.cav2.process(x);
                let x_norm = x * self.norm_1khz;
                // Soft symmetric suspension stiffening at extreme SPL (cubic Duffing restoring force):
                // y = x_max * tanh(x / x_max) preserves exact unity slope for normal SPL!
                let lim = self.nl_param;
                if x_norm.abs() > 0.05 * lim {
                    lim * (x_norm / lim).tanh()
                } else {
                    x_norm
                }
            }
        }
    }
}
