import type { DisciplineId } from '../disciplines/types';
import { DISCIPLINE_META } from '../equipment/Equipment';

/**
 * Actions du jeu et leurs touches par defaut.
 * Les touches sont des codes physiques (`KeyboardEvent.code`) : le meme code
 * designe la meme touche physique sur un clavier AZERTY ou QWERTY. Le profil
 * de clavier (AZERTY / QWERTY) ne change que les libelles affiches.
 */
export type ActionId =
  | 'forward'
  | 'left'
  | 'right'
  | 'back'
  | 'brake'
  | 'jump'
  | 'tuck'
  | 'recover'
  | 'interact'
  | 'camera'
  | 'map'
  | 'menu'
  | 'minimap'
  | `disc:${DisciplineId}`;

export type ActionGroup = 'Déplacement' | 'Actions' | 'Interface' | 'Disciplines';

export interface ActionDef {
  id: ActionId;
  label: string;
  group: ActionGroup;
  /** Jusqu'a deux touches par defaut (touches physiques). */
  keys: string[];
  /** Boutons de manette par defaut (index Gamepad standard). */
  pad: number[];
}

export type Bindings = Record<ActionId, string[]>;
export type PadBindings = Record<ActionId, number[]>;

export const ACTION_GROUPS: ActionGroup[] = ['Déplacement', 'Actions', 'Interface', 'Disciplines'];

const BASE_ACTIONS: ActionDef[] = [
  { id: 'forward', label: 'Avancer / pousser / accélérer', group: 'Déplacement', keys: ['KeyW', 'ArrowUp'], pad: [12, 7] },
  { id: 'left', label: 'Tourner à gauche', group: 'Déplacement', keys: ['KeyA', 'ArrowLeft'], pad: [14] },
  { id: 'right', label: 'Tourner à droite', group: 'Déplacement', keys: ['KeyD', 'ArrowRight'], pad: [15] },
  { id: 'back', label: 'Dérapage / frein / reculer', group: 'Déplacement', keys: ['KeyS', 'ArrowDown'], pad: [13] },
  { id: 'brake', label: 'Freinage chasse-neige', group: 'Actions', keys: ['ControlLeft', 'KeyX'], pad: [1, 6] },
  { id: 'jump', label: 'Saut', group: 'Actions', keys: ['Space'], pad: [0] },
  { id: 'tuck', label: 'Position aérodynamique', group: 'Actions', keys: ['ShiftLeft', 'ShiftRight'], pad: [5] },
  { id: 'recover', label: 'Se relever / reprendre', group: 'Actions', keys: ['KeyR'], pad: [4] },
  { id: 'interact', label: 'Embarquer / refuge', group: 'Actions', keys: ['KeyE'], pad: [2] },
  { id: 'camera', label: 'Changer de caméra', group: 'Interface', keys: ['KeyV', 'KeyC'], pad: [3] },
  { id: 'map', label: 'Carte', group: 'Interface', keys: ['KeyM'], pad: [8] },
  { id: 'menu', label: 'Menu / pause', group: 'Interface', keys: ['Tab'], pad: [9] },
  { id: 'minimap', label: 'Mini-carte', group: 'Interface', keys: ['KeyN'], pad: [] },
  { id: 'disc:ski', label: `${DISCIPLINE_META.ski.name}`, group: 'Disciplines', keys: ['Digit1'], pad: [] },
  { id: 'disc:snowboard', label: `${DISCIPLINE_META.snowboard.name}`, group: 'Disciplines', keys: ['Digit2'], pad: [] },
  { id: 'disc:wingsuit', label: `${DISCIPLINE_META.wingsuit.name}`, group: 'Disciplines', keys: ['Digit3'], pad: [] },
  { id: 'disc:paraglider', label: `${DISCIPLINE_META.paraglider.name}`, group: 'Disciplines', keys: ['Digit4'], pad: [] },
  { id: 'disc:sled', label: `${DISCIPLINE_META.sled.name}`, group: 'Disciplines', keys: ['Digit5'], pad: [] },
  { id: 'disc:snowmobile', label: `${DISCIPLINE_META.snowmobile.name}`, group: 'Disciplines', keys: ['Digit6'], pad: [] },
  { id: 'disc:vtt', label: `${DISCIPLINE_META.vtt.name}`, group: 'Disciplines', keys: ['Digit7'], pad: [] },
  { id: 'disc:speedriding', label: `${DISCIPLINE_META.speedriding.name}`, group: 'Disciplines', keys: ['Digit8'], pad: [] },
  { id: 'disc:skating', label: `${DISCIPLINE_META.skating.name}`, group: 'Disciplines', keys: ['Digit9'], pad: [] },
  { id: 'disc:alpinism', label: `${DISCIPLINE_META.alpinism.name}`, group: 'Disciplines', keys: ['Digit0'], pad: [] },
];

export const ACTIONS: ActionDef[] = BASE_ACTIONS;
export const ACTION_IDS: ActionId[] = BASE_ACTIONS.map((a) => a.id);

const ACTION_BY_ID: Record<string, ActionDef> = Object.fromEntries(BASE_ACTIONS.map((a) => [a.id, a]));

export function actionDef(id: ActionId): ActionDef {
  return ACTION_BY_ID[id];
}

export function actionLabel(id: ActionId): string {
  return ACTION_BY_ID[id]?.label ?? id;
}

export function defaultBindings(): Bindings {
  const out = {} as Bindings;
  for (const a of ACTIONS) out[a.id] = a.keys.slice();
  return out;
}

export function defaultPadBindings(): PadBindings {
  const out = {} as PadBindings;
  for (const a of ACTIONS) out[a.id] = a.pad.slice();
  return out;
}

/** Touches interdites au remappage (toujours utilisees par le navigateur ou le jeu). */
export const UNBINDABLE_KEYS = new Set(['Escape', 'Unidentified', '']);

/**
 * Valide et normalise une table de touches : codes physiques connus, pas de
 * doublon entre actions, maximum deux touches par action. Les entrees invalides
 * retombent sur les touches par defaut.
 */
export function normalizeBindings(raw: unknown, fallback?: Partial<Record<string, string>>): Bindings {
  const out = {} as Bindings;
  const taken = new Set<string>();
  const src = raw && typeof raw === 'object' ? (raw as Partial<Record<string, unknown>>) : null;
  const want: Record<string, string[]> = {};
  for (const a of ACTIONS) {
    let list: string[] = [];
    const v = src ? src[a.id] : undefined;
    if (Array.isArray(v)) {
      list = v.filter((c): c is string => typeof c === 'string' && !UNBINDABLE_KEYS.has(c));
    } else if (!src && fallback && a.id.startsWith('disc:')) {
      // Compatibilite : ancienne table de raccourcis de discipline (Settings v1).
      const code = fallback[a.id.slice(5)];
      if (typeof code === 'string' && !UNBINDABLE_KEYS.has(code)) list = [code];
    }
    want[a.id] = list;
  }
  // 1er passage : listes explicites, sans doublon entre actions ni dans une action.
  for (const a of ACTIONS) {
    const clean: string[] = [];
    for (const c of want[a.id]) {
      if (taken.has(c) || clean.includes(c)) continue;
      clean.push(c);
      taken.add(c);
      if (clean.length >= 2) break;
    }
    out[a.id] = clean;
  }
  // 2e passage : les actions sans touche valide gardent leurs defauts libres.
  for (const a of ACTIONS) {
    if (out[a.id].length > 0) continue;
    for (const c of a.keys) {
      if (taken.has(c)) continue;
      out[a.id].push(c);
      taken.add(c);
      if (out[a.id].length >= 2) break;
    }
  }
  return out;
}

/** Valide une table de boutons de manette (index 0..31, pas de doublon entre actions). */
export function normalizePadBindings(raw: unknown): PadBindings {
  const out = defaultPadBindings();
  const src = raw && typeof raw === 'object' ? (raw as Partial<Record<string, unknown>>) : null;
  if (!src) return out;
  const taken = new Set<number>();
  for (const a of ACTIONS) {
    const v = src[a.id];
    if (!Array.isArray(v)) continue;
    const clean: number[] = [];
    for (const n of v) {
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 31 || taken.has(n) || clean.includes(n)) continue;
      clean.push(n);
      taken.add(n);
      if (clean.length >= 2) break;
    }
    out[a.id] = clean;
  }
  return out;
}

/** Nom lisible d'un bouton de manette (mapping standard). */
export const PAD_BUTTON_LABELS = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Vue', 'Menu', 'L3', 'R3', 'Croix ↑', 'Croix ↓', 'Croix ←', 'Croix →', 'Croix',
] as const;

export function padButtonLabel(index: number): string {
  return PAD_BUTTON_LABELS[index] ?? `Bouton ${index}`;
}

export type KeyboardLayout = 'azerty' | 'qwerty';

/** Libelles des touches physiques sur un clavier AZERTY (e.code -> touche imprimee). */
const AZERTY_LETTERS: Record<string, string> = {
  KeyW: 'Z',
  KeyA: 'Q',
  KeyZ: 'W',
  KeyQ: 'A',
  KeyM: ',',
  Semicolon: 'M',
};

const SPECIAL_LABELS: Record<string, string> = {
  Space: 'Espace',
  ShiftLeft: 'Maj',
  ShiftRight: 'Maj',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Alt',
  Tab: 'Tab',
  Enter: 'Entrée',
  Backspace: 'Retour',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: "'",
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '²',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
};

/** Libelle court d'une touche physique pour le profil de clavier donne. */
export function keyLabelFor(code: string, layout: KeyboardLayout = 'azerty'): string {
  if (!code) return '—';
  if (SPECIAL_LABELS[code]) return SPECIAL_LABELS[code];
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `NP${code.slice(6)}`;
  if (/^F\d+$/.test(code)) return code;
  if (code.startsWith('Key')) {
    const letter = code.slice(3);
    if (layout === 'azerty' && AZERTY_LETTERS[code]) return AZERTY_LETTERS[code];
    return letter;
  }
  return code;
}

/** Vrai si le code est une touche de deplacement du cluster ZQSD/WASD. */
export function isMovementKey(code: string): boolean {
  return code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' || code === 'KeyZ' || code === 'KeyQ';
}

export function isDisciplineAction(id: ActionId): id is `disc:${DisciplineId}` {
  return id.startsWith('disc:');
}
