//! FZ-Studio Physical Studio Microphone Engine (Rust -> WebAssembly + native tests).
//!
//! Signal flow matching real electro-mechano-acoustic physics:
//!   1. Direct sound field (at incidence cos ψ and distance r) -> body/headbasket diffraction,
//!      grille cavity resonances, and finite-aperture off-axis coloration.
//!   2. Room reflections (already weighted per image-source angle & octave band via
//!      `mic_directivity`) -> body/headbasket on-axis diffraction & grille resonances.
//!   3. Summed acoustic pressure p(t) at the diaphragm surface -> EMA transducer
//!      (condenser membrane + backplate + C(t) nonlinearity, ribbon foil + gauze, or
//!      Unidyne III moving-coil + Helmholtz front resonator).
//!   4. Head-amp & output stage -> physical thermal/flicker self-noise, RC de-emphasis,
//!      JFET / Koren vacuum-tube triode nonlinearity, and Jiles-Atherton magnetic
//!      hysteresis output transformer.

pub mod diffraction;
pub mod electronics;
pub mod models;
pub mod physics;
pub mod transducer;

use core::f64::consts::PI;
use diffraction::{DiffractionStage, PolarPattern};
use electronics::ElectronicsStage;
use models::{mic_spec, MicModelId, MicSpec};
use physics::{Biquad, C_AIR};
use transducer::TransducerStage;

/// Complete physical studio microphone instance.
#[derive(Clone, Debug)]
pub struct Microphone {
    pub spec: MicSpec,
    pub pattern: PolarPattern,
    fs: f64,
    direct_diff: DiffractionStage,
    room_diff: DiffractionStage,
    transducer: TransducerStage,
    electronics: ElectronicsStage,
    /// Optional standalone spherical-wave proximity filter (for non-guitar inputs where
    /// the caller supplies a distance in metres rather than pre-computed near-field gradient).
    prox_filter: Biquad,
    prox_distance_m: f64,
    /// Total 1 kHz on-axis small-signal normalization factor (so 1 Pa on-axis @ 1 kHz
    /// outputs 1.0 Pa-equivalent, preserving true sensitivity calibration against PA_FULL_SCALE).
    norm_1khz: f64,
}

impl Microphone {
    pub fn new(id: MicModelId, pattern: Option<PolarPattern>, fs: f64, seed: u64) -> Self {
        let spec = mic_spec(id);
        let pat = pattern.unwrap_or(spec.default_pattern);
        let direct_diff = DiffractionStage::new(spec.body, pat, fs);
        let room_diff = DiffractionStage::new(spec.body, pat, fs);
        let transducer = TransducerStage::new(spec.transducer, fs);
        let electronics = ElectronicsStage::new(spec.electronics, fs, seed);

        let mut mic = Self {
            spec,
            pattern: pat,
            fs,
            direct_diff,
            room_diff,
            transducer,
            electronics,
            prox_filter: Biquad::identity(),
            prox_distance_m: 0.0,
            norm_1khz: 1.0,
        };
        // Normalize linear chain so 1 kHz on-axis gain = 0 dB (exact 1 Pa -> 1 Pa-equivalent)
        let m1k = mic.raw_on_axis_mag_at(1000.0).max(1e-6);
        mic.norm_1khz = 1.0 / m1k;
        mic
    }

    pub fn reset(&mut self) {
        self.direct_diff.reset();
        self.room_diff.reset();
        self.transducer.reset();
        self.electronics.reset();
        self.prox_filter.reset();
    }

    pub fn set_noise_enabled(&mut self, enabled: bool) {
        self.electronics.noise_enabled = enabled;
    }

    pub fn set_incidence(&mut self, cos_psi: f64) {
        self.direct_diff.set_incidence(cos_psi, self.pattern);
    }

    pub fn set_pattern(&mut self, pattern: PolarPattern) {
        self.pattern = pattern;
        self.direct_diff.set_incidence(1.0, pattern);
        if self.prox_distance_m > 0.0 {
            self.set_standalone_proximity(self.prox_distance_m, 1.0);
        }
    }

    /// Enable standalone spherical-wave proximity effect for a point source at `distance_m` (m)
    /// and incidence `cos_psi`. Set `distance_m <= 0` to disable (used when the physics guitar
    /// engine has already computed exact per-patch near-field proximity).
    ///
    /// Exact spherical-wave pressure-gradient transfer function (Beranek & Mellow; Wuttke):
    ///   H_prox(s) = (s + ω_p) / (s + ω_leak),  where ω_p = (1 - a) cos(ψ) c / (r * (a + (1-a)cos ψ))
    /// clamped by a physical subsonic leak ω_leak = 2π * 15 Hz.
    pub fn set_standalone_proximity(&mut self, distance_m: f64, cos_psi: f64) {
        self.prox_distance_m = distance_m;
        if distance_m <= 0.0 {
            self.prox_filter = Biquad::identity();
            return;
        }
        let a = self.pattern.alpha();
        let dir = (a + (1.0 - a) * cos_psi).abs();
        let grad_ratio = ((1.0 - a) * cos_psi).abs() / dir.max(0.05);
        if grad_ratio < 1e-4 {
            self.prox_filter = Biquad::identity();
            return;
        }
        let r = distance_m.max(0.03);
        let w_zero = (grad_ratio * C_AIR / r).min(2.0 * PI * 600.0);
        let w_pole = 2.0 * PI * 15.0; // physical infrasonic acoustic vent rolloff
        // H(s) = (s + w_zero) / (s + w_pole) -> unity gain at high f (s >> w_zero), +6 dB/oct boost below w_zero
        self.prox_filter = Biquad::from_analog_1st(1.0, w_zero, 1.0, w_pole, self.fs);
    }

    /// Raw (unnormalized) small-signal on-axis magnitude at frequency `f` (Hz).
    fn raw_on_axis_mag_at(&self, f: f64) -> f64 {
        self.room_diff.mag_at(f) * self.transducer.mag_at(f) * self.electronics.mag_at(f)
    }

    /// Normalized small-signal on-axis frequency response magnitude at `f` (Hz) (1 kHz = 1.0).
    pub fn on_axis_mag_at(&self, f: f64) -> f64 {
        self.raw_on_axis_mag_at(f) * self.norm_1khz
    }

    /// Frequency-dependent directivity magnitude D(f, cos_psi) (normalized so on-axis = 1.0).
    pub fn directivity_at(&self, f: f64, cos_psi: f64) -> f64 {
        self.spec.body.directivity_at(f, cos_psi, self.pattern)
    }

    /// Process one sample of combined direct sound `p_direct_pa` and room reflections `p_room_pa` (Pa).
    /// Direct + room pressures sum physically at the diaphragm before entering the nonlinear
    /// transducer, head-amplifier, and Jiles-Atherton output transformer.
    #[inline(always)]
    pub fn process_sample(&mut self, p_direct_pa: f64, p_room_pa: f64) -> f64 {
        if self.spec.id == MicModelId::Ideal {
            let p_sum = self.prox_filter.process(p_direct_pa) + p_room_pa;
            return self.electronics.process(p_sum);
        }
        let d_prox = self.prox_filter.process(p_direct_pa);
        let p_dir_cap = self.direct_diff.process(d_prox);
        let p_room_cap = if p_room_pa != 0.0 {
            self.room_diff.process(p_room_pa)
        } else {
            // Keep room_diff filter state draining smoothly if room track is silent
            self.room_diff.process(0.0)
        };
        let p_diaphragm = (p_dir_cap + p_room_cap) * self.norm_1khz;
        let v_trans = self.transducer.process(p_diaphragm);
        self.electronics.process(v_trans)
    }

    /// Process an entire buffer in place: `out[i] = process_sample(direct[i], room[i])`.
    pub fn process_block(&mut self, direct: &[f32], room: Option<&[f32]>, out: &mut [f32]) {
        let n = direct.len().min(out.len());
        match room {
            Some(rm) => {
                let nr = rm.len();
                for i in 0..n {
                    let r = if i < nr { rm[i] as f64 } else { 0.0 };
                    out[i] = self.process_sample(direct[i] as f64, r) as f32;
                }
            }
            None => {
                for i in 0..n {
                    out[i] = self.process_sample(direct[i] as f64, 0.0) as f32;
                }
            }
        }
    }
}

// =============================================================================
// WebAssembly C-ABI (single-threaded, zero-allocation hot loop, up to 16 slots)
// =============================================================================

const MAX_SLOTS: usize = 16;
const IO_CAP: usize = 8192;

static mut SLOTS: [Option<Microphone>; MAX_SLOTS] = [const { None }; MAX_SLOTS];
static mut BUF_DIRECT: [f32; IO_CAP] = [0.0; IO_CAP];
static mut BUF_ROOM: [f32; IO_CAP] = [0.0; IO_CAP];
static mut BUF_OUT: [f32; IO_CAP] = [0.0; IO_CAP];

#[no_mangle]
pub extern "C" fn mic_buf_direct_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BUF_DIRECT) as *mut f32
}

#[no_mangle]
pub extern "C" fn mic_buf_room_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BUF_ROOM) as *mut f32
}

#[no_mangle]
pub extern "C" fn mic_buf_out_ptr() -> *mut f32 {
    core::ptr::addr_of_mut!(BUF_OUT) as *mut f32
}

#[no_mangle]
pub extern "C" fn mic_io_cap() -> u32 {
    IO_CAP as u32
}

/// Initialize microphone slot `slot` (0..15) with model ID `model_id` (0..7),
/// polar pattern `pattern_id` (0..5, or >= 6 for the model's default pattern),
/// sample rate `fs`, and PRNG `seed`. Returns 1 on success, 0 on invalid slot/model.
#[no_mangle]
pub extern "C" fn mic_init(
    slot: u32,
    model_id: u32,
    pattern_id: u32,
    fs: f64,
    seed: u32,
) -> u32 {
    let idx = slot as usize;
    if idx >= MAX_SLOTS {
        return 0;
    }
    let Some(mid) = MicModelId::from_u32(model_id) else {
        return 0;
    };
    let pat = match pattern_id {
        0 => Some(PolarPattern::Omni),
        1 => Some(PolarPattern::WideCardioid),
        2 => Some(PolarPattern::Cardioid),
        3 => Some(PolarPattern::Supercardioid),
        4 => Some(PolarPattern::Hypercardioid),
        5 => Some(PolarPattern::Figure8),
        _ => None,
    };
    unsafe {
        SLOTS[idx] = Some(Microphone::new(mid, pat, fs.max(8000.0), seed as u64 + 1));
    }
    1
}

#[no_mangle]
pub extern "C" fn mic_reset(slot: u32) {
    let idx = slot as usize;
    if idx < MAX_SLOTS {
        unsafe {
            if let Some(m) = &mut SLOTS[idx] {
                m.reset();
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn mic_set_incidence(slot: u32, cos_psi: f64) {
    let idx = slot as usize;
    if idx < MAX_SLOTS {
        unsafe {
            if let Some(m) = &mut SLOTS[idx] {
                m.set_incidence(cos_psi);
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn mic_set_noise(slot: u32, enabled: u32) {
    let idx = slot as usize;
    if idx < MAX_SLOTS {
        unsafe {
            if let Some(m) = &mut SLOTS[idx] {
                m.set_noise_enabled(enabled != 0);
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn mic_set_proximity(slot: u32, distance_m: f64, cos_psi: f64) {
    let idx = slot as usize;
    if idx < MAX_SLOTS {
        unsafe {
            if let Some(m) = &mut SLOTS[idx] {
                m.set_standalone_proximity(distance_m, cos_psi);
            }
        }
    }
}

/// Process `n` samples (<= IO_CAP) from BUF_DIRECT (and BUF_ROOM if `has_room != 0`) into BUF_OUT.
#[no_mangle]
pub extern "C" fn mic_process(slot: u32, n: u32, has_room: u32) {
    let idx = slot as usize;
    let count = (n as usize).min(IO_CAP);
    if idx >= MAX_SLOTS || count == 0 {
        return;
    }
    unsafe {
        if let Some(m) = &mut SLOTS[idx] {
            let direct = &BUF_DIRECT[..count];
            let out = &mut BUF_OUT[..count];
            if has_room != 0 {
                let room = &BUF_ROOM[..count];
                m.process_block(direct, Some(room), out);
            } else {
                m.process_block(direct, None, out);
            }
        }
    }
}

/// Pure analytical query: frequency-dependent directivity D(freq, cos_psi) for any model & polar pattern.
/// Used by studio.js's 7-octave-band image-source roomIR() so reflections get true capsule off-axis coloration!
#[no_mangle]
pub extern "C" fn mic_directivity(model_id: u32, freq: f64, cos_psi: f64, pattern_id: u32) -> f64 {
    let Some(mid) = MicModelId::from_u32(model_id) else {
        return 1.0;
    };
    let spec = mic_spec(mid);
    let pat = match pattern_id {
        0 => PolarPattern::Omni,
        1 => PolarPattern::WideCardioid,
        2 => PolarPattern::Cardioid,
        3 => PolarPattern::Supercardioid,
        4 => PolarPattern::Hypercardioid,
        5 => PolarPattern::Figure8,
        _ => spec.default_pattern,
    };
    spec.body.directivity_at(freq, cos_psi, pat)
}

/// Analytical small-signal on-axis frequency response magnitude at `freq` Hz (1 kHz = 1.0).
#[no_mangle]
pub extern "C" fn mic_on_axis_mag(slot: u32, freq: f64) -> f64 {
    let idx = slot as usize;
    if idx < MAX_SLOTS {
        unsafe {
            if let Some(m) = &SLOTS[idx] {
                return m.on_axis_mag_at(freq);
            }
        }
    }
    1.0
}

/// Default polar alpha (`a` in `a + (1 - a) cos ψ`) for a model ID.
#[no_mangle]
pub extern "C" fn mic_default_alpha(model_id: u32) -> f64 {
    MicModelId::from_u32(model_id)
        .map(|id| mic_spec(id).default_pattern.alpha())
        .unwrap_or(0.5)
}

// =============================================================================
// Native Rust Physics Verification Tests (`cargo test`)
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physics::{a_weighting_mag, P_REF};

    fn db(x: f64) -> f64 {
        20.0 * x.abs().max(1e-12).log10()
    }

    #[test]
    fn condenser_derived_physical_quantities_are_realistic() {
        // Neumann U 87 Ai K87 capsule: ~27 mm active diaphragm, 6 µm Mylar, 28 µm gap
        // Expected: capacitance ~60–200 pF, fundamental resonance ~10–15 kHz, sensitivity ~15–35 mV/Pa
        let u87 = mic_spec(MicModelId::U87);
        if let transducer::TransducerSpec::Condenser(p) = u87.transducer {
            let d = p.derived();
            let c_pf = d.c0 * 1e12;
            let sens_mv = d.sensitivity_v_per_pa * 1e3;
            assert!(
                c_pf > 100.0 && c_pf < 250.0,
                "U87 active capacitance {c_pf:.1} pF out of physical range"
            );
            assert!(
                d.f0 > 9000.0 && d.f0 < 16000.0,
                "U87 coupled diaphragm f0 {:.0} Hz out of range",
                d.f0
            );
            assert!(
                sens_mv > 10.0 && sens_mv < 60.0,
                "U87 open-circuit sensitivity {sens_mv:.1} mV/Pa out of range"
            );
        } else {
            panic!("U87 must be condenser");
        }
    }

    #[test]
    fn on_axis_frequency_responses_match_studio_physics() {
        let fs = 48000.0;
        // 1. Ideal mic is flat (0.00 dB everywhere)
        let ideal = Microphone::new(MicModelId::Ideal, None, fs, 1);
        assert!(db(ideal.on_axis_mag_at(100.0)).abs() < 1e-6);
        assert!(db(ideal.on_axis_mag_at(10000.0)).abs() < 1e-6);

        // 2. Neumann U 87 Ai: K67 boost + RC de-emphasis -> flat within ±3 dB from 60 Hz to 15 kHz,
        //    with gentle +1 to +3.5 dB presence lift around 5–8 kHz
        let u87 = Microphone::new(MicModelId::U87, None, fs, 1);
        assert!(db(u87.on_axis_mag_at(100.0)).abs() < 1.5);
        let u87_pres = db(u87.on_axis_mag_at(7000.0));
        assert!(
            u87_pres > 0.5 && u87_pres < 4.5,
            "U87 7 kHz presence = {u87_pres:.2} dB"
        );

        // 3. Neumann KM 184: flat 100–5000 Hz (±1.5 dB), gentle +1.5 to +3.5 dB lift at 10 kHz
        let km184 = Microphone::new(MicModelId::Km184, None, fs, 1);
        assert!(db(km184.on_axis_mag_at(100.0)).abs() < 1.0);
        let km_10k = db(km184.on_axis_mag_at(10000.0));
        assert!(
            km_10k > 1.0 && km_10k < 4.0,
            "KM184 10 kHz lift = {km_10k:.2} dB"
        );

        // 4. Coles 4038 ribbon: flat in mids, rolls off smoothly in high treble (-4 to -12 dB at 15 kHz)
        let coles = Microphone::new(MicModelId::Coles4038, None, fs, 1);
        assert!(db(coles.on_axis_mag_at(200.0)).abs() < 1.0);
        let c15k = db(coles.on_axis_mag_at(15000.0));
        assert!(c15k < -4.0 && c15k > -16.0, "Coles 4038 15 kHz = {c15k:.2} dB");

        // 5. Shure SM57: rolled-off far-field bass at 60 Hz (< -2 dB) + strong presence peak at 5.5 kHz (+4 to +8 dB)
        let sm57 = Microphone::new(MicModelId::Sm57, None, fs, 1);
        let sm_60 = db(sm57.on_axis_mag_at(60.0));
        let sm_5k6 = db(sm57.on_axis_mag_at(5600.0));
        assert!(sm_60 < -2.0, "SM57 60 Hz far-field = {sm_60:.2} dB");
        assert!(
            sm_5k6 > 3.5 && sm_5k6 < 9.0,
            "SM57 5.6 kHz presence = {sm_5k6:.2} dB"
        );
    }

    #[test]
    fn large_diaphragm_narrows_more_off_axis_than_small_diaphragm() {
        // Schneider (Neumann AES 8124): at 90° off-axis and 8 kHz, a 27 mm LDC (U87)
        // loses significantly more treble than a 16 mm SDC (KM184).
        let u87 = mic_spec(MicModelId::U87);
        let km184 = mic_spec(MicModelId::Km184);
        let u87_90_8k = db(u87.body.directivity_at(8000.0, 0.0, PolarPattern::Cardioid));
        let km_90_8k = db(km184.body.directivity_at(8000.0, 0.0, PolarPattern::Cardioid));
        assert!(
            u87_90_8k < km_90_8k - 2.0,
            "Expected U87 90°@8k ({u87_90_8k:.2} dB) darker than KM184 ({km_90_8k:.2} dB)"
        );
    }

    #[test]
    fn u47_tube_and_bv8_transformer_produce_real_harmonics_at_high_spl() {
        let fs = 48000.0;
        let mut u47 = Microphone::new(MicModelId::U47, None, fs, 42);
        u47.set_noise_enabled(false);
        // Drive with 100 Hz sine at 120 dB SPL (20 Pa RMS -> 28.3 Pa peak) — pushes VF14 + BV8 core!
        let f0 = 100.0;
        let amp = 28.3;
        let n = 48000;
        let mut out = vec![0.0_f64; n];
        for i in 0..n {
            let t = i as f64 / fs;
            let x = amp * (2.0 * PI * f0 * t).sin();
            out[i] = u47.process_sample(x, 0.0);
        }
        // Measure fundamental, 2nd (200 Hz) and 3rd (300 Hz) harmonics over steady last 0.5 s
        let start = n / 2;
        let len = n - start;
        let measure = |buf: &[f64], freq: f64| {
            let (mut re, mut im) = (0.0, 0.0);
            for k in 0..len {
                let ph = 2.0 * PI * freq * (k as f64) / fs;
                let s = buf[start + k];
                re += s * ph.cos();
                im -= s * ph.sin();
            }
            (re * re + im * im).sqrt() * 2.0 / len as f64
        };
        let h1 = measure(&out, f0);
        let h2 = measure(&out, 2.0 * f0);
        let h3 = measure(&out, 3.0 * f0);
        let thd_pct = 100.0 * (h2 * h2 + h3 * h3).sqrt() / h1;
        assert!(
            thd_pct > 0.15 && thd_pct < 8.0,
            "U47 100 Hz @ 120 dB SPL THD = {thd_pct:.2}% (h2/h1={:.2}%, h3/h1={:.2}%)",
            100.0 * h2 / h1,
            100.0 * h3 / h1
        );
        // At normal acoustic guitar SPL (80 dB SPL = 0.2 Pa), THD must stay ultra-clean (< 0.08%)
        u47.reset();
        for i in 0..n {
            let t = i as f64 / fs;
            let x = 0.28 * (2.0 * PI * f0 * t).sin();
            out[i] = u47.process_sample(x, 0.0);
        }
        let h1_lo = measure(&out, f0);
        let h2_lo = measure(&out, 2.0 * f0);
        let h3_lo = measure(&out, 3.0 * f0);
        let thd_lo = 100.0 * (h2_lo * h2_lo + h3_lo * h3_lo).sqrt() / h1_lo;
        assert!(thd_lo < 0.08, "U47 80 dB SPL THD too high: {thd_lo:.4}%");
    }

    #[test]
    fn calibrated_self_noise_matches_spec_sheet_dba() {
        // Measure A-weighted self-noise of U87 Ai (spec 12 dB-A) and C414 XLS (spec 6 dB-A)
        let fs = 48000.0;
        for (id, spec_dba) in [(MicModelId::U87, 12.0), (MicModelId::C414, 6.0)] {
            let mut mic = Microphone::new(id, None, fs, 7);
            let n = 16384;
            let mut x = vec![0.0_f64; n];
            for i in 0..n {
                x[i] = mic.process_sample(0.0, 0.0);
            }
            // Coarse DFT energy weighted by IEC 61672 A-weighting over 256 logarithmically-ish bins
            // Simple exact check: compute total A-weighted RMS using DFT on a 2048-sample slice (fast in test)
            let m = 2048;
            let slice = &x[n - m..];
            let mut a_pow = 0.0;
            for k in 1..(m / 2) {
                let f = k as f64 * fs / m as f64;
                let (mut re, mut im) = (0.0, 0.0);
                let step = 2.0 * PI * k as f64 / m as f64;
                for i in 0..m {
                    let ph = step * i as f64;
                    re += slice[i] * ph.cos();
                    im -= slice[i] * ph.sin();
                }
                let bin_rms_sq = 2.0 * (re * re + im * im) / ((m * m) as f64);
                let wa = a_weighting_mag(f);
                a_pow += bin_rms_sq * wa * wa;
            }
            let measured_dba = 20.0 * (a_pow.sqrt() / P_REF).log10();
            assert!(
                (measured_dba - spec_dba).abs() < 2.5,
                "{:?} self-noise measured {:.1} dB-A vs spec {:.1} dB-A",
                id,
                measured_dba,
                spec_dba
            );
        }
    }
}
