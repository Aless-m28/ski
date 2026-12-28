import type { Quality } from '../world/TerrainStreamer';
import { DISCIPLINE_IDS, type DisciplineId } from '../disciplines/types';
import type { PostOptions } from '../render/PostFX';
import {
  ACTIONS,
  UNBINDABLE_KEYS,
  actionLabel,
  defaultBindings,
  defaultPadBindings,
  keyLabelFor,
  normalizeBindings,
  normalizePadBindings,
  type ActionId,
  type Bindings,
  type KeyboardLayout,
  type PadBindings,
} from './Actions';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityPreset {
  label: string;
  /** Ratio de resolution maximal (devicePixelRatio plafonne). */
  pixelRatio: number;
  shadows: boolean;
  shadowMapSize: number;
  shadowRadius: number;
  /** Nuages proceduraux dans le ciel. */
  clouds: boolean;
  /** Densite du brouillard (0 = desactive). */
  fogDensity: number;
  /** Post-traitement (bloom, SMAA, vignette, exposition). */
  post: PostOptions;
  stream: Quality;
}

export const QUALITY_PRESETS: Record<QualityName, QualityPreset> = {
  low: {
    label: 'Basse',
    pixelRatio: 0.85,
    shadows: false,
    shadowMapSize: 1024,
    shadowRadius: 1,
    clouds: true,
    fogDensity: 0.0001,
    post: { enabled: false, bloom: 0, bloomRadius: 0.5, bloomThreshold: 0.9, vignette: 0, aa: 'none', exposure: 1.04 },
    stream: { viewDistance: 4800, treeDistance: 260, rockDistance: 480, buildsPerFrame: 2, sparkle: false },
  },
  medium: {
    label: 'Moyenne',
    pixelRatio: 1,
    shadows: true,
    shadowMapSize: 1024,
    shadowRadius: 2,
    clouds: true,
    fogDensity: 0.00009,
    post: { enabled: true, bloom: 0.22, bloomRadius: 0.55, bloomThreshold: 0.9, vignette: 0.22, aa: 'none', exposure: 1.05 },
    stream: { viewDistance: 8500, treeDistance: 480, rockDistance: 900, buildsPerFrame: 4 },
  },
  high: {
    label: 'Haute',
    pixelRatio: 1.5,
    shadows: true,
    shadowMapSize: 2048,
    shadowRadius: 3,
    clouds: true,
    fogDensity: 0.00008,
    post: { enabled: true, bloom: 0.42, bloomRadius: 0.62, bloomThreshold: 0.86, vignette: 0.3, aa: 'smaa', exposure: 1.06 },
    stream: { viewDistance: 12000, treeDistance: 680, rockDistance: 1200, buildsPerFrame: 5 },
  },
  ultra: {
    label: 'Ultra',
    pixelRatio: 2,
    shadows: true,
    shadowMapSize: 2048,
    shadowRadius: 4,
    clouds: true,
    fogDensity: 0.000075,
    post: { enabled: true, bloom: 0.55, bloomRadius: 0.7, bloomThreshold: 0.82, vignette: 0.34, aa: 'smaa', exposure: 1.07 },
    stream: { viewDistance: 15000, treeDistance: 900, rockDistance: 1600, buildsPerFrame: 6 },
  },
};

export const QUALITY_NAMES: QualityName[] = ['low', 'medium', 'high', 'ultra'];

export type CameraMode = 'third' | 'fp' | 'close' | 'dynamic' | 'cinematic' | 'drone';

/** Ordre de cycle de la touche V : 3e personne, 1re personne, rapprochée, dynamique, cinématique, drone. */
export const CAMERA_MODES: { id: CameraMode; label: string }[] = [
  { id: 'third', label: '3e personne' },
  { id: 'fp', label: '1re personne' },
  { id: 'close', label: 'Rapprochée' },
  { id: 'dynamic', label: 'Dynamique' },
  { id: 'cinematic', label: 'Cinématique' },
  { id: 'drone', label: 'Drone (large)' },
];

export function nextCameraMode(current: CameraMode): CameraMode {
  const idx = CAMERA_MODES.findIndex((c) => c.id === current);
  return CAMERA_MODES[(idx + 1) % CAMERA_MODES.length].id;
}

/** Raccourcis par defaut des disciplines : 1 ski, 2 snowboard, 3 wingsuit, 4 parapente, 5 luge, 6 snowmobile. */
export const DEFAULT_DISCIPLINE_KEYS: Record<DisciplineId, string> = {
  ski: 'Digit1',
  snowboard: 'Digit2',
  wingsuit: 'Digit3',
  paraglider: 'Digit4',
  sled: 'Digit5',
  snowmobile: 'Digit6',
};

/**
 * Touches historiquement reservees (touches de commandes du jeu).
 * Conservé pour compatibilité : seules Escape et les codes inconnus ne sont plus assignables.
 */
export const RESERVED_KEYS = new Set([
  'Escape',
  'Tab',
  'Space',
  'KeyW',
  'KeyZ',
  'KeyA',
  'KeyQ',
  'KeyS',
  'KeyD',
  'KeyR',
  'KeyE',
  'KeyM',
  'KeyC',
  'KeyV',
  'KeyX',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
]);

export type KeyMap = Record<DisciplineId, string>;

export interface GamepadSettings {
  enabled: boolean;
  /** Zone morte des sticks (0.05 a 0.5). */
  deadzone: number;
  /** Sensibilite du stick droit pour la camera (0.2 a 3). */
  sensitivity: number;
  /** Inverse l'axe Y du stick droit. */
  invertY: boolean;
  /** Vibrations si la manette les prend en charge. */
  vibrate: boolean;
  /** Boutons par action (remappage manette separe du clavier). */
  bindings: PadBindings;
}

export interface SettingsData {
  quality: QualityName;
  camera: CameraMode;
  /** Sensibilite souris (0.2 a 3). */
  sensitivity: number;
  /** Inverse l'axe Y de la souris. */
  invertY: boolean;
  /** Profil de clavier : change les libelles des touches affichees. */
  keyboardLayout: KeyboardLayout;
  /** Toutes les actions et leurs touches (codes physiques). */
  bindings: Bindings;
  /** Raccourcis des disciplines (derive de bindings, garde pour compatibilite). */
  keys: KeyMap;
  gamepad: GamepadSettings;
  /** Mini-carte affichee en jeu. */
  minimap: boolean;
}

/** Reglages v2 (separes de la sauvegarde de progression). */
const STORAGE_KEY = 'alpine.settings.v2';
/** Anciens reglages v1 (lus une fois pour migrer). */
const LEGACY_KEY = 'alpine.settings.v1';

function defaultData(): SettingsData {
  return {
    quality: 'medium',
    camera: 'third',
    sensitivity: 1,
    invertY: false,
    keyboardLayout: 'azerty',
    bindings: defaultBindings(),
    keys: { ...DEFAULT_DISCIPLINE_KEYS },
    gamepad: { enabled: true, deadzone: 0.2, sensitivity: 1, invertY: false, vibrate: true, bindings: defaultPadBindings() },
    minimap: true,
  };
}

/** Reglages locaux (localStorage, aucun serveur), persistes separement des sauvegardes. */
export class Settings {
  data: SettingsData = defaultData();

  constructor() {
    this.load();
  }

  load(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        this.loadLegacy();
        return;
      }
      const parsed = JSON.parse(raw) as Partial<SettingsData>;
      if (parsed.quality && parsed.quality in QUALITY_PRESETS) this.data.quality = parsed.quality;
      if (parsed.camera && CAMERA_MODES.some((c) => c.id === parsed.camera)) this.data.camera = parsed.camera;
      if (typeof parsed.sensitivity === 'number' && parsed.sensitivity >= 0.2 && parsed.sensitivity <= 3) {
        this.data.sensitivity = parsed.sensitivity;
      }
      if (typeof parsed.invertY === 'boolean') this.data.invertY = parsed.invertY;
      if (parsed.keyboardLayout === 'azerty' || parsed.keyboardLayout === 'qwerty') this.data.keyboardLayout = parsed.keyboardLayout;
      if (typeof parsed.minimap === 'boolean') this.data.minimap = parsed.minimap;
      this.data.bindings = normalizeBindings(parsed.bindings);
      if (parsed.keys && typeof parsed.keys === 'object') {
        for (const d of DISCIPLINE_IDS) {
          const code = (parsed.keys as Partial<KeyMap>)[d];
          const bound = this.data.bindings[`disc:${d}` as ActionId];
          if (typeof code === 'string' && !UNBINDABLE_KEYS.has(code) && bound.length === 0) {
            this.data.bindings[`disc:${d}` as ActionId] = [code];
          }
        }
      }
      this.syncDisciplineKeys();
      const gp = parsed.gamepad as Partial<GamepadSettings> | undefined;
      if (gp && typeof gp === 'object') {
        if (typeof gp.enabled === 'boolean') this.data.gamepad.enabled = gp.enabled;
        if (typeof gp.deadzone === 'number' && gp.deadzone >= 0.05 && gp.deadzone <= 0.5) this.data.gamepad.deadzone = gp.deadzone;
        if (typeof gp.sensitivity === 'number' && gp.sensitivity >= 0.2 && gp.sensitivity <= 3) this.data.gamepad.sensitivity = gp.sensitivity;
        if (typeof gp.invertY === 'boolean') this.data.gamepad.invertY = gp.invertY;
        if (typeof gp.vibrate === 'boolean') this.data.gamepad.vibrate = gp.vibrate;
        this.data.gamepad.bindings = normalizePadBindings(gp.bindings);
      }
    } catch {
      // stockage indisponible : on garde les valeurs par defaut
    }
  }

  /** Migration depuis les reglages v1 (qualite, camera, sensibilite, raccourcis de discipline). */
  private loadLegacy(): void {
    try {
      const raw = window.localStorage.getItem(LEGACY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { quality?: QualityName; camera?: CameraMode; sensitivity?: number; keys?: Partial<KeyMap> };
      if (parsed.quality && parsed.quality in QUALITY_PRESETS) this.data.quality = parsed.quality;
      if (parsed.camera && CAMERA_MODES.some((c) => c.id === parsed.camera)) this.data.camera = parsed.camera;
      if (typeof parsed.sensitivity === 'number' && parsed.sensitivity >= 0.2 && parsed.sensitivity <= 3) {
        this.data.sensitivity = parsed.sensitivity;
      }
      if (parsed.keys && typeof parsed.keys === 'object') {
        this.data.bindings = normalizeBindings(null, parsed.keys);
        this.syncDisciplineKeys();
      }
      this.save();
    } catch {
      // ignore
    }
  }

  save(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // ignore
    }
  }

  private syncDisciplineKeys(): void {
    for (const d of DISCIPLINE_IDS) {
      const k = this.data.bindings[`disc:${d}` as ActionId][0];
      if (k) this.data.keys[d] = k;
    }
  }

  /** Libelle d'une touche selon le profil de clavier courant. */
  keyLabel(code: string): string {
    return keyLabelFor(code, this.data.keyboardLayout);
  }

  /** Touches liees a une action (codes physiques). */
  actionCodes(id: ActionId): string[] {
    return this.data.bindings[id] ?? [];
  }

  /** Action liee a un code physique, ou null. */
  actionForCode(code: string): ActionId | null {
    for (const a of ACTIONS) {
      if (this.data.bindings[a.id].includes(code)) return a.id;
    }
    return null;
  }

  /** Toutes les touches liees a une action (pour prevenir les raccourcis navigateur). */
  allBoundCodes(): string[] {
    const out: string[] = [];
    for (const a of ACTIONS) for (const c of this.data.bindings[a.id]) out.push(c);
    return out;
  }

  /**
   * Change la touche d'une action (slot 0 ou 1). Refuse si la touche est
   * interdite ou deja utilisee par une autre action (conflit).
   */
  setActionKey(id: ActionId, slot: number, code: string): { ok: boolean; reason?: string } {
    if (UNBINDABLE_KEYS.has(code)) return { ok: false, reason: 'Touche non assignable (Échap est réservé)' };
    const other = this.actionForCode(code);
    if (other && other !== id) return { ok: false, reason: `Conflit : ${this.keyLabel(code)} est déjà utilisé par « ${actionLabel(other)} »` };
    const cur = this.data.bindings[id].slice();
    const idx = slot === 0 ? 0 : 1;
    // Retire la touche du meme slot ou d'un autre slot de la meme action, puis place-la.
    const cleaned = cur.filter((c) => c !== code);
    while (cleaned.length < idx) cleaned.push('');
    cleaned[idx] = code;
    const next: string[] = [];
    for (const c of cleaned) if (c && !UNBINDABLE_KEYS.has(c) && !next.includes(c)) next.push(c);
    this.data.bindings[id] = next.slice(0, 2);
    if (id.startsWith('disc:')) this.syncDisciplineKeys();
    this.save();
    return { ok: true };
  }

  /** Retire une touche d'une action (sans toucher aux autres actions). */
  clearActionKey(id: ActionId, slot: number): void {
    const cur = this.data.bindings[id].slice();
    cur.splice(slot, 1);
    this.data.bindings[id] = cur;
    if (id.startsWith('disc:')) this.syncDisciplineKeys();
    this.save();
  }

  /** Remet toutes les touches par defaut. */
  resetBindings(): void {
    this.data.bindings = defaultBindings();
    this.syncDisciplineKeys();
    this.save();
  }

  /** Change le profil de clavier (les codes physiques restent les memes ; les libelles changent). */
  setLayout(layout: KeyboardLayout): void {
    this.data.keyboardLayout = layout;
    this.save();
  }

  /** Change un bouton de manette pour une action (remappage manette separe). */
  setPadKey(id: ActionId, slot: number, button: number): { ok: boolean; reason?: string } {
    if (!Number.isInteger(button) || button < 0 || button > 31) return { ok: false, reason: 'Bouton de manette invalide' };
    for (const a of ACTIONS) {
      if (a.id !== id && this.data.gamepad.bindings[a.id].includes(button)) {
        return { ok: false, reason: `Conflit : ${this.padLabel(button)} est déjà utilisé par « ${actionLabel(a.id)} »` };
      }
    }
    const cur = this.data.gamepad.bindings[id].filter((b) => b !== button);
    const idx = slot === 0 ? 0 : 1;
    while (cur.length < idx) cur.push(-1);
    cur[idx] = button;
    this.data.gamepad.bindings[id] = cur.filter((b) => b >= 0).slice(0, 2);
    this.save();
    return { ok: true };
  }

  clearPadKey(id: ActionId, slot: number): void {
    const cur = this.data.gamepad.bindings[id].slice();
    cur.splice(slot, 1);
    this.data.gamepad.bindings[id] = cur;
    this.save();
  }

  resetPadBindings(): void {
    this.data.gamepad.bindings = defaultPadBindings();
    this.save();
  }

  padLabel(button: number): string {
    return padButtonLabelSafe(button);
  }
}

function padButtonLabelSafe(index: number): string {
  const labels = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Vue', 'Menu', 'L3', 'R3', 'Croix ↑', 'Croix ↓', 'Croix ←', 'Croix →', 'Croix'];
  return labels[index] ?? `Bouton ${index}`;
}

/** Libelle court d'une touche (pour l'affichage), profil AZERTY par defaut. */
export function keyLabel(code: string): string {
  return keyLabelFor(code, 'azerty');
}
