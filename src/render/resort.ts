/** Domaine vivant : portiques, balises, refuge, panneaux, drapeaux et téléphérique. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { WORLD, clamp, heightAt, lerp, smoothstep, trailBaseY, trailCenterX, trailYaw } from '../game/terrain';
import type { Collider } from '../game/colliders';
import type { ResortLayout, XZ } from '../game/layout';
import { makeCanvasTexture, roundRectPath } from './textures';
import { mergeRigidGroup } from './optimize';

const FONT_DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
const FONT_UI = '"Manrope", "Segoe UI", sans-serif';

export interface ResortResult {
  group: THREE.Group;
  colliders: Collider[];
  update(time: number): void;
}

interface FlagWave {
  geometry: THREE.BufferGeometry;
  base: Float32Array;
  phase: number;
}

interface SmokePuff {
  mesh: THREE.Mesh;
  origin: THREE.Vector3;
  material: THREE.MeshBasicMaterial;
}

interface CabinRig {
  curve: THREE.CatmullRomCurve3;
  offset: number;
  direction: 1 | -1;
  speed: number;
  yaw: number;
}

const mats = {
  steelDark: new THREE.MeshStandardMaterial({ color: '#1d2937', roughness: 0.46, metalness: 0.62 }),
  steelLight: new THREE.MeshStandardMaterial({ color: '#cfd8e4', roughness: 0.34, metalness: 0.72 }),
  concrete: new THREE.MeshStandardMaterial({ color: '#8a8f96', roughness: 0.92, metalness: 0 }),
  orange: new THREE.MeshStandardMaterial({ color: '#ff6426', roughness: 0.5, metalness: 0.08 }),
  orangeSoft: new THREE.MeshStandardMaterial({ color: '#ff7e44', roughness: 0.76, metalness: 0.02 }),
  navy: new THREE.MeshStandardMaterial({ color: '#0b1d30', roughness: 0.62, metalness: 0.12 }),
  wood: new THREE.MeshStandardMaterial({ color: '#6d452d', roughness: 0.82, metalness: 0 }),
  woodDark: new THREE.MeshStandardMaterial({ color: '#3a2518', roughness: 0.86, metalness: 0 }),
  woodLight: new THREE.MeshStandardMaterial({ color: '#a1734c', roughness: 0.8, metalness: 0 }),
  snow: new THREE.MeshStandardMaterial({ color: '#f3f8ff', roughness: 0.88, metalness: 0 }),
  roof: new THREE.MeshStandardMaterial({ color: '#202a36', roughness: 0.6, metalness: 0.2 }),
  glass: new THREE.MeshStandardMaterial({ color: '#0e2438', roughness: 0.14, metalness: 0.6, envMapIntensity: 1.25 }),
  warmGlass: new THREE.MeshStandardMaterial({
    color: '#ffd089',
    emissive: new THREE.Color('#ffac4a'),
    emissiveIntensity: 2.1,
    roughness: 0.35,
    metalness: 0.05,
  }),
  cabin: new THREE.MeshStandardMaterial({ color: '#ff5a2b', roughness: 0.42, metalness: 0.16, envMapIntensity: 0.85 }),
};

function rounded(w: number, h: number, d: number, r: number, mat: THREE.Material, segments = 2): THREE.Mesh {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, segments, Math.min(r, w / 2, h / 2, d / 2)), mat);
  return mesh;
}

function box(w: number, h: number, d: number, mat: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
}

function cylinder(rTop: number, rBottom: number, h: number, mat: THREE.Material, seg = 10): THREE.Mesh {
  return new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat);
}

function setShadow(obj: THREE.Object3D, cast = true, receive = true): void {
  obj.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) {
      node.castShadow = cast;
      node.receiveShadow = receive;
    }
  });
}

function canvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = 'left',
  letterSpacing = 0,
): void {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const spaced = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ('letterSpacing' in spaced) spaced.letterSpacing = `${letterSpacing}px`;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// ── Textures peintes ────────────────────────────────────────────────────────

function makeGateBannerTexture(kind: 'start' | 'finish'): THREE.CanvasTexture {
  return makeCanvasTexture(2048, 168, (ctx, w, h) => {
    const finish = kind === 'finish';
    const bg = ctx.createLinearGradient(0, 0, w, 0);
    if (finish) {
      bg.addColorStop(0, '#eef4fb');
      bg.addColorStop(1, '#d9e6f4');
    } else {
      bg.addColorStop(0, '#081a2c');
      bg.addColorStop(0.55, '#0d253e');
      bg.addColorStop(1, '#071624');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    if (finish) {
      // Damier d'arrivée aux extrémités.
      const s = 24;
      for (let side = 0; side < 2; side++) {
        for (let row = 0; row < h / s; row++) {
          for (let col = 0; col < 5; col++) {
            const x = side === 0 ? col * s : w - (col + 1) * s;
            const dark = (row + col) % 2 === 0;
            ctx.fillStyle = dark ? '#0a1a2b' : '#f7faff';
            ctx.fillRect(x, row * s, s, s);
          }
        }
      }
      ctx.fillStyle = '#ff6426';
      ctx.fillRect(158, 0, 14, h);
      ctx.fillRect(w - 172, 0, 14, h);
    } else {
      ctx.fillStyle = '#ff6426';
      ctx.fillRect(0, 0, 22, h);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(360, 30, 2, h - 60);
    }

    const mainColor = finish ? '#0a1a2b' : '#ffffff';
    const accent = finish ? '#e8501c' : '#ff7a3d';
    const sub = finish ? '#38506a' : '#a5d3ff';

    canvasText(ctx, finish ? 'ARRIVÉE' : 'DÉPART', 66, 92, `800 98px ${FONT_DISPLAY}`, accent, 'left', 1);
    canvasText(ctx, 'COMBE DU CHAMOIS', 398, 95, `800 104px ${FONT_DISPLAY}`, mainColor, 'left', 1);
    canvasText(ctx, 'DENT DE VALMONT', 1270, 59, `800 33px ${FONT_UI}`, sub, 'left', 5);
    canvasText(ctx, 'PISTE BLEUE · 390 M DE DÉNIVELÉ', 1270, 106, `700 29px ${FONT_UI}`, finish ? '#1c2c3e' : '#ffffff', 'left', 1.2);

    // Pastille piste bleue.
    roundRectPath(ctx, 1888, 36, 96, 96, 20);
    ctx.fillStyle = '#2f7cf6';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 3;
    ctx.stroke();
    canvasText(ctx, 'B', 1936, 88, `800 68px ${FONT_DISPLAY}`, '#ffffff', 'center', 0);
  });
}

function makeMarkerTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    roundRectPath(ctx, 12, 12, w - 24, h - 24, 38);
    ctx.fillStyle = '#2f7cf6';
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#f8fbff';
    ctx.stroke();
    canvasText(ctx, 'C', w / 2, 112, `800 150px ${FONT_DISPLAY}`, '#ffffff', 'center');
    canvasText(ctx, 'VALMONT', w / 2, 210, `800 27px ${FONT_UI}`, '#d7ebff', 'center', 4);
  });
}

function makeSignTexture(variant: 'trail' | 'massif'): THREE.CanvasTexture {
  return makeCanvasTexture(768, 144, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // Panneau en flèche vers la droite.
    ctx.beginPath();
    ctx.moveTo(10, 8);
    ctx.lineTo(676, 8);
    ctx.lineTo(758, 72);
    ctx.lineTo(676, 136);
    ctx.lineTo(10, 136);
    ctx.closePath();
    ctx.fillStyle = variant === 'trail' ? '#0b1e32' : '#ff6b2c';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = variant === 'trail' ? 'rgba(255,255,255,0.28)' : 'rgba(20,10,4,0.25)';
    ctx.stroke();
    if (variant === 'trail') {
      roundRectPath(ctx, 28, 28, 80, 80, 16);
      ctx.fillStyle = '#2f7cf6';
      ctx.fill();
      canvasText(ctx, 'B', 68, 72, `800 58px ${FONT_DISPLAY}`, '#fff', 'center');
      canvasText(ctx, 'COMBE DU CHAMOIS', 130, 62, `800 55px ${FONT_DISPLAY}`, '#ffffff', 'left', 1);
      canvasText(ctx, 'PISTE BLEUE · 1,3 KM', 131, 105, `800 24px ${FONT_UI}`, '#9fcfff', 'left', 2);
    } else {
      canvasText(ctx, 'DENT DE VALMONT', 38, 60, `800 56px ${FONT_DISPLAY}`, '#1c0d04', 'left', 1);
      canvasText(ctx, 'SOMMET · 2 890 M', 39, 103, `800 25px ${FONT_UI}`, '#3f1e0b', 'left', 2);
    }
  });
}

function makeStationTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(1024, 160, (ctx, w, h) => {
    roundRectPath(ctx, 0, 0, w, h, 18);
    ctx.fillStyle = '#0a1c2e';
    ctx.fill();
    ctx.fillStyle = '#ff6b2c';
    roundRectPath(ctx, 0, 0, 150, h, 18);
    ctx.fill();
    ctx.fillStyle = '#0a1c2e';
    ctx.fillRect(132, 0, 18, h);
    // Icône cabine.
    roundRectPath(ctx, 48, 38, 60, 66, 14);
    ctx.fillStyle = '#fff7f0';
    ctx.fill();
    ctx.fillStyle = '#ff6b2c';
    ctx.fillRect(58, 54, 40, 20);
    ctx.fillStyle = '#fff7f0';
    ctx.fillRect(76, 18, 4, 22);
    ctx.fillRect(62, 14, 32, 5);
    canvasText(ctx, 'VALMONT EXPRESS', 184, 70, `800 76px ${FONT_DISPLAY}`, '#ffffff', 'left', 2);
    canvasText(ctx, 'TÉLÉCABINE', 186, 124, `800 24px ${FONT_UI}`, '#9fd0ff', 'left', 5);
    canvasText(ctx, 'DENT DE VALMONT', 1000, 80, `800 28px ${FONT_UI}`, '#cfe6fc', 'right', 3);
  });
}

function makeChaletSignTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(768, 128, (ctx, w, h) => {
    roundRectPath(ctx, 4, 4, w - 8, h - 8, 16);
    ctx.fillStyle = '#102539';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.stroke();
    ctx.fillStyle = '#ff6b2c';
    ctx.fillRect(28, 30, 10, 68);
    canvasText(ctx, 'REFUGE DU CHAMOIS', 64, 58, `800 58px ${FONT_DISPLAY}`, '#fff7ec', 'left', 2);
    canvasText(ctx, 'CHALET D’ALTITUDE · DEPUIS 1964', 66, 99, `800 22px ${FONT_UI}`, '#ffcf9f', 'left', 3);
  });
}

function makeFlagTexture(variant: 'orange' | 'navy'): THREE.CanvasTexture {
  return makeCanvasTexture(256, 640, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    if (variant === 'orange') {
      g.addColorStop(0, '#ff8a4f');
      g.addColorStop(1, '#f2511a');
    } else {
      g.addColorStop(0, '#15395c');
      g.addColorStop(1, '#08192b');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Pointe de plume en bas.
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.moveTo(0, h - 120);
    ctx.lineTo(w, h - 170);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    // Logo montagne.
    ctx.fillStyle = variant === 'orange' ? '#102538' : '#ffffff';
    ctx.beginPath();
    ctx.moveTo(42, 142);
    ctx.lineTo(100, 60);
    ctx.lineTo(132, 106);
    ctx.lineTo(160, 76);
    ctx.lineTo(216, 142);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = variant === 'orange' ? '#fff3e8' : '#ff7a3d';
    ctx.beginPath();
    ctx.moveTo(100, 60);
    ctx.lineTo(118, 89);
    ctx.lineTo(100, 99);
    ctx.lineTo(87, 87);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(w / 2, 390);
    ctx.rotate(-Math.PI / 2);
    canvasText(ctx, variant === 'orange' ? 'ALPINE' : 'VALMONT', 0, 0, `800 112px ${FONT_DISPLAY}`, '#ffffff', 'center', 10);
    ctx.restore();
    canvasText(ctx, 'DENT DE VALMONT', w / 2, 592, `800 18px ${FONT_UI}`, 'rgba(255,255,255,0.82)', 'center', 2.5);
  });
}

// ── Portiques, lignes et balises ────────────────────────────────────────────

function createBannerPanel(width: number, height: number, texture: THREE.Texture): THREE.Group {
  const g = new THREE.Group();
  const casing = rounded(width + 0.26, height + 0.24, 0.14, 0.06, mats.navy, 2);
  casing.castShadow = true;
  g.add(casing);
  const geo = new THREE.PlaneGeometry(width, height);
  const mat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.58, metalness: 0, envMapIntensity: 0.4 });
  const front = new THREE.Mesh(geo, mat);
  front.position.z = 0.082;
  const back = new THREE.Mesh(geo, mat);
  back.position.z = -0.082;
  back.rotation.y = Math.PI;
  g.add(front, back);
  return g;
}

function createSnowStripe(cx: number, z: number, width: number, depth: number, color: string): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, depth, 28, 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + cx;
    const zz = pos.getZ(i) + z;
    pos.setXYZ(i, x, heightAt(x, zz) + 0.045, zz);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function createGate(gateZ: number, kind: 'start' | 'finish', bannerTex: THREE.Texture, colliders: Collider[]): THREE.Group {
  const group = new THREE.Group();
  group.name = kind === 'start' ? 'portique-depart' : 'portique-arrivee';
  const cx = trailCenterX(gateZ);
  const baseY = trailBaseY(gateZ);
  const halfSpan = 10.4;
  const beamY = baseY + 6.42;
  const bannerY = baseY + 5.4;

  const panel = createBannerPanel(19.1, 1.55, bannerTex);
  panel.position.set(cx, bannerY, gateZ);
  panel.rotation.y = Math.PI;
  group.add(panel);

  const beam = rounded(halfSpan * 2 + 2.2, 0.58, 0.62, 0.08, mats.steelDark, 2);
  beam.position.set(cx, beamY + 0.34, gateZ);
  beam.castShadow = true;
  group.add(beam);
  const beamStripe = rounded(halfSpan * 2 * 0.52, 0.14, 0.66, 0.04, mats.orange, 1);
  beamStripe.position.set(cx, beamY + 0.64, gateZ);
  group.add(beamStripe);

  for (const side of [-1, 1]) {
    const px = cx + side * halfSpan;
    const ground = heightAt(px, gateZ);
    const topY = beamY + 0.52;
    const bottomY = ground - 0.8;
    const h = topY - bottomY;
    const plinth = rounded(1.0, 0.8, 1.0, 0.1, mats.concrete, 2);
    plinth.position.set(px, ground + 0.2, gateZ);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);

    const column = rounded(0.5, h, 0.5, 0.06, mats.steelDark, 2);
    column.position.set(px, bottomY + h / 2, gateZ);
    column.castShadow = true;
    group.add(column);

    const pad = rounded(0.7, 1.65, 0.7, 0.11, mats.orange, 3);
    pad.position.set(px, ground + 1.72, gateZ);
    pad.castShadow = true;
    group.add(pad);
    const padBand = rounded(0.73, 0.16, 0.73, 0.04, mats.snow, 1);
    padBand.position.set(px, ground + 1.72, gateZ);
    group.add(padBand);

    const cap = rounded(0.68, 0.42, 0.68, 0.07, mats.orange, 2);
    cap.position.set(px, topY - 0.18, gateZ);
    cap.castShadow = true;
    group.add(cap);

    colliders.push({ x: px, z: gateZ, r: 0.8, kind: 'structure' });
  }

  // Ligne peinte sur la neige.
  group.add(createSnowStripe(cx, gateZ, halfSpan * 2, kind === 'start' ? 0.46 : 0.62, kind === 'start' ? '#ff6b2c' : '#10233a'));

  return group;
}

function createTrailMarkers(): { group: THREE.Group; colliders: Collider[] } {
  const group = new THREE.Group();
  group.name = 'balises-piste';
  const colliders: Collider[] = [];
  const positions: Array<{ x: number; y: number; z: number; yaw: number; side: number; index: number }> = [];
  const zStart = WORLD.startZ + 26;
  const zEnd = WORLD.finishZ - 14;
  const spacing = 34;
  let index = 0;
  for (let z = zStart; z <= zEnd; z += spacing) {
    const cx = trailCenterX(z);
    const yaw = trailYaw(z);
    const nx = Math.cos(yaw);
    const nz = -Math.sin(yaw);
    for (const side of [-1, 1]) {
      const lateral = side * (WORLD.trailHalfWidth - 1.8);
      const x = cx + nx * lateral;
      const zz = z + nz * lateral;
      const y = heightAt(x, zz);
      positions.push({ x, y, z: zz, yaw, side, index: index * 2 + (side > 0 ? 1 : 0) });
    }
    index++;
  }

  // Mâts orange (instanciés).
  const poleGeo = new THREE.CylinderGeometry(0.045, 0.06, 2.24, 7);
  poleGeo.translate(0, 1.12, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: '#ff6b2c', roughness: 0.52, metalness: 0.06 });
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, positions.length);
  poles.castShadow = false;
  poles.frustumCulled = false;

  // Plaques bleues (instanciées, texte partagé).
  const signGeo = new THREE.PlaneGeometry(0.58, 0.58);
  const signTex = makeMarkerTexture();
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.55,
    metalness: 0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.4,
  });
  const signs = new THREE.InstancedMesh(signGeo, signMat, positions.length);
  signs.frustumCulled = false;

  const bandGeo = new THREE.CylinderGeometry(0.064, 0.064, 0.26, 7);
  const bandMat = new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.5 });
  const bands = new THREE.InstancedMesh(bandGeo, bandMat, positions.length);
  bands.frustumCulled = false;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    dummy.position.set(p.x, p.y - 0.08, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, p.y + 1.86, p.z);
    dummy.rotation.set(0, p.yaw + Math.PI, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    signs.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, p.y + 1.25, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.updateMatrix();
    bands.setMatrixAt(i, dummy.matrix);
  }
  poles.instanceMatrix.needsUpdate = true;
  signs.instanceMatrix.needsUpdate = true;
  bands.instanceMatrix.needsUpdate = true;
  group.add(poles, bands, signs);

  // Petits tas de neige au pied des balises.
  const driftGeo = new THREE.SphereGeometry(0.3, 10, 6);
  const drifts = new THREE.InstancedMesh(driftGeo, mats.snow, positions.length);
  drifts.frustumCulled = false;
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    dummy.position.set(p.x, p.y + 0.02, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.set(1.3, 0.45, 1.1);
    dummy.updateMatrix();
    drifts.setMatrixAt(i, dummy.matrix);
  }
  drifts.instanceMatrix.needsUpdate = true;
  group.add(drifts);

  return { group, colliders };
}

const signBoardMaterials = new WeakMap<THREE.Texture, THREE.MeshStandardMaterial>();

function signBoardMaterial(tex: THREE.Texture): THREE.MeshStandardMaterial {
  let mat = signBoardMaterials.get(tex);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.35,
      roughness: 0.6,
      metalness: 0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.35,
    });
    signBoardMaterials.set(tex, mat);
  }
  return mat;
}

function createSignpost(pos: XZ, rotationY: number, trailTex: THREE.Texture, massifTex: THREE.Texture, colliders: Collider[]): THREE.Group {
  const group = new THREE.Group();
  const ground = heightAt(pos.x, pos.z);
  group.position.set(pos.x, ground, pos.z);
  group.rotation.y = rotationY;

  const post = cylinder(0.12, 0.16, 3.5, mats.woodDark, 8);
  post.position.y = 1.45;
  post.castShadow = true;
  group.add(post);
  const postCap = rounded(0.34, 0.12, 0.34, 0.04, mats.snow, 1);
  postCap.position.y = 3.24;
  group.add(postCap);
  const base = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8), mats.snow);
  base.scale.set(1.25, 0.42, 1.25);
  base.position.y = 0.02;
  base.receiveShadow = true;
  group.add(base);

  const boardGeo = new THREE.PlaneGeometry(2.9, 0.55);
  const makeBoard = (tex: THREE.Texture, y: number, z: number, tilt: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(boardGeo, signBoardMaterial(tex));
    mesh.position.set(0, y, z);
    mesh.rotation.y = tilt;
    mesh.castShadow = false;
    return mesh;
  };
  group.add(makeBoard(trailTex, 2.82, 0.16, 0.06));
  group.add(makeBoard(massifTex, 2.2, 0.16, -0.08));
  // Panneau vu de l'autre côté (lisible en sens inverse).
  const backTrail = makeBoard(trailTex, 2.82, -0.16, Math.PI - 0.06);
  const backMassif = makeBoard(massifTex, 2.2, -0.16, Math.PI + 0.08);
  group.add(backTrail, backMassif);

  colliders.push({ x: pos.x, z: pos.z, r: 0.45, kind: 'structure' });
  return group;
}

// ── Refuge ──────────────────────────────────────────────────────────────────

interface ChaletResult {
  group: THREE.Group;
  puffs: SmokePuff[];
}

function addWindow(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotationY: number,
  width = 1.3,
  height = 1.2,
): void {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotationY;
  const frame = rounded(width + 0.22, height + 0.22, 0.1, 0.04, mats.woodDark, 1);
  frame.castShadow = false;
  g.add(frame);
  const pane = rounded(width, height, 0.06, 0.03, mats.warmGlass, 1);
  pane.position.z = 0.065;
  g.add(pane);
  const mullionV = box(0.055, height, 0.05, mats.woodDark);
  mullionV.position.z = 0.105;
  g.add(mullionV);
  const mullionH = box(width, 0.055, 0.05, mats.woodDark);
  mullionH.position.z = 0.105;
  g.add(mullionH);
  for (const side of [-1, 1]) {
    const shutter = rounded(0.3, height + 0.08, 0.07, 0.03, mats.orange, 1);
    shutter.position.set(side * (width / 2 + 0.33), 0, 0.05);
    g.add(shutter);
    const slat = box(0.22, 0.05, 0.06, mats.woodDark);
    slat.position.set(side * (width / 2 + 0.33), 0, 0.09);
    g.add(slat);
  }
  parent.add(g);
}

function createChalet(pos: XZ, signTex: THREE.Texture, colliders: Collider[]): ChaletResult {
  const group = new THREE.Group();
  group.name = 'refuge-chamois';
  const ground = heightAt(pos.x, pos.z);
  group.position.set(pos.x, ground, pos.z);
  group.rotation.y = -Math.PI / 2; // la façade regarde la piste (vers -X monde)

  // Fondations et corps en bois.
  const foundation = rounded(11.7, 3.2, 9.1, 0.15, mats.concrete, 2);
  foundation.position.y = -0.95;
  group.add(foundation);
  const body = rounded(11.2, 3.9, 8.6, 0.1, mats.wood, 2);
  body.position.y = 2.42;
  group.add(body);

  // Poutres horizontales et colombages.
  for (const y of [0.75, 1.9, 3.05, 4.2]) {
    for (const z of [4.32, -4.32]) {
      const beam = box(11.35, 0.13, 0.12, mats.woodDark);
      beam.position.set(0, y, z);
      group.add(beam);
    }
  }
  for (const x of [-5.58, 5.58]) {
    for (const z of [-4.3, 0, 4.3]) {
      const post = box(0.16, 3.9, 0.16, mats.woodDark);
      post.position.set(x, 2.42, z);
      group.add(post);
    }
  }

  // Toit à deux pans + épaisse couche de neige.
  const roofAngle = 0.545;
  for (const side of [1, -1]) {
    const slab = rounded(13.2, 0.24, 5.65, 0.06, mats.roof, 1);
    slab.position.set(0, 5.5, side * 2.38);
    slab.rotation.x = side * roofAngle;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);

    const snowSlab = rounded(13.25, 0.36, 5.72, 0.14, mats.snow, 2);
    const nx = 0;
    const ny = Math.cos(roofAngle);
    const nz = side * Math.sin(roofAngle);
    snowSlab.position.set(nx, 5.5 + ny * 0.27, side * 2.38 + nz * 0.27);
    snowSlab.rotation.x = side * roofAngle;
    snowSlab.castShadow = true;
    snowSlab.receiveShadow = true;
    group.add(snowSlab);
  }
  const ridgeSnow = rounded(13.35, 0.46, 0.86, 0.2, mats.snow, 2);
  ridgeSnow.position.set(0, 7.05, 0);
  ridgeSnow.castShadow = true;
  group.add(ridgeSnow);

  // Pignon avant / arrière (triangle de bois).
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-5.6, 0);
  gableShape.lineTo(5.6, 0);
  gableShape.lineTo(0, 2.62);
  gableShape.closePath();
  const gableGeo = new THREE.ShapeGeometry(gableShape);
  for (const z of [4.3, -4.3]) {
    const gable = new THREE.Mesh(gableGeo, mats.woodDark);
    gable.position.set(0, 4.34, z);
    if (z < 0) gable.rotation.y = Math.PI;
    group.add(gable);
  }

  // Cheminée en pierre + chapeau de neige.
  const chimney = box(0.95, 2.8, 0.95, mats.concrete);
  chimney.position.set(3.1, 6.75, -1.7);
  chimney.castShadow = true;
  group.add(chimney);
  const chimneyCap = rounded(1.26, 0.26, 1.26, 0.1, mats.snow, 2);
  chimneyCap.position.set(3.1, 8.26, -1.7);
  chimneyCap.castShadow = true;
  group.add(chimneyCap);
  const chimneyTop = box(0.72, 0.18, 0.72, mats.steelDark);
  chimneyTop.position.set(3.1, 8.02, -1.7);
  group.add(chimneyTop);

  // Fenêtres chaudes (façade + côtés).
  for (const x of [-3.6, -1.2, 1.2]) addWindow(group, x, 2.46, 4.36, 0);
  for (const z of [-1.5, 1.35]) {
    addWindow(group, -5.65, 2.46, z, -Math.PI / 2);
    addWindow(group, 5.65, 2.46, z, Math.PI / 2, 1.15, 1.15);
  }

  // Porte, vitre et lanterne.
  const doorFrame = rounded(1.3, 2.42, 0.14, 0.05, mats.woodDark, 1);
  doorFrame.position.set(3.72, 1.62, 4.32);
  group.add(doorFrame);
  const door = rounded(1.08, 2.2, 0.12, 0.04, mats.woodLight, 1);
  door.position.set(3.72, 1.58, 4.39);
  group.add(door);
  const doorGlass = rounded(0.32, 0.72, 0.06, 0.02, mats.warmGlass, 1);
  doorGlass.position.set(3.72, 1.95, 4.47);
  group.add(doorGlass);
  const handle = rounded(0.07, 0.26, 0.09, 0.03, mats.steelLight, 1);
  handle.position.set(3.42, 1.5, 4.48);
  group.add(handle);

  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(4.3, 0.72),
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.58, metalness: 0, envMapIntensity: 0.35 }),
  );
  sign.position.set(-0.2, 3.86, 4.42);
  group.add(sign);
  const signBack = sign.clone();
  signBack.position.z = -4.42;
  signBack.rotation.y = Math.PI;
  group.add(signBack);

  // Terrasse en bois et garde-corps.
  const deck = rounded(11.8, 0.2, 1.85, 0.05, mats.woodLight, 1);
  deck.position.set(0, 0.42, 5.2);
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);
  for (const y of [0.98, 1.42]) {
    const rail = rounded(11.8, 0.09, 0.09, 0.03, mats.woodDark, 1);
    rail.position.set(0, y, 6.08);
    group.add(rail);
  }
  for (let i = 0; i <= 9; i++) {
    const post = box(0.1, 1.2, 0.1, mats.woodDark);
    post.position.set(-5.8 + i * (11.6 / 9), 0.95, 6.08);
    post.castShadow = true;
    group.add(post);
  }
  for (const x of [-5.8, 5.8]) {
    const sideRailTop = rounded(0.09, 0.09, 1.72, 0.03, mats.woodDark, 1);
    sideRailTop.position.set(x, 1.42, 5.2);
    group.add(sideRailTop);
    const sideRailMid = rounded(0.09, 0.09, 1.72, 0.03, mats.woodDark, 1);
    sideRailMid.position.set(x, 0.98, 5.2);
    group.add(sideRailMid);
  }

  // Congères au pied du refuge.
  const driftGeo = new THREE.SphereGeometry(1, 16, 10);
  const drifts: Array<[number, number, number, number, number]> = [
    [-4.9, 0.15, 5.6, 2.4, 0.55],
    [5.0, 0.12, 5.4, 2.0, 0.5],
    [-5.9, 0.1, 1.5, 1.5, 0.55],
    [5.9, 0.1, -2.2, 1.8, 0.5],
    [-2.0, 0.06, 6.5, 1.5, 0.38],
  ];
  for (const [x, y, z, sx, sy] of drifts) {
    const d = new THREE.Mesh(driftGeo, mats.snow);
    d.position.set(x, y, z);
    d.scale.set(sx, sy, 1.25);
    d.receiveShadow = true;
    group.add(d);
  }

  setShadow(group, true, true);
  // Les vitres et la neige n'ont pas besoin de projeter d'ombre dure.
  sign.castShadow = false;
  signBack.castShadow = false;

  group.updateMatrixWorld(true);
  const origin = group.localToWorld(new THREE.Vector3(3.1, 8.35, -1.7));
  const puffs: SmokePuff[] = [];
  const puffGeo = new THREE.IcosahedronGeometry(0.62, 1);
  for (let i = 0; i < 6; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: '#e9eef4',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: true,
    });
    const mesh = new THREE.Mesh(puffGeo, material);
    mesh.frustumCulled = false;
    mesh.userData.noMerge = true; // opacité et position animées individuellement
    puffs.push({ mesh, origin: origin.clone(), material });
  }

  colliders.push({ x: pos.x, z: pos.z, r: 7.8, kind: 'structure' });
  return { group, puffs };
}

// ── Drapeaux animés ─────────────────────────────────────────────────────────

function createFlag(
  x: number,
  z: number,
  variant: 'orange' | 'navy',
  texture: THREE.Texture,
  phase: number,
  colliders: Collider[],
): { group: THREE.Group; wave: FlagWave } {
  const group = new THREE.Group();
  const ground = heightAt(x, z);
  group.position.set(x, ground, z);
  group.rotation.y = -0.25; // léger vent de travers

  const base = rounded(0.55, 0.26, 0.55, 0.08, mats.concrete, 1);
  base.position.y = 0.06;
  group.add(base);
  const pole = cylinder(0.045, 0.065, 4.55, mats.steelLight, 8);
  pole.position.y = 2.28;
  pole.castShadow = true;
  group.add(pole);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), variant === 'orange' ? mats.orange : mats.steelLight);
  tip.position.y = 4.58;
  group.add(tip);

  const geo = new THREE.PlaneGeometry(0.92, 2.42, 6, 12);
  geo.translate(0.47, 0, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const basePos = new Float32Array(pos.array as Float32Array);
  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    side: THREE.DoubleSide,
    roughness: 0.84,
    metalness: 0,
    envMapIntensity: 0.3,
  });
  const flag = new THREE.Mesh(geo, mat);
  flag.position.set(0.05, 3.22, 0);
  flag.userData.noMerge = true; // géométrie déformée par la houle dans update()
  flag.castShadow = false;
  group.add(flag);

  colliders.push({ x, z, r: 0.35, kind: 'structure' });
  return { group, wave: { geometry: geo, base: basePos, phase } };
}

// ── Téléphérique ────────────────────────────────────────────────────────────

function createStation(pos: XZ, signTex: THREE.Texture, colliders: Collider[]): { group: THREE.Group; anchor: THREE.Vector3 } {
  const group = new THREE.Group();
  group.name = 'gare-telecabine';
  const ground = heightAt(pos.x, pos.z);
  group.position.set(pos.x, ground, pos.z);
  group.rotation.y = -Math.PI / 2; // façade côté piste (local +Z → -X monde)

  const base = rounded(10.4, 1.8, 8.6, 0.16, mats.concrete, 2);
  base.position.y = 0.1;
  group.add(base);
  const body = rounded(9.8, 3.9, 8.0, 0.12, mats.wood, 2);
  body.position.y = 2.95;
  group.add(body);
  // Bardage vertical en bois sombre.
  for (let i = 0; i < 9; i++) {
    const slat = box(0.12, 3.8, 0.1, mats.woodDark);
    slat.position.set(-4.55 + i * 1.14, 2.95, 4.04);
    group.add(slat);
  }
  const orangeBand = rounded(9.95, 0.34, 0.16, 0.05, mats.orange, 1);
  orangeBand.position.set(0, 1.38, 4.02);
  group.add(orangeBand);

  // Grande baie vitrée.
  const bay = rounded(8.5, 1.72, 0.12, 0.05, mats.glass, 1);
  bay.position.set(0, 2.45, 4.08);
  group.add(bay);
  for (let i = 0; i < 4; i++) {
    const mullion = box(0.13, 1.82, 0.14, mats.steelDark);
    mullion.position.set(-3.15 + i * 2.1, 2.45, 4.12);
    group.add(mullion);
  }
  const bayTop = box(8.6, 0.14, 0.16, mats.steelDark);
  bayTop.position.set(0, 3.34, 4.12);
  group.add(bayTop);
  const bayBottom = box(8.6, 0.18, 0.18, mats.steelDark);
  bayBottom.position.set(0, 1.6, 4.12);
  group.add(bayBottom);

  // Enseigne.
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(7.4, 1.15),
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.5, metalness: 0.05, envMapIntensity: 0.4 }),
  );
  sign.position.set(0, 4.28, 4.08);
  group.add(sign);

  // Toiture fine + neige + lanterneau.
  const roof = rounded(11.9, 0.32, 9.9, 0.1, mats.roof, 2);
  roof.position.y = 5.05;
  roof.castShadow = true;
  group.add(roof);
  const roofSnow = rounded(11.7, 0.36, 9.7, 0.16, mats.snow, 2);
  roofSnow.position.y = 5.38;
  roofSnow.castShadow = true;
  roofSnow.receiveShadow = true;
  group.add(roofSnow);
  const roofUnit = rounded(2.6, 1.0, 3.3, 0.16, mats.steelDark, 2);
  roofUnit.position.set(-2.4, 6.02, 0);
  roofUnit.castShadow = true;
  group.add(roofUnit);
  const roofUnitSnow = rounded(2.45, 0.24, 3.15, 0.1, mats.snow, 1);
  roofUnitSnow.position.set(-2.4, 6.58, 0);
  group.add(roofUnitSnow);

  // Mobilier extérieur : barrières et caisses.
  for (const x of [-3.4, -1.1]) {
    const crate = rounded(1.0, 0.72, 0.8, 0.08, mats.woodLight, 1);
    crate.position.set(x, 1.36, 5.05);
    crate.castShadow = true;
    group.add(crate);
  }

  setShadow(group, true, true);
  sign.castShadow = false;

  colliders.push({ x: pos.x, z: pos.z, r: 7.6, kind: 'structure' });
  return { group, anchor: new THREE.Vector3(pos.x, ground + 6.0, pos.z) };
}

interface LiftResult {
  group: THREE.Group;
  cabins: CabinRig[];
  /** Cabines instanciées (1 maillage pour la caisse, 1 pour le vitrage). */
  cabinMeshes: THREE.InstancedMesh[];
}

function createLift(
  top: XZ,
  bottom: XZ,
  topAnchor: THREE.Vector3,
  bottomAnchor: THREE.Vector3,
  lowPower: boolean,
  colliders: Collider[],
): LiftResult {
  const group = new THREE.Group();
  group.name = 'valmont-express';

  const dx = bottom.x - top.x;
  const dz = bottom.z - top.z;
  const len = Math.hypot(dx, dz) || 1;
  const dirX = dx / len;
  const dirZ = dz / len;
  const perpX = dirZ;
  const perpZ = -dirX;
  const armYaw = Math.atan2(-perpZ, perpX);

  // Pylônes.
  const towerTs = [0.2, 0.41, 0.62, 0.83];
  const supports: THREE.Vector3[] = [topAnchor.clone()];
  for (const t of towerTs) {
    const tx = lerp(top.x, bottom.x, t);
    const tz = lerp(top.z, bottom.z, t);
    const ground = heightAt(tx, tz);
    const straightY = lerp(topAnchor.y, bottomAnchor.y, t);
    const topY = Math.max(straightY - 1.0, ground + 17.0);
    supports.push(new THREE.Vector3(tx, topY, tz));

    // Base + mât.
    const base = rounded(2.1, 1.0, 2.1, 0.14, mats.concrete, 2);
    base.position.set(tx, ground + 0.18, tz);
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const mastH = topY - (ground + 0.4);
    const mast = cylinder(0.22, 0.38, mastH, mats.steelDark, 10);
    mast.position.set(tx, ground + 0.4 + mastH / 2, tz);
    mast.castShadow = true;
    group.add(mast);
    // Renforts en V.
    for (const side of [-1, 1]) {
      const brace = cylinder(0.07, 0.07, mastH * 0.42, mats.steelDark, 6);
      const angle = 0.34;
      brace.position.set(
        tx + perpX * side * Math.sin(angle) * mastH * 0.2,
        ground + 0.6 + mastH * 0.21,
        tz + perpZ * side * Math.sin(angle) * mastH * 0.2,
      );
      brace.rotation.set(0, armYaw, -side * angle * 0.45);
      group.add(brace);
    }

    // Traverse orientée perpendiculairement au câble.
    const arm = new THREE.Group();
    arm.position.set(tx, topY, tz);
    arm.rotation.y = armYaw;
    const cross = rounded(4.0, 0.24, 0.3, 0.06, mats.steelDark, 1);
    cross.position.y = -0.08;
    cross.castShadow = true;
    arm.add(cross);
    for (const offset of [-0.5, 0.5]) {
      const sheave = cylinder(0.36, 0.36, 0.16, mats.steelLight, 14);
      sheave.rotation.z = Math.PI / 2;
      sheave.position.set(offset, -0.4, 0);
      arm.add(sheave);
      const hub = cylinder(0.13, 0.13, 0.2, mats.orange, 8);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(offset, -0.4, 0);
      arm.add(hub);
    }
    for (const side of [-1, 1]) {
      const cap = rounded(0.28, 0.34, 0.34, 0.06, mats.orange, 1);
      cap.position.set(side * 1.95, -0.05, 0);
      arm.add(cap);
    }
    group.add(arm);
    colliders.push({ x: tx, z: tz, r: 1.5, kind: 'structure' });
  }
  supports.push(bottomAnchor.clone());

  // Câbles : deux brins parallèles avec flèche entre appuis.
  const makeCurve = (offset: number): THREE.CatmullRomCurve3 => {
    const pts: THREE.Vector3[] = [];
    const ox = perpX * offset;
    const oz = perpZ * offset;
    for (let i = 0; i < supports.length - 1; i++) {
      const a = supports[i];
      const b = supports[i + 1];
      const span = a.distanceTo(b);
      const sag = clamp(span * 0.028, 1.2, 3.2);
      pts.push(new THREE.Vector3(a.x + ox, a.y, a.z + oz));
      for (let k = 1; k <= 3; k++) {
        const f = k / 4;
        const y = lerp(a.y, b.y, f) - sag * Math.sin(Math.PI * f);
        pts.push(new THREE.Vector3(lerp(a.x, b.x, f) + ox, y, lerp(a.z, b.z, f) + oz));
      }
    }
    const last = supports[supports.length - 1];
    pts.push(new THREE.Vector3(last.x + ox, last.y, last.z + oz));
    return new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
  };

  const cableMat = new THREE.MeshStandardMaterial({ color: '#141c26', roughness: 0.42, metalness: 0.7 });
  const curveA = makeCurve(0.5);
  const curveB = makeCurve(-0.5);
  for (const curve of [curveA, curveB]) {
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 190, 0.048, 4, false), cableMat);
    tube.frustumCulled = false;
    group.add(tube);
  }

  // Cabines : un seul gabarit fusionné, dessiné en InstancedMesh (2 appels pour toutes les cabines).
  const cabins: CabinRig[] = [];
  const makeCabinParts = (): THREE.Group => {
    const g = new THREE.Group();
    const grip = rounded(0.36, 0.22, 0.52, 0.06, mats.steelDark, 1);
    grip.position.y = -0.03;
    g.add(grip);
    const arm = cylinder(0.055, 0.07, 1.05, mats.steelDark, 6);
    arm.position.y = -0.56;
    g.add(arm);
    const elbow = rounded(0.16, 0.2, 0.3, 0.05, mats.steelDark, 1);
    elbow.position.set(0, -1.06, 0);
    g.add(elbow);

    const body = rounded(1.76, 1.95, 1.76, 0.3, mats.cabin, 3);
    body.position.y = -2.04;
    body.castShadow = true;
    g.add(body);
    const band = rounded(1.82, 0.84, 1.82, 0.16, mats.glass, 2);
    band.position.y = -1.98;
    g.add(band);
    const skirting = rounded(1.8, 0.22, 1.8, 0.08, mats.steelDark, 1);
    skirting.position.y = -3.0;
    g.add(skirting);
    const roofSnow = rounded(1.58, 0.16, 1.64, 0.08, mats.snow, 2);
    roofSnow.position.y = -1.02;
    g.add(roofSnow);
    // Petits feux arrière.
    for (const z of [-0.9, 0.9]) {
      const light = rounded(0.24, 0.1, 0.05, 0.03, mats.orange, 1);
      light.position.set(0, -2.72, z);
      g.add(light);
    }
    // Gabarit rigide : 1 maillage cuit + 1 vitrage.
    mergeRigidGroup(g, { name: 'cabine', coarse: true, keepColors: new Set<THREE.Material>([mats.glass]), castShadow: true, receiveShadow: false });
    g.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.material === mats.glass) mesh.castShadow = false;
    });
    return g;
  };

  const perSide = lowPower ? 3 : 4;
  const totalCabins = perSide * 2;
  const speed = 1 / 105;
  const liftYaw = Math.atan2(dirX, dirZ);
  const proto = makeCabinParts();
  const cabinMeshes: THREE.InstancedMesh[] = [];
  const hiddenMatrix = new THREE.Matrix4().makeScale(0.0001, 0.0001, 0.0001);
  for (const child of proto.children) {
    const src = child as THREE.Mesh;
    if (!src.isMesh) continue;
    const inst = new THREE.InstancedMesh(src.geometry, src.material, totalCabins);
    inst.name = 'cabine';
    inst.castShadow = src.castShadow;
    inst.receiveShadow = src.receiveShadow;
    inst.frustumCulled = false;
    for (let i = 0; i < totalCabins; i++) inst.setMatrixAt(i, hiddenMatrix);
    inst.instanceMatrix.needsUpdate = true;
    cabinMeshes.push(inst);
    group.add(inst);
  }
  for (let side = 0; side < 2; side++) {
    const curve = side === 0 ? curveA : curveB;
    const direction: 1 | -1 = side === 0 ? 1 : -1;
    for (let i = 0; i < perSide; i++) {
      const offset = (i + (side === 0 ? 0.25 : 0.72)) / perSide;
      cabins.push({ curve, offset: offset % 1, direction, speed, yaw: liftYaw });
    }
  }

  return { group, cabins, cabinMeshes };
}

// ── Assemblage du domaine ───────────────────────────────────────────────────

export function createResort(layout: ResortLayout, lowPower: boolean): ResortResult {
  const group = new THREE.Group();
  group.name = 'domaine-valmont';
  const colliders: Collider[] = [];
  const waves: FlagWave[] = [];
  const puffs: SmokePuff[] = [];

  // Portiques départ / arrivée.
  const startBanner = makeGateBannerTexture('start');
  const finishBanner = makeGateBannerTexture('finish');
  group.add(createGate(WORLD.gateStartZ, 'start', startBanner, colliders));
  group.add(createGate(WORLD.finishZ, 'finish', finishBanner, colliders));

  // Balises de piste.
  const markers = createTrailMarkers();
  group.add(markers.group);
  colliders.push(...markers.colliders);

  // Refuge.
  const chaletSign = makeChaletSignTexture();
  const chalet = createChalet(layout.chalet, chaletSign, colliders);
  group.add(chalet.group);
  for (const p of chalet.puffs) {
    group.add(p.mesh);
    puffs.push(p);
  }

  // Panneaux directionnels.
  const trailSignTex = makeSignTexture('trail');
  const massifSignTex = makeSignTexture('massif');
  group.add(createSignpost(layout.signStart, -0.55, trailSignTex, massifSignTex, colliders));
  group.add(createSignpost(layout.signMid, 2.45, trailSignTex, massifSignTex, colliders));

  // Drapeaux du secteur départ.
  const flagOrange = makeFlagTexture('orange');
  const flagNavy = makeFlagTexture('navy');
  const startCx = trailCenterX(WORLD.gateStartZ);
  const flagDefs: Array<{ x: number; z: number; variant: 'orange' | 'navy' }> = [
    { x: startCx - WORLD.trailHalfWidth - 2.4, z: WORLD.gateStartZ - 3.5, variant: 'orange' },
    { x: startCx + WORLD.trailHalfWidth + 2.4, z: WORLD.gateStartZ - 3.5, variant: 'navy' },
    { x: startCx - WORLD.trailHalfWidth - 2.4, z: WORLD.gateStartZ + 5.5, variant: 'navy' },
    { x: startCx + WORLD.trailHalfWidth + 2.4, z: WORLD.gateStartZ + 5.5, variant: 'orange' },
  ];
  flagDefs.forEach((def, i) => {
    if (lowPower && i > 2) return;
    const flag = createFlag(def.x, def.z, def.variant, def.variant === 'orange' ? flagOrange : flagNavy, i * 1.37, colliders);
    group.add(flag.group);
    waves.push(flag.wave);
  });

  // Gares et téléphérique.
  const stationTex = makeStationTexture();
  const topStation = createStation(layout.stationTop, stationTex, colliders);
  const bottomStation = createStation(layout.stationBottom, stationTex, colliders);
  group.add(topStation.group, bottomStation.group);
  const lift = createLift(layout.stationTop, layout.stationBottom, topStation.anchor, bottomStation.anchor, lowPower, colliders);
  group.add(lift.group);

  const cabDummy = new THREE.Object3D();
  const update = (time: number): void => {
    // Drapeaux : houle régulière le long du tissu.
    for (const wave of waves) {
      const pos = wave.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      for (let i = 0; i < pos.count; i++) {
        const bx = wave.base[i * 3];
        const by = wave.base[i * 3 + 1];
        const f = bx / 0.92;
        const zOff = Math.sin(time * 5.2 + bx * 5.2 - by * 1.1 + wave.phase) * 0.13 * f + Math.sin(time * 8.4 + by * 2.0 + wave.phase) * 0.035 * f;
        arr[i * 3] = bx - 0.04 * f * f * (1 + Math.sin(time * 3.1 + wave.phase));
        arr[i * 3 + 1] = by - 0.035 * f * f;
        arr[i * 3 + 2] = zOff;
      }
      pos.needsUpdate = true;
    }

    // Fumée du refuge.
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      const phase = (time * 0.115 + i / puffs.length) % 1;
      const drift = phase * phase;
      p.mesh.position.set(
        p.origin.x + 0.5 + drift * 5.2 + Math.sin(time * 0.7 + i * 1.7) * 0.4 * phase,
        p.origin.y + phase * 8.2 - phase * phase * 1.2,
        p.origin.z - 2.6 - drift * 2.2,
      );
      const sc = 0.45 + phase * 2.3;
      p.mesh.scale.setScalar(sc);
      p.material.opacity = smoothstep(0, 0.14, phase) * Math.pow(1 - phase, 1.35) * 0.32;
    }

    // Cabines du téléphérique (instanciées : matrices mises à jour sur les 2 maillages).
    for (let i = 0; i < lift.cabins.length; i++) {
      const cab = lift.cabins[i];
      let t = (cab.offset + time * cab.speed * cab.direction) % 1;
      if (t < 0) t += 1;
      const fade = smoothstep(0.0, 0.018, t) * (1 - smoothstep(0.982, 1.0, t));
      const visible = fade > 0.03;
      if (visible) {
        const p = cab.curve.getPointAt(t);
        const sc = 0.5 + 0.5 * fade;
        cabDummy.position.copy(p);
        cabDummy.scale.setScalar(sc);
        cabDummy.rotation.set(0, cab.yaw, 0);
      } else {
        cabDummy.position.set(0, -9999, 0);
        cabDummy.scale.setScalar(0.0001);
        cabDummy.rotation.set(0, 0, 0);
      }
      cabDummy.updateMatrix();
      for (const mesh of lift.cabinMeshes) mesh.setMatrixAt(i, cabDummy.matrix);
    }
    for (const mesh of lift.cabinMeshes) mesh.instanceMatrix.needsUpdate = true;
  };

  // Fusion de tout le statique (gares, pylônes, refuge, portiques, panneaux) :
  // drapeaux, cabines, puffs et balises instanciées restent séparés.
  mergeRigidGroup(group, {
    name: 'domaine-valmont',
    keepColors: new Set<THREE.Material>([mats.glass]),
  });

  return { group, colliders, update };
}
