import type { Heightfield } from './Heightfield';
import type { Biome, SurfaceInfo } from './Biome';
import { clamp, hash2 } from './Random';
import type { CollisionHit } from '../physics/SkiPhysics';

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
}

export interface RockInst {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  /** Rayon de collision. */
  r: number;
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
 * Contenu procedural d'une cellule : sapins, rochers, refuges.
 * Les memes donnees servent au rendu (instancing) et aux collisions :
 * ce que le joueur voit est exactement ce qui le bloque.
 */
export class WorldProps {
  buildings: BuildingDef[] = [];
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

  /** Sapins d'une cellule (deterministe, mis en cache). */
  treesInCell(cx: number, cz: number): TreeInst[] {
    const key = this.cellKey(cx, cz);
    const cached = this.treeCells.get(key);
    if (cached) return cached;
    const arr: TreeInst[] = [];
    const ox = cx * PROP_CELL;
    const oz = cz * PROP_CELL;
    const MAX = 14;
    for (let k = 0; k < MAX; k++) {
      const h1 = hash2(cx, cz, k * 7 + 1);
      const h2 = hash2(cx, cz, k * 7 + 2);
      const h3 = hash2(cx, cz, k * 7 + 3);
      const h4 = hash2(cx, cz, k * 7 + 4);
      const x = ox + 3 + h1 * (PROP_CELL - 6);
      const z = oz + 3 + h2 * (PROP_CELL - 6);
      const info = this.biome.sample(x, z, this.info);
      if (info.lake || info.forest < 0.12 || info.rock > 0.55) continue;
      if (h3 > info.forest * 1.15) continue;
      let blocked = false;
      for (const b of this.buildings) {
        const dx = b.x - x;
        const dz = b.z - z;
        if (dx * dx + dz * dz < (b.r + 3) * (b.r + 3)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const scale = 0.62 + h4 * 0.55;
      arr.push({ x, y: info.h, z, scale, rot: h1 * 43.9, r: 0.28 + 0.2 * scale });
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
      const scale = 0.9 + h4 * 1.7;
      arr.push({ x, y: info.h, z, scale, rot: h1 * 31.4, r: 0.42 * scale + 0.3 });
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
