import type { DisciplineId } from '../disciplines/types';
import { DISCIPLINE_IDS } from '../disciplines/types';
import { EQUIPMENT_LEVEL, type Progress } from '../progression/Progression';

export type Rarity = 'common' | 'rare' | 'legendary';

export interface Palette {
  primary: number;
  secondary: number;
  accent: number;
  gear: number;
}

export interface EquipmentItem {
  id: string;
  discipline: DisciplineId;
  name: string;
  rarity: Rarity;
  /** Trois statistiques 0..1, sens defini par STAT_LABELS[discipline]. */
  stats: [number, number, number];
  palette: Palette;
  unlock: { kind: 'default' } | { kind: 'credits'; cost: number } | { kind: 'activity'; activityId: string };
  desc: string;
}

export const DISCIPLINE_META: Record<
  DisciplineId,
  { name: string; short: string; statLabels: [string, string, string]; color: string; defaultKey: string }
> = {
  ski: { name: 'Ski alpin', short: 'Ski', statLabels: ['Vitesse', 'Carving', 'Stabilité'], color: '#4fc3ff', defaultKey: 'Digit1' },
  snowboard: { name: 'Snowboard', short: 'Snowboard', statLabels: ['Maniabilité', 'Freestyle', 'Stabilité'], color: '#b58cff', defaultKey: 'Digit2' },
  wingsuit: { name: 'Wingsuit', short: 'Wingsuit', statLabels: ['Portance', 'Vitesse', 'Maniabilité'], color: '#ffb02e', defaultKey: 'Digit3' },
  paraglider: { name: 'Parapente', short: 'Parapente', statLabels: ['Finesse', 'Stabilité', 'Vitesse'], color: '#5be0a8', defaultKey: 'Digit4' },
  sled: { name: 'Luge', short: 'Luge', statLabels: ['Glisse', 'Contrôle', 'Stabilité'], color: '#ff7a5c', defaultKey: 'Digit5' },
  snowmobile: { name: 'Snowmobile', short: 'Snowmobile', statLabels: ['Moteur', 'Adhérence', 'Stabilité'], color: '#f2d24b', defaultKey: 'Digit6' },
  vtt: { name: 'VTT', short: 'VTT', statLabels: ['Moteur', 'Freestyle', 'Stabilité'], color: '#8bdc4f', defaultKey: 'Digit7' },
  speedriding: { name: 'Speed riding', short: 'Speed riding', statLabels: ['Portance', 'Vitesse', 'Maniabilité'], color: '#ff6fa8', defaultKey: 'Digit8' },
  skating: { name: 'Patinage', short: 'Patinage', statLabels: ['Glisse', 'Figures', 'Stabilité'], color: '#6fe3ff', defaultKey: 'Digit9' },
  alpinism: { name: 'Alpinisme', short: 'Alpinisme', statLabels: ['Endurance', 'Technique', 'Stabilité'], color: '#e0b26a', defaultKey: 'Digit0' },
};

export const RARITY_LABEL: Record<Rarity, string> = {
  common: 'Commun',
  rare: 'Rare',
  legendary: 'Légendaire',
};

export const RARITY_COLOR: Record<Rarity, string> = {
  common: '#9fb3cc',
  rare: '#4fc3ff',
  legendary: '#ffb02e',
};

/** 18 equipements (3 par discipline : commun, rare, legendaire). */
export const EQUIPMENT: EquipmentItem[] = [
  // ------------------------------------------------------------------ ski
  {
    id: 'ski-ecole',
    discipline: 'ski',
    name: 'Skis École 165',
    rarity: 'common',
    stats: [0.3, 0.3, 0.4],
    palette: { primary: 0x2f6fd6, secondary: 0x1c2a44, accent: 0xffd23f, gear: 0x2f6fd6 },
    unlock: { kind: 'default' },
    desc: 'Skis souples, parfaits pour apprendre les virages.',
  },
  {
    id: 'ski-carving',
    discipline: 'ski',
    name: 'Skis Carving Pro',
    rarity: 'rare',
    stats: [0.72, 0.86, 0.58],
    palette: { primary: 0x14b8a6, secondary: 0x0e2233, accent: 0xffffff, gear: 0x111827 },
    unlock: { kind: 'credits', cost: 500 },
    desc: 'Carres vifs et semelle rapide : virages coupés nets.',
  },
  {
    id: 'ski-carbone',
    discipline: 'ski',
    name: 'Skis Carbone Légende',
    rarity: 'legendary',
    stats: [1.0, 0.95, 0.9],
    palette: { primary: 0x1a1a1f, secondary: 0x2b2b33, accent: 0xffb02e, gear: 0xffb02e },
    unlock: { kind: 'activity', activityId: 'ski-vitesse' },
    desc: 'Carbone haute vitesse : conçus pour la descente record.',
  },
  // ------------------------------------------------------------- snowboard
  {
    id: 'sb-freestyle',
    discipline: 'snowboard',
    name: 'Snowboard Freestyle',
    rarity: 'common',
    stats: [0.45, 0.4, 0.4],
    palette: { primary: 0x7c3aed, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
    unlock: { kind: 'default' },
    desc: 'Planche twin-tip souple pour débuter le park.',
  },
  {
    id: 'sb-alpin',
    discipline: 'snowboard',
    name: 'Snowboard Alpin',
    rarity: 'rare',
    stats: [0.82, 0.5, 0.72],
    palette: { primary: 0xdc2626, secondary: 0x111827, accent: 0xffffff, gear: 0x0f172a },
    unlock: { kind: 'credits', cost: 450 },
    desc: 'Planche rigide taillée pour le carving et la vitesse.',
  },
  {
    id: 'sb-pro',
    discipline: 'snowboard',
    name: 'Snowboard Pro Model',
    rarity: 'legendary',
    stats: [0.85, 1.0, 0.88],
    palette: { primary: 0x0ea5e9, secondary: 0x0b1220, accent: 0xff7a1a, gear: 0xff7a1a },
    unlock: { kind: 'activity', activityId: 'sb-tricks' },
    desc: 'Pop explosif et rotations rapides : la planche des finales.',
  },
  // -------------------------------------------------------------- wingsuit
  {
    id: 'ws-decouverte',
    discipline: 'wingsuit',
    name: 'Wingsuit Découverte',
    rarity: 'common',
    stats: [0.4, 0.35, 0.4],
    palette: { primary: 0xff7a1a, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
    unlock: { kind: 'default' },
    desc: 'Aile souple pour apprendre le vol.',
  },
  {
    id: 'ws-swift',
    discipline: 'wingsuit',
    name: 'Wingsuit Swift',
    rarity: 'rare',
    stats: [0.66, 0.78, 0.62],
    palette: { primary: 0x16a34a, secondary: 0x0b1220, accent: 0xffffff, gear: 0x0b1220 },
    unlock: { kind: 'credits', cost: 650 },
    desc: 'Profil tendu : plonge plus vite et file plus loin.',
  },
  {
    id: 'wingsuit-or',
    discipline: 'wingsuit',
    name: "Wingsuit Aile d'Or",
    rarity: 'legendary',
    stats: [0.95, 0.9, 0.95],
    palette: { primary: 0xd4a017, secondary: 0x1c1917, accent: 0xfff7cc, gear: 0x1c1917 },
    unlock: { kind: 'activity', activityId: 'ws-falaises' },
    desc: 'Toile dorée d’exception : portance et maniabilité maximales.',
  },
  // ------------------------------------------------------------- paraglider
  {
    id: 'pg-ecole',
    discipline: 'paraglider',
    name: 'Voile École',
    rarity: 'common',
    stats: [0.45, 0.5, 0.4],
    palette: { primary: 0x0ea5e9, secondary: 0xf8fafc, accent: 0xffb02e, gear: 0x1f2937 },
    unlock: { kind: 'default' },
    desc: 'Voile stable et tolérante, idéale pour les premiers vols.',
  },
  {
    id: 'pg-cross',
    discipline: 'paraglider',
    name: 'Voile Cross',
    rarity: 'rare',
    stats: [0.78, 0.68, 0.65],
    palette: { primary: 0xef4444, secondary: 0xf8fafc, accent: 0x111827, gear: 0x111827 },
    unlock: { kind: 'credits', cost: 600 },
    desc: 'Allongement supérieur : meilleure finesse en soaring.',
  },
  {
    id: 'voile-legende',
    discipline: 'paraglider',
    name: 'Voile Légende',
    rarity: 'legendary',
    stats: [1.0, 0.86, 0.9],
    palette: { primary: 0xf5b301, secondary: 0x1c1917, accent: 0xfff7cc, gear: 0x1c1917 },
    unlock: { kind: 'activity', activityId: 'pg-altitude' },
    desc: 'Finesse record : monte haut et vole longtemps.',
  },
  // ------------------------------------------------------------------ luge
  {
    id: 'luge-bois',
    discipline: 'sled',
    name: 'Luge en Bois',
    rarity: 'common',
    stats: [0.4, 0.45, 0.45],
    palette: { primary: 0x9a6b3f, secondary: 0x4b2e1a, accent: 0xfef3c7, gear: 0x7c2d12 },
    unlock: { kind: 'default' },
    desc: 'Luge traditionnelle en bois verni.',
  },
  {
    id: 'luge-course',
    discipline: 'sled',
    name: 'Luge de Course',
    rarity: 'rare',
    stats: [0.72, 0.72, 0.62],
    palette: { primary: 0xe11d48, secondary: 0x111827, accent: 0xffffff, gear: 0x0f172a },
    unlock: { kind: 'credits', cost: 300 },
    desc: 'Patins affûtés et coque profilée pour la descente chronométrée.',
  },
  {
    id: 'luge-fusee',
    discipline: 'sled',
    name: 'Luge Fusée',
    rarity: 'legendary',
    stats: [1.0, 0.86, 0.85],
    palette: { primary: 0x0f172a, secondary: 0x0ea5e9, accent: 0xff7a1a, gear: 0x0ea5e9 },
    unlock: { kind: 'activity', activityId: 'luge-descente' },
    desc: 'Coque carbone quasi sans frottement.',
  },
  // ------------------------------------------------------------ snowmobile
  {
    id: 'moto-std',
    discipline: 'snowmobile',
    name: 'Snowmobile Standard',
    rarity: 'common',
    stats: [0.42, 0.48, 0.5],
    palette: { primary: 0xf59e0b, secondary: 0x1f2937, accent: 0x111827, gear: 0x111827 },
    unlock: { kind: 'default' },
    desc: 'Chenillette fiable et facile à piloter.',
  },
  {
    id: 'moto-turbo',
    discipline: 'snowmobile',
    name: 'Snowmobile Turbo',
    rarity: 'rare',
    stats: [0.75, 0.7, 0.64],
    palette: { primary: 0xdc2626, secondary: 0x0b1220, accent: 0xf8fafc, gear: 0x0b1220 },
    unlock: { kind: 'credits', cost: 400 },
    desc: 'Moteur turbo et suspension raffermie.',
  },
  {
    id: 'moto-titan',
    discipline: 'snowmobile',
    name: 'Snowmobile Titan',
    rarity: 'legendary',
    stats: [1.0, 0.92, 0.88],
    palette: { primary: 0x111827, secondary: 0xf5b301, accent: 0xf5b301, gear: 0x111827 },
    unlock: { kind: 'activity', activityId: 'sm-circuit' },
    desc: 'Le trois-cylindres le plus puissant du domaine.',
  },
  // -------------------------------------------------------------------- VTT
  {
    id: 'vtt-enduro',
    discipline: 'vtt',
    name: 'VTT Enduro',
    rarity: 'common',
    stats: [0.45, 0.4, 0.45],
    palette: { primary: 0x65a30d, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
    unlock: { kind: 'default' },
    desc: 'Suspension souple et pneus crampons : idéal pour découvrir les sentiers.',
  },
  {
    id: 'vtt-descente',
    discipline: 'vtt',
    name: 'VTT Descente',
    rarity: 'rare',
    stats: [0.72, 0.62, 0.72],
    palette: { primary: 0xea580c, secondary: 0x0b1220, accent: 0xffffff, gear: 0x0b1220 },
    unlock: { kind: 'credits', cost: 450 },
    desc: 'Debattement long et freins a disque : taillé pour les descentes engagées.',
  },
  {
    id: 'vtt-carbone',
    discipline: 'vtt',
    name: 'VTT Carbone Pro',
    rarity: 'legendary',
    stats: [0.95, 1.0, 0.9],
    palette: { primary: 0x111827, secondary: 0x8bdc4f, accent: 0x8bdc4f, gear: 0x8bdc4f },
    unlock: { kind: 'activity', activityId: 'vtt-saut' },
    desc: 'Cadre carbone ultraléger : relances fulgurantes et sauts aeriens.',
  },
  // ------------------------------------------------------------ speed riding
  {
    id: 'sr-ecole',
    discipline: 'speedriding',
    name: 'Voile Speed École',
    rarity: 'common',
    stats: [0.45, 0.4, 0.45],
    palette: { primary: 0xec4899, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
    unlock: { kind: 'default' },
    desc: 'Petite voile tolérante pour les premières prises d’air.',
  },
  {
    id: 'sr-voile',
    discipline: 'speedriding',
    name: 'Voile Speed Cross',
    rarity: 'rare',
    stats: [0.72, 0.7, 0.68],
    palette: { primary: 0xf43f5e, secondary: 0xf8fafc, accent: 0x111827, gear: 0x111827 },
    unlock: { kind: 'credits', cost: 500 },
    desc: 'Allongement supérieur : plus de finesse et de vitesse en vol.',
  },
  {
    id: 'sr-fusee',
    discipline: 'speedriding',
    name: 'Voile Fusée',
    rarity: 'legendary',
    stats: [1.0, 0.95, 0.9],
    palette: { primary: 0xf5b301, secondary: 0x1c1917, accent: 0xfff7cc, gear: 0x1c1917 },
    unlock: { kind: 'activity', activityId: 'sr-run' },
    desc: 'Toile haute performance : portance et vitesse maximales.',
  },
  // ---------------------------------------------------------------- patinage
  {
    id: 'pat-ecole',
    discipline: 'skating',
    name: 'Patins École',
    rarity: 'common',
    stats: [0.45, 0.42, 0.45],
    palette: { primary: 0x0ea5e9, secondary: 0x1f2937, accent: 0xffffff, gear: 0x0f172a },
    unlock: { kind: 'default' },
    desc: 'Lames stables pour apprendre la glisse et les premiers virages.',
  },
  {
    id: 'pat-course',
    discipline: 'skating',
    name: 'Patins de Course',
    rarity: 'rare',
    stats: [0.74, 0.64, 0.68],
    palette: { primary: 0xdc2626, secondary: 0x111827, accent: 0xffffff, gear: 0x111827 },
    unlock: { kind: 'credits', cost: 400 },
    desc: 'Lames longues et légères : vitesse et virages sur carres nets.',
  },
  {
    id: 'pat-or',
    discipline: 'skating',
    name: 'Lames d’Or',
    rarity: 'legendary',
    stats: [0.98, 0.98, 0.9],
    palette: { primary: 0xf5b301, secondary: 0x1c1917, accent: 0xfff7cc, gear: 0x1c1917 },
    unlock: { kind: 'activity', activityId: 'pat-pirouettes' },
    desc: 'Acier noble poli miroir : glisse et pirouettes d’exception.',
  },
  // --------------------------------------------------------------- alpinisme
  {
    id: 'alp-marche',
    discipline: 'alpinism',
    name: 'Piolets Découverte',
    rarity: 'common',
    stats: [0.45, 0.42, 0.45],
    palette: { primary: 0xc2410c, secondary: 0x1f2937, accent: 0xfef08a, gear: 0x111827 },
    unlock: { kind: 'default' },
    desc: 'Piolets et crampons polyvalents pour la marche et les premières voies.',
  },
  {
    id: 'alp-glace',
    discipline: 'alpinism',
    name: 'Piolets Glace',
    rarity: 'rare',
    stats: [0.74, 0.72, 0.66],
    palette: { primary: 0x0ea5e9, secondary: 0x0b1220, accent: 0xffffff, gear: 0x0b1220 },
    unlock: { kind: 'credits', cost: 500 },
    desc: 'Pointes acérées et manches isolés : la glace ne fait plus peur.',
  },
  {
    id: 'alp-legende',
    discipline: 'alpinism',
    name: 'Piolets Légende',
    rarity: 'legendary',
    stats: [1.0, 0.95, 0.88],
    palette: { primary: 0xf5b301, secondary: 0x1c1917, accent: 0xfff7cc, gear: 0x1c1917 },
    unlock: { kind: 'activity', activityId: 'alp-sommet' },
    desc: 'Le matériel des grandes courses : endurance et technique maximales.',
  },
];

const ITEM_BY_ID: Record<string, EquipmentItem> = Object.fromEntries(EQUIPMENT.map((i) => [i.id, i]));

export function itemById(id: string): EquipmentItem {
  return ITEM_BY_ID[id] ?? EQUIPMENT[0];
}

const EQUIP_KEY = 'alpine.equip.v1';

export { Progress, type ActivityRecord, type SaveData } from '../progression/Progression';

/** Inventaire et equipement par discipline. */
export class EquipmentStore {
  private readonly equipped: Record<DisciplineId, string> = {
    ski: 'ski-ecole',
    snowboard: 'sb-freestyle',
    wingsuit: 'ws-decouverte',
    paraglider: 'pg-ecole',
    sled: 'luge-bois',
    snowmobile: 'moto-std',
    vtt: 'vtt-enduro',
    speedriding: 'sr-ecole',
    skating: 'pat-ecole',
    alpinism: 'alp-marche',
  };

  constructor(
    readonly progress: Progress,
    private readonly equipKey: string = EQUIP_KEY,
    /** Rappele a chaque sauvegarde (miroir IndexedDB via SaveStore). */
    private readonly onSave: ((json: string) => void) | null = null,
  ) {
    this.loadEquipped();
  }

  private loadEquipped(): void {
    try {
      const raw = window.localStorage.getItem(this.equipKey);
      if (!raw) return;
      const p = JSON.parse(raw) as Partial<Record<DisciplineId, string>>;
      for (const d of DISCIPLINE_IDS) {
        const id = p[d];
        if (typeof id === 'string' && ITEM_BY_ID[id] && ITEM_BY_ID[id].discipline === d && this.isOwned(id)) {
          this.equipped[d] = id;
        }
      }
    } catch {
      // ignore
    }
  }

  saveEquipped(): void {
    const json = JSON.stringify(this.equipped);
    try {
      window.localStorage.setItem(this.equipKey, json);
    } catch {
      // ignore
    }
    this.onSave?.(json);
  }

  itemsFor(d: DisciplineId): EquipmentItem[] {
    return EQUIPMENT.filter((i) => i.discipline === d);
  }

  isOwned(id: string): boolean {
    const it = ITEM_BY_ID[id];
    if (!it) return false;
    if (it.unlock.kind === 'default') return true;
    return this.progress.data.unlockedItems.includes(id);
  }

  /** Raison pour laquelle l'objet n'est pas disponible, ou null s'il est possede. */
  /** Niveau requis pour acheter cet equipement (0 si aucun). */
  levelReq(id: string): number {
    return EQUIPMENT_LEVEL[id] ?? 0;
  }

  lockReason(it: EquipmentItem): string | null {
    if (this.isOwned(it.id)) return null;
    const lvl = this.levelReq(it.id);
    if (lvl > 0 && this.progress.level() < lvl) return `Niveau ${lvl} requis`;
    if (it.unlock.kind === 'credits') return `À acheter : ${it.unlock.cost} crédits`;
    if (it.unlock.kind === 'activity') return `À débloquer par l’activité « ${it.unlock.activityId} »`;
    return 'Verrouillé';
  }

  /** Achete un objet avec les credits (debloque immediatement). */
  buy(id: string): { ok: boolean; reason?: string } {
    const it = ITEM_BY_ID[id];
    if (!it) return { ok: false, reason: 'Objet inconnu' };
    if (this.isOwned(id)) return { ok: false, reason: 'Déjà possédé' };
    if (it.unlock.kind !== 'credits') return { ok: false, reason: this.lockReason(it) ?? 'Verrouillé' };
    const lvl = this.levelReq(id);
    if (lvl > 0 && this.progress.level() < lvl) return { ok: false, reason: `Niveau ${lvl} requis pour cet équipement` };
    if (this.progress.data.credits < it.unlock.cost) {
      return { ok: false, reason: `Crédits insuffisants (${it.unlock.cost} requis)` };
    }
    this.progress.addCredits(-it.unlock.cost);
    this.progress.unlockItem(id);
    return { ok: true };
  }

  /** Donne un objet (recompense d'activite ou de sommet). */
  grant(id: string): boolean {
    const it = ITEM_BY_ID[id];
    if (!it || this.isOwned(id)) return false;
    return this.progress.unlockItem(id);
  }

  equip(id: string): boolean {
    const it = ITEM_BY_ID[id];
    if (!it || !this.isOwned(id)) return false;
    this.equipped[it.discipline] = id;
    this.saveEquipped();
    return true;
  }

  equippedItem(d: DisciplineId): EquipmentItem {
    return itemById(this.equipped[d]);
  }

  stats(d: DisciplineId): [number, number, number] {
    const s = this.equippedItem(d).stats;
    return [s[0], s[1], s[2]];
  }
}
