/** Disciplines jouables : ski alpin (référence), snowboard et luge. */
export type DisciplineId = 'alpine' | 'snowboard' | 'sled';
export type EquipmentKind = 'skis' | 'snowboard' | 'sled';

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

export const DISCIPLINES: Record<DisciplineId, DisciplineSpec> = {
  alpine: {
    id: 'alpine',
    label: 'Ski alpin',
    short: 'SKI',
    icon: '⛷',
    color: '#ff6b2c',
    equipment: 'skis',
    description: 'Deux skis, bâtons, carres mordantes : la référence ALPINE.',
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
    physics: {
      turnMul: 0.92,
      gripMul: 1.14,
      brakeMul: 0.7,
      dragMul: 1.02,
      offTrailDragMul: 0.8,
      rollFrictionMul: 1.04,
      jumpMul: 0.94,
      airSteerMul: 1.12,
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
};

export const DISCIPLINE_ORDER: readonly DisciplineId[] = ['alpine', 'snowboard', 'sled'];

export function nextDiscipline(id: DisciplineId): DisciplineId {
  const i = DISCIPLINE_ORDER.indexOf(id);
  return DISCIPLINE_ORDER[(i + 1) % DISCIPLINE_ORDER.length];
}

export function getDiscipline(id: string): DisciplineSpec {
  return DISCIPLINES[id as DisciplineId] ?? DISCIPLINES.alpine;
}

export function isDisciplineId(value: unknown): value is DisciplineId {
  return value === 'alpine' || value === 'snowboard' || value === 'sled';
}
