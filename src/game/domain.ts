/**
 * Domaine skiable ALPINE — Dent de Valmont (logique pure, sans Three.js).
 * 260 pistes nommées, 3 stations/villages, 13 remontées et 4 sommets.
 * Les coordonnées sont en mètres : +Z descend la vallée, +X va vers la droite.
 */
import { WORLD, clamp, heightAt, makeRng, trailCenterX, trailLength } from './terrain';

export type Difficulty = 'green' | 'blue' | 'red' | 'black' | 'yellow';
export type LiftType = 'gondola' | 'chairlift' | 'cablecar' | 'surface';
export type SectorId = 'valmont' | 'arolles' | 'cristaux';
export type PoiKind = 'trail' | 'lift' | 'station' | 'summit';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  short: string;
  color: string;
  badge: string;
  cssClass: string;
  order: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyInfo> = {
  green: { id: 'green', label: 'Verte', short: 'VERTE', color: '#2fbf71', badge: 'V', cssClass: 'trail-badge-green', order: 0 },
  blue: { id: 'blue', label: 'Bleue', short: 'BLEUE', color: '#2f7cf6', badge: 'B', cssClass: 'trail-badge-blue', order: 1 },
  red: { id: 'red', label: 'Rouge', short: 'ROUGE', color: '#f0483e', badge: 'R', cssClass: 'trail-badge-red', order: 2 },
  black: { id: 'black', label: 'Noire', short: 'NOIRE', color: '#18202b', badge: 'N', cssClass: 'trail-badge-black', order: 3 },
  yellow: { id: 'yellow', label: 'Jaune', short: 'JAUNE', color: '#f5b82e', badge: 'J', cssClass: 'trail-badge-yellow', order: 4 },
};

export const DIFFICULTY_ORDER: readonly Difficulty[] = ['green', 'blue', 'red', 'black', 'yellow'];

export interface XZ {
  x: number;
  z: number;
}

export interface TrailPoint {
  x: number;
  y: number;
  z: number;
  /** Distance cumulée depuis le départ (m). */
  d: number;
}

export interface Trail {
  id: string;
  name: string;
  difficulty: Difficulty;
  sectorId: SectorId;
  startName: string;
  endName: string;
  points: TrailPoint[];
  length: number;
  drop: number;
  avgSlope: number;
  groomed: boolean;
  liftId: string;
  x: number;
  z: number;
  extra?: boolean;
}

export interface Lift {
  id: string;
  name: string;
  type: LiftType;
  typeLabel: string;
  sectorId: SectorId;
  base: XZ;
  top: XZ;
  baseName: string;
  topName: string;
  /** Longueur de la ligne (m). */
  length: number;
  /** Durée d'un trajet (s). */
  duration: number;
  carrierCount: number;
  color: string;
  trailIds: string[];
}

export interface Station {
  id: SectorId;
  name: string;
  villageName: string;
  sectorId: SectorId;
  x: number;
  z: number;
  altitude: number;
  color: string;
  tagline: string;
}

export interface Summit {
  id: string;
  name: string;
  sectorId: SectorId;
  x: number;
  z: number;
  altitude: number;
  liftId: string;
}

export interface Sector {
  id: SectorId;
  name: string;
  shortName: string;
  color: string;
  center: XZ;
}

export interface DomainData {
  trails: Trail[];
  lifts: Lift[];
  stations: Station[];
  summits: Summit[];
  sectors: Sector[];
  sectorById: Record<SectorId, Sector>;
  trailById: Record<string, Trail>;
  liftById: Record<string, Lift>;
  stationById: Record<SectorId, Station>;
  summitById: Record<string, Summit>;
  counts: Record<Difficulty, number>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Pistes signature (mises en avant sur la carte). */
  signature: string[];
}

export interface NearestTrail {
  trail: Trail;
  distance: number;
  index: number;
  progress: number;
  x: number;
  z: number;
}

export type DomainPoi =
  | { kind: 'trail'; id: string; name: string; sub: string; x: number; z: number; color: string; difficulty?: Difficulty; trail: Trail }
  | { kind: 'lift'; id: string; name: string; sub: string; x: number; z: number; color: string; lift: Lift }
  | { kind: 'station'; id: string; name: string; sub: string; x: number; z: number; color: string; station: Station }
  | { kind: 'summit'; id: string; name: string; sub: string; x: number; z: number; color: string; summit: Summit };

export const LIFT_LABELS: Record<LiftType, string> = {
  gondola: 'Télécabine',
  chairlift: 'Télésiège',
  cablecar: 'Téléphérique',
  surface: 'Téléski',
};

export function liftSlopeType(type: LiftType): string {
  return type === 'surface' ? 'surface' : 'aerial';
}

const NAME_PREFIXES = [
  'Combe',
  'Vallée',
  'Crête',
  'Bois',
  'Champ',
  'Pré',
  'Col',
  'Pas',
  'Couloir',
  'Chemin',
  'Route',
  'Sentier',
  'Balcon',
  'Corniche',
  'Vallon',
  'Clairière',
  'Forêt',
  'Rocher',
  'Aiguille',
  'Dôme',
  'Plateau',
  'Ruisseau',
  'Cascade',
  'Pont',
  'Orée',
  'Versant',
  'Adret',
  'Ubac',
  'Cirque',
  'Arête',
  'Brèche',
  'Moulin',
  'Chapelle',
  'Hameau',
  'Bergerie',
  'Chalet',
  'Refuge',
  'Belvédère',
  'Panorama',
  'Traverse',
  'Lisière',
  'Éperon',
];

const NAME_COMPLEMENTS = [
  'du Chamois',
  'des Arolles',
  'du Lièvre',
  'des Cristaux',
  'de l’Aigle',
  'du Gypaète',
  'des Marmottes',
  'du Renard',
  'des Étoiles',
  'du Berger',
  'des Alpages',
  'de la Dent',
  'du Glacier',
  'des Sapins',
  'du Torrent',
  'des Brumes',
  'du Soleil',
  'des Ombres',
  'de la Lune',
  'des Vents',
  'du Col',
  'des Crêtes',
  'de la Combe',
  'du Plateau',
  'des Sources',
  'du Belvédère',
  'des Fées',
  'du Loup',
  'des Isards',
  'du Grand Duc',
  'des Mélèzes',
  'de la Cascade',
  'du Roc',
  'des Nuages',
  'du Matin',
  'du Soir',
  'des Pèlerins',
  'de la Chapelle',
  'du Moulin',
  'des Contrebandiers',
  'du Pâtre',
  'des Écureuils',
  'de la Brume',
  'du Tonnerre',
  'des Flocons',
  'de l’Aurore',
  'du Crépuscule',
  'des Trappeurs',
  'de la Vue',
  'des Promeneurs',
  'du Monolithe',
  'des Gentianes',
  'du Solitaire',
  'des Hirondelles',
  'de la Reine',
  'du Dahu',
];

function uniqueTrailNames(count: number, rng: () => number): string[] {
  const names: string[] = [];
  const used = new Set<string>();
  const total = NAME_PREFIXES.length * NAME_COMPLEMENTS.length;
  const step = 131; // premier avec total (42 × 56 = 2352)
  let cursor = Math.floor(rng() * total);
  let guard = 0;
  while (names.length < count && guard < total * 4) {
    guard++;
    const idx = (cursor + guard * step) % total;
    const prefix = NAME_PREFIXES[idx % NAME_PREFIXES.length];
    const comp = NAME_COMPLEMENTS[Math.floor(idx / NAME_PREFIXES.length) % NAME_COMPLEMENTS.length];
    const name = `${prefix} ${comp}`;
    if (used.has(name) || name === 'Combe du Chamois') continue;
    used.add(name);
    names.push(name);
  }
  // Filet de sécurité si la grille ne suffisait pas.
  let suffix = 2;
  while (names.length < count) {
    const name = `${NAME_PREFIXES[names.length % NAME_PREFIXES.length]} ${NAME_COMPLEMENTS[(names.length * 7) % NAME_COMPLEMENTS.length]} ${suffix++}`;
    if (!used.has(name)) {
      used.add(name);
      names.push(name);
    }
  }
  return names;
}

interface Hub extends XZ {
  name: string;
  liftId: string;
}

function hubForValmont(): Record<string, Hub> {
  return {
    top: { x: trailCenterX(-536), z: -536, name: 'Dent de Valmont', liftId: 'gondola-valmont' },
    peak: { x: trailCenterX(-600), z: -600, name: 'Sommet de la Dent', liftId: 'cablecar-dent' },
    chamois: { x: trailCenterX(-330) + 56, z: -330, name: 'Gare du Télésiège du Chamois', liftId: 'chair-chamois' },
    cretes: { x: trailCenterX(-260) + 46, z: -260, name: 'Téléski des Crêtes', liftId: 'surface-cretes' },
    plateau: { x: -72, z: 205, name: 'Téléski du Plateau', liftId: 'surface-plateau' },
    ecole: { x: trailCenterX(400) + 46, z: 400, name: 'Téléski de l’École', liftId: 'surface-ecole-valmont' },
    ecoleBase: { x: trailCenterX(560) + 50, z: 560, name: 'Bas de l’École de Valmont', liftId: 'surface-ecole-valmont' },
    finish: { x: trailCenterX(640), z: 640, name: 'Arrivée du Chamois', liftId: 'gondola-valmont' },
    finishEast: { x: trailCenterX(640) + 42, z: 640, name: 'Arrivée Est du Chamois', liftId: 'gondola-valmont' },
    village: { x: trailCenterX(720) + 74, z: 720, name: 'Village de Valmont', liftId: 'gondola-valmont' },
    villageWest: { x: trailCenterX(720) - 64, z: 720, name: 'Hameau de Valmont', liftId: 'gondola-valmont' },
    gare: { x: trailCenterX(252) + 64, z: 252, name: 'Gare de Valmont', liftId: 'gondola-valmont' },
  };
}

function hubForArolles(): Record<string, Hub> {
  return {
    top: { x: -260, z: -370, name: 'Col des Arolles', liftId: 'chair-arolles' },
    peak: { x: -345, z: -405, name: 'Sommet des Arolles', liftId: 'chair-arolles' },
    ecole: { x: -255, z: 500, name: 'Téléski du Village des Arolles', liftId: 'surface-arolles' },
    ecoleBase: { x: -300, z: 650, name: 'Bas de l’École des Arolles', liftId: 'surface-arolles' },
    village: { x: -250, z: 545, name: 'Village des Arolles', liftId: 'chair-arolles' },
    villageLow: { x: -220, z: 640, name: 'Bas du Village des Arolles', liftId: 'surface-arolles' },
    valley: { x: -95, z: 600, name: 'Vallon des Arolles', liftId: 'chair-col' },
    valleyLow: { x: -70, z: 720, name: 'Vallée Centrale Ouest', liftId: 'chair-col' },
    colBase: { x: trailCenterX(140) - 62, z: 140, name: 'Gare du Télésiège du Col', liftId: 'chair-col' },
  };
}

function hubForCristaux(): Record<string, Hub> {
  return {
    top: { x: 260, z: -370, name: 'Belvédère des Cristaux', liftId: 'gondola-cristaux' },
    peak: { x: 345, z: -405, name: 'Sommet des Cristaux', liftId: 'cablecar-belvedere' },
    ecole: { x: 255, z: 500, name: 'Téléski du Village des Cristaux', liftId: 'surface-cristaux' },
    ecoleBase: { x: 300, z: 650, name: 'Bas de l’École des Cristaux', liftId: 'surface-cristaux' },
    village: { x: 250, z: 545, name: 'Village des Cristaux', liftId: 'gondola-cristaux' },
    villageLow: { x: 220, z: 640, name: 'Bas du Village des Cristaux', liftId: 'surface-cristaux' },
    valley: { x: 95, z: 600, name: 'Vallon des Cristaux', liftId: 'chair-soleil' },
    valleyLow: { x: 70, z: 720, name: 'Vallée Centrale Est', liftId: 'chair-soleil' },
    soleilBase: { x: trailCenterX(140) + 62, z: 140, name: 'Gare du Télésiège du Soleil', liftId: 'chair-soleil' },
  };
}

const DIFF_BULGE: Record<Difficulty, number> = {
  green: 78,
  blue: 58,
  red: 36,
  black: 16,
  yellow: 88,
};

const DIFF_STEPS: Record<Difficulty, number> = {
  green: 20,
  blue: 18,
  red: 16,
  black: 14,
  yellow: 18,
};

let cachedDomain: DomainData | null = null;

export function getDomain(): DomainData {
  if (!cachedDomain) cachedDomain = buildDomain();
  return cachedDomain;
}

function makePoints(start: XZ, end: XZ, difficulty: Difficulty, variant: number, rng: () => number): Omit<TrailPoint, 'd'>[] {
  const steps = DIFF_STEPS[difficulty];
  const bulge = DIFF_BULGE[difficulty] * (difficulty === 'yellow' ? 0.7 + rng() * 0.6 : 0.55 + rng() * 0.7);
  const sign = variant % 2 === 0 ? 1 : -1;
  const phase = rng() * Math.PI * 2;
  const wobble = difficulty === 'black' ? 0.08 : 0.2;
  const pts: Omit<TrailPoint, 'd'>[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ease = difficulty === 'black' ? t : t * t * (3 - 2 * t) * 0.35 + t * 0.65;
    const z = end.z + (start.z - end.z) * (1 - ease);
    const xLinear = start.x + (end.x - start.x) * ease;
    const envelope = Math.sin(Math.PI * t);
    const lateral =
      envelope * bulge * sign * Math.sin(Math.PI * Math.min(1, t * 1.08)) +
      Math.sin(Math.PI * 3 * t + phase) * bulge * wobble * envelope;
    const x = clamp(xLinear + lateral, -520, 520);
    pts.push({ x, z, y: heightAt(x, z) });
  }
  return pts;
}

function finalizeTrail(
  id: string,
  name: string,
  difficulty: Difficulty,
  sectorId: SectorId,
  start: Hub,
  end: Hub,
  variant: number,
  rng: () => number,
  extra?: boolean,
): Trail {
  let pts = makePoints(start, end, difficulty, variant, rng);
  let drop = pts[0].y - pts[pts.length - 1].y;
  // Garantit une pente descendante crédible, même avec le bruit du relief.
  let tries = 0;
  while (drop < 24 && tries < 6) {
    tries++;
    // Recul vers l'aval du vallon (vers l'axe central) pour trouver une vraie pente.
    const shiftX = sectorId === 'cristaux' ? -16 : sectorId === 'arolles' ? 16 : 0;
    const shiftedEnd = { ...end, z: end.z + 28 * tries, x: end.x + shiftX * tries };
    pts = makePoints(start, shiftedEnd, difficulty, variant, rng);
    drop = pts[0].y - pts[pts.length - 1].y;
  }
  let length = 0;
  const cumulative: TrailPoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    cumulative.push({ ...pts[i], d: length });
  }
  const first = cumulative[0];
  return {
    id,
    name,
    difficulty,
    sectorId,
    startName: start.name,
    endName: end.name,
    points: cumulative,
    length,
    drop: Math.max(0, drop),
    avgSlope: length > 1 ? (Math.atan2(Math.max(0, drop), length) * 180) / Math.PI : 0,
    groomed: difficulty !== 'yellow',
    liftId: start.liftId,
    x: first.x,
    z: first.z,
    extra,
  };
}

function makeCombeTrail(): Trail {
  const startZ = WORLD.playerStartZ;
  const endZ = WORLD.finishZ;
  const steps = 26;
  const pts: TrailPoint[] = [];
  let length = 0;
  for (let i = 0; i <= steps; i++) {
    const z = startZ + ((endZ - startZ) * i) / steps;
    const x = trailCenterX(z);
    const y = heightAt(x, z);
    if (i > 0) {
      const prev = pts[i - 1];
      length += Math.hypot(x - prev.x, z - prev.z);
    }
    pts.push({ x, y, z, d: length });
  }
  return {
    id: 'combe-du-chamois',
    name: 'Combe du Chamois',
    difficulty: 'blue',
    sectorId: 'valmont',
    startName: 'Dent de Valmont',
    endName: 'Arrivée du Chamois',
    points: pts,
    length: trailLength(),
    drop: 390,
    avgSlope: 18,
    groomed: true,
    liftId: 'gondola-valmont',
    x: pts[0].x,
    z: pts[0].z,
  };
}

export function buildDomain(): DomainData {
  const rng = makeRng(WORLD.seed ^ 0x5f3759df);
  const valleys = hubForValmont();
  const arolles = hubForArolles();
  const cristaux = hubForCristaux();

  const stations: Station[] = [
    {
      id: 'valmont',
      name: 'Valmont',
      villageName: 'Village de Valmont',
      sectorId: 'valmont',
      x: valleys.village.x,
      z: valleys.village.z,
      altitude: Math.round(heightAt(valleys.village.x, valleys.village.z)),
      color: '#ff6b2c',
      tagline: 'Village d’altitude, gare de la télécabine et départ du Chamois.',
    },
    {
      id: 'arolles',
      name: 'Les Arolles',
      villageName: 'Village des Arolles',
      sectorId: 'arolles',
      x: arolles.village.x,
      z: arolles.village.z,
      altitude: Math.round(heightAt(arolles.village.x, arolles.village.z)),
      color: '#2fbf71',
      tagline: 'Hameau de bergers, télésiège du col et longues pistes vertes.',
    },
    {
      id: 'cristaux',
      name: 'Les Cristaux',
      villageName: 'Village des Cristaux',
      sectorId: 'cristaux',
      x: cristaux.village.x,
      z: cristaux.village.z,
      altitude: Math.round(heightAt(cristaux.village.x, cristaux.village.z)),
      color: '#38bdf8',
      tagline: 'Belvédère panoramique, télécabine et itinéraires freeride.',
    },
  ];
  const stationById = Object.fromEntries(stations.map((s) => [s.id, s])) as Record<SectorId, Station>;

  const sectors: Sector[] = [
    { id: 'valmont', name: 'Secteur Valmont', shortName: 'Valmont', color: '#ff6b2c', center: { x: 20, z: 40 } },
    { id: 'arolles', name: 'Secteur des Arolles', shortName: 'Arolles', color: '#2fbf71', center: { x: -200, z: 120 } },
    { id: 'cristaux', name: 'Secteur des Cristaux', shortName: 'Cristaux', color: '#38bdf8', center: { x: 200, z: 120 } },
  ];
  const sectorById = Object.fromEntries(sectors.map((s) => [s.id, s])) as Record<SectorId, Sector>;

  const lifts: Lift[] = [];
  const addLift = (
    id: string,
    name: string,
    type: LiftType,
    sectorId: SectorId,
    base: XZ,
    top: XZ,
    baseName: string,
    topName: string,
    speed: number,
    carrierCount: number,
    color: string,
  ): void => {
    const length = Math.hypot(top.x - base.x, top.z - base.z);
    lifts.push({
      id,
      name,
      type,
      typeLabel: LIFT_LABELS[type],
      sectorId,
      base,
      top,
      baseName,
      topName,
      length,
      duration: Math.max(18, length / speed),
      carrierCount,
      color,
      trailIds: [],
    });
  };

  addLift('gondola-valmont', 'Télécabine Valmont Express', 'gondola', 'valmont', valleys.gare, { x: trailCenterX(-486) + 68, z: -486 }, 'Gare de Valmont', 'Gare du Chamois', 9.5, 8, '#ff8a3d');
  addLift('chair-chamois', 'Télésiège du Chamois', 'chairlift', 'valmont', { x: trailCenterX(270) + 56, z: 270 }, { x: trailCenterX(-330) + 56, z: -330 }, 'Gare du Télésiège du Chamois', 'Gare du Chamois', 6.8, 10, '#ffb347');
  addLift('cablecar-dent', 'Téléphérique de la Dent', 'cablecar', 'valmont', valleys.village, { x: trailCenterX(-600), z: -600 }, 'Village de Valmont', 'Sommet de la Dent', 14, 2, '#ff5a2b');
  addLift('surface-ecole-valmont', 'Téléski de l’École', 'surface', 'valmont', valleys.ecoleBase, valleys.ecole, 'École de Valmont', 'Téléski de l’École', 3.1, 4, '#ffd166');
  addLift('surface-cretes', 'Téléski des Crêtes', 'surface', 'valmont', { x: trailCenterX(-90) + 46, z: -90 }, valleys.cretes, 'Bas des Crêtes', 'Téléski des Crêtes', 3.4, 4, '#ffd166');
  addLift('chair-arolles', 'Télésiège des Arolles', 'chairlift', 'arolles', arolles.village, arolles.top, 'Village des Arolles', 'Col des Arolles', 7.4, 10, '#52d68a');
  addLift('chair-col', 'Télésiège du Col', 'chairlift', 'arolles', arolles.colBase, arolles.top, 'Gare du Télésiège du Col', 'Col des Arolles', 6.8, 8, '#52d68a');
  addLift('surface-arolles', 'Téléski du Village des Arolles', 'surface', 'arolles', arolles.ecoleBase, arolles.ecole, 'École des Arolles', 'Téléski du Village', 3.0, 4, '#ffd166');
  addLift('gondola-cristaux', 'Télécabine des Cristaux', 'gondola', 'cristaux', cristaux.village, cristaux.top, 'Village des Cristaux', 'Belvédère des Cristaux', 9.5, 8, '#5ec8ff');
  addLift('cablecar-belvedere', 'Téléphérique du Belvédère', 'cablecar', 'cristaux', { x: cristaux.village.x + 18, z: cristaux.village.z + 135 }, cristaux.peak, 'Village des Cristaux', 'Sommet des Cristaux', 14, 2, '#38bdf8');
  addLift('chair-soleil', 'Télésiège du Soleil', 'chairlift', 'cristaux', cristaux.soleilBase, cristaux.top, 'Gare du Télésiège du Soleil', 'Belvédère des Cristaux', 6.8, 8, '#5ec8ff');
  addLift('surface-cristaux', 'Téléski des Cristaux', 'surface', 'cristaux', cristaux.ecoleBase, cristaux.ecole, 'École des Cristaux', 'Téléski du Village', 3.0, 4, '#ffd166');
  addLift('surface-plateau', 'Téléski du Plateau', 'surface', 'valmont', { x: -58, z: 330 }, { x: -72, z: 205 }, 'Vallon du Plateau', 'Téléski du Plateau', 3.2, 3, '#ffd166');
  const liftById = Object.fromEntries(lifts.map((l) => [l.id, l])) as Record<string, Lift>;

  const summits: Summit[] = [
    { id: 'dent', name: 'Dent de Valmont', sectorId: 'valmont', x: trailCenterX(-600), z: -600, altitude: Math.round(heightAt(trailCenterX(-600), -600)), liftId: 'cablecar-dent' },
    { id: 'arolles', name: 'Sommet des Arolles', sectorId: 'arolles', x: arolles.peak.x, z: arolles.peak.z, altitude: Math.round(heightAt(arolles.peak.x, arolles.peak.z)), liftId: 'chair-arolles' },
    { id: 'belvedere', name: 'Belvédère des Cristaux', sectorId: 'cristaux', x: cristaux.peak.x, z: cristaux.peak.z, altitude: Math.round(heightAt(cristaux.peak.x, cristaux.peak.z)), liftId: 'cablecar-belvedere' },
    { id: 'creux', name: 'Crêtes du Chamois', sectorId: 'valmont', x: valleys.cretes.x, z: valleys.cretes.z, altitude: Math.round(heightAt(valleys.cretes.x, valleys.cretes.z)), liftId: 'surface-cretes' },
  ];
  const summitById = Object.fromEntries(summits.map((s) => [s.id, s])) as Record<string, Summit>;

  // ── Répartition des 260 pistes : 58 vertes, 84 bleues, 68 rouges, 34 noires, 16 jaunes.
  const counts: Record<Difficulty, number> = { green: 58, blue: 84, red: 68, black: 34, yellow: 16 };
  const total = 260;
  const names = uniqueTrailNames(total - 1, rng);
  const trails: Trail[] = [makeCombeTrail()];
  let nameIndex = 0;

  const plan: Array<{ sector: SectorId; count: number; difficulty: Difficulty }> = [];
  for (const diff of DIFFICULTY_ORDER) {
    // La Combe du Chamois (bleue) est déjà comptée dans les 260 pistes.
    const c = counts[diff] - (diff === 'blue' ? 1 : 0);
    const base = Math.floor(c / 3);
    const extra = c % 3;
    (['valmont', 'arolles', 'cristaux'] as SectorId[]).forEach((sector, idx) => {
      plan.push({ sector, count: base + (idx < extra ? 1 : 0), difficulty: diff });
    });
  }

  const pickHub = (sector: SectorId, difficulty: Difficulty, variant: number, rngFn: () => number): { start: Hub; end: Hub } => {
    const h = sector === 'valmont' ? valleys : sector === 'arolles' ? arolles : cristaux;
    let starts: Hub[];
    let ends: Hub[];
    if (sector === 'valmont') {
      if (difficulty === 'green') {
        starts = variant % 4 === 0 ? [h.ecole, h.ecole, h.plateau] : [h.cretes, h.ecole, h.plateau];
        ends = variant % 4 === 0 ? [h.ecoleBase, h.finishEast] : [h.finish, h.finishEast, h.ecoleBase, h.village];
      } else if (difficulty === 'blue') {
        starts = variant % 3 === 0 ? [h.chamois, h.top] : [h.top, h.top, h.cretes];
        ends = [h.finish, h.finishEast, h.village, h.villageWest];
      } else if (difficulty === 'red') {
        starts = [h.chamois, h.top, h.chamois, h.peak];
        ends = [h.finish, h.finishEast, h.village, h.gare];
      } else if (difficulty === 'black') {
        starts = [h.peak, h.peak, h.chamois, h.top];
        ends = [h.finish, h.finishEast, h.village, h.gare];
      } else {
        starts = [h.peak, h.top, h.chamois];
        ends = [h.village, h.villageWest, h.finishEast, h.gare];
      }
    } else {
      // Arolles et Cristaux partagent la même logique de versants.
      // Le télésiège secondaire (Col / Soleil) alimente aussi des départs.
      const baseHub = sector === 'arolles' ? h.colBase : h.soleilBase;
      if (difficulty === 'green') {
        starts = variant % 3 === 0 ? [h.ecole, h.ecole] : [h.top, h.top, h.ecole];
        ends = variant % 3 === 0 ? [h.ecoleBase, h.villageLow] : [h.village, h.villageLow, h.valley, h.valleyLow];
      } else if (difficulty === 'blue') {
        starts = variant % 4 === 0 ? [h.ecole, baseHub] : [h.top, h.top, baseHub];
        ends = [h.village, h.villageLow, h.valley, h.valleyLow];
      } else if (difficulty === 'red') {
        starts = variant % 3 === 0 ? [h.peak, baseHub] : [h.top, h.top, baseHub];
        ends = [h.village, h.valley, h.villageLow, h.valleyLow];
      } else if (difficulty === 'black') {
        starts = [h.peak, h.peak, baseHub];
        ends = [h.village, h.valley, h.villageLow];
      } else {
        starts = variant % 2 === 0 ? [h.peak, h.top] : [baseHub, h.top];
        ends = [h.valley, h.valleyLow, h.villageLow];
      }
    }
    const start = starts[Math.floor(rngFn() * starts.length) % starts.length];
    const end = ends[Math.floor(rngFn() * ends.length) % ends.length];
    return { start, end };
  };

  const perSectorIndex: Record<SectorId, number> = { valmont: 0, arolles: 0, cristaux: 0 };
  for (const item of plan) {
    for (let k = 0; k < item.count; k++) {
      const variant = perSectorIndex[item.sector]++;
      const { start, end } = pickHub(item.sector, item.difficulty, variant, rng);
      const sig = 0.55 + rng() * 0.9;
      const jitteredStart: Hub = { ...start, x: start.x + (rng() - 0.5) * 26, z: start.z + (rng() - 0.5) * 16 };
      const jitteredEnd: Hub = { ...end, x: end.x + (rng() - 0.5) * 30, z: end.z + (rng() - 0.5) * 18 };
      void sig;
      const name = names[nameIndex++ % names.length];
      const diff = item.difficulty;
      const nextNum = trails.length;
      const id = `t-${nextNum}`;
      const trail = finalizeTrail(id, name, diff, item.sector, jitteredStart, jitteredEnd, variant, rng);
      trails.push(trail);
      const lift = liftById[trail.liftId];
      if (lift) lift.trailIds.push(trail.id);
    }
  }


  // La piste signature doit rester la première piste bleue de Valmont.
  const combe = trails[0];
  combe.name = 'Combe du Chamois';
  liftById['gondola-valmont'].trailIds.push(combe.id);

  const trailById = Object.fromEntries(trails.map((t) => [t.id, t])) as Record<string, Trail>;

  const realCounts: Record<Difficulty, number> = { green: 0, blue: 0, red: 0, black: 0, yellow: 0 };
  for (const t of trails) realCounts[t.difficulty]++;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const t of trails) {
    for (const p of t.points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
  }
  for (const l of lifts) {
    for (const p of [l.base, l.top]) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
  }
  const pad = 70;
  const bounds = { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad };

  return {
    trails,
    lifts,
    stations,
    summits,
    sectors,
    sectorById,
    trailById,
    liftById,
    stationById,
    summitById,
    counts: realCounts,
    bounds,
    signature: ['combe-du-chamois', trails.find((t) => t.difficulty === 'black')?.id, trails.find((t) => t.difficulty === 'yellow')?.id, trails.find((t) => t.id.startsWith('t-') && t.sectorId === 'arolles' && t.difficulty === 'red')?.id].filter((v): v is string => Boolean(v)),
  };
}

// ── Requêtes ────────────────────────────────────────────────────────────────

export function pointSegmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz;
  const t = len2 > 0 ? clamp(((px - ax) * abx + (pz - az) * abz) / len2, 0, 1) : 0;
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

export interface TrailSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
  progress: number;
}

/** Point et orientation le long d'une piste pour une progression 0..1. */
export function trailPointAt(trail: Trail, progress: number): TrailSample {
  const target = clamp(progress, 0, 1) * trail.length;
  const pts = trail.points;
  let i = 1;
  while (i < pts.length - 1 && pts[i].d < target) i++;
  const a = pts[i - 1];
  const b = pts[i];
  const span = Math.max(1e-4, b.d - a.d);
  const u = clamp((target - a.d) / span, 0, 1);
  const x = a.x + (b.x - a.x) * u;
  const z = a.z + (b.z - a.z) * u;
  return { x, y: heightAt(x, z), z, yaw: Math.atan2(b.x - a.x, b.z - a.z), progress: clamp(progress, 0, 1) };
}

/** Projette un point sur la piste la plus proche. */
export function nearestTrail(domain: DomainData, x: number, z: number, filter?: (t: Trail) => boolean, maxDistance = Infinity): NearestTrail | null {
  let best: NearestTrail | null = null;
  for (const trail of domain.trails) {
    if (filter && !filter(trail)) continue;
    const pts = trail.points;
    let bestLocal = Infinity;
    let bestIndex = 0;
    let bestT = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      const t = len2 > 0 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / len2, 0, 1) : 0;
      const qx = a.x + abx * t;
      const qz = a.z + abz * t;
      const d = Math.hypot(x - qx, z - qz);
      if (d < bestLocal) {
        bestLocal = d;
        bestIndex = i;
        bestT = t;
      }
    }
    if (bestLocal < (best?.distance ?? maxDistance)) {
      const a = pts[bestIndex - 1];
      const b = pts[bestIndex];
      const qx = a.x + (b.x - a.x) * bestT;
      const qz = a.z + (b.z - a.z) * bestT;
      const dist = a.d + (b.d - a.d) * bestT;
      best = {
        trail,
        distance: bestLocal,
        index: bestIndex,
        progress: trail.length > 0 ? clamp(dist / trail.length, 0, 1) : 0,
        x: qx,
        z: qz,
      };
    }
  }
  if (best && best.distance > maxDistance) return null;
  return best;
}

/** Piste actuelle : la plus proche dans un rayon donné (par défaut 16 m). */
export function trailAt(domain: DomainData, x: number, z: number, maxDistance = 16): NearestTrail | null {
  return nearestTrail(domain, x, z, undefined, maxDistance);
}

/** Progression (0..1) d'un point sur une piste donnée. */
export function progressOnTrail(trail: Trail, x: number, z: number): number {
  const pts = trail.points;
  let bestLocal = Infinity;
  let bestD = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const len2 = abx * abx + abz * abz;
    const t = len2 > 0 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / len2, 0, 1) : 0;
    const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
    if (d < bestLocal) {
      bestLocal = d;
      bestD = a.d + (b.d - a.d) * t;
    }
  }
  return trail.length > 0 ? clamp(bestD / trail.length, 0, 1) : 0;
}

/** Point et cap de la ligne d'une remontée (t = 0 en bas, 1 en haut). */
export function liftPointAt(lift: Lift, t: number): { x: number; y: number; z: number; yaw: number } {
  const u = clamp(t, 0, 1);
  const x = lift.base.x + (lift.top.x - lift.base.x) * u;
  const z = lift.base.z + (lift.top.z - lift.base.z) * u;
  const ground = heightAt(x, z);
  const clearance = lift.type === 'surface' ? 0 : lift.type === 'cablecar' ? 15 : 10;
  const cabinLift = Math.sin(Math.PI * u);
  const y = ground + clearance + (lift.type === 'surface' ? 0 : cabinLift * (lift.type === 'cablecar' ? 8 : 5));
  return { x, y, z, yaw: Math.atan2(lift.top.x - lift.base.x, lift.top.z - lift.base.z) };
}

export function nearestLiftBase(domain: DomainData, x: number, z: number, maxDistance = 15): { lift: Lift; distance: number } | null {
  let best: { lift: Lift; distance: number } | null = null;
  for (const lift of domain.lifts) {
    const d = Math.hypot(x - lift.base.x, z - lift.base.z);
    if (d <= maxDistance && (!best || d < best.distance)) best = { lift, distance: d };
  }
  // Certains départs sont au sommet (sens unique pratique) : on accepte aussi le haut.
  if (!best) {
    for (const lift of domain.lifts) {
      if (lift.type === 'surface') continue;
      const d = Math.hypot(x - lift.top.x, z - lift.top.z);
      if (d <= 12 && (!best || d < best.distance)) best = { lift, distance: d };
    }
  }
  return best;
}

/** Largeur de la bande damée / balisée d'une piste. */
export function trailHalfWidth(trail: Trail): number {
  if (trail.id === 'combe-du-chamois') return WORLD.trailHalfWidth;
  return trail.difficulty === 'black' ? 6.5 : trail.difficulty === 'yellow' ? 9 : 8.5;
}

/** Distance minimale d'un point au réseau de pistes (pour dégager les arbres). */
export function makeTrailClearance(domain: DomainData, margin = 4): (x: number, z: number) => boolean {
  // Grille spatiale : chaque piste est échantillonnée dans des cellules de 24 m.
  const cell = 24;
  const buckets = new Map<string, TrailPoint[]>();
  const key = (ix: number, iz: number): string => `${ix},${iz}`;
  for (const trail of domain.trails) {
    const pts = trail.points;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 8));
      for (let s = 0; s <= steps; s++) {
        const x = a.x + ((b.x - a.x) * s) / steps;
        const z = a.z + ((b.z - a.z) * s) / steps;
        const k = key(Math.floor(x / cell), Math.floor(z / cell));
        let arr = buckets.get(k);
        if (!arr) {
          arr = [];
          buckets.set(k, arr);
        }
        arr.push({ x, y: 0, z, d: 0 });
      }
    }
  }
  return (x: number, z: number): boolean => {
    const ix = Math.floor(x / cell);
    const iz = Math.floor(z / cell);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const arr = buckets.get(key(ix + dx, iz + dz));
        if (!arr) continue;
        for (const p of arr) {
          if (Math.abs(p.x - x) <= margin && Math.abs(p.z - z) <= margin) {
            // Les points sont espacés de 8 m : un rayon de marge + 2 m suffit.
            if (Math.hypot(p.x - x, p.z - z) <= margin) return true;
          }
        }
      }
    }
    return false;
  };
}

// ── POI, recherche & GPS ────────────────────────────────────────────────────

export function domainPois(domain: DomainData): DomainPoi[] {
  const pois: DomainPoi[] = [];
  for (const t of domain.trails) {
    pois.push({
      kind: 'trail',
      id: t.id,
      name: t.name,
      sub: `${DIFFICULTIES[t.difficulty].label} · ${(t.length / 1000).toFixed(1).replace('.', ',')} km · ${Math.round(t.drop)} m`,
      x: t.x,
      z: t.z,
      color: DIFFICULTIES[t.difficulty].color,
      difficulty: t.difficulty,
      trail: t,
    });
  }
  for (const l of domain.lifts) {
    pois.push({
      kind: 'lift',
      id: l.id,
      name: l.name,
      sub: `${l.typeLabel} · ${l.baseName} → ${l.topName}`,
      x: l.base.x,
      z: l.base.z,
      color: l.color,
      lift: l,
    });
  }
  for (const s of domain.stations) {
    pois.push({
      kind: 'station',
      id: s.id,
      name: s.villageName,
      sub: `Station de ${s.name} · ${s.altitude} m`,
      x: s.x,
      z: s.z,
      color: s.color,
      station: s,
    });
  }
  for (const s of domain.summits) {
    pois.push({
      kind: 'summit',
      id: s.id,
      name: s.name,
      sub: `Sommet · ${s.altitude} m`,
      x: s.x,
      z: s.z,
      color: '#ffffff',
      summit: s,
    });
  }
  return pois;
}

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchPois(pois: readonly DomainPoi[], query: string, limit = 10): DomainPoi[] {
  const q = normalizeText(query);
  if (q.length === 0) return [];
  const words = q.split(' ');
  const scored: Array<{ poi: DomainPoi; score: number }> = [];
  for (const poi of pois) {
    const name = normalizeText(poi.name);
    const hay = `${name} ${normalizeText(poi.sub)}`;
    if (!words.every((w) => hay.includes(w))) continue;
    let score = 0;
    if (name === q) score += 100;
    if (name.startsWith(q)) score += 50;
    if (name.includes(q)) score += 20;
    score += poi.kind === 'station' || poi.kind === 'summit' ? 6 : poi.kind === 'lift' ? 3 : 0;
    scored.push({ poi, score });
  }
  scored.sort((a, b) => b.score - a.score || a.poi.name.localeCompare(b.poi.name, 'fr'));
  return scored.slice(0, limit).map((s) => s.poi);
}

export interface GpsDestination {
  id: string;
  kind: PoiKind;
  name: string;
  x: number;
  z: number;
}

export function gpsFromPoi(poi: DomainPoi): GpsDestination {
  let x = poi.x;
  let z = poi.z;
  if (poi.kind === 'trail') {
    // Le GPS vise l'arrivée de la piste.
    const end = poi.trail.points[poi.trail.points.length - 1];
    x = end.x;
    z = end.z;
  }
  return { id: `${poi.kind}:${poi.id}`, kind: poi.kind, name: poi.name, x, z };
}

export function gpsDistance(gps: GpsDestination, x: number, z: number): number {
  return Math.hypot(gps.x - x, gps.z - z);
}

/** Cap (radians, même convention que le skieur) pour rejoindre une destination GPS. */
export function gpsBearing(gps: GpsDestination, x: number, z: number): number {
  return Math.atan2(gps.x - x, gps.z - z);
}

export { DIFFICULTIES as DIFFICULTY_INFO };
