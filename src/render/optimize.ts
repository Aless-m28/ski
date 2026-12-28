/**
 * Outils d'optimisation du rendu : fusion de maillages rigides par matériau
 * (couleurs cuites en couleurs de sommets) pour diviser les appels de dessin.
 */
import * as THREE from 'three';

export interface MergeOptions {
  /** Ne pas cuire les couleurs des matériaux listés (couleurs modifiées à l'exécution). */
  keepColors?: Set<THREE.Material>;
  /** Ignorer ces maillages (ou groupes). */
  skip?: (mesh: THREE.Mesh) => boolean;
  /** Descendre dans les groupes enfants (true par défaut). */
  recursive?: boolean;
  name?: string;
  /** Force un matériau unique pour tous les maillages sans texture (groupes de balises). */
  singleMaterial?: THREE.MeshStandardMaterial;
  /** Regroupe rugosité/métal dans un seul matériau cuit (petits objets : cabines, dameuses). */
  coarse?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface MergeStats {
  before: number;
  after: number;
}

const bakeMatCache = new Map<string, THREE.MeshStandardMaterial>();

function bakeMaterial(key: string, side: THREE.Side, rough: number, metal: number): THREE.MeshStandardMaterial {
  let mat = bakeMatCache.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: rough,
      metalness: metal,
      envMapIntensity: 0.55,
      side,
    });
    mat.name = `fusion:${key}`;
    bakeMatCache.set(key, mat);
  }
  return mat;
}

function isSpecial(material: THREE.Material, keepColors?: Set<THREE.Material>): boolean {
  if (keepColors?.has(material)) return true;
  if (!(material instanceof THREE.MeshStandardMaterial)) return true;
  if (material.map || material.emissiveMap || material.alphaMap || material.transparent) return true;
  if (material.alphaTest > 0) return true;
  if ((material.emissive?.r ?? 0) + (material.emissive?.g ?? 0) + (material.emissive?.b ?? 0) > 0.001 && material.emissiveIntensity > 0.055) return true;
  return false;
}

interface Bucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
  useUv: boolean;
  pos: number[];
  nor: number[];
  uv: number[];
  col: number[];
}

function mergeBucket(bucket: Bucket, name: string): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.nor, 3));
  if (bucket.useUv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
  if (bucket.col.length > 0) geo.setAttribute('color', new THREE.Float32BufferAttribute(bucket.col, 3));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  const mesh = new THREE.Mesh(geo, bucket.material);
  mesh.name = name;
  mesh.castShadow = bucket.castShadow;
  mesh.receiveShadow = bucket.receiveShadow;
  mesh.renderOrder = bucket.renderOrder;
  mesh.frustumCulled = true;
  return mesh;
}

/**
 * Fusionne les maillages d'un groupe rigide (ou d'une scène statique) :
 * - les matériaux simples (couleur unie, sans texture) sont cuits en couleurs
 *   de sommets et regroupés en quelques matériaux partagés ;
 * - les matériaux texturés / émissifs / transparents sont conservés, mais tous
 *   les maillages qui partagent le même matériau sont fusionnés en un seul.
 * Les objets marqués `userData.noMerge` (et leurs descendants) sont laissés intacts.
 */
export function mergeRigidGroup(root: THREE.Object3D, opts: MergeOptions = {}): MergeStats {
  const recursive = opts.recursive !== false;
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const meshes: THREE.Mesh[] = [];
  const visit = (obj: THREE.Object3D, depth: number): void => {
    if (depth > 0 && (obj.userData.noMerge || !obj.visible)) return;
    if (obj !== root && (obj as THREE.Mesh).isMesh && !(obj as THREE.InstancedMesh).isInstancedMesh && !(obj as THREE.SkinnedMesh).isSkinnedMesh) {
      const m = obj as THREE.Mesh;
      if (!Array.isArray(m.material) && m.material && !opts.skip?.(m)) meshes.push(m);
    }
    if (depth >= 1 && !recursive) return;
    for (const child of obj.children) visit(child, depth + 1);
  };
  visit(root, 0);
  if (meshes.length === 0) return { before: 0, after: 0 };

  const buckets = new Map<string, Bucket>();
  const rel = new THREE.Matrix4();
  const color = new THREE.Color();

  const addToBucket = (key: string, material: THREE.Material, mesh: THREE.Mesh, geometry: THREE.BufferGeometry, useColor: number[] | null): void => {
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material,
        castShadow: !!mesh.castShadow,
        receiveShadow: !!mesh.receiveShadow,
        renderOrder: mesh.renderOrder || 0,
        useUv: !!(material as THREE.MeshStandardMaterial).map,
        pos: [],
        nor: [],
        uv: [],
        col: [],
      };
      buckets.set(key, bucket);
    }
    const pos = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    const nor = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
    if (!pos || !nor) return;
    for (let i = 0; i < pos.count; i++) bucket.pos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    for (let i = 0; i < nor.count; i++) bucket.nor.push(nor.getX(i), nor.getY(i), nor.getZ(i));
    if (bucket.useUv) {
      const uv = geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
      if (uv) for (let i = 0; i < uv.count; i++) bucket.uv.push(uv.getX(i), uv.getY(i));
      else for (let i = 0; i < pos.count; i++) bucket.uv.push(0, 0);
    }
    if (useColor) bucket.col.push(...useColor);
  };

  for (const mesh of meshes) {
    const srcMat = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(srcMat)) continue;
    rel.multiplyMatrices(inv, mesh.matrixWorld);
    let geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    geo.applyMatrix4(rel);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const count = pos.count;
    const special = opts.singleMaterial ? srcMat.map || srcMat.emissiveMap || srcMat.alphaMap || srcMat.transparent || srcMat.alphaTest > 0 : isSpecial(srcMat, opts.keepColors);
    // Les panneaux/cartes (MeshBasic) n'ont pas besoin de projeter une ombre.
    const cast = opts.castShadow ?? (!!mesh.castShadow && !(srcMat as unknown as { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial);
    const recv = opts.receiveShadow ?? !!mesh.receiveShadow;
    const order = mesh.renderOrder || 0;

    if (special) {
      const key = `s|${srcMat.uuid}|${cast ? 1 : 0}|${recv ? 1 : 0}|${order}`;
      addToBucket(key, srcMat, mesh, geo, null);
    } else {
      let mat = opts.singleMaterial;
      let bake = true;
      if (!mat) {
        if (opts.keepColors?.has(srcMat)) {
          mat = srcMat;
          bake = false;
        } else {
          const side = srcMat.side;
          const r = srcMat.roughness ?? 0.6;
          const m = srcMat.metalness ?? 0;
          const rb = opts.coarse ? 1 : r < 0.45 ? 0 : r < 0.72 ? 1 : 2;
          const mb = opts.coarse ? 0 : m > 0.35 ? 1 : 0;
          const rough = [0.35, 0.58, 0.84][rb];
          const metal = [0.04, 0.55][mb];
          const sideKey = side === THREE.DoubleSide ? 'd' : 'f';
          const key = `b${opts.coarse ? 'c' : ''}|${sideKey}|${rb}|${mb}`;
          mat = bakeMaterial(key, side, rough, metal);
        }
      }
      if (bake) {
        // Couleur par sommet : couleur du matériau (× couleur existante éventuelle).
        // Avec un matériau unique teintable, on neutralise les autres matériaux en gris clair.
        const base = color.copy(srcMat.color);
        if (opts.singleMaterial) {
          if (srcMat === opts.singleMaterial) base.setRGB(1, 1, 1);
          else {
            const lum = base.r * 0.3 + base.g * 0.59 + base.b * 0.11;
            const v = 0.45 + 0.5 * lum;
            base.setRGB(v, v, v);
          }
        }
        const existing = srcMat.vertexColors ? (geo.getAttribute('color') as THREE.BufferAttribute | undefined) : undefined;
        const cols = new Array<number>(count * 3);
        for (let i = 0; i < count; i++) {
          let cr = base.r;
          let cg = base.g;
          let cb = base.b;
          if (existing) {
            cr *= existing.getX(i);
            cg *= existing.getY(i);
            cb *= existing.getZ(i);
          }
          cols[i * 3] = cr;
          cols[i * 3 + 1] = cg;
          cols[i * 3 + 2] = cb;
        }
        const outMat = mat as THREE.Material;
        const key = `b|${outMat.uuid}|${cast ? 1 : 0}|${recv ? 1 : 0}|${order}`;
        addToBucket(key, outMat, mesh, geo, cols);
      } else {
        const key = `k|${(mat as THREE.Material).uuid}|${cast ? 1 : 0}|${recv ? 1 : 0}|${order}`;
        addToBucket(key, mat as THREE.Material, mesh, geo, null);
      }
    }
    geo.dispose();
  }

  for (const mesh of meshes) mesh.parent?.remove(mesh);
  const baseName = opts.name ?? root.name ?? 'fusion';
  let idx = 0;
  for (const bucket of buckets.values()) {
    if (bucket.pos.length === 0) continue;
    root.add(mergeBucket(bucket, `${baseName}-${idx++}`));
  }
  return { before: meshes.length, after: idx };
}

/** Nombre de maillages (hors InstancedMesh) encore présents sous un objet. */
export function countMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) n++;
  });
  return n;
}
