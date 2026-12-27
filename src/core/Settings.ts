import type { Quality } from '../world/TerrainStreamer';

export type QualityName = 'low' | 'medium' | 'high';

export interface QualityPreset {
  label: string;
  /** Ratio de resolution maximal (devicePixelRatio plafonne). */
  pixelRatio: number;
  shadows: boolean;
  /** Densite du brouillard (0 = desactive). */
  fogDensity: number;
  stream: Quality;
}

export const QUALITY_PRESETS: Record<QualityName, QualityPreset> = {
  low: {
    label: 'Basse',
    pixelRatio: 1,
    shadows: false,
    fogDensity: 0.0001,
    stream: { viewDistance: 5500, treeDistance: 300, rockDistance: 550, buildsPerFrame: 3 },
  },
  medium: {
    label: 'Moyenne',
    pixelRatio: 1.25,
    shadows: true,
    fogDensity: 0.00009,
    stream: { viewDistance: 8500, treeDistance: 500, rockDistance: 900, buildsPerFrame: 4 },
  },
  high: {
    label: 'Haute',
    pixelRatio: 2,
    shadows: true,
    fogDensity: 0.00008,
    stream: { viewDistance: 12000, treeDistance: 680, rockDistance: 1200, buildsPerFrame: 5 },
  },
};

export const QUALITY_NAMES: QualityName[] = ['low', 'medium', 'high'];

export type CameraMode = 'fp' | 'third' | 'close' | 'dynamic' | 'cinematic';

export const CAMERA_MODES: { id: CameraMode; label: string }[] = [
  { id: 'fp', label: '1re personne' },
  { id: 'third', label: '3e personne' },
  { id: 'close', label: 'Rapprochée' },
  { id: 'dynamic', label: 'Dynamique' },
  { id: 'cinematic', label: 'Cinématique' },
];

export interface SettingsData {
  quality: QualityName;
  camera: CameraMode;
  /** Sensibilite souris (0.2 a 3). */
  sensitivity: number;
}

const STORAGE_KEY = 'alpine.settings.v1';

/** Reglages locaux (localStorage, aucun serveur). */
export class Settings {
  data: SettingsData = { quality: 'medium', camera: 'third', sensitivity: 1 };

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
}
