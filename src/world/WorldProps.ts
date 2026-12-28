import type { Heightfield } from './Heightfield';
import type { Biome, SurfaceInfo } from './Biome';
import { clamp, hash2 } from './Random';
import type { CollisionHit } from '../physics/SkiPhysics';
import type { TrailsNetwork } from './Trails';

/** Taille d'une cellule de props (arbres, rochers) en metres. */
export const PROP_CELL = 64;

export interface TreeInst {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  /** Rayon de collision du tronc. */
  r: number;
  /** Essence : 0 epicea, 1 sapin, 2 pin, 3 meleze, 4 arbre sans feuilles. */
  species: number;
  /** Variante de teinte / silhouette (0..3). */
  variant: number;
}

export interface RockInst {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  /** Rayon de collision. */
  r: number;
  /** Forme du rocher : 0 bloc, 1 dalle, 2 aiguille, 3 eclat. */
  shape: number;
}

export interface BuildingDef {
  name: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  w: number;
  d: number;
  h: number;
  /** Rayon de collision (cercle englobant). */
  r: number;
  base: number;
  top: number;
}

/**
 * Essence d'arbre selon l'etage de vegetation (0 epicea, 1 sapin, 2 pin,
 * 3 meleze, 4 arbre sans feuilles) : epiceas et sapins au coeur de la foret,
 * pins plus bas, melezes pres de la limite des arbres, arbres nus en station.
 */
function pickSpecies(h: number, h1: number, h4: number, nearBuilding: boolean): number {
  if (nearBuilding) return h1 < 0.5 ? 4 : h4 < 0.55 ? 1 : 0;
  if (h < 1500) return h4 < 0.32 ? 2 : h4 < 0.44 ? 4 : h1 < 0.5 ? 1 : 0;
  if (h > 2000) return h4 < 0.2 ? 3 : h4 < 0.74 ? 1 : 0;
  return h4 < 0.24 ? 2 : h4 < 0.32 ? 3 : h4 < 0.72 ? 1 : 0;
}

/** Facteur d'echelle par essence (les pins et melezes sont plus hauts). */
function treeScale(species: number, h1: number, h4: number): number {
  switch (species) {
    case 2:
      return 0.95 + h4 * 0.55; // pin
    case 3:
      return 0.85 + h4 * 0.42; // meleze
    case 4:
      return 0.8 + h4 * 0.38; // arbre nu
    case 0:
      return 0.72 + h4 * 0.5; // epicea
    default:
      return 0.78 + h1 * 0.46; // sapin
  }
}

/**
 * Contenu procedural d'une cellule : sapins, rochers, refuges.
 * Les memes donnees servent au rendu (instancing) et aux collisions :
 * ce que le joueur voit est exactement ce qui le bloque.
 */
export class WorldProps {
  buildings: BuildingDef[] = [];
  private trails: TrailsNetwork | null = null;
  /** Zones degagees (point de depart) : ni arbre ni rocher dans le rayon. */
  private readonly clearings: Array<{ x: number; z: number; r: number }> = [];
  private readonly treeCells = new Map<number, TreeInst[]>();
  private readonly rockCells = new Map<number, RockInst[]>();
  private readonly info: SurfaceInfo = {
    h: 0,
    lake: false,
    massifIdx: -1,
    massifD: 1,
    ridge: 0,
    glacier: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    snow: 'packed',
    forest: 0,
    rock: 0,
  };

  constructor(
    public readonly hf: Heightfield,
    public readonly biome: Biome,
  ) {}

  private cellKey(cx: number, cz: number): number {
    return cx * 100003 + cz;
  }

  setBuildings(list: BuildingDef[]): void {
    this.buildings = list;
  }

  /** Degage arbres et rochers autour d'un point (rayon r en metres). */
  addClearing(x: number, z: number, r: number): void {
    this.clearings.push({ x, z, r });
    this.treeCells.clear();
    this.rockCells.clear();
  }

  private inClearing(x: number, z: number): boolean {
    for (const c of this.clearings) {
      const dx = x - c.x;
      const dz = z - c.z;
      if (dx * dx + dz * dz < c.r * c.r) return true;
    }
    return false;
  }

  /** Reseau de pistes : les arbres et rochers sont degages des traces. */
  setTrails(net: TrailsNetwork): void {
    this.trails = net;
    this.treeCells.clear();
    this.rockCells.clear();
  }

  /** Sapins d'une cellule (deterministe, mis en cache). */
  treesInCell(cx: number, cz: number): TreeInst[] {
    const key = this.cellKey(cx, cz);
    const cached = this.treeCells.get(key);
    if (cached) return cached;
    const arr: TreeInst[] = [];
    const ox = cx * PROP_CELL;
    const oz = cz * PROP_CELL;
    const MAX = 16;
    for (let k = 0; k < MAX; k++) {
      const h1 = hash2(cx, cz, k * 7 + 1);
      const h2 = hash2(cx, cz, k * 7 + 2);
      const h3 = hash2(cx, cz, k * 7 + 3);
      const h4 = hash2(cx, cz, k * 7 + 4);
      const x = ox + 3 + h1 * (PROP_CELL - 6);
      const z = oz + 3 + h2 * (PROP_CELL - 6);
      if (this.inClearing(x, z)) continue;
      const info = this.biome.sample(x, z, this.info);
      if (info.lake || info.rock > 0.55) continue;
      // Pres des refuges (zone de station) : quelques arbres sans feuilles et
      // sapins espaces, meme la ou la foret est clairsemee.
      let nearBuilding = false;
      for (const b of this.buildings) {
        const dx = b.x - x;
        const dz = b.z - z;
        if (dx * dx + dz * dz < (b.r + 3) * (b.r + 3)) {
          nearBuilding = true;
          break;
        }
      }
      // Piste : aucun arbre sur la neige damée (bande de la piste + 2 m).
      if (this.trails && this.trails.trailAt(x, z, 2)) continue;
      if (nearBuilding) {
        if (h3 > 0.55) continue;
      } else {
        if (info.forest < 0.12) continue;
        if (h3 > info.forest * 1.15) continue;
        // lisiere : un peu plus d'arbres isoles en bord de foret
        if (info.forest < 0.3 && h4 > 0.72) continue;
      }
      const species = pickSpecies(info.h, h1, h4, nearBuilding);
      const scale = treeScale(species, h1, h4) * (nearBuilding ? 0.92 : 1);
      const variant = Math.floor(hash2(cx, cz, k * 7 + 5) * 4) % 4;
      arr.push({ x, y: info.h, z, scale, rot: h1 * 43.9, r: 0.28 + 0.2 * scale, species, variant });
    }
    this.treeCells.set(key, arr);
    return arr;
  }

  /** Rochers d'une cellule. */
  rocksInCell(cx: number, cz: number): RockInst[] {
    const key = this.cellKey(cx, cz);
    const cached = this.rockCells.get(key);
    if (cached) return cached;
    const arr: RockInst[] = [];
    const ox = cx * PROP_CELL;
    const oz = cz * PROP_CELL;
    for (let k = 0; k < 4; k++) {
      const h1 = hash2(cx, cz, k * 5 + 301);
      const h2 = hash2(cx, cz, k * 5 + 302);
      const h3 = hash2(cx, cz, k * 5 + 303);
      const h4 = hash2(cx, cz, k * 5 + 304);
      const x = ox + 5 + h1 * (PROP_CELL - 10);
      const z = oz + 5 + h2 * (PROP_CELL - 10);
      if (this.inClearing(x, z)) continue;
      const info = this.biome.sample(x, z, this.info);
      if (info.lake || info.rock < 0.35) continue;
      if (h3 > clamp((info.rock - 0.3) * 0.9, 0, 1) * 0.6) continue;
      let blocked = false;
      for (const b of this.buildings) {
        const dx = b.x - x;
        const dz = b.z - z;
        if (dx * dx + dz * dz < (b.r + 4) * (b.r + 4)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      if (this.trails && this.trails.trailAt(x, z, 1.5)) continue;
      const scale = 0.9 + h4 * 1.7;
      // Forme choisie selon la pente : dalles et blocs a plat, aiguilles et eclats en paroi.
      const steep = info.rock > 0.72;
      const hs = hash2(cx, cz, k * 5 + 305);
      let shape: number;
      if (steep) shape = hs < 0.45 ? 2 : 3;
      else shape = hs < 0.4 ? 1 : hs < 0.8 ? 0 : 3;
      arr.push({ x, y: info.h, z, scale, rot: h1 * 31.4, r: 0.42 * scale + 0.3, shape });
    }
    this.rockCells.set(key, arr);
    return arr;
  }

  /** Parcourt les cellules couvertes par un rectangle (rendu des tuiles). */
  forEachCellInRect(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    fn: (cx: number, cz: number) => void,
  ): void {
    const c0x = Math.floor(minX / PROP_CELL);
    const c1x = Math.floor((maxX - 0.001) / PROP_CELL);
    const c0z = Math.floor(minZ / PROP_CELL);
    const c1z = Math.floor((maxZ - 0.001) / PROP_CELL);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) fn(cx, cz);
    }
  }

  /** Teste la collision du skieur (disque vertical) avec les obstacles proches. */
  probe(x: number, z: number, y: number, radius: number): CollisionHit | null {
    const feet = y - 0.7;
    const reach = radius + 2.0;
    const c0x = Math.floor((x - reach) / PROP_CELL);
    const c1x = Math.floor((x + reach) / PROP_CELL);
    const c0z = Math.floor((z - reach) / PROP_CELL);
    const c1z = Math.floor((z + reach) / PROP_CELL);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const trees = this.treesInCell(cx, cz);
        for (let i = 0; i < trees.length; i++) {
          const t = trees[i];
          const dx = x - t.x;
          const dz = z - t.z;
          const rr = t.r + radius;
          if (dx * dx + dz * dz <= rr * rr && feet < t.y + 8.2 * t.scale && y + 0.7 > t.y - 1) {
            return { kind: 'tree', x: t.x, z: t.z, r: t.r, label: 'Arbre' };
          }
        }
        const rocks = this.rocksInCell(cx, cz);
        for (let i = 0; i < rocks.length; i++) {
          const r = rocks[i];
          const dx = x - r.x;
          const dz = z - r.z;
          const rr = r.r + radius;
          if (dx * dx + dz * dz <= rr * rr && feet < r.y + 1.0 * r.scale && y + 0.7 > r.y - 0.6 * r.scale) {
            return { kind: 'rock', x: r.x, z: r.z, r: r.r, label: 'Rocher' };
          }
        }
      }
    }
    for (const b of this.buildings) {
      const dx = x - b.x;
      const dz = z - b.z;
      const rr = b.r + radius;
      if (dx * dx + dz * dz <= rr * rr && feet < b.top && y + 0.7 > b.base) {
        return { kind: 'building', x: b.x, z: b.z, r: b.r, label: b.name };
      }
    }
    return null;
  }

  /** Refuge le plus proche dans un rayon donne. */
  nearestBuilding(x: number, z: number, maxDist: number): BuildingDef | null {
    let best: BuildingDef | null = null;
    let bestD = maxDist * maxDist;
    for (const b of this.buildings) {
      const dx = b.x - x;
      const dz = b.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestD) {
        bestD = d2;
        best = b;
      }
    }
    return best;
  }
}
