/**
 * Configuration du monde alpin fictif "Alpine".
 * Domaine carre de 48 km de cote, centre sur l'origine, en metres.
 */

export const WORLD = {
  /** Cote du domaine en metres. */
  size: 48000,
  half: 24000,
  /** Niveau des lacs geles. */
  waterLevel: 480,
  /** Graine globale du monde. */
  seed: 20260127,
  /** Altitude de la limite des arbres (varie avec le bruit). */
  treeLine: 2320,
  /** Limite des neiges eternelles visuelles. */
  snowLine: 2050,
} as const;

export type MassifStyle = 'sharp' | 'dome' | 'glacier' | 'ridge' | 'dark' | 'red';

export interface MassifColor {
  /** Teinte de la neige (multiplicateur applique au blanc). */
  snow: readonly [number, number, number];
  /** Teinte de la roche. */
  rock: readonly [number, number, number];
  /** Densite relative de foret (0..1.3). */
  forest: number;
  /** Altitude de la limite des arbres (m). */
  treeLine: number;
}

export interface Massif {
  id: string;
  name: string;
  /** Position du sommet principal. */
  x: number;
  z: number;
  /** Rayon d'influence en metres. */
  radius: number;
  /** Hauteur ajoutee au-dessus du fond de vallee (m). */
  height: number;
  style: MassifStyle;
  /** Decalage de graine pour le relief propre au massif. */
  seed: number;
  color: MassifColor;
  /** Orientation de la crete (radians), utilisee par le style 'ridge'. */
  ridgeAngle?: number;
}

/**
 * Huit massifs independants. Chacun a son relief, sa palette, sa foret et sa limite
 * des arbres. Les sommets depassent 4000 m pour les plus hauts.
 */
export const MASSIFS: readonly Massif[] = [
  {
    id: 'valmont',
    name: 'Dent de Valmont',
    x: -800,
    z: 2600,
    radius: 5200,
    height: 4150,
    style: 'sharp',
    seed: 1.3,
    color: { snow: [0.97, 0.975, 1.0], rock: [0.34, 0.33, 0.36], forest: 1.0, treeLine: 2320 },
  },
  {
    id: 'geant',
    name: 'Le Géant Blanc',
    x: 13500,
    z: -4500,
    radius: 6800,
    height: 4500,
    style: 'glacier',
    seed: 7.9,
    color: { snow: [0.94, 0.97, 1.0], rock: [0.36, 0.38, 0.43], forest: 0.65, treeLine: 2150 },
  },
  {
    id: 'rouges',
    name: 'Aiguilles Rouges',
    x: -13000,
    z: -6000,
    radius: 5600,
    height: 4400,
    style: 'red',
    seed: 14.2,
    color: { snow: [1.0, 0.965, 0.94], rock: [0.50, 0.29, 0.21], forest: 0.8, treeLine: 2250 },
  },
  {
    id: 'lys',
    name: 'Massif du Lys',
    x: -14000,
    z: 9500,
    radius: 6000,
    height: 3850,
    style: 'dome',
    seed: 21.7,
    color: { snow: [0.975, 0.985, 0.97], rock: [0.38, 0.37, 0.34], forest: 1.3, treeLine: 2500 },
  },
  {
    id: 'ombres',
    name: 'Cime des Ombres',
    x: 12500,
    z: 9500,
    radius: 5600,
    height: 4300,
    style: 'dark',
    seed: 28.4,
    color: { snow: [0.93, 0.945, 0.98], rock: [0.21, 0.21, 0.25], forest: 0.95, treeLine: 2280 },
  },
  {
    id: 'cornier',
    name: 'Grand Cornier',
    x: 2500,
    z: -11500,
    radius: 6200,
    height: 4800,
    style: 'ridge',
    seed: 35.8,
    ridgeAngle: 0.65,
    color: { snow: [0.955, 0.97, 0.995], rock: [0.30, 0.31, 0.36], forest: 0.85, treeLine: 2200 },
  },
  {
    id: 'tour',
    name: "Tour d'Argent",
    x: -8500,
    z: -14500,
    radius: 4200,
    height: 4550,
    style: 'sharp',
    seed: 42.1,
    color: { snow: [0.95, 0.96, 0.985], rock: [0.33, 0.34, 0.38], forest: 0.7, treeLine: 2150 },
  },
  {
    id: 'brumes',
    name: 'Puy des Brumes',
    x: 6800,
    z: 7200,
    radius: 2800,
    height: 2000,
    style: 'dome',
    seed: 49.6,
    color: { snow: [0.97, 0.985, 0.965], rock: [0.36, 0.36, 0.34], forest: 1.25, treeLine: 2450 },
  },
];

/** Direction (normalisee) du soleil : sud-est, 38 degres de hauteur. */
export const SUN_DIRECTION = (() => {
  const elev = (38 * Math.PI) / 180;
  const azim = (140 * Math.PI) / 180;
  const ce = Math.cos(elev);
  return { x: Math.sin(azim) * ce, y: Math.sin(elev), z: Math.cos(azim) * ce };
})();

export const MASSIF_BY_ID: Record<string, Massif> = Object.fromEntries(MASSIFS.map((m) => [m.id, m]));
