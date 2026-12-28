import type { Heightfield, SpawnPoint } from './Heightfield';

/**
 * Remontees mecaniques d'Alpine : definitions (gares, ligne, pylones), logique
 * d'embarquement et de trajet. Aucun import Three.js : ce module sert aussi bien
 * a la physique (le joueur est transporte le long de `path`) qu'aux vues 3D.
 */

export type LiftKind = 'gondola' | 'cablecar' | 'chairlift' | 'drag' | 'carpet' | 'funicular';

export const LIFT_KIND_LABEL: Record<LiftKind, string> = {
  gondola: 'Télécabine',
  cablecar: 'Téléphérique',
  chairlift: 'Télésiège',
  drag: 'Téléski',
  carpet: 'Tapis roulant',
  funicular: 'Funiculaire',
};

export interface LiftStation {
  x: number;
  y: number;
  z: number;
  /** Sens de la marche au depart de la gare (avant = (sin yaw, cos yaw)). */
  yaw: number;
}

export interface LiftTower {
  x: number;
  z: number;
  baseY: number;
  topY: number;
}

export interface LiftDef {
  id: string;
  name: string;
  kind: LiftKind;
  bottom: LiftStation;
  top: LiftStation;
  /** Longueur horizontale (m). */
  length: number;
  /** Gain d'altitude top.y - bottom.y (m). */
  rise: number;
  /** Vitesse le long de la ligne (m/s). */
  speed: number;
  /** Duree du trajet bas -> haut (s). */
  travelTime: number;
  /** Ligne echantillonnee (40 points), y = hauteur du sol sous le cable. */
  path: { x: number; y: number; z: number }[];
  /** Pylones (aucun pour un tapis roulant ou un funiculaire). */
  towers: LiftTower[];
  /** Trace au sol (x, z), pour la carte. */
  corridor: { x: number; z: number }[];
  /** Hauteur du cable au-dessus du sol (m). */
  clearance: number;
  /** Nom de la gare aval / amont. */
  bottomName: string;
  topName: string;
}

interface LiftSpec {
  id: string;
  name: string;
  kind: LiftKind;
  /** Position de la gare aval, relative au point de depart du joueur. */
  base: [number, number];
  yaw: number;
  maxLen: number;
  speed: number;
  clearance: number;
  minRise: number;
  maxMeanSlope: number;
  maxTopSlope: number;
  /** Pente maximale toleree entre deux points de la ligne. */
  maxSeg: number;
  /** Denivele negatif maximal tolere sur 10 m (la ligne ne plonge jamais). */
  maxDipPer10m: number;
  towerSpacing: number;
  bottomName: string;
  topName: string;
}

const SPECS: readonly LiftSpec[] = [
  {
    id: 'tc-belvedere',
    name: 'Téléphérique du Belvédère',
    kind: 'cablecar',
    base: [60, 220],
    yaw: 3.44,
    maxLen: 560,
    speed: 7,
    clearance: 26,
    minRise: 120,
    maxMeanSlope: 30,
    maxTopSlope: 26,
    maxSeg: 1.2,
    maxDipPer10m: 1.2,
    towerSpacing: 0,
    bottomName: 'Gare du Belvédère',
    topName: 'Gare sommitale du Belvédère',
  },
  {
    id: 'tcb-pre-valmont',
    name: 'Télécabine du Pré de Valmont',
    kind: 'gondola',
    base: [-401, 550],
    yaw: 5.3,
    maxLen: 500,
    speed: 5,
    clearance: 15,
    minRise: 120,
    maxMeanSlope: 34,
    maxTopSlope: 30,
    maxSeg: 1.05,
    maxDipPer10m: 2.2,
    towerSpacing: 95,
    bottomName: 'Gare du Pré de Valmont',
    topName: 'Gare des Hauts du Pré',
  },
  {
    id: 'ts-cretes',
    name: 'Télésiège des Crêtes',
    kind: 'chairlift',
    base: [240, 120],
    yaw: 4.2,
    maxLen: 500,
    speed: 3.5,
    clearance: 9,
    minRise: 110,
    maxMeanSlope: 28,
    maxTopSlope: 36,
    maxSeg: 0.9,
    maxDipPer10m: 2.5,
    towerSpacing: 85,
    bottomName: 'Gare des Crêtes (aval)',
    topName: 'Gare des Crêtes (amont)',
  },
  {
    id: 'fun-valmont',
    name: 'Funiculaire du Valmont',
    kind: 'funicular',
    base: [-100, 100],
    yaw: 3.12,
    maxLen: 540,
    speed: 6,
    clearance: 0,
    minRise: 120,
    maxMeanSlope: 30,
    maxTopSlope: 31,
    maxSeg: 1.2,
    maxDipPer10m: 1.2,
    towerSpacing: 0,
    bottomName: 'Station du Valmont (aval)',
    topName: 'Station du Valmont (amont)',
  },
  {
    id: 'tk-bois',
    name: 'Téléski du Bois',
    kind: 'drag',
    base: [50, 0],
    yaw: 4.08,
    maxLen: 200,
    speed: 3,
    clearance: 5.5,
    minRise: 85,
    maxMeanSlope: 34,
    maxTopSlope: 37,
    maxSeg: 0.9,
    maxDipPer10m: 1.5,
    towerSpacing: 70,
    bottomName: 'Départ du téléski du Bois',
    topName: 'Arrivée du téléski du Bois',
  },
  {
    id: 'tap-snowpark',
    name: 'Tapis du Snowpark',
    kind: 'carpet',
    base: [120, 180],
    yaw: 4.2,
    maxLen: 80,
    speed: 1.2,
    clearance: 0.4,
    minRise: 4,
    maxMeanSlope: 14,
    maxTopSlope: 20,
    maxSeg: 0.22,
    maxDipPer10m: 0.05,
    towerSpacing: 0,
    bottomName: 'Tapis du Snowpark (bas)',
    topName: 'Tapis du Snowpark (haut)',
  },
  {
    id: 'ts-belvedere',
    name: 'Télésiège du Belvédère',
    kind: 'chairlift',
    base: [-341, 670],
    yaw: 4.7,
    maxLen: 400,
    speed: 3.5,
    clearance: 9,
    minRise: 100,
    maxMeanSlope: 28,
    maxTopSlope: 36,
    maxSeg: 0.85,
    maxDipPer10m: 1.6,
    towerSpacing: 80,
    bottomName: 'Gare du Belvédère (aval)',
    topName: 'Gare du Belvédère (amont)',
  },
];

const slopeDeg = (hf: Heightfield, x: number, z: number): number => (hf.slopeAngle(x, z) * 180) / Math.PI;

/** Construit une remontee a partir de son plan : la ligne s'arrete ou le terrain l'exige. */
function makeLift(hf: Heightfield, spawn: SpawnPoint, spec: LiftSpec): LiftDef {
  const bx = spawn.x + spec.base[0];
  const bz = spawn.z + spec.base[1];
  const dx = Math.sin(spec.yaw);
  const dz = Math.cos(spec.yaw);
  const h0 = hf.heightAt(bx, bz);
  const baseSlope = slopeDeg(hf, bx, bz);

  // Marche le long de la ligne (pas de 10 m) et garde le point valide le plus lointain.
  let bestLen = 0;
  let prevH = h0;
  let sumAbs = 0;
  let steps = 0;
  for (let d = 10; d <= spec.maxLen + 1e-6; d += 10) {
    const x = bx + dx * d;
    const z = bz + dz * d;
    const h = hf.heightAt(x, z);
    const dip = prevH - h;
    const seg = Math.abs(h - prevH) / 10;
    prevH = h;
    if (dip > spec.maxDipPer10m * 1.0 + 1e-6 && d > 30) break;
    if (seg > spec.maxSeg) break;
    sumAbs += Math.abs(h - h0 - 0);
    steps++;
    const rise = h - h0;
    const mean = (Math.abs(rise) / d) * (180 / Math.PI);
    if (mean > spec.maxMeanSlope && d > 40) break;
    if (rise < spec.minRise) continue;
    if (slopeDeg(hf, x, z) > spec.maxTopSlope) continue;
    if (baseSlope > 32) continue;
    bestLen = d;
  }
  void sumAbs;
  void steps;

  let L = bestLen;
  if (L <= 0) L = Math.max(40, spec.maxLen * 0.5);
  const tx = bx + dx * L;
  const tz = bz + dz * L;
  const topY = hf.heightAt(tx, tz);

  const N = 40;
  const path: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < N; i++) {
    const d = (L * i) / (N - 1);
    const x = bx + dx * d;
    const z = bz + dz * d;
    path.push({ x, y: hf.heightAt(x, z), z });
  }

  // Pylones : tous les `towerSpacing` metres, jamais colles aux gares.
  const towers: LiftTower[] = [];
  if (spec.towerSpacing > 0) {
    for (let d = spec.towerSpacing; d <= L - 35; d += spec.towerSpacing) {
      const x = bx + dx * d;
      const z = bz + dz * d;
      const gy = hf.heightAt(x, z);
      towers.push({ x, z, baseY: gy - 1.5, topY: gy + spec.clearance });
    }
  }

  return {
    id: spec.id,
    name: spec.name,
    kind: spec.kind,
    bottom: { x: bx, y: h0, z: bz, yaw: spec.yaw },
    top: { x: tx, y: topY, z: tz, yaw: spec.yaw },
    length: L,
    rise: topY - h0,
    speed: spec.speed,
    travelTime: L / spec.speed,
    path,
    towers,
    corridor: path.map((p) => ({ x: p.x, z: p.z })),
    clearance: spec.clearance,
    bottomName: spec.bottomName,
    topName: spec.topName,
  };
}

/** Construit toutes les remontees du domaine (deterministe). */
export function buildLifts(hf: Heightfield, spawn: SpawnPoint): LiftDef[] {
  return SPECS.map((s) => makeLift(hf, spawn, s));
}

export interface RideState {
  lift: LiftDef;
  side: 'bottom' | 'top';
  /** Avancement 0..1 depuis la gare de depart. */
  s: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Temps restant (s). */
  remaining: number;
}

/** Logique d'embarquement et de trajet d'une remontee. */
export class LiftSystem {
  readonly defs: LiftDef[];
  private state: RideState | null = null;

  constructor(defs: LiftDef[]) {
    this.defs = defs;
  }

  /** Gare la plus proche dans un rayon horizontal `maxDist` (m). */
  nearest(x: number, z: number, maxDist: number): { lift: LiftDef; side: 'bottom' | 'top'; dist: number } | null {
    let best: { lift: LiftDef; side: 'bottom' | 'top'; dist: number } | null = null;
    for (const lift of this.defs) {
      for (const side of ['bottom', 'top'] as const) {
        const st = side === 'bottom' ? lift.bottom : lift.top;
        const d = Math.hypot(st.x - x, st.z - z);
        if (d <= maxDist && (!best || d < best.dist)) best = { lift, side, dist: d };
      }
    }
    return best;
  }

  start(lift: LiftDef, side: 'bottom' | 'top'): void {
    const s = 0;
    const st = this.sample(lift, side, s);
    this.state = { lift, side, s, x: st.x, y: st.y, z: st.z, yaw: st.yaw, remaining: this.rideTime(lift, side) };
  }

  ride(): RideState | null {
    return this.state;
  }

  rideTime(lift: LiftDef, side: 'bottom' | 'top'): number {
    void side;
    return lift.travelTime;
  }

  stop(): void {
    this.state = null;
  }

  /** Avance le trajet ; retourne true l'image d'arrivee a l'autre gare. */
  step(dt: number): boolean {
    const r = this.state;
    if (!r) return false;
    if (r.s >= 1) return false;
    const len = Math.max(1, r.lift.length);
    r.s = Math.min(1, r.s + (r.lift.speed * dt) / len);
    const st = this.sample(r.lift, r.side, r.s);
    r.x = st.x;
    r.y = st.y;
    r.z = st.z;
    r.yaw = st.yaw;
    r.remaining = Math.max(0, (1 - r.s) * r.lift.travelTime);
    return r.s >= 1;
  }

  /** Position, hauteur et cap le long de la ligne a l'avancement `s`. */
  private sample(lift: LiftDef, side: 'bottom' | 'top', s: number): { x: number; y: number; z: number; yaw: number } {
    const path = lift.path;
    const n = path.length;
    const f = (side === 'bottom' ? s : 1 - s) * (n - 1);
    const i0 = Math.max(0, Math.min(n - 2, Math.floor(f)));
    const i1 = i0 + 1;
    const k = f - i0;
    const a = path[i0];
    const b = path[i1];
    const x = a.x + (b.x - a.x) * k;
    const y = a.y + (b.y - a.y) * k;
    const z = a.z + (b.z - a.z) * k;
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    if (side === 'top') {
      dx = -dx;
      dz = -dz;
    }
    return { x, y, z, yaw: Math.atan2(dx, dz) };
  }
}
