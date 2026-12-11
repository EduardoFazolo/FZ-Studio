# The physics microphones

First-principles electro-mechano-acoustic models of classic studio microphones, implemented in Rust
(`rust/src/`) and compiled to WebAssembly (`mics.wasm`) so the same physics runs in `fz render` and
in browser tools.

No impulse responses or recordings of real microphones are used. Every curve, off-axis darkening,
transient response, nonlinear harmonic, and noise floor comes from physical dimensions, lumped
acoustic-mechanical-electrical equations, and published circuit topologies.

## Models

| ID | Microphone | Transducer | Key physics modeled |
|---|---|---|---|
| `ideal` | Reference point capsule | Ideal | Flat 0 dB baseline matching FZ-Studio's original `studio.js` mic |
| `u87` | Neumann U 87 Ai | LDC FET condenser | 27 mm 6 µm K87 dual diaphragm, 60 V pol, K67 backplate boost + RC de-emphasis, JFET, transformer |
| `u47` | Neumann U 47 | LDC tube condenser | 27 mm K47/M7, 58 mm cylindrical headbasket, Koren VF14 triode, 6.5:1 BV8 Jiles-Atherton transformer |
| `km184` | Neumann KM 184 | SDC FET condenser | 16 mm 5 µm diaphragm, wide HF off-axis directivity, transformerless FET stage |
| `c414` | AKG C414 XLS | LDC FET condenser | 1" edge-terminated CK12-heritage capsule, flattest LDC curve, 6 dB-A self-noise |
| `coles4038` | Coles 4038 (BBC PGS) | Figure-8 ribbon | 0.6 µm corrugated Al foil, BBC Monograph No. 4 perforated baffle + Monel gauze, toroidal step-up |
| `r121` | Royer R-121 | Figure-8 ribbon | 2.5 µm offset Al ribbon, Neodymium magnet, 135 dB SPL headroom, toroidal step-up |
| `sm57` | Shure SM57 | Moving-coil dynamic | Unidyne III rear labyrinth + 5.6 kHz front Helmholtz resonator, moving-coil mass/L_vc, transformer |

## What is modeled

1. **External diffraction & frequency-dependent directivity (`rust/src/diffraction.rs`):**
   - Rigid-body on-axis pressure buildup ($ka \approx 1\text{–}2$) and rear acoustic shadowing (Ballantine 1928; Beranek & Mellow 2012).
   - Finite circular-aperture spatial averaging $2 J_1(k r_d \sin\psi) / (k r_d \sin\psi)$ causing large diaphragms (27 mm) to narrow much more off-axis at 8 kHz than small diaphragms (16 mm) (Schneider, AES 8124).
   - Ribbon baffle front-to-back path length $\text{sinc}(k \Delta d / 2)$ (Olson 1931; Shorter & Harwood, BBC Monograph No. 4).
   - Headbasket wire-mesh cavity resonances.
   - Room reflections in `instruments/physics/guitar/src/studio.js` query `mic_directivity(model, bandFreq, cosPsi, pattern)` per image source and per octave band.
2. **Electro-mechano-acoustic transducer (`rust/src/transducer.rs`):**
   - Condenser: diaphragm mass/tension + radiation air mass + air-gap/back-cavity compliance + Škvor (1967) squeeze-film viscous resistance + backplate perforation resonance + electrostatic $C(t) = C_0 / (1 - x/d_0)$ capacitance modulation (Zuckerwar 1978; Honzík & Novák JASA 2025; Bogason/Werner/Bernardini DAFx-18).
   - Ribbon: mass-controlled corrugated foil driven by pressure gradient (2nd-order mechanical resonance at 22–28 Hz) + gauze damping + soft corrugation excursion limit.
   - Dynamic: Unidyne III moving-coil resonance + rear pneumatic HP + front Helmholtz presence cavity + voice-coil inductance rolloff (Bauer 1941; Seeler US3115551A).
3. **Electronics, magnetic hysteresis & self-noise (`rust/src/electronics.rs`):**
   - RC de-emphasis (U 87 Ai K67 compensation).
   - Square-law JFET impedance converter and Newton-Raphson Koren (1996) / Yeh (2011) triode stage (U 47 VF14).
   - Jiles-Atherton ferromagnetic core hysteresis with Faraday flux integration ($\Phi \propto V/\omega$, so low frequencies saturate first — Paiva/Pakarinen/Välimäki 2011; Giampiccolo/Bernardini JAES 2021).
   - White + $1/f$ flicker self-noise calibrated to published IEC 61672 A-weighted equivalent input noise.

## Using on a physics guitar track, in `fz lab`, or as an effect

Physical microphones are opt-in per guitar track (default guitar tracks stay unchanged):

```js
guitar: {
  instrument: 'guitar',
  mic: 'u47', // or per-mic array: mics: ['u47', 'km184', 'coles4038', 'coles4038']
  notes: () => [/* ... */],
}
```

- **Live in `fz lab`:** each microphone strip on the 3D studio desk has a model selector running `mics.wasm` live on the AudioWorklet thread and in the room IR worker.
- **On sampled / synth tracks (`effects/microphone.js`):**

```js
import { microphone } from '../effects/index.js';
export const mix = {
  effects: { cellos: [microphone({ model: 'u47', distance: 0.4, angle: 15, spl: 112 })] },
};
```

## Validation

Run both native Rust tests and the 15-check WASM scientific validation suite (including direct comparison of the AKG C414 model against the CC0 **DirPat** anechoic 3D SOFA measurements from IEM Graz in `data/dirpat_akg_c414.json`):

```sh
cd instruments/physics/microphones/rust && cargo test
node bin/fz.mjs validate mics
```

## Where it is still simplified

- Diaphragm mechanics use the fundamental lumped mode rather than a full 2D FEM/modal plate with individual backplate holes (cf. Šimonová, Honzík et al., JASA 2026).
- Headbasket wire-mesh diffraction is approximated by smoothed rigid-obstacle buildup + dominant cavity modes rather than a full 3D BEM acoustic scattering mesh (cf. Grinnip, AES).
- No listening comparison against physical Neumann/AKG/Coles/Royer/Shure hardware has been performed yet.
