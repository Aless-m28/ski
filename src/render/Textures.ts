import * as THREE from 'three';
import { mulberry32 } from '../world/Random';

/**
 * Textures PBR procedurales (neige poudreuse, neige damée, roche, glace, bois).
 * Tout est genere sur canvas (aucun fichier externe) et mis en cache : les
 * textures ne sont calculees qu'une fois par page.
 *
 * Chaque famille fournit : albedo (sRGB), carte de normales (tangente) et
 * carte de rugosite (canal vert, comme attendu par MeshStandardMaterial).
 */

export interface PbrTextures {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const SIZE = 512;

// ------------------------------------------------------------------ helpers

function rgbCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx };
}

/** Bruit de valeur bouclable (grille `cells` x `cells`). */
function tileNoise(size: number, cells: number, rnd: () => number): Float32Array {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const f = new Float32Array(size * size);
  const inv = cells / size;
  for (let y = 0; y < size; y++) {
    const gy = y * inv;
    const y0 = Math.floor(gy);
    const fy = gy - y0;
    const sy = fy * fy * (3 - 2 * fy);
    const ya = (y0 % cells) * cells;
    const yb = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const gx = x * inv;
      const x0 = Math.floor(gx);
      const fx = gx - x0;
      const sx = fx * fx * (3 - 2 * fx);
      const xa = x0 % cells;
      const xb = (x0 + 1) % cells;
      const top = g[ya + xa] * (1 - sx) + g[ya + xb] * sx;
      const bot = g[yb + xa] * (1 - sx) + g[yb + xb] * sx;
      f[y * size + x] = top * (1 - sy) + bot * sy;
    }
  }
  return f;
}

/** Somme d'octaves de bruit de valeur, normalisee dans [0, 1]. */
function fbm(size: number, seed: number, baseCells: number, octaves: number): Float32Array {
  const rnd = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  let cells = baseCells;
  for (let o = 0; o < octaves; o++) {
    const f = tileNoise(size, cells, rnd);
    for (let i = 0; i < out.length; i++) out[i] += f[i] * amp;
    norm += amp;
    amp *= 0.5;
    cells *= 2;
    if (cells > size) break;
  }
  const inv = 1 / norm;
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}

/** Grain fin par pixel (bruit blanc legerement adouci, bouclable). */
function grain(size: number, seed: number): Float32Array {
  const rnd = mulberry32(seed);
  const out = new Float32Array(size * size);
  for (let i = 0; i < out.length; i++) out[i] = rnd();
  // une passe de lissage 3x3 pour eviter un cote "sel et poivre" trop dur
  const tmp = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const yu = ((y - 1 + size) % size) * size;
    const yd = ((y + 1) % size) * size;
    const yc = y * size;
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size;
      const xr = (x + 1) % size;
      tmp[yc + x] = (out[yc + x] * 4 + out[yc + xl] + out[yc + xr] + out[yu + x] + out[yd + x] + out[yu + xl] + out[yd + xr] + out[yu + xr] + out[yd + xl]) / 12;
    }
  }
  return tmp;
}

/**
 * Carte de normales (espace tangente) a partir d'un champ de hauteur.
 * `strength` = amplitude relative de la pente ; `fluxX/fluxY` decalent la
 * normale pour suggerer un sens d'ecoulement (neige poussee par le vent).
 */
function normalMapFromHeight(h: Float32Array, size: number, strength: number, seed = 1): THREE.CanvasTexture {
  const { canvas, ctx } = rgbCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const wrap = (v: number): number => ((v % size) + size) % size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hl = h[y * size + wrap(x - 1)];
      const hr = h[y * size + wrap(x + 1)];
      const hu = h[wrap(y - 1) * size + x];
      const hd = h[wrap(y + 1) * size + x];
      // Sobel simplifie : pente en x et en y (y canvas vers le bas -> vert inverse).
      const dx = (hr - hl) * strength;
      const dy = (hd - hu) * strength;
      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      // Micro variation pour eviter un rendu trop lisse.
      const jitter = (Math.sin((x * 12.9898 + y * 78.233 + seed * 3.7) * 1.0) * 43758.5453) % 1;
      const o = (y * size + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5 + jitter * 0.01) * 255)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Carte de rugosite (canal vert) a partir d'un champ [0, 1]. */
function roughnessMapFromField(field: Float32Array, size: number, lo: number, hi: number): THREE.CanvasTexture {
  const { canvas, ctx } = rgbCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const span = hi - lo;
  for (let i = 0; i < field.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round((lo + field[i] * span) * 255)));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 2;
  tex.needsUpdate = true;
  return tex;
}

function finish(tex: THREE.CanvasTexture, srgb: boolean, repeat = true): THREE.CanvasTexture {
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ neige

const snowCache: { value: PbrTextures | null } = { value: null };

/**
 * Neige poudreuse : bosses douces, grain fin, cristaux et petites rides de vent.
 * Albedo legerement bleute dans les creux, rugosite faible sur les cretes.
 */
export function createSnowSurfaceTextures(): PbrTextures {
  if (snowCache.value) return snowCache.value;
  const size = SIZE;
  const broad = fbm(size, 1207, 6, 3);
  const mid = fbm(size, 3301, 24, 2);
  const fine = grain(size, 5507);
  const rnd = mulberry32(9001);

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // Rides de vent : sinusoide ondulee par le bruit large.
      const drift = Math.sin((x / size) * Math.PI * 2 * 3 + broad[i] * 9 + (y / size) * Math.PI * 2 * 2) * 0.5 + 0.5;
      height[i] = broad[i] * 0.5 + mid[i] * 0.22 + drift * 0.2 + fine[i] * 0.08;
    }
  }

  // Albedo : blanc casse, creux plus bleus, cretes plus chaudes et claires.
  const { canvas, ctx } = rgbCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const h = height[i];
      const r = 0.905 + 0.075 * h;
      const g = 0.915 + 0.07 * h;
      const b = 0.94 + 0.055 * h;
      const spark = fine[i] > 0.78 ? (fine[i] - 0.78) * 1.4 : 0;
      const o = i * 4;
      data[o] = Math.min(255, Math.round((r + spark) * 255));
      data[o + 1] = Math.min(255, Math.round((g + spark) * 255));
      data[o + 2] = Math.min(255, Math.round((b + spark) * 255));
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Cristaux : quelques eclats lumineux plus marques.
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 900; k++) {
    const px = Math.floor(rnd() * size);
    const py = Math.floor(rnd() * size);
    const a = 0.08 + rnd() * 0.22;
    ctx.fillStyle = `rgba(255,252,240,${a.toFixed(3)})`;
    ctx.fillRect(px, py, 1, 1);
    if (rnd() > 0.72) ctx.fillRect(px + 1, py, 1, 1);
    if (rnd() > 0.8) ctx.fillRect(px, py + 1, 1, 1);
  }

  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = 0.62 + 0.3 * (1 - height[i]) + fine[i] * 0.08;

  snowCache.value = {
    map: finish(new THREE.CanvasTexture(canvas), true),
    normalMap: normalMapFromHeight(height, size, 5.5, 2),
    roughnessMap: roughnessMapFromField(rough, size, 0.5, 1.0),
  };
  return snowCache.value;
}

/** Texture compatible avec l'ancienne API : albedo de neige poudreuse. */
export function createSnowTexture(): THREE.CanvasTexture {
  return createSnowSurfaceTextures().map;
}

const groomCache: { value: PbrTextures | null } = { value: null };

/**
 * Neige damée (piste) : bourrelets paralleles du damage (corduroy), grain fin.
 * Les lignes sont orientees le long de V (l'axe "descente").
 */
export function createGroomedTextures(): PbrTextures {
  if (groomCache.value) return groomCache.value;
  const size = SIZE;
  const fine = grain(size, 7001);
  const broad = fbm(size, 7103, 8, 2);
  const LINES = 26;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const u = (x / size) * Math.PI * 2 * LINES + broad[i] * 1.3;
      const ridge = Math.sin(u) * 0.5 + 0.5;
      // profil arrondi : creux marque entre deux bourrelets
      const corduroy = Math.pow(ridge, 0.65);
      height[i] = corduroy * 0.82 + fine[i] * 0.09 + broad[i] * 0.09;
    }
  }
  const { canvas, ctx } = rgbCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < height.length; i++) {
    const h = height[i];
    // creux legerement bleutes, sommets de bourrelets blancs
    const r = 0.86 + 0.12 * h;
    const g = 0.885 + 0.1 * h;
    const b = 0.93 + 0.065 * h;
    const o = i * 4;
    data[o] = Math.round(r * 255);
    data[o + 1] = Math.round(g * 255);
    data[o + 2] = Math.round(b * 255);
    data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = 0.42 + 0.4 * (1 - height[i]);
  groomCache.value = {
    map: finish(new THREE.CanvasTexture(canvas), true),
    normalMap: normalMapFromHeight(height, size, 7.5, 3),
    roughnessMap: roughnessMapFromField(rough, size, 0.35, 0.95),
  };
  return groomCache.value;
}

// ------------------------------------------------------------------ roche

const rockCache: { value: PbrTextures | null } = { value: null };

/**
 * Roche : strates horizontales, fissures, grain. Albedo gris-brun avec
 * variations par bande, normale tres marquee pour les parois.
 */
export function createRockTextures(): PbrTextures {
  if (rockCache.value) return rockCache.value;
  const size = SIZE;
  const rnd = mulberry32(4201);
  const broad = fbm(size, 4301, 5, 3);
  const crackA = fbm(size, 4409, 10, 2);
  const fine = grain(size, 4507);

  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // Strate : bande horizontale deformee par le bruit large (comme un banc de roche).
      const sy = (y / size) * Math.PI * 2 * 9 + broad[i] * 5.0;
      const band = Math.sin(sy) * 0.5 + 0.5;
      const band2 = Math.sin(sy * 2.7 + 1.3) * 0.5 + 0.5;
      // Fissures : lignes fines la ou le bruit "ridged" est proche de 0.5.
      const c = Math.abs(crackA[i] - 0.5);
      const crack = Math.max(0, 1 - c * 46);
      // Fracturation verticale par endroits.
      const vc = Math.abs(Math.sin((x / size) * Math.PI * 2 * 5 + broad[i] * 9));
      const vcrack = Math.max(0, 1 - vc * 30) * 0.5;
      const h = band * 0.42 + band2 * 0.16 + broad[i] * 0.3 + fine[i] * 0.07 - crack * 0.34 - vcrack * 0.2;
      height[i] = Math.max(0, Math.min(1, h));
      tone[i] = 0.86 + band * 0.15 + (broad[i] - 0.5) * 0.34 - crack * 0.3 - vcrack * 0.16;
    }
  }
  const { canvas, ctx } = rgbCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < height.length; i++) {
    const k = tone[i];
    const warm = 0.06 * Math.sin(i * 0.0007 + tone[i] * 6);
    const r = Math.max(0, Math.min(1, 0.50 * k + warm));
    const g = Math.max(0, Math.min(1, 0.475 * k));
    const b = Math.max(0, Math.min(1, 0.455 * k - warm * 0.6));
    const o = i * 4;
    data[o] = Math.round(r * 255);
    data[o + 1] = Math.round(g * 255);
    data[o + 2] = Math.round(b * 255);
    data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Mouchetures minerales (mica / lichen) tres discretes.
  for (let k = 0; k < 1400; k++) {
    const px = Math.floor(rnd() * size);
    const py = Math.floor(rnd() * size);
    const light = rnd() > 0.55;
    ctx.fillStyle = light ? `rgba(214,206,190,${(0.06 + rnd() * 0.1).toFixed(3)})` : `rgba(28,24,22,${(0.1 + rnd() * 0.14).toFixed(3)})`;
    ctx.fillRect(px, py, 1 + (rnd() > 0.85 ? 1 : 0), 1);
  }
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = 0.7 + 0.28 * (1 - height[i]);
  rockCache.value = {
    map: finish(new THREE.CanvasTexture(canvas), true),
    normalMap: normalMapFromHeight(height, size, 11, 4),
    roughnessMap: roughnessMapFromField(rough, size, 0.6, 1.0),
  };
  return rockCache.value;
}

// ------------------------------------------------------------------ glace

const iceCache: { value: PbrTextures | null } = { value: null };

/** Glace bleue : veines claires, fissures, surface lisse et brillante. */
export function createIceTextures(): PbrTextures {
  if (iceCache.value) return iceCache.value;
  const size = SIZE;
  const broad = fbm(size, 8301, 5, 3);
  const vein = fbm(size, 8407, 14, 2);
  const fine = grain(size, 8503);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const v = Math.abs(vein[i] - 0.5);
      const crack = Math.max(0, 1 - v * 34);
      height[i] = broad[i] * 0.55 + fine[i] * 0.06 - crack * 0.28;
    }
  }
  const { canvas, ctx } = rgbCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < height.length; i++) {
    const h = height[i];
    const v = Math.abs(vein[i] - 0.5);
    const crack = Math.max(0, 1 - v * 34);
    const r = 0.62 + 0.2 * h - crack * 0.08;
    const g = 0.78 + 0.16 * h - crack * 0.06;
    const b = 0.9 + 0.08 * h;
    const o = i * 4;
    data[o] = Math.round(Math.max(0, Math.min(1, r)) * 255);
    data[o + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    data[o + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
    data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = 0.18 + 0.4 * (1 - height[i]);
  iceCache.value = {
    map: finish(new THREE.CanvasTexture(canvas), true),
    normalMap: normalMapFromHeight(height, size, 5.0, 5),
    roughnessMap: roughnessMapFromField(rough, size, 0.08, 0.9),
  };
  return iceCache.value;
}

// ------------------------------------------------------------------ bois

/** Planches de bois (chalets, gares, passerelles) : veinage, noeuds, joints. */
export function createWoodTexture(): THREE.CanvasTexture {
  const size = 256;
  const broad = fbm(size, 9301, 4, 2);
  const fine = grain(size, 9403);
  const { canvas, ctx } = rgbCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const PLANKS = 5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const plank = Math.floor((y / size) * PLANKS);
      const joint = Math.abs(((y / size) * PLANKS - plank - 0.5) * 2);
      const gap = joint > 0.94 ? 0.45 : 1;
      const grainY = Math.sin((x / size) * Math.PI * 2 * 2 + broad[i] * 10 + plank * 1.7) * 0.5 + 0.5;
      const k = (0.62 + 0.22 * grainY + 0.12 * broad[i] + fine[i] * 0.1) * gap;
      const o = i * 4;
      data[o] = Math.round(Math.min(1, 0.47 * k) * 255);
      data[o + 1] = Math.round(Math.min(1, 0.31 * k) * 255);
      data[o + 2] = Math.round(Math.min(1, 0.19 * k) * 255);
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(canvas), true);
}
