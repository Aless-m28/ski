/** Relief jouable (piste damée + hors-piste sculpté) et chaînes de montagnes lointaines. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAKE, snowparkBlendAt, snowparkHeightAt } from '../game/activities';
import {
  WORLD,
  clamp,
  fbm,
  heightAt,
  lerp,
  ridged,
  smoothstep,
  valueNoise,
} from '../game/terrain';

export interface TerrainRender {
  mesh: THREE.Group;
  material: THREE.MeshStandardMaterial;
  update(time: number, cameraPos?: THREE.Vector3): void;
  dispose(): void;
}

/** Hauteur du relief rendu : le bassin du lac est creusé sous la glace (la physique du lac utilise iceHeightAt). */
function renderHeightAt(x: number, z: number): number {
  let h = heightAt(x, z);
  const d = Math.hypot(x - LAKE.cx, z - LAKE.cz);
  const dip = 1 - smoothstep(LAKE.radius - 1.0, LAKE.radius + 4.0, d);
  h -= dip * 2.4;
  const pb = snowparkBlendAt(x, z);
  if (pb > 0) h += (snowparkHeightAt(x, z) - 0.95 - h) * pb;
  return h;
}

/**
 * Construit le maillage du massif jouable. La couleur et la piste sont calculées
 * dans le shader (ruban damé net, cordure, roche, scintillements) à partir de la
 * position monde : la piste reste ainsi lisible quelle que soit la résolution.
 */
export function createPlayableTerrain(bumpTexture: THREE.DataTexture, lowPower: boolean): TerrainRender {
  const segX = lowPower ? 148 : 208;
  const segZ = lowPower ? 208 : 296;
  const GRID = 2;

  // Construit un morceau de relief (positions monde, UV en mètres / 9, roche par sommet).
  const buildChunk = (x0: number, x1: number, z0: number, z1: number, nx: number, nz: number): THREE.BufferGeometry => {
    const cols = nx + 1;
    const rows = nz + 1;
    const count = cols * rows;
    const positions = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const indices = new Uint32Array(nx * nz * 6);
    let p = 0;
    for (let iz = 0; iz < rows; iz++) {
      const z = z0 + ((z1 - z0) * iz) / nz;
      for (let ix = 0; ix < cols; ix++) {
        const x = x0 + ((x1 - x0) * ix) / nx;
        const i = iz * cols + ix;
        positions[i * 3] = x;
        positions[i * 3 + 1] = renderHeightAt(x, z);
        positions[i * 3 + 2] = z;
        uvs[i * 2] = x / 9;
        uvs[i * 2 + 1] = z / 9;
      }
    }
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * cols + ix;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        // Triangles orientés vers le haut (+Y).
        indices[p++] = a;
        indices[p++] = c;
        indices[p++] = b;
        indices[p++] = b;
        indices[p++] = c;
        indices[p++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    const normals = geo.attributes.normal as THREE.BufferAttribute;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const rockAttr = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const ny = normals.getY(i);
      const n = fbm(x * 0.021 + 5.3, z * 0.021 - 2.1, 2, 71);
      const low = 0.69 + n * 0.055;
      rockAttr[i] = 1 - smoothstep(low, low + 0.11, ny);
    }
    geo.setAttribute('aRock', new THREE.BufferAttribute(rockAttr, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  };

  // Grille 2×2 : chaque morceau possède un maillage haute et un maillage basse résolution.
  const cellsXHigh = Math.max(1, Math.round(segX / GRID));
  const cellsZHigh = Math.max(1, Math.round(segZ / GRID));
  const cellsXLow = Math.max(1, Math.round(cellsXHigh / 3));
  const cellsZLow = Math.max(1, Math.round(cellsZHigh / 3));
  interface TerrainChunk {
    x0: number;
    x1: number;
    z0: number;
    z1: number;
    highGeo: THREE.BufferGeometry;
    lowGeo: THREE.BufferGeometry;
    high: THREE.Mesh;
    low: THREE.Mesh;
  }
  const chunkParts: Array<{ x0: number; x1: number; z0: number; z1: number; highGeo: THREE.BufferGeometry; lowGeo: THREE.BufferGeometry }> = [];
  for (let cz = 0; cz < GRID; cz++) {
    for (let cx = 0; cx < GRID; cx++) {
      const x0 = lerp(WORLD.minX, WORLD.maxX, cx / GRID);
      const x1 = lerp(WORLD.minX, WORLD.maxX, (cx + 1) / GRID);
      const z0 = lerp(WORLD.minZ, WORLD.maxZ, cz / GRID);
      const z1 = lerp(WORLD.minZ, WORLD.maxZ, (cz + 1) / GRID);
      chunkParts.push({
        x0,
        x1,
        z0,
        z1,
        highGeo: buildChunk(x0, x1, z0, z1, cellsXHigh, cellsZHigh),
        lowGeo: buildChunk(x0, x1, z0, z1, cellsXLow, cellsZLow),
      });
    }
  }

  const uTime = { value: 0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0,
    bumpMap: lowPower ? null : bumpTexture,
    bumpScale: 0.85,
    envMapIntensity: lowPower ? 0.08 : 0.32,
  });

  material.customProgramCacheKey = () => (lowPower ? 'valmont-terrain-low-v2' : 'valmont-terrain-v2');
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute float aRock;
        varying vec3 vWorldPos;
        varying float vRock;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRock = aRock;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${lowPower ? '#define VALMONT_LOW 1' : ''}
        uniform float uTime;
        varying vec3 vWorldPos;
        varying float vRock;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
                     mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        float fbmT(vec2 p) {
        #ifdef VALMONT_LOW
          // Version allégée : deux octaves suffisent pour la neige et la roche.
          return (0.5 * vnoise2(p) + 0.25 * vnoise2(p * 2.04 + vec2(7.1, 3.3))) / 0.75;
        #else
          float s = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) {
            s += a * vnoise2(p);
            p = p * 2.04 + vec2(7.1, 3.3);
            a *= 0.5;
          }
          return s / 0.875;
        #endif
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float nLow = fbmT(vWorldPos.xz * 0.055 + vec2(3.1, 7.7));
        float nMid = fbmT(vWorldPos.xz * 0.24 + vec2(11.0, 2.0));
        float nFine = vnoise2(vWorldPos.xz * 1.45);
        float rockFactor = smoothstep(0.34, 0.68, vRock + (nMid - 0.5) * 0.26);

        // Neige : bleutée dans les creux, chaude sur les bosses.
        vec3 snowCol = mix(vec3(0.68, 0.79, 0.94), vec3(0.90, 0.93, 0.98), clamp(nLow * 0.6 + nMid * 0.4, 0.0, 1.0));
        snowCol *= 0.94 + 0.085 * nMid + 0.025 * nFine;
        snowCol += 0.028 * vec3(0.8, 0.9, 1.0) * sin(vWorldPos.z * 0.085 + nLow * 5.0 + vWorldPos.x * 0.02);
        snowCol = mix(snowCol, snowCol * vec3(1.03, 1.0, 0.95), smoothstep(0.56, 0.84, nMid) * 0.55);

        // Roche alpine : ardoise sombre, strates, poudreuse accrochée.
        float strata = sin(vWorldPos.y * 0.72 + nLow * 8.0 + vWorldPos.x * 0.055);
        vec3 rockCol = mix(vec3(0.05, 0.066, 0.092), vec3(0.19, 0.215, 0.255), clamp(nMid * 0.6 + strata * 0.22 + 0.28, 0.0, 1.0));
        rockCol *= 0.78 + 0.42 * nFine;
        float dust = smoothstep(0.58, 0.84, nMid + (1.0 - vRock) * 0.25);
        rockCol = mix(rockCol, snowCol * 0.9, dust * 0.24);
        vec3 col = mix(snowCol, rockCol, rockFactor);

        // Piste damée : ruban bleuté, cordure fine, lisières nettes.
        float s = vWorldPos.z - (${WORLD.startZ.toFixed(1)});
        float cx = 45.0 * sin(s * 0.0041) + 14.0 * (sin(s * 0.0088 + 0.2) - sin(0.2)) + 9.0 * (sin(s * 0.0021 + 0.6) - sin(0.6));
        float edgeNoise = (nMid - 0.5) * 2.6 + (nFine - 0.5) * 0.8;
        float dTrail = abs(vWorldPos.x - cx) - (${WORLD.trailHalfWidth.toFixed(1)} + edgeNoise * 0.7);
        float trail = 1.0 - smoothstep(-1.4, 2.4, dTrail);
        trail *= smoothstep(${(WORLD.startZ - 98).toFixed(1)}, ${(WORLD.startZ - 58).toFixed(1)}, vWorldPos.z);
        trail *= 1.0 - smoothstep(${(WORLD.finishZ + 48).toFixed(1)}, ${(WORLD.finishZ + 118).toFixed(1)}, vWorldPos.z);
        trail *= 1.0 - rockFactor;

        float across = vWorldPos.x - cx;
        float cord = sin(across * 4.85 + sin(vWorldPos.z * 0.06) * 1.5 + nMid * 1.3);
        float cordSoft = 0.5 + 0.5 * cord;
        vec3 groomed = vec3(0.78, 0.86, 0.985) * (0.952 + 0.04 * cordSoft);
        groomed += vec3(0.018, 0.018, 0.01) * (nLow - 0.5);
        float lip = smoothstep(-3.4, -0.5, dTrail) * (1.0 - smoothstep(-0.2, 1.7, dTrail));
        groomed *= 1.0 - 0.09 * lip;
        // Quelques traces de damage plus appuyées.
        float pass = smoothstep(-10.0, -2.0, dTrail) * (1.0 - smoothstep(-2.0, 8.0, dTrail));
        groomed += vec3(0.03, 0.035, 0.04) * pass * (0.6 + 0.4 * nLow);
        col = mix(col, groomed, trail);

        // Scintillements de la neige fraîche (désactivés en qualité basse).
        #ifdef VALMONT_LOW
          float sparkleMask = 0.0;
        #else
          vec2 cellP = floor(vWorldPos.xz * 9.0);
          float spHash = hash21(cellP);
          float sp = step(0.979, spHash) * (0.5 + 0.5 * sin(uTime * 2.1 + spHash * 63.0));
          float sparkleMask = sp * (1.0 - rockFactor) * (1.0 - trail * 0.78);
        #endif

        diffuseColor.rgb = col;
        diffuseColor.a = 1.0;
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(0.92, 0.75, smoothstep(0.2, 0.85, nMid)), 0.57, trail * (1.0 - rockFactor));
        roughnessFactor = mix(roughnessFactor, 0.86, rockFactor);
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(0.16, 0.19, 0.25) * sparkleMask;
        `,
      );
  };

  const group = new THREE.Group();
  group.name = 'terrain-jouable';
  const chunks: TerrainChunk[] = [];
  const makeMesh = (geo: THREE.BufferGeometry, name: string): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.frustumCulled = true;
    group.add(mesh);
    return mesh;
  };
  for (let i = 0; i < chunkParts.length; i++) {
    const part = chunkParts[i];
    const high = makeMesh(part.highGeo, `terrain-${i}-high`);
    const low = makeMesh(part.lowGeo, `terrain-${i}-low`);
    // Première image valide : tous les morceaux en haute résolution tant que
    // updateLod n'a pas choisi (l'appelant fournit normalement la caméra).
    low.visible = false;
    chunks.push({ ...part, high, low });
  }

  const highDist = lowPower ? 130 : 170;
  const lastLodPos = new THREE.Vector3();
  let lodReady = false;
  const update = (time: number, cameraPos?: THREE.Vector3): void => {
    uTime.value = time;
    if (!cameraPos) return;
    if (lodReady && cameraPos.distanceToSquared(lastLodPos) < 64) return;
    lodReady = true;
    lastLodPos.copy(cameraPos);
    for (const ch of chunks) {
      // Distance à la boîte du morceau : 0 quand la caméra est dedans.
      const dx = Math.max(ch.x0 - cameraPos.x, 0, cameraPos.x - ch.x1);
      const dz = Math.max(ch.z0 - cameraPos.z, 0, cameraPos.z - ch.z1);
      const useHigh = dx * dx + dz * dz < highDist * highDist;
      ch.high.visible = useHigh;
      ch.low.visible = !useHigh;
    }
  };

  const dispose = (): void => {
    for (const ch of chunks) {
      ch.highGeo.dispose();
      ch.lowGeo.dispose();
    }
    material.dispose();
  };

  return {
    mesh: group,
    material,
    update,
    dispose,
  };
}

// ── Chaînes de montagnes lointaines ────────────────────────────────────────

interface RangePeak {
  x: number;
  z: number;
  r: number;
  h: number;
}

interface RangeSpec {
  name: string;
  width: number;
  depth: number;
  centerZ: number;
  baseY: number;
  segX: number;
  segZ: number;
  peaks: RangePeak[];
  seed: number;
  snowA: string;
  snowB: string;
  rock: string;
  forest: string;
}

const RANGES: RangeSpec[] = [
  {
    name: 'Dent de Valmont — chaîne principale',
    width: 7600,
    depth: 2850,
    centerZ: 2650,
    baseY: 70,
    segX: 228,
    segZ: 54,
    seed: 3.7,
    snowA: '#e4edf9',
    snowB: '#f4f7fc',
    rock: '#3c485b',
    forest: '#223a4f',
    peaks: [
      { x: 260, z: 2620, r: 1080, h: 1230 },
      { x: -690, z: 2700, r: 810, h: 820 },
      { x: 1130, z: 2780, r: 890, h: 950 },
      { x: -1660, z: 2950, r: 970, h: 760 },
      { x: 1950, z: 3000, r: 980, h: 800 },
      { x: -2600, z: 3100, r: 900, h: 600 },
      { x: 2860, z: 3120, r: 900, h: 640 },
      { x: -3380, z: 3180, r: 820, h: 470 },
      { x: 3600, z: 3180, r: 820, h: 500 },
    ],
  },
  {
    name: 'Hauts sommets — arrière-plan',
    width: 10800,
    depth: 2500,
    centerZ: 4750,
    baseY: 40,
    segX: 150,
    segZ: 30,
    seed: 9.4,
    snowA: '#dbe7f7',
    snowB: '#edf3fb',
    rock: '#4b5b73',
    forest: '#2d465f',
    peaks: [
      { x: -3900, z: 4800, r: 1450, h: 1120 },
      { x: -2450, z: 4900, r: 1550, h: 1400 },
      { x: -1050, z: 4780, r: 1400, h: 1620 },
      { x: 780, z: 5000, r: 1500, h: 1760 },
      { x: 2450, z: 4920, r: 1450, h: 1460 },
      { x: 3950, z: 4820, r: 1500, h: 1220 },
    ],
  },
];

function buildRange(spec: RangeSpec): THREE.Mesh {
  const { width, depth, centerZ, baseY, segX, segZ, seed } = spec;
  const cols = segX + 1;
  const rows = segZ + 1;
  const positions = new Float32Array(cols * rows * 3);
  let maxH = 0;

  const heightOf = (x: number, z: number): number => {
    let h = 0;
    for (const p of spec.peaks) {
      const dx = (x - p.x) / p.r;
      const dz = (z - p.z) / (p.r * 0.82);
      const rr = Math.sqrt(dx * dx + dz * dz);
      if (rr >= 1) continue;
      const f = 1 - rr;
      const crag = 0.8 + 0.36 * ridged(x * 0.0046 + seed * 3.1, z * 0.0046 - seed, 3, 71);
      const jag = 0.07 * Math.abs(valueNoise(x * 0.016 + seed, z * 0.016 - seed, 13));
      h += p.h * Math.pow(f, 1.62) * (crag + jag * f * 4.0);
    }
    // Modelé secondaire : éperons et ravines.
    if (h > 0.01) {
      const env = Math.min(1, h / 180);
      h += (ridged(x * 0.013 + 2.0, z * 0.013 + 7.0, 3, 91) - 0.42) * 85 * env;
      h += fbm(x * 0.03, z * 0.03, 2, 37) * 14 * env;
    }
    return Math.max(0, h);
  };

  for (let iz = 0; iz < rows; iz++) {
    const z = centerZ - depth / 2 + (depth * iz) / segZ;
    for (let ix = 0; ix < cols; ix++) {
      const x = -width / 2 + (width * ix) / segX;
      const h = heightOf(x, z);
      if (h > maxH) maxH = h;
      const idx = (iz * cols + ix) * 3;
      positions[idx] = x;
      positions[idx + 1] = baseY + h;
      positions[idx + 2] = z;
    }
  }

  const indices = new Uint32Array(segX * segZ * 6);
  let ptr = 0;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal as THREE.BufferAttribute;

  const colors = new Float32Array(cols * rows * 3);
  const snowA = new THREE.Color(spec.snowA);
  const snowB = new THREE.Color(spec.snowB);
  const rock = new THREE.Color(spec.rock);
  const forest = new THREE.Color(spec.forest);
  const c = new THREE.Color();

  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const vi = iz * cols + ix;
      const x = positions[vi * 3];
      const y = positions[vi * 3 + 1];
      const z = positions[vi * 3 + 2];
      const ny = normals.getY(vi);
      const localH = y - baseY;
      const n = fbm(x * 0.012 + 8.1, z * 0.012 - 3.2, 2, 47);
      const low = 0.5 + n * 0.1;
      const rockFactor = 1 - smoothstep(low, low + 0.16, ny);
      // Roche exposée aussi sur les arêtes hautes et dans les strates.
      const strata = Math.abs(Math.sin(localH * 0.032 + n * 5.0 + x * 0.004));
      const streak = smoothstep(0.7, 0.94, strata) * smoothstep(0.25, 0.7, 1 - ny) * 0.55;
      const rk = clamp(rockFactor * 0.9 + streak, 0, 1);

      c.copy(snowA).lerp(snowB, clamp(localH / Math.max(1, maxH) + n * 0.12, 0, 1));
      c.lerp(rock, rk);
      // Versants bas : forêt alpine sombre et brumeuse.
      const lowFactor = (1 - smoothstep(0.08, 0.36, localH / Math.max(1, maxH))) * (1 - rk * 0.65);
      c.lerp(forest, lowFactor * 0.7);

      colors[vi * 3] = c.r;
      colors[vi * 3 + 1] = c.g;
      colors[vi * 3 + 2] = c.b;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.93,
    metalness: 0,
    envMapIntensity: 0.22,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = spec.name;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  return mesh;
}

export function createDistantRanges(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'chaines-lointaines';
  const parts = RANGES.map(buildRange);
  const merged = mergeGeometries(
    parts.map((p) => p.geometry),
    false,
  );
  if (merged) {
    merged.computeBoundingSphere();
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0,
      envMapIntensity: 0.22,
    });
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = 'chaines-lointaines';
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    group.add(mesh);
    for (const p of parts) {
      p.geometry.dispose();
      (p.material as THREE.Material).dispose();
    }
  } else {
    for (const p of parts) group.add(p);
  }
  return group;
}

/** Utilitaire de terrain pour les tests visuels / le placement : normales lissées. */
export function terrainRoughnessFactor(ny: number, x: number, z: number): number {
  const low = 0.69 + fbm(x * 0.021 + 5.3, z * 0.021 - 2.1, 2, 71) * 0.055;
  return 1 - smoothstep(low, low + 0.11, ny);
}

/** Interpolation bornée utilisée par les nuages de poudreuse / caméra. */
export function clampLerp(a: number, b: number, t: number): number {
  return lerp(a, b, clamp(t, 0, 1));
}
