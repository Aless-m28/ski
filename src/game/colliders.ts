/** Collisions statiques (trones, rochers, structures) avec grille spatiale. */

export type ColliderKind = 'tree' | 'rock' | 'structure';

export interface Collider {
  x: number;
  z: number;
  r: number;
  kind: ColliderKind;
}

export class ColliderGrid {
  private readonly cells = new Map<number, Collider[]>();

  constructor(private readonly cellSize = 24) {}

  private key(ix: number, iz: number): number {
    return ((ix + 4096) << 13) | (iz + 4096);
  }

  add(collider: Collider): void {
    const ix0 = Math.floor((collider.x - collider.r) / this.cellSize);
    const ix1 = Math.floor((collider.x + collider.r) / this.cellSize);
    const iz0 = Math.floor((collider.z - collider.r) / this.cellSize);
    const iz1 = Math.floor((collider.z + collider.r) / this.cellSize);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const k = this.key(ix, iz);
        let list = this.cells.get(k);
        if (!list) {
          list = [];
          this.cells.set(k, list);
        }
        list.push(collider);
      }
    }
  }

  addAll(colliders: readonly Collider[]): void {
    for (const c of colliders) this.add(c);
  }

  /** Renvoie le premier obstacle dont le disque recoupe le disque (x, z, radius). */
  hit(x: number, z: number, radius: number): Collider | null {
    const ix0 = Math.floor((x - radius) / this.cellSize);
    const ix1 = Math.floor((x + radius) / this.cellSize);
    const iz0 = Math.floor((z - radius) / this.cellSize);
    const iz1 = Math.floor((z + radius) / this.cellSize);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const list = this.cells.get(this.key(ix, iz));
        if (!list) continue;
        for (const c of list) {
          const rr = c.r + radius;
          const dx = c.x - x;
          const dz = c.z - z;
          if (dx * dx + dz * dz <= rr * rr) return c;
        }
      }
    }
    return null;
  }
}
