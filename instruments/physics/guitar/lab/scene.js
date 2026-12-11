// Structured 3D scene builder for the Guitar Physics Lab.
// Separates visual craft (procedural wood, luthier details, dynamic lighting, studio)
// from the physics/audio/control loop in main.js, while staying >= 120 FPS.
import * as THREE from 'three';
import { loadStudioTextures } from './textures.js';

/**
 * Structure Map: every visual component in the 3D lab and the engine/physics/interaction objects it ties into.
 */
export const STRUCTURE_MAP = Object.freeze({
  rendererAndLighting: {
    visuals: [
      'ACESFilmic tone-mapped sRGB renderer with MSAA',
      'Procedural studio PMREM environment map',
      'Shadow-casting warm key light + overhead practical lamp + cool rim light + acoustic-reactive bounce',
    ],
    tiesTo: ['canvas#view', 'camera', 'OrbitControls', 'state.q (top-plate RMS)'],
  },
  studioRoom: {
    visuals: [
      'Herringbone parquet floor',
      'Dithered matte plaster walls & acoustic ceiling',
      'Framed woven-fabric absorber panels',
      'Full-width velvet stage curtain lit by three spots, woven circular rug, wooden-leg cushioned stool, pendant lamp',
    ],
    tiesTo: ['ROOM.size', 'SURFACES'],
  },
  guitarBody: {
    visuals: [
      'Bookmatched Sitka spruce soundboard (grain, medullary silking, French-polish clearcoat)',
      'Indian rosewood sides & back with recessed soundhole interior & luthier label',
      'Cream/rosewood body binding & purfling along exact outline',
      'Traditional Spanish mosaic soundhole rosette',
    ],
    tiesTo: ['GUITAR basis matrix', 'body.outline', 'body.air.{x_hole, r_hole}', 'topAt(ev)'],
  },
  guitarHardwareAndNeck: {
    visuals: [
      'Contoured rosewood classical bridge, tie-block inlay, 6 string tie-wraps, bone saddle',
      'Spanish cedar neck with carved heel cap',
      'Ebony fingerboard, 19 instanced crowned nickel-silver frets, bone nut',
      'Mother-of-pearl fret & side dot markers',
      'Slotted classical headstock, rosewood faceplate, 6 instanced pearloid rollers & brass tuners',
    ],
    tiesTo: ['body.x_saddle', 'body.saddle_y', 'NUT_X', 'SCALE', 'NFRETS', 'fretX(f)', 'stringAt(ev)'],
  },
  physicsOverlays: {
    visuals: [
      '6 Line2 strings (nylon trebles + bronze-wound basses)',
      'Real-time top-plate modal vibration heatmap',
      'Active fretting fingertips, travelling kinematic hand dots, tap ring',
    ],
    tiesTo: ['state.strings', 'state.q + body.viz', 'state.fingers', 'state.hands', 'exS', 'exP'],
  },
  microphones: {
    visuals: [
      '4 condenser mics with metallic grille mesh, brass collar, shock-mount ring',
      'Boom stand poles with weighted floor bases & floating crisp labels',
    ],
    tiesTo: ['mics (defaultMics)', 'TransformControls', 'selectMic', 'aimMic', 'requestIR', 'desk strips'],
  },
});

function stdMat(params) {
  return new THREE.MeshStandardMaterial({ dithering: true, ...params });
}

function physMat(params) {
  return new THREE.MeshPhysicalMaterial({ dithering: true, ...params });
}

/**
 * Bake a lightweight studio softbox environment map once at startup (0 per-frame cost).
 */
function buildStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x1b1714);

  const addPanel = (color, intensity, w, h, pos, rot) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: THREE.DoubleSide,
      }),
    );
    m.position.set(...pos);
    m.rotation.set(...rot);
    envScene.add(m);
  };

  // Warm overhead softbox
  addPanel(0xffe7c4, 3.2, 3.5, 2.5, [0, 3.5, 0.5], [Math.PI / 2, 0, 0]);
  // Warm key window on front-right
  addPanel(0xfff0d4, 2.6, 2.6, 2.2, [3.2, 1.5, 2.8], [0, -Math.PI * 0.72, 0]);
  // Cool fill softbox on left
  addPanel(0x9bb5d4, 1.3, 2.4, 2.0, [-3.4, 1.4, 1.5], [0, Math.PI * 0.55, 0]);
  // Subtle warm floor bounce
  addPanel(0x6e4a2b, 0.7, 5, 5, [0, -2.5, 0], [-Math.PI / 2, 0, 0]);

  const rt = pmrem.fromScene(envScene, 0.04);
  envScene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
  pmrem.dispose();
  return rt.texture;
}

/**
 * Dynamic lighting rig: tight shadow frustum on key light + practical lamp + cool rim + acoustic bounce.
 */
function buildLighting(scene, focusWorld) {
  const hemi = new THREE.HemisphereLight(0xfff0da, 0x2b1f16, 0.5);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff1dc, 1.65);
  key.position.set(3.45, 2.55, 3.4);
  key.target.position.set(focusWorld[0], focusWorld[1], focusWorld[2]);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.8;
  key.shadow.camera.far = 7.0;
  const d = 1.35;
  key.shadow.camera.left = -d;
  key.shadow.camera.right = d;
  key.shadow.camera.top = d;
  key.shadow.camera.bottom = -d;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.012;
  scene.add(key, key.target);

  // Practical warm studio lamp overhead-left
  const lamp = new THREE.PointLight(0xffc985, 5.2, 6.5, 1.7);
  lamp.position.set(1.35, 2.38, 2.35);
  scene.add(lamp);

  // Cool rim light from behind-left to separate silhouette, frets & strings
  const rim = new THREE.DirectionalLight(0xaac4e6, 0.75);
  rim.position.set(0.6, 2.1, 0.35);
  rim.target.position.set(focusWorld[0], focusWorld[1], focusWorld[2]);
  scene.add(rim, rim.target);

  // Subtle acoustic-reactive warm bounce near the soundboard
  const bounce = new THREE.PointLight(0xffbe73, 0.22, 1.8, 2);
  bounce.position.set(focusWorld[0] + 0.35, focusWorld[1] - 0.45, focusWorld[2] + 0.42);
  scene.add(bounce);

  // Warm stage spots grazing down the curtain from the rail
  for (const x of [0.75, 2.5, 4.25]) {
    const spot = new THREE.SpotLight(0xffc88a, 10, 4.5, 0.42, 0.95, 1.4);
    spot.position.set(x, 2.75, 0.95);
    spot.target.position.set(x, 0.9, 0.05);
    scene.add(spot, spot.target);
  }

  let smoothEnergy = 0;
  function updateLighting(now, plateRms = 0) {
    // Gentle living warmth on the practical lamp + subtle acoustic response from top plate
    const breath = Math.sin(now * 0.0014) * 0.08;
    lamp.intensity = 5.2 + breath;

    const targetE = Math.min(1, Math.sqrt(plateRms / 3.5e-6));
    smoothEnergy += (targetE - smoothEnergy) * 0.14;
    bounce.intensity = 0.22 + smoothEnergy * 0.65;
  }

  return { key, lamp, rim, bounce, updateLighting };
}

/**
 * A velvet stage curtain over the whole z = 0 wall: one sheet of cloth gathered into uneven folds,
 * tight at the top and looser toward the floor (real CC0 velvet + normal map).
 */
function buildCurtain(Lx, Ly, tex) {
  const COLS = 900,
    ROWS = 36;
  const geo = new THREE.PlaneGeometry(Lx, Ly, COLS, ROWS);
  const pos = geo.attributes.position;
  const shade = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const down = 0.5 - pos.getY(i) / Ly; // 0 at the rail, 1 at the floor
    // how far along the cloth: wandering, so that no two folds are the same width
    const u = x + 0.055 * Math.sin(x * 4.3 + 1) + 0.03 * Math.sin(x * 9.7 + 2.2 + down * 0.9);
    const main = Math.sin(u * 34 + 0.5 * Math.sin(down * 2.2 + x * 1.7));
    const small = Math.sin(u * 71 + 1.3 + down * 1.1);
    // rounded outward folds, narrower valleys
    const fold = 1 - Math.pow(0.5 - 0.5 * main, 1.6);
    const size = (0.75 + 0.25 * Math.sin(x * 2.9 + 0.6)) * (0.7 + 0.45 * down);
    pos.setZ(i, 0.11 * size * fold + 0.011 * small * (0.4 + down));
    // the valleys see less light
    const open = 0.2 + 0.8 * Math.pow(Math.max(0, Math.min(1, fold)), 1.15);
    shade[3 * i] = shade[3 * i + 1] = shade[3 * i + 2] = open;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  geo.computeVertexNormals();
  const cloth = new THREE.Mesh(
    geo,
    physMat({
      color: 0x86171d,
      vertexColors: true,
      map: tex.velvet.map,
      normalMap: tex.velvet.normalMap,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.95,
      envMapIntensity: 0.25,
      sheen: 0.4,
      sheenColor: new THREE.Color(0xff6a52),
      sheenRoughness: 0.42,
      side: THREE.DoubleSide,
    }),
  );
  cloth.position.set(Lx / 2, Ly / 2, 0.05);
  return cloth;
}

/**
 * Treated studio room matching ROOM.size and SURFACES in studio.js.
 */
function buildRoom(scene, ROOM, tex) {
  const [Lx, Ly, Lz] = ROOM.size;
  const wallMat = (color, roughness = 0.94) =>
    stdMat({
      color,
      map: tex.plaster.map,
      normalMap: tex.plaster.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      side: THREE.BackSide,
      roughness,
      metalness: 0,
    });

  const floorMat = stdMat({
    map: tex.floor.map,
    normalMap: tex.floor.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.72,
    side: THREE.BackSide,
  });

  const roomBox = new THREE.Mesh(new THREE.BoxGeometry(Lx, Ly, Lz), [
    wallMat(0x5b534c),
    wallMat(0x5b534c),
    wallMat(0x3f3a35, 0.98),
    floorMat,
    wallMat(0x504943),
    wallMat(0x5f4e47),
  ]);
  roomBox.position.set(Lx / 2, Ly / 2, Lz / 2);
  roomBox.receiveShadow = true;
  scene.add(roomBox);

  // Baseboard trim around the floor perimeter
  const trimMat = stdMat({
    color: 0x6b452c,
    map: tex.cedar.map,
    bumpMap: tex.cedar.bumpMap,
    bumpScale: 0.002,
    roughness: 0.68,
  });
  const addTrim = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.09, d), trimMat);
    m.position.set(x, 0.045, z);
    m.receiveShadow = true;
    scene.add(m);
  };
  addTrim(Lx, 0.025, Lx / 2, 0.0125);
  addTrim(Lx, 0.025, Lx / 2, Lz - 0.0125);
  addTrim(0.025, Lz, 0.0125, Lz / 2);
  addTrim(0.025, Lz, Lx - 0.0125, Lz / 2);

  // Framed fabric acoustic absorber panels (real CC0 woven fabric + normal map)
  const fabricMat = stdMat({
    color: 0x3a4d52,
    map: tex.fabric.map,
    normalMap: tex.fabric.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.96,
  });
  const frameMat = stdMat({
    color: 0x5c3a25,
    map: tex.cedar.map,
    roughness: 0.62,
  });
  const addPanel = (w, h, x, y, z, ry) => {
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.085), fabricMat);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.065), frameMat);
    frame.position.z = -0.012;
    core.receiveShadow = true;
    g.add(frame, core);
    g.position.set(x, y, z);
    g.rotation.y = ry;
    scene.add(g);
  };
  for (const z of [0.8, 2.0, 3.2]) {
    addPanel(0.9, 1.5, 0.05, 1.35, z, Math.PI / 2);
    addPanel(0.9, 1.5, Lx - 0.05, 1.35, z, -Math.PI / 2);
  }
  for (const x of [1.0, 2.5, 4.0]) addPanel(1.0, 1.5, x, 1.35, Lz - 0.05, Math.PI);

  scene.add(buildCurtain(Lx, Ly, tex));

  // Woven studio rug (real CC0 carpet fiber + normal map)
  const rug = new THREE.Mesh(
    new THREE.CylinderGeometry(1.25, 1.26, 0.008, 56),
    stdMat({
      color: 0x8a3a33,
      map: tex.carpet.map,
      normalMap: tex.carpet.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.96,
    }),
  );
  rug.position.set(2.3, 0.004, 1.5);
  rug.receiveShadow = true;
  scene.add(rug);

  // Cushioned studio stool with real leather seat, wooden legs and brass footrest ring
  const stool = new THREE.Group();
  stool.name = 'stool';
  const seat = new THREE.Mesh(
    new THREE.CylinderGeometry(0.175, 0.17, 0.075, 28),
    stdMat({
      color: 0x998c80,
      map: tex.leather.map,
      normalMap: tex.leather.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 0.56,
    }),
  );
  seat.position.y = 0.49;
  seat.castShadow = true;
  seat.receiveShadow = true;
  stool.add(seat);

  const legMat = stdMat({ color: 0x70482e, map: tex.cedar.map, roughness: 0.58 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.011, 0.49, 10), legMat);
    leg.position.set(Math.cos(a) * 0.13, 0.24, Math.sin(a) * 0.13);
    leg.rotation.z = Math.cos(a) * 0.09;
    leg.rotation.x = -Math.sin(a) * 0.09;
    leg.castShadow = true;
    stool.add(leg);
  }
  const footRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.135, 0.007, 8, 28),
    stdMat({ color: 0xa9854a, roughness: 0.35, metalness: 0.75 }),
  );
  footRing.rotation.x = Math.PI / 2;
  footRing.position.y = 0.16;
  stool.add(footRing);
  stool.position.set(2.3, 0, 1.02);
  scene.add(stool);

  // Overhead studio pendant lamp matching the practical PointLight
  const lampGroup = new THREE.Group();
  const cord = new THREE.Mesh(
    new THREE.CylinderGeometry(0.004, 0.004, 0.42, 8),
    stdMat({ color: 0x1a1715, roughness: 0.9 }),
  );
  cord.position.y = 0.21;
  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.14, 24, 1, true),
    stdMat({ color: 0x24201c, roughness: 0.45, metalness: 0.55, side: THREE.DoubleSide }),
  );
  shade.position.y = -0.02;
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.036, 14, 10),
    new THREE.MeshBasicMaterial({ color: 0xffe4b5 }),
  );
  bulb.position.y = -0.06;
  lampGroup.add(cord, shade, bulb);
  lampGroup.position.set(1.35, 2.44, 2.35);
  scene.add(lampGroup);
}

/**
 * Build the classical guitar in its exact local coordinate frame.
 */
function buildGuitar(scene, body, { NUT_X, NFRETS, fretX, GUITAR }, tex) {
  const guitar = new THREE.Group();
  guitar.matrixAutoUpdate = false;
  guitar.matrix
    .makeBasis(
      new THREE.Vector3(...GUITAR.ex),
      new THREE.Vector3(...GUITAR.ey),
      new THREE.Vector3(...GUITAR.ez),
    )
    .setPosition(...GUITAR.origin);
  scene.add(guitar);

  const ox = body.outline.x;
  const hw = body.outline.hw;
  const maxX = ox[ox.length - 1];
  let maxHw = 0;
  for (let i = 0; i < hw.length; i++) if (hw[i] > maxHw) maxHw = hw[i];

  // Outer guitar body silhouette (closed smooth polygon)
  const makeBodyShape = (withHole) => {
    const s = new THREE.Shape();
    s.moveTo(ox[0], 0);
    for (let i = 0; i < ox.length; i++) s.lineTo(ox[i], hw[i]);
    for (let i = ox.length - 1; i >= 0; i--) s.lineTo(ox[i], -hw[i]);
    s.closePath();
    if (withHole) {
      const hole = new THREE.Path();
      hole.absarc(body.air.x_hole, 0, body.air.r_hole, 0, Math.PI * 2, true);
      s.holes.push(hole);
    }
    return s;
  };

  // 1. Bookmatched Sitka spruce top cap at z = 0 with normalized UVs centered on y = 0
  const topGeo = new THREE.ShapeGeometry(makeBodyShape(true), 48);
  const tPos = topGeo.attributes.position;
  const tUv = topGeo.attributes.uv;
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const y = tPos.getY(i);
    tUv.setXY(i, x / maxX, (y + maxHw) / (2 * maxHw));
  }
  tUv.needsUpdate = true;

  const spruceMat = physMat({
    map: tex.spruce.map,
    bumpMap: tex.spruce.bumpMap,
    bumpScale: 0.0009,
    roughnessMap: tex.spruce.roughnessMap,
    roughness: 0.62,
    metalness: 0.0,
    clearcoat: 0.14,
    clearcoatRoughness: 0.5,
    envMapIntensity: 0.72,
  });
  const topMesh = new THREE.Mesh(topGeo, spruceMat);
  topMesh.receiveShadow = true;
  guitar.add(topMesh);

  // 2. Rosewood sides & back (extruded from z = -0.095 to z = -0.0005)
  const rosewoodMat = physMat({
    map: tex.rosewood.map,
    bumpMap: tex.rosewood.bumpMap,
    bumpScale: 0.0022,
    roughness: 0.34,
    metalness: 0.0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.2,
    side: THREE.DoubleSide,
  });
  const bodyGeo = new THREE.ExtrudeGeometry(makeBodyShape(true), {
    depth: 0.0942,
    bevelEnabled: false,
    curveSegments: 48,
  });
  // Scale ExtrudeGeometry UVs so rosewood grain wraps naturally along sides & back
  const bUv = bodyGeo.attributes.uv;
  for (let i = 0; i < bUv.count; i++) {
    bUv.setXY(i, bUv.getX(i) * 2.4, bUv.getY(i) * 2.4);
  }
  bUv.needsUpdate = true;
  const bodyShell = new THREE.Mesh(bodyGeo, [
    stdMat({ color: 0x26150c, roughness: 0.9, side: THREE.DoubleSide }), // inner/back faces
    rosewoodMat, // side ribs
  ]);
  bodyShell.position.z = -0.095;
  bodyShell.castShadow = true;
  bodyShell.receiveShadow = true;
  guitar.add(bodyShell);

  // Solid rosewood backplate (closes the soundhole on the back at z = -0.0952)
  const backGeo = new THREE.ShapeGeometry(makeBodyShape(false), 48);
  const bkUv = backGeo.attributes.uv;
  for (let i = 0; i < bkUv.count; i++) {
    bkUv.setXY(i, bkUv.getX(i) * 2.4, bkUv.getY(i) * 2.4);
  }
  bkUv.needsUpdate = true;
  const backPlate = new THREE.Mesh(backGeo, rosewoodMat);
  backPlate.position.z = -0.0952;
  backPlate.rotation.y = Math.PI; // flip normal to -Z
  // Wait: flipping around Y mirrors X! Instead just use DoubleSide or BackSide without rotation.
  backPlate.rotation.y = 0;
  guitar.add(backPlate);

  // Dark acoustic interior & vintage luthier label visible through the soundhole
  const interiorBack = new THREE.Mesh(
    new THREE.CircleGeometry(body.air.r_hole * 2.1, 32),
    stdMat({ color: 0x1a0f08, roughness: 0.96 }),
  );
  interiorBack.position.set(body.air.x_hole, 0, -0.092);
  guitar.add(interiorBack);

  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(0.068, 0.05),
    stdMat({ map: tex.label, roughness: 0.88 }),
  );
  label.position.set(body.air.x_hole + 0.004, 0, -0.091);
  label.name = 'label';
  guitar.add(label);

  // Soundhole inner bevel lip (dark ebony ring inside the cut)
  const holeLip = new THREE.Mesh(
    new THREE.CylinderGeometry(body.air.r_hole, body.air.r_hole, 0.0045, 48, 1, true),
    stdMat({ color: 0x2a180d, roughness: 0.75, side: THREE.DoubleSide }),
  );
  holeLip.rotation.x = Math.PI / 2;
  holeLip.position.set(body.air.x_hole, 0, -0.0022);
  guitar.add(holeLip);

  // 3. Cream/maple body binding & dark purfling around the exact top & back outline
  const outlinePts = [];
  for (let i = 0; i < ox.length; i++) outlinePts.push(new THREE.Vector3(ox[i], hw[i], 0));
  for (let i = ox.length - 1; i >= 0; i--) outlinePts.push(new THREE.Vector3(ox[i], -hw[i], 0));
  const outlineCurve = new THREE.CatmullRomCurve3(outlinePts, true);
  const bindingMat = stdMat({ color: 0xe6d3ad, roughness: 0.35 });
  const topBinding = new THREE.Mesh(new THREE.TubeGeometry(outlineCurve, 140, 0.0019, 6, true), bindingMat);
  topBinding.position.z = -0.0005;
  guitar.add(topBinding);

  const backBinding = new THREE.Mesh(new THREE.TubeGeometry(outlineCurve, 120, 0.0018, 6, true), bindingMat);
  backBinding.position.z = -0.0948;
  guitar.add(backBinding);

  // 4. Traditional Spanish mosaic rosette
  const rInner = body.air.r_hole;
  const rOuter = body.air.r_hole + 0.0145;
  const rosetteGeo = new THREE.RingGeometry(rInner, rOuter, 64, 1);
  // Planar UVs so the circular rosette texture maps 1:1 onto the ring
  const rPos = rosetteGeo.attributes.position;
  const rUv = rosetteGeo.attributes.uv;
  for (let i = 0; i < rPos.count; i++) {
    const x = rPos.getX(i);
    const y = rPos.getY(i);
    rUv.setXY(i, x / (2 * rOuter) + 0.5, y / (2 * rOuter) + 0.5);
  }
  rUv.needsUpdate = true;
  const rosette = new THREE.Mesh(
    rosetteGeo,
    stdMat({ map: tex.rosette, transparent: true, alphaTest: 0.1, roughness: 0.35 }),
  );
  rosette.position.set(body.air.x_hole, 0, 0.00035);
  rosette.receiveShadow = true;
  guitar.add(rosette);

  // 5. Contoured classical rosewood bridge, tie-block inlay, tie-loops, and bone saddle
  const bridgeMat = physMat({
    map: tex.rosewood.map,
    bumpMap: tex.rosewood.bumpMap,
    bumpScale: 0.0012,
    roughness: 0.38,
    clearcoat: 0.35,
  });
  const boneMat = stdMat({ color: 0xf3ead6, roughness: 0.32 });
  const bridgeGroup = new THREE.Group();
  bridgeGroup.position.set(body.x_saddle, 0, 0);

  // Base wings
  const wings = new THREE.Mesh(new THREE.BoxGeometry(0.029, 0.184, 0.0048), bridgeMat);
  wings.position.set(0.003, 0, 0.0024);
  wings.castShadow = true;
  wings.receiveShadow = true;
  bridgeGroup.add(wings);

  // Raised center tie-block
  const tieBlock = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.088, 0.0085), bridgeMat);
  tieBlock.position.set(0.004, 0, 0.0043);
  tieBlock.castShadow = true;
  tieBlock.receiveShadow = true;
  bridgeGroup.add(tieBlock);

  // Decorative cream/ebony tie-block top inlay strip
  const tieInlay = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.084, 0.001), boneMat);
  tieInlay.position.set(0.011, 0, 0.0087);
  bridgeGroup.add(tieInlay);

  // Bone saddle (matches physics string height z = 0.0118)
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.0028, 0.082, 0.0042), boneMat);
  saddle.position.set(0, 0, 0.0098);
  saddle.castShadow = true;
  bridgeGroup.add(saddle);

  // 6 tiny nylon/bronze string tie-wraps behind the saddle
  const tieWrapGeo = new THREE.CylinderGeometry(0.0014, 0.0014, 0.013, 6);
  tieWrapGeo.rotateZ(Math.PI / 2);
  for (let s = 0; s < 6; s++) {
    const wrap = new THREE.Mesh(
      tieWrapGeo,
      stdMat({ color: s < 3 ? 0xeae0cc : 0xc8944c, roughness: 0.4, metalness: s < 3 ? 0.05 : 0.65 }),
    );
    wrap.position.set(0.0105, body.saddle_y[s], 0.0092);
    bridgeGroup.add(wrap);
  }
  guitar.add(bridgeGroup);

  // 6. Spanish cedar neck + heel cap (real wood grain)
  const cedarMat = stdMat({
    color: 0xd9a882,
    map: tex.cedar.map,
    bumpMap: tex.cedar.bumpMap,
    bumpScale: 0.0018,
    roughness: 0.54,
  });
  // Rounded D-profile neck shaft using scaled half-cylinder + flat back seam
  const neckLen = 0.345;
  const neckMesh = new THREE.Mesh(new THREE.BoxGeometry(neckLen, 0.052, 0.02), cedarMat);
  neckMesh.position.set(NUT_X + neckLen / 2 - 0.012, 0, -0.011);
  neckMesh.castShadow = true;
  neckMesh.receiveShadow = true;
  guitar.add(neckMesh);

  // Carved Spanish neck heel where neck meets the body
  const heel = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.018, 0.082, 16), cedarMat);
  heel.rotation.x = Math.PI / 2;
  heel.position.set(-0.008, 0, -0.052);
  heel.castShadow = true;
  guitar.add(heel);

  const heelCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0185, 0.004, 16), rosewoodMat);
  heelCap.rotation.x = Math.PI / 2;
  heelCap.position.set(-0.008, 0, -0.094);
  guitar.add(heelCap);

  // 7. Ebony fingerboard (real CC0 wood + OpenGL normal map)
  const ebonyMat = stdMat({
    color: 0x9a8d84,
    map: tex.ebony.map,
    normalMap: tex.ebony.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.5,
  });
  const fbLen = fretX(NFRETS) + 0.012;
  const fb = new THREE.Mesh(new THREE.BoxGeometry(fbLen, 0.058, 0.006), ebonyMat);
  fb.position.set(NUT_X + fbLen / 2, 0, 0.003);
  fb.castShadow = true;
  fb.receiveShadow = true;
  guitar.add(fb);

  // 8. 19 crowned nickel-silver frets (1 InstancedMesh = 1 draw call!)
  const fretGeo = new THREE.CylinderGeometry(0.0011, 0.0013, 0.058, 8);
  const fretMat = stdMat({ color: 0xd9d3c6, roughness: 0.22, metalness: 0.88 });
  const fretInst = new THREE.InstancedMesh(fretGeo, fretMat, NFRETS);
  const dummy = new THREE.Object3D();
  for (let f = 1; f <= NFRETS; f++) {
    dummy.position.set(NUT_X + fretX(f), 0, 0.0063);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 0.72);
    dummy.updateMatrix();
    fretInst.setMatrixAt(f - 1, dummy.matrix);
  }
  fretInst.instanceMatrix.needsUpdate = true;
  guitar.add(fretInst);

  // 9. Mother-of-pearl fret inlays + bass-side position dots
  const pearlMat = physMat({ color: 0xf4eee0, roughness: 0.18, metalness: 0.15, clearcoat: 0.8 });
  const dotGeo = new THREE.CircleGeometry(0.0028, 16);
  const sideDotGeo = new THREE.SphereGeometry(0.0014, 8, 6);
  for (const f of [5, 7, 9, 12]) {
    const fx = NUT_X + (fretX(f) + fretX(f - 1)) / 2;
    if (f === 12) {
      for (const dy of [-0.012, 0.012]) {
        const d = new THREE.Mesh(dotGeo, pearlMat);
        d.position.set(fx, dy, 0.00615);
        guitar.add(d);
      }
    } else {
      const d = new THREE.Mesh(dotGeo, pearlMat);
      d.position.set(fx, 0, 0.00615);
      guitar.add(d);
    }
    // Bass-side edge marker dot (visible from player angle)
    const sd = new THREE.Mesh(sideDotGeo, pearlMat);
    sd.position.set(fx, 0.0294, 0.0032);
    guitar.add(sd);
  }

  // 10. Bone nut at NUT_X
  const nut = new THREE.Mesh(new THREE.BoxGeometry(0.0052, 0.053, 0.0042), boneMat);
  nut.position.set(NUT_X - 0.0026, 0, 0.0075);
  nut.castShadow = true;
  guitar.add(nut);

  // 11. Slotted classical headstock (angles backward from the nut)
  const headGroup = new THREE.Group();
  headGroup.position.set(NUT_X - 0.005, 0, -0.004);
  headGroup.rotation.y = -0.22;

  const hLen = 0.172;
  const hHalfW = 0.036;
  const headShape = new THREE.Shape();
  headShape.moveTo(0, -0.027);
  headShape.lineTo(-hLen + 0.012, -hHalfW);
  headShape.quadraticCurveTo(-hLen - 0.006, 0, -hLen + 0.012, hHalfW);
  headShape.lineTo(0, 0.027);
  headShape.closePath();

  // Two authentic classical guitar tuning slots
  for (const sy of [-0.0155, 0.0155]) {
    const slot = new THREE.Path();
    slot.moveTo(-0.028, sy - 0.0065);
    slot.lineTo(-0.138, sy - 0.0065);
    slot.lineTo(-0.138, sy + 0.0065);
    slot.lineTo(-0.028, sy + 0.0065);
    slot.closePath();
    headShape.holes.push(slot);
  }

  const headCore = new THREE.Mesh(
    new THREE.ExtrudeGeometry(headShape, {
      depth: 0.016,
      bevelEnabled: true,
      bevelThickness: 0.0012,
      bevelSize: 0.001,
      bevelSegments: 2,
    }),
    [rosewoodMat, cedarMat],
  );
  headCore.position.z = -0.014;
  headCore.castShadow = true;
  headCore.receiveShadow = true;
  headGroup.add(headCore);

  // 6 pearloid tuning rollers inside the two slots (instanced)
  const rollerGeo = new THREE.CylinderGeometry(0.0046, 0.0046, 0.028, 12);
  const rollerMat = stdMat({ color: 0xeee5d2, roughness: 0.28, metalness: 0.08 });
  const rollerInst = new THREE.InstancedMesh(rollerGeo, rollerMat, 6);
  const brassMat = stdMat({ color: 0xc8a252, roughness: 0.26, metalness: 0.85 });
  const buttonGeo = new THREE.BoxGeometry(0.015, 0.006, 0.02);
  const buttonInst = new THREE.InstancedMesh(buttonGeo, pearlMat, 6);

  const shaftGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 0.016, 10);
  const slotXs = [-0.048, -0.083, -0.118];
  let idx = 0;
  for (const side of [-1, 1]) {
    // Brass side tuner plate
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.0022, 0.013), brassMat);
    plate.position.set(-0.083, side * (hHalfW - 0.001), -0.006);
    headGroup.add(plate);

    for (const rx of slotXs) {
      // Roller spanning the slot along Y
      dummy.position.set(rx, side * 0.0155, -0.006);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      rollerInst.setMatrixAt(idx, dummy.matrix);

      // Brass shaft from the plate to the button
      const shaft = new THREE.Mesh(shaftGeo, brassMat);
      shaft.position.set(rx, side * (hHalfW + 0.007), -0.006);
      headGroup.add(shaft);

      // Pearloid tuning button protruding outward on Y
      dummy.position.set(rx, side * (hHalfW + 0.016), -0.006);
      dummy.rotation.set(0.35 * side, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      buttonInst.setMatrixAt(idx, dummy.matrix);
      idx++;
    }
  }
  rollerInst.instanceMatrix.needsUpdate = true;
  buttonInst.instanceMatrix.needsUpdate = true;
  headGroup.add(rollerInst, buttonInst);

  guitar.add(headGroup);
  return guitar;
}

/**
 * Build the 4 condenser microphones with grille texture, shock-mount ring, boom stand, and floating labels.
 */
function buildMics(scene, mics, tex) {
  const bodyMat = stdMat({ color: 0x26292e, roughness: 0.34, metalness: 0.78 });
  const brassMat = stdMat({ color: 0xc9a356, roughness: 0.28, metalness: 0.86 });
  const grilleMat = stdMat({
    color: 0xaeb4bc,
    bumpMap: tex.micGrille,
    bumpScale: 0.003,
    roughness: 0.38,
    metalness: 0.85,
  });
  const standMat = stdMat({ color: 0x1e1d1c, roughness: 0.55, metalness: 0.65 });

  const micObjs = mics.map((M) => {
    const g = new THREE.Group();

    const bodyM = new THREE.Mesh(new THREE.CylinderGeometry(0.0112, 0.0102, 0.112, 18), bodyMat);
    bodyM.position.y = -0.062;
    bodyM.castShadow = true;

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.0118, 0.0118, 0.009, 18), brassMat);
    collar.position.y = -0.004;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.0126, 18, 14), grilleMat);
    head.scale.set(1, 1.25, 1);
    head.position.y = 0.01;
    head.castShadow = true;

    const shockRing = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0022, 8, 24), standMat);
    shockRing.rotation.x = Math.PI / 2;
    shockRing.position.y = -0.055;

    g.add(bodyM, collar, head, shockRing);

    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 8, 6),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    g.add(hit);
    hit.userData.mic = M;
    scene.add(g);

    // Sleek vertical stand pole + weighted floor base
    const standPole = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.007, 1, 10), standMat);
    standPole.castShadow = true;
    scene.add(standPole);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.125, 0.018, 20), standMat);
    base.receiveShadow = true;
    scene.add(base);

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const x = c.getContext('2d');
    x.font = '600 32px system-ui';
    x.fillStyle = '#f2e8d9';
    x.shadowColor = 'rgba(0,0,0,0.85)';
    x.shadowBlur = 8;
    x.textAlign = 'center';
    x.fillText(M.name, 128, 42);
    const labelTex = new THREE.CanvasTexture(c);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: labelTex, depthTest: false, transparent: true }),
    );
    label.scale.set(0.24, 0.06, 1);
    scene.add(label);

    return { M, g, hit, standPole, base, label };
  });

  const up = new THREE.Vector3(0, 1, 0);
  const axisVec = new THREE.Vector3();
  function placeMic(o) {
    const { M, g, standPole, base, label } = o;
    g.position.set(M.pos[0], M.pos[1], M.pos[2]);
    axisVec.set(M.axis[0], M.axis[1], M.axis[2]);
    g.quaternion.setFromUnitVectors(up, axisVec);
    const h = Math.max(0.05, M.pos[1] - 0.04);
    standPole.scale.set(1, h, 1);
    standPole.position.set(M.pos[0], h / 2, M.pos[2]);
    base.position.set(M.pos[0], 0.009, M.pos[2]);
    label.position.set(M.pos[0], M.pos[1] + 0.095, M.pos[2]);
  }
  micObjs.forEach(placeMic);

  return { micObjs, placeMic };
}

/**
 * Main entry point: configures renderer, builds envMap, lighting, room, guitar, and mics.
 */
export async function buildStudioScene({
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
}) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene.background = new THREE.Color(0x120f0d);
  scene.environment = buildStudioEnvironment(renderer);

  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tex = await loadStudioTextures(anisotropy);

  const lighting = buildLighting(scene, holeW);
  buildRoom(scene, ROOM, tex);
  const guitar = buildGuitar(scene, body, { NUT_X, SCALE, NFRETS, fretX, GUITAR }, tex);
  const { micObjs, placeMic } = buildMics(scene, mics, tex);

  return { guitar, micObjs, placeMic, updateLighting: lighting.updateLighting };
}
