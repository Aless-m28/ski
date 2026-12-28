import type { Quality } from '../world/TerrainStreamer';
import { DISCIPLINE_IDS, type DisciplineId } from '../disciplines/types';
import type { PostOptions } from '../render/PostFX';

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

/** Touches reservees aux commandes du jeu (interdites pour les raccourcis de discipline). */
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

export interface SettingsData {
  quality: QualityName;
  camera: CameraMode;
  /** Sensibilite souris (0.2 a 3). */
  sensitivity: number;
  /** Raccourcis personnalises des disciplines. */
  keys: KeyMap;
}

const STORAGE_KEY = 'alpine.settings.v1';

/** Reglages locaux (localStorage, aucun serveur). */
export class Settings {
  data: SettingsData = {
    quality: 'medium',
    camera: 'third',
    sensitivity: 1,
    keys: { ...DEFAULT_DISCIPLINE_KEYS },
  };

  constructor() {
    this.load();
  }

  load(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SettingsData>;
      if (parsed.quality && parsed.quality in QUALITY_PRESETS) this.data.quality = parsed.quality;
      if (parsed.camera && CAMERA_MODES.some((c) => c.id === parsed.camera)) this.data.camera = parsed.camera;
      if (typeof parsed.sensitivity === 'number' && parsed.sensitivity >= 0.2 && parsed.sensitivity <= 3) {
        this.data.sensitivity = parsed.sensitivity;
      }
      if (parsed.keys && typeof parsed.keys === 'object') {
        const seen = new Set<string>();
        for (const d of DISCIPLINE_IDS) {
          const code = (parsed.keys as Partial<KeyMap>)[d];
          if (typeof code === 'string' && code.length > 0 && !seen.has(code) && !RESERVED_KEYS.has(code)) {
            this.data.keys[d] = code;
            seen.add(code);
          } else {
            const def = DEFAULT_DISCIPLINE_KEYS[d];
            if (!seen.has(def)) {
              this.data.keys[d] = def;
              seen.add(def);
            }
          }
        }
      }
    } catch {
      // stockage indisponible : on garde les valeurs par defaut
    }
  }

  save(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // ignore
    }
  }

  /** Change le raccourci d'une discipline. Refuse si la touche est reservee ou deja prise. */
  setKey(d: DisciplineId, code: string): { ok: boolean; reason?: string } {
    if (RESERVED_KEYS.has(code)) return { ok: false, reason: 'Touche réservée aux commandes du jeu' };
    for (const other of DISCIPLINE_IDS) {
      if (other !== d && this.data.keys[other] === code) return { ok: false, reason: 'Touche déjà utilisée' };
    }
    this.data.keys[d] = code;
    this.save();
    return { ok: true };
  }
}

/** Libelle court d'une touche (pour l'affichage). */
export function keyLabel(code: string): string {
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `NP${code.slice(6)}`;
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('F') && /^F\d+$/.test(code)) return code;
  return code.replace('Left', '').replace('Right', '').replace('Arrow', '') || code;
}
