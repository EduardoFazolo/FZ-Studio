//! Real studio microphone physical specifications (SI units, cited from published
//! engineering datasheets, patents, and peer-reviewed acoustics papers).
//!
//! Models included:
//!   0: ideal     — Flat reference point capsule (exact match to FZ-Studio's existing studio.js mic)
//!   1: u87       — Neumann U 87 Ai (LDC FET, K87/K67 dual diaphragm, RC de-emphasis, transformer)
//!   2: u47       — Neumann U 47 (LDC Tube, K47/M7 capsule, VF14 triode, BV8 6.5:1 transformer)
//!   3: km184     — Neumann KM 184 (SDC FET cardioid, 16 mm diaphragm, transformerless)
//!   4: c414      — AKG C414 XLS (LDC FET multi-pattern, CK12-heritage, ultra-low 6 dB-A noise)
//!   5: coles4038 — Coles 4038 / BBC PGS (Figure-8 ribbon, 0.6 µm foil, BBC Monograph No. 4 baffle)
//!   6: r121      — Royer R-121 (Figure-8 ribbon, 2.5 µm offset aluminum foil, Neodymium, 135 dB SPL)
//!   7: sm57      — Shure SM57 (Unidyne III moving-coil dynamic, rear labyrinth + 5 kHz front resonator)

use crate::diffraction::{BodyGeometry, PolarPattern};
use crate::electronics::{DeEmphasisSpec, ElectronicsSpec, PreampSpec, TransformerSpec};
use crate::transducer::{CondenserParams, DynamicParams, RibbonParams, TransducerSpec};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum MicModelId {
    Ideal = 0,
    U87 = 1,
    U47 = 2,
    Km184 = 3,
    C414 = 4,
    Coles4038 = 5,
    R121 = 6,
    Sm57 = 7,
}

impl MicModelId {
    pub fn from_u32(v: u32) -> Option<Self> {
        match v {
            0 => Some(Self::Ideal),
            1 => Some(Self::U87),
            2 => Some(Self::U47),
            3 => Some(Self::Km184),
            4 => Some(Self::C414),
            5 => Some(Self::Coles4038),
            6 => Some(Self::R121),
            7 => Some(Self::Sm57),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Ideal => "ideal",
            Self::U87 => "u87",
            Self::U47 => "u47",
            Self::Km184 => "km184",
            Self::C414 => "c414",
            Self::Coles4038 => "coles4038",
            Self::R121 => "r121",
            Self::Sm57 => "sm57",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct MicSpec {
    pub id: MicModelId,
    pub default_pattern: PolarPattern,
    pub body: BodyGeometry,
    pub transducer: TransducerSpec,
    pub electronics: ElectronicsSpec,
}

pub fn mic_spec(id: MicModelId) -> MicSpec {
    match id {
        // ---------------------------------------------------------------------
        // 0. IDEAL REFERENCE — exact match to FZ-Studio's original uncolored mic
        // ---------------------------------------------------------------------
        MicModelId::Ideal => MicSpec {
            id,
            default_pattern: PolarPattern::Cardioid,
            body: BodyGeometry {
                diaphragm_radius: 0.0,
                body_radius: 0.0,
                diffraction_strength: 0.0,
                gradient_path: 0.0,
                grille_f0: 0.0,
                grille_q: 1.0,
                grille_db: 0.0,
                grille2_f0: 0.0,
                grille2_q: 1.0,
                grille2_db: 0.0,
                is_ribbon_baffle: false,
            },
            transducer: TransducerSpec::Ideal,
            electronics: ElectronicsSpec {
                preamp: PreampSpec::Passive,
                deemphasis: DeEmphasisSpec::NONE,
                transformer: TransformerSpec::NONE,
                self_noise_dba: 13.0, // Matches MIC_NOISE_PA = 1.2e-4 Pa (13 dB-A)
                flicker_ratio: 0.0,
                low_cut_hz: 0.0,
            },
        },

        // ---------------------------------------------------------------------
        // 1. NEUMANN U 87 Ai — Large-Diaphragm FET Condenser
        //    Sources:
        //      - Neumann U 87 Ai official datasheet (28 mV/Pa cardioid, 12 dB-A self-noise,
        //        117 dB SPL max for 0.5% THD, K87/K67 34 mm / 27 mm active 6 µm Mylar, 60 V pol)
        //      - M. Schneider (Neumann), AES Paper 8124 (LDC HF off-axis narrowing)
        //      - Boré & Peus (Neumann), "Microphones" (K67 acoustic peak + RC de-emphasis)
        //    Signature sound: Smooth, authoritative upper-mid presence (+2 dB around 4–8 kHz),
        //    gentle roll-off above 15 kHz, controlled proximity, rich transformer-coupled low end.
        // ---------------------------------------------------------------------
        MicModelId::U87 => MicSpec {
            id,
            default_pattern: PolarPattern::Cardioid,
            body: BodyGeometry {
                diaphragm_radius: 0.0135, // 27 mm active vibrating diameter
                body_radius: 0.023,       // 46 mm tapered wire-mesh headbasket / 56 mm body
                diffraction_strength: 0.30, // ~+2.3 dB on-axis diffraction buildup around 3.5 kHz
                gradient_path: 0.018,     // Dual-diaphragm K87 acoustic delay spacing
                grille_f0: 7800.0,        // Tapered double-layer wire-mesh headbasket resonance
                grille_q: 1.8,
                grille_db: 1.2,
                grille2_f0: 0.0,
                grille2_q: 1.0,
                grille2_db: 0.0,
                is_ribbon_baffle: false,
            },
            transducer: TransducerSpec::Condenser(CondenserParams {
                diaphragm_radius: 0.0135,
                diaphragm_thickness: 6.0e-6, // 6 µm gold-sputtered Mylar
                diaphragm_density: 1390.0,   // PET/Mylar
                diaphragm_tension: 3000.0,   // N/m -> coupled resonance ~14.5 kHz (Neumann K87 HF reach)
                air_gap: 22.0e-6,            // 22 µm Neumann K67/K87 spacer -> ~230 pF full / ~75 pF per active side
                backplate_resistance: 0.0,   // Near-flat Butterworth squeeze-film damping
                back_volume: 1.2e-6,         // ~1.2 cm³ internal chamber volume
                backplate_res_f0: 11200.0,   // Famous K67/K87 raw acoustic high-frequency boost (~+7.5 dB)
                backplate_res_q: 0.75,
                backplate_res_db: 7.5,
                polarization_v: 60.0,        // U 87 Ai DC-DC stepped 60 V polarization
                vent_hp_hz: 22.0,            // Subsonic barometric leak
                capacitance_asymmetry: 0.45, // Dual-diaphragm partial cancellation
            }),
            electronics: ElectronicsSpec {
                preamp: PreampSpec::Jfet {
                    v_pinch: 3.0,
                    v_per_pa: 0.028, // 28 mV/Pa spec sensitivity -> ~0.5% THD near 117 dB SPL (14 Pa)
                    feedback: 2.2,   // Feedback loop also carries the RC de-emphasis
                },
                // Classic U 87 RC de-emphasis network compensating the K67 raw HF boost + headbasket buildup
                // (~-5.4 dB shelf above 5.5 kHz -> net +2 to +3 dB @ 7–10 kHz, -3 to -4 dB @ 16 kHz).
                deemphasis: DeEmphasisSpec {
                    f0: 5500.0,
                    q: 0.62,
                    gain_db: -5.4,
                },
                transformer: TransformerSpec {
                    enabled: true,
                    turns_ratio: 9.5, // High-ratio step-down output transformer (BV13 lineage)
                    lf_hp_hz: 24.0,
                    hf_lp_hz: 22500.0,
                    hf_lp_q: 0.72,
                    core_drive: 0.14, // Clean at guitar SPL, subtle iron warmth when pushed >115 dB
                    m_sat: 1.0,
                    ja_a: 0.85,
                    ja_k: 0.18,
                    ja_c: 0.25,
                    ja_alpha: 0.002,
                    flux_corner_hz: 45.0,
                },
                self_noise_dba: 12.0, // Spec: 12 dB-A (cardioid)
                flicker_ratio: 0.18,
                low_cut_hz: 0.0,
            },
        },

        // ---------------------------------------------------------------------
        // 2. NEUMANN U 47 — Vintage Large-Diaphragm Tube Condenser
        //    Sources:
        //      - Neumann U 47 technical docs & schematic (M7/K47 34 mm capsule, 6–8 µm,
        //        VF14 pentode wired as triode, BV8 6.5:1 UI30/25 output transformer,
        //        ~56–60 V polarization, 10 dB-A noise, large 58 mm cylindrical headbasket)
        //    Signature sound: Thick, authoritative low-mids (headbasket + BV8 iron), smooth
        //    forward presence (+2.5–3 dB around 4–7 kHz), gentle silky rolloff above 12 kHz,
        //    warm even-order triode harmonics + BV8 low-end hysteresis.
        // ---------------------------------------------------------------------
        MicModelId::U47 => MicSpec {
            id,
            default_pattern: PolarPattern::Cardioid,
            body: BodyGeometry {
                diaphragm_radius: 0.0135, // 27 mm active M7/K47 diaphragm
                body_radius: 0.029,       // Iconic 58 mm cylindrical brass headbasket!
                diffraction_strength: 0.42, // Stronger on-axis diffraction buildup (~+3 dB around 2.8 kHz)
                gradient_path: 0.019,
                grille_f0: 5200.0, // Large cylindrical wire-mesh headbasket cavity mode
                grille_q: 1.3,
                grille_db: 1.0,
                grille2_f0: 11500.0, // Upper grille mesh absorption/cancellation dip
                grille2_q: 1.6,
                grille2_db: -1.2,
                is_ribbon_baffle: false,
            },
            transducer: TransducerSpec::Condenser(CondenserParams {
                diaphragm_radius: 0.0135,
                diaphragm_thickness: 7.0e-6, // Between 6 µm K47 Mylar & 8 µm vintage M7 PVC
                diaphragm_density: 1395.0,
                diaphragm_tension: 2550.0, // Coupled resonance ~13.2 kHz, rich vintage mids
                air_gap: 30.0e-6,
                backplate_resistance: 0.0,
                back_volume: 1.5e-6,
                backplate_res_f0: 7500.0,    // K47/M7 is much flatter raw than K67 (+2.2 dB only)
                backplate_res_q: 1.0,
                backplate_res_db: 2.2,
                polarization_v: 58.0,        // ~56–60 V PSU polarization
                vent_hp_hz: 26.0,
                capacitance_asymmetry: 0.60, // Cardioid grounds rear diaphragm -> asymmetric C(t)
            }),
            electronics: ElectronicsSpec {
                // VF14M pentode strapped as triode (B+ ≈ 105 V, R_p ≈ 100 kΩ, V_g0 ≈ -1.1 V, μ ≈ 18)
                preamp: PreampSpec::TubeTriode {
                    mu: 18.5,
                    ex: 1.4,
                    kg1: 1800.0,
                    kp: 110.0,
                    kvb: 280.0,
                    v_bb: 105.0,
                    r_plate: 100_000.0,
                    v_g0: -1.1,
                    v_per_pa: 0.025, // ~25 mV/Pa at grid -> musical 2nd harmonic rising cleanly past 110 dB SPL
                },
                deemphasis: DeEmphasisSpec::NONE, // K47/M7 needs no K67 de-emphasis
                transformer: TransformerSpec {
                    enabled: true,
                    turns_ratio: 6.5, // Classic BV8 6.5:1 UI30/25 dual-bobbin transformer
                    lf_hp_hz: 28.0,
                    hf_lp_hz: 16500.0, // Vintage winding capacitance gives silky top rolloff
                    hf_lp_q: 0.78,
                    core_drive: 0.34, // Noticeably richer magnetic hysteresis than U87 at high SPL
                    m_sat: 1.0,
                    ja_a: 0.75,
                    ja_k: 0.24,
                    ja_c: 0.22,
                    ja_alpha: 0.003,
                    flux_corner_hz: 50.0,
                },
                self_noise_dba: 10.0, // Spec: ~10 dB-A (vintage well-maintained VF14)
                flicker_ratio: 0.30,  // Tube 1/f flicker noise character
                low_cut_hz: 0.0,
            },
        },

        // ---------------------------------------------------------------------
        // 3. NEUMANN KM 184 — Small-Diaphragm Cardioid Condenser
        //    Sources:
        //      - Neumann KM 184 datasheet (15 mV/Pa, 13 dB-A self-noise, 138 dB SPL max @ 0.5% THD,
        //        22 mm body diameter, ~16 mm active diaphragm, transformerless FET stage,
        //        famous gentle +2.5 dB shelf lift at 9–12 kHz, ultra-consistent off-axis polar)
        // ---------------------------------------------------------------------
        MicModelId::Km184 => MicSpec {
            id,
            default_pattern: PolarPattern::Cardioid,
            body: BodyGeometry {
                diaphragm_radius: 0.008, // 16 mm active diaphragm -> super wide HF off-axis!
                body_radius: 0.011,      // 22 mm pencil cylinder
                diffraction_strength: 0.28, // On-axis pressure buildup shifts up to ~7.5 kHz (+2.1 dB!)
                gradient_path: 0.010,    // Short cardioid acoustic delay -> clean polar up to 12 kHz
                grille_f0: 0.0,          // Open front screen, negligible cavity coloration
                grille_q: 1.0,
                grille_db: 0.0,
                grille2_f0: 0.0,
                grille2_q: 1.0,
                grille2_db: 0.0,
                is_ribbon_baffle: false,
            },
            transducer: TransducerSpec::Condenser(CondenserParams {
                diaphragm_radius: 0.008,
                diaphragm_thickness: 5.0e-6, // Lightweight 5 µm diaphragm -> ultra-fast transients
                diaphragm_density: 1390.0,
                diaphragm_tension: 2600.0,   // High tension -> membrane resonance ~18–20 kHz!
                air_gap: 24.0e-6,
                backplate_resistance: 0.0,
                back_volume: 0.35e-6,
                backplate_res_f0: 10500.0,   // KM 184's subtle +1.0 dB air lift above KM 84
                backplate_res_q: 0.85,
                backplate_res_db: 1.0,
                polarization_v: 48.0,
                vent_hp_hz: 18.0,
                capacitance_asymmetry: 0.35,
            }),
            electronics: ElectronicsSpec {
                preamp: PreampSpec::Jfet {
                    v_pinch: 3.5,
                    v_per_pa: 0.015, // 15 mV/Pa -> huge 138 dB SPL headroom!
                    feedback: 4.0,   // Clean transformerless impedance converter
                },
                deemphasis: DeEmphasisSpec::NONE,
                transformer: TransformerSpec::NONE, // Transformerless KM 100 output stage
                self_noise_dba: 13.0,               // Spec: 13 dB-A
                flicker_ratio: 0.12,
                low_cut_hz: 0.0,
            },
        },

        // ---------------------------------------------------------------------
        // 4. AKG C414 XLS — Multi-Pattern Large-Diaphragm FET Condenser
        //    Sources:
        //      - AKG C414 XLS official datasheet (23 mV/Pa, 6 dB-A self-noise, 140 dB SPL max,
        //        edge-terminated 1" CK12-heritage capsule, flattest LDC curve ±1.5 dB 20–20k,
        //        subtle air presence around 10–14 kHz, transformerless FET stage)
        //      - DirPat SOFA Database (IEM Graz) — AKG C414 measured in 4 polar patterns!
        // ---------------------------------------------------------------------
        MicModelId::C414 => MicSpec {
            id,
            default_pattern: PolarPattern::Cardioid,
            body: BodyGeometry {
                diaphragm_radius: 0.0127, // 1" (25.4 mm) edge-terminated diaphragm
                body_radius: 0.021,       // Compact rectangular mesh basket (50 × 38 mm)
                diffraction_strength: 0.18, // Flat, airy top end (+1.4 dB above 5 kHz)
                gradient_path: 0.016,
                grille_f0: 12000.0,       // Subtle C414 top-end sparkle
                grille_q: 1.2,
                grille_db: 1.1,
                grille2_f0: 0.0,
                grille2_q: 1.0,
                grille2_db: 0.0,
                is_ribbon_baffle: false,
            },
            transducer: TransducerSpec::Condenser(CondenserParams {
                diaphragm_radius: 0.0127,
                diaphragm_thickness: 6.0e-6,
                diaphragm_density: 1390.0,
                diaphragm_tension: 2550.0, // Extended HF response to ~15–16 kHz
                air_gap: 26.0e-6,
                backplate_resistance: 0.0,
                back_volume: 1.1e-6,
                backplate_res_f0: 0.0,     // Edge-terminated CK12-style backplate is naturally flat
                backplate_res_q: 1.0,
                backplate_res_db: 0.0,
                polarization_v: 48.0,
                vent_hp_hz: 16.0,
                capacitance_asymmetry: 0.25,
            }),
            electronics: ElectronicsSpec {
                preamp: PreampSpec::Jfet {
                    v_pinch: 3.8,
                    v_per_pa: 0.023, // 23 mV/Pa, ultra-clean 140 dB SPL headroom
                    feedback: 5.0,
                },
                deemphasis: DeEmphasisSpec::NONE,
                transformer: TransformerSpec::NONE,
                self_noise_dba: 6.0, // Spec: 6 dB-A (one of the quietest studio mics ever made!)
                flicker_ratio: 0.10,
                low_cut_hz: 0.0,
            },
        },

        // ---------------------------------------------------------------------
        // 5. COLES 4038 (BBC PGS) — Classic British Figure-8 Ribbon
        //    Sources:
        //      - D. E. L. Shorter & H. D. Harwood, BBC Monograph No. 4 (Dec 1955)
        //      - Coles 4038 datasheet: 0.6 µm corrugated aluminum ribbon, 30 Hz–15 kHz flat
        //        then smooth high-frequency rolloff, pure figure-8, toroidal step-up transformer.
        //    Signature sound: Deep, effortless lows, silky smooth mids, dark/sweet top end
        //    rolling off gracefully above 12–14 kHz, intense proximity effect, 90° null.
        // ---------------------------------------------------------------------
        MicModelId::Coles4038 => MicSpec {
            id,
            default_pattern: PolarPattern::Figure8,
            body: BodyGeometry {
                diaphragm_radius: 0.005, // Narrow ribbon aperture
                body_radius: 0.032,      // Iconic "waffle-iron" perforated baffle housing
                diffraction_strength: 0.0,
                // BBC Monograph No. 4: perforated baffles keep effective acoustic path Δd ≈ 10.5 mm
                // so the sinc(k Δd / 2) -3 dB corner reaches ~14.5 kHz before rolling off cleanly.
                gradient_path: 0.0105,
                grille_f0: 2800.0, // Subtle perforated baffle diffraction warmth
                grille_q: 0.85,
                grille_db: 0.8,
                grille2_f0: 0.0,
                grille2_q: 1.0,
                grille2_db: 0.0,
                is_ribbon_baffle: true,
            },
            transducer: TransducerSpec::Ribbon(RibbonParams {
                length: 0.0254,     // 1 inch ribbon (BBC PGS)
                width: 0.0048,
                thickness: 0.6e-6,  // 0.6 µm beaten aluminum foil!
                resonance_hz: 22.0, // Sub-30 Hz mechanical resonance
                resonance_q: 0.85,  // Damped by Monel gauze + transformer load
                flux_density_t: 0.65, // Ticonal magnet
                gauze_lp_hz: 19500.0, // Monel gauze + ribbon air-load upper damping
                gauze_lp_q: 0.65,
                cavity_f0: 0.0,
                cavity_q: 1.0,
                cavity_db: 0.0,
                max_linear_pa: 35.0, // ~125 dB SPL before corrugation stiffening
            }),
            electronics: ElectronicsSpec {
                preamp: PreampSpec::Passive,
                deemphasis: DeEmphasisSpec::NONE,
                transformer: TransformerSpec {
                    enabled: true,
                    turns_ratio: 0.028, // ~1:36 step-up toroidal transformer (0.2 Ω -> 300 Ω)
                    lf_hp_hz: 20.0,
                    hf_lp_hz: 21000.0,
                    hf_lp_q: 0.70,
                    core_drive: 0.28, // Classic toroidal iron saturation on hot low-end transients
                    m_sat: 1.0,
                    ja_a: 0.8,
                    ja_k: 0.20,
                    ja_c: 0.25,
                    ja_alpha: 0.0025,
                    flux_corner_hz: 40.0,
                },
                self_noise_dba: 16.5, // Passive ribbon + quiet studio preamp EIN
                flicker_ratio: 0.05,
                low_cut_hz: 0.0,
            },
        },

        // ---------------------------------------------------------------------
        // 6. ROYER R-121 — Modern Figure-8 Studio Ribbon
        //    Sources:
        //      - Royer R-121 datasheet: 2.5 µm pure aluminum offset ribbon, Neodymium magnets,
        //        30 Hz–15 kHz ±3 dB, 135 dB SPL @ 20 Hz, custom toroidal step-up transformer.
        //    Signature sound: Fuller, punchier, slightly brighter than a Coles 4038 with higher
        //    headroom and a smooth presence plateau around 2–5 kHz before rolling off above 14 kHz.
        // ---------------------------------------------------------------------
        MicModelId::R121 => MicSpec {
            id,
            default_pattern: PolarPattern::Figure8,
            body: BodyGeometry {
                diaphragm_radius: 0.005,
                body_radius: 0.0125, // Slim 25 mm cylindrical body!
                diffraction_strength: 0.0,
                gradient_path: 0.0092, // Slim body path Δd ≈ 9.2 mm -> -3 dB @ ~16.5 kHz (Royer 30–15k ±3 dB)
                grille_f0: 3200.0,
                grille_q: 0.9,
                grille_db: 1.2,
                grille2_f0: 0.0,
                grille2_q: 1.0,
                grille2_db: 0.0,
                is_ribbon_baffle: true,
            },
            transducer: TransducerSpec::Ribbon(RibbonParams {
                length: 0.045,      // 1.75" offset ribbon
                width: 0.0045,
                thickness: 2.5e-6,  // 2.5 µm pure aluminum
                resonance_hz: 28.0, // Spec: ~30 Hz fundamental
                resonance_q: 0.80,
                flux_density_t: 1.05, // High-flux Neodymium magnet
                gauze_lp_hz: 21000.0,
                gauze_lp_q: 0.68,
                cavity_f0: 0.0,
                cavity_q: 1.0,
                cavity_db: 0.0,
                max_linear_pa: 112.0, // Spec: 135 dB SPL headroom (112 Pa!)
            }),
            electronics: ElectronicsSpec {
                preamp: PreampSpec::Passive,
                deemphasis: DeEmphasisSpec::NONE,
                transformer: TransformerSpec {
                    enabled: true,
                    turns_ratio: 0.025, // ~1:40 custom toroidal step-up
                    lf_hp_hz: 24.0,
                    hf_lp_hz: 22000.0,
                    hf_lp_q: 0.70,
                    core_drive: 0.16, // Higher headroom toroidal core
                    m_sat: 1.0,
                    ja_a: 0.90,
                    ja_k: 0.16,
                    ja_c: 0.28,
                    ja_alpha: 0.002,
                    flux_corner_hz: 38.0,
                },
                self_noise_dba: 15.5,
                flicker_ratio: 0.05,
                low_cut_hz: 0.0,
            },
        },

        // ---------------------------------------------------------------------
        // 7. SHURE SM57 (Unidyne III) — Cardioid Moving-Coil Dynamic
        //    Sources:
        //      - Shure SM57 official datasheet (40 Hz–15 kHz, +4 to +6 dB presence peak
        //        between 3.5–7.5 kHz, steep bass rolloff below 150 Hz in far field, tight cardioid)
        //      - E. Seeler (Shure), US Patent 3115551A (Unidyne III pneumatic shock mount & labyrinth)
        //    Signature sound: Tight low end, woody/focused midrange, unmistakable +5 dB presence
        //    peak around 5–6.5 kHz, slower moving-coil transient rounding, rugged output transformer.
        // ---------------------------------------------------------------------
        MicModelId::Sm57 => MicSpec {
            id,
            default_pattern: PolarPattern::Cardioid,
            body: BodyGeometry {
                diaphragm_radius: 0.011, // ~22 mm Mylar dome + voice coil
                body_radius: 0.016,      // 32 mm end-fire grille cap
                diffraction_strength: 0.22,
                gradient_path: 0.014,    // Unidyne III rear phase-shift entry ports
                grille_f0: 2600.0,       // End-fire plastic cap + grille cavity lift
                grille_q: 1.1,
                grille_db: 1.2,
                grille2_f0: 0.0,
                grille2_q: 1.0,
                grille2_db: 0.0,
                is_ribbon_baffle: false,
            },
            transducer: TransducerSpec::Dynamic(DynamicParams {
                moving_mass: 1.3e-4,      // ~0.13 g diaphragm + copper voice coil
                diaphragm_radius: 0.011,
                resonance_hz: 210.0,      // Damped fundamental mechanical resonance
                resonance_q: 0.72,
                rear_hp_hz: 85.0,         // Far-field low-end rolloff (proximity restores bass up close!)
                rear_hp_q: 0.65,
                front_res_f0: 5600.0,     // Signature Unidyne III front resonator presence peak!
                front_res_q: 1.35,
                front_res_db: 4.8,
                breakup_f0: 8800.0,
                breakup_q: 2.0,
                breakup_db: 1.2,
                coil_lp_hz: 13500.0,      // Moving-coil mass + voice-coil inductance L_vc rolloff
                coil_lp_q: 0.78,
                bl: 2.1,
                r_vc: 28.0,
                max_linear_pa: 350.0,     // ~145 dB SPL (practically unclippable)
            }),
            electronics: ElectronicsSpec {
                preamp: PreampSpec::Passive,
                deemphasis: DeEmphasisSpec::NONE,
                transformer: TransformerSpec {
                    enabled: true,
                    turns_ratio: 0.25, // ~1:4 Shure A2WS-era internal impedance transformer
                    lf_hp_hz: 45.0,
                    hf_lp_hz: 16000.0,
                    hf_lp_q: 0.74,
                    core_drive: 0.12,
                    m_sat: 1.0,
                    ja_a: 0.90,
                    ja_k: 0.22,
                    ja_c: 0.20,
                    ja_alpha: 0.002,
                    flux_corner_hz: 60.0,
                },
                self_noise_dba: 18.0, // Moving-coil + typical preamp EIN
                flicker_ratio: 0.02,
                low_cut_hz: 0.0,
            },
        },
    }
}
