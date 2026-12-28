import type { SnowType } from '../physics/Snow';
import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { CollisionProbe } from '../physics/SkiPhysics';

/** Disciplines disponibles dans Alpine. */
export type DisciplineId = 'ski' | 'snowboard' | 'wingsuit' | 'paraglider' | 'sled' | 'snowmobile' | 'vtt' | 'speedriding' | 'skating' | 'alpinism';

export const DISCIPLINE_IDS: readonly DisciplineId[] = ['ski', 'snowboard', 'wingsuit', 'paraglider', 'sled', 'snowmobile', 'vtt', 'speedriding', 'skating', 'alpinism'];

/** Mode commun a tous les controleurs (vue par le rendu, la camera et le HUD). */
export type RigMode = 'ground' | 'air' | 'flying' | 'crashed';

/** Etat "affichable" d'un joueur, quel que soit le controleur physique. */
export interface RigState {
  pos: Vec3;
  yaw: number;
  /** Vitesse (m/s). */
  speed: number;
  mode: RigMode;
  grounded: boolean;
  /** Inclinaison laterale (rad, > 0 = vers la gauche du repere du modele). */
  lean: number;
  /** Angle de carre / d'appui (-1..1). */
  edge: number;
  /** Vitesse laterale (m/s), derivee. */
  slip: number;
  carve: number;
  pitch: number;
  slopeAngle: number;
  snow: SnowType;
  crashTimer: number;
  crashReason: string;
  lastImpact: number;
  jumps: number;
  landings: number;
  crashes: number;
  distance: number;
  maxSpeed: number;
  /** Deploiement (ailes, voile) : 0 = replie, 1 = deploye. */
  deploy: number;
  /** Vitesse verticale (m/s, positive en montee). */
  climb: number;
  /** Hauteur au-dessus du sol (m). */
  agl: number;
}

/** Entree normalisee, commune a tous les controleurs. */
export interface PlayerInput {
  /** -1 (gauche) .. +1 (droite). */
  steer: number;
  /** Avant : poussee / gaz / plongee / course. */
  forward: boolean;
  /** Arriere : derapage / freinage / cabrage / freins voile. */
  back: boolean;
  /** Position groupee / gaine. */
  tuck: boolean;
  /** Freinage principal (chasse-neige, frein, aerofrein). */
  brake: boolean;
  /** Saut / impulsion. */
  jump: boolean;
  /** Se relever. */
  recover: boolean;
}

export const NEUTRAL_INPUT: PlayerInput = {
  steer: 0,
  forward: false,
  back: false,
  tuck: false,
  brake: false,
  jump: false,
  recover: false,
};

/** Contexte d'un pas de physique. */
export interface StepContext {
  terrain: TerrainLike;
  snow: SnowType;
  probe: CollisionProbe | null;
  /** Courants aeriens en (x, y, z) : ecrit l'acceleration dans `out`, retourne false si aucun. */
  airAt: (x: number, y: number, z: number, out: Vec3) => boolean;
  /** Vent horizontal (m/s) : derive le wingsuit et le parapente (vitesse relative a l'air). */
  wind?: { x: number; z: number };
  /** Rayon de la zone d'atterrissage sous (x, z), 0 si aucune. */
  landingRadiusAt: (x: number, z: number) => number;
}

/**
 * Controleur physique d'une discipline.
 * Ajouter une discipline = implementer cette interface + l'enregistrer dans le
 * DisciplineManager, sans toucher au moteur de deplacement.
 */
export interface Controller<S = unknown> {
  readonly id: DisciplineId;
  readonly state: S;
  /** Place le joueur a l'arret (ou avec une vitesse horizontale) en (x, z), oriente vers `yaw`. */
  place(x: number, z: number, yaw: number, speed?: number): void;
  /** Avance la simulation d'un pas de temps fixe. */
  step(input: PlayerInput, dt: number, ctx: StepContext): void;
  /** Etat affichable (rendu, camera, HUD). */
  view(): RigState;
  /** Statistiques de l'equipement equipe pour cette discipline : [a, b, c] dans 0..1. */
  setStats(stats: readonly [number, number, number]): void;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
