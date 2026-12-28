/** Disciplines jouables : ski, snowboard, luge + sports aériens, véhicules, glace et montagne. */
export type DisciplineId =
  | 'alpine'
  | 'snowboard'
  | 'sled'
  | 'wingsuit'
  | 'paraglider'
  | 'snowmobile'
  | 'mountainbike'
  | 'iceskate'
  | 'alpinism';

export type EquipmentKind = 'skis' | 'snowboard' | 'sled' | 'wingsuit' | 'paraglider' | 'snowmobile' | 'bike' | 'skates' | 'climbing';

export interface DisciplinePhysics {
  turnMul: number;
  gripMul: number;
  brakeMul: number;
  dragMul: number;
  offTrailDragMul: number;
  rollFrictionMul: number;
  jumpMul: number;
  airSteerMul: number;
  maxSpeedMul: number;
  slipThreshold: number;
  canJump: boolean;
  canTrick: boolean;
}

export interface DisciplineSpec {
  id: DisciplineId;
  label: string;
  short: string;
  icon: string;
  color: string;
  equipment: EquipmentKind;
  description: string;
  /** Zone dédiée nécessaire (null = praticable sur tout le domaine enneigé). */
  zoneId: string | null;
  physics: DisciplinePhysics;
}

const ALPINE: DisciplinePhysics = {
  turnMul: 1,
  gripMul: 1,
  brakeMul: 1,
  dragMul: 1,
  offTrailDragMul: 1,
  rollFrictionMul: 1,
  jumpMul: 1,
  airSteerMul: 1,
  maxSpeedMul: 1,
  slipThreshold: 0.92,
  canJump: true,
  canTrick: true,
};

/** Physique « au sol » commune par défaut pour les modes spéciaux (leur vraie physique est dans sports.ts). */
const SPECIAL_BASE: DisciplinePhysics = {
  turnMul: 1,
  gripMul: 1,
  brakeMul: 1,
  dragMul: 1,
  offTrailDragMul: 1,
  rollFrictionMul: 1,
  jumpMul: 1,
  airSteerMul: 1,
  maxSpeedMul: 1,
  slipThreshold: 1.2,
  canJump: false,
  canTrick: false,
};

export const DISCIPLINES: Record<DisciplineId, DisciplineSpec> = {
  alpine: {
    id: 'alpine',
    label: 'Ski alpin',
    short: 'SKI',
    icon: '⛷',
    color: '#ff6b2c',
    equipment: 'skis',
    description: 'Deux skis, bâtons, carres mordantes : la référence ALPINE.',
    zoneId: null,
    physics: ALPINE,
  },
  snowboard: {
    id: 'snowboard',
    label: 'Snowboard',
    short: 'BOARD',
    icon: '🏂',
    color: '#38bdf8',
    equipment: 'snowboard',
    description: 'Une planche, pas de bâtons : virages plus amples, meilleur flottement en poudreuse.',
    zoneId: null,
    physics: {
      turnMul: 0.92,
      gripMul: 1.14,
      brakeMul: 0.7,
      dragMul: 1.02,
      offTrailDragMul: 0.8,
      rollFrictionMul: 1.04,
      jumpMul: 0.94,
      airSteerMul: 1.24,
      maxSpeedMul: 0.97,
      slipThreshold: 1.0,
      canJump: true,
      canTrick: true,
    },
  },
  sled: {
    id: 'sled',
    label: 'Luge',
    short: 'LUGE',
    icon: '🛷',
    color: '#fbbf24',
    equipment: 'sled',
    description: 'Assis sur la luge : très rapide en ligne droite, frein puissant, virages glissés et petit saut.',
    zoneId: null,
    physics: {
      turnMul: 0.78,
      gripMul: 0.74,
      brakeMul: 1.26,
      dragMul: 0.88,
      offTrailDragMul: 1.45,
      rollFrictionMul: 0.82,
      jumpMul: 0.45,
      airSteerMul: 0.35,
      maxSpeedMul: 1.1,
      slipThreshold: 0.86,
      canJump: true,
      canTrick: false,
    },
  },
  wingsuit: {
    id: 'wingsuit',
    label: 'Wingsuit',
    short: 'WINGSUIT',
    icon: '🪂',
    color: '#f97316',
    equipment: 'wingsuit',
    description: 'Combinaison ailée : plonge pour accélérer, tire pour freiner, atterris dans la zone balisée.',
    zoneId: 'wingsuit-falaise',
    physics: { ...SPECIAL_BASE },
  },
  paraglider: {
    id: 'paraglider',
    label: 'Parapente',
    short: 'PARAPENTE',
    icon: '🪂',
    color: '#38bdf8',
    equipment: 'paraglider',
    description: 'Voile et sellette : glisse lente, prends les thermiques et pose-toi en douceur sur la cible.',
    zoneId: 'parapente-belvedere',
    physics: { ...SPECIAL_BASE },
  },
  snowmobile: {
    id: 'snowmobile',
    label: 'Motoneige',
    short: 'MOTONEIGE',
    icon: '🏍',
    color: '#a78bfa',
    equipment: 'snowmobile',
    description: 'Motoneige chenillée : accélération franche, gros frein, braquage large sur la neige.',
    zoneId: 'circuit-snowmobile',
    physics: { ...SPECIAL_BASE },
  },
  mountainbike: {
    id: 'mountainbike',
    label: 'VTT',
    short: 'VTT',
    icon: '🚵',
    color: '#22c55e',
    equipment: 'bike',
    description: 'Vélo tout-terrain : pédalage, freins mordants, suspensions et trajectoires précises en forêt.',
    zoneId: 'vtt-sentier',
    physics: { ...SPECIAL_BASE },
  },
  iceskate: {
    id: 'iceskate',
    label: 'Patinage sur glace',
    short: 'PATIN',
    icon: '⛸',
    color: '#67e8f9',
    equipment: 'skates',
    description: 'Lames sur le lac gelé : longues glissades, virages sur l’arête et arrêts hockey.',
    zoneId: 'lac-glace',
    physics: { ...SPECIAL_BASE },
  },
  alpinism: {
    id: 'alpinism',
    label: 'Alpinisme / escalade',
    short: 'ALPIN',
    icon: '🧗',
    color: '#fb7185',
    equipment: 'climbing',
    description: 'Piolet, baudrier et corde : grimpe les prises de la voie rocheuse jusqu’au sommet.',
    zoneId: 'voie-cristaux',
    physics: { ...SPECIAL_BASE },
  },
};

export const DISCIPLINE_ORDER: readonly DisciplineId[] = [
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

/** Disciplines qui utilisent la physique de glisse neige (SkiPhysics). */
export function isSnowDiscipline(id: DisciplineId): boolean {
  return id === 'alpine' || id === 'snowboard' || id === 'sled';
}

/** Disciplines qui utilisent le simulateur spécial (sports.ts). */
export function isSpecialDiscipline(id: DisciplineId): boolean {
  return !isSnowDiscipline(id);
}

export function nextDiscipline(id: DisciplineId): DisciplineId {
  const i = DISCIPLINE_ORDER.indexOf(id);
  return DISCIPLINE_ORDER[(i + 1) % DISCIPLINE_ORDER.length];
}

export function getDiscipline(id: string): DisciplineSpec {
  return DISCIPLINES[id as DisciplineId] ?? DISCIPLINES.alpine;
}

export function isDisciplineId(value: unknown): value is DisciplineId {
  return typeof value === 'string' && (DISCIPLINE_ORDER as readonly string[]).includes(value);
}
