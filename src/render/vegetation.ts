/** Forêts de sapins enneigés et rochers sculptés (instanciés, procéduraux). */
import * as THREE from 'three';
import { WORLD, fbm, heightAt, lerp, makeRng, sampleTerrain, smoothstep, trailCenterX, trailDistance, valueNoise } from '../game/terrain';
import type { Collider } from '../game/colliders';
import type { ResortLayout } from '../game/layout';
import { pointSegmentDistance } from '../game/layout';

function frac(x: number): number {
  return x - Math.floor(x);
}

function rand3(a: number, b: number, c: number): number {
  return frac(Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453);
}

type Vec3 = [number, number, number];

interface TreeSpec {
  height: number;
  radius: number;
  tiers: number;
  segments: number;
  seed: number;
  foliageA: string;
  foliageB: string;
  foliageC: string;
  snowA: string;
  snowB: string;
  snowScale: number;
}

/** Sapin stylisé sculpté : étages de branches vertes + calottes de neige. */
function createFirGeometry(spec: TreeSpec, lite = false): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const cA = new THREE.Color(spec.foliageA);
  const cB = new THREE.Color(spec.foliageB);
  const cC = new THREE.Color(spec.foliageC);
  const sA = new THREE.Color(spec.snowA);
  const sB = new THREE.Color(spec.snowB);
  const trunkA = new THREE.Color('#2a1c13');
  const trunkB = new THREE.Color('#4a3322');

  const push = (p: Vec3, c: THREE.Color): void => {
    positions.push(p[0], p[1], p[2]);
    colors.push(c.r, c.g, c.b);
  };

  const range = Math.max(0.001, spec.radius * 0.075);
  const trunkTop = spec.height * 0.26;
  const tSeg = lite ? 4 : 6;
  for (let j = 0; j < tSeg; j++) {
    const a0 = (j / tSeg) * Math.PI * 2;
    const a1 = ((j + 1) / tSeg) * Math.PI * 2;
    const b0: Vec3 = [Math.cos(a0) * range, 0, Math.sin(a0) * range];
    const b1: Vec3 = [Math.cos(a1) * range, 0, Math.sin(a1) * range];
    const t0: Vec3 = [Math.cos(a0) * range * 0.55, trunkTop, Math.sin(a0) * range * 0.55];
    const t1: Vec3 = [Math.cos(a1) * range * 0.55, trunkTop, Math.sin(a1) * range * 0.55];
    push(b0, trunkB);
    push(b1, trunkA);
    push(t1, trunkA);
    push(b0, trunkB);
    push(t1, trunkA);
    push(t0, trunkB);
  }

  const { height, radius, seed } = spec;
  // Niveau de détail bas : moins d'étages et de segments (~40 % des triangles).
  const tiers = lite ? Math.max(2, Math.floor(spec.tiers * 0.66)) : spec.tiers;
  const segments = lite ? 6 : spec.segments;
  const span = height * 0.84;
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers;
    const yBase = height * 0.11 + span * Math.pow(f, 0.92);
    const tierH = (span / tiers) * 1.58;
    const yApex = Math.min(height * 1.02, yBase + tierH);
    const r = radius * (1 - 0.83 * Math.pow(f, 0.88)) + 0.06;

    // Rayons et retombées par sommet (identiques pour les triangles adjacents).
    const tipR: number[] = [];
    const tipY: number[] = [];
    const snowR: number[] = [];
    const snowY: number[] = [];
    for (let j = 0; j < segments; j++) {
      tipR.push(r * (0.86 + 0.2 * rand3(j, i, seed)));
      tipY.push(yBase - tierH * (0.035 + 0.095 * rand3(j + 19, i, seed)));
      snowR.push(r * spec.snowScale * (0.9 + 0.12 * rand3(j + 5, i + 3, seed)));
      snowY.push(yBase + tierH * (0.27 + 0.07 * rand3(j + 31, i + 7, seed)));
    }

    const apex: Vec3 = [0, yApex, 0];
    const snowApex: Vec3 = [0, Math.min(height * 1.035, yApex + tierH * 0.07), 0];
    const cApex = cC.clone().lerp(cB, f * 0.35);

    for (let j = 0; j < segments; j++) {
      const j1 = (j + 1) % segments;
      const a0 = (j / segments) * Math.PI * 2;
      const a1 = (j1 / segments) * Math.PI * 2;

      const p0: Vec3 = [Math.cos(a0) * tipR[j], tipY[j], Math.sin(a0) * tipR[j]];
      const p1: Vec3 = [Math.cos(a1) * tipR[j1], tipY[j1], Math.sin(a1) * tipR[j1]];
      const f0 = clamp01(0.16 + f * 0.62 + 0.22 * (tipR[j] / r - 0.86) / 0.2);
      const f1 = clamp01(0.16 + f * 0.62 + 0.22 * (tipR[j1] / r - 0.86) / 0.2);
      const c0 = cA.clone().lerp(cB, f0);
      const c1 = cA.clone().lerp(cB, f1);

      // Branches (normales vers le haut et l'extérieur).
      push(apex, cApex);
      push(p1, c1);
      push(p0, c0);

      // Calotte de neige posée sur l'étage.
      const q0: Vec3 = [Math.cos(a0) * snowR[j], snowY[j], Math.sin(a0) * snowR[j]];
      const q1: Vec3 = [Math.cos(a1) * snowR[j1], snowY[j1], Math.sin(a1) * snowR[j1]];
      push(snowApex, sB);
      push(q1, sA);
      push(q0, sA);
    }
  }

  // Flèche sommitale.
  const topY = height * 1.015;
  const tipBaseY = height * 0.955;
  const apexSnow: Vec3 = [0, topY + height * 0.03, 0];
  for (let j = 0; j < segments; j++) {
    const j1 = (j + 1) % segments;
    const a0 = (j / segments) * Math.PI * 2;
    const a1 = (j1 / segments) * Math.PI * 2;
    const rr = radius * 0.11;
    push(apexSnow, sB);
    push([Math.cos(a1) * rr, tipBaseY, Math.sin(a1) * rr], sA);
    push([Math.cos(a0) * rr, tipBaseY, Math.sin(a0) * rr], sA);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

interface RockSpec {
  seed: number;
  detail: number;
  stretchY: number;
  snowLine: number;
  snowScale: number;
}

/** Rocher sculpté : icosaèdre déformé, faces planes, neige sur les sommets. */
function createRockGeometry(spec: RockSpec): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, spec.detail);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const count = pos.count;

  for (let i = 0; i < count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const len = Math.hypot(px, py, pz) || 1;
    const nx = px / len;
    const ny = py / len;
    const nz = pz / len;
    const n1 = Math.sin(nx * 3.1 + spec.seed) * Math.sin(ny * 2.7 + spec.seed * 1.7) * Math.cos(nz * 3.4 - spec.seed);
    const n2 = valueNoise(nx * 2.3 + spec.seed * 5.0, nz * 2.3 + ny * 1.7 - spec.seed, 17);
    const n3 = valueNoise(nx * 5.1 - spec.seed, nz * 4.3 + ny * 3.1 + spec.seed, 29);
    const r = 0.82 + n1 * 0.2 + n2 * 0.16 + n3 * 0.06;
    pos.setXYZ(i, nx * r * 1.06, ny * r * spec.stretchY + 0.06, nz * r * 1.08);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const normals = geometry.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(count * 3);
  const rockDark = new THREE.Color('#2f3744');
  const rockMid = new THREE.Color('#596270');
  const rockWarm = new THREE.Color('#6f6a63');
  const snow = new THREE.Color('#e9f1fa');
  const snowShade = new THREE.Color('#c9d9ee');
  const c = new THREE.Color();
  const cSnow = new THREE.Color();

  for (let i = 0; i < count; i += 3) {
    const fny = (normals.getY(i) + normals.getY(i + 1) + normals.getY(i + 2)) / 3;
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const noise = valueNoise(cx * 2.1 + spec.seed, cz * 2.1 + cy * 1.4, 7);
    const snowAmt = smoothstep(spec.snowLine - 0.12, spec.snowLine + 0.22, fny + noise * 0.2 + (cy - 0.1) * 0.15);
    c.copy(rockDark).lerp(rockMid, clamp01(0.4 + noise * 0.6 + fny * 0.25));
    if (noise > 0.25) c.lerp(rockWarm, (noise - 0.25) * 0.5);
    cSnow.copy(snowShade).lerp(snow, smoothstep(-0.15, 0.3, cy + noise * 0.2));
    c.lerp(cSnow, snowAmt);
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = c.r;
      colors[(i + k) * 3 + 1] = c.g;
      colors[(i + k) * 3 + 2] = c.b;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

interface AvoidZone {
  x: number;
  z: number;
  r: number;
}

export interface VegetationResult {
  group: THREE.Group;
  colliders: Collider[];
  treeCount: number;
  rockCount: number;
  /** Ajuste les niveaux de détail (arbres proches/loin, rochers) selon la caméra. */
  updateLod(cameraPos: THREE.Vector3, force?: boolean): void;
}

/**
 * Plante les sapins et disperse les rochers autour de la combe.
 * Les arbres restent hors de la piste damée et des zones du domaine.
 */
export function createVegetation(layout: ResortLayout, lowPower: boolean, extraAvoid?: (x: number, z: number) => boolean): VegetationResult {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const colliders: Collider[] = [];
  const rng = makeRng(WORLD.seed + 4177);

  const avoid: AvoidZone[] = [
    { x: layout.chalet.x, z: layout.chalet.z, r: 13 },
    { x: layout.stationTop.x, z: layout.stationTop.z, r: 16 },
    { x: layout.stationBottom.x, z: layout.stationBottom.z, r: 16 },
    { x: layout.signStart.x, z: layout.signStart.z, r: 4.5 },
    { x: layout.signMid.x, z: layout.signMid.z, r: 4.5 },
  ];
  const isAvoided = (x: number, z: number, extra = 0): boolean => {
    for (const a of avoid) {
      const dx = x - a.x;
      const dz = z - a.z;
      if (dx * dx + dz * dz < (a.r + extra) * (a.r + extra)) return true;
    }
    return false;
  };

  const liftDist = (x: number, z: number): number =>
    pointSegmentDistance(x, z, layout.stationTop.x, layout.stationTop.z, layout.stationBottom.x, layout.stationBottom.z);

  // ── Sapins ────────────────────────────────────────────────────────────────
  const treeSpecs: TreeSpec[] = [
    {
      height: 10,
      radius: 2.3,
      tiers: 6,
      segments: 10,
      seed: 1.37,
      foliageA: '#0a2724',
      foliageB: '#194236',
      foliageC: '#2d5a46',
      snowA: '#cfdff2',
      snowB: '#ffffff',
      snowScale: 0.8,
    },
    {
      height: 11.6,
      radius: 2.75,
      tiers: 5,
      segments: 10,
      seed: 4.21,
      foliageA: '#0b2a2c',
      foliageB: '#1b4a47',
      foliageC: '#30605a',
      snowA: '#d5e4f6',
      snowB: '#ffffff',
      snowScale: 0.86,
    },
    {
      height: 6.3,
      radius: 1.82,
      tiers: 4,
      segments: 9,
      seed: 8.73,
      foliageA: '#103028',
      foliageB: '#26523d',
      foliageC: '#3f6e52',
      snowA: '#d8e5f4',
      snowB: '#ffffff',
      snowScale: 0.8,
    },
  ];
  const treeMatrices: THREE.Matrix4[][] = [[], [], []];
  const treeSpots: Array<Array<{ x: number; z: number; matrix: THREE.Matrix4 }>> = [[], [], []];
  const treeTarget = lowPower ? 520 : 820;
  let placedTrees = 0;
  let tries = 0;
  const dummy = new THREE.Object3D();

  while (placedTrees < treeTarget && tries < 70000) {
    tries++;
    let x: number;
    let z: number;
    const near = rng() < 0.6;
    z = lerp(WORLD.minZ + 12, WORLD.maxZ - 10, rng());
    if (near) {
      const side = rng() < 0.5 ? -1 : 1;
      const offset = WORLD.trailHalfWidth + 3.5 + Math.pow(rng(), 1.6) * 115;
      x = trailCenterX(z) + side * offset;
    } else {
      x = lerp(WORLD.minX + 35, WORLD.maxX - 35, rng());
    }
    if (x < WORLD.minX + 25 || x > WORLD.maxX - 25 || z < WORLD.minZ + 10 || z > WORLD.maxZ - 10) continue;

    const dTrail = trailDistance(x, z);
    if (dTrail < 3.6 + rng() * 1.8) continue;
    if (isAvoided(x, z, 1.5)) continue;
    if (liftDist(x, z) < 6.5) continue;
    if (extraAvoid && extraAvoid(x, z)) continue;

    // Clairières et bosquets.
    const density = fbm(x * 0.0082 + 1.7, z * 0.0082 - 4.2, 3, 133);
    if (dTrail > 34 && density < -0.1 && rng() < 0.58) continue;

    const h = heightAt(x, z);
    const treeLine = WORLD.startY + 235;
    if (h > treeLine) continue;
    const sample = sampleTerrain(x, z, 1.3);
    if (sample.ny < 0.74) continue;

    const roll = rng();
    const variant = roll < 0.46 ? 0 : roll < 0.8 ? 1 : 2;
    const sc = variant === 2 ? 0.72 + rng() * 0.46 : 0.78 + rng() * 0.52;
    const rot = rng() * Math.PI * 2;
    const sxz = sc * (0.9 + rng() * 0.18);
    dummy.position.set(x, h - 0.2 * sc, z);
    dummy.rotation.set(0, rot, 0);
    dummy.scale.set(sxz, sc * (0.94 + rng() * 0.12), sxz);
    dummy.updateMatrix();
    const treeMatrix = dummy.matrix.clone();
    treeMatrices[variant].push(treeMatrix);
    treeSpots[variant].push({ x, z, matrix: treeMatrix });
    colliders.push({ x, z, r: 0.42 * sc + 0.12, kind: 'tree' });
    placedTrees++;
  }

  const treeGeometries = treeSpecs.map((s) => createFirGeometry(s, false));
  const treeGeometriesLite = treeSpecs.map((s) => createFirGeometry(s, true));
  const treeMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.35,
  });

  const nearTrees: THREE.InstancedMesh[] = [];
  const farTrees: THREE.InstancedMesh[] = [];
  for (let v = 0; v < treeSpecs.length; v++) {
    const matrices = treeMatrices[v];
    const capacity = Math.max(1, matrices.length);
    // État initial : tous les arbres en haute qualité (updateLod affine ensuite).
    const near = new THREE.InstancedMesh(treeGeometries[v], treeMaterial, capacity);
    near.name = `sapins-${v}-proches`;
    near.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < matrices.length; i++) near.setMatrixAt(i, matrices[i]);
    near.count = matrices.length;
    near.instanceMatrix.needsUpdate = true;
    near.castShadow = true;
    near.receiveShadow = true;
    near.frustumCulled = true;
    near.computeBoundingSphere();
    group.add(near);
    nearTrees.push(near);

    const far = new THREE.InstancedMesh(treeGeometriesLite[v], treeMaterial, capacity);
    far.name = `sapins-${v}-loin`;
    far.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    far.count = 0;
    far.castShadow = false;
    far.receiveShadow = true;
    far.frustumCulled = true;
    far.visible = false;
    group.add(far);
    farTrees.push(far);
  }

  // ── Rochers ───────────────────────────────────────────────────────────────
  const rockSpecs: RockSpec[] = [
    { seed: 1.7, detail: 1, stretchY: 0.8, snowLine: 0.44, snowScale: 1 },
    { seed: 4.3, detail: 1, stretchY: 0.66, snowLine: 0.36, snowScale: 1 },
    { seed: 9.1, detail: 2, stretchY: 0.86, snowLine: 0.5, snowScale: 1 },
  ];
  const rockGeometries = rockSpecs.map(createRockGeometry);
  const rockMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    flatShading: true,
    envMapIntensity: 0.28,
  });
  const rockMatrices: THREE.Matrix4[][] = [[], [], []];
  const rockSpots: Array<Array<{ x: number; z: number; matrix: THREE.Matrix4 }>> = [[], [], []];
  const rockTarget = lowPower ? 92 : 152;
  let placedRocks = 0;
  tries = 0;
  while (placedRocks < rockTarget && tries < 26000) {
    tries++;
    let x: number;
    let z: number;
    const near = rng() < 0.46;
    z = lerp(WORLD.minZ + 20, WORLD.maxZ - 15, rng());
    if (near) {
      const side = rng() < 0.5 ? -1 : 1;
      const offset = WORLD.trailHalfWidth + 1.2 + Math.pow(rng(), 1.5) * 32;
      x = trailCenterX(z) + side * offset;
    } else {
      x = lerp(WORLD.minX + 40, WORLD.maxX - 40, rng());
    }
    if (x < WORLD.minX + 20 || x > WORLD.maxX - 20) continue;
    const dTrail = trailDistance(x, z);
    if (dTrail < 1.1) continue;
    if (isAvoided(x, z, 2.5)) continue;
    if (liftDist(x, z) < 5) continue;
    if (extraAvoid && extraAvoid(x, z)) continue;
    if (heightAt(x, z) > WORLD.startY + 290) continue;

    const big = rng() < 0.17;
    const sc = big ? 2.4 + rng() * 1.9 : 0.62 + rng() * 1.35;
    const variant = rng() < 0.42 ? 0 : rng() < 0.74 ? 1 : 2;
    const sx = sc * (0.85 + rng() * 0.32);
    const sy = sc * (0.66 + rng() * 0.34);
    const sz = sc * (0.85 + rng() * 0.34);
    const h = heightAt(x, z);
    dummy.position.set(x, h - 0.24 * sc, z);
    dummy.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    const rockMatrix = dummy.matrix.clone();
    rockMatrices[variant].push(rockMatrix);
    rockSpots[variant].push({ x, z, matrix: rockMatrix });
    colliders.push({ x, z, r: 0.78 * Math.max(sx, sz), kind: 'rock' });
    placedRocks++;
  }

  const rockMeshes: THREE.InstancedMesh[] = [];
  for (let v = 0; v < rockSpecs.length; v++) {
    const matrices = rockMatrices[v];
    const mesh = new THREE.InstancedMesh(rockGeometries[v], rockMaterial, Math.max(1, matrices.length));
    mesh.name = `rochers-${v}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
    mesh.count = matrices.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    rockMeshes.push(mesh);
  }

  // ── Niveaux de détail (distance caméra) ────────────────────────────────────
  const nearDist = lowPower ? 75 : 110;
  const nearDist2 = nearDist * nearDist;
  const treeMax = lowPower ? 300 : 430;
  const treeMax2 = treeMax * treeMax;
  const rockMax = lowPower ? 260 : 360;
  const rockMax2 = rockMax * rockMax;
  const lastLodPos = new THREE.Vector3(Number.POSITIVE_INFINITY, 0, 0);

  const updateLod = (cameraPos: THREE.Vector3, force = false): void => {
    if (!force && cameraPos.distanceToSquared(lastLodPos) < 100) return;
    lastLodPos.copy(cameraPos);
    // Arbres : proches en haute qualité, lointains en géométrie allégée, très loin masqués.
    for (let v = 0; v < treeSpots.length; v++) {
      const spots = treeSpots[v];
      const near = nearTrees[v];
      const far = farTrees[v];
      let nNear = 0;
      let nFar = 0;
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        const dx = s.x - cameraPos.x;
        const dz = s.z - cameraPos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 <= nearDist2) near.setMatrixAt(nNear++, s.matrix);
        else if (d2 <= treeMax2) far.setMatrixAt(nFar++, s.matrix);
      }
      near.count = nNear;
      far.count = nFar;
      near.instanceMatrix.needsUpdate = true;
      far.instanceMatrix.needsUpdate = true;
      near.visible = nNear > 0;
      far.visible = nFar > 0;
      near.castShadow = true;
      far.castShadow = false;
      if (nNear > 0) near.computeBoundingSphere();
      if (nFar > 0) far.computeBoundingSphere();
    }
    // Rochers : masqués au-delà de la distance de visibilité.
    for (let v = 0; v < rockSpots.length; v++) {
      const spots = rockSpots[v];
      const mesh = rockMeshes[v];
      let count = 0;
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        const dx = s.x - cameraPos.x;
        const dz = s.z - cameraPos.z;
        if (dx * dx + dz * dz <= rockMax2) mesh.setMatrixAt(count++, s.matrix);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = count > 0;
      if (count > 0) mesh.computeBoundingSphere();
    }
  };

  return { group, colliders, treeCount: placedTrees, rockCount: placedRocks, updateLod };
}
