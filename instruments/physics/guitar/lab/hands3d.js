// The player's two hands, drawn where the physics guitar's hands really are (state.hands, state.fingers).
// Drawing only: nothing here reaches the sound.
//
// The skin is one smooth surface per hand (rounded cones blended together, turned into triangles once at load).
// Every frame the hand is placed so its fingers can reach, then each finger's three joints are bent until its
// tip is exactly on its target: the string it presses, or the string it is about to pluck.
import * as THREE from 'three';

const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
const CHAINS = [...FINGERS, 'Thumb'];
const HL = 0.19; // hand length, wrist to middle fingertip (m)
const PW = 0.084; // palm width (m)
// knuckle: along the hand (of HL), across the palm toward the thumb (of PW), splay in degrees
const KNUCKLE = {
  Index: [0.5, 0.3675, 5],
  Middle: [0.52, 0.1225, 0],
  Ring: [0.5, -0.1225, -5],
  Pinky: [0.455, -0.3675, -11],
};
const LENGTH = { Index: 0.4, Middle: 0.44, Ring: 0.41, Pinky: 0.33 }; // of HL
const PHALANX = [0.45, 0.3, 0.25];
const THUMB = [0.21, 0.155, 0.135]; // of HL
// radius at the knuckle, at the two joints and at the tip (m)
const RADII = {
  Index: [0.0096, 0.0084, 0.0073, 0.0061],
  Middle: [0.0098, 0.0086, 0.0075, 0.0062],
  Ring: [0.0094, 0.0081, 0.0071, 0.006],
  Pinky: [0.0084, 0.0072, 0.0063, 0.0054],
  Thumb: [0.0155, 0.0118, 0.0102, 0.0078],
};
const BONES = ['Hand', ...CHAINS.flatMap((f) => [1, 2, 3].map((i) => f + i)), 'Arm'];
const STRING_PRESSED = 0.0068; // height of a string held against the fingerboard (m)
const PAD = 0.0044; // fingertip centre above the string it presses: its radius less the flesh that gives (m)
const LIFTED = 0.011; // how far a finger that is not pressing waits above the strings (m)

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** how far a value moves toward its goal in dt seconds with time constant tau */
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

// ---------------------------------------------------------------- the skeleton at rest
// Hand space: +Y wrist to fingers, +Z out of the palm, +X the thumb side (mirrored by `side` = -1).
function restSkeleton(side) {
  const J = {}, // the four points of each chain
    D = {}, // its direction
    G = {}, // the way it curls
    L = {}; // its three bone lengths
  for (const f of FINGERS) {
    const [s, a, splay] = KNUCKLE[f];
    const r = THREE.MathUtils.degToRad(splay);
    D[f] = v3(side * Math.sin(r), Math.cos(r), 0);
    G[f] = v3(0, 0, 1);
    L[f] = PHALANX.map((k) => k * LENGTH[f] * HL);
    J[f] = [v3(side * a * PW, s * HL, 0)];
  }
  D.Thumb = v3(side * 0.72, 0.56, 0.34).normalize();
  const curl = v3(side * -0.5, 0.2, 0.65);
  G.Thumb = curl.addScaledVector(D.Thumb, -curl.dot(D.Thumb)).normalize();
  L.Thumb = THUMB.map((k) => k * HL);
  J.Thumb = [v3(side * 0.34 * PW, 0.13 * HL, 0.0075)];
  for (const f of CHAINS) for (const l of L[f]) J[f].push(J[f].at(-1).clone().addScaledVector(D[f], l));
  return { J, D, G, L };
}

// ---------------------------------------------------------------- the skin
/** distance from (x, y, z) to a cone with rounded ends */
function cone(c, x, y, z) {
  const px = x - c.ax,
    py = y - c.ay,
    pz = z - c.az;
  const t = Math.min(1, Math.max(0, (px * c.dx + py * c.dy + pz * c.dz) / c.dd));
  return Math.hypot(px - c.dx * t, py - c.dy * t, pz - c.dz * t) - (c.ra + (c.rb - c.ra) * t);
}
const makeCone = (a, b, ra, rb) => {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z;
  return { ax: a.x, ay: a.y, az: a.z, dx, dy, dz, dd: dx * dx + dy * dy + dz * dz || 1, ra, rb };
};
const blend = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** the skin of a hand at rest, thumb on the +X side: { position, normal, color, index, skinIndex, skinWeight } */
function buildSkin() {
  const { J, D, G, L } = restSkeleton(1);
  const palm = [
    makeCone(v3(0.011, -0.11, 0), v3(0.0095, -0.02, 0), 0.023, 0.0175), // forearm
    makeCone(v3(-0.011, -0.11, 0), v3(-0.0095, -0.02, 0), 0.023, 0.0175),
    makeCone(v3(0.011, -0.02, 0), v3(0.014, 0.02, 0.001), 0.0165, 0.0165),
    makeCone(v3(-0.011, -0.02, 0), v3(-0.013, 0.02, 0.001), 0.0165, 0.016),
    ...FINGERS.map((f, i) =>
      makeCone(
        v3(0.016 - 0.0105 * i, 0.014, 0.001),
        J[f][0].clone().setZ(0.0005),
        0.0135,
        i === 3 ? 0.0105 : 0.0115,
      ),
    ),
    makeCone(v3(0.016, 0.012, 0.006), J.Thumb[0].clone().lerp(J.Thumb[1], 0.75), 0.0145, 0.0125), // ball of the thumb
    makeCone(v3(-0.019, 0.014, 0.004), v3(-0.027, 0.068, 0.003), 0.0135, 0.0105), // outer edge of the palm
    makeCone(v3(0.012, 0.075, 0.003), J.Thumb[1].clone().lerp(J.Thumb[0], 0.4), 0.008, 0.009), // skin between thumb and finger
  ];
  const chains = CHAINS.map((f) =>
    [0, 1, 2].map((i) => makeCone(J[f][i], J[f][i + 1], RADII[f][i], RADII[f][i + 1])),
  );
  const dist = (x, y, z) => {
    let p = 1;
    for (const c of palm) p = blend(p, cone(c, x, y, z), 0.012);
    let d = p;
    let fingers = 1;
    for (const ch of chains) {
      let q = 1;
      for (const c of ch) q = blend(q, cone(c, x, y, z), 0.003);
      fingers = blend(fingers, q, 0.0012);
    }
    d = blend(d, fingers, 0.009);
    return d;
  };

  // naive surface nets: one vertex in every grid cell the surface crosses
  const H = 0.0018;
  const lo = [-0.06, -0.136, -0.026],
    n = [93, 189, 50];
  const id = (i, j, k) => i + n[0] * (j + n[1] * k);
  const val = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0]; i++) val[id(i, j, k)] = dist(lo[0] + i * H, lo[1] + j * H, lo[2] + k * H);
  const cell = new Int32Array(val.length).fill(-1);
  const pos = [];
  for (let k = 0; k < n[2] - 1; k++)
    for (let j = 0; j < n[1] - 1; j++)
      for (let i = 0; i < n[0] - 1; i++) {
        let sx = 0,
          sy = 0,
          sz = 0,
          m = 0;
        const c = (a, b, g) => val[id(i + a, j + b, k + g)];
        const edge = (a, b) => {
          const va = c(...a),
            vb = c(...b);
          if (va < 0 === vb < 0) return;
          const t = va / (va - vb);
          sx += a[0] + (b[0] - a[0]) * t;
          sy += a[1] + (b[1] - a[1]) * t;
          sz += a[2] + (b[2] - a[2]) * t;
          m++;
        };
        let inside = 0;
        for (let q = 0; q < 8; q++) if (c(q & 1, (q >> 1) & 1, q >> 2) < 0) inside++;
        if (!inside || inside === 8) continue;
        for (let a = 0; a < 2; a++)
          for (let b = 0; b < 2; b++) {
            edge([0, a, b], [1, a, b]);
            edge([a, 0, b], [a, 1, b]);
            edge([a, b, 0], [a, b, 1]);
          }
        cell[id(i, j, k)] = pos.length / 3;
        pos.push(lo[0] + (i + sx / m) * H, lo[1] + (j + sy / m) * H, lo[2] + (k + sz / m) * H);
      }
  const index = [];
  const quad = (a, b, c, d, flip) => {
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < n[2] - 1; k++)
    for (let j = 1; j < n[1] - 1; j++)
      for (let i = 1; i < n[0] - 1; i++) {
        const in0 = val[id(i, j, k)] < 0;
        if (in0 !== val[id(i + 1, j, k)] < 0)
          quad(
            cell[id(i, j - 1, k - 1)],
            cell[id(i, j, k - 1)],
            cell[id(i, j, k)],
            cell[id(i, j - 1, k)],
            !in0,
          );
        if (in0 !== val[id(i, j + 1, k)] < 0)
          quad(
            cell[id(i - 1, j, k - 1)],
            cell[id(i - 1, j, k)],
            cell[id(i, j, k)],
            cell[id(i, j, k - 1)],
            !in0,
          );
        if (in0 !== val[id(i, j, k + 1)] < 0)
          quad(
            cell[id(i - 1, j - 1, k)],
            cell[id(i, j - 1, k)],
            cell[id(i, j, k)],
            cell[id(i - 1, j, k)],
            !in0,
          );
      }

  // normals, which bones move each point, and colour
  const N = pos.length / 3;
  const normal = new Float32Array(3 * N),
    color = new Float32Array(3 * N),
    skinIndex = new Uint16Array(4 * N),
    skinWeight = new Float32Array(4 * N);
  const nv = v3(),
    rel = v3();
  const e = 0.0006;
  for (let q = 0; q < N; q++) {
    const x = pos[3 * q],
      y = pos[3 * q + 1],
      z = pos[3 * q + 2];
    nv.set(
      dist(x + e, y, z) - dist(x - e, y, z),
      dist(x, y + e, z) - dist(x, y - e, z),
      dist(x, y, z + e) - dist(x, y, z - e),
    ).normalize();
    normal.set([nv.x, nv.y, nv.z], 3 * q);
    let f = 0,
      best = 1;
    chains.forEach((ch, i) => {
      const d = Math.min(...ch.map((c) => cone(c, x, y, z)));
      if (d < best) ((best = d), (f = i));
    });
    const name = CHAINS[f],
      len = L[name],
      r0 = RADII[name][0];
    rel.set(x, y, z).sub(J[name][0]);
    const s = rel.dot(D[name]); // how far along the finger
    const off = rel.clone().addScaledVector(D[name], -s);
    const thumb = name === 'Thumb';
    const own =
      (thumb ? smooth(-0.004, 0.026, s) : smooth(-0.011, 0.009, s)) *
      (1 - smooth(r0 * 1.1, r0 * 2.1, off.length()));
    const b2 = smooth(len[0] - 0.006, len[0] + 0.006, s),
      b3 = smooth(len[0] + len[1] - 0.005, len[0] + len[1] + 0.005, s);
    const base = 1 + 3 * f;
    const bent = 1 - smooth(-0.045, 0.004, y); // the part that follows the forearm
    if (bent > 0 && own < 0.01) {
      skinIndex.set([0, BONES.length - 1, 0, 0], 4 * q);
      skinWeight.set([1 - bent, bent, 0, 0], 4 * q);
    } else skinIndex.set([0, base, base + 1, base + 2], 4 * q);
    if (!(bent > 0 && own < 0.01))
      skinWeight.set([1 - own, own * (1 - b2), own * b2 * (1 - b3), own * b2 * b3], 4 * q);

    let col = [1, 1, 1];
    const total = len[0] + len[1] + len[2];
    const back = -off.dot(G[name]) / RADII[name][3],
      side = Math.abs(off.dot(v3().crossVectors(G[name], D[name]))) / RADII[name][3];
    const red =
      own * Math.max(smooth(total - 0.014, total, s), 0.5 * (1 - smooth(0.003, 0.009, Math.abs(s - len[0]))));
    col = [1 - 0.01 * red, 1 - 0.1 * red, 1 - 0.1 * red];
    if (own > 0.5 && back > 0.45 && side < 0.75 && s > total - 0.0095 && s < total + 0.0035)
      col = [1.1, 1.02, 1.04]; // nail
    color.set(col, 3 * q);
  }
  return { position: new Float32Array(pos), normal, color, index, skinIndex, skinWeight };
}

// ---------------------------------------------------------------- one hand
function buildHand(skin, side, mats) {
  const geo = new THREE.BufferGeometry();
  const position = skin.position.slice(),
    normal = skin.normal.slice();
  let index = skin.index;
  if (side < 0) {
    for (let i = 0; i < position.length; i += 3) ((position[i] *= -1), (normal[i] *= -1));
    index = index.slice();
    for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  }
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(skin.color, 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skin.skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skin.skinWeight, 4));
  geo.setIndex(index);

  const { J, D, G, L } = restSkeleton(side);
  const root = new THREE.Bone();
  const bones = [root];
  const chain = {};
  for (const f of CHAINS) {
    const lateral = v3().crossVectors(G[f], D[f]).normalize();
    const x = v3().crossVectors(D[f], lateral);
    const b = [0, 1, 2].map(() => new THREE.Bone());
    b[0].position.copy(J[f][0]);
    b[0].quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, D[f], lateral));
    b[1].position.set(0, L[f][0], 0);
    b[2].position.set(0, L[f][1], 0);
    root.add(b[0]);
    b[0].add(b[1]);
    b[1].add(b[2]);
    bones.push(...b);
    chain[f] = { b, root: J[f][0], lateral, L: L[f], reach: 0.985 * (L[f][0] + L[f][1] + L[f][2]) };
  }
  const arm = new THREE.Bone();
  arm.position.set(0, -0.016, 0);
  root.add(arm);
  bones.push(arm);
  if (bones.length !== BONES.length) throw new Error('hand skeleton');
  const mesh = new THREE.SkinnedMesh(geo, mats.skin);
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  // the sleeve
  const profile = [[0.0, -1.1], [0.08, -1.09], [0.08, -0.9], [0.066, -0.45], [0.045, -0.15], [0.0405, -0.085], [0.0415, -0.07], [0.0405, -0.058], [0.037, -0.056], [0.034, -0.075]]; // prettier-ignore
  const sleeve = new THREE.Mesh(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      40,
    ),
    mats.sleeve,
  );
  // the shirt cuff showing past it
  const cuff = new THREE.Mesh(
    new THREE.LatheGeometry(
      [[0.0365, -0.085], [0.0375, -0.062], [0.0372, -0.045], [0.0355, -0.0435], [0.0335, -0.05]].map(([r, y]) => new THREE.Vector2(r, y)), // prettier-ignore
      40,
    ),
    mats.cuff,
  );
  cuff.scale.z = 0.76;
  cuff.castShadow = cuff.receiveShadow = true;
  cuff.frustumCulled = false;
  arm.add(cuff);
  sleeve.scale.z = 0.76;
  sleeve.castShadow = sleeve.receiveShadow = true;
  sleeve.frustumCulled = false;
  arm.add(sleeve);

  // ---- placing it, and bending its fingers
  const R = new THREE.Matrix4(),
    inv = new THREE.Matrix4(),
    q = new THREE.Quaternion();
  const t = v3(),
    fold = v3(),
    dir = v3(),
    xAxis = v3();
  const Z = v3(0, 0, 1);

  return {
    mesh,
    chain,
    /** turn the hand: `fwd` wrist to fingers, `palm` the way the palm faces (guitar coordinates) */
    turn(fwd, palm) {
      const y = fwd.clone().normalize();
      const z = palm.clone().addScaledVector(y, -palm.dot(y)).normalize();
      R.makeBasis(v3().crossVectors(y, z), y, z);
      mesh.quaternion.setFromRotationMatrix(R);
    },
    /** where a knuckle is, relative to the wrist */
    knuckle: (f, out) => out.copy(chain[f].root).applyQuaternion(mesh.quaternion),
    place(wrist, elbow) {
      mesh.position.copy(wrist);
      mesh.updateMatrix();
      inv.copy(mesh.matrix).invert();
      // the forearm leaves toward the elbow
      t.copy(elbow).applyQuaternion(q.copy(mesh.quaternion).invert()).normalize().negate();
      arm.quaternion.setFromUnitVectors(v3(0, 1, 0), t);
    },
    /** bend finger f until its tip is at `target` (guitar coordinates). Returns how far off it ended (m). */
    reach(f, target) {
      const C = chain[f],
        [l1, l2, l3] = C.L;
      t.copy(target).applyMatrix4(inv).sub(C.root);
      const D0 = t.length();
      // the last joint bends with the middle one; find the bend at which the finger is as long as it must be
      const end = (a) => [
        l2 * Math.sin(a) + l3 * Math.sin(1.6 * a),
        l1 + l2 * Math.cos(a) + l3 * Math.cos(1.6 * a),
      ];
      let a0 = 0.04,
        a1 = 2;
      for (let i = 0; i < 20; i++) {
        const m = (a0 + a1) / 2;
        if (Math.hypot(...end(m)) > D0) a0 = m;
        else a1 = m;
      }
      const a = (a0 + a1) / 2,
        [ex, ey] = end(a);
      t.divideScalar(D0);
      fold.copy(C.lateral).addScaledVector(t, -C.lateral.dot(t)).normalize();
      dir.copy(t).applyAxisAngle(fold, Math.atan2(ex, ey));
      xAxis.crossVectors(dir, fold);
      R.makeBasis(xAxis, dir, fold);
      C.b[0].quaternion.setFromRotationMatrix(R);
      C.b[1].quaternion.setFromAxisAngle(Z, -a);
      C.b[2].quaternion.setFromAxisAngle(Z, -0.6 * a);
      return Math.abs(Math.hypot(ex, ey) - D0);
    },
  };
}

/** Both hands of the player, attached to the guitar. nutX: where the nut is along the guitar; scale: string length (m). */
export function createGuitarHands(guitar, { nutX, scale }) {
  const cloth = (file, srgb) => {
    const t = new THREE.TextureLoader().load(new URL(`./textures/${file}`, import.meta.url).href);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(2, 9);
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const mats = {
    cuff: new THREE.MeshStandardMaterial({
      color: 0xd9d2c4,
      roughness: 0.9,
      side: THREE.DoubleSide,
      dithering: true,
    }),
    skin: new THREE.MeshStandardMaterial({
      color: 0xd79b7c,
      roughness: 0.58,
      vertexColors: true,
      dithering: true,
    }),
    sleeve: new THREE.MeshStandardMaterial({
      color: 0x566076,
      map: cloth('wool.jpg', true),
      normalMap: cloth('wool_n.jpg', false),
      roughness: 0.95,
      side: THREE.DoubleSide,
      dithering: true,
    }),
  };
  const skin = buildSkin();
  const right = buildHand(skin, -1, mats); // the hand that plucks
  const left = buildHand(skin, 1, mats); // the hand on the neck
  right.mesh.visible = left.mesh.visible = false;
  guitar.add(right.mesh, left.mesh);

  const strY = (s, x) => (s - 2.5) * (0.0086 + 0.003 * Math.min(1, Math.max(0, (x - nutX) / scale)));
  const press = [0, 0, 0, 0]; // how far down each left finger is, 0..1
  const flat = [0, 0, 0, 0]; // how far it lies flat across several strings (a barre), 0..1
  const tip = [0, 1, 2, 3].map(() => v3());
  const goal = [0, 1, 2, 3].map(() => v3());
  const rtip = { Thumb: v3(), Index: v3(), Middle: v3(), Ring: v3(), Pinky: v3() };
  const lw = v3(),
    rw = v3();
  const k = v3(),
    d = v3(),
    sum = v3();
  const debug = { misses: [0, 0, 0, 0], press, flat, tip };
  let last = 0,
    first = true;

  /** pull the wrist `w` until every finger can reach its target */
  function bringWithin(hand, w, list) {
    for (let it = 0; it < 5; it++)
      for (const [f, target, weight] of list) {
        hand.knuckle(f, k).add(w);
        d.subVectors(target, k);
        const over = d.length() - hand.chain[f].reach;
        if (over > 0 && weight > 0) w.addScaledVector(d, ((over + 0.0004) / d.length()) * weight);
      }
  }

  function update(P, fingers) {
    if (!P) return;
    const now = performance.now() / 1000;
    const dt = first ? 10 : Math.min(0.1, now - last);
    last = now;
    right.mesh.visible = left.mesh.visible = true;

    // ---- the hand on the neck
    const reachY = [null, null, null, null]; // per finger: [lowest, highest] y it holds down
    const loose = [];
    (fingers || []).forEach((list, s) => {
      for (const [fx, p, touch] of list) {
        if (p < 0.12 || touch) continue;
        const x = nutX + fx,
          y = strY(s, x);
        let j = -1,
          near = 0.008;
        P.lf.forEach((T, i) => {
          const far = Math.abs(T[0] - x) + Math.abs(T[1] - y);
          if (far < near) ((near = far), (j = i));
        });
        if (j < 0) loose.push([x, y]);
        else {
          const r = (reachY[j] ||= [y, y, x]);
          r[0] = Math.min(r[0], y);
          r[1] = Math.max(r[1], y);
        }
      }
    });
    // a string held down where no fingertip is: some finger is lying flat over it
    for (const [x, y] of loose) {
      const j = P.lf.findIndex((T) => Math.abs(T[0] - x) < 0.012);
      const on = j < 0 ? 0 : j;
      const r = (reachY[on] ||= [y, y, x]);
      r[0] = Math.min(r[0], y);
      r[1] = Math.max(r[1], y);
    }
    let W = 0;
    sum.set(0, 0, 0);
    const high = smooth(-0.15, -0.04, lw.x); // high on the neck, the hand comes over the body, not through it
    left.turn(v3(0.05, 0.6 + 0.35 * high, 0.8 - 0.75 * high), v3(0, 0.8 - 0.75 * high, -0.6 - 0.4 * high));
    FINGERS.forEach((f, j) => {
      const r = reachY[j];
      press[j] += ((r ? 1 : 0) - press[j]) * ease(dt, r ? 0.012 : 0.04);
      const barre = r && r[1] - r[0] > 0.004;
      flat[j] += ((barre ? 1 : 0) - flat[j]) * ease(dt, 0.03);
      const T = P.lf[j];
      goal[j].set(
        T[0],
        barre ? Math.max(r[1], T[1]) + 0.005 : T[1],
        STRING_PRESSED + PAD + LIFTED * (1 - press[j]) + 0.001 * flat[j] + Math.max(0, T[2] - 0.011),
      );
      tip[j].lerp(goal[j], ease(dt, r ? 0.01 : 0.03));
      // the wrist goes where this finger would be comfortably arched (or, for a barre, straight)
      const w = 0.12 + press[j] * (1 + 2 * flat[j]);
      left.knuckle(f, k);
      const straight = left.chain[f].reach * 0.985;
      d.set(0, -0.047 * (1 - flat[j]) - straight * flat[j], 0.017 - 0.009 * flat[j]);
      sum.addScaledVector(d.add(tip[j]).sub(k), w);
      W += w;
    });
    sum.divideScalar(W);
    left.knuckle('Middle', k);
    sum.y = Math.min(sum.y, -0.037 - k.y); // the palm stays beside the neck
    sum.z = Math.min(0.034 + 0.034 * high, Math.max(0.011 + 0.049 * high, sum.z + k.z)) - k.z;
    lw.x += (sum.x - lw.x) * ease(dt, 0.04);
    lw.y += (sum.y - lw.y) * ease(dt, 0.06);
    lw.z += (sum.z - lw.z) * ease(dt, 0.06);
    bringWithin(
      left,
      lw,
      FINGERS.map((f, j) => [f, tip[j], press[j] > 0.3 ? 1 : 0]),
    );
    // the forearm comes round in front of the body too
    left.place(lw, v3(0.3 - 0.3 * high, -0.9, -0.3 + 0.95 * high));
    FINGERS.forEach((f, j) => (debug.misses[j] = left.reach(f, tip[j])));
    left.reach('Thumb', d.set(lw.x - 0.024, 0.001 - 0.04 * high, -0.029 + 0.045 * high)); // behind the neck

    // ---- the hand that plucks
    const name = { Thumb: 'p', Index: 'i', Middle: 'm', Ring: 'a' };
    for (const f in name) {
      const T = P.rf[name[f]];
      rtip[f].lerp(d.set(T[0], T[1], Math.max(0.007, T[2] + 0.002)), ease(dt, 0.008));
    }
    const low = 1 - smooth(0.002, 0.012, P.heel[2]); // 1: the heel of the hand is down on the top
    right.turn(v3(-0.5, -0.8, -0.2 + 0.1 * low), v3(0, -0.12, -1));
    sum.set(0, 0, 0);
    for (const f of ['Index', 'Middle', 'Ring']) {
      right.knuckle(f, k);
      sum.add(
        d
          .set(0.012, 0.027, 0.045 - 0.018 * low)
          .add(rtip[f])
          .sub(k),
      );
    }
    sum.divideScalar(3);
    rw.lerp(sum, ease(dt, 0.03));
    bringWithin(right, rw, [['Thumb', rtip.Thumb, 0.5], ...['Index', 'Middle', 'Ring'].map((f) => [f, rtip[f], 0.5])]); // prettier-ignore
    right.place(rw, v3(0.6, 0.8, 0.12));
    // the little finger follows the ring finger
    right.knuckle('Pinky', k).add(rw);
    rtip.Pinky.lerp(d.copy(k).add(v3(-0.012, -0.026, -0.034)), ease(dt, 0.03));
    for (const f of CHAINS) right.reach(f, rtip[f]);
    first = false;
  }

  return { right, left, update, debug };
}
