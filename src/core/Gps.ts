import type { DisciplineId } from '../disciplines/types';

/**
 * Calculs GPS (logique pure, testable sans DOM ni Three.js).
 * Convention de cap du jeu : yaw = atan2(dx, dz), avant = (sin yaw, cos yaw).
 * Un yaw qui augmente tourne vers la gauche (touche gauche).
 */

export const GPS_START = 0;
/** Angle (radians) au-dela duquel la cible sort du champ central : fleche en bord d'ecran. */
export const GPS_EDGE_ANGLE = 0.62;

/** Vitesse moyenne estimee (m/s) pour le temps de trajet, par discipline. */
export const GPS_SPEED: Record<DisciplineId, number> = {
  ski: 11,
  snowboard: 9,
  wingsuit: 26,
  paraglider: 10,
  sled: 11,
  snowmobile: 12,
  vtt: 7,
  speedriding: 15,
  skating: 8,
  alpinism: 1.5,
};

export const GPS_DISCIPLINE_LABEL: Record<DisciplineId, string> = {
  ski: 'à skis',
  snowboard: 'en snowboard',
  wingsuit: 'en wingsuit',
  paraglider: 'en parapente',
  sled: 'en luge',
  snowmobile: 'en snowmobile',
  vtt: 'en VTT',
  speedriding: 'en speed riding',
  skating: 'en patinage',
  alpinism: 'en alpinisme',
};

/** Ramene un angle dans ]-PI, PI]. */
export function wrapPi(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

export function gpsDistance(x1: number, z1: number, x2: number, z2: number): number {
  return Math.hypot(x2 - x1, z2 - z1);
}

/** Cap (yaw) a suivre pour aller du point 1 au point 2. */
export function gpsBearing(x1: number, z1: number, x2: number, z2: number): number {
  return Math.atan2(x2 - x1, z2 - z1);
}

/**
 * Angle relatif de la cible par rapport au cap du joueur.
 * Positif = la cible est a gauche ; negatif = a droite ; |angle| > PI/2 = derriere.
 */
export function relativeToHeading(targetBearing: number, heading: number): number {
  return wrapPi(targetBearing - heading);
}

/**
 * Angle relatif de la cible par rapport a l'axe de la camera (vue 3e personne :
 * la camera regarde vers l'avant du joueur, donc on utilise le cap du joueur).
 */
export function relativeToCamera(targetX: number, targetZ: number, camX: number, camZ: number, camYaw: number): number {
  return wrapPi(gpsBearing(camX, camZ, targetX, targetZ) - camYaw);
}

/** Temps de trajet estime (secondes) selon la distance et la discipline. */
export function etaSeconds(distance: number, discipline: DisciplineId): number {
  const v = GPS_SPEED[discipline] ?? GPS_SPEED.ski;
  return Math.max(0, distance) / v;
}

/** Formate un temps estime : « 45 s », « 3 min », « 1 h 05 ». */
export function formatEta(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0 s';
  if (sec < 60) return `${Math.round(sec)} s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h} h ${m.toString().padStart(2, '0')}`;
}

export interface EdgeArrow {
  /** La fleche de bord doit-elle s'afficher (cible hors du champ central) ? */
  show: boolean;
  /** Decalage horizontal depuis le centre de l'ecran (px, positif = droite). */
  dx: number;
  /** Decalage vertical depuis le centre de l'ecran (px, positif = bas). */
  dy: number;
  /** Rotation CSS de la fleche (degres, 0 = vers le haut, positif = horaire). */
  angleDeg: number;
}

/**
 * Position et orientation de la fleche en bord d'ecran pour une cible situee a
 * l'angle relatif `rel` (positif = a gauche) de l'axe de visee. La fleche est
 * placee sur le bord d'un rectangle de demi-dimensions (halfW, halfH).
 */
export function edgeArrow(rel: number, halfW: number, halfH: number): EdgeArrow {
  const a = wrapPi(rel);
  const dirX = -Math.sin(a); // composante ecran : droite positive
  const dirY = -Math.cos(a); // composante ecran : haut positif -> y ecran inverse
  const ax = Math.abs(dirX);
  const ay = Math.abs(dirY);
  const t = 1 / Math.max(ax / Math.max(1, halfW), ay / Math.max(1, halfH), 1e-6);
  return {
    show: Math.abs(a) > GPS_EDGE_ANGLE,
    dx: dirX * t,
    dy: dirY * t,
    angleDeg: (-a * 180) / Math.PI,
  };
}

/** Rotation CSS (degres) de l'aiguille de boussole du HUD : 0 = cible droit devant. */
export function compassDeg(rel: number): number {
  return (-wrapPi(rel) * 180) / Math.PI;
}
