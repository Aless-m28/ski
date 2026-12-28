/**
 * Apparence du personnage (pur, sans Three.js) : categories, objets, palettes
 * et resolution du look equipe en un style applicable aux modeles 3D.
 * Les objets s'obtiennent par defaut, avec des credits ou par niveau.
 */

export type LookCategory =
  | 'tenue'
  | 'veste'
  | 'pantalon'
  | 'gants'
  | 'casque'
  | 'bonnet'
  | 'masque'
  | 'lunettes'
  | 'sac'
  | 'echarpe';

export type LookPattern = 'uni' | 'bandes' | 'diagonale' | 'blocs';

export type LookUnlock = { kind: 'default' } | { kind: 'credits'; cost: number } | { kind: 'level'; level: number };

export interface LookItem {
  id: string;
  category: LookCategory;
  name: string;
  /** Couleur principale (ou couleur unique pour les accessoires). */
  color: number;
  /** Couleur secondaire (pantalon d'une tenue). */
  color2?: number;
  pattern?: LookPattern;
  unlock: LookUnlock;
}

export interface LookCategoryDef {
  id: LookCategory;
  label: string;
  /** Identifiant de l'objet equipe par defaut. */
  defaultId: string;
}

export const LOOK_CATEGORIES: LookCategoryDef[] = [
  { id: 'tenue', label: 'Combinaison', defaultId: 'tenue-azur' },
  { id: 'veste', label: 'Veste', defaultId: 'veste-libre' },
  { id: 'pantalon', label: 'Pantalon', defaultId: 'pantalon-libre' },
  { id: 'gants', label: 'Gants', defaultId: 'gants-noir' },
  { id: 'casque', label: 'Casque', defaultId: 'casque-std' },
  { id: 'bonnet', label: 'Bonnet', defaultId: 'bonnet-aucun' },
  { id: 'masque', label: 'Masque', defaultId: 'masque-std' },
  { id: 'lunettes', label: 'Lunettes', defaultId: 'lunettes-aucun' },
  { id: 'sac', label: 'Sac', defaultId: 'sac-std' },
  { id: 'echarpe', label: 'Écharpe', defaultId: 'echarpe-std' },
];

const d = { kind: 'default' } as const;
const cr = (cost: number): LookUnlock => ({ kind: 'credits', cost });
const lv = (level: number): LookUnlock => ({ kind: 'level', level });

/** Coloris sobres, coherents avec les stations et les equipements du jeu. */
export const LOOK_ITEMS: LookItem[] = [
  // ------------------------------------------------------------ combinaisons
  { id: 'tenue-azur', category: 'tenue', name: 'Combinaison Azur', color: 0x2f6fd6, color2: 0x1c2a44, pattern: 'uni', unlock: d },
  { id: 'tenue-piste', category: 'tenue', name: 'Combinaison Piste', color: 0x2e7d5b, color2: 0x1f2937, pattern: 'bandes', unlock: cr(300) },
  { id: 'tenue-braise', category: 'tenue', name: 'Combinaison Braise', color: 0xc2410c, color2: 0x1f2937, pattern: 'blocs', unlock: cr(350) },
  { id: 'tenue-givre', category: 'tenue', name: 'Combinaison Givre', color: 0xdbe6f0, color2: 0x334155, pattern: 'diagonale', unlock: cr(400) },
  { id: 'tenue-nuit', category: 'tenue', name: 'Combinaison Nuit', color: 0x1e293b, color2: 0x0b1220, pattern: 'diagonale', unlock: lv(5) },
  { id: 'tenue-or', category: 'tenue', name: 'Combinaison Aile d’Or', color: 0xd4a017, color2: 0x1c1917, pattern: 'bandes', unlock: lv(15) },

  // ------------------------------------------------------------------ vestes
  { id: 'veste-libre', category: 'veste', name: 'Veste assortie', color: 0x2f6fd6, unlock: d },
  { id: 'veste-rouge', category: 'veste', name: 'Veste Rouge', color: 0xb91c1c, unlock: cr(150) },
  { id: 'veste-jaune', category: 'veste', name: 'Veste Safran', color: 0xeab308, unlock: cr(150) },
  { id: 'veste-verte', category: 'veste', name: 'Veste Sapin', color: 0x2f7d4f, unlock: cr(150) },
  { id: 'veste-noire', category: 'veste', name: 'Veste Noire', color: 0x1f2937, unlock: cr(200) },
  { id: 'veste-or', category: 'veste', name: 'Veste Dorée', color: 0xd4a017, unlock: lv(10) },

  // --------------------------------------------------------------- pantalons
  { id: 'pantalon-libre', category: 'pantalon', name: 'Pantalon assorti', color: 0x1c2a44, unlock: d },
  { id: 'pantalon-noir', category: 'pantalon', name: 'Pantalon Noir', color: 0x111827, unlock: cr(100) },
  { id: 'pantalon-beige', category: 'pantalon', name: 'Pantalon Sable', color: 0x8a7a5c, unlock: cr(120) },
  { id: 'pantalon-rouge', category: 'pantalon', name: 'Pantalon Rouge', color: 0x7f1d1d, unlock: cr(180) },
  { id: 'pantalon-blanc', category: 'pantalon', name: 'Pantalon Blanc', color: 0x9ca3af, unlock: lv(8) },

  // ------------------------------------------------------------------ gants
  { id: 'gants-noir', category: 'gants', name: 'Gants Noirs', color: 0x1c2331, unlock: d },
  { id: 'gants-cuir', category: 'gants', name: 'Gants Cuir', color: 0x6b4226, unlock: cr(80) },
  { id: 'gants-rouge', category: 'gants', name: 'Gants Rouges', color: 0x991b1b, unlock: cr(100) },
  { id: 'gants-jaune', category: 'gants', name: 'Gants Safran', color: 0xd4a017, unlock: cr(120) },
  { id: 'gants-blanc', category: 'gants', name: 'Gants Blancs', color: 0xe5e7eb, unlock: lv(6) },

  // ----------------------------------------------------------------- casques
  { id: 'casque-std', category: 'casque', name: 'Casque Anthracite', color: 0x2b3444, unlock: d },
  { id: 'casque-aucun', category: 'casque', name: 'Sans casque', color: 0x2b3444, unlock: d },
  { id: 'casque-blanc', category: 'casque', name: 'Casque Blanc', color: 0xe5e7eb, unlock: cr(120) },
  { id: 'casque-rouge', category: 'casque', name: 'Casque Rouge', color: 0xb91c1c, unlock: cr(150) },
  { id: 'casque-carbone', category: 'casque', name: 'Casque Carbone', color: 0x111827, unlock: lv(4) },
  { id: 'casque-or', category: 'casque', name: 'Casque Doré', color: 0xd4a017, unlock: lv(20) },

  // ----------------------------------------------------------------- bonnets
  { id: 'bonnet-aucun', category: 'bonnet', name: 'Aucun bonnet', color: 0x2f6fd6, unlock: d },
  { id: 'bonnet-rouge', category: 'bonnet', name: 'Bonnet Rouge', color: 0xb91c1c, unlock: cr(90) },
  { id: 'bonnet-bleu', category: 'bonnet', name: 'Bonnet Bleu', color: 0x1d4ed8, unlock: cr(90) },
  { id: 'bonnet-blanc', category: 'bonnet', name: 'Bonnet Blanc', color: 0xe5e7eb, unlock: cr(110) },
  { id: 'bonnet-or', category: 'bonnet', name: 'Bonnet Doré', color: 0xd4a017, unlock: lv(12) },

  // ----------------------------------------------------------------- masques
  { id: 'masque-std', category: 'masque', name: 'Masque Orange', color: 0xff9418, unlock: d },
  { id: 'masque-aucun', category: 'masque', name: 'Sans masque', color: 0xff9418, unlock: cr(50) },
  { id: 'masque-argent', category: 'masque', name: 'Masque Argent', color: 0xcbd5e1, unlock: cr(120) },
  { id: 'masque-or', category: 'masque', name: 'Masque Doré', color: 0xf5b301, unlock: cr(180) },
  { id: 'masque-nuit', category: 'masque', name: 'Masque Nuit', color: 0x1d4ed8, unlock: lv(3) },

  // ---------------------------------------------------------------- lunettes
  { id: 'lunettes-aucun', category: 'lunettes', name: 'Aucunes', color: 0x111827, unlock: d },
  { id: 'lunettes-noir', category: 'lunettes', name: 'Lunettes Noires', color: 0x111827, unlock: cr(100) },
  { id: 'lunettes-or', category: 'lunettes', name: 'Lunettes Dorées', color: 0xd4a017, unlock: cr(140) },
  { id: 'lunettes-bleu', category: 'lunettes', name: 'Lunettes Bleues', color: 0x2563eb, unlock: lv(7) },

  // -------------------------------------------------------------------- sacs
  { id: 'sac-std', category: 'sac', name: 'Sac Anthracite', color: 0x334155, unlock: d },
  { id: 'sac-aucun', category: 'sac', name: 'Sans sac', color: 0x334155, unlock: d },
  { id: 'sac-rouge', category: 'sac', name: 'Sac Rouge', color: 0x991b1b, unlock: cr(100) },
  { id: 'sac-jaune', category: 'sac', name: 'Sac Safran', color: 0xd4a017, unlock: cr(100) },
  { id: 'sac-imperial', category: 'sac', name: 'Sac Impérial', color: 0x1c1917, unlock: lv(12) },

  // ---------------------------------------------------------------- echarpes
  { id: 'echarpe-std', category: 'echarpe', name: 'Écharpe Or', color: 0xffd23f, unlock: d },
  { id: 'echarpe-aucune', category: 'echarpe', name: 'Sans écharpe', color: 0xffd23f, unlock: cr(50) },
  { id: 'echarpe-rouge', category: 'echarpe', name: 'Écharpe Rouge', color: 0xb91c1c, unlock: cr(90) },
  { id: 'echarpe-bleue', category: 'echarpe', name: 'Écharpe Bleue', color: 0x2563eb, unlock: cr(90) },
  { id: 'echarpe-verte', category: 'echarpe', name: 'Écharpe Verte', color: 0x2f7d4f, unlock: cr(90) },
  { id: 'echarpe-or', category: 'echarpe', name: 'Écharpe Aile d’Or', color: 0xd4a017, unlock: lv(9) },
];

const ITEM_BY_ID: Record<string, LookItem> = Object.fromEntries(LOOK_ITEMS.map((i) => [i.id, i]));

export function lookItem(id: string): LookItem | undefined {
  return ITEM_BY_ID[id];
}

export function defaultLookEquipped(): Record<LookCategory, string> {
  const out = {} as Record<LookCategory, string>;
  for (const c of LOOK_CATEGORIES) out[c.id] = c.defaultId;
  return out;
}

/** Style effectif porte par le personnage, pret pour les materiaux 3D. */
export interface LookStyle {
  jacket: number;
  pants: number;
  pattern: LookPattern;
  stripe: number;
  gloves: number;
  helmetOn: boolean;
  hatOn: boolean;
  /** Couleur du couvre-chef (casque sinon bonnet). */
  headColor: number;
  gogglesOn: boolean;
  gogglesColor: number;
  scarfOn: boolean;
  scarfColor: number;
  packOn: boolean;
  packColor: number;
}

const DEFAULT_STYLE: LookStyle = {
  jacket: 0x2f6fd6,
  pants: 0x1c2a44,
  pattern: 'uni',
  stripe: 0xffd23f,
  gloves: 0x1c2331,
  helmetOn: true,
  hatOn: false,
  headColor: 0x2b3444,
  gogglesOn: true,
  gogglesColor: 0xff9418,
  scarfOn: true,
  scarfColor: 0xffd23f,
  packOn: true,
  packColor: 0x334155,
};

export function defaultLookStyle(): LookStyle {
  return { ...DEFAULT_STYLE };
}

function item(category: LookCategory, id: string | undefined): LookItem {
  const c = LOOK_CATEGORIES.find((x) => x.id === category)!;
  return ITEM_BY_ID[id ?? ''] && ITEM_BY_ID[id ?? ''].category === category ? ITEM_BY_ID[id ?? ''] : ITEM_BY_ID[c.defaultId];
}

/** Resout les objets equipes (par categorie) en style applicable aux modeles. */
export function resolveLook(equipped: Record<string, string | undefined>): LookStyle {
  const tenue = item('tenue', equipped.tenue);
  const veste = item('veste', equipped.veste);
  const pantalon = item('pantalon', equipped.pantalon);
  const gants = item('gants', equipped.gants);
  const casque = item('casque', equipped.casque);
  const bonnet = item('bonnet', equipped.bonnet);
  const masque = item('masque', equipped.masque);
  const lunettes = item('lunettes', equipped.lunettes);
  const sac = item('sac', equipped.sac);
  const echarpe = item('echarpe', equipped.echarpe);
  const helmetOn = casque.id !== 'casque-aucun';
  const hatOn = bonnet.id !== 'bonnet-aucun';
  const masqueOn = masque.id !== 'masque-aucun';
  const lunettesOn = lunettes.id !== 'lunettes-aucun';
  const gogglesOn = masqueOn || lunettesOn;
  return {
    jacket: veste.id === 'veste-libre' ? tenue.color : veste.color,
    pants: pantalon.id === 'pantalon-libre' ? tenue.color2 ?? tenue.color : pantalon.color,
    pattern: tenue.pattern ?? 'uni',
    stripe: 0xf1f5f9,
    gloves: gants.color,
    helmetOn,
    hatOn,
    headColor: helmetOn ? casque.color : hatOn ? bonnet.color : 0xe9bb98,
    gogglesOn,
    gogglesColor: masqueOn ? masque.color : lunettes.color,
    scarfOn: echarpe.id !== 'echarpe-aucune',
    scarfColor: echarpe.color,
    packOn: sac.id !== 'sac-aucun',
    packColor: sac.color,
  };
}

/** Description courte d'un objet pour l'interface (prix, niveau ou possede). */
export function lookUnlockLabel(it: LookItem): string {
  if (it.unlock.kind === 'default') return 'Inclus';
  if (it.unlock.kind === 'credits') return `${it.unlock.cost} crédits`;
  return `Niveau ${it.unlock.level}`;
}
