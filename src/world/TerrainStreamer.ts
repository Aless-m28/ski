import * as THREE from 'three';
import type { Heightfield } from './Heightfield';
import type { Biome, RGB, SurfaceInfo } from './Biome';
import type { WorldProps, TreeInst, RockInst } from './WorldProps';
import { WORLD, SUN_DIRECTION } from './WorldConfig';
import { Noise2D } from './Noise';
import { clamp, smoothstep } from './Random';
import {
  createGroomedTextures,
  createRockTextures,
  createSnowSurfaceTextures,
  type PbrTextures,
} from '../render/Textures';
import { getRockGeometries, getTreeGeometries, TREE_SPECIES, type VegLod } from '../render/Vegetation';

export interface Quality {
  /** Distance de rendu du terrain (m). */
  viewDistance: number;
  /** Distance de rendu des sapins (m). */
  treeDistance: number;
  /** Distance de rendu des rochers (m). */
  rockDistance: number;
  /** Tuiles construites par image au maximum. */
  buildsPerFrame: number;
  /** Bonus qualite optionnel : reflets scintillants de la neige (defaut : true). */
  sparkle?: boolean;
}

/** Zones a damer (snowparks, pistes de luge / snowmobile) pour le rendu "corduroy". */
export interface GroomExtras {
  areas?: Array<{ x: number; z: number; r: number; kind: string }>;
  tracks?: Array<{ points: Array<{ x: number; z: number }>; closed?: boolean; discipline?: string; halfWidth?: number }>;
}

/** Resolution d'une tuile : SEG x SEG quads. */
const SEG = 20;
const MAX_LEVEL = 9;
/** Une tuile est subdivisee si la camera est a moins de size * SPLIT de son centre. */
const SPLIT = 2.5;
const MAX_TREES_PER_TILE = 320;
const MAX_ROCKS_PER_TILE = 140;
/** En dessous de cette distance (bord de tuile), les arbres utilisent le LOD proche. */
const TREE_NEAR_DIST = 170;
const ROCK_NEAR_DIST = 260;
/** Cellule de la grille spatiale des segments dames (m). */
const GROOM_CELL = 64;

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
  readonly trees: THREE.InstancedMesh[] = [];
  readonly rocks: THREE.InstancedMesh[] = [];
  lastSeen = 0;
  constructor(public readonly mesh: THREE.Mesh) {}

  dispose(group: THREE.Group): void {
    group.remove(this.mesh);
    this.mesh.geometry.dispose();
    for (const m of this.trees) {
      group.remove(m);
      m.dispose();
    }
    for (const m of this.rocks) {
      group.remove(m);
      m.dispose();
    }
    this.trees.length = 0;
    this.rocks.length = 0;
  }
}

interface GroomSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  dx: number;
  dz: number;
  inv: number;
  r: number;
}

interface GroomZone {
  x: number;
  z: number;
  r: number;
}

/**
 * Streaming de terrain par tuiles avec LOD (quadtree).
 *
 * - Selection par quadtree : la proximite de la camera subdivise les tuiles.
 * - Chaque tuile est un maillage de SEG x SEG quads cale sur le relief analytique,
 *   avec jupes (skirts) pour masquer les fissures entre niveaux de detail.
 * - Tant qu'une tuile fine n'est pas construite, son ancetre reste affiche.
 * - Vegetation (5 essences, LOD proche/loin) et rochers sculptes (4 formes) sont
 *   des InstancedMesh par tuile (frustum culling de Three.js).
 * - Materiau PBR : neige grain + normales + rugosite, roche en paroi (strates),
 *   neige damee sur les zones de piste, reflets scintillants, ombrage des creux.
 */
export class TerrainStreamer {
  readonly group = new THREE.Group();
  quality: Quality;

  private readonly tiles = new Map<string, Tile>();
  private buildQueue: TileSpec[] = [];
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly treeMat: THREE.MeshStandardMaterial;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly treeGeos: VegLod[];
  private readonly rockGeos: VegLod[];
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
  private readonly detailNoise = new Noise2D(WORLD.seed + 4242);
  private groomZones: GroomZone[] = [];
  private groomSegs: GroomSeg[] = [];
  private readonly groomGrid = new Map<number, GroomSeg[]>();
  private sparkleRef: { value: number } | null = null;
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
    extras?: GroomExtras,
  ) {
    void snowTexture;
    this.quality = quality;
    this.group.name = 'terrain';
    scene.add(this.group);

    this.terrainMat = this.createTerrainMaterial();
    this.treeMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0,
      flatShading: true,
    });
    this.rockMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0,
      flatShading: true,
    });
    this.treeGeos = getTreeGeometries();
    this.rockGeos = getRockGeometries();
    if (extras) this.setGroomed(extras, false);
  }

  // ------------------------------------------------------------ materiau PBR

  private createTerrainMaterial(): THREE.MeshStandardMaterial {
    const snow: PbrTextures = createSnowSurfaceTextures();
    const groomed: PbrTextures = createGroomedTextures();
    const rock: PbrTextures = createRockTextures();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: snow.map,
      normalMap: snow.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: snow.roughnessMap,
      roughness: 0.95,
      metalness: 0,
      envMapIntensity: 0.5,
    });
    const sun = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
    const uniforms = {
      uGroomedMap: { value: groomed.map },
      uRockMap: { value: rock.map },
      uSunDir: { value: sun },
      uSparkle: { value: 1 },
    };
    const sparkleRef = uniforms.uSparkle;
    this.sparkleRef = sparkleRef;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uGroomedMap = uniforms.uGroomedMap;
      shader.uniforms.uRockMap = uniforms.uRockMap;
      shader.uniforms.uSunDir = uniforms.uSunDir;
      shader.uniforms.uSparkle = sparkleRef;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aGroom;
          varying vec3 vWPos;
          varying vec3 vWNormal;
          varying float vGroom;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vWNormal = normalize(mat3(modelMatrix) * objectNormal);
          vGroom = aGroom;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uGroomedMap;
          uniform sampler2D uRockMap;
          uniform vec3 uSunDir;
          uniform float uSparkle;
          varying vec3 vWPos;
          varying vec3 vWNormal;
          varying float vGroom;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            vec3 wn = normalize(vWNormal);
            // Roche affleurante sur les parois : melange par la pente.
            float slopeRock = smoothstep(0.80, 0.60, wn.y);
            vec3 rockTex = texture2D(uRockMap, vec2((vWPos.x + vWPos.z) * 0.055 + vWPos.y * 0.013, vWPos.y * 0.05 + (vWPos.x - vWPos.z) * 0.012)).rgb;
            // Teinte du massif conservee via la couleur de sommet (deja rocheuse en paroi).
            vec3 rockCol = rockTex * (0.62 + 0.8 * diffuseColor.rgb);
            diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, slopeRock * 0.92);
            // Neige damee (corduroy) sur les zones de piste.
            vec3 groomTex = texture2D(uGroomedMap, vWPos.xz * 0.23).rgb;
            diffuseColor.rgb *= mix(vec3(1.0), groomTex * 1.06, clamp(vGroom, 0.0, 1.0) * 0.9 * (1.0 - slopeRock));
          }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          {
            vec3 wnR = normalize(vWNormal);
            float slopeRockR = smoothstep(0.80, 0.60, wnR.y);
            roughnessFactor = mix(roughnessFactor, 0.97, slopeRockR);
            // neige damee : plus lisse, elle renvoie la lumiere du soleil
            roughnessFactor = mix(roughnessFactor, 0.38, clamp(vGroom, 0.0, 1.0) * 0.75 * (1.0 - slopeRockR));
          }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          {
            // Reflets scintillants de la neige : micro-facettes orientees au hasard,
            // visibles seulement quand elles renvoient le soleil vers la camera.
            vec3 wnS = normalize(vWNormal);
            float slopeRockS = smoothstep(0.80, 0.60, wnS.y);
            vec3 Vw = normalize(cameraPosition - vWPos);
            vec2 cell = floor(vWPos.xz * 11.0 + vWPos.y * 2.0);
            float h1 = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
            float h2 = fract(sin(dot(cell, vec2(269.5, 183.3))) * 43758.5453);
            float h3 = fract(sin(dot(cell, vec2(419.2, 371.9))) * 24634.6345);
            vec3 microN = normalize(wnS + vec3((h1 - 0.5) * 1.5, 0.18 + 0.55 * h2, (h2 - 0.5) * 1.5));
            vec3 H = normalize(Vw + uSunDir);
            float spec = pow(max(dot(microN, H), 0.0), 42.0);
            float sunSide = smoothstep(-0.05, 0.4, dot(wnS, uSunDir));
            float glintAmt = step(0.72, h3) * (0.4 + 0.6 * h1);
            totalEmissiveRadiance += vec3(1.0, 0.95, 0.86) * (glintAmt * spec * sunSide * uSparkle * 2.4) * (1.0 - slopeRockS);
          }`,
        );
    };
    mat.customProgramCacheKey = () => 'alpine-terrain-lot3-v1';
    return mat;
  }

  // ------------------------------------------------------------ zones damees

  /** Definit les zones a damer (snowparks, pistes luge / snowmobile). Reconstruit les tuiles. */
  setGroomed(extras: GroomExtras, rebuild = true): void {
    const zones: GroomZone[] = [];
    for (const a of extras.areas ?? []) {
      if (a.kind === 'snowpark' || a.kind === 'halfpipe' || a.kind === 'rails') zones.push({ x: a.x, z: a.z, r: a.r });
    }
    const segs: GroomSeg[] = [];
    for (const t of extras.tracks ?? []) {
      const pts = t.points;
      const n = t.closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len2 = dx * dx + dz * dz;
        if (len2 < 1) continue;
        segs.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, dx, dz, inv: 1 / len2, r: t.halfWidth ?? (t.discipline === 'sled' ? 5 : 7) });
      }
    }
    this.groomZones = zones;
    this.groomSegs = segs;
    // Grille spatiale des segments (cellule 64 m) : indispensable avec 250+ pistes.
    this.groomGrid.clear();
    for (const sg of segs) {
      const x0 = Math.floor((Math.min(sg.ax, sg.bx) - sg.r) / GROOM_CELL);
      const x1 = Math.floor((Math.max(sg.ax, sg.bx) + sg.r) / GROOM_CELL);
      const z0 = Math.floor((Math.min(sg.az, sg.bz) - sg.r) / GROOM_CELL);
      const z1 = Math.floor((Math.max(sg.az, sg.bz) + sg.r) / GROOM_CELL);
      for (let gx = x0; gx <= x1; gx++) {
        for (let gz = z0; gz <= z1; gz++) {
          const key2 = gx * 100003 + gz;
          let cell = this.groomGrid.get(key2);
          if (!cell) {
            cell = [];
            this.groomGrid.set(key2, cell);
          }
          cell.push(sg);
        }
      }
    }
    if (!rebuild) return;
    for (const [key, tile] of this.tiles) {
      tile.dispose(this.group);
      this.tiles.delete(key);
    }
    this.buildQueue = [];
    this.lastSelect = -10;
  }

  /** Poids de damage (0..1) au point (x, z). */
  private groomAt(x: number, z: number): number {
    let w = 0;
    const cell = this.groomGrid.get(Math.floor(x / GROOM_CELL) * 100003 + Math.floor(z / GROOM_CELL));
    if (cell) {
      for (const s of cell) {
        const t = clamp(((x - s.ax) * s.dx + (z - s.az) * s.dz) * s.inv, 0, 1);
        const px = s.ax + s.dx * t;
        const pz = s.az + s.dz * t;
        const d = Math.hypot(x - px, z - pz);
        if (d < s.r) w = Math.max(w, 1 - smoothstep(s.r * 0.55, s.r, d));
      }
    }
    for (const zn of this.groomZones) {
      const d = Math.hypot(x - zn.x, z - zn.z);
      if (d < zn.r) w = Math.max(w, 1 - smoothstep(zn.r * 0.72, zn.r, d));
    }
    return w;
  }

  // ------------------------------------------------------------ API publique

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
    const spark = this.quality.sparkle === false ? 0 : 1;
    if (this.sparkleRef && this.sparkleRef.value !== spark) this.sparkleRef.value = spark;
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

  // ------------------------------------------------------------ construction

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
    const groom = new Float32Array(total);
    const hs = new Float32Array(mainCount);
    const hf = this.hf;

    for (let j = 0; j < M; j++) {
      const z = spec.z0 + j * step;
      for (let i = 0; i < M; i++) hs[j * M + i] = hf.heightAt(spec.x0 + i * step, z);
    }

    const sun = SUN_DIRECTION;
    const sunLen = Math.hypot(sun.x, sun.y, sun.z);
    const sx = sun.x / sunLen;
    const sy = sun.y / sunLen;
    const sz = sun.z / sunLen;
    const hasGroom = this.groomSegs.length > 0 || this.groomZones.length > 0;
    const info = this.info;
    const rgb = this.rgb;
    const dn = this.detailNoise;

    for (let j = 0; j < M; j++) {
      const z = spec.z0 + j * step;
      for (let i = 0; i < M; i++) {
        const x = spec.x0 + i * step;
        const vi = j * M + i;
        const hl = hs[j * M + Math.max(0, i - 1)];
        const hr = hs[j * M + Math.min(N, i + 1)];
        const hd = hs[Math.max(0, j - 1) * M + i];
        const hu = hs[Math.min(N, j + 1) * M + i];
        const sxStep = i === 0 || i === N ? step : 2 * step;
        const szStep = j === 0 || j === N ? step : 2 * step;
        let nx = (hl - hr) / sxStep;
        let nz = (hd - hu) / szStep;
        const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        nx *= inv;
        const ny = inv;
        nz *= inv;
        this.biome.sampleWithNormal(x, z, nx, ny, nz, info);
        this.biome.surfaceColor(x, z, info, rgb);
        let r = rgb.r;
        let g = rgb.g;
        let b = rgb.b;

        // --- Ombrage des creux et lumiere des aretes (fausse occlusion ambiante).
        // Laplacien du relief : negatif = arete (bosse), positif = creux (combe).
        const lap = (hl + hr + hd + hu) * 0.25 - hs[vi];
        const slopeK = lap / Math.max(0.5, step);
        const ao = clamp(1 - Math.max(0, slopeK) * 1.35, 0.68, 1.0);
        const ridgeLight = clamp(-slopeK * 1.2, 0, 1);
        const sh = ao * (1 + 0.05 * ridgeLight);

        // --- Exposition au soleil : faces a l'ombre legerement bleutees et plus sombres.
        const sunDot = nx * sx + ny * sy + nz * sz;
        const shade = smoothstep(0.34, -0.12, sunDot);
        r *= sh * (1 - 0.11 * shade);
        g *= sh * (1 - 0.075 * shade);
        b *= sh * (1 - 0.02 * shade) + 0.025 * shade;

        // --- Micro variation de la neige (grain a l'echelle de quelques metres).
        const micro = dn.fbm(x * 0.021, z * 0.021, 2);
        const snowK = 1 - clamp(info.rock, 0, 1);
        const mv = 1 + micro * 0.055 * snowK;
        r *= mv;
        g *= mv;
        b *= mv;

        // --- Neige glacee / glacier : plus bleue et plus dense.
        if (info.snow === 'ice' && !info.lake) {
          r *= 0.9;
          g *= 0.96;
          b *= 1.045;
        } else if (info.lake) {
          r *= 0.965;
          g *= 0.985;
          b *= 1.02;
        }

        // --- Strates rocheuses en altitude et en paroi (bandes horizontales).
        if (info.rock > 0.12) {
          const rk = clamp(info.rock, 0, 1);
          const band = 0.5 + 0.5 * Math.sin(info.h * 0.085 + dn.noise(x * 0.004, z * 0.004) * 2.2);
          // Lumieres des aretes, ombres des creux, bandes de strates.
          const rockK = clamp((0.9 + 0.3 * band) * (0.92 + 0.22 * ridgeLight - 0.28 * Math.max(0, slopeK)), 0.5, 1.32);
          r *= 1 - rk + rk * rockK * 1.05;
          g *= 1 - rk + rk * rockK;
          b *= 1 - rk + rk * rockK * 0.97;
        }

        const o = vi * 3;
        pos[o] = x;
        pos[o + 1] = hs[vi];
        pos[o + 2] = z;
        nor[o] = nx;
        nor[o + 1] = ny;
        nor[o + 2] = nz;
        col[o] = clamp(r, 0, 1);
        col[o + 1] = clamp(g, 0, 1);
        col[o + 2] = clamp(b, 0, 1);
        uv[vi * 2] = x / 14;
        uv[vi * 2 + 1] = z / 14;
        groom[vi] = hasGroom ? this.groomAt(x, z) : 0;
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
        groom[base + k] = groom[edge.at(k)];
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
    geo.setAttribute('aGroom', new THREE.BufferAttribute(groom, 1));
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

  // ------------------------------------------------------------ vegetation

  private addTrees(tile: Tile, spec: TileSpec): void {
    const list: TreeInst[] = [];
    this.props.forEachCellInRect(spec.x0, spec.z0, spec.x0 + spec.size, spec.z0 + spec.size, (cx, cz) => {
      for (const t of this.props.treesInCell(cx, cz)) list.push(t);
    });
    if (list.length === 0) return;
    if (list.length > MAX_TREES_PER_TILE) list.length = MAX_TREES_PER_TILE;
    const near = spec.dist < TREE_NEAR_DIST;
    // Regroupement par essence.
    const groups: TreeInst[][] = TREE_SPECIES.map(() => []);
    for (const t of list) {
      const s = clamp(t.species | 0, 0, TREE_SPECIES.length - 1);
      groups[s].push(t);
    }
    const dummy = this.dummy;
    const color = this.tmpColor;
    for (let s = 0; s < groups.length; s++) {
      const arr = groups[s];
      if (arr.length === 0) continue;
      const geo = near ? this.treeGeos[s].near : this.treeGeos[s].far;
      const mesh = new THREE.InstancedMesh(geo, this.treeMat, arr.length);
      for (let i = 0; i < arr.length; i++) {
        const t = arr[i];
        dummy.position.set(t.x, t.y - 0.12 * t.scale, t.z);
        dummy.rotation.set(0, t.rot, 0);
        // Leger vent inclinant la cime + variation de hauteur.
        const hs = 0.92 + 0.16 * (((i * 13) % 5) / 5);
        dummy.scale.set(t.scale * (0.92 + 0.14 * ((i * 7) % 3) / 3), t.scale * hs, t.scale * (0.92 + 0.14 * ((i * 7) % 3) / 3));
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        // Teinte : variation par arbre et par variante (0..3).
        const v = t.variant | 0;
        const k = 0.82 + 0.34 * (((i * 29 + v * 7) % 11) / 11);
        if (s === 0) color.setRGB(k * 0.9, k * 0.98, k * 0.95); // epicea : vert bleute
        else if (s === 1) color.setRGB(k * 0.95, k * 1.02, k * 0.92); // sapin
        else if (s === 2) color.setRGB(k * 0.92, k, k * 0.96); // pin
        else if (s === 3) color.setRGB(k * 0.98, k * 0.94, k * 0.87); // meleze : paille pale, neutre
        else color.setRGB(k, k * 0.98, k * 0.96); // arbre nu
        mesh.setColorAt(i, color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = spec.dist < 240;
      mesh.receiveShadow = false;
      mesh.name = `trees${s}:${spec.key}`;
      this.group.add(mesh);
      tile.trees.push(mesh);
    }
  }

  private addRocks(tile: Tile, spec: TileSpec): void {
    const list: RockInst[] = [];
    this.props.forEachCellInRect(spec.x0, spec.z0, spec.x0 + spec.size, spec.z0 + spec.size, (cx, cz) => {
      for (const r of this.props.rocksInCell(cx, cz)) list.push(r);
    });
    if (list.length === 0) return;
    if (list.length > MAX_ROCKS_PER_TILE) list.length = MAX_ROCKS_PER_TILE;
    const near = spec.dist < ROCK_NEAR_DIST;
    const groups: RockInst[][] = [[], [], [], []];
    for (const r of list) groups[clamp(r.shape | 0, 0, 3)].push(r);
    const dummy = this.dummy;
    for (let s = 0; s < groups.length; s++) {
      const arr = groups[s];
      if (arr.length === 0) continue;
      const geo = near ? this.rockGeos[s].near : this.rockGeos[s].far;
      const mesh = new THREE.InstancedMesh(geo, this.rockMat, arr.length);
      for (let i = 0; i < arr.length; i++) {
        const r = arr[i];
        // Enfonce legerement le rocher dans le terrain (base stable sur la pente).
        dummy.position.set(r.x, r.y + r.scale * 0.08, r.z);
        dummy.rotation.set(r.rot * 0.35, r.rot, r.rot * 0.21);
        dummy.scale.set(r.scale, r.scale * 0.88, r.scale * 0.95);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = spec.dist < 300;
      mesh.receiveShadow = true;
      mesh.name = `rocks${s}:${spec.key}`;
      this.group.add(mesh);
      tile.rocks.push(mesh);
    }
  }
}
