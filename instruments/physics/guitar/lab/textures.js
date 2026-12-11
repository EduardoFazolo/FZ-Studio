// Real photographic PBR textures (from ./textures/) + luthier detail maps (rosette, label, mic grille).
// All loaded once at startup with mipmaps + anisotropy for 120+ FPS rendering.
import * as THREE from 'three';

const TEX_BASE = new URL('./textures/', import.meta.url);

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function configureTexture(
  tex,
  { srgb = true, repeat = [1, 1], anisotropy = 8, wrap = THREE.RepeatWrapping } = {},
) {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(new Error(`Failed to load texture ${file}: ${e}`));
    img.src = new URL(file, TEX_BASE).href;
  });
}

function loadTex(loader, file, opts) {
  return new Promise((resolve, reject) => {
    loader.load(
      new URL(file, TEX_BASE).href,
      (tex) => resolve(configureTexture(tex, opts)),
      undefined,
      (err) => reject(err),
    );
  });
}

/**
 * Derive bookmatched Sitka spruce top (albedo + bump + roughness) from real wood_grain.png.
 * U runs along guitar X (0 = neck joint, 1 = tail).
 * V runs across guitar Y (0.5 = bookmatch center seam).
 */
function buildSpruceFromWood(img, anisotropy) {
  const W = 1024;
  const H = 1024;
  const [srcC, sCtx] = makeCanvas(W, H);
  // Tile 2x along X and 2x along Y, mirrored across y = H/2 for authentic luthier bookmatch
  sCtx.save();
  sCtx.drawImage(img, 0, 0, W / 2, H / 2);
  sCtx.drawImage(img, W / 2, 0, W / 2, H / 2);
  sCtx.translate(0, H);
  sCtx.scale(1, -1);
  sCtx.drawImage(img, 0, 0, W / 2, H / 2);
  sCtx.drawImage(img, W / 2, 0, W / 2, H / 2);
  sCtx.restore();

  const src = sCtx.getImageData(0, 0, W, H).data;
  const [albedoC, aCtx] = makeCanvas(W, H);
  const [bumpC, bCtx] = makeCanvas(W, H);
  const [roughC, rCtx] = makeCanvas(W, H);
  const aImg = aCtx.createImageData(W, H);
  const bImg = bCtx.createImageData(W, H);
  const rImg = rCtx.createImageData(W, H);
  const aDat = aImg.data;
  const bDat = bImg.data;
  const rDat = rImg.data;

  const half = H * 0.5;
  for (let y = 0; y < H; y++) {
    const dyNorm = Math.abs(y - half) / half;
    const sideShift = y < half ? 1.012 : 0.988;
    const seamDark = Math.abs(y - half) < 1.1 ? 0.93 : 1.0;

    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      // Extract real wood grain luminance (0..1) from the warm photograph
      const lum = (src[i] * 0.55 + src[i + 1] * 0.35 + src[i + 2] * 0.1) / 255;
      // Stretch contrast gently around real wood mean (~0.32)
      const g = Math.max(0, Math.min(1, (lum - 0.14) / 0.36));

      const u = x / W;
      const edge = Math.hypot((u - 0.48) * 1.12, dyNorm * 0.95);
      const vignette = 1 - Math.max(0, edge - 0.56) * 0.24;

      // Lift real wood fiber grain into natural golden-honey European/Sitka spruce
      const r = (178 + g * 58) * sideShift * seamDark * vignette;
      const gr = (132 + g * 56) * sideShift * seamDark * vignette;
      const bl = (78 + g * 44) * sideShift * seamDark * vignette;

      aDat[i] = Math.max(0, Math.min(255, r));
      aDat[i + 1] = Math.max(0, Math.min(255, gr));
      aDat[i + 2] = Math.max(0, Math.min(255, bl));
      aDat[i + 3] = 255;

      const bVal = Math.max(0, Math.min(255, 96 + g * 88));
      bDat[i] = bDat[i + 1] = bDat[i + 2] = bVal;
      bDat[i + 3] = 255;

      const rVal = Math.max(55, Math.min(150, 128 - g * 52));
      rDat[i] = rDat[i + 1] = rDat[i + 2] = rVal;
      rDat[i + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), {
      srgb: true,
      anisotropy,
      wrap: THREE.ClampToEdgeWrapping,
    }),
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpC), {
      srgb: false,
      anisotropy,
      wrap: THREE.ClampToEdgeWrapping,
    }),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), {
      srgb: false,
      anisotropy,
      wrap: THREE.ClampToEdgeWrapping,
    }),
  };
}

/**
 * Derive rich Indian rosewood (sides, back, bridge, headstock) + bump/roughness from real wood_grain.png.
 */
function buildRosewoodFromWood(img, anisotropy) {
  const W = img.width;
  const H = img.height;
  const [srcC, sCtx] = makeCanvas(W, H);
  sCtx.drawImage(img, 0, 0);
  const src = sCtx.getImageData(0, 0, W, H).data;

  const [albedoC, aCtx] = makeCanvas(W, H);
  const [bumpC, bCtx] = makeCanvas(W, H);
  const aImg = aCtx.createImageData(W, H);
  const bImg = bCtx.createImageData(W, H);
  const aDat = aImg.data;
  const bDat = bImg.data;

  for (let i = 0; i < src.length; i += 4) {
    const lum = (src[i] * 0.55 + src[i + 1] * 0.35 + src[i + 2] * 0.1) / 255;
    const g = Math.max(0, Math.min(1, (lum - 0.12) / 0.38));
    // Deep reddish-chocolate Indian rosewood
    aDat[i] = Math.max(0, Math.min(255, 38 + g * 76));
    aDat[i + 1] = Math.max(0, Math.min(255, 17 + g * 34));
    aDat[i + 2] = Math.max(0, Math.min(255, 12 + g * 24));
    aDat[i + 3] = 255;

    const bv = Math.max(0, Math.min(255, 86 + g * 105));
    bDat[i] = bDat[i + 1] = bDat[i + 2] = bv;
    bDat[i + 3] = 255;
  }
  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), { srgb: true, anisotropy }),
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpC), { srgb: false, anisotropy }),
  };
}

/**
 * Traditional Spanish classical guitar mosaic rosette.
 */
export function createRosetteTexture(anisotropy = 8) {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  const cx = S / 2;
  const cy = S / 2;
  const rInner = S * 0.375;
  const rOuter = S * 0.495;
  const bandW = rOuter - rInner;

  ctx.clearRect(0, 0, S, S);
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
  ctx.arc(cx, cy, rInner, 0, Math.PI * 2, true);
  ctx.fillStyle = '#231610';
  ctx.fill();

  const ring = (r, w, color) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
  };

  ring(rInner + bandW * 0.06, 2.2, '#e6d3ad');
  ring(rInner + bandW * 0.13, 2.4, '#8b3e24');
  ring(rInner + bandW * 0.2, 1.8, '#e6d3ad');
  ring(rOuter - bandW * 0.06, 2.2, '#e6d3ad');
  ring(rOuter - bandW * 0.13, 2.4, '#8b3e24');
  ring(rOuter - bandW * 0.2, 1.8, '#e6d3ad');

  const rMid = (rInner + rOuter) * 0.5;
  const tileH = bandW * 0.46;
  const tiles = 72;
  for (let i = 0; i < tiles; i++) {
    const am = ((i + 0.5) / tiles) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(am);

    ctx.fillStyle = i % 2 === 0 ? '#5c2818' : '#351b11';
    ctx.fillRect(rMid - tileH * 0.5, -5.5, tileH, 11);

    ctx.beginPath();
    ctx.moveTo(rMid, -4.6);
    ctx.lineTo(rMid + tileH * 0.34, 0);
    ctx.lineTo(rMid, 4.6);
    ctx.lineTo(rMid - tileH * 0.34, 0);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? '#ead6ae' : '#c88b44';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(rMid, 0, 1.7, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? '#7a2518' : '#f2e3c2';
    ctx.fill();

    ctx.restore();
  }

  return configureTexture(new THREE.CanvasTexture(c), {
    srgb: true,
    anisotropy,
    wrap: THREE.ClampToEdgeWrapping,
  });
}

/**
 * Vintage luthier paper label visible inside the soundhole.
 */
export function createLuthierLabelTexture(anisotropy = 4) {
  const [c, ctx] = makeCanvas(256, 192);
  ctx.fillStyle = '#d7c49e';
  ctx.fillRect(0, 0, 256, 192);

  const g = ctx.createRadialGradient(128, 96, 20, 128, 96, 145);
  g.addColorStop(0, 'rgba(255,245,220,0.18)');
  g.addColorStop(1, 'rgba(85,55,25,0.28)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 192);

  ctx.strokeStyle = '#4a2e1a';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 236, 172);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(16, 16, 224, 160);

  ctx.fillStyle = '#2f1c10';
  ctx.textAlign = 'center';
  ctx.font = '600 18px Georgia, serif';
  ctx.fillText('FZ-STUDIO', 128, 66);
  ctx.font = 'italic 13px Georgia, serif';
  ctx.fillText('Guitarra Clásica Física', 128, 94);
  ctx.font = '11px Georgia, serif';
  ctx.fillStyle = '#5a3b24';
  ctx.fillText('Spruce · Indian Rosewood', 128, 124);
  ctx.fillText('No. 001  ·  Real-Time Physics', 128, 146);

  return configureTexture(new THREE.CanvasTexture(c), {
    srgb: true,
    anisotropy,
    wrap: THREE.ClampToEdgeWrapping,
  });
}

/**
 * Fine metallic condenser microphone capsule mesh.
 */
export function createMicGrilleTexture(anisotropy = 4) {
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#25282e';
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = '#9aa1ab';
  ctx.lineWidth = 1.6;
  for (let i = -S; i < S * 2; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + S, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i, S);
    ctx.lineTo(i + S, 0);
    ctx.stroke();
  }
  return configureTexture(new THREE.CanvasTexture(c), { srgb: false, repeat: [3, 2], anisotropy });
}

/**
 * Load all real photographic wood + studio textures and OpenGL normal maps once at startup.
 */
export async function loadStudioTextures(anisotropy = 8) {
  const loader = new THREE.TextureLoader();
  const [
    woodImg,
    cedarMap,
    ebonyMap,
    ebonyNormal,
    floorMap,
    floorNormal,
    plasterMap,
    plasterNormal,
    fabricMap,
    fabricNormal,
    carpetMap,
    carpetNormal,
    leatherMap,
    leatherNormal,
    velvetMap,
    velvetNormal,
  ] = await Promise.all([
    loadImage('wood_grain.png'),
    loadTex(loader, 'wood_grain.png', { srgb: true, repeat: [1.8, 1], anisotropy }),
    loadTex(loader, 'ebony.jpg', { srgb: true, repeat: [3, 1], anisotropy }),
    loadTex(loader, 'ebony_n.jpg', { srgb: false, repeat: [3, 1], anisotropy }),
    loadTex(loader, 'parquet.jpg', { srgb: true, repeat: [3, 2.4], anisotropy }),
    loadTex(loader, 'parquet_n.jpg', { srgb: false, repeat: [3, 2.4], anisotropy }),
    loadTex(loader, 'plaster.jpg', { srgb: true, repeat: [3, 2], anisotropy }),
    loadTex(loader, 'plaster_n.jpg', { srgb: false, repeat: [3, 2], anisotropy }),
    loadTex(loader, 'fabric.jpg', { srgb: true, repeat: [3, 4], anisotropy }),
    loadTex(loader, 'fabric_n.jpg', { srgb: false, repeat: [3, 4], anisotropy }),
    loadTex(loader, 'carpet.jpg', { srgb: true, repeat: [4, 4], anisotropy }),
    loadTex(loader, 'carpet_n.jpg', { srgb: false, repeat: [4, 4], anisotropy }),
    loadTex(loader, 'leather.jpg', { srgb: true, repeat: [2, 2], anisotropy }),
    loadTex(loader, 'leather_n.jpg', { srgb: false, repeat: [2, 2], anisotropy }),
    loadTex(loader, 'velvet.jpg', { srgb: true, repeat: [9, 4], anisotropy }),
    loadTex(loader, 'velvet_n.jpg', { srgb: false, repeat: [9, 4], anisotropy }),
  ]);

  const spruce = buildSpruceFromWood(woodImg, anisotropy);
  const rosewood = buildRosewoodFromWood(woodImg, anisotropy);

  return {
    spruce,
    rosewood,
    cedar: { map: cedarMap, bumpMap: rosewood.bumpMap },
    ebony: { map: ebonyMap, normalMap: ebonyNormal },
    floor: { map: floorMap, normalMap: floorNormal },
    plaster: { map: plasterMap, normalMap: plasterNormal },
    fabric: { map: fabricMap, normalMap: fabricNormal },
    carpet: { map: carpetMap, normalMap: carpetNormal },
    velvet: { map: velvetMap, normalMap: velvetNormal },
    leather: { map: leatherMap, normalMap: leatherNormal },
    rosette: createRosetteTexture(anisotropy),
    label: createLuthierLabelTexture(anisotropy),
    micGrille: createMicGrilleTexture(anisotropy),
  };
}
