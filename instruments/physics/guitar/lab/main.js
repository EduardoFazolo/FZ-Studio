// The studio you can walk around in: 3D view, the player's hands, the microphones and the desk.
// All sound comes from ../src/engine.js running in an AudioWorklet (worklet.js); this file only shows and controls it.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { buildStudioScene } from './scene.js';
import { createGuitarHands } from './hands3d.js';
import { SCALE, STRINGS, NFRETS, fretX } from '../src/engine.js';
import {
  ROOM,
  GUITAR,
  SOURCE_LOCAL,
  toWorld,
  toLocal,
  dirToLocal,
  defaultMics,
  micsForEngine,
  aimMic,
  PA_FULL_SCALE,
} from '../src/studio.js';
import { MIC_MODELS, resolveModel, patternAlpha } from '../../microphones/wasm.js';

const workletUrl = new URL('./worklet.js', import.meta.url);
const wasmUrl = new URL('../kernel/kernel.wasm', import.meta.url);
const micsWasmUrl = new URL('../../microphones/mics.wasm', import.meta.url);
const bodyUrl = new URL('../data/body.json', import.meta.url);

const $ = (id) => document.getElementById(id);
const body = await (await fetch(bodyUrl)).json();
const NUT_X = body.x_saddle - SCALE,
  PTS = 40;

// ---------------------------------------------------------------- scene
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, 1, 0.02, 30);
const holeW = toWorld([body.air.x_hole, 0, 0]);
camera.position.set(2.95, 1.22, 2.35);

const mics = defaultMics();
const { guitar, micObjs, placeMic, updateLighting } = await buildStudioScene({
  renderer,
  scene,
  body,
  NUT_X,
  SCALE,
  NFRETS,
  fretX,
  ROOM,
  GUITAR,
  mics,
  holeW,
});
const mat = (c, r = 0.6, o = {}) =>
  new THREE.MeshStandardMaterial({ color: c, roughness: r, dithering: true, ...o });
// strings
const strPos = STRINGS.map((_, s) => ({
  nut: [NUT_X, (s - 2.5) * 0.0086, 0.0086],
  sad: [body.x_saddle, body.saddle_y[s], 0.0118],
}));
const restAt = (s, t) => strPos[s].nut.map((v, i) => v + (strPos[s].sad[i] - v) * t);
const strLines = STRINGS.map((_, s) => {
  const g = new LineGeometry(),
    p = [],
    rest = new Float32Array(PTS * 3);
  for (let i = 0; i < PTS; i++) {
    const r = restAt(s, i / (PTS - 1));
    p.push(r[0], r[1], r[2]);
    rest[3 * i] = r[0];
    rest[3 * i + 1] = r[1];
    rest[3 * i + 2] = r[2];
  }
  g.setPositions(p);
  const m = new LineMaterial({
    color: s < 3 ? 0xf5efe2 : 0xdba85c,
    linewidth: 1.6 + s * 0.35,
    worldUnits: false,
  });
  const l = new Line2(g, m);
  l.frustumCulled = false;
  guitar.add(l);
  return { g, m, rest, slow: new Float32Array(PTS * 2) };
});
const strScratch = new Float32Array(PTS * 3);
// the vibrating top, drawn from the real mode shapes
const V = body.viz,
  plate = (() => {
    const idx = new Int32Array(V.nx * V.ny).fill(-1),
      pos = [],
      tri = [];
    let n = 0;
    for (let i = 0; i < V.nx; i++)
      for (let j = 0; j < V.ny; j++)
        if (V.mask[i * V.ny + j] === 1) {
          idx[i * V.ny + j] = n++;
          pos.push(i * V.g, V.y0 + j * V.g, 0.0009);
        }
    for (let i = 0; i < V.nx - 1; i++)
      for (let j = 0; j < V.ny - 1; j++) {
        const a = idx[i * V.ny + j],
          b = idx[(i + 1) * V.ny + j],
          c = idx[i * V.ny + j + 1],
          d = idx[(i + 1) * V.ny + j + 1];
        if (a >= 0 && b >= 0 && c >= 0 && d >= 0) tri.push(a, b, c, b, d, c);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    g.setIndex(tri);
    const mesh = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    mesh.visible = false;
    guitar.add(mesh);
    const shapes = V.shapes.map((sh) => {
      const a = new Float32Array(n);
      for (let k = 0; k < idx.length; k++) if (idx[k] >= 0) a[idx[k]] = sh[k];
      return a;
    });
    return { g, mesh, n, shapes, w: new Float32Array(n) };
  })();
// Articulated 3D hands built with hands-engine/handlib.py proportions & 16-bone skeleton per hand
const guitarHands = createGuitarHands(guitar, { nutX: NUT_X, scale: SCALE });
const tapRing = new THREE.Mesh(
  new THREE.RingGeometry(0.012, 0.016, 32),
  new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false }),
);
guitar.add(tapRing);

// ---------------------------------------------------------------- pointer: play the guitar, or grab a microphone
const ray = new THREE.Raycaster(),
  ndc = new THREE.Vector2();
const hands = STRINGS.map(() => ({ f: 0, touch: false }));
let audio = null,
  dragPlay = false,
  lastString = -1;
const send = (m) => audio && audio.node.port.postMessage(m);
function stringAt(ev) {
  // which string, and where along it, is under the pointer
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const o = toLocal(ray.ray.origin.toArray()),
    d = dirToLocal(ray.ray.direction.toArray());
  if (Math.abs(d[2]) < 1e-6) return null;
  const k = (0.0105 - o[2]) / d[2];
  if (k <= 0) return null;
  const x = o[0] + k * d[0],
    y = o[1] + k * d[1],
    t = (x - NUT_X) / SCALE;
  if (t < 0.005 || t > 0.995) return null;
  let best = -1,
    bd = 0.0075;
  for (let s = 0; s < 6; s++) {
    const dy = Math.abs(restAt(s, t)[1] - y);
    if (dy < bd) {
      bd = dy;
      best = s;
    }
  }
  return best < 0 ? null : { s: best, d: x - NUT_X };
}
function topAt(ev) {
  // the spot on the wood of the top under the pointer, if any
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const o = toLocal(ray.ray.origin.toArray()),
    d = dirToLocal(ray.ray.direction.toArray());
  if (Math.abs(d[2]) < 1e-6) return null;
  const k = -o[2] / d[2];
  if (k <= 0) return null;
  const x = o[0] + k * d[0],
    y = o[1] + k * d[1],
    i = Math.round(x / V.g),
    j = Math.round((y - V.y0) / V.g);
  if (i < 0 || j < 0 || i >= V.nx || j >= V.ny || V.mask[i * V.ny + j] !== 1) return null;
  if (Math.abs(x - body.x_saddle) < 0.018 && Math.abs(y) < 0.095) return null; // the bridge
  return [x, y];
}
const tapOpts = (at, ev) => ({
  at,
  part: ev.shiftKey ? 'heel' : $('tapPart').value,
  v: Math.min(1.2, 0.3 * +$('force').value),
  rest: ev.altKey ? 1.5 : 0,
  travel: $('tapGlide').checked ? 'glide' : 'air',
});
const pluckOpts = (from) => ({
  force: +$('force').value,
  nail: +$('nail').value,
  angle: +$('angle').value,
  from,
});
function act(hit, ev, first) {
  if (hit.d < fretX(NFRETS)) {
    // over the fingerboard: left hand
    if (!first) return;
    let f = 1;
    while (fretX(f) < hit.d) f++;
    const H = hands[hit.s],
      touch = ev.shiftKey;
    if (H.f === f && H.touch === touch) {
      H.f = 0;
      H.touch = false;
    } else {
      H.f = f;
      H.touch = touch;
    }
    send({ type: 'fret', s: hit.s, f: H.f, o: { touch: H.touch } });
    markChord(null);
  } else send({ type: 'pluck', s: hit.s, o: pluckOpts(Math.max(0.02, SCALE - hit.d)) });
}
let tc = null,
  selected = null;
canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || (tc && tc.axis)) return;
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const mh = ray.intersectObjects(micObjs.map((o) => o.hit))[0];
  const hit = stringAt(ev);
  if (
    mh &&
    !(hit && mh.distance > ray.ray.origin.distanceTo(new THREE.Vector3(...toWorld([NUT_X + hit.d, 0, 0.01]))))
  ) {
    selectMic(mics.indexOf(mh.object.userData.mic));
    return;
  }
  if (hit) {
    orbit.enabled = false;
    dragPlay = true;
    lastString = hit.s;
    act(hit, ev, true);
    canvas.setPointerCapture(ev.pointerId);
    return;
  }
  const at = topAt(ev);
  if (at) {
    send({ type: 'tap', o: tapOpts(at, ev) });
    tapRing.position.set(at[0], at[1], 0.0015);
    tapRing.material.opacity = 0.9;
  }
});
canvas.addEventListener('pointermove', (ev) => {
  if (!dragPlay) return;
  const hit = stringAt(ev);
  if (hit && hit.s !== lastString) {
    lastString = hit.s;
    act(hit, ev, false);
  } else if (!hit) lastString = -1;
});
addEventListener('pointerup', () => {
  if (dragPlay) {
    dragPlay = false;
    orbit.enabled = true;
  }
});

const orbit = new OrbitControls(camera, canvas);
orbit.target.set(holeW[0] - 0.05, holeW[1] + 0.02, holeW[2]);
orbit.enableDamping = true;
orbit.minDistance = 0.25;
orbit.maxDistance = 4.2;
orbit.update();
tc = new TransformControls(camera, canvas);
tc.setSize(0.6);
scene.add(tc.getHelper());
tc.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value;
  if (!e.value && selected !== null) requestIR(selected);
});
let micSendAt = 0;
tc.addEventListener('objectChange', () => {
  const o = micObjs[selected],
    M = o.M,
    p = o.g.position;
  p.set(
    Math.min(ROOM.size[0] - 0.15, Math.max(0.15, p.x)),
    Math.min(ROOM.size[1] - 0.15, Math.max(0.15, p.y)),
    Math.min(ROOM.size[2] - 0.15, Math.max(0.15, p.z)),
  );
  M.pos = p.toArray();
  aimMic(M);
  placeMic(o);
  if (performance.now() - micSendAt > 30) {
    micSendAt = performance.now();
    send({ type: 'mics', mics: micsForEngine(mics), micSpecs: micSpecsForWorklet() });
  }
  updateStripInfo(selected);
});
function selectMic(i) {
  selected = i;
  document.querySelectorAll('.strip').forEach((el) => el.classList.toggle('sel', +el.dataset.mic === i));
  if (i === null || i < 0) {
    tc.detach();
    selected = null;
  } else tc.attach(micObjs[i].g);
}
addEventListener('keydown', (ev) => {
  if (ev.target.tagName === 'INPUT' || ev.repeat) return;
  if (ev.key >= '1' && ev.key <= '6') send({ type: 'pluck', s: +ev.key - 1, o: pluckOpts(0.13) });
  if (ev.key === 'Escape') selectMic(null);
  if (ev.key === ' ') {
    ev.preventDefault();
    strum(1);
  }
});

// ---------------------------------------------------------------- hands panel
const CHORDS = {
  Open: {},
  Am: { 3: 2, 2: 2, 1: 1 },
  C: { 4: 3, 3: 2, 1: 1 },
  G: { 5: 3, 4: 2, 0: 3 },
  F: { 3: 3, 2: 2, 1: 1, 0: 1 },
  Dm: { 2: 2, 1: 3, 0: 1 },
  E: { 4: 2, 3: 2, 2: 1 },
  Em: { 4: 2, 3: 2 },
  D: { 2: 2, 1: 3, 0: 2 },
  A: { 3: 2, 2: 2, 1: 2 },
};
function markChord(name) {
  document
    .querySelectorAll('#chords button, #mChords button[data-chord]')
    .forEach((b) => b.classList.toggle('on', b.textContent === name));
}
function playChord(name) {
  for (let s = 0; s < 6; s++) {
    hands[s].f = CHORDS[name][s] ?? 0;
    hands[s].touch = false;
  }
  send({ type: 'frets', frets: hands.map((h) => h.f) });
  markChord(name);
}
for (const name of Object.keys(CHORDS)) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => playChord(name);
  $('chords').append(b);
}
markChord('Open');
for (const id of ['force', 'nail', 'angle', 'exS', 'exP']) {
  const el = $(id),
    out = el.parentElement.querySelector('output'),
    unit = { force: ' N', angle: '°' }[id] || '';
  const up = () =>
    (out.textContent = (+el.value >= 100 ? Math.round(el.value / 1000) + 'k' : el.value) + unit);
  el.oninput = up;
  up();
}
function strum(dir) {
  send({
    type: 'strum',
    strings: dir > 0 ? [5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5],
    gap: 0.014,
    o: { ...pluckOpts(0.14), force: +$('force').value * 0.8 },
  });
}
$('strum').onclick = () => strum(1);
$('strumUp').onclick = () => strum(-1);
$('harm').onclick = () =>
  [2, 1, 0].forEach((s, i) => {
    const t = i * 420;
    setTimeout(() => send({ type: 'fret', s, f: 12, o: { touch: true } }), t);
    setTimeout(() => send({ type: 'pluck', s, o: { force: 0.9, nail: 0.7, from: 0.07, angle: 30 } }), t + 90);
    setTimeout(() => send({ type: 'fret', s, f: hands[s].f, o: { lift: 0.02 } }), t + 200);
  });
let palmOn = false;
$('palm').onclick = () => {
  palmOn = !palmOn;
  $('palm').classList.toggle('on', palmOn);
  $('mPalm')?.classList.toggle('on', palmOn);
  send({ type: 'palm', amt: palmOn ? 1 : 0 });
};
$('mute').onclick = () => send({ type: 'mute' });
fetch('/lab/songs.json')
  .then((r) => r.json())
  .then((list) => {
    for (const t of list) {
      const o = document.createElement('option');
      o.value = t.key;
      o.textContent = t.title;
      $('songPick').append(o);
    }
  });
$('song').onclick = () => {
  for (const H of hands) {
    H.f = 0;
    H.touch = false;
  }
  markChord(null);
  send({ type: 'song', key: $('songPick').value });
};
$('stop').onclick = () => {
  for (const H of hands) {
    H.f = 0;
    H.touch = false;
  }
  markChord('Open');
  send({ type: 'stop' });
};
// ---------------------------------------------------------------- import a sheet: read it into notes, the hands play it
let imported = null;
const speedOut = () => {
  $('speed').nextElementSibling.textContent = $('speed').value + '%';
};
$('speed').oninput = speedOut;
function playImported() {
  if (!imported) return;
  if (!audio) {
    $('importStatus').textContent = 'Enter the studio first, then press Import again.';
    return;
  }
  for (const H of hands) {
    H.f = 0;
    H.touch = false;
  }
  markChord(null);
  const meta = {
    ...imported.meta,
    bpm: (imported.meta.bpm * $('speed').value) / 100,
    pick: false,
    humanize: 4,
  };
  send({ type: 'notes', notes: imported.notes, meta });
}
async function importSheet(file) {
  const st = $('importStatus');
  if (!/\.(mid|midi|xml|musicxml)$/i.test(file.name)) {
    st.textContent = 'Only MIDI and MusicXML files can be read.';
    return;
  }
  st.textContent = `Loading "${file.name}"…`;
  try {
    const r = await fetch(`/api/import?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        body: file,
      }),
      j = await r.json();
    if (!r.ok) throw new Error(j.error);
    imported = j;
    $('replay').disabled = false;
    $('mReplay').disabled = false;
    st.textContent = `${file.name}: ${j.summary}. Playing.`;
    playImported();
  } catch (e) {
    st.textContent = 'Could not import: ' + e.message;
  }
}
$('importBtn').onclick = () => $('importFile').click();
$('replay').onclick = playImported;
$('importFile').onchange = () => {
  const f = $('importFile').files[0];
  $('importFile').value = '';
  if (f) importSheet(f);
};
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) importSheet(f);
});
// ---------------------------------------------------------------- phone layout: chords under the left thumb, a string pad under the right
// Hold a string on the pad, pull it and let go to pluck (further = louder); drag across strings to strum (faster = harder). Left on the pad plucks
// over the sound hole (round), right plucks near the bridge (bright). Everything still goes through the travelling hands.
const PAD = [5, 4, 3, 2, 1, 0],
  PAD_NAME = ['e', 'B', 'G', 'D', 'A', 'E'],
  pad = $('mPad');
const padStr = PAD.map((s, i) => {
  const d = document.createElement('div');
  d.className = 'ms';
  d.style.top = `${((i + 0.5) / 6) * 100}%`;
  d.style.setProperty('--w', `${1.6 + s * 0.55}px`);
  d.style.setProperty('--c', s < 3 ? '#efe6d8' : 'linear-gradient(90deg,#c8924a,#e0b06a,#c8924a)');
  d.innerHTML = `<span></span><i></i><b>${PAD_NAME[s]}</b><small></small>`;
  pad.append(d);
  return { glow: d.querySelector('span'), fret: d.querySelector('small'), hit: 0 };
});
const padTouches = new Map();
const padFrom = (x) => {
  const r = pad.getBoundingClientRect();
  return 0.2 - 0.15 * Math.min(1, Math.max(0, (x - r.left - 46) / (r.width - 58)));
};
function padPluck(i, x, gain, finger) {
  // a swipe is one finger sweeping across (thumb down, index up), like a strum
  const o = { ...pluckOpts(padFrom(x)), force: +$('force').value * gain };
  o.sweep = true;
  if (finger) o.finger = finger;
  send({ type: 'pluck', s: PAD[i], o });
  padStr[i].hit = 1;
  if (navigator.vibrate) navigator.vibrate(6);
}
// The first finger on the pad is a real fingertip: the right hand follows it (at arm speed). Dragging across strings, the tip
// catches each one, pushes it, and it rolls off (a strum, harder the faster). Resting on a string damps it. Extra fingers
// just pluck the string they land on.
// To pluck: put the finger on a string (anywhere near its line grabs it), pull it sideways, let go. How far you pull is how loud.
let padMain = null,
  padOff = 0;
const padTouch = (ph, e) => {
  const r = pad.getBoundingClientRect(),
    raw = 5 - (((e.clientY - r.top) / r.height) * 6 - 0.5);
  if (ph === 'down') {
    const n = Math.round(raw);
    padOff = n >= 0 && n <= 5 && Math.abs(raw - n) < 0.4 ? n - raw : 0;
  } // aim at the string you touched
  const sc = Math.max(-0.7, Math.min(5.7, raw + padOff));
  send({ type: 'touch', ph, sc, from: padFrom(e.clientX), o: pluckOpts(padFrom(e.clientX)) });
};
pad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try {
    pad.setPointerCapture(e.pointerId);
  } catch {}
  if (padMain === null) {
    padMain = e.pointerId;
    padTouch('down', e);
    return;
  }
  const r = pad.getBoundingClientRect(),
    i = Math.max(0, Math.min(5, Math.floor(((e.clientY - r.top) / r.height) * 6)));
  padTouches.set(e.pointerId, 1);
  padPluck(i, e.clientX, 1);
});
pad.addEventListener('pointermove', (e) => {
  if (e.pointerId === padMain) {
    const l = e.getCoalescedEvents?.() || [];
    for (const c of l.length ? l : [e]) padTouch('move', c);
  }
});
for (const ev of ['pointerup', 'pointercancel'])
  pad.addEventListener(ev, (e) => {
    if (e.pointerId === padMain) {
      padTouch('up', e);
      padMain = null;
    } else padTouches.delete(e.pointerId);
  });
{
  // chord buttons + palm mute + stop strings
  const box = $('mChords'),
    btn = (txt, fn, cls) => {
      const b = document.createElement('button');
      b.textContent = txt;
      if (cls) b.className = cls;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        fn();
        if (navigator.vibrate) navigator.vibrate(4);
      });
      box.append(b);
      return b;
    };
  for (const name of Object.keys(CHORDS)) btn(name, () => playChord(name)).dataset.chord = name;
  btn('Palm', () => $('palm').click(), 'tool').id = 'mPalm';
  btn('Mute', () => send({ type: 'mute' }), 'tool');
  markChord('Open');
}
$('mSong').onclick = () => $('song').click();
$('mStop').onclick = () => $('stop').click();
$('mImport').onclick = () => $('importFile').click();
$('mReplay').onclick = playImported;
$('mMore').onclick = $('mToast').onclick = () => document.body.classList.add('drawer');
$('mClose').onclick = () => document.body.classList.remove('drawer');
new MutationObserver(() => {
  $('mToast').textContent = $('importStatus').textContent;
}).observe($('importStatus'), { childList: true, characterData: true, subtree: true });
let phone = false;
function setLayout(on) {
  phone = on;
  document.body.classList.toggle('m', on);
  document.body.classList.remove('drawer');
  $('layoutBtn').textContent = on ? 'Desktop layout' : 'Phone layout';
  renderer.setPixelRatio(Math.min(devicePixelRatio, on ? 1.5 : 2));
  resize();
  try {
    localStorage.setItem('guitarLayout', on ? 'phone' : 'desk');
  } catch {}
}
$('layoutBtn').onclick = () => setLayout(!phone);
function frameView(w, h) {
  // in the phone layout, centre the guitar in the free space above the pad, and come closer
  if (!phone) {
    camera.clearViewOffset();
    orbit.minDistance = 0.25;
    return;
  }
  const r = $('mView').getBoundingClientRect();
  if (r.height < 20) {
    camera.clearViewOffset();
    return;
  }
  camera.setViewOffset(w, h, w / 2 - (r.left + r.width / 2), h / 2 - (r.top + r.height / 2), w, h);
  const want = Math.min(2.6, Math.max(0.6, 0.42 * (h / Math.min(r.height, (r.width * 0.9) / camera.aspect))));
  if (!frameView.done) {
    frameView.done = true;
    const d = camera.position.clone().sub(orbit.target).setLength(want);
    camera.position.copy(orbit.target).add(d);
    orbit.update();
  }
}
function updatePad() {
  if (!state) return;
  state.strings.forEach((st, s) => {
    let a = 0;
    for (let i = 0; i < PTS; i++) a = Math.max(a, Math.abs(st.y[i]), Math.abs(st.z[i]));
    const P = padStr[PAD.indexOf(s)];
    P.hit *= 0.82;
    P.glow.style.opacity = Math.min(1, Math.max(P.hit, Math.sqrt(a * 1000) * 0.6)).toFixed(2);
  });
  hands.forEach((H, s) => {
    const t = H.f ? String(H.f) : '';
    const P = padStr[PAD.indexOf(s)];
    if (P.fret.textContent !== t) P.fret.textContent = t;
  });
}
async function keepAwake() {
  try {
    if (phone && navigator.wakeLock && document.visibilityState === 'visible')
      await navigator.wakeLock.request('screen');
  } catch {}
}
document.addEventListener('visibilitychange', keepAwake);

// ---------------------------------------------------------------- the desk
const PATTERNS = [
  ['Omni', 1],
  ['Wide cardioid', 0.7],
  ['Cardioid', 0.5],
  ['Figure-8', 0],
];
const strips = [];
function slider(label, min, max, step, val, fmt, on) {
  const l = document.createElement('label');
  l.innerHTML = `<small>${label} <span></span></small><input type="range" min="${min}" max="${max}" step="${step}" value="${val}">`;
  const i = l.querySelector('input'),
    sp = l.querySelector('span');
  const up = () => {
    sp.textContent = fmt(+i.value);
    on(+i.value);
  };
  i.oninput = up;
  l.update = up;
  return l;
}
function buildDesk() {
  const desk = $('desk'),
    db = (v) => (v > 0 ? '+' : '') + v + ' dB';
  const anySolo = () => strips.some((S) => S.solo);
  const refresh = () =>
    strips.forEach((S) => {
      if (S.gainNode)
        S.gainNode.gain.value =
          (S.muted || (anySolo() && !S.solo) ? 0 : 1) * Math.pow(10, S.trim / 20) * S.scale;
    });
  const make = (name, i, o) => {
    const el = document.createElement('div');
    el.className = 'strip';
    if (i !== null) el.dataset.mic = i;
    el.innerHTML = `<b>${name}</b><small class="info"></small><div class="meter"><i></i></div>`;
    const S = {
      el,
      bar: el.querySelector('i'),
      info: el.querySelector('.info'),
      trim: o.trim,
      scale: o.scale,
      muted: !!o.muted,
      solo: false,
      peak: 0,
    };
    el.append(
      slider('Trim', -24, 24, 1, o.trim, db, (v) => {
        S.trim = v;
        refresh();
      }),
    );
    if (o.pan !== undefined)
      el.append(
        slider(
          'Pan',
          -1,
          1,
          0.05,
          o.pan,
          (v) => (v === 0 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)),
          (v) => {
            if (S.panNode) S.panNode.pan.value = v;
          },
        ),
      );
    if (i !== null) {
      const mSel = document.createElement('select');
      mSel.title = 'Physical studio microphone model (Rust/WASM)';
      mSel.innerHTML = Object.entries(MIC_MODELS)
        .map(
          ([k, info]) =>
            `<option value="${k}" ${(mics[i].model || 'ideal') === k ? 'selected' : ''}>${info.name}</option>`,
        )
        .join('');
      const sel = document.createElement('select');
      sel.innerHTML = PATTERNS.map(
        ([n, a]) => `<option value="${a}" ${a === mics[i].a ? 'selected' : ''}>${n}</option>`,
      ).join('');
      const syncModel = () => {
        const key = mSel.value;
        const info = resolveModel(key);
        mics[i].model = key === 'ideal' ? undefined : key;
        if (info.fixedPattern) {
          mics[i].pattern = info.defaultPattern;
          mics[i].a = patternAlpha(info.defaultPattern);
          sel.value = String(mics[i].a);
          sel.disabled = true;
        } else {
          mics[i].pattern = undefined;
          sel.disabled = false;
        }
        send({ type: 'mics', mics: micsForEngine(mics), micSpecs: micSpecsForWorklet() });
        requestIR(i);
      };
      mSel.onchange = syncModel;
      sel.onchange = () => {
        mics[i].a = +sel.value;
        send({ type: 'mics', mics: micsForEngine(mics), micSpecs: micSpecsForWorklet() });
        requestIR(i);
      };
      el.append(mSel, sel);
      el.addEventListener('pointerdown', (ev) => {
        if (!['INPUT', 'SELECT', 'BUTTON'].includes(ev.target.tagName)) selectMic(i);
      });
    }
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:4px';
    const mb = document.createElement('button');
    mb.textContent = 'Mute';
    mb.classList.toggle('on', S.muted);
    mb.onclick = () => {
      S.muted = !S.muted;
      mb.classList.toggle('on', S.muted);
      refresh();
    };
    row.append(mb);
    if (!o.master) {
      const sb = document.createElement('button');
      sb.textContent = 'Solo';
      sb.onclick = () => {
        S.solo = !S.solo;
        sb.classList.toggle('on', S.solo);
        refresh();
      };
      row.append(sb);
    }
    el.append(row);
    desk.insertBefore(el, $('deskinfo'));
    strips.push(S);
    return S;
  };
  mics.forEach((M, i) => make(M.name, i, { trim: M.gain, pan: M.pan, scale: 1 / PA_FULL_SCALE }));
  make('Pickup', null, { trim: 0, pan: 0, scale: 12, muted: true }).info.textContent = 'bridge vibration';
  make('Master', null, { trim: 10, scale: 1, master: true }).info.textContent = 'stereo bus';
  mics.forEach((_, i) => updateStripInfo(i));
  return refresh;
}
function updateStripInfo(i) {
  const M = mics[i],
    S = strips[i];
  if (!S) return;
  const d = Math.hypot(...toLocal(M.pos).map((v, k) => v - SOURCE_LOCAL[k]));
  S.info.textContent = `${d < 1 ? Math.round(d * 100) + ' cm' : d.toFixed(2) + ' m'} from the top`;
}
const refreshDesk = buildDesk();

// ---------------------------------------------------------------- audio
const irWorker = new Worker(new URL('./irworker.js', import.meta.url), { type: 'module' });
let irSeq = 0;
const irLatest = {};
function micSpecsForWorklet() {
  const srcW = toWorld(SOURCE_LOCAL);
  return mics.map((M) => {
    const dx = srcW[0] - M.pos[0],
      dy = srcW[1] - M.pos[1],
      dz = srcW[2] - M.pos[2];
    const R = Math.max(0.03, Math.hypot(dx, dy, dz));
    const incidence = (dx * M.axis[0] + dy * M.axis[1] + dz * M.axis[2]) / R;
    return { model: M.model || 'ideal', pattern: M.pattern, a: M.a, incidence };
  });
}
function requestIR(i) {
  if (!audio) return;
  irLatest[i] = ++irSeq;
  irWorker.postMessage({
    id: `${i}:${irSeq}`,
    mic: {
      pos: mics[i].pos,
      axis: mics[i].axis,
      a: mics[i].a,
      model: mics[i].model,
      pattern: mics[i].pattern,
    },
    fs: audio.ctx.sampleRate,
  });
}
irWorker.onmessage = (e) => {
  const [i, seq] = e.data.id.split(':').map(Number);
  if (irLatest[i] !== seq || !audio) return;
  const b = audio.ctx.createBuffer(1, e.data.h.length, audio.ctx.sampleRate);
  b.copyToChannel(e.data.h, 0);
  audio.conv[i].buffer = b;
};
let state = null;
async function start() {
  $('go').disabled = true;
  $('go').textContent = 'Building the instrument…';
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  const [wasm, micsWasm] = await Promise.all([
    fetch(wasmUrl).then((r) => r.arrayBuffer()),
    fetch(micsWasmUrl).then((r) => r.arrayBuffer()),
  ]);
  irWorker.postMessage({ type: 'init', wasm: micsWasm.slice(0) });
  await ctx.audioWorklet.addModule(workletUrl);
  const nc = mics.length + 2;
  const node = new AudioWorkletNode(ctx, 'guitar-physics', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [nc],
    processorOptions: {
      body,
      wasm,
      micsWasm,
      mics: micsForEngine(mics),
      micSpecs: micSpecsForWorklet(),
    },
  });
  const split = ctx.createChannelSplitter(nc);
  node.connect(split);
  const master = ctx.createGain(),
    mAn = ctx.createAnalyser();
  master.connect(mAn);
  mAn.connect(ctx.destination);
  const conv = [];
  strips.forEach((S, i) => {
    S.an = ctx.createAnalyser();
    S.an.fftSize = 1024;
    if (i === strips.length - 1) {
      S.gainNode = master;
      S.an = mAn;
      mAn.fftSize = 1024;
      return;
    }
    S.gainNode = ctx.createGain();
    S.panNode = ctx.createStereoPanner();
    S.panNode.pan.value = i < mics.length ? mics[i].pan : 0;
    split.connect(S.gainNode, i < mics.length ? i : mics.length + 1);
    if (i < mics.length) {
      const c = ctx.createConvolver();
      c.normalize = false;
      split.connect(c, mics.length);
      c.connect(S.gainNode);
      conv.push(c);
    }
    S.gainNode.connect(S.an);
    S.an.connect(S.panNode);
    S.panNode.connect(master);
  });
  audio = { ctx, node, conv };
  refreshDesk();
  node.port.onmessage = (e) => {
    if (e.data.type === 'error') {
      console.error(e.data.message);
      (window.__workletErrors ||= []).push(e.data);
      $('importStatus').textContent =
        `The guitar could not do "${e.data.what}": ${e.data.message.split('\n')[0]}`;
    }
    if (e.data.type === 'state') state = e.data;
    else if (e.data.type === 'slip') {
      const i = PAD.indexOf(e.data.s);
      if (i >= 0) padStr[i].hit = Math.min(1, 0.4 + (e.data.F || 0.6) / 1.5);
      if (navigator.vibrate) navigator.vibrate(5);
    } else if (e.data.type === 'song' && e.data.audit && imported) {
      const A = e.data.audit;
      $('importStatus').textContent +=
        ` Hands: ${A.jumps} jumps, ${A.tooFast} too fast, ${A.unplayable} grips out of reach.`;
    }
  };
  mics.forEach((_, i) => requestIR(i));
  await ctx.resume();
  $('start').remove();
}
$('go').onclick = () => {
  if (phone) {
    const fs = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    fs?.then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
    keepAwake();
  }
  return start().catch((err) => {
    $('go').textContent = 'Could not start: ' + err.message;
    console.error(err);
  });
};

// ---------------------------------------------------------------- draw
const meterBuf = new Float32Array(1024);
function resize() {
  const w = innerWidth,
    h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  frameView(w, h);
  camera.updateProjectionMatrix();
  strLines.forEach((l) => l.m.resolution.set(w, h));
}
addEventListener('resize', resize);
{
  const q = new URLSearchParams(location.search).get('m');
  let on = matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 700;
  try {
    const v = localStorage.getItem('guitarLayout');
    if (v) on = v === 'phone';
  } catch {}
  setLayout(q ? q === '1' : on);
}
let statAt = 0;
let lastFrameAt = performance.now();
let smoothDt = 8.33;
let smoothRenderMs = 1.0;
window.__lab = { camera, orbit, guitar, guitarHands, micObjs, mics }; // for filming and checks from the browser's console
const labPerf = (window.__labPerf = { fps: 120, renderMs: 1.0, drawCalls: 0, triangles: 0 });
function frame(now) {
  requestAnimationFrame(frame);
  const t0 = performance.now();
  const dt = Math.max(0.5, Math.min(100, now - lastFrameAt));
  lastFrameAt = now;
  smoothDt += (dt - smoothDt) * 0.1;

  orbit.update();
  let plateRms = 0;
  if (state) {
    const exS = +$('exS').value,
      exP = +$('exP').value;
    for (let s = 0; s < state.strings.length; s++) {
      const st = state.strings[s],
        L = strLines[s],
        arr = L.g.attributes.instanceStart.data.array,
        rest = L.rest,
        slow = L.slow,
        p = strScratch;
      for (let i = 0; i < PTS; i++) {
        const sy = (slow[2 * i] += 0.12 * (st.y[i] - slow[2 * i])),
          sz = (slow[2 * i + 1] += 0.12 * (st.z[i] - slow[2 * i + 1]));
        p[3 * i] = rest[3 * i];
        p[3 * i + 1] = rest[3 * i + 1] + sz + (st.z[i] - sz) * exS;
        p[3 * i + 2] = Math.max(0.0068, rest[3 * i + 2] + sy + (st.y[i] - sy) * exS);
      }
      for (let i = 0; i < PTS - 1; i++) {
        const o = 6 * i;
        const j = 3 * i;
        arr[o] = p[j];
        arr[o + 1] = p[j + 1];
        arr[o + 2] = p[j + 2];
        arr[o + 3] = p[j + 3];
        arr[o + 4] = p[j + 4];
        arr[o + 5] = p[j + 5];
      }
      L.g.attributes.instanceStart.data.needsUpdate = true;
    }
    const w = plate.w.fill(0);
    for (let m = 0; m < state.q.length; m++) {
      const q = state.q[m],
        sh = plate.shapes[m];
      if (q !== 0) for (let v = 0; v < plate.n; v++) w[v] += q * sh[v];
    }
    let rms = 0;
    for (let v = 0; v < plate.n; v++) rms += w[v] * w[v];
    plateRms = Math.sqrt(rms / plate.n);
    plate.mesh.visible = exP > 0;
    if (exP > 0) {
      const pos = plate.g.attributes.position.array,
        col = plate.g.attributes.color.array;
      for (let v = 0; v < plate.n; v++) {
        const a = Math.min(1, Math.sqrt(Math.abs(w[v]) / 4e-6));
        pos[3 * v + 2] = 0.0009 + w[v] * exP;
        if (w[v] > 0) {
          col[3 * v] = a;
          col[3 * v + 1] = 0.45 * a;
          col[3 * v + 2] = 0.05 * a;
        } else {
          col[3 * v] = 0.05 * a;
          col[3 * v + 1] = 0.4 * a;
          col[3 * v + 2] = a;
        }
      }
      plate.g.attributes.position.needsUpdate = true;
      plate.g.attributes.color.needsUpdate = true;
    }
    if (state.hands) guitarHands.update(state.hands, state.fingers);
    if (tapRing.material.opacity > 0) tapRing.material.opacity = Math.max(0, tapRing.material.opacity - 0.04);
    if (now - statAt > 200) {
      statAt = now;
      const buzz = state.strings
        .map((st, s) => (st.contact && !state.fingers[s].length ? STRINGS[s].name : null))
        .filter(Boolean);
      const amp = state.strings.map((st) => {
        let a = 0;
        for (let i = 0; i < PTS; i++) a = Math.max(a, Math.abs(st.y[i]), Math.abs(st.z[i]));
        return a;
      });
      const tmax = Math.max(...state.strings.map((st) => st.tfac));
      $('statText').innerHTML =
        `Physics load: <b>${Math.round(state.load * 100)}%</b> of one core &nbsp;·&nbsp; time ${state.time.toFixed(1)} s &nbsp;·&nbsp; <b>${Math.round(labPerf.fps)} fps</b> (${labPerf.renderMs.toFixed(1)} ms)<br>String swing (mm): ${amp.map((a) => (a * 1000).toFixed(2)).join(' &nbsp;')}<br>Top plate motion: <b>${(plateRms * 1e6).toFixed(2)} µm</b> &nbsp;·&nbsp; tension rise: ${((tmax - 1) * 100).toFixed(2)}%<br>Hands: ${state.late ? `the last late action arrived <b>${Math.round(state.late.by * 1000)} ms</b> after it was asked for (${state.late.what}: the hand had to travel)` : 'every action so far arrived on time'}<br>${buzz.length ? `<span style="color:var(--hot)">String hitting frets (buzz): ${buzz.join(', ')}</span>` : 'No string is touching a fret it should not.'}`;
    }
  }
  updateLighting(now, plateRms);
  if (phone) updatePad();
  if (audio)
    strips.forEach((S) => {
      S.an.getFloatTimeDomainData(meterBuf);
      let pk = 0;
      for (let i = 0; i < 1024; i++) pk = Math.max(pk, Math.abs(meterBuf[i]));
      S.peak = Math.max(pk, S.peak * 0.9);
      S.bar.style.width =
        Math.max(0, Math.min(100, ((20 * Math.log10(S.peak + 1e-6) + 60) / 60) * 100)) + '%';
    });
  renderer.render(scene, camera);
  const rMs = performance.now() - t0;
  smoothRenderMs += (rMs - smoothRenderMs) * 0.1;
  labPerf.fps = 1000 / smoothDt;
  labPerf.renderMs = smoothRenderMs;
  labPerf.drawCalls = renderer.info.render.calls;
  labPerf.triangles = renderer.info.render.triangles;
}
requestAnimationFrame(frame);
