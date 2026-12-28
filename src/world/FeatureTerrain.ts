import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { Heightfield } from './Heightfield';
import { RampField, numericNormal } from './RampField';

/**
 * Terrain vu par la physique : relief analytique + modules (tremplins, rails,
 * halfpipe, passerelles). Le rendu du terrain reste le Heightfield ; les modules
 * sont dessines par WorldFeatureViews avec exactement le meme profil.
 */
export class FeatureTerrain implements TerrainLike {
  readonly ramps: RampField;

  constructor(
    readonly hf: Heightfield,
    ramps: RampField,
  ) {
    this.ramps = ramps;
  }

  heightAt(x: number, z: number): number {
    const deck = this.ramps.deckAt(x, z);
    if (deck !== null) return deck;
    return this.hf.heightAt(x, z) + this.ramps.extraAt(x, z);
  }

  normalAt(x: number, z: number, out: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
    return numericNormal((px, pz) => this.heightAt(px, pz), x, z, out);
  }
}
