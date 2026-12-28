/**
 * Massif de la Dent de Valmont — relief, piste et repères (logique pure, sans Three.js).
 * Toutes les distances sont en mètres. +Z descend la vallée, +X va vers la droite.
 */

export const WORLD = {
  seed: 20261228,
  startZ: -560,
  gateStartZ: -514,
  playerStartZ: -536,
  finishZ: 640,
  startY: 640,
  endY: 250,
  drop: 390,
  trailHalfWidth: 29,
  minX: -720,
  maxX: 720,
  minZ: -800,
  maxZ: 1240,
  minPlayZ: -760,
  maxPlayZ: 1150,
  maxPlayX: 650,
} as const;

export const TRAIL = {
  name: 'Combe du Chamois',
  difficulty: 'Bleue',
  difficultyEn: 'blue',
  color: '#2f7cf6',
  colorSoft: '#8fc2ff',
  massif: 'Dent de Valmont',
  altitude: 2890,
} as const;

export interface Vec2 {
  x: number;
  z: number;
}

export interface Peak {
  x: number;
  z: number;
  r: number;
  h: number;
}

/** Reliefs latéraux qui encadrent la combe. Leur support s'arrête avant la piste. */
const SIDE_PEAKS: readonly Peak[] = [
  { x: -565, z: -470, r: 360, h: 270 },
  { x: -600, z: 10, r: 390, h: 335 },
  { x: -585, z: 480, r: 380, h: 305 },
  { x: -560, z: 910, r: 400, h: 315 },
  { x: 575, z: -520, r: 370, h: 270 },
  { x: 610, z: -50, r: 400, h: 350 },
  { x: 600, z: 430, r: 390, h: 330 },
  { x: 575, z: 890, r: 400, h: 310 },
  // Contreforts au-delà de la ligne d'arrivée pour fermer la vallée.
  { x: -290, z: 1210, r: 430, h: 210 },
  { x: 330, z: 1200, r: 430, h: 235 },
];

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Bruit de valeur lissé, dans [-1, 1]. */
export function valueNoise(x: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1);
}

/** Bruit fractal dans [-1, 1]. */
export function fbm(x: number, z: number, octaves = 4, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = x;
  let fz = z;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(fx, fz, seed + i * 17) * amp;
    norm += amp;
    amp *= 0.5;
    fx = fx * 2.03 + 13.7;
    fz = fz * 2.01 - 7.3;
  }
  return sum / norm;
}

/** Bruit en arêtes (crêtes rocheuses), dans [0, 1]. */
export function ridged(x: number, z: number, octaves = 4, seed = 0): number {
  let sum = 0;
  let amp = 0.55;
  let norm = 0;
  let fx = x;
  let fz = z;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise(fx, fz, seed + i * 29));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    fx = fx * 2.07 + 5.1;
    fz = fz * 2.03 + 9.4;
  }
  return sum / norm;
}

/** Axe de la piste (mètres) à une profondeur z donnée. */
export function trailCenterX(z: number): number {
  const s = z - WORLD.startZ;
  return (
    45 * Math.sin(s * 0.0041) +
    14 * (Math.sin(s * 0.0088 + 0.2) - Math.sin(0.2)) +
    9 * (Math.sin(s * 0.0021 + 0.6) - Math.sin(0.6))
  );
}

/** Dérivée dx/dz de l'axe de la piste. */
export function trailCenterSlope(z: number): number {
  return (trailCenterX(z + 0.5) - trailCenterX(z - 0.5)) / 1;
}

/** Orientation (radians) de la tangente descendante de la piste. */
export function trailYaw(z: number): number {
  return Math.atan2(trailCenterSlope(z), 1);
}

/** Altitude de l'axe de la piste avant prise en compte du profil latéral. */
export function trailBaseY(z: number): number {
  const len = WORLD.finishZ - WORLD.startZ;
  const t = (z - WORLD.startZ) / len;
  if (t < 0) return WORLD.startY - 0.2 * (z - WORLD.startZ);
  if (t > 1) return WORLD.endY - 0.24 * (z - WORLD.finishZ);
  const envelope = Math.sin(Math.PI * t);
  return (
    WORLD.startY -
    WORLD.drop * t +
    8.5 * Math.sin(4 * Math.PI * t) * envelope +
    1.8 * Math.sin(8 * Math.PI * t) * envelope
  );
}

/** Pente (montée par mètre) le long de l'axe, négative en descente. */
export function trailBaseSlope(z: number): number {
  return (trailBaseY(z + 0.5) - trailBaseY(z - 0.5)) / 1;
}

function edgeCamber(d: number): number {
  const e = clamp(Math.abs(d) / WORLD.trailHalfWidth, 0, 1);
  return 0.38 * e * e;
}

/**
 * Altitude du terrain en (x, z). Déterministe et sans dépendance au rendu :
 * sert à la fois au maillage, à la physique, aux arbres et aux rochers.
 */
export function heightAt(x: number, z: number): number {
  const cx = trailCenterX(z);
  const d = x - cx;
  const ad = Math.abs(d);
  const half = WORLD.trailHalfWidth;

  let y = trailBaseY(z);

  if (ad <= half) {
    y += edgeCamber(d);
    const e = ad / half;
    y += 0.055 * e * e * Math.sin(x * 0.37 + z * 0.19);
  } else {
    const u = ad - half;
    y += edgeCamber(half);
    y += 0.085 * u + 0.00072 * u * u;
    const off = smoothstep(0, 34, u);
    const low = fbm(x * 0.011 + 3.1, z * 0.011 - 2.4, 3, 11);
    const high = fbm(x * 0.036 - 7.2, z * 0.036 + 4.8, 2, 29);
    y += off * (low * 3.4 + high * 0.62);
  }

  // Reliefs latéraux et contreforts.
  if (ad > half + 60) {
    const ridgeMod = 0.8 + 0.32 * ridged(x * 0.006 + 4.2, z * 0.006 - 1.7, 3, 53);
    let peaks = 0;
    for (let i = 0; i < SIDE_PEAKS.length; i++) {
      const p = SIDE_PEAKS[i];
      const dx = x - p.x;
      const dz = (z - p.z) * 1.05;
      const r = Math.sqrt(dx * dx + dz * dz) / p.r;
      if (r < 1) peaks += p.h * Math.pow(1 - r, 1.65);
    }
    y += peaks * ridgeMod;
  }

  return y;
}

export interface TerrainSample {
  height: number;
  /** Gradient (dh/dx, dh/dz). */
  gx: number;
  gz: number;
  /** Normale unitaire. */
  nx: number;
  ny: number;
  nz: number;
  /** Pente en degrés. */
  slopeDeg: number;
}

/** Échantillonne le relief et sa normale (différences finies). */
export function sampleTerrain(x: number, z: number, eps = 0.6): TerrainSample {
  const h = heightAt(x, z);
  const gx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
  const gz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
  const inv = 1 / Math.sqrt(gx * gx + gz * gz + 1);
  const nx = -gx * inv;
  const ny = inv;
  const nz = -gz * inv;
  return { height: h, gx, gz, nx, ny, nz, slopeDeg: (Math.acos(clamp(ny, -1, 1)) * 180) / Math.PI };
}

/** Distance signée au bord de la piste : négative sur la piste, positive hors-piste. */
export function trailDistance(x: number, z: number): number {
  return Math.abs(x - trailCenterX(z)) - WORLD.trailHalfWidth;
}

/** Vrai si le point est sur la piste damée. */
export function isOnTrail(x: number, z: number, margin = 0): boolean {
  return trailDistance(x, z) <= margin;
}

/** Avancement le long de la piste, de 0 (départ) à 1 (arrivée). */
export function trailProgress(z: number): number {
  return clamp((z - WORLD.playerStartZ) / (WORLD.finishZ - WORLD.playerStartZ), 0, 1);
}

/** Longueur réelle de l'axe de la piste (m). */
export function trailLength(): number {
  let len = 0;
  let px = trailCenterX(WORLD.playerStartZ);
  let pz: number = WORLD.playerStartZ;
  const steps = 600;
  for (let i = 1; i <= steps; i++) {
    const z = lerp(WORLD.playerStartZ, WORLD.finishZ, i / steps);
    const x = trailCenterX(z);
    len += Math.hypot(x - px, z - pz);
    px = x;
    pz = z;
  }
  return len;
}

/** Déduit un point de la piste à partir de l'avancement (0..1). */
export function trailPointAt(progress: number, lateral = 0): Vec2 {
  const z = lerp(WORLD.playerStartZ, WORLD.finishZ, clamp(progress, 0, 1));
  const yaw = trailYaw(z);
  return {
    x: trailCenterX(z) + Math.cos(yaw) * lateral,
    z: z - Math.sin(yaw) * lateral,
  };
}

export interface TerrainBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Bornes de la zone jouable (repli automatique au-delà). */
export function isOutOfBounds(x: number, z: number): boolean {
  return (
    x < WORLD.minX + 60 ||
    x > WORLD.maxX - 60 ||
    z < WORLD.minPlayZ + 30 ||
    z > WORLD.maxPlayZ
  );
}

export const TERRAIN_BOUNDS: TerrainBounds = {
  minX: WORLD.minX,
  maxX: WORLD.maxX,
  minZ: WORLD.minZ,
  maxZ: WORLD.maxZ,
};
