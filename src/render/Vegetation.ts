import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../world/Random';

/**
 * Geometries detaillees de la vegetation et des rochers.
 *
 * Arbres : 5 essences (epicea, sapin, pin, meleze, arbre sans feuilles) avec
 * branches en etages, neige posee sur les branches et couleurs par sommet.
 * Chaque essence existe en deux niveaux de detail (proche / loin) pour le LOD.
 * Rochers : 4 formes sculptees (bloc, dalle, aiguille, eclat) taillees dans un
 * polyedre convexe anguleux, avec strates et neige sur les aretes hautes.
 */

export type TreeSpecies = 'spruce' | 'fir' | 'pine' | 'larch' | 'bare';

/** Index des essences (ordre stable, utilise par WorldProps et TerrainStreamer). */
export const TREE_SPECIES: readonly TreeSpecies[] = ['spruce', 'fir', 'pine', 'larch', 'bare'];

export const ROCK_SHAPES = 4;

export interface VegLod {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
}

type RGB = readonly [number, number, number];
type ColorFn = RGB | ((x: number, y: number, z: number) => RGB);

const UP = new THREE.Vector3(0, 1, 0);
const tmpQ = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();
const tmpV = new THREE.Vector3();

function mul(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Nettoie une piece (non indexee, sans uv) et lui applique une couleur par sommet. */
function prep(geo: THREE.BufferGeometry, color: ColorFn): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal') g.deleteAttribute(key);
  }
  const pos = g.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  if (typeof color === 'function') {
    for (let i = 0; i < pos.count; i++) {
      const c = color(pos.getX(i), pos.getY(i), pos.getZ(i));
      col[i * 3] = c[0];
      col[i * 3 + 1] = c[1];
      col[i * 3 + 2] = c[2];
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      col[i * 3] = color[0];
      col[i * 3 + 1] = color[1];
      col[i * 3 + 2] = color[2];
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Fusion de geometrie vegetative impossible');
  merged.computeBoundingSphere();
  return merged;
}

/** Cone oriente : base a `origin`, pointe dans la direction `dir`. */
function coneOrigin(
  radius: number,
  height: number,
  radial: number,
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  color: ColorFn,
  open = true,
): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(radius, height, radial, 1, open);
  geo.translate(0, height / 2, 0);
  tmpQ.setFromUnitVectors(UP, tmpV.copy(dir).normalize());
  tmpM.compose(origin, tmpQ, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(tmpM);
  return prep(geo, color);
}

/** Cylindre oriente : base a `from`, sommet a `from + dir * len`. */
function limb(
  from: THREE.Vector3,
  dir: THREE.Vector3,
  len: number,
  rBase: number,
  rTop: number,
  radial: number,
  color: ColorFn,
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBase, len, radial, 1, true);
  geo.translate(0, len / 2, 0);
  tmpQ.setFromUnitVectors(UP, tmpV.copy(dir).normalize());
  tmpM.compose(from, tmpQ, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(tmpM);
  return prep(geo, color);
}

// ============================================================ coniferes

interface ConiferOpts {
  seed: number;
  far: boolean;
  trunkH: number;
  trunkR: number;
  startY: number;
  topY: number;
  baseR: number;
  tiers: number;
  farTiers: number;
  branches: number;
  farBranches: number;
  droop: number;
  branchR: number;
  green: RGB;
  greenTip: RGB;
  snowChance: number;
}

/** Epicea / sapin : tronc + etages de branches tombantes + neige sur les etages. */
function buildConifer(o: ConiferOpts): THREE.BufferGeometry {
  const rnd = mulberry32(o.seed);
  const parts: THREE.BufferGeometry[] = [];
  const tiers = o.far ? o.farTiers : o.tiers;
  const branches = o.far ? o.farBranches : o.branches;

  // Tronc (deux sections : embase elargie + futs).
  const barkDark: RGB = [0.135, 0.085, 0.055];
  const bark: RGB = [0.2, 0.125, 0.075];
  parts.push(limb(new THREE.Vector3(0, -0.4, 0), UP, 1.4, o.trunkR * 1.75, o.trunkR * 1.05, 6, barkDark));
  parts.push(
    limb(new THREE.Vector3(0, 0.8, 0), UP, o.topY - 0.6, o.trunkR, o.trunkR * 0.22, 6, (_x, y) => mix(bark, barkDark, Math.min(1, Math.max(0, y / o.topY)) * 0.5)),
  );

  const snowA: RGB = [0.86, 0.91, 0.97];
  const snowB: RGB = [0.93, 0.96, 0.99];

  for (let ti = 0; ti < tiers; ti++) {
    const t = tiers > 1 ? ti / (tiers - 1) : 0;
    const y = o.startY + (o.topY - o.startY) * t;
    // Etages larges en bas, etroits vers la cime.
    const R = o.baseR * Math.pow(1 - t, 0.82) + 0.22;
    const n = Math.max(3, Math.round(branches - t * 2));
    const phase = rnd() * Math.PI * 2;
    for (let b = 0; b < n; b++) {
      const ang = phase + (b / n) * Math.PI * 2 + (rnd() - 0.5) * 0.32;
      const len = R * (0.86 + rnd() * 0.34);
      const droop = o.droop * (0.75 + rnd() * 0.5);
      const dir = new THREE.Vector3(Math.cos(ang) * Math.cos(droop), -Math.sin(droop), Math.sin(ang) * Math.cos(droop));
      const origin = new THREE.Vector3(Math.cos(ang) * 0.05, y + (rnd() - 0.5) * 0.22, Math.sin(ang) * 0.05);
      const shade = 0.7 + 0.5 * t + (rnd() - 0.5) * 0.22;
      const tip = mix(o.green, o.greenTip, 0.25 + 0.55 * rnd());
      const c0 = mul(mix(o.green, tip, t * 0.6), shade);
      const c1 = mul(tip, shade * (1.05 + 0.25 * rnd()));
      const br = o.branchR * (0.8 + 0.45 * rnd()) * (1 - 0.35 * t);
      // La couleur s'eclaircit vers la pointe (y local avant transformation
      // n'est plus accessible : on module par la distance au tronc).
      parts.push(
        coneOrigin(br, len, o.far ? 4 : 6, origin, dir, (x, yv, z) => {
          const d = Math.min(1, Math.hypot(x, z) / (len + 0.5));
          return mix(c0, c1, d * 0.8 + (yv > y ? 0.12 : 0));
        }),
      );
    }

    // Neige posee sur l'etage : dome aplati blanc, un peu irregulier.
    if (ti > 0 && rnd() < o.snowChance + t * 0.25) {
      const sr = R * (0.66 + rnd() * 0.16);
      const sh = 0.42 + rnd() * 0.3;
      const snow = new THREE.ConeGeometry(sr, sh, o.far ? 5 : 7, 1, false);
      snow.translate((rnd() - 0.5) * 0.2, y + sh * 0.42, (rnd() - 0.5) * 0.2);
      snow.rotateY(rnd() * 6.28);
      parts.push(prep(snow, mix(snowA, snowB, rnd())));
    }
  }
  // Flocon de cime.
  const topCone = new THREE.ConeGeometry(0.34, 0.95, o.far ? 4 : 6);
  topCone.translate(0, o.topY + 0.22, 0);
  parts.push(prep(topCone, o.greenTip));
  const cap = new THREE.ConeGeometry(0.22, 0.5, 5);
  cap.translate(0, o.topY + 0.62, 0);
  parts.push(prep(cap, snowB));

  return merge(parts);
}

// ============================================================ pin

/** Pin : long tronc nu, houppier arrondi en grosses masses, quelques branches mortes. */
function buildPine(far: boolean): THREE.BufferGeometry {
  const rnd = mulberry32(2211);
  const parts: THREE.BufferGeometry[] = [];
  const bark: RGB = [0.24, 0.14, 0.08];
  const barkLit: RGB = [0.36, 0.2, 0.1];
  // Tronc : deux sections avec une legere inclinaison.
  const base = new THREE.Vector3(0, -0.4, 0);
  const dir1 = new THREE.Vector3(0.03, 1, 0.02).normalize();
  parts.push(limb(base, dir1, 4.0, 0.36, 0.24, 6, (x, y) => mix(bark, barkLit, 0.25 + 0.5 * ((Math.sin(x * 9 + y * 3) + 1) * 0.5))));
  const mid = new THREE.Vector3(0.03 * 4.4, 3.6, 0.02 * 4.4);
  const dir2 = new THREE.Vector3(-0.06, 1, 0.05).normalize();
  parts.push(limb(mid, dir2, 3.6, 0.24, 0.1, 6, bark));
  const top = mid.clone().addScaledVector(dir2, 3.5);

  // Quelques branches mortes sous le houppier.
  if (!far) {
    for (let k = 0; k < 5; k++) {
      const a = rnd() * Math.PI * 2;
      const o = new THREE.Vector3(mid.x * 1.6, 4.6 + k * 0.55, mid.z * 1.6);
      const d = new THREE.Vector3(Math.cos(a), 0.15 + rnd() * 0.2, Math.sin(a)).normalize();
      parts.push(limb(o, d, 1.0 + rnd() * 0.9, 0.055, 0.02, 4, bark));
    }
  }

  // Houppier : masses irregulieres (icosaedres aplatis).
  const greenA: RGB = [0.055, 0.15, 0.085];
  const greenB: RGB = [0.1, 0.235, 0.115];
  const snow: RGB = [0.88, 0.92, 0.97];
  const blobs: { x: number; y: number; z: number; r: number; s: number }[] = [
    { x: 0.2, y: 0.1, z: -0.1, r: 1.75, s: 0.7 },
    { x: 1.35, y: -0.25, z: 0.55, r: 1.35, s: 0.62 },
    { x: -1.3, y: -0.35, z: 0.3, r: 1.4, s: 0.6 },
    { x: 0.15, y: -0.6, z: 1.45, r: 1.3, s: 0.6 },
    { x: -0.3, y: -0.5, z: -1.35, r: 1.35, s: 0.6 },
    { x: 0.75, y: -0.9, z: -0.65, r: 1.15, s: 0.58 },
  ];
  const detail = far ? 0 : 1;
  for (let i = 0; i < blobs.length; i++) {
    if (far && i >= 4) break;
    const b = blobs[i];
    const geo = new THREE.IcosahedronGeometry(b.r * (0.9 + rnd() * 0.22), detail);
    geo.scale(1, b.s, 1);
    geo.rotateY(rnd() * 6.28);
    geo.translate(top.x + b.x, top.y + b.y, top.z + b.z);
    const cy = top.y + b.y;
    const topCol = i === 0 ? greenB : greenA;
    parts.push(
      prep(geo, (_x, y, _z) => mix(topCol, mix(greenA, greenB, 0.55), Math.min(1, Math.max(0, (y - cy + 1.1) / 2.0)) * 0.75)),
    );
  }
  // Neige sur le dessus du houppier.
  const snowCaps: { x: number; y: number; z: number; r: number }[] = far
    ? [{ x: 0.2, y: 1.15, z: -0.1, r: 1.15 }]
    : [
        { x: 0.2, y: 1.05, z: -0.1, r: 1.25 },
        { x: 1.3, y: 0.42, z: 0.5, r: 0.85 },
        { x: -1.25, y: 0.3, z: 0.3, r: 0.8 },
        { x: 0.1, y: 0.05, z: 1.35, r: 0.75 },
      ];
  for (const c of snowCaps) {
    const geo = new THREE.IcosahedronGeometry(c.r, far ? 0 : 1);
    geo.scale(1, 0.28, 1);
    geo.translate(top.x + c.x, top.y + c.y, top.z + c.z);
    parts.push(prep(geo, snow));
  }
  return merge(parts);
}

// ============================================================ meleze

/** Meleze : tronc droit, branches fines et clairsemees, aiguilles dorees d'automne. */
function buildLarch(far: boolean): THREE.BufferGeometry {
  const rnd = mulberry32(3313);
  const parts: THREE.BufferGeometry[] = [];
  const bark: RGB = [0.23, 0.16, 0.11];
  parts.push(limb(new THREE.Vector3(0, -0.4, 0), UP, 9.8, 0.3, 0.07, 6, (x, y) => mix(bark, [0.33, 0.24, 0.16], 0.3 + 0.4 * ((Math.sin(y * 2.3 + x * 5) + 1) * 0.5))));
  // Meleze d'automne : jaune paille pale et desature (pas d'ocre sature).
  const goldA: RGB = [0.4, 0.34, 0.19];
  const goldB: RGB = [0.53, 0.45, 0.25];
  const orange: RGB = [0.48, 0.33, 0.17];
  const snow: RGB = [0.88, 0.92, 0.96];
  const tiers = far ? 4 : 7;
  const branches = far ? 4 : 6;
  for (let ti = 0; ti < tiers; ti++) {
    const t = ti / (tiers - 1);
    const y = 2.4 + t * 6.3;
    const R = 1.75 * (1 - t * 0.78);
    const n = branches;
    const phase = rnd() * Math.PI * 2;
    for (let b = 0; b < n; b++) {
      const ang = phase + (b / n) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
      const len = R * (0.75 + rnd() * 0.5);
      const up = 0.12 + rnd() * 0.25;
      const dir = new THREE.Vector3(Math.cos(ang), up, Math.sin(ang)).normalize();
      const origin = new THREE.Vector3(0, y + (rnd() - 0.5) * 0.3, 0);
      parts.push(limb(origin, dir, len, 0.065, 0.02, far ? 3 : 4, bark));
      // Bouquet d'aiguilles a la pointe : petit cone dore/roux.
      const tip = origin.clone().addScaledVector(dir, len * 0.82);
      const tuftR = 0.26 + rnd() * 0.2;
      const tuft = new THREE.ConeGeometry(tuftR, 0.72 + rnd() * 0.35, far ? 3 : 5, 1, false);
      tuft.rotateX((rnd() - 0.5) * 0.9);
      tuft.rotateZ((rnd() - 0.5) * 0.9);
      tuft.translate(tip.x, tip.y + 0.12, tip.z);
      const c = mix(mix(goldA, goldB, rnd()), orange, rnd() * 0.5);
      parts.push(prep(tuft, c));
      if (!far && rnd() < 0.42) {
        const cap = new THREE.SphereGeometry(tuftR * 0.8, 5, 3);
        cap.scale(1, 0.4, 1);
        cap.translate(tip.x, tip.y + 0.42, tip.z);
        parts.push(prep(cap, snow));
      }
    }
  }
  // Cime paille pale.
  const top = new THREE.ConeGeometry(0.3, 1.1, 5);
  top.translate(0, 9.6, 0);
  parts.push(prep(top, [0.47, 0.4, 0.22]));
  return merge(parts);
}

// ============================================================ arbre sans feuilles

function buildBare(far: boolean): THREE.BufferGeometry {
  const rnd = mulberry32(5511);
  const parts: THREE.BufferGeometry[] = [];
  const bark: RGB = [0.19, 0.14, 0.105];
  const barkLight: RGB = [0.3, 0.23, 0.17];
  const snow: RGB = [0.88, 0.91, 0.96];
  const maxDepth = far ? 2 : 3;

  const grow = (from: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number): THREE.Vector3 => {
    const radial = depth === 0 ? 6 : depth === 1 ? 4 : 3;
    const c = mix(bark, barkLight, 0.2 + rnd() * 0.45);
    parts.push(limb(from, dir, len, rad, rad * 0.62, radial, c));
    const tip = from.clone().addScaledVector(dir, len);
    if (depth >= maxDepth) return tip;
    const kids = depth === 0 ? (far ? 3 : 4) : 2 + (rnd() > 0.55 ? 1 : 0);
    for (let k = 0; k < kids; k++) {
      const az = rnd() * Math.PI * 2;
      const tilt = depth === 0 ? 0.42 + rnd() * 0.38 : 0.32 + rnd() * 0.5;
      // Direction fille : incline la direction courante.
      const side = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
      side.addScaledVector(dir, -side.dot(dir));
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      side.normalize();
      const nd = dir.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(side, Math.sin(tilt)).normalize();
      nd.y = Math.max(nd.y, 0.05);
      nd.normalize();
      const start = from.clone().addScaledVector(dir, len * (depth === 0 ? 0.86 + rnd() * 0.14 : 0.55 + rnd() * 0.45));
      grow(start, nd, len * (0.6 + rnd() * 0.16), rad * 0.55, depth + 1);
    }
    // Neige posee sur les grosses branches (cote du dessus).
    if (!far && depth === 1 && rnd() < 0.6) {
      const mid = from.clone().lerp(tip, 0.6);
      const slab = new THREE.BoxGeometry(0.16, 0.1, len * 0.42);
      slab.rotateX(-0.12 + (rnd() - 0.5) * 0.2);
      slab.translate(mid.x, mid.y + rad * 0.9 + 0.04, mid.z);
      parts.push(prep(slab, snow));
    }
    return tip;
  };

  grow(new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0.03, 1, 0.01).normalize(), 2.9, 0.3, 0);
  return merge(parts);
}

// ============================================================ rochers

/**
 * Rocher taille : intersection de demi-espaces appliquee aux directions d'un
 * icosaedre -> polyedre anguleux a facettes planes (strates + neige sur les aretes).
 */
function buildRock(shape: number, far: boolean): THREE.BufferGeometry {
  const rnd = mulberry32(7100 + shape * 131 + (far ? 17 : 0));
  const planes: { x: number; y: number; z: number; d: number }[] = [];
  const addPlane = (x: number, y: number, z: number, d: number): void => {
    const inv = 1 / Math.hypot(x, y, z);
    planes.push({ x: x * inv, y: y * inv, z: z * inv, d });
  };
  // Orientation globale propre a la forme.
  const rot = rnd() * Math.PI * 2;
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  const addDir = (x: number, y: number, z: number, d: number): void => addPlane(x * cr - z * sr, y, x * sr + z * cr, d);

  if (shape === 0) {
    // Bloc (boulder) : facets variees, un peu aplati.
    for (let k = 0; k < 16; k++) {
      const phi = rnd() * Math.PI * 2;
      const c = rnd() * 2 - 1;
      const s = Math.sqrt(1 - c * c);
      addDir(Math.cos(phi) * s, c, Math.sin(phi) * s, 0.62 + rnd() * 0.36);
    }
  } else if (shape === 1) {
    // Dalle : large et plate, strates horizontales.
    addDir(1, 0, 0.1, 0.72 + rnd() * 0.2);
    addDir(-1, 0, -0.12, 0.78 + rnd() * 0.18);
    addDir(0.1, 0, 1, 0.66 + rnd() * 0.22);
    addDir(-0.08, 0, -1, 0.74 + rnd() * 0.2);
    addDir(0, 1, 0.05, 0.36 + rnd() * 0.12);
    addDir(0, -1, 0, 0.4);
    for (let k = 0; k < 9; k++) {
      const phi = rnd() * Math.PI * 2;
      addDir(Math.cos(phi), (rnd() - 0.5) * 0.5, Math.sin(phi), 0.66 + rnd() * 0.3);
    }
  } else if (shape === 2) {
    // Aiguille : haute et etroite, filons verticaux.
    addDir(0, 1, 0, 0.92 + rnd() * 0.2);
    addDir(0, -1, 0, 0.55);
    for (let k = 0; k < 14; k++) {
      const phi = rnd() * Math.PI * 2;
      const d = 0.42 + rnd() * 0.34;
      addDir(Math.cos(phi), (rnd() - 0.5) * 0.35, Math.sin(phi), d);
    }
  } else {
    // Eclat anguleux : peu de plans -> grandes faces nettes.
    for (let k = 0; k < 11; k++) {
      const phi = rnd() * Math.PI * 2;
      const c = (rnd() * 2 - 1) * 0.85;
      const s = Math.sqrt(1 - c * c);
      addDir(Math.cos(phi) * s, c, Math.sin(phi) * s, 0.58 + rnd() * 0.42);
    }
  }

  const ico = new THREE.IcosahedronGeometry(1, far ? 0 : 1);
  const src = ico.index ? ico.toNonIndexed() : ico;
  const pos = src.attributes.position as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    let sMin = 2.2;
    for (let k = 0; k < planes.length; k++) {
      const pl = planes[k];
      const dot = p.x * pl.x + p.y * pl.y + p.z * pl.z;
      if (dot > 0.02) {
        const s = pl.d / dot;
        if (s < sMin) sMin = s;
      }
    }
    // Mise a l'echelle de la forme.
    let x = p.x * sMin;
    let y = p.y * sMin;
    let z = p.z * sMin;
    if (shape === 0) {
      y *= 0.78;
    } else if (shape === 1) {
      y *= 0.5;
      x *= 1.18;
      z *= 1.05;
    } else if (shape === 2) {
      y *= 1.55;
      x *= 0.78;
      z *= 0.78;
    } else {
      y *= 0.95;
      x *= 1.08;
    }
    pos.setXYZ(i, x, y, z);
  }
  src.deleteAttribute('uv');
  src.deleteAttribute('normal');
  src.computeVertexNormals();
  const nrm = src.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const rockA: RGB = [0.44, 0.42, 0.4];
  const rockB: RGB = [0.27, 0.26, 0.27];
  const rockWarm: RGB = [0.5, 0.42, 0.33];
  const snow: RGB = [0.87, 0.91, 0.97];
  const bandPhase = rnd() * 10;
  for (let i = 0; i < pos.count; i++) {
    const ny = nrm.getY(i);
    const y = pos.getY(i);
    const x = pos.getX(i);
    const z = pos.getZ(i);
    // Strates : bandes horizontales legerement ondulees.
    const band = 0.5 + 0.5 * Math.sin(y * 9.5 + bandPhase + Math.sin(x * 3 + z * 2.3) * 0.8);
    const warm = 0.5 + 0.5 * Math.sin(y * 3.1 + bandPhase * 2.1 + z * 1.7);
    let c = mix(rockA, rockB, band * 0.85);
    c = mix(c, rockWarm, warm * 0.22);
    // Faces tournees vers le bas : plus sombres (ambiance).
    const down = Math.max(0, -ny);
    c = mul(c, 1 - 0.32 * down);
    // Neige sur les aretes et faces hautes (ny > ~0.55), irreguliere.
    const sn = Math.max(0, Math.min(1, (ny - 0.52) / 0.28)) * (0.7 + 0.3 * Math.sin(x * 7 + z * 5 + y * 4));
    c = mix(c, snow, sn);
    col[i * 3] = c[0];
    col[i * 3 + 1] = c[1];
    col[i * 3 + 2] = c[2];
  }
  src.setAttribute('color', new THREE.BufferAttribute(col, 3));
  src.computeBoundingSphere();
  return src;
}

// ============================================================ API

const cache: { trees: VegLod[] | null; rocks: VegLod[] | null } = { trees: null, rocks: null };

/** Geometries des 5 essences (index = TREE_SPECIES), chacune en LOD proche / loin. */
export function getTreeGeometries(): VegLod[] {
  if (cache.trees) return cache.trees;
  const build = (species: TreeSpecies, far: boolean): THREE.BufferGeometry => {
    switch (species) {
      case 'spruce':
        return buildConifer({
          seed: 1103,
          far,
          trunkH: 2.4,
          trunkR: 0.24,
          startY: 1.45,
          topY: 11.2,
          baseR: 2.05,
          tiers: 7,
          farTiers: 4,
          branches: 8,
          farBranches: 5,
          droop: 0.52,
          branchR: 0.27,
          green: [0.045, 0.13, 0.075],
          greenTip: [0.085, 0.2, 0.11],
          snowChance: 0.62,
        });
      case 'fir':
        return buildConifer({
          seed: 2207,
          far,
          trunkH: 2.0,
          trunkR: 0.28,
          startY: 1.6,
          topY: 10.0,
          baseR: 2.55,
          tiers: 7,
          farTiers: 4,
          branches: 9,
          farBranches: 5,
          droop: 0.36,
          branchR: 0.3,
          green: [0.06, 0.165, 0.095],
          greenTip: [0.115, 0.255, 0.14],
          snowChance: 0.8,
        });
      case 'pine':
        return buildPine(far);
      case 'larch':
        return buildLarch(far);
      case 'bare':
        return buildBare(far);
    }
  };
  cache.trees = TREE_SPECIES.map((s) => ({ near: build(s, false), far: build(s, true) }));
  return cache.trees;
}

/** Geometries des 4 formes de rochers, en LOD proche / loin. */
export function getRockGeometries(): VegLod[] {
  if (cache.rocks) return cache.rocks;
  cache.rocks = [];
  for (let i = 0; i < ROCK_SHAPES; i++) {
    cache.rocks.push({ near: buildRock(i, false), far: buildRock(i, true) });
  }
  return cache.rocks;
}
