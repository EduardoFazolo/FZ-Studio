"""Soundboard + air cavity modes of a classical guitar, computed from geometry and wood constants.

Orthotropic Kirchhoff plate (spruce, constants from Becache/Chaigne/Derveaux/Joly 2005, table 7.1),
clamped at the ribs, free at the soundhole, with fan bracing, harmonic bars, bridge and fingerboard
as local stiffness + mass. The plate modes are then coupled to the Helmholtz air piston through the
cavity pressure (Christensen & Vistisen 1980) and the coupled eigenproblem is solved.

Output: data/body.json  (everything the audio engine needs; no measured audio, no fitted spectra)
"""

import os, json, sys, numpy as np, scipy.sparse as sp, scipy.sparse.linalg as spla, scipy.linalg as la
from scipy.interpolate import PchipInterpolator

d = 0.005  # grid step (m)
H_TOP = float(sys.argv[1]) if len(sys.argv) > 1 else 0.0028
RHO_TOP = 400.0
CLOSE_T = float(os.environ.get("CLOSE_T", 0.006))
PATCH_T = float(os.environ.get("PATCH_T", 0.001))
BRIDGE_T = float(os.environ.get("BRIDGE_T", 0.0035))
BRIDGE_RHO = float(os.environ.get("BRIDGE_RHO", 850.0))
FAN_T = float(sys.argv[3]) if len(sys.argv) > 3 else 0.005
# thickness-normalised rigidities (Pa), Chaigne-Lambourg convention: x = along grain
# Voicing: a luthier picks stiff wood and sizes the box so the two big resonances fall BETWEEN notes
# (here 102 Hz and 180 Hz). STIFF scales the paper's constants to a stiff grade of spruce
# (E_L 11.7 GPa, E_R 1.04 GPa: inside the published range for tonewood).
import os

STIFF = float(os.environ.get("STIFF", 1.15))
D1, D2, D3, D4 = (v * STIFF for v in (850e6, 50e6, 75e6, 200e6))
E_L, E_R = 12 * D1, 12 * D3  # ~10.2 GPa, 0.9 GPa (incl. Poisson factor)
RHO_AIR, C_AIR = 1.21, 344.0
V_CAV = float(os.environ.get("VCAV", 0.0141))  # m3 (classical guitars: 12-15 l)
R_HOLE = float(os.environ.get("RHOLE", 0.040))
X_HOLE = 0.152
X_SADDLE = 0.325  # 12th fret sits at the body join, scale 0.65
LB = 0.485

ox = np.array([0, 0.006, 0.02, 0.05, 0.09, 0.14, 0.19, 0.25, 0.31, 0.365, 0.42, 0.455, 0.475, 0.482, LB])
ow = np.array(
    [0, 0.075, 0.112, 0.132, 0.140, 0.134, 0.120, 0.136, 0.168, 0.185, 0.172, 0.140, 0.095, 0.06, 0]
)
half = PchipInterpolator(ox, ow)

xs = np.arange(-2, int(round(LB / d)) + 3) * d
ys = np.arange(-int(round(0.19 / d)) - 2, int(round(0.19 / d)) + 3) * d
X, Y = np.meshgrid(xs, ys, indexing="ij")
nx, ny = X.shape
inside = (X > 0) & (X < LB) & (np.abs(Y) < half(np.clip(X, 0, LB)) - 1e-9)
hole = (X - X_HOLE) ** 2 + Y**2 < R_HOLE**2
dof = inside & ~hole

# ---- local rigidity (N m) and mass per area -------------------------------
Dx = np.full(X.shape, D1 * H_TOP**3)
Dy = np.full(X.shape, D3 * H_TOP**3)
Dnu = np.full(X.shape, D2 * H_TOP**3)
Dtw = np.full(X.shape, D4 * H_TOP**3)
mass = np.full(X.shape, RHO_TOP * H_TOP)

# luthiers thin the top toward its edge so it hinges there and moves more like a piston (more air pushed per mm)
TAPER = float(os.environ.get("TAPER", 0.0))
TAPER_W = float(os.environ.get("TAPER_W", 0.05))
if TAPER > 0:
    from scipy.ndimage import distance_transform_edt

    dist = distance_transform_edt(inside) * d
    rel = 1 - TAPER * np.clip(1 - dist / TAPER_W, 0, 1) ** 2  # thickness relative to the centre
    Dx *= rel**3
    Dy *= rel**3
    Dnu *= rel**3
    Dtw *= rel**3
    mass *= np.where(inside, rel, 1)


def composite(E_plate, E_rib, b, t):
    """bending rigidity per width (N m) of a plate strip of width d carrying a rib b x t."""
    A1, A2 = d * H_TOP * E_plate, b * t * E_rib
    z1, z2 = 0.0, -(H_TOP / 2 + t / 2)
    zn = (A1 * z1 + A2 * z2) / (A1 + A2)
    EI = E_plate * d * H_TOP**3 / 12 + A1 * (z1 - zn) ** 2 + E_rib * b * t**3 / 12 + A2 * (z2 - zn) ** 2
    return EI / d


def add_bar_y(x0, b, t, E=11e9, rho=420.0, ymax=None):  # transverse bar (runs along y)
    i = int(np.argmin(np.abs(xs - x0)))
    sel = inside[i] if ymax is None else (inside[i] & (np.abs(ys) <= ymax))
    Dy[i, sel] = composite(E_R, E, b, t)
    mass[i, sel] += rho * b * t / d


def add_strut_x(yfun, x0, x1, b, t, E=11e9, rho=420.0):  # fan strut (runs ~along x)
    for i, x in enumerate(xs):
        if x0 <= x <= x1:
            j = int(np.argmin(np.abs(ys - yfun(x))))
            if inside[i, j]:
                Dx[i, j] = composite(E_L, E, b, t)
                mass[i, j] += rho * b * t / d


add_bar_y(0.095, 0.008, 0.015)  # upper harmonic bar
add_bar_y(0.210, 0.008, 0.015)  # lower harmonic bar
for kf in range(-3, 4):  # 7 fan struts (Torres pattern)
    add_strut_x(lambda x, kf=kf: kf * (0.020 + 0.022 * (x - 0.225) / 0.23), 0.228, 0.452, 0.006, FAN_T)
add_bar_y(
    0.452, 0.005, CLOSE_T, ymax=0.12
)  # closing bars at the tail (the V of a Torres top, taken as one cross bar)
# bridge patch: thin cross-grain plate glued under the bridge
for i, x in enumerate(xs):
    if 0.295 <= x <= 0.355 and PATCH_T > 0:
        sel = inside[i] & (np.abs(ys) <= 0.12)
        Dy[i, sel] = composite(E_R, 11e9, d, PATCH_T)
        mass[i, sel] += 420.0 * PATCH_T
# bridge: rosewood 180 x 28 mm, grain across the top. Effective height 3.5 mm (15 g): with 6 mm the bridge moved 6 dB
# too little above 1 kHz against Woodhouse's measured guitar, and the sound came out muted
for i, x in enumerate(xs):
    if 0.311 <= x <= 0.339:
        sel = inside[i] & (np.abs(ys) <= 0.09)
        Dy[i, sel] = composite(E_R, 14e9, d, BRIDGE_T)
        Dx[i, sel] = composite(E_L, 1.2e9, d, BRIDGE_T)
        mass[i, sel] += BRIDGE_RHO * BRIDGE_T
# fingerboard end glued on the top (ebony, 6 mm) + neck block under it
fb = inside & (X < X_HOLE - R_HOLE) & (np.abs(Y) < 0.031)
Dx[fb] = composite(E_L, 17e9, d, 0.012)
Dy[fb] = composite(E_R, 2e9, d, 0.012)
mass[fb] += 1100.0 * 0.006

# ---- stiffness matrix from discrete curvature energy ------------------------
idx = -np.ones(X.shape, int)
idx[dof] = np.arange(dof.sum())
n = int(dof.sum())


def stencil(offsets, coefs, shape_valid):
    rows, cols, vals, valid_pts = [], [], [], []
    r = 0
    I, J = np.nonzero(shape_valid)
    for i, j in zip(I, J):
        pts = [(i + a, j + b) for a, b in offsets]
        if any(hole[p] for p in pts):
            continue
        ids = [idx[p] for p in pts]
        if all(k < 0 for k in ids):
            continue
        for k, c in zip(ids, coefs):
            if k >= 0:
                rows.append(r)
                cols.append(k)
                vals.append(c / d**2)
        valid_pts.append((i, j))
        r += 1
    return sp.csr_matrix((vals, (rows, cols)), shape=(r, n)), valid_pts


core = np.zeros(X.shape, bool)
core[1:-1, 1:-1] = True
# xx and yy share rows so the Poisson cross term is co-located
rows_xx, rows_yy, w1, w3, w2 = [], [], [], [], []
I, J = np.nonzero(core)
rx, cx, vx, ry, cy, vy = [], [], [], [], [], []
r = 0
for i, j in zip(I, J):
    px = [(i - 1, j), (i, j), (i + 1, j)]
    py = [(i, j - 1), (i, j), (i, j + 1)]
    okx = not any(hole[p] for p in px)
    oky = not any(hole[p] for p in py)
    if not (okx or oky):
        continue
    if all(idx[p] < 0 for p in px + py):
        continue
    if okx:
        for p, c in zip(px, (1, -2, 1)):
            if idx[p] >= 0:
                rx.append(r)
                cx.append(idx[p])
                vx.append(c / d**2)
    if oky:
        for p, c in zip(py, (1, -2, 1)):
            if idx[p] >= 0:
                ry.append(r)
                cy.append(idx[p])
                vy.append(c / d**2)
    w1.append(Dx[i, j] if okx else 0)
    w3.append(Dy[i, j] if oky else 0)
    w2.append(Dnu[i, j] if (okx and oky) else 0)
    r += 1
Bxx = sp.csr_matrix((vx, (rx, cx)), shape=(r, n))
Byy = sp.csr_matrix((vy, (ry, cy)), shape=(r, n))
W1, W3, W2 = (sp.diags(np.array(w) * d * d) for w in (w1, w3, w2))
cell = np.zeros(X.shape, bool)
cell[:-1, :-1] = True
Bxy, pts = stencil([(0, 0), (1, 0), (0, 1), (1, 1)], (1, -1, -1, 1), cell)
W4 = sp.diags(
    np.array([0.25 * (Dtw[i, j] + Dtw[i + 1, j] + Dtw[i, j + 1] + Dtw[i + 1, j + 1]) for i, j in pts]) * d * d
)
K = Bxx.T @ W1 @ Bxx + Byy.T @ W3 @ Byy + 0.5 * (Bxx.T @ W2 @ Byy + Byy.T @ W2 @ Bxx) + Bxy.T @ W4 @ Bxy
K = (K + K.T) * 0.5
M = sp.diags(mass[dof] * d * d)

NP = 215
vals, vecs = spla.eigsh(K.tocsc(), k=NP, M=M.tocsc(), sigma=0, which="LM")
o = np.argsort(vals)
vals = vals[o]
vecs = vecs[:, o]
f_plate = np.sqrt(np.maximum(vals, 0)) / 2 / np.pi
print(
    "top plate alone (clamped, no air), Hz:",
    np.round(f_plate[:8], 1),
    " [Jansson measured: 185 285 460 510 645]",
)
print("plate mass %.1f g, area %.4f m2, dofs %d" % (1e3 * (mass[dof] * d * d).sum(), dof.sum() * d * d, n))

# ---- the air inside: the "breathing" (Helmholtz) motion plus the box's own resonances ----------
# The box is shallow, so up to ~1.8 kHz its air resonances are flat patterns across the body (Jansson measured them
# on a real guitar at about 370, 540, 760, 980 Hz). Each one pushes on the top, is pushed by it, and breathes through
# the soundhole. Coordinates: plate modes q, the hole's air plug x_h, and one extra air coordinate per box resonance.
S_h = np.pi * R_HOLE**2
L_eff = 1.7 * R_HOLE
m_h = RHO_AIR * S_h * L_eff
NC = int(os.environ.get("AIR_MODES", 14))
ain = -np.ones(X.shape, int)
ain[inside] = np.arange(inside.sum())
na = int(inside.sum())
ri, ci, vi = [], [], []
for i, j in zip(*np.nonzero(inside)):
    for a_, b_ in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
        if inside[a_, b_]:
            ri += [ain[i, j], ain[i, j]]
            ci += [ain[i, j], ain[a_, b_]]
            vi += [1 / d**2, -1 / d**2]  # rigid walls
Lap = sp.csr_matrix((vi, (ri, ci)), shape=(na, na))
lam, psi = spla.eigsh(Lap.tocsc(), k=NC + 1, sigma=-1.0, which="LM")
o2 = np.argsort(lam)
lam = lam[o2][1:]
psi = psi[:, o2][:, 1:]
psi /= np.sqrt((psi**2).mean(0))  # mean square 1 over the box
f_air = C_AIR * np.sqrt(np.maximum(lam, 0)) / 2 / np.pi
print(
    "air resonances of the box alone, Hz:",
    np.round(f_air[:8], 0),
    " [Jansson measured: 370 540 760 980 1000]",
)
psi_dof = psi[ain[dof]]  # at the plate's nodes
psi_hole = psi[ain[hole & inside]].mean(0)  # at the soundhole
Sm = vecs.T @ (np.ones(n) * d * d)  # volume displaced by each plate mode
Cn = (vecs.T @ psi_dof) * d * d  # plate mode x box resonance
kq = RHO_AIR * C_AIR**2 / V_CAV
NT = NP + 1 + NC
Kc = np.zeros((NT, NT))
Kc[np.arange(NP), np.arange(NP)] = vals
g0 = np.zeros(NT)
g0[:NP] = Sm
g0[NP] = S_h
Kc += kq * np.outer(g0, g0)
for k_ in range(NC):
    gk = np.zeros(NT)
    gk[:NP] = Cn[:, k_]
    gk[NP] = S_h * psi_hole[k_]
    gk[NP + 1 + k_] = 1.0
    Kc += kq * np.outer(gk, gk)
Mc = np.diag(np.concatenate([np.ones(NP), [m_h], kq / (2 * np.pi * f_air) ** 2]))
cv, cz = la.eigh(Kc, Mc)
fc = np.sqrt(np.maximum(cv, 0)) / 2 / np.pi
print("rigid-wall Helmholtz %.1f Hz" % (C_AIR / 2 / np.pi * np.sqrt(S_h / (V_CAV * L_eff))))
print(
    "coupled body modes, Hz:", np.round(fc[:10], 1), " [classical guitars: 90-105, 170-220, then ~280, ~430]"
)

FMAX = float(os.environ.get("FMAX", 7000.0))
keep = np.nonzero(fc < FMAX)[0][:188]
shapes = vecs @ cz[:NP, keep]  # plate displacement per unit modal coordinate (mass-normalised)
piston = cz[NP, keep]
air_frac = (np.diag(Mc)[NP + 1 :, None] * cz[NP + 1 :, keep] ** 2).sum(
    0
)  # share of each mode's energy in the box air

# ---- damping: wood loss + soundhole loss + monopole radiation loss ----------
ETA_WOOD, ETA_HOLE, ETA_AIR = float(os.environ.get("ETA_WOOD", 0.020)), 0.034, 0.03
Q = []
for a, k in enumerate(keep):
    e_air = m_h * piston[a] ** 2  # kinetic energy fraction of the air piston
    S_net = float(np.sum(shapes[:, a]) * d * d + S_h * piston[a])
    w = 2 * np.pi * fc[k]
    rad = RHO_AIR * w * S_net**2 / (4 * np.pi * C_AIR)  # 1/Q of a free-space monopole
    rad = min(rad, 0.03)
    ea = float(air_frac[a])
    Q.append(1.0 / (ETA_WOOD * max(0.0, 1 - e_air - ea) + ETA_HOLE * e_air + ETA_AIR * ea + rad))
print("Q of first modes:", np.round(Q[:6], 1), " [Christensen measured 29.0 and 25.8 for the first two]")


# ---- sample: saddle points, radiation patches, display grid -----------------
def sample(xq, yq):
    fx = (xq - xs[0]) / d
    fy = (yq - ys[0]) / d
    i, j = int(np.floor(fx)), int(np.floor(fy))
    a, b = fx - i, fy - j
    out = np.zeros(len(keep))
    for ii, jj, wgt in (
        (i, j, (1 - a) * (1 - b)),
        (i + 1, j, a * (1 - b)),
        (i, j + 1, (1 - a) * b),
        (i + 1, j + 1, a * b),
    ):
        if idx[ii, jj] >= 0:
            out += wgt * shapes[idx[ii, jj]]
    return out


saddle_y = [(-2.5 + s) * 0.0116 for s in range(6)]  # string 1 (high E) .. string 6 (low E)
phi_s = np.array([sample(X_SADDLE, y) for y in saddle_y])

PS = float(os.environ.get("PATCH", 0.044))
pi_, pj_ = np.floor((X[dof] - 0.0) / PS).astype(int), np.floor((Y[dof] + 0.22) / PS).astype(int)
keys = sorted(set(zip(pi_, pj_)))
patches, PV = [], []
for key in keys:
    sel = (pi_ == key[0]) & (pj_ == key[1])
    patches.append([float(X[dof][sel].mean()), float(Y[dof][sel].mean()), float(sel.sum() * d * d)])
    PV.append(shapes[sel].sum(axis=0) * d * d)  # volume displacement per unit modal coordinate
patches.append([X_HOLE, 0.0, S_h])
PV.append(S_h * piston)
PV = np.array(PV)

G = 0.0125  # display grid
gx = np.arange(0, LB + 1e-9, G)
gy = np.arange(-0.1875, 0.1876, G)
NV = min(48, len(keep))
disp = np.zeros((NV, len(gx), len(gy)))
gmask = np.zeros((len(gx), len(gy)), int)
for a, xq in enumerate(gx):
    for b, yq in enumerate(gy):
        i = int(round((xq - xs[0]) / d))
        j = int(round((yq - ys[0]) / d))
        if idx[i, j] >= 0:
            gmask[a, b] = 1
            disp[:, a, b] = shapes[idx[i, j], :NV]
        elif hole[i, j] and inside[i, j]:
            gmask[a, b] = 2

# every mode on the same grid, for hands that strike or slide on the top anywhere (src/hands.js)
tap_shapes = np.zeros((len(keep), len(gx), len(gy)))
for a_, xq in enumerate(gx):
    for b_, yq in enumerate(gy):
        i = int(round((xq - xs[0]) / d))
        j = int(round((yq - ys[0]) / d))
        if idx[i, j] >= 0:
            tap_shapes[:, a_, b_] = shapes[idx[i, j], :]

rng = np.random.default_rng(7)
angles = np.clip(
    rng.normal(0, 13, len(keep)), -30, 30
)  # deg from the soundboard normal (Woodhouse 2004 fig 12: within +-30)
angles[:3] = [0.0, 1.5, -2.0]

r4 = lambda a: [float("%.5g" % v) for v in np.asarray(a).ravel()]
out = dict(
    note="computed by tools/body_modes.py; mass-normalised modes (modal mass = 1 kg)",
    top=dict(h=H_TOP, rho=RHO_TOP, D=[D1, D2, D3, D4], grid=d, plate_mass=float((mass[dof] * d * d).sum())),
    air=dict(V=V_CAV, r_hole=R_HOLE, x_hole=X_HOLE, m_piston=m_h, rho=RHO_AIR, c=C_AIR),
    x_saddle=X_SADDLE,
    body_len=LB,
    outline=dict(x=r4(np.linspace(0, LB, 98)), hw=r4(half(np.linspace(0, LB, 98)))),
    f_plate=r4(f_plate[:12]),
    n=len(keep),
    f=r4(fc[keep]),
    Q=r4(Q),
    angle_deg=r4(angles),
    piston=r4(piston),
    saddle_y=saddle_y,
    phi_saddle=[r4(p) for p in phi_s],
    patches=[[float("%.4g" % v) for v in p] for p in patches],
    patch_vol=[r4(p) for p in PV],
    viz=dict(
        g=G,
        nx=len(gx),
        ny=len(gy),
        y0=float(gy[0]),
        mask=gmask.ravel().tolist(),
        n=NV,
        shapes=[[float("%.3g" % v) for v in disp[m].ravel()] for m in range(NV)],
    ),
    tap=dict(
        g=G,
        nx=len(gx),
        ny=len(gy),
        y0=float(gy[0]),
        shapes=[[float("%.3g" % v) for v in tap_shapes[m].ravel()] for m in range(len(keep))],
    ),
)
json.dump(out, open(sys.argv[2] if len(sys.argv) > 2 else "data/body.json", "w"))
print(
    "modes kept: %d up to %.0f Hz, patches: %d, mean spacing above 1 kHz: %.1f Hz [Woodhouse: 38 Hz]"
    % (len(keep), fc[keep][-1], len(patches), np.mean(np.diff(fc[keep][fc[keep] > 1000])))
)
print(
    "effective mass at saddle centre for modes 1-4 (g):",
    np.round(1e3 / np.maximum(1e-9, ((phi_s[2] + phi_s[3]) / 2)[:4] ** 2), 1),
)
