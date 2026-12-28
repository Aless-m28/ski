import type { Heightfield, HeightSample, SpawnPoint } from './Heightfield';
import type { LiftDef } from './Lifts';
import { MASSIFS, WORLD } from './WorldConfig';
import { clamp, mulberry32 } from './Random';
import type { MapDest } from '../ui/Destinations';

/**
 * Reseau de pistes d'Alpine : generation procedurale deterministe de 250+
 * pistes nommees et numerotees, avec difficulte normalisee, longueur, denivele,
 * pentes, type et niveau conseille.
 *
 * Coherence :
 * - chaque piste part d'une gare amont (remontee), d'un sommet ou d'une
 *   bifurcation d'une autre piste, et descend vers une gare aval, le fond de
 *   vallee ou une autre piste (connexion) ;
 * - jamais de lac, jamais de falaise (pente > MAX_TAN), jamais hors domaine ;
 * - la difficulte decoule des pentes mesurees (voir classify).
 *
 * Module pur (sans DOM ni Three.js) : utilise par le jeu, la carte, le menu,
 * les vues 3D et les tests.
 */

export type TrailDifficulty = 'green' | 'blue' | 'red' | 'black' | 'yellow';
export type TrailType = 'groomed' | 'mogul' | 'powder' | 'itinerary';

export interface TrailPoint {
  x: number;
  y: number;
  z: number;
}

export interface TrailJunction {
  x: number;
  y: number;
  z: number;
  /** Piste rejointe (ou 'ferry' si la piste mene a une gare / au fond de vallee). */
  to: string;
  /** Cap de la bifurcation (vers la piste rejointe). */
  yaw: number;
}

export interface TrailDef {
  id: string;
  number: number;
  name: string;
  difficulty: TrailDifficulty;
  type: TrailType;
  massifId: string;
  massif: string;
  /** Longueur mesuree le long de la trace (m). */
  length: number;
  /** Denivele (m, positif). */
  drop: number;
  /** Pente moyenne (degres). */
  avgSlope: number;
  /** Pente maximale mesuree (degres). */
  maxSlope: number;
  /** Niveau conseille. */
  level: string;
  /** Largeur de la bande damable (m). */
  width: number;
  startName: string;
  endName: string;
  /** Trace echantillonnee (pas ~22 m), y = hauteur du terrain. */
  points: TrailPoint[];
  junction: TrailJunction | null;
  /** Denivele restant depuis chaque point (precalcule). */
  remainDrop: number[];
}

export interface TrailHit {
  trail: TrailDef;
  /** Distance parcourue depuis le depart (m). */
  s: number;
  /** Ecart lateral a l'axe (m). */
  dist: number;
  /** Index du point le plus proche. */
  index: number;
}

export interface TrailStyle {
  label: string;
  color: string;
  level: string;
  width: number;
}

export const DIFFICULTY_META: Record<TrailDifficulty, TrailStyle> = {
  green: { label: 'Vert', color: '#2fa84f', level: 'Débutant', width: 15 },
  blue: { label: 'Bleu', color: '#2f7fd6', level: 'Intermédiaire', width: 12 },
  red: { label: 'Rouge', color: '#d63a32', level: 'Confirmé', width: 10 },
  black: { label: 'Noir', color: '#1c1c22', level: 'Expert', width: 8 },
  yellow: { label: 'Jaune freeride', color: '#e0ad19', level: 'Freeride (non damé)', width: 6 },
};

export const DIFFICULTY_ORDER: TrailDifficulty[] = ['green', 'blue', 'red', 'black', 'yellow'];

export const TRAIL_TYPE_LABEL: Record<TrailType, string> = {
  groomed: 'Damée',
  mogul: 'Bosses',
  powder: 'Poudreuse',
  itinerary: 'Itinéraire non damé',
};

/** Ordre d'affichage des types. */
export const TRAIL_TYPES: TrailType[] = ['groomed', 'mogul', 'powder', 'itinerary'];

/** Pente maximale tolerée entre deux points (tan) : au-dela c'est une falaise. */
export const MAX_TRAIL_TAN = 0.72; // ~35,8 deg : au-dela, c'est une falaise
const STEP = 22;
const MAX_PTS = 115;
const LIMIT = WORLD.half - 450;

const ADJ = [
  'Bleue', 'Blanche', 'Douce', 'Sauvage', 'Ensoleillée', 'Ombragée', 'Silencieuse', 'Grande', 'Petite',
  'Vieille', 'Jeune', 'Haute', 'Basse', 'Rapide', 'Lente', 'Claire', 'Secrète', 'Royale', 'Libre',
  'Fraîche', 'Nouvelle', 'Ancienne', 'Large', 'Étroite', 'Longue', 'Courte', 'Jolie', 'Rude',
  'Tranquille', 'Venteuse', 'Argentée', 'Dorée', 'Givrée', 'Sereine', 'Curieuse', 'Perdue', 'Oubliée',
  'Solaire', 'Lunaire', 'Paisible', 'Fière', 'Généreuse', 'Malicieuse', 'Rêveuse', 'Câline', 'Âpre',
];
const NOUNS = [
  'Combe', 'Vallée', 'Crête', 'Bois', 'Clairière', 'Couloir', 'Piste', 'Sentier', 'Route', 'Chalet',
  'Hameau', 'Bois', 'Alpage', 'Pré', 'Col', 'Pas', 'Vallons', 'Ravin', 'Coteau', 'Talus', 'Sous-bois',
  'Lisière', 'Bercail', 'Plateau', 'Corniche', 'Sapinière', 'Mélèzin', 'Boucle', 'Traverse', 'Descente',
];
const SUFF = ['du Valmont', 'des Crêtes', 'du Belvédère', 'du Pré', 'des Aiguilles', 'du Géant', 'du Lys',
  'des Ombres', 'du Cornier', 'de l’Argent', 'des Brumes', 'du Bois', 'des Pins', 'des Mélèzes',
  'du Sommet', 'des Bergers', 'des Marmottes', 'des Chamois', 'du Berger', 'des Étoiles', 'du Glacier',
  'des Dames', 'du Loup', 'des Fées', 'du Cerf', 'des Aigles', 'du Renard', 'des Cristaux', 'du Vent',
  'des Refuges', 'du Levant', 'du Couchant', 'des Écureuils', 'du Tonnerre', 'des Sources'];

interface Sample extends HeightSample {
  h: number;
  lake: boolean;
  massifIdx: number;
  massifD: number;
  ridge: number;
  glacier: number;
}

function newSample(): Sample {
  return { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
}

function inBounds(x: number, z: number): boolean {
  return Math.abs(x) <= LIMIT && Math.abs(z) <= LIMIT;
}

/** Cap de la plus forte pente descendante (radians). */
function downhillYaw(hf: Heightfield, x: number, z: number): number {
  const n = hf.normalAt(x, z);
  const len = Math.hypot(n.x, n.z);
  if (len < 1e-5) return 0;
  return Math.atan2(n.x / len, n.z / len);
}

interface PathOpts {
  target: { x: number; z: number } | null;
  /** Tolerance de fin autour de la cible (m). */
  reach?: number;
  /** Longueur maximale (nombre de points). */
  maxPts?: number;
  /** Refuse les fins sur une autre piste (pour les pistes "vers la gare"). */
  noJunction?: boolean;
  /** Pente visee (tan) : donne le caractere de la piste (douce, bleue, rouge, noire). */
  steepPref: number;
  rnd: () => number;
}

interface TrailGrid {
  cell: Map<number, { trail: TrailDef; index: number }[]>;
}

const CELL = 90;

function gridKey(cx: number, cz: number): number {
  return cx * 100003 + cz;
}

function gridAdd(grid: TrailGrid, trail: TrailDef, index: number): void {
  const p = trail.points[index];
  const cx = Math.floor(p.x / CELL);
  const cz = Math.floor(p.z / CELL);
  const key = gridKey(cx, cz);
  let arr = grid.cell.get(key);
  if (!arr) {
    arr = [];
    grid.cell.set(key, arr);
  }
  arr.push({ trail, index });
}

/** Piste existante proche d'un point (hors piste exclue), dans un rayon donne. */
function nearbyTrail(grid: TrailGrid, x: number, z: number, radius: number, exclude: string | null): { trail: TrailDef; index: number; dist: number } | null {
  const r = Math.ceil(radius / CELL);
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  let best: { trail: TrailDef; index: number; dist: number } | null = null;
  for (let ix = cx - r; ix <= cx + r; ix++) {
    for (let iz = cz - r; iz <= cz + r; iz++) {
      const arr = grid.cell.get(gridKey(ix, iz));
      if (!arr) continue;
      for (const e of arr) {
        if (e.trail.id === exclude) continue;
        const p = e.trail.points[e.index];
        const d = Math.hypot(p.x - x, p.z - z);
        if (d <= radius && (!best || d < best.dist)) best = { trail: e.trail, index: e.index, dist: d };
      }
    }
  }
  return best;
}

/**
 * Construit une trace descendante a partir de (sx, sz) et d'un cap initial.
 * Retourne null si la piste est trop courte ou invalide.
 */
function walk(
  hf: Heightfield,
  grid: TrailGrid,
  sx: number,
  sz: number,
  syaw: number,
  opts: PathOpts,
): { pts: TrailPoint[]; junction: TrailJunction | null; endName: string; endKind: 'lift' | 'trail' | 'valley' } | null {
  const s = newSample();
  const pts: TrailPoint[] = [];
  let x = sx;
  let z = sz;
  hf.coreAt(x, z, s);
  if (s.lake) return null;
  pts.push({ x, y: s.h, z });
  let yaw = syaw;
  let flatRun = 0;
  let junction: TrailJunction | null = null;
  let endName = '';
  let endKind: 'lift' | 'trail' | 'valley' = 'valley';
  const maxPts = opts.maxPts ?? MAX_PTS;
  const reach = opts.reach ?? 46;

  for (let step = 0; step < maxPts; step++) {
    const hCur = pts[pts.length - 1].y;
    const prevYaw = yaw;
    let bestScore = -Infinity;
    let bestYaw = yaw;
    let bestH = hCur;
    // Candidats : ecarts angulaires autour du cap courant. Deux passes : stricte,
    // puis assouplie sur les premiers pas si la gare est sur une arete ou dans un creux.
    let found = false;
    for (let pass = 0; pass < 2 && !found; pass++) {
      const relaxed = pass === 1 && step < 3;
      if (pass === 1 && !relaxed) break;
      const minTan = relaxed ? -0.16 : -0.035;
      const maxTan = MAX_TRAIL_TAN; // jamais de falaise, meme au depart
      const maxLoc = relaxed ? MAX_TRAIL_TAN + 0.06 : MAX_TRAIL_TAN + 0.04;
      for (let k = -7; k <= 7; k++) {
        const cand = yaw + k * 0.13;
        const nx = x + Math.sin(cand) * STEP;
        const nz = z + Math.cos(cand) * STEP;
        if (!inBounds(nx, nz)) continue;
        hf.coreAt(nx, nz, s);
        if (s.lake) continue;
        const dTan = (hCur - s.h) / STEP; // positif = descend
        if (dTan < minTan) continue; // interdit de remonter
        if (dTan > maxTan) continue; // falaise : interdit
        // Pente locale au point suivant (evite de longer une paroi raide).
        const sl = hf.slopeAngle(nx, nz);
        if (Math.tan(sl) > maxLoc) continue;
        let score = -Math.pow(dTan - opts.steepPref, 2) * 5.5; // caractere de la piste
        score += dTan * 0.6; // un peu de descente quand meme
        score += Math.cos(cand - prevYaw) * 0.45; // evite les zigzags
        if (opts.target) {
          const tx = opts.target.x - x;
          const tz = opts.target.z - z;
          const td = Math.hypot(tx, tz);
          if (td > 30) score += Math.cos(cand - Math.atan2(tx, tz)) * 1.15;
        }
        // Evite de repasser au ras d'une piste deja tracee (croisement propre).
        if (step > 6 && nearbyTrail(grid, nx, nz, 14, null)) score -= 0.4;
        score += (opts.rnd() - 0.5) * 0.22;
        if (score > bestScore) {
          bestScore = score;
          bestYaw = cand;
          bestH = s.h;
          found = true;
        }
      }
    }
    if (!Number.isFinite(bestScore)) break; // bloque (falaise ou lac) : fin de piste
    const nx = x + Math.sin(bestYaw) * STEP;
    const nz = z + Math.cos(bestYaw) * STEP;
    const slopeSeg = (hCur - bestH) / STEP; // positif = descend

    // Arrivee sur une cible (gare aval) ?
    if (opts.target && Math.hypot(opts.target.x - nx, opts.target.z - nz) < reach && step >= 4) {
      pts.push({ x: nx, y: bestH, z: nz });
      endKind = 'lift';
      endName = '';
      x = nx;
      z = nz;
      break;
    }
    // Connexion a une autre piste ?
    if (!opts.noJunction && step >= 5) {
      const near = nearbyTrail(grid, nx, nz, 18, null);
      if (near) {
        junction = { x: nx, y: bestH, z: nz, to: near.trail.id, yaw: bestYaw };
        pts.push({ x: nx, y: bestH, z: nz });
        endKind = 'trail';
        endName = near.trail.name;
        x = nx;
        z = nz;
        break;
      }
    }
    pts.push({ x: nx, y: bestH, z: nz });
    x = nx;
    z = nz;
    yaw = bestYaw;
    if (slopeSeg < 0.035) {
      flatRun++;
      if (flatRun >= 3 && step >= 8) break; // le terrain s'aplatit : bas de piste
    } else flatRun = 0;
    if (!inBounds(x, z)) break;
  }
  if (pts.length < 6) return null;
  return { pts, junction, endName, endKind };
}

function measure(pts: TrailPoint[]): { length: number; drop: number; avgSlope: number; maxSlope: number } {
  let length = 0;
  let maxSlope = 0;
  for (let i = 1; i < pts.length; i++) {
    const ds = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    if (ds < 1e-3) continue;
    length += ds;
    const sl = (Math.atan(Math.abs(pts[i].y - pts[i - 1].y) / ds) * 180) / Math.PI;
    if (sl > maxSlope) maxSlope = sl;
  }
  const drop = pts[0].y - pts[pts.length - 1].y;
  const avgSlope = length > 1 ? (Math.atan(Math.max(0, drop) / length) * 180) / Math.PI : 0;
  return { length, drop, avgSlope, maxSlope };
}

/** Type et difficulte d'une piste, a partir de ses mesures et de son contexte. */
function classify(
  length: number,
  avgSlope: number,
  maxSlope: number,
  forest: number,
  massifIdx: number,
  rnd: number,
): { difficulty: TrailDifficulty; type: TrailType } {
  const avg = Math.max(0, avgSlope);
  // Type : d'abord les itineraires non damés (pentes fortes / hors-piste boisé),
  // puis bosses, poudreuse, et par defaut damee.
  let type: TrailType;
  const offPiste = forest > 0.42 && avg > 12 && rnd < 0.34;
  if (avg >= 27 || offPiste || (massifIdx >= 0 && massifIdx % 4 === 1 && maxSlope > 30 && rnd < 0.3)) {
    type = 'itinerary';
  } else if (avg >= 15 && avg < 28 && length >= 200 && rnd < 0.45) {
    type = 'mogul';
  } else if (avg < 20 && length < 520 && rnd < 0.2) {
    type = 'powder';
  } else {
    type = 'groomed';
  }
  let difficulty: TrailDifficulty;
  if (type === 'itinerary') difficulty = 'yellow';
  else if (maxSlope >= 33 || avg >= 26) difficulty = 'black';
  else if (avg >= 15.5 || maxSlope >= 25) difficulty = 'red';
  else if (avg >= 9.5 || maxSlope >= 22) difficulty = 'blue';
  else difficulty = 'green';
  // Coherence : un itineraire jaune est toujours non damé ; les autres jamais.
  if (difficulty === 'yellow') type = 'itinerary';
  return { difficulty, type };
}

/** Reseau complet : pistes, recherches spatiales, conversion en destination. */
export class TrailsNetwork {
  readonly trails: TrailDef[] = [];
  readonly grid: TrailGrid = { cell: new Map() };
  private readonly byId = new Map<string, TrailDef>();

  add(trail: TrailDef): void {
    this.trails.push(trail);
    this.byId.set(trail.id, trail);
    for (let i = 0; i < trail.points.length; i++) gridAdd(this.grid, trail, i);
  }

  buildIndex(trail: TrailDef): void {
    for (let i = 0; i < trail.points.length; i++) gridAdd(this.grid, trail, i);
  }

  get(id: string): TrailDef | null {
    return this.byId.get(id) ?? null;
  }

  /** Piste la plus proche du point (x, z), dans la largeur de la piste + marge. */
  trailAt(x: number, z: number, margin = 5): TrailHit | null {
    const r = Math.ceil((18 + margin) / CELL);
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    let best: TrailHit | null = null;
    const seen = new Set<string>();
    for (let ix = cx - r; ix <= cx + r; ix++) {
      for (let iz = cz - r; iz <= cz + r; iz++) {
        const arr = this.grid.cell.get(gridKey(ix, iz));
        if (!arr) continue;
        for (const e of arr) {
          // Teste le segment e.index -> e.index + 1 une seule fois.
          const key = e.trail.id + ':' + e.index;
          if (seen.has(key)) continue;
          seen.add(key);
          const t = e.trail;
          const a = t.points[e.index];
          const b = t.points[Math.min(t.points.length - 1, e.index + 1)];
          const abx = b.x - a.x;
          const abz = b.z - a.z;
          const l2 = abx * abx + abz * abz;
          let u = l2 > 1e-6 ? ((x - a.x) * abx + (z - a.z) * abz) / l2 : 0;
          u = clamp(u, 0, 1);
          const qx = a.x + abx * u;
          const qz = a.z + abz * u;
          const d = Math.hypot(x - qx, z - qz);
          const lim = t.width / 2 + margin;
          if (d <= lim && (!best || d < best.dist)) {
            let s = 0;
            for (let i = 0; i < e.index; i++) s += Math.hypot(t.points[i + 1].x - t.points[i].x, t.points[i + 1].z - t.points[i].z);
            s += Math.sqrt(l2) * u;
            best = { trail: t, s, dist: d, index: u < 0.5 ? e.index : Math.min(t.points.length - 1, e.index + 1) };
          }
        }
      }
    }
    return best;
  }

  /** Denivele restant sur la piste a partir de la position (m). */
  remainDrop(hit: TrailHit): number {
    const r = hit.trail.remainDrop;
    const i = clamp(hit.index, 0, r.length - 1);
    return Math.max(0, r[i]);
  }

  /** Pistes d'un massif. */
  byMassif(massifId: string): TrailDef[] {
    return this.trails.filter((t) => t.massifId === massifId);
  }
}

/** Destination de teleportation vers le depart d'une piste. */
export function trailDest(t: TrailDef): MapDest {
  const p0 = t.points[0];
  const p1 = t.points[Math.min(t.points.length - 1, 1)];
  const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
  const meta = DIFFICULTY_META[t.difficulty];
  return {
    id: `piste-${t.id}`,
    name: t.name,
    kind: 'piste',
    group: `Pistes — ${t.massif}`,
    x: p0.x,
    z: p0.z,
    y: p0.y,
    yaw,
    discipline: 'ski',
    speed: 5,
    hint: `${meta.label} · ${TRAIL_TYPE_LABEL[t.type]} · ${Math.round(t.length)} m · ${Math.round(t.drop)} m de dénivelé`,
  };
}

/** Pente visee d'une nouvelle piste : donne un melange realiste de couleurs. */
function pickSteepPref(rnd: () => number): number {
  const r = rnd();
  if (r < 0.34) return 0.085 + rnd() * 0.045; // verte : pente douce
  if (r < 0.68) return 0.14 + rnd() * 0.07; // bleue
  if (r < 0.9) return 0.23 + rnd() * 0.08; // rouge
  return 0.33 + rnd() * 0.1; // noire
}

function makeName(rnd: () => number, used: Set<string>): string {
  for (let k = 0; k < 40; k++) {
    const adj = ADJ[Math.floor(rnd() * ADJ.length)];
    const noun = NOUNS[Math.floor(rnd() * NOUNS.length)];
    const suff = SUFF[Math.floor(rnd() * SUFF.length)];
    const style = Math.floor(rnd() * 3);
    let name: string;
    if (style === 0) name = `${noun} ${adj.toLowerCase()} ${suff}`;
    else if (style === 1) name = `${adj} ${noun.toLowerCase()} ${suff}`;
    else name = `${noun} ${suff}`;
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  // Repli garanti unique.
  let n = used.size + 1;
  while (used.has(`Piste ${n}`)) n++;
  used.add(`Piste ${n}`);
  return `Piste ${n}`;
}

interface Draft {
  pts: TrailPoint[];
  junction: TrailJunction | null;
  endName: string;
  endKind: 'lift' | 'trail' | 'valley';
  target: { x: number; z: number } | null;
  startName: string;
  seedYaw: number;
}

/**
 * Construit le reseau de pistes (deterministe) : departs depuis les gares
 * amont, les sommets, puis bifurcations en cascade jusqu'a 250+ pistes.
 */
export function buildTrails(hf: Heightfield, lifts: LiftDef[], spawn: SpawnPoint): TrailsNetwork {
  void spawn;
  const rnd = mulberry32(WORLD.seed ^ 0x7a11);
  const net = new TrailsNetwork();
  const usedNames = new Set<string>();
  const s = newSample();
  const TARGET = 268;

  const bottoms = lifts.map((l) => ({ x: l.bottom.x, z: l.bottom.z, name: l.bottomName, lift: l }));
  const tops = lifts.map((l) => ({ x: l.top.x, z: l.top.z, name: l.topName, lift: l }));

  const nearestBottom = (x: number, z: number, filter?: (b: (typeof bottoms)[number]) => boolean): (typeof bottoms)[number] | null => {
    let best: (typeof bottoms)[number] | null = null;
    let bd = Infinity;
    for (const b of bottoms) {
      if (filter && !filter(b)) continue;
      const d = Math.hypot(b.x - x, b.z - z);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  };

  const drafts: Draft[] = [];

  const finish = (d: Draft): void => {
    const pts = d.pts;
    const m = measure(pts);
    if (m.length < 110 || m.drop < 16 || m.avgSlope > 30) return;
    // Contexte : foret / massif au milieu de la piste.
    const mid = pts[Math.floor(pts.length / 2)];
    hf.coreAt(mid.x, mid.z, s);
    const massifIdx = s.massifIdx >= 0 ? s.massifIdx : 0;
    const massif = MASSIFS[massifIdx] ?? MASSIFS[0];
    // Part de foret le long de la trace (pour le type).
    let forest = 0;
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 6))) {
      // approximation : altitude sous la limite des arbres + pente douce
      const p = pts[i];
      forest += p.y > 1500 && p.y < 2250 ? 1 : 0;
    }
    forest /= Math.max(1, Math.ceil(pts.length / Math.max(1, Math.floor(pts.length / 6))));
    const cls = classify(m.length, m.avgSlope, m.maxSlope, forest, massifIdx, rnd());
    const number = net.trails.length + 1;
    const name = makeName(rnd, usedNames);
    const meta = DIFFICULTY_META[cls.difficulty];
    const remainDrop = new Array<number>(pts.length);
    let minAfter = Infinity;
    for (let i = pts.length - 1; i >= 0; i--) {
      minAfter = Math.min(minAfter, pts[i].y);
      remainDrop[i] = Math.max(0, pts[i].y - minAfter);
    }
    const endName = d.endKind === 'lift' ? (d.target && nearestBottom(d.pts[d.pts.length - 1].x, d.pts[d.pts.length - 1].z)?.name) || 'Bas de piste' : d.endKind === 'trail' ? `Jonction — ${d.endName}` : 'Bas de piste';
    const trail: TrailDef = {
      id: `t${number}`,
      number,
      name: `${number} — ${name}`,
      difficulty: cls.difficulty,
      type: cls.type,
      massifId: massif.id,
      massif: massif.name,
      length: m.length,
      drop: m.drop,
      avgSlope: m.avgSlope,
      maxSlope: m.maxSlope,
      level: meta.level,
      width: meta.width,
      startName: d.startName,
      endName,
      points: pts,
      junction: d.junction,
      remainDrop,
    };
    net.add(trail);
  };

  // 1) Departs depuis les gares amont (8 variantes par remontee, cible = gare aval).
  // Si la gare est sur une arete ou dans un creux, on cherche un depart a 30-60 m.
  const startNear = (
    x: number,
    z: number,
    yaw: number,
    opts: PathOpts,
  ): { pts: TrailPoint[]; junction: TrailJunction | null; endName: string; endKind: 'lift' | 'trail' | 'valley'; sx: number; sz: number } | null => {
    for (let ring = 0; ring < 6; ring++) {
      const rad = ring * 30;
      const n = ring === 0 ? 1 : 14;
      for (let a = 0; a < n; a++) {
        const t = (a / n) * Math.PI * 2;
        const sx = x + Math.cos(t) * rad;
        const sz = z + Math.sin(t) * rad;
        if (!inBounds(sx, sz)) continue;
        const s0 = newSample();
        hf.coreAt(sx, sz, s0);
        if (s0.lake) continue;
        if (Math.tan(hf.slopeAngle(sx, sz)) > MAX_TRAIL_TAN + 0.04) continue;
        const sy = ring === 0 ? yaw : downhillYaw(hf, sx, sz);
        const w = walk(hf, net.grid, sx, sz, sy, opts);
        if (w) return { ...w, sx, sz };
      }
    }
    return null;
  };
  for (const top of tops) {
    const baseYaw = downhillYaw(hf, top.x, top.z);
    const nVar = 8;
    for (let k = 0; k < nVar; k++) {
      const off = (k - (nVar - 1) / 2) * 0.3 + (rnd() - 0.5) * 0.08;
      // La cible tourne : gare aval de la meme remontee, puis les autres.
      const bi = (k + tops.indexOf(top)) % bottoms.length;
      const target = bottoms[bi];
      const steepPref = pickSteepPref(rnd);
      const w = startNear(top.x, top.z, baseYaw + off, { target, rnd, steepPref });
      if (!w) continue;
      const d: Draft = { pts: w.pts, junction: w.junction, endName: w.endName, endKind: w.endKind, target, startName: top.name, seedYaw: baseYaw + off };
      drafts.push(d);
      finish(d);
    }
  }

  // 2) Departs depuis les sommets des massifs (4 variantes par sommet).
  for (const m of MASSIFS) {
    let bx = m.x;
    let bz = m.z;
    let bh = hf.heightAt(bx, bz);
    for (let pass = 0; pass < 2; pass++) {
      const step = pass === 0 ? m.radius * 0.12 : m.radius * 0.04;
      for (let a = 0; a < 12; a++) {
        const t = (a / 12) * Math.PI * 2;
        const x = bx + Math.cos(t) * step;
        const z = bz + Math.sin(t) * step;
        const h = hf.heightAt(x, z);
        if (h > bh) {
          bh = h;
          bx = x;
          bz = z;
        }
      }
    }
    const baseYaw = downhillYaw(hf, bx, bz);
    for (let k = 0; k < 4; k++) {
      if (!inBounds(bx, bz)) break;
      const off = (k - 1.5) * 0.5 + (rnd() - 0.5) * 0.2;
      const target = nearestBottom(bx, bz);
      const steepPref = pickSteepPref(rnd);
      const w = walk(hf, net.grid, bx, bz, baseYaw + off, { target, rnd, reach: 70, steepPref });
      if (!w) continue;
      const d: Draft = { ...w, target, startName: m.name, seedYaw: baseYaw + off };
      drafts.push(d);
      finish(d);
    }
  }

  // 3) Bifurcations en cascade : depuis les traces existantes jusqu'a TARGET.
  let cursor = 0;
  let guard = 0;
  while (net.trails.length < TARGET && guard < 2400) {
    guard++;
    if (drafts.length === 0) break;
    const src = drafts[cursor % drafts.length];
    cursor++;
    const pts = src.pts;
    // Point de bifurcation : un point interieur de la trace source.
    const i = 3 + Math.floor(rnd() * Math.max(1, pts.length - 7));
    const a = pts[i - 1];
    const b = pts[i + 1];
    const dirYaw = Math.atan2(b.x - a.x, b.z - a.z);
    const side = rnd() < 0.5 ? -1 : 1;
    const off = side * (0.55 + rnd() * 0.5);
    const by = pts[i].y;
    const w = walk(hf, net.grid, pts[i].x, pts[i].z, dirYaw + off, {
      target: src.target,
      rnd,
      maxPts: 80,
      noJunction: false,
      reach: 60,
      steepPref: pickSteepPref(rnd),
    });
    if (!w) continue;
    // Evite de repartir vers le haut ou de refaire la meme trace.
    const first = w.pts[0];
    const last = w.pts[w.pts.length - 1];
    const drop = first.y - last.y;
    if (drop < 16) continue;
    void by;
    const d: Draft = { ...w, target: src.target, startName: `Bifurcation ${src.startName}`, seedYaw: dirYaw + off };
    const before = net.trails.length;
    finish(d);
    if (net.trails.length > before) drafts.push(d);
  }

  return net;
}
