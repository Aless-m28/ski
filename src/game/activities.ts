/**
 * Zones dédiées, activités, séries d'objectifs, médailles et classements locaux.
 * Logique pure (sans Three.js), testable avec Vitest.
 */
import { trailBaseY, trailCenterX, heightAt, clamp, smoothstep } from './terrain';
import { COMBE_SLALOM_GATES } from './courses';
import type { DisciplineId } from './disciplines';

export type ZoneKind = 'air' | 'circuit' | 'trail' | 'lake' | 'climb' | 'snowpark';

export interface Gate {
  x: number;
  z: number;
  r: number;
  y?: number;
}

export interface Ring3D {
  x: number;
  y: number;
  z: number;
  r: number;
}

export interface Thermal {
  x: number;
  z: number;
  r: number;
  lift: number;
}

export interface WindField {
  /** Vent horizontal (m/s) soufflant vers +x et +z. */
  x: number;
  z: number;
}

export interface ClimbHold {
  x: number;
  y: number;
  z: number;
  /** Décalage latéral demandé (-1, 0, 1). */
  side: number;
  /** Prise alternative : plus rapide mais plus coûteuse en endurance. */
  alt?: boolean;
}

export interface SportZone {
  id: string;
  discipline: DisciplineId;
  kind: ZoneKind;
  name: string;
  short: string;
  description: string;
  icon: string;
  color: string;
  /** Point de téléportation / départ. */
  start: { x: number; z: number; yaw: number; y?: number };
  /** Emprise approximative sur la carte. */
  center: { x: number; z: number };
  radius: number;
  /** Sol de la zone (lac, falaise) ou altitude de départ. */
  iceY?: number;
  baseY?: number;
  landing?: { x: number; z: number; r: number; y: number };
  rings?: Ring3D[];
  thermals?: Thermal[];
  wind?: WindField;
  gates?: Gate[];
  slalomGates?: Gate[];
  rails?: Gate[];
  holds?: ClimbHold[];
  /** Prises alternatives à chaque étage (même rangée que holds[i]). */
  altHolds?: ClimbHold[];
  climbHeight?: number;
}

/** Lac gelé : combe plate au-delà de l'arrivée, plan incliné qui épouse le sol. */
export const LAKE = {
  cx: trailCenterX(900),
  cz: 900,
  radius: 36,
  yAt(z: number): number {
    return trailBaseY(z) + 0.85;
  },
};

export function iceHeightAt(x: number, z: number): number {
  // Le lac suit l'axe central de la vallée.
  const dx = x - trailCenterX(z);
  const inside = Math.max(0, 1 - Math.abs(dx) / LAKE.radius);
  return LAKE.yAt(z) + Math.max(0, 0.4 * (1 - inside)) * 0;
}

/**
 * Snowpark des Arolles : halfpipe creusé dans la neige et tremplins alignés sur l'axe de la piste.
 * Le profil est partagé par le rendu et la physique (source unique de vérité).
 */
export const SNOWPARK = {
  cx: -280,
  cz: 360,
  halfLen: 28,
  floorHalf: 4.0,
  wallEdge: 9.4,
  wallHeight: 3.1,
  lift: 0.28,
  kickers: [
    { x: 0, z: -15, w: 5.2, l: 6.4, h: 1.65 },
    { x: 0, z: 1, w: 5.4, l: 6.8, h: 1.85 },
    { x: 0, z: 17, w: 5.2, l: 6.4, h: 1.7 },
    { x: -3.0, z: -24, w: 2.6, l: 5.2, h: 1.1 },
  ],
} as const;

/** Surélévation du snowpark au-dessus du terrain naturel (0 hors du park). */
export function snowparkOffsetAt(x: number, z: number): number {
  const dx = x - SNOWPARK.cx;
  const dz = z - SNOWPARK.cz;
  const az = Math.abs(dz);
  let off = 0;
  if (az < SNOWPARK.halfLen && Math.abs(dx) <= SNOWPARK.wallEdge + 0.35) {
    const endFade = 1 - smoothstep(SNOWPARK.halfLen - 4, SNOWPARK.halfLen, az);
    const lateral = clamp((Math.abs(dx) - SNOWPARK.floorHalf) / (SNOWPARK.wallEdge - SNOWPARK.floorHalf), 0, 1);
    const wall = SNOWPARK.wallHeight * lateral * lateral * (3 - 2 * lateral);
    off += (SNOWPARK.lift + wall) * endFade;
  }
  for (const k of SNOWPARK.kickers) {
    if (Math.abs(dx - k.x) <= k.w / 2 && Math.abs(dz - k.z) <= k.l / 2) {
      const t = clamp((dz - k.z + k.l / 2) / k.l, 0, 1);
      // Rampe absolue : on compense la pente du plan pour que le tremplin monte vraiment
      // depuis son pied (et forme une lèvre nette au-dessus du sol en contrebas).
      const zStart = k.z - k.l / 2;
      off += Math.max(0, -PARK_SLOPE_Z) * (dz - zStart) + k.h * Math.pow(t, 1.12);
    }
  }
  return off;
}

/** Plan de base du park : pente régulière dans l'axe de la piste, sans dévers latéral. */
const PARK_CENTER_Y = heightAt(SNOWPARK.cx, SNOWPARK.cz);
const PARK_SLOPE_Z =
  (heightAt(SNOWPARK.cx, SNOWPARK.cz + SNOWPARK.halfLen) - heightAt(SNOWPARK.cx, SNOWPARK.cz - SNOWPARK.halfLen)) /
  (SNOWPARK.halfLen * 2);

/** Fondu 0..1 entre le terrain naturel et la plateforme du park (1 dans l'emprise du pipe). */
export function snowparkBlendAt(x: number, z: number): number {
  const ax = Math.abs(x - SNOWPARK.cx);
  const az = Math.abs(z - SNOWPARK.cz);
  const bx = 1 - smoothstep(SNOWPARK.wallEdge + 0.35, SNOWPARK.wallEdge + 13, ax);
  const bz = 1 - smoothstep(SNOWPARK.halfLen, SNOWPARK.halfLen + 13, az);
  return bx * bz;
}

/** Hauteur du sol du park (physique et rendu) : plateforme lissée + profil du halfpipe et des kickers. */
export function snowparkHeightAt(x: number, z: number): number {
  const raw = heightAt(x, z);
  const blend = snowparkBlendAt(x, z);
  if (blend <= 0) return raw;
  const plane = PARK_CENTER_Y + PARK_SLOPE_Z * (z - SNOWPARK.cz) + snowparkOffsetAt(x, z);
  return raw + (plane - raw) * blend;
}

export function inSnowpark(x: number, z: number, margin = 0): boolean {
  return Math.abs(x - SNOWPARK.cx) <= SNOWPARK.wallEdge + 8 + margin && Math.abs(z - SNOWPARK.cz) <= SNOWPARK.halfLen + 26 + margin;
}

function ringRoute(
  ax: number,
  az: number,
  ay: number,
  bx: number,
  bz: number,
  by: number,
  ts: number[],
  mode: 'linear' | 'glide' | 'ground',
  clearance: number,
  radius: number,
): Ring3D[] {
  const dist = Math.hypot(bx - ax, bz - az);
  return ts.map((t) => {
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    const ground = heightAt(x, z);
    let y: number;
    if (mode === 'linear') y = ay + (by - ay) * t;
    else if (mode === 'glide') y = ay - dist * t * 0.14;
    else y = ground + clearance;
    y = Math.max(ground + Math.min(clearance, 12), y);
    return { x, y: Math.max(y, ground + 10), z, r: radius };
  });
}

// ── Construction des zones ───────────────────────────────────────────────────

function buildZones(): SportZone[] {
  const zones: SportZone[] = [];

  // 1. Wingsuit : falaise ouest → atterrissage dans la vallée.
  {
    const sx = -430;
    const sz = -540;
    const lx = -40;
    const lz = 250;
    const ground = heightAt(sx, sz);
    const startY = ground + 24;
    const landY = heightAt(lx, lz);
    const yaw = Math.atan2(lx - sx, lz - sz);
    zones.push({
      id: 'wingsuit-falaise',
      discipline: 'wingsuit',
      kind: 'air',
      name: 'Falaise de l’Aigle',
      short: 'WINGSUIT',
      description: 'Plonge depuis la passerelle de la falaise ouest, traverse les anneaux et pose-toi dans la vallée.',
      icon: '🪂',
      color: '#f97316',
      start: { x: sx, z: sz, yaw, y: startY },
      center: { x: (sx + lx) / 2, z: (sz + lz) / 2 },
      radius: 250,
      baseY: ground,
      landing: { x: lx, z: lz, r: 34, y: landY },
      rings: ringRoute(sx, sz, startY, lx, lz, landY, [0.16, 0.33, 0.5, 0.67, 0.84], 'linear', 13, 13),
    });
  }

  // 2. Parapente : décollage du Belvédère est → atterrissage près des Cristaux.
  {
    const sx = 420;
    const sz = -420;
    const lx = 140;
    const lz = 180;
    const ground = heightAt(sx, sz);
    const startY = ground + 12;
    const landY = heightAt(lx, lz);
    const yaw = Math.atan2(lx - sx, lz - sz);
    zones.push({
      id: 'parapente-belvedere',
      discipline: 'paraglider',
      kind: 'air',
      name: 'Décollage du Belvédère',
      short: 'PARAPENTE',
      description: 'Décolle de l’arête est, prends les courants ascendants et pose-toi sur la cible près des Cristaux.',
      icon: '🪂',
      color: '#38bdf8',
      start: { x: sx, z: sz, yaw, y: startY },
      center: { x: 280, z: -120 },
      radius: 190,
      baseY: ground,
      landing: { x: lx, z: lz, r: 28, y: landY },
      rings: ringRoute(sx, sz, startY, lx, lz, landY, [0.16, 0.33, 0.5, 0.67, 0.84], 'glide', 20, 15),
      thermals: [
        { x: 340, z: -190, r: 64, lift: 4.4 },
        { x: 228, z: 50, r: 60, lift: 4.0 },
      ],
      // Vent d'ouest-sud-ouest : pousse vers l'est et le nord, plus fort en altitude.
      wind: { x: 2.3, z: 1.7 },
    });
  }

  // 3. Snowmobile : circuit des Bergers, au-dessus de Valmont.
  {
    const cx = 200;
    const cz = 770;
    const rx = 78;
    const rz = 46;
    const gates: Gate[] = [];
    // Départ à l'ouest du circuit ; les portiques suivent la boucle dans l'ordre de passage.
    const a0 = Math.PI;
    for (let i = 0; i < 8; i++) {
      const a = a0 + (i / 8) * Math.PI * 2;
      gates.push({ x: cx + Math.cos(a) * rx, z: cz + Math.sin(a) * rz, r: 12 });
    }
    const sx = gates[0].x;
    const sz = gates[0].z;
    const yaw = Math.atan2(-Math.sin(a0) * rx, Math.cos(a0) * rz);
    const slalomGates: Gate[] = [];
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      slalomGates.push({ x: cx - 46 + t * 92 + Math.sin(t * Math.PI * 2.2) * 14, z: cz - 10 + Math.cos(t * Math.PI * 2.2) * 22, r: 6.5 });
    }
    zones.push({
      id: 'circuit-snowmobile',
      discipline: 'snowmobile',
      kind: 'circuit',
      name: 'Circuit des Bergers',
      short: 'MOTONEIGE',
      description: 'Boucle damée au-dessus de Valmont : deux tours chronométrés ou slalom entre les balises.',
      icon: '🏍',
      color: '#a78bfa',
      start: { x: sx, z: sz, yaw },
      center: { x: cx, z: cz },
      radius: 95,
      gates,
      slalomGates,
    });
  }

  // 4. VTT : sentier des Arolles, de la forêt au village.
  {
    const route: Array<{ x: number; z: number }> = [];
    const gates: Gate[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const x = -244 + 12 * t + Math.sin(t * Math.PI * 2.2) * 14;
      const z = -120 + 620 * t;
      route.push({ x, z });
      if (i > 0) gates.push({ x, z, r: 9 });
    }
    const rails: Gate[] = [0, 1, 2, 3].map((i) => {
      const idx = 1 + i;
      const a = route[Math.min(route.length - 1, idx)];
      const b = route[idx + 1] ?? route[idx];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.max(1, Math.hypot(dx, dz));
      const off = (i % 2 === 0 ? 1 : -1) * 8;
      return { x: a.x + (-dz / len) * off, z: a.z + (dx / len) * off, r: 6 };
    });
    const first = route[1];
    zones.push({
      id: 'vtt-sentier',
      discipline: 'mountainbike',
      kind: 'trail',
      name: 'Sentier des Arolles',
      short: 'VTT',
      description: 'Sentier en lacets à travers les sapins : checkpoints, rails et arrivée au village des Arolles.',
      icon: '🚵',
      color: '#22c55e',
      start: { x: route[0].x, z: route[0].z, yaw: Math.atan2(first.x - route[0].x, first.z - route[0].z) },
      center: { x: -242, z: 190 },
      radius: 150,
      gates,
      rails,
    });
  }

  // 5. Lac gelé de Valmont : patinoire naturelle.
  {
    const cx = LAKE.cx;
    const cz = LAKE.cz;
    const gates: Gate[] = [];
    // Anneau : départ au point sud, sens anti-horaire (sud → ouest → nord → est).
    const a0 = Math.PI / 2;
    for (let i = 0; i < 8; i++) {
      const a = a0 + (i / 8) * Math.PI * 2;
      gates.push({ x: cx + Math.cos(a) * 21, z: cz + Math.sin(a) * 13, r: 5.5 });
    }
    const slalomGates: Gate[] = [];
    // Slalom : du sud (plot 1) vers le nord en zigzag.
    for (let i = 0; i < 6; i++) {
      slalomGates.push({ x: cx + (i % 2 === 0 ? -8 : 8), z: cz + 16 - i * 6.4, r: 4.2 });
    }
    zones.push({
      id: 'lac-glace',
      discipline: 'iceskate',
      kind: 'lake',
      name: 'Lac Gelé de Valmont',
      short: 'PATINAGE',
      description: 'Lac gelé au fond de la vallée : vitesse sur l’anneau ou slalom entre les plots.',
      icon: '⛸',
      color: '#67e8f9',
      start: { x: cx, z: cz + 24, yaw: Math.PI },
      center: { x: cx, z: cz },
      radius: LAKE.radius,
      iceY: LAKE.yAt(cz),
      gates,
      slalomGates,
    });
  }

  // 6. Voie d’escalade / alpinisme : paroi des Cristaux.
  {
    const sx = 405;
    const sz = -120;
    const baseY = heightAt(sx, sz);
    const holds: ClimbHold[] = [];
    const altHolds: ClimbHold[] = [];
    const n = 16;
    // La dalle est inclinée vers l'amont : les prises suivent sa face avant.
    const tilt = -Math.atan2(6, 46);
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 1 ? 0 : Math.floor(i / 2) % 2 === 0 ? 1 : -1;
      const hy = 1.3 + (i / (n - 1)) * 45.4;
      const localZ = 0.7;
      const wz = sz + Math.sin(tilt) * hy + Math.cos(tilt) * localZ;
      holds.push({ x: sx + side * 1.85 + Math.sin(i * 1.3) * 0.45, y: hy, z: wz, side });
      // Deuxième prise à la même hauteur, de l'autre côté : libre au joueur.
      const altSide = side === 0 ? (Math.floor(i / 2) % 2 === 0 ? -1 : 1) : 0;
      altHolds.push({ x: sx + altSide * 1.85 + Math.sin(i * 1.7 + 0.8) * 0.4, y: hy + 0.12, z: wz, side: altSide, alt: true });
    }
    zones.push({
      id: 'voie-cristaux',
      discipline: 'alpinism',
      kind: 'climb',
      name: 'Voie des Cristaux',
      short: 'ALPINISME',
      description: 'Paroi rocheuse équipée de 16 prises : grimpe jusqu’au sommet de la voie, piolet et baudrier sur le dos.',
      icon: '🧗',
      color: '#fb7185',
      start: { x: sx, z: sz + 4.2, yaw: Math.PI },
      center: { x: sx, z: sz },
      radius: 24,
      baseY,
      climbHeight: 46,
      holds,
      altHolds,
    });
  }

  // 7. Snowpark des Arolles : halfpipe et modules freestyle.
  {
    const cx = SNOWPARK.cx;
    const cz = SNOWPARK.cz;
    zones.push({
      id: 'snowpark-arolles',
      discipline: 'snowboard',
      kind: 'snowpark',
      name: 'Snowpark des Arolles',
      short: 'SNOWPARK',
      description: 'Halfpipe et tremplins jouables : descends l’axe, saute les kickers et enchaîne les 360°.',
      icon: '🏂',
      color: '#818cf8',
      start: { x: cx, z: cz - 56, yaw: 0 },
      center: { x: cx, z: cz },
      radius: 56,
    });
  }

  return zones;
}

export const ZONES: readonly SportZone[] = buildZones();
export const ZONE_BY_ID: Record<string, SportZone> = Object.fromEntries(ZONES.map((z) => [z.id, z]));

/** Zone compatible avec une discipline (les disciplines de neige sont libres partout). */
export function zoneForDiscipline(id: DisciplineId): SportZone | null {
  if (id === 'alpine' || id === 'sled') return null;
  if (id === 'snowboard') return ZONE_BY_ID['snowpark-arolles'] ?? null;
  return ZONES.find((z) => z.discipline === id) ?? null;
}

function distToPolyline(x: number, z: number, pts: readonly { x: number; z: number }[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / len2, 0, 1);
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
  }
  return best;
}

/** Distance d'un point au tracé de la zone (corridor pour le sentier VTT, rayon sinon). */
export function zoneDistance(zone: SportZone, x: number, z: number): number {
  if (zone.kind === 'trail') {
    const pts = [zone.start, ...(zone.gates ?? [])];
    return Math.min(distToPolyline(x, z, pts), Math.hypot(x - zone.start.x, z - zone.start.z));
  }
  return Math.hypot(x - zone.center.x, z - zone.center.z);
}

export function zoneAt(x: number, z: number, margin = 8): SportZone | null {
  for (const zone of ZONES) {
    if (zone.kind === 'air') continue;
    const limit = zone.kind === 'trail' ? 26 + margin : zone.radius + margin;
    if (zoneDistance(zone, x, z) <= limit) return zone;
  }
  return null;
}

/** Vrai si la discipline peut se pratiquer ici (les disciplines de neige partout). */
export function canUseDiscipline(id: DisciplineId, x: number, z: number): boolean {
  if (id === 'alpine' || id === 'snowboard' || id === 'sled') return true;
  const zone = zoneAt(x, z, 10);
  return zone !== null && zone.discipline === id;
}

// ── Activités ────────────────────────────────────────────────────────────────

export type ActivityKind = 'descent' | 'slalom' | 'speed' | 'rings' | 'landing' | 'circuit' | 'rails' | 'tricks' | 'climb';

export interface ActivityDef {
  id: string;
  discipline: DisciplineId;
  zoneId: string;
  kind: ActivityKind;
  name: string;
  objective: string;
  icon: string;
  /** Cible : nombre de portes/anneaux/tours/figures, ou vitesse en km/h. */
  target: number;
  /** Durée max en secondes (0 = illimité). */
  timeLimit: number;
  /** Record : temps plus court = mieux, ou score plus haut = mieux. */
  lowerIsBetter: boolean;
  /** Seuils de médaille (bronze, argent, or). */
  thresholds: { bronze: number; silver: number; gold: number };
  rewardXp: number;
  rewardCredits: number;
  /** Parcours de portes : lac (anneau), slalom, ou circuit. */
  course?: 'ring' | 'slalom' | 'loop';
  /** Piste à terminer (descentes). */
  trailId?: string;
  /** Difficulté estimée 1..3 pour l'affichage. */
  level: 1 | 2 | 3;
}

function gatesOnCombe(): Gate[] {
  return COMBE_SLALOM_GATES;
}

export const ACTIVITIES: readonly ActivityDef[] = [
  // Ski alpin
  {
    id: 'alpine-descente', discipline: 'alpine', zoneId: 'combe', kind: 'descent', trailId: 'combe-du-chamois',
    name: 'Descente du Chamois', objective: 'Terminer la Combe du Chamois en moins de 95 s.', icon: '⛷',
    target: 1, timeLimit: 0, lowerIsBetter: true, thresholds: { bronze: 95, silver: 72, gold: 58 }, rewardXp: 120, rewardCredits: 80, level: 1,
  },
  {
    id: 'alpine-slalom', discipline: 'alpine', zoneId: 'combe', kind: 'slalom', course: 'ring',
    name: 'Slalom du Chamois', objective: 'Franchir les 6 portes du slalom dans l’ordre.', icon: '🚩',
    target: 6, timeLimit: 55, lowerIsBetter: true, thresholds: { bronze: 48, silver: 36, gold: 27 }, rewardXp: 140, rewardCredits: 90, level: 2,
  },
  {
    id: 'alpine-vitesse', discipline: 'alpine', zoneId: 'combe', kind: 'speed',
    name: 'Vitesse sur la Combe', objective: 'Atteindre 72 km/h sur la piste.', icon: '⏱',
    target: 72, timeLimit: 60, lowerIsBetter: false, thresholds: { bronze: 72, silver: 88, gold: 102 }, rewardXp: 130, rewardCredits: 85, level: 2,
  },
  // Snowboard
  {
    id: 'snowboard-descente', discipline: 'snowboard', zoneId: 'combe', kind: 'descent', trailId: 'combe-du-chamois',
    name: 'Descente en snowboard', objective: 'Terminer la Combe du Chamois en snowboard.', icon: '🏂',
    target: 1, timeLimit: 0, lowerIsBetter: true, thresholds: { bronze: 110, silver: 84, gold: 68 }, rewardXp: 130, rewardCredits: 90, level: 1,
  },
  {
    id: 'snowboard-freestyle', discipline: 'snowboard', zoneId: 'snowpark-arolles', kind: 'tricks',
    name: 'Freestyle au snowpark', objective: 'Réussir 2 figures (360°) dans le snowpark.', icon: '🌀',
    target: 2, timeLimit: 70, lowerIsBetter: true, thresholds: { bronze: 62, silver: 45, gold: 32 }, rewardXp: 150, rewardCredits: 100, level: 2,
  },
  {
    id: 'snowboard-halfpipe', discipline: 'snowboard', zoneId: 'snowpark-arolles', kind: 'tricks',
    name: 'Halfpipe des Arolles', objective: 'Enchaîner 3 figures dans le halfpipe.', icon: '🛹',
    target: 3, timeLimit: 85, lowerIsBetter: true, thresholds: { bronze: 76, silver: 58, gold: 42 }, rewardXp: 180, rewardCredits: 120, level: 3,
  },
  // Luge
  {
    id: 'sled-descente', discipline: 'sled', zoneId: 'combe', kind: 'descent', trailId: 'combe-du-chamois',
    name: 'Luge lancée', objective: 'Terminer la Combe du Chamois en luge.', icon: '🛷',
    target: 1, timeLimit: 0, lowerIsBetter: true, thresholds: { bronze: 105, silver: 82, gold: 66 }, rewardXp: 130, rewardCredits: 90, level: 1,
  },
  {
    id: 'sled-slalom', discipline: 'sled', zoneId: 'combe', kind: 'slalom', course: 'ring',
    name: 'Slalom en luge', objective: 'Franchir les 6 portes sans chuter.', icon: '🚩',
    target: 6, timeLimit: 55, lowerIsBetter: true, thresholds: { bronze: 50, silver: 38, gold: 29 }, rewardXp: 150, rewardCredits: 100, level: 2,
  },
  {
    id: 'sled-vitesse', discipline: 'sled', zoneId: 'combe', kind: 'speed',
    name: 'Luge à toute allure', objective: 'Atteindre 82 km/h en luge.', icon: '⏱',
    target: 82, timeLimit: 60, lowerIsBetter: false, thresholds: { bronze: 82, silver: 96, gold: 112 }, rewardXp: 140, rewardCredits: 95, level: 2,
  },
  // Wingsuit
  {
    id: 'wingsuit-race', discipline: 'wingsuit', zoneId: 'wingsuit-falaise', kind: 'rings', course: 'ring',
    name: 'Course de wingsuit', objective: 'Traverser les 5 anneaux puis te poser dans la vallée.', icon: '🪂',
    target: 5, timeLimit: 110, lowerIsBetter: true, thresholds: { bronze: 95, silver: 72, gold: 55 }, rewardXp: 220, rewardCredits: 150, level: 2,
  },
  {
    id: 'wingsuit-landing', discipline: 'wingsuit', zoneId: 'wingsuit-falaise', kind: 'landing',
    name: 'Atterrissage de précision', objective: 'Te poser au centre de la cible de la vallée.', icon: '🎯',
    target: 1, timeLimit: 110, lowerIsBetter: false, thresholds: { bronze: 0.45, silver: 0.7, gold: 0.9 }, rewardXp: 220, rewardCredits: 150, level: 3,
  },
  // Parapente
  {
    id: 'parapente-rings', discipline: 'paraglider', zoneId: 'parapente-belvedere', kind: 'rings', course: 'ring',
    name: 'Vol des anneaux', objective: 'Passer les 5 anneaux et te poser près des Cristaux.', icon: '🪂',
    target: 5, timeLimit: 170, lowerIsBetter: true, thresholds: { bronze: 155, silver: 120, gold: 95 }, rewardXp: 220, rewardCredits: 150, level: 2,
  },
  {
    id: 'parapente-landing', discipline: 'paraglider', zoneId: 'parapente-belvedere', kind: 'landing',
    name: 'Pose au mille-feuille', objective: 'Te poser au centre de la cible des Cristaux.', icon: '🎯',
    target: 1, timeLimit: 170, lowerIsBetter: false, thresholds: { bronze: 0.45, silver: 0.7, gold: 0.9 }, rewardXp: 220, rewardCredits: 150, level: 3,
  },
  // Snowmobile
  {
    id: 'snowmobile-circuit', discipline: 'snowmobile', zoneId: 'circuit-snowmobile', kind: 'circuit', course: 'loop',
    name: 'Deux tours au circuit', objective: 'Parcourir 2 tours du circuit des Bergers.', icon: '🏍',
    target: 2, timeLimit: 95, lowerIsBetter: true, thresholds: { bronze: 88, silver: 68, gold: 54 }, rewardXp: 200, rewardCredits: 140, level: 2,
  },
  {
    id: 'snowmobile-slalom', discipline: 'snowmobile', zoneId: 'circuit-snowmobile', kind: 'slalom', course: 'slalom',
    name: 'Slalom motoneige', objective: 'Franchir les 6 balises du slalom.', icon: '🚩',
    target: 6, timeLimit: 55, lowerIsBetter: true, thresholds: { bronze: 48, silver: 36, gold: 27 }, rewardXp: 200, rewardCredits: 140, level: 2,
  },
  // VTT
  {
    id: 'vtt-descente', discipline: 'mountainbike', zoneId: 'vtt-sentier', kind: 'rails',
    name: 'Descente VTT', objective: 'Suivre le sentier et franchir les 6 checkpoints.', icon: '🚵',
    target: 6, timeLimit: 110, lowerIsBetter: true, thresholds: { bronze: 100, silver: 76, gold: 60 }, rewardXp: 200, rewardCredits: 140, level: 2,
  },
  {
    id: 'vtt-rails', discipline: 'mountainbike', zoneId: 'vtt-sentier', kind: 'rails',
    name: 'Rails et modules VTT', objective: 'Passer les 4 rails du sentier à bonne vitesse.', icon: '🛤',
    target: 4, timeLimit: 110, lowerIsBetter: true, thresholds: { bronze: 105, silver: 82, gold: 66 }, rewardXp: 220, rewardCredits: 150, level: 3,
  },
  // Patinage sur lac gelé
  {
    id: 'iceskate-speed', discipline: 'iceskate', zoneId: 'lac-glace', kind: 'circuit', course: 'loop',
    name: 'Anneau de vitesse', objective: 'Parcourir 2 tours de l’anneau du lac gelé.', icon: '⛸',
    target: 2, timeLimit: 80, lowerIsBetter: true, thresholds: { bronze: 74, silver: 56, gold: 44 }, rewardXp: 200, rewardCredits: 140, level: 2,
  },
  {
    id: 'iceskate-slalom', discipline: 'iceskate', zoneId: 'lac-glace', kind: 'slalom', course: 'slalom',
    name: 'Slalom sur glace', objective: 'Franchir les 6 plots du lac sans sortir de la glace.', icon: '🚩',
    target: 6, timeLimit: 45, lowerIsBetter: true, thresholds: { bronze: 40, silver: 29, gold: 21 }, rewardXp: 200, rewardCredits: 140, level: 2,
  },
  // Alpinisme / escalade
  {
    id: 'alpinisme-voie', discipline: 'alpinism', zoneId: 'voie-cristaux', kind: 'climb',
    name: 'Voie des Cristaux', objective: 'Grimper les 16 prises jusqu’au sommet de la voie.', icon: '🧗',
    target: 16, timeLimit: 100, lowerIsBetter: true, thresholds: { bronze: 90, silver: 64, gold: 46 }, rewardXp: 220, rewardCredits: 150, level: 2,
  },
  {
    id: 'alpinisme-express', discipline: 'alpinism', zoneId: 'voie-cristaux', kind: 'climb',
    name: 'Ascension express', objective: 'Atteindre le sommet de la voie en moins de 70 s.', icon: '⛰',
    target: 16, timeLimit: 70, lowerIsBetter: true, thresholds: { bronze: 68, silver: 48, gold: 34 }, rewardXp: 240, rewardCredits: 170, level: 3,
  },
];

export const ACTIVITY_BY_ID: Record<string, ActivityDef> = Object.fromEntries(ACTIVITIES.map((a) => [a.id, a]));

export function activitiesForDiscipline(id: DisciplineId): ActivityDef[] {
  return ACTIVITIES.filter((a) => a.discipline === id);
}

export function activitiesForZone(zoneId: string): ActivityDef[] {
  return ACTIVITIES.filter((a) => a.zoneId === zoneId);
}

export function primaryActivityForZone(zoneId: string): ActivityDef | null {
  return ACTIVITIES.find((a) => a.zoneId === zoneId) ?? null;
}

// ── Médailles & classements ──────────────────────────────────────────────────

export type Medal = 'bronze' | 'silver' | 'gold';
export const MEDAL_ORDER: Record<Medal, number> = { bronze: 1, silver: 2, gold: 3 };
export const MEDAL_LABEL: Record<Medal, string> = { bronze: 'Bronze', silver: 'Argent', gold: 'Or' };
export const MEDAL_ICON: Record<Medal, string> = { bronze: '🥉', silver: '🥈', gold: '🥇' };

export interface ActivityResult {
  time: number;
  score: number;
  completed: boolean;
}

/** Médaille obtenue (ou null) pour un résultat donné. */
export function medalFor(def: ActivityDef, result: ActivityResult): Medal | null {
  if (!result.completed) return null;
  const v = def.lowerIsBetter ? result.time : result.score;
  const t = def.thresholds;
  if (def.lowerIsBetter) {
    if (v <= t.gold) return 'gold';
    if (v <= t.silver) return 'silver';
    if (v <= t.bronze) return 'bronze';
  } else {
    if (v >= t.gold) return 'gold';
    if (v >= t.silver) return 'silver';
    if (v >= t.bronze) return 'bronze';
  }
  return null;
}

export function betterMedal(a: Medal | null | undefined, b: Medal | null | undefined): Medal | null {
  const va = a ? MEDAL_ORDER[a] : 0;
  const vb = b ? MEDAL_ORDER[b] : 0;
  return va >= vb ? (a ?? null) : (b ?? null);
}

export interface LeaderboardEntry {
  name: string;
  value: number;
  isPlayer: boolean;
}

export interface Leaderboard {
  entries: LeaderboardEntry[];
  rank: number | null;
  /** Mention affichée à l'écran : aucun classement en ligne n'existe. */
  note: string;
}

export const LOCAL_RECORDS_NOTE =
  'Aucun classement en ligne : seuls vos records personnels, enregistrés sur cet appareil, sont affichés.';

/**
 * Records locaux honnêtes : une seule entrée réelle (le meilleur résultat du joueur).
 * Aucun rival fictif, aucun serveur, aucun autre joueur.
 */
export function localLeaderboard(def: ActivityDef, playerBest: ActivityResult | null): Leaderboard {
  const entries: LeaderboardEntry[] = playerBest
    ? [{ name: 'Vous', value: def.lowerIsBetter ? playerBest.time : playerBest.score, isPlayer: true }]
    : [];
  return { entries, rank: playerBest ? 1 : null, note: LOCAL_RECORDS_NOTE };
}

// ── Séries d'objectifs par discipline ────────────────────────────────────────

export interface SeriesObjective {
  id: string;
  discipline: DisciplineId;
  tier: 1 | 2 | 3;
  title: string;
  description: string;
  /** Condition évaluée à partir des activités/médailles de la discipline. */
  need: 'complete-one' | 'silver-one' | 'gold-one' | 'complete-all';
  rewardXp: number;
  rewardCredits: number;
}

const SERIES_TITLES: Record<number, [string, string]> = {
  1: ['Premiers pas', 'Réussir une activité de la discipline.'],
  2: ['Médaillé d’argent', 'Décrocher au moins une médaille d’argent dans la discipline.'],
  3: ['Médaillé d’or', 'Décrocher au moins une médaille d’or dans la discipline.'],
};

const SERIES_DISCIPLINES: DisciplineId[] = [
  'alpine',
  'snowboard',
  'sled',
  'wingsuit',
  'paraglider',
  'snowmobile',
  'mountainbike',
  'iceskate',
  'alpinism',
];

export const SERIES: readonly SeriesObjective[] = SERIES_DISCIPLINES.flatMap((discipline, di) => {
  const base = 80 + di * 10;
  const needs: SeriesObjective['need'][] = ['complete-one', 'silver-one', 'gold-one'];
  return needs.map((need, i) => ({
    id: `${discipline}-serie-${i + 1}`,
    discipline,
    tier: (i + 1) as 1 | 2 | 3,
    title: SERIES_TITLES[i + 1][0],
    description: SERIES_TITLES[i + 1][1],
    need,
    rewardXp: base + i * 90,
    rewardCredits: Math.round((base + i * 90) * 0.7),
  }));
});

export const SERIES_BY_ID: Record<string, SeriesObjective> = Object.fromEntries(SERIES.map((s) => [s.id, s]));

export interface DisciplineActivityStats {
  completed: number;
  total: number;
  bestMedal: Medal | null;
}

export function seriesDone(def: SeriesObjective, stats: DisciplineActivityStats): boolean {
  switch (def.need) {
    case 'complete-one':
      return stats.completed >= 1;
    case 'silver-one':
      return stats.bestMedal === 'silver' || stats.bestMedal === 'gold';
    case 'gold-one':
      return stats.bestMedal === 'gold';
    case 'complete-all':
      return stats.total > 0 && stats.completed >= stats.total;
  }
  return false;
}

// ── Exploration par massif & récompenses de collection ───────────────────────

export interface CollectionMilestone {
  id: string;
  title: string;
  description: string;
  rewardXp: number;
  rewardCredits: number;
}

export const COLLECTION_MILESTONES: readonly CollectionMilestone[] = [
  { id: 'trails-25', title: '25 pistes parcourues', description: 'Découvrir 25 pistes du domaine.', rewardXp: 150, rewardCredits: 100 },
  { id: 'trails-75', title: '75 pistes parcourues', description: 'Découvrir 75 pistes du domaine.', rewardXp: 350, rewardCredits: 220 },
  { id: 'trails-150', title: '150 pistes parcourues', description: 'Découvrir 150 pistes du domaine.', rewardXp: 700, rewardCredits: 420 },
  { id: 'trails-all', title: 'Domaine complet', description: 'Parcourir les 260 pistes.', rewardXp: 1500, rewardCredits: 900 },
  { id: 'lifts-all', title: 'Toutes les remontées', description: 'Emprunter les 13 remontées.', rewardXp: 450, rewardCredits: 280 },
  { id: 'summits-all', title: 'Les 4 sommets', description: 'Atteindre les 4 sommets du massif.', rewardXp: 500, rewardCredits: 320 },
  { id: 'stations-all', title: 'Les 3 stations', description: 'Visiter Valmont, Les Arolles et Les Cristaux.', rewardXp: 300, rewardCredits: 200 },
  { id: 'zones-all', title: 'Toutes les zones', description: 'Découvrir les 7 zones dédiées du domaine.', rewardXp: 500, rewardCredits: 320 },
  { id: 'medals-10', title: 'Trophée du massif', description: 'Obtenir 10 médailles (toutes activités confondues).', rewardXp: 600, rewardCredits: 380 },
  { id: 'medals-21', title: 'Légende de Valmont', description: 'Obtenir 21 médailles d’activité.', rewardXp: 1200, rewardCredits: 750 },
];

export interface MilestoneCounts {
  trails: number;
  lifts: number;
  summits: number;
  stations: number;
  zones: number;
  medals: number;
}

export function milestoneDone(m: CollectionMilestone, c: MilestoneCounts): boolean {
  switch (m.id) {
    case 'trails-25':
      return c.trails >= 25;
    case 'trails-75':
      return c.trails >= 75;
    case 'trails-150':
      return c.trails >= 150;
    case 'trails-all':
      return c.trails >= 260;
    case 'lifts-all':
      return c.lifts >= 13;
    case 'summits-all':
      return c.summits >= 4;
    case 'stations-all':
      return c.stations >= 3;
    case 'zones-all':
      return c.zones >= ZONES.length;
    case 'medals-10':
      return c.medals >= 10;
    case 'medals-21':
      return c.medals >= 21;
    default:
      return false;
  }
}

/** Estimation honnête de la durée de jeu (heures réelles). */
export const PLAY_TIME_ESTIMATE = {
  activitiesOnce: '45 min à 1 h 30',
  allMedalsGold: '2 à 4 h',
  fullCollection: '6 à 12 h',
  note: 'Estimations pour un joueur moyen : une activité dure 1 à 3 min, une descente 1 à 2 min. Aucun contenu artificiel : la durée vient des 260 pistes, des 21 activités et des records à battre.',
};

/** Utilitaires pour les portiques de slalom sur la Combe. */
export function combeSlalomGates(): Gate[] {
  return gatesOnCombe();
}

export function activityStartGate(def: ActivityDef, zone: SportZone): Gate | null {
  if (def.kind !== 'slalom' && def.kind !== 'rails' && def.kind !== 'circuit') return null;
  const g = def.course === 'slalom' ? zone.slalomGates : def.course === 'loop' ? zone.gates : zone.gates;
  return g && g.length > 0 ? g[0] : null;
}

/** Cap vers un point (même convention que le joueur : atan2(dx, dz)). */
export function yawTo(ax: number, az: number, bx: number, bz: number): number {
  return Math.atan2(bx - ax, bz - az);
}

/** Altitude de la piste de slalom sur la Combe, pour le rendu. */
export function combeGateY(g: Gate): number {
  return heightAt(g.x, g.z);
}

