import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Heightfield } from './Heightfield';
import type { Biome, RGB, SurfaceInfo } from './Biome';
import type { WorldProps, TreeInst, RockInst } from './WorldProps';
import { WORLD } from './WorldConfig';

export interface Quality {
  /** Distance de rendu du terrain (m). */
  viewDistance: number;
  /** Distance de rendu des sapins (m). */
  treeDistance: number;
  /** Distance de rendu des rochers (m). */
  rockDistance: number;
  /** Tuiles construites par image au maximum. */
  buildsPerFrame: number;
}

/** Resolution d'une tuile : SEG x SEG quads. */
const SEG = 20;
const MAX_LEVEL = 9;
/** Une tuile est subdivisee si la camera est a moins de size * SPLIT de son centre. */
const SPLIT = 2.5;
const MAX_TREES_PER_TILE = 320;
const MAX_ROCKS_PER_TILE = 140;

interface TileSpec {
  level: number;
  ix: number;
  iz: number;
  size: number;
  x0: number;
  z0: number;
  key: string;
  dist: number;
}

class Tile {
  trees: THREE.InstancedMesh | null = null;
  rocks: THREE.InstancedMesh | null = null;
  lastSeen = 0;
  constructor(public readonly mesh: THREE.Mesh) {}

  dispose(group: THREE.Group): void {
    group.remove(this.mesh);
    this.mesh.geometry.dispose();
    if (this.trees) {
      group.remove(this.trees);
      this.trees.dispose();
    }
    if (this.rocks) {
      group.remove(this.rocks);
      this.rocks.dispose();
    }
  }
}

function buildFirGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, color: readonly [number, number, number], y: number): void => {
    geo.translate(0, y, 0);
    const count = geo.attributes.position.count;
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      col[i * 3] = color[0];
      col[i * 3 + 1] = color[1];
      col[i * 3 + 2] = color[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(geo);
  };
  add(new THREE.CylinderGeometry(0.13, 0.24, 2.4, 5, 1, true), [0.23, 0.145, 0.085], 1.2);
  add(new THREE.ConeGeometry(2.0, 3.4, 7), [0.06, 0.19, 0.12], 3.25);
  add(new THREE.ConeGeometry(1.52, 3.0, 7), [0.075, 0.235, 0.15], 5.25);
  add(new THREE.ConeGeometry(1.0, 2.7, 7), [0.1, 0.285, 0.18], 7.2);
  // Un peu de neige sur les etages (cones blancs tres plats).
  add(new THREE.ConeGeometry(1.35, 0.9, 7), [0.86, 0.9, 0.95], 4.35);
  add(new THREE.ConeGeometry(0.85, 0.75, 7), [0.88, 0.92, 0.97], 6.25);
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Fusion de la geometrie de sapin impossible');
  return merged;
}

/**
 * Streaming de terrain par tuiles avec LOD (quadtree).
 *
 * - Selection par quadtree : la proximite de la camera subdivise les tuiles.
 * - Chaque tuile est un maillage de SEG x SEG quads cale sur le relief analytique,
 *   avec jupes (skirts) pour masquer les fissures entre niveaux de detail.
 * - Tant qu'une tuile fine n'est pas construite, son ancetre reste affiche.
 * - Les sapins et rochers sont des InstancedMesh par tuile (frustum culling de Three.js).
 */
export class TerrainStreamer {
  readonly group = new THREE.Group();
  quality: Quality;

  private readonly tiles = new Map<string, Tile>();
  private buildQueue: TileSpec[] = [];
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly treeGeo: THREE.BufferGeometry;
  private readonly rockGeo: THREE.BufferGeometry;
  private readonly treeMat: THREE.MeshStandardMaterial;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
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
  private readonly rgb: RGB = { r: 0, g: 0, b: 0 };
  private time = 0;
  private lastX = Infinity;
  private lastZ = Infinity;
  private lastSelect = -10;

  constructor(
    scene: THREE.Scene,
    private readonly hf: Heightfield,
    private readonly biome: Biome,
    private readonly props: WorldProps,
    snowTexture: THREE.Texture,
    quality: Quality,
  ) {
    this.quality = quality;
    this.group.name = 'terrain';
    scene.add(this.group);

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: snowTexture,
      roughness: 0.93,
      metalness: 0,
      envMapIntensity: 0.4,
    });
    this.treeGeo = buildFirGeometry();
    this.treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
    this.rockGeo = new THREE.DodecahedronGeometry(1, 0);
    {
      const count = this.rockGeo.attributes.position.count;
      const col = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const v = 0.34 + 0.06 * ((i * 37) % 7) / 7;
        col[i * 3] = v;
        col[i * 3 + 1] = v;
        col[i * 3 + 2] = v + 0.035;
      }
      this.rockGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    this.rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
  }

  /** Nombre de tuiles construites (rendu actif). */
  get tileCount(): number {
    return this.tiles.size;
  }

  /** Nombre de tuiles en attente de construction. */
  get queuedCount(): number {
    return this.buildQueue.length;
  }

  /** Nombre de tuiles en attente dans un rayon autour de la camera. */
  pendingNear(camX: number, camZ: number, radius: number): number {
    let n = 0;
    for (const q of this.buildQueue) {
      const dx = Math.max(0, Math.abs(camX - (-WORLD.half + q.ix * q.size + q.size / 2)) - q.size / 2);
      const dz = Math.max(0, Math.abs(camZ - (-WORLD.half + q.iz * q.size + q.size / 2)) - q.size / 2);
      if (Math.hypot(dx, dz) < radius) n++;
    }
    return n;
  }

  /** Construit immediatement les tuiles proches (ecran de chargement). */
  preload(camX: number, camZ: number, radius = 1200): void {
    this.refresh(camX, camZ);
    const keep: TileSpec[] = [];
    for (const spec of this.buildQueue) {
      if (spec.dist < radius) {
        if (!this.tiles.has(spec.key)) {
          const tile = this.buildTile(spec);
          tile.lastSeen = this.time;
          this.tiles.set(spec.key, tile);
        }
      } else {
        keep.push(spec);
      }
    }
    this.buildQueue = keep;
    this.lastX = camX;
    this.lastZ = camZ;
  }

  /** A appeler a chaque image. Construit les tuiles manquantes dans un budget limite. */
  update(camX: number, camZ: number, time: number): void {
    this.time = time;
    const movedSq = (camX - this.lastX) * (camX - this.lastX) + (camZ - this.lastZ) * (camZ - this.lastZ);
    if (movedSq > 25 || time - this.lastSelect > 0.6) {
      this.lastSelect = time;
      this.lastX = camX;
      this.lastZ = camZ;
      this.refresh(camX, camZ);
    }

    const t0 = performance.now();
    let built = 0;
    while (this.buildQueue.length > 0 && built < this.quality.buildsPerFrame) {
      const spec = this.buildQueue.shift()!;
      if (!this.tiles.has(spec.key)) {
        const tile = this.buildTile(spec);
        tile.lastSeen = this.time;
        this.tiles.set(spec.key, tile);
        built++;
      }
      if (performance.now() - t0 > 7) break;
    }

    for (const [key, tile] of this.tiles) {
      if (time - tile.lastSeen > 3.5) {
        tile.dispose(this.group);
        this.tiles.delete(key);
      }
    }
  }

  /** Selection quadtree des feuilles visibles + ancetres de secours. */
  private refresh(camX: number, camZ: number): void {
    const viewDist = this.quality.viewDistance;
    const leaves: TileSpec[] = [];
    const stack: [number, number, number, number][] = [[0, 0, 0, WORLD.size]];
    while (stack.length > 0) {
      const [level, ix, iz, size] = stack.pop()!;
      const cx = -WORLD.half + ix * size + size / 2;
      const cz = -WORLD.half + iz * size + size / 2;
      const dx = Math.max(0, Math.abs(camX - cx) - size / 2);
      const dz = Math.max(0, Math.abs(camZ - cz) - size / 2);
      const edgeDist = Math.hypot(dx, dz);
      if (edgeDist > viewDist) continue;
      const centerDist = Math.hypot(camX - cx, camZ - cz);
      if (level < MAX_LEVEL && centerDist < size * SPLIT) {
        const half = size / 2;
        const nl = level + 1;
        stack.push([nl, ix * 2, iz * 2, half], [nl, ix * 2 + 1, iz * 2, half], [nl, ix * 2, iz * 2 + 1, half], [nl, ix * 2 + 1, iz * 2 + 1, half]);
      } else {
        leaves.push({
          level,
          ix,
          iz,
          size,
          x0: -WORLD.half + ix * size,
          z0: -WORLD.half + iz * size,
          key: `${level}/${ix}/${iz}`,
          dist: edgeDist,
        });
      }
    }

    const queue: TileSpec[] = [];
    for (const leaf of leaves) {
      const built = this.tiles.get(leaf.key);
      if (built) {
        built.lastSeen = this.time;
        continue;
      }
      // Affiche l'ancetre le plus proche deja construit en attendant.
      let l = leaf.level - 1;
      let ix = leaf.ix >> 1;
      let iz = leaf.iz >> 1;
      while (l >= 0) {
        const anc = this.tiles.get(`${l}/${ix}/${iz}`);
        if (anc) {
          anc.lastSeen = this.time;
          break;
        }
        l--;
        ix >>= 1;
        iz >>= 1;
      }
      queue.push(leaf);
    }
    queue.sort((a, b) => a.dist - b.dist);
    this.buildQueue = queue;
  }

  private buildTile(spec: TileSpec): Tile {
    const N = SEG;
    const M = N + 1;
    const step = spec.size / N;
    const drop = 12 + spec.size * 0.035;
    const mainCount = M * M;
    const total = mainCount + 4 * M;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const hs = new Float32Array(mainCount);
    const hf = this.hf;

    for (let j = 0; j < M; j++) {
      const z = spec.z0 + j * step;
      for (let i = 0; i < M; i++) hs[j * M + i] = hf.heightAt(spec.x0 + i * step, z);
    }

    const info = this.info;
    const rgb = this.rgb;
    for (let j = 0; j < M; j++) {
      const z = spec.z0 + j * step;
      for (let i = 0; i < M; i++) {
        const x = spec.x0 + i * step;
        const vi = j * M + i;
        const hl = hs[j * M + Math.max(0, i - 1)];
        const hr = hs[j * M + Math.min(N, i + 1)];
        const hd = hs[Math.max(0, j - 1) * M + i];
        const hu = hs[Math.min(N, j + 1) * M + i];
        const sx = i === 0 || i === N ? step : 2 * step;
        const sz = j === 0 || j === N ? step : 2 * step;
        let nx = (hl - hr) / sx;
        let nz = (hd - hu) / sz;
        const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        nx *= inv;
        const ny = inv;
        nz *= inv;
        this.biome.sampleWithNormal(x, z, nx, ny, nz, info);
        this.biome.surfaceColor(x, z, info, rgb);
        const o = vi * 3;
        pos[o] = x;
        pos[o + 1] = hs[vi];
        pos[o + 2] = z;
        nor[o] = nx;
        nor[o + 1] = ny;
        nor[o + 2] = nz;
        col[o] = rgb.r;
        col[o + 1] = rgb.g;
        col[o + 2] = rgb.b;
        uv[vi * 2] = x / 26;
        uv[vi * 2 + 1] = z / 26;
      }
    }

    const idx = new Uint32Array(N * N * 6 + 4 * N * 6);
    let p = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * M + i;
        const b = a + 1;
        const c = a + M;
        const d = c + 1;
        idx[p++] = a;
        idx[p++] = c;
        idx[p++] = b;
        idx[p++] = b;
        idx[p++] = c;
        idx[p++] = d;
      }
    }

    // Jupes : chaque bord est duplique vers le bas pour masquer les fissures de LOD.
    const edges: { at: (k: number) => number; flip: boolean }[] = [
      { at: (k) => k, flip: false },
      { at: (k) => N * M + k, flip: true },
      { at: (k) => k * M, flip: true },
      { at: (k) => k * M + N, flip: false },
    ];
    for (let e = 0; e < 4; e++) {
      const edge = edges[e];
      const base = mainCount + e * M;
      for (let k = 0; k < M; k++) {
        const src = edge.at(k) * 3;
        const dst = (base + k) * 3;
        pos[dst] = pos[src];
        pos[dst + 1] = pos[src + 1] - drop;
        pos[dst + 2] = pos[src + 2];
        nor[dst] = nor[src];
        nor[dst + 1] = nor[src + 1];
        nor[dst + 2] = nor[src + 2];
        col[dst] = col[src];
        col[dst + 1] = col[src + 1];
        col[dst + 2] = col[src + 2];
        const su = edge.at(k) * 2;
        const du = (base + k) * 2;
        uv[du] = uv[su];
        uv[du + 1] = uv[su + 1];
      }
      for (let k = 0; k < N; k++) {
        const s0 = edge.at(k);
        const s1 = edge.at(k + 1);
        const b0 = base + k;
        const b1 = base + k + 1;
        if (!edge.flip) {
          idx[p++] = s0;
          idx[p++] = s1;
          idx[p++] = b0;
          idx[p++] = s1;
          idx[p++] = b1;
          idx[p++] = b0;
        } else {
          idx[p++] = s0;
          idx[p++] = b0;
          idx[p++] = s1;
          idx[p++] = s1;
          idx[p++] = b0;
          idx[p++] = b1;
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.name = `tile:${spec.key}`;
    this.group.add(mesh);
    const tile = new Tile(mesh);

    if (spec.level >= 7 && spec.dist < this.quality.treeDistance) {
      this.addTrees(tile, spec);
    }
    if (spec.level >= 6 && spec.dist < this.quality.rockDistance) {
      this.addRocks(tile, spec);
    }
    return tile;
  }

  private addTrees(tile: Tile, spec: TileSpec): void {
    const list: TreeInst[] = [];
    this.props.forEachCellInRect(spec.x0, spec.z0, spec.x0 + spec.size, spec.z0 + spec.size, (cx, cz) => {
      for (const t of this.props.treesInCell(cx, cz)) list.push(t);
    });
    if (list.length === 0) return;
    if (list.length > MAX_TREES_PER_TILE) list.length = MAX_TREES_PER_TILE;
    const mesh = new THREE.InstancedMesh(this.treeGeo, this.treeMat, list.length);
    const dummy = this.dummy;
    const color = this.tmpColor;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      dummy.position.set(t.x, t.y - 0.15 * t.scale, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.scale, t.scale * (0.92 + 0.16 * ((i * 13) % 5) / 5), t.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const v = 0.8 + 0.28 * (((i * 29) % 11) / 11);
      color.setRGB(v * 0.94, v, v * 0.92);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = spec.dist < 420;
    mesh.receiveShadow = false;
    mesh.name = `trees:${spec.key}`;
    this.group.add(mesh);
    tile.trees = mesh;
  }

  private addRocks(tile: Tile, spec: TileSpec): void {
    const list: RockInst[] = [];
    this.props.forEachCellInRect(spec.x0, spec.z0, spec.x0 + spec.size, spec.z0 + spec.size, (cx, cz) => {
      for (const r of this.props.rocksInCell(cx, cz)) list.push(r);
    });
    if (list.length === 0) return;
    if (list.length > MAX_ROCKS_PER_TILE) list.length = MAX_ROCKS_PER_TILE;
    const mesh = new THREE.InstancedMesh(this.rockGeo, this.rockMat, list.length);
    const dummy = this.dummy;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(r.rot * 0.35, r.rot, r.rot * 0.21);
      dummy.scale.set(r.scale, r.scale * 0.82, r.scale * 0.92);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = spec.dist < 300;
    mesh.receiveShadow = true;
    mesh.name = `rocks:${spec.key}`;
    this.group.add(mesh);
    tile.rocks = mesh;
  }
}
