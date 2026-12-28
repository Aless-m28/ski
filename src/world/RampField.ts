import type { Vec3 } from '../physics/Terrain';

/**
 * Modules physiques du monde (tremplins, rails, passerelles, halfpipe).
 * La meme fonction de profil sert a la physique (FeatureTerrain) et au rendu
 * (WorldFeatureViews) : ce que l'on voit est ce sur quoi on roule.
 */
export interface RampModule {
  id: string;
  kind: 'kicker' | 'rail' | 'deck' | 'halfpipe';
  x: number;
  z: number;
  /** Cap du module (rad) : avant = (sin rot, cos rot). */
  rot: number;
  length: number;
  width: number;
  /** Hauteur (kicker : hauteur de sortie ; rail : hauteur au-dessus du sol ; deck : altitude absolue du plateau ; halfpipe : hauteur du mur). */
  height: number;
  /** halfpipe : largeur du mur courbe de chaque cote. */
  wall?: number;
}

const DEG = Math.PI / 180;

/**
 * Hauteur relative d'un module en coordonnees locales (along = axe du module, lateral = travers).
 * Retourne null hors du module.
 * - kicker : rampe h = H * s² sur la longueur (s de 0 a 1), sortie en chute libre.
 * - rail : plateau a H au-dessus du sol.
 * - deck : plateau horizontal (hauteur absolue `height`).
 * - halfpipe : fond plat, murs paraboliques sur les cotes.
 */
export function moduleHeightLocal(m: RampModule, along: number, lateral: number): number | null {
  if (Math.abs(lateral) > m.width / 2) return null;
  if (along < -m.length / 2 || along > m.length / 2) return null;
  switch (m.kind) {
    case 'kicker': {
      const s = (along + m.length / 2) / m.length;
      return m.height * s * s;
    }
    case 'rail':
      return m.height;
    case 'deck':
      return m.height; // hauteur absolue : voir RampField.deckAt
    case 'halfpipe': {
      const wall = m.wall ?? m.width * 0.3;
      const a = Math.abs(lateral);
      const start = m.width / 2 - wall;
      if (a <= start) return 0;
      const t = (a - start) / wall;
      return m.height * t * t;
    }
    default:
      return null;
  }
}

/** Coordonnees locales (along, lateral) d'un point monde dans le repere d'un module. */
export function toLocal(m: RampModule, x: number, z: number): { along: number; lateral: number } {
  const dx = x - m.x;
  const dz = z - m.z;
  const fx = Math.sin(m.rot);
  const fz = Math.cos(m.rot);
  return { along: dx * fx + dz * fz, lateral: dx * fz - dz * fx };
}

/** Point monde a partir de coordonnees locales d'un module. */
export function fromLocal(m: RampModule, along: number, lateral: number): { x: number; z: number } {
  const fx = Math.sin(m.rot);
  const fz = Math.cos(m.rot);
  return {
    x: m.x + fx * along + fz * lateral,
    z: m.z + fz * along - fx * lateral,
  };
}

/**
 * Champ de modules : requetes rapides (boite englobante) pour la physique.
 */
export class RampField {
  private readonly boxes: Array<{ m: RampModule; minX: number; maxX: number; minZ: number; maxZ: number; r: number }>;

  constructor(readonly modules: readonly RampModule[]) {
    this.boxes = modules.map((m) => {
      const r = Math.hypot(m.length / 2, m.width / 2) + 0.5;
      return { m, minX: m.x - r, maxX: m.x + r, minZ: m.z - r, maxZ: m.z + r, r };
    });
  }

  /** Module present sous (x, z), ou null. */
  moduleAt(x: number, z: number): RampModule | null {
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const loc = toLocal(b.m, x, z);
      if (moduleHeightLocal(b.m, loc.along, loc.lateral) !== null) return b.m;
    }
    return null;
  }

  /** Surplus de hauteur (kicker, rail, halfpipe) ajoute au terrain en (x, z). 0 si aucun module. */
  extraAt(x: number, z: number): number {
    let best = 0;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (b.m.kind === 'deck') continue;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const loc = toLocal(b.m, x, z);
      const h = moduleHeightLocal(b.m, loc.along, loc.lateral);
      if (h !== null && h > best) best = h;
    }
    return best;
  }

  /** Altitude absolue d'une passerelle (deck) sous (x, z), ou null. */
  deckAt(x: number, z: number): number | null {
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (b.m.kind !== 'deck') continue;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const loc = toLocal(b.m, x, z);
      if (moduleHeightLocal(b.m, loc.along, loc.lateral) !== null) return b.m.height;
    }
    return null;
  }
}

/** Normale numerique d'une surface (utilisee par le terrain enrichi). */
export function numericNormal(heightAt: (x: number, z: number) => number, x: number, z: number, out: Vec3, eps = 0.75): Vec3 {
  const hx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
  const hz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
  const inv = 1 / Math.hypot(hx, 1, hz);
  out.x = -hx * inv;
  out.y = inv;
  out.z = -hz * inv;
  return out;
}

export { DEG };
