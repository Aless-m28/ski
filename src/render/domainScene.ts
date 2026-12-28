/**
 * Domaine 3D du Lot 2 : villages et gares, remontées animées (télécabines, télésièges,
 * téléphériques, téléskis), balisage des 260 pistes, panneaux de départ, filets,
 * damageuses, ruban de piste courante, panneau dynamique et balise GPS.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt, smoothstep } from '../game/terrain';
import {
  DIFFICULTIES,
  liftPointAt,
  nearestTrail,
  trailHalfWidth,
  trailPointAt,
  type DomainData,
  type GpsDestination,
  type Lift,
  type Station,
  type Trail,
} from '../game/domain';
import type { Collider } from '../game/colliders';
import { mergeRigidGroup } from './optimize';

const FONT_DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
const FONT_UI = '"Manrope", "Segoe UI", sans-serif';

export interface DomainScene {
  group: THREE.Group;
  colliders: Collider[];
  update(time: number, night: number): void;
  setCurrentTrail(trail: Trail): void;
  setGps(dest: GpsDestination | null): void;
}

function canvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function makeInstanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  items: Array<{ matrix: THREE.Matrix4; color?: THREE.ColorRepresentation }>,
  cast = true,
): THREE.InstancedMesh | null {
  if (items.length === 0) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const color = new THREE.Color();
  let hasColor = false;
  for (let i = 0; i < items.length; i++) {
    mesh.setMatrixAt(i, items[i].matrix);
    const itemColor = items[i].color;
    if (itemColor !== undefined) {
      color.set(itemColor);
      mesh.setColorAt(i, color);
      hasColor = true;
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (hasColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

function chaletTextures(): { woodMap: THREE.CanvasTexture; woodEmissive: THREE.CanvasTexture } {
  const windows = [
    [34, 36, 54, 62],
    [154, 36, 54, 62],
    [48, 122, 42, 42],
    [150, 122, 42, 42],
  ];
  const woodMap = canvasTex(256, 192, (ctx, w, h) => {
    ctx.fillStyle = '#6f4a30';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) {
      ctx.fillStyle = y % 32 === 0 ? 'rgba(38,22,12,0.32)' : 'rgba(255,220,180,0.07)';
      ctx.fillRect(0, y, w, 2);
    }
    // Poutres d'angle.
    ctx.fillStyle = '#3c2616';
    ctx.fillRect(0, 0, 12, h);
    ctx.fillRect(w - 12, 0, 12, h);
    ctx.fillRect(0, 100, w, 8);
    for (const [x, y, ww, hh] of windows) {
      ctx.fillStyle = '#24170f';
      ctx.fillRect(x - 6, y - 6, ww + 12, hh + 12);
      ctx.fillStyle = '#ffcf85';
      ctx.fillRect(x, y, ww, hh);
      ctx.strokeStyle = '#3a2517';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x + ww / 2, y);
      ctx.lineTo(x + ww / 2, y + hh);
      ctx.moveTo(x, y + hh / 2);
      ctx.lineTo(x + ww, y + hh / 2);
      ctx.stroke();
      // Volets.
      ctx.fillStyle = '#8b2f1f';
      ctx.fillRect(x - 16, y - 2, 11, hh + 4);
      ctx.fillRect(x + ww + 5, y - 2, 11, hh + 4);
    }
  });
  const woodEmissive = canvasTex(256, 192, (ctx, w, h) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffb057';
    for (const [x, y, ww, hh] of windows) ctx.fillRect(x, y, ww, hh);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    for (const [x, y, ww, hh] of windows) {
      ctx.fillRect(x + ww / 2 - 2, y, 4, hh);
      ctx.fillRect(x, y + hh / 2 - 2, ww, 4);
    }
  });
  return { woodMap, woodEmissive };
}

function stationSignTexture(name: string, sub: string, color: string): THREE.CanvasTexture {
  return canvasTex(768, 144, (ctx, w, h) => {
    ctx.fillStyle = '#0c1c2c';
    roundRect(ctx, 0, 0, w, h, 20);
    ctx.fill();
    ctx.fillStyle = color;
    roundRect(ctx, 14, 14, 26, h - 28, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 66px ${FONT_DISPLAY}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(name.toUpperCase(), 62, h * 0.44);
    ctx.fillStyle = '#a9c1d8';
    ctx.font = `600 28px ${FONT_UI}`;
    ctx.fillText(sub.toUpperCase(), 64, h * 0.8);
  });
}

function liftSignTexture(name: string, sub: string, color: string): THREE.CanvasTexture {
  return canvasTex(512, 104, (ctx, w, h) => {
    ctx.fillStyle = '#0b1a2a';
    roundRect(ctx, 0, 0, w, h, 16);
    ctx.fill();
    ctx.fillStyle = color;
    roundRect(ctx, 10, 10, 18, h - 20, 6);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 44px ${FONT_DISPLAY}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(name.toUpperCase(), 46, h * 0.42);
    ctx.fillStyle = '#b9cde0';
    ctx.font = `600 22px ${FONT_UI}`;
    ctx.fillText(sub.toUpperCase(), 48, h * 0.78);
  });
}

export function createDomainScene(domain: DomainData, lowPower: boolean): DomainScene {
  const group = new THREE.Group();
  group.name = 'domaine';
  const colliders: Collider[] = [];
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const mats = {
    steelDark: new THREE.MeshStandardMaterial({ color: '#1c2734', roughness: 0.46, metalness: 0.62 }),
    steel: new THREE.MeshStandardMaterial({ color: '#b9c5d3', roughness: 0.36, metalness: 0.7 }),
    whiteInst: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5, metalness: 0.15 }),
    stone: new THREE.MeshStandardMaterial({ color: '#8e8b84', roughness: 0.92 }),
    plaster: new THREE.MeshStandardMaterial({ color: '#e6ded0', roughness: 0.88 }),
    snow: new THREE.MeshStandardMaterial({ color: '#f2f7ff', roughness: 0.86 }),
    roof: new THREE.MeshStandardMaterial({ color: '#28313d', roughness: 0.62, metalness: 0.16 }),
    glass: new THREE.MeshStandardMaterial({ color: '#0e2438', roughness: 0.14, metalness: 0.62, envMapIntensity: 1.2 }),
    orange: new THREE.MeshStandardMaterial({ color: '#ff6426', roughness: 0.52, metalness: 0.08 }),
    dark: new THREE.MeshStandardMaterial({ color: '#121a24', roughness: 0.72 }),
    smoke: new THREE.MeshBasicMaterial({ color: '#e8eef5', transparent: true, opacity: 0, depthWrite: false }),
    lamp: new THREE.MeshStandardMaterial({ color: '#ffe2a8', emissive: new THREE.Color('#ffb454'), emissiveIntensity: 0.2, roughness: 0.4 }),
    beacon: new THREE.MeshStandardMaterial({ color: '#ffb020', emissive: new THREE.Color('#ff9a1a'), emissiveIntensity: 1.8, roughness: 0.4 }),
    cabinGlass: new THREE.MeshStandardMaterial({ color: '#10283d', roughness: 0.12, metalness: 0.72, envMapIntensity: 1.5 }),
  };

  const { woodMap, woodEmissive } = chaletTextures();
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodMap,
    emissive: new THREE.Color('#ffb057'),
    emissiveMap: woodEmissive,
    emissiveIntensity: 0.08,
    roughness: 0.82,
  });

  // ── 1. Balisage instancié : poteaux, panneaux colorés, portiques de départ ──
  const postItems: Array<{ matrix: THREE.Matrix4 }> = [];
  const panelItems: Array<{ matrix: THREE.Matrix4; color: THREE.ColorRepresentation }> = [];
  const netItems: Array<{ matrix: THREE.Matrix4; color: THREE.ColorRepresentation }> = [];
  const pushMatrix = (list: Array<{ matrix: THREE.Matrix4 }>, x: number, y: number, z: number, yaw: number, sx = 1, sy = 1, sz = 1): void => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    list.push({ matrix: dummy.matrix.clone() });
  };

  const markerProgress = lowPower ? [0.5] : [0.08, 0.5, 0.92];
  for (const trail of domain.trails) {
    const hw = trailHalfWidth(trail);
    let k = 0;
    for (const p of markerProgress) {
      const pt = trailPointAt(trail, p);
      const side = k % 2 === 0 ? 1 : -1;
      const nx = Math.cos(pt.yaw) * side;
      const nz = -Math.sin(pt.yaw) * side;
      const x = pt.x + nx * (hw + 1.7);
      const z = pt.z + nz * (hw + 1.7);
      const y = heightAt(x, z);
      pushMatrix(postItems, x, y + 1.25, z, pt.yaw);
      pushMatrix(panelItems, x, y + 2.5, z, pt.yaw);
      panelItems[panelItems.length - 1].color = DIFFICULTIES[trail.difficulty].color;
      k++;
    }
  }
  // Les portiques de départ sont remplacés par le panneau dynamique de la piste
  // courante (ci-dessous) : aux gares communes, des dizaines de portiques
  // superposés masquaient la vue au débarquement.

  // Filets le long des passages raides (quelques pistes rouges/noires par secteur).
  for (const sector of ['valmont', 'arolles', 'cristaux'] as const) {
    const steep = domain.trails.filter((t) => t.sectorId === sector && (t.difficulty === 'black' || t.difficulty === 'red' && t.avgSlope > 20)).slice(0, 3);
    for (const trail of steep) {
      const hw = trailHalfWidth(trail);
      const count = lowPower ? 4 : 7;
      for (let i = 0; i < count; i++) {
        const p = 0.34 + (i / count) * 0.16;
        const pt = trailPointAt(trail, p);
        const side = trail.id.length % 2 === 0 ? 1 : -1;
        const x = pt.x + Math.cos(pt.yaw) * side * (hw + 1.2);
        const z = pt.z - Math.sin(pt.yaw) * side * (hw + 1.2);
        pushMatrix(netItems, x, heightAt(x, z) + 0.64, z, pt.yaw);
        netItems[netItems.length - 1].color = i % 2 === 0 ? '#ff6b2c' : '#ef4444';
      }
    }
  }

  const addMesh = (mesh: THREE.InstancedMesh | null): void => {
    if (mesh) group.add(mesh);
  };
  addMesh(makeInstanced(new THREE.BoxGeometry(0.14, 2.5, 0.14), mats.steelDark, postItems, false));
  addMesh(makeInstanced(new THREE.BoxGeometry(1.0, 0.64, 0.09), mats.whiteInst, panelItems, false));
  addMesh(makeInstanced(new THREE.BoxGeometry(2.7, 1.1, 0.07), mats.whiteInst, netItems, false));

  // ── 2. Remontées : pylônes, câbles, gares, véhicules animés ────────────────
  const towerItems: Array<{ matrix: THREE.Matrix4 }> = [];
  const armItems: Array<{ matrix: THREE.Matrix4 }> = [];
  const platformItems: Array<{ matrix: THREE.Matrix4; color?: THREE.ColorRepresentation }> = [];
  const roofItems: Array<{ matrix: THREE.Matrix4; color?: THREE.ColorRepresentation }> = [];
  const pillarItems: Array<{ matrix: THREE.Matrix4 }> = [];
  const cableVerts: number[] = [];

  interface CarrierRig {
    lift: Lift;
    body: THREE.InstancedMesh;
    glass: THREE.InstancedMesh | null;
    count: number;
  }
  const carrierRigs: CarrierRig[] = [];

  const hangerHeight = (lift: Lift): number => (lift.type === 'chairlift' ? 2.5 : lift.type === 'gondola' ? 3.0 : lift.type === 'cablecar' ? 3.5 : 1.35);

  for (const lift of domain.lifts) {
    const yaw = Math.atan2(lift.top.x - lift.base.x, lift.top.z - lift.base.z);
    const nx = Math.cos(yaw);
    const nz = -Math.sin(yaw);
    const aerial = lift.type !== 'surface';
    const hh = hangerHeight(lift);

    // Pylônes.
    if (aerial) {
      const ts = lowPower ? [0.3, 0.64] : [0.13, 0.32, 0.5, 0.68, 0.86];
      for (const t of ts) {
        const pt = liftPointAt(lift, t);
        const ground = heightAt(pt.x, pt.z);
        const top = pt.y + hh + 0.2;
        const h = Math.max(2.5, top - ground);
        pushMatrix(towerItems, pt.x, ground + h / 2, pt.z, yaw, 0.55, h, 0.55);
        pushMatrix(armItems, pt.x, top, pt.z, yaw);
      }
    }

    // Câbles (deux brins parallèles, ou ligne de téléski au sol).
    const cableSteps = 26;
    for (const side of [-1, 1]) {
      const lateral = aerial ? 2.1 : 0.35;
      let prevX = 0;
      let prevY = 0;
      let prevZ = 0;
      for (let i = 0; i <= cableSteps; i++) {
        const t = i / cableSteps;
        const pt = liftPointAt(lift, t);
        const x = pt.x + nx * side * lateral;
        const z = pt.z + nz * side * lateral;
        const y = aerial ? pt.y + hh + 0.1 : heightAt(x, z) + 0.1;
        if (i > 0) cableVerts.push(prevX, prevY, prevZ, x, y, z);
        prevX = x;
        prevY = y;
        prevZ = z;
      }
    }

    // Gares (bas + haut).
    for (const end of [0, 1]) {
      const at = end === 0 ? lift.base : lift.top;
      const ground = heightAt(at.x, at.z);
      const yawEnd = yaw;
      if (aerial) {
        pushMatrix(platformItems, at.x, ground + 0.22, at.z, yawEnd, 1, 1, 1);
        roofItems.push({ matrix: new THREE.Matrix4() });
        dummy.position.set(at.x, ground + 4.35, at.z);
        dummy.rotation.set(0, yawEnd, 0);
        dummy.scale.set(1.05, 1, 1.05);
        dummy.updateMatrix();
        roofItems[roofItems.length - 1].matrix.copy(dummy.matrix);
        roofItems[roofItems.length - 1].color = lift.color;
        for (const s of [-1, 1]) {
          pushMatrix(pillarItems, at.x + nx * s * 2.55, ground + 2.2, at.z + nz * s * 2.55, yawEnd);
        }
      } else {
        dummy.position.set(at.x, ground + 2.9, at.z);
        dummy.rotation.set(0, yawEnd, 0);
        dummy.scale.set(0.72, 0.8, 0.72);
        dummy.updateMatrix();
        roofItems.push({ matrix: dummy.matrix.clone(), color: lift.color });
      }
    }

    // Panneau nominatif de la gare de départ.
    const signTex = liftSignTexture(lift.name, `${lift.typeLabel} · ${lift.baseName} → ${lift.topName}`, lift.color);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 0.95), new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide }));
    const groundBase = heightAt(lift.base.x, lift.base.z);
    sign.position.set(lift.base.x - nx * 3.5, groundBase + (aerial ? 3.4 : 2.5), lift.base.z - nz * 3.5);
    sign.rotation.y = yaw + Math.PI * 0.5;
    group.add(sign);

    // Véhicules instanciés : caisse + suspente fusionnées dans un seul maillage instancié.
    const count = lowPower ? Math.max(2, Math.min(4, Math.ceil(lift.carrierCount / 2))) : lift.carrierCount;
    let bodyGeo: THREE.BufferGeometry;
    if (lift.type === 'gondola') bodyGeo = new THREE.BoxGeometry(1.72, 1.85, 1.45);
    else if (lift.type === 'cablecar') bodyGeo = new THREE.BoxGeometry(2.5, 2.6, 2.1);
    else if (lift.type === 'chairlift') bodyGeo = new THREE.BoxGeometry(1.8, 0.5, 0.6);
    else bodyGeo = new THREE.CylinderGeometry(0.34, 0.3, 0.09, 10);
    const hangerGeo = new THREE.CylinderGeometry(0.055, 0.055, 1, 6);
    hangerGeo.scale(1, aerial ? hh : 1.32, 1);
    hangerGeo.translate(0, aerial ? hh * 0.5 : -0.62, 0);
    const mergedBody = mergeGeometries([bodyGeo.toNonIndexed(), hangerGeo.toNonIndexed()], false) ?? bodyGeo;
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, metalness: 0.16, envMapIntensity: 0.85 });
    const body = new THREE.InstancedMesh(mergedBody, bodyMat, count);
    body.castShadow = false;
    body.frustumCulled = false;
    color.set(lift.color);
    for (let i = 0; i < count; i++) body.setColorAt(i, color);
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    group.add(body);

    let glass: THREE.InstancedMesh | null = null;
    if (lift.type === 'gondola' || lift.type === 'cablecar') {
      const bw = lift.type === 'gondola' ? 1.48 : 2.18;
      const bh = lift.type === 'gondola' ? 0.68 : 0.96;
      const bd = lift.type === 'gondola' ? 1.49 : 2.16;
      glass = new THREE.InstancedMesh(new THREE.BoxGeometry(bw, bh, bd), mats.cabinGlass, count);
      glass.frustumCulled = false;
      group.add(glass);
    }
    carrierRigs.push({ lift, body, glass, count });
  }

  addMesh(makeInstanced(new THREE.BoxGeometry(1, 1, 1), mats.steel, towerItems));
  addMesh(makeInstanced(new THREE.BoxGeometry(4.8, 0.34, 0.36), mats.steelDark, armItems, false));
  addMesh(makeInstanced(new THREE.BoxGeometry(5.6, 0.42, 4.6), mats.steelDark, platformItems, false));
  addMesh(makeInstanced(new THREE.BoxGeometry(6.0, 0.36, 5.0), mats.whiteInst, roofItems, false));
  addMesh(makeInstanced(new THREE.BoxGeometry(0.24, 4.3, 0.24), mats.steelDark, pillarItems, false));

  const cableGeo = new THREE.BufferGeometry();
  cableGeo.setAttribute('position', new THREE.Float32BufferAttribute(cableVerts, 3));
  const cables = new THREE.LineSegments(cableGeo, new THREE.LineBasicMaterial({ color: '#263340', transparent: true, opacity: 0.82 }));
  cables.frustumCulled = false;
  group.add(cables);

  // ── 3. Villages, chalets, gares et panneaux de secteur ──────────────────────
  interface SmokeRig {
    mesh: THREE.Mesh;
    origin: THREE.Vector3;
    phase: number;
  }
  const smokes: SmokeRig[] = [];
  const smokeGeo = new THREE.SphereGeometry(1, 8, 6);

  const addChalet = (x: number, z: number, yaw: number, scale: number, withSmoke: boolean): void => {
    const g = new THREE.Group();
    const y = heightAt(x, z);
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    g.scale.setScalar(scale);
    const base = new THREE.Mesh(new THREE.BoxGeometry(6.4, 2.2, 5.2), mats.plaster);
    base.position.y = 1.1;
    const upper = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.3, 5.6), woodMat);
    upper.position.y = 3.3;
    g.add(base, upper);
    for (const s of [-1, 1]) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(4.45, 0.26, 6.5), mats.snow);
      slab.position.set(s * 1.78, 5.25, 0);
      slab.rotation.z = -s * 0.58;
      g.add(slab);
    }
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 6.7), mats.roof);
    ridge.position.set(0, 6.02, 0);
    g.add(ridge);
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.6, 0.72), mats.stone);
    chimney.position.set(1.85, 5.15, 1.25);
    g.add(chimney);
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    group.add(g);
    colliders.push({ x, z, r: 3.6 * scale, kind: 'structure' });
    if (withSmoke) {
      const mesh = new THREE.Mesh(smokeGeo, mats.smoke.clone());
      mesh.userData.noMerge = true; // position, échelle et opacité animées
      group.add(mesh);
      const origin = new THREE.Vector3(x + Math.sin(yaw) * 1.85, y + 6.2 * scale, z + Math.cos(yaw) * 1.25);
      smokes.push({ mesh, origin, phase: smokes.length * 0.37 });
    }
  };

  const boardTexture = (station: Station, sectorName: string): THREE.CanvasTexture => {
    const list = domain.trails
      .filter((t) => t.sectorId === station.sectorId)
      .sort((a, b) => {
        const sig = Number(domain.signature.includes(b.id)) - Number(domain.signature.includes(a.id));
        return sig || DIFFICULTIES[a.difficulty].order - DIFFICULTIES[b.difficulty].order || a.name.localeCompare(b.name, 'fr');
      });
    const shown = [list.find((t) => t.id === 'combe-du-chamois'), ...list].filter((t): t is Trail => Boolean(t)).filter((t, i, arr) => arr.indexOf(t) === i).slice(0, 6);
    return canvasTex(640, 440, (ctx, w, h) => {
      ctx.fillStyle = 'rgba(9, 23, 38, 0.96)';
      roundRect(ctx, 0, 0, w, h, 26);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = station.color;
      roundRect(ctx, 26, 26, 44, 44, 10);
      ctx.fill();
      ctx.fillStyle = '#06131f';
      ctx.font = `800 30px ${FONT_DISPLAY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sectorName.slice(0, 1).toUpperCase(), 48, 49);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      ctx.font = `800 48px ${FONT_DISPLAY}`;
      ctx.fillText('DÉPARTS', 86, 42);
      ctx.fillStyle = '#9fb6cc';
      ctx.font = `600 21px ${FONT_UI}`;
      ctx.fillText(sectorName.toUpperCase(), 88, 76);
      const shownCount = shown.length;
      const rowH = 46;
      shown.forEach((t, i) => {
        const y = 110 + i * rowH;
        const info = DIFFICULTIES[t.difficulty];
        ctx.fillStyle = info.color;
        roundRect(ctx, 28, y, 34, 34, 8);
        ctx.fill();
        ctx.fillStyle = t.difficulty === 'yellow' ? '#1b1404' : '#ffffff';
        ctx.font = `800 24px ${FONT_DISPLAY}`;
        ctx.textAlign = 'center';
        ctx.fillText(info.badge, 45, y + 18);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#f2f7fc';
        ctx.font = `700 27px ${FONT_UI}`;
        ctx.fillText(t.name, 76, y + 12);
        ctx.fillStyle = '#8fa9c2';
        ctx.font = `600 19px ${FONT_UI}`;
        ctx.fillText(`${info.label} · ${(t.length / 1000).toFixed(1).replace('.', ',')} km · ${Math.round(t.drop)} m`, 77, y + 32);
      });
      ctx.fillStyle = '#7f97ae';
      ctx.font = `600 19px ${FONT_UI}`;
      ctx.fillText(`+ ${domain.trails.filter((t) => t.sectorId === station.sectorId).length - shownCount} autres pistes sur la carte M`, 30, h - 18);
    });
  };

  const offsets: Array<[number, number]> = [
    [-27, -12],
    [-31, 14],
    [-12, -26],
    [14, -28],
    [30, -16],
    [33, 10],
    [17, 27],
    [-9, 30],
    [-42, 1],
    [42, 2],
    [2, -43],
    [-22, 42],
  ];

  for (const station of domain.stations) {
    const mainLift = domain.lifts.find((l) => l.sectorId === station.sectorId && (l.type === 'cablecar' || l.type === 'gondola' || l.type === 'chairlift')) ?? domain.lifts[0];
    const yaw = Math.atan2(mainLift.top.x - mainLift.base.x, mainLift.top.z - mainLift.base.z);
    const nx = Math.cos(yaw);
    const nz = -Math.sin(yaw);

    // Gare principale du village.
    let gx = station.x + nx * 15 - Math.sin(yaw) * 4;
    let gz = station.z + nz * 15 - Math.cos(yaw) * 4;
    if (nearestTrail(domain, gx, gz, undefined, 16)) {
      gx = station.x - nx * 16;
      gz = station.z - nz * 16;
    }
    const gy = heightAt(gx, gz);
    const gare = new THREE.Group();
    gare.position.set(gx, gy, gz);
    gare.rotation.y = Math.PI + yaw * 0.15;
    const gBase = new THREE.Mesh(new THREE.BoxGeometry(9.2, 3.8, 7), mats.plaster);
    gBase.position.y = 1.9;
    const gUpper = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.7, 7.4), woodMat);
    gUpper.position.y = 4.65;
    const gGlass = new THREE.Mesh(new THREE.BoxGeometry(7.8, 1.9, 0.22), mats.glass);
    gGlass.position.set(0, 2.05, 3.58);
    const gRoof = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.46, 8.6), mats.roof);
    gRoof.position.y = 5.75;
    const gSnow = new THREE.Mesh(new THREE.BoxGeometry(10.7, 0.24, 8.7), mats.snow);
    gSnow.position.y = 6.08;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.3, 3.4), mats.orange);
    canopy.position.set(0, 3.55, 5.4);
    gare.add(gBase, gUpper, gGlass, gRoof, gSnow, canopy);
    for (const sx of [-4.6, 4.6]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.5, 0.26), mats.steelDark);
      post.position.set(sx, 1.8, 6.7);
      gare.add(post);
    }
    const signTex = stationSignTexture(station.villageName, `Station de ${station.name} · Alt. ${station.altitude} m`, station.color);
    const gareSign = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 1.38), new THREE.MeshBasicMaterial({ map: signTex }));
    gareSign.position.set(0, 4.65, 3.74);
    gare.add(gareSign);
    gare.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    group.add(gare);
    colliders.push({ x: gx, z: gz, r: 6.4, kind: 'structure' });

    // Grand panneau des départs du secteur près de la gare.
    let bx = station.x - nx * 11 - Math.sin(yaw) * 3;
    let bz = station.z - nz * 11 - Math.cos(yaw) * 3;
    if (nearestTrail(domain, bx, bz, undefined, 12)) {
      bx = station.x - nx * 9 + Math.sin(yaw) * 7;
      bz = station.z - nz * 9 + Math.cos(yaw) * 7;
    }
    const boardY = heightAt(bx, bz);
    const board = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.02, 0.18), new THREE.MeshStandardMaterial({ map: boardTexture(station, domain.sectorById[station.sectorId].name), roughness: 0.55, metalness: 0.1, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.04 }));
    const boardGroup = new THREE.Group();
    boardGroup.position.set(bx, boardY, bz);
    boardGroup.rotation.y = Math.PI;
    board.position.y = 2.35;
    boardGroup.add(board);
    for (const sx of [-1.9, 1.9]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.0, 0.18), mats.steelDark);
      post.position.set(sx, 2.0, -0.06);
      boardGroup.add(post);
    }
    group.add(boardGroup);

    // Chalets du village.
    const maxChalets = lowPower ? 6 : 9;
    let placed = 0;
    for (const [oa, ob] of offsets) {
      if (placed >= maxChalets) break;
      const x = station.x + nx * oa - Math.sin(yaw) * ob;
      const z = station.z + nz * oa - Math.cos(yaw) * ob;
      if (Math.hypot(x - gx, z - gz) < 12.5) continue;
      if (Math.hypot(x - station.x, z - station.z) < 10) continue;
      if (nearestTrail(domain, x, z, undefined, 13)) continue;
      const face = Math.atan2(station.x - x, station.z - z);
      const scale = 0.86 + ((placed * 37) % 10) * 0.032;
      addChalet(x, z, face, scale, placed % 2 === 0);
      placed++;
    }

    // Lampadaires du village (allumés la nuit).
    const lampCount = lowPower ? 2 : 4;
    for (let i = 0; i < lampCount; i++) {
      const a = (i / lampCount) * Math.PI * 2 + 0.6;
      const lx = station.x + Math.cos(a) * 13;
      const lz = station.z + Math.sin(a) * 13;
      if (nearestTrail(domain, lx, lz, undefined, 8)) continue;
      const ly = heightAt(lx, lz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 4.4, 6), mats.steelDark);
      pole.position.set(lx, ly + 2.2, lz);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), mats.lamp);
      head.position.set(lx, ly + 4.5, lz);
      group.add(pole, head);
    }
  }

  // ── 4. Ruban de la piste courante ───────────────────────────────────────────
  let ribbon: THREE.Mesh | null = null;
  let currentTrailId = '';
  const ribbonMat = new THREE.MeshBasicMaterial({
    color: '#2f7cf6',
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const buildRibbon = (trail: Trail): void => {
    if (ribbon) {
      group.remove(ribbon);
      ribbon.geometry.dispose();
      ribbon = null;
    }
    if (trail.id === 'combe-du-chamois') return; // la piste signature est déjà peinte dans le relief
    const hw = trailHalfWidth(trail) + 0.8;
    const steps = lowPower ? 28 : 46;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const pt = trailPointAt(trail, i / steps);
      const nx = Math.cos(pt.yaw);
      const nz = -Math.sin(pt.yaw);
      const lx = pt.x - nx * hw;
      const lz = pt.z - nz * hw;
      const rx = pt.x + nx * hw;
      const rz = pt.z + nz * hw;
      positions.push(lx, heightAt(lx, lz) + 0.17, lz, rx, heightAt(rx, rz) + 0.17, rz);
      if (i < steps) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    ribbonMat.color.set(DIFFICULTIES[trail.difficulty].color);
    ribbonMat.opacity = trail.difficulty === 'black' ? 0.09 : 0.12;
    ribbon = new THREE.Mesh(geo, ribbonMat);
    ribbon.renderOrder = 3;
    ribbon.frustumCulled = false;
    ribbon.userData.noMerge = true; // recréé à chaque changement de piste
    group.add(ribbon);
  };

  // Panneau dynamique de la piste courante.
  const startCanvas = document.createElement('canvas');
  startCanvas.width = 896;
  startCanvas.height = 504;
  const startCtx = startCanvas.getContext('2d');
  const startTex = new THREE.CanvasTexture(startCanvas);
  startTex.colorSpace = THREE.SRGBColorSpace;
  startTex.anisotropy = 4;
  const startBoard = new THREE.Mesh(new THREE.BoxGeometry(3.7, 2.08, 0.14), new THREE.MeshStandardMaterial({ map: startTex, roughness: 0.52, metalness: 0.12, emissive: new THREE.Color('#ffffff'), emissiveMap: startTex, emissiveIntensity: 0.12 }));
  const startPanel = new THREE.Group();
  startPanel.add(startBoard);
  for (const sx of [-1.55, 1.55]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.0, 0.16), mats.steelDark);
    post.position.set(sx, -0.55, -0.05);
    startPanel.add(post);
  }
  startPanel.visible = false;
  startPanel.userData.noMerge = true; // panneau dynamique déplacé selon la piste
  group.add(startPanel);

  const drawStartPanel = (trail: Trail): void => {
    if (!startCtx) return;
    const ctx = startCtx;
    const w = 896;
    const h = 504;
    const info = DIFFICULTIES[trail.difficulty];
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(8, 21, 35, 0.97)';
    roundRect(ctx, 0, 0, w, h, 30);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = info.color;
    roundRect(ctx, 30, 30, 92, 92, 20);
    ctx.fill();
    ctx.fillStyle = trail.difficulty === 'yellow' ? '#1b1404' : '#ffffff';
    ctx.font = `800 66px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(info.badge, 76, 78);
    ctx.textAlign = 'left';
    ctx.fillStyle = info.color;
    ctx.font = `800 30px ${FONT_DISPLAY}`;
    ctx.fillText(`PISTE ${info.short} · ${trail.groomed ? 'DAMÉE' : 'ITINÉRAIRE'}`, 144, 52);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 62px ${FONT_DISPLAY}`;
    ctx.fillText(trail.name.toUpperCase(), 144, 104);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(30, 144);
    ctx.lineTo(w - 30, 144);
    ctx.stroke();
    const stats: Array<[string, string]> = [
      ['LONGUEUR', `${(trail.length / 1000).toFixed(2).replace('.', ',')} KM`],
      ['DÉNIVELÉ', `${Math.round(trail.drop)} M`],
      ['PENTE MOY.', `${Math.round(trail.avgSlope)}°`],
      ['SECTEUR', domain.sectorById[trail.sectorId].shortName.toUpperCase()],
    ];
    stats.forEach(([label, value], i) => {
      const x = 34 + i * 210;
      ctx.fillStyle = '#8fa9c2';
      ctx.font = `700 21px ${FONT_UI}`;
      ctx.fillText(label, x, 184);
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 46px ${FONT_DISPLAY}`;
      ctx.fillText(value, x, 232);
    });
    ctx.fillStyle = '#a9c1d8';
    ctx.font = `600 24px ${FONT_UI}`;
    ctx.fillText(`DÉPART · ${trail.startName}`, 34, 304);
    ctx.fillStyle = '#a9c1d8';
    ctx.fillText(`ARRIVÉE · ${trail.endName}`, 34, 344);
    ctx.fillStyle = '#8fa9c2';
    ctx.font = `600 21px ${FONT_UI}`;
    ctx.fillText(`Remontée conseillée : ${domain.liftById[trail.liftId]?.name ?? '—'}`, 34, 396);
    // Mini profil altimétrique.
    ctx.strokeStyle = info.color;
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const sx0 = 40;
    const sy0 = 470;
    const sw = w - 80;
    const sh = 52;
    trail.points.forEach((p, i) => {
      const px = sx0 + (i / (trail.points.length - 1)) * sw;
      const py = sy0 - (p.y - trail.points[trail.points.length - 1].y) / Math.max(1, trail.drop) * sh;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    startTex.needsUpdate = true;
  };

  // ── 5. Damageuses animées ───────────────────────────────────────────────────
  interface GroomerRig {
    group: THREE.Group;
    trail: Trail;
    offset: number;
    speed: number;
    goingUp: boolean;
    lastU: number;
  }
  const groomerRigs: GroomerRig[] = [];
  const firstOf = (sector: string, diff: string): Trail | undefined => domain.trails.find((t) => t.sectorId === sector && t.difficulty === diff && t.id !== 'combe-du-chamois');
  const groomerTrails = [
    domain.trailById['combe-du-chamois'],
    firstOf('arolles', 'blue'),
    firstOf('cristaux', 'blue'),
    firstOf('valmont', 'red'),
  ].filter((t): t is Trail => Boolean(t));
  const buildGroomer = (): THREE.Group => {
    const g = new THREE.Group();
    for (const sx of [-0.82, 0.82]) {
      const track = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.62, 3.5), mats.dark);
      track.position.set(sx, 0.33, 0);
      g.add(track);
    }
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.95, 3.4), mats.orange);
    body.position.set(0, 1.02, -0.1);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.72, 1.05, 1.35), mats.glass);
    cab.position.set(0, 1.92, 0.45);
    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.16, 1.5), mats.orange);
    cabRoof.position.set(0, 2.5, 0.45);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.55, 0.26), mats.steel);
    blade.position.set(0, 0.55, 2.12);
    const bladeArm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.32, 0.9), mats.steelDark);
    bladeArm.position.set(0, 0.6, 1.6);
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.3, 8), mats.beacon);
    beacon.position.set(0, 2.72, 0.2);
    beacon.userData.noMerge = true; // clignote (échelle animée) dans update()
    g.add(body, cab, cabRoof, blade, bladeArm, beacon);
    for (const sx of [-0.62, 0.62]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), mats.lamp);
      lamp.position.set(sx, 1.15, 1.68);
      g.add(lamp);
    }
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    // Caisse de la dameuse fusionnée en 1 maillage cuit (+ phare et gyrophare séparés).
    mergeRigidGroup(g, { name: 'dameuse', coarse: true, castShadow: false, receiveShadow: true });
    g.userData.noMerge = true; // groupe déplacé sur la piste
    return g;
  };
  groomerTrails.forEach((trail, i) => {
    const g = buildGroomer();
    group.add(g);
    groomerRigs.push({ group: g, trail, offset: i * 0.27 + 0.12, speed: 0.011 + i * 0.002, goingUp: true, lastU: -1 });
  });

  // ── 6. Balise GPS ───────────────────────────────────────────────────────────
  const gpsGroup = new THREE.Group();
  const gpsBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 1.1, 30, 14, 1, true),
    new THREE.MeshBasicMaterial({ color: '#ff8a3d', transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false }),
  );
  gpsBeam.position.y = 15;
  const gpsRing = new THREE.Mesh(
    new THREE.TorusGeometry(3.2, 0.16, 8, 28),
    new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.85, depthWrite: false }),
  );
  gpsRing.rotation.x = Math.PI / 2;
  gpsRing.position.y = 0.5;
  gpsGroup.add(gpsBeam, gpsRing);
  gpsGroup.visible = false;
  gpsGroup.userData.noMerge = true; // balise basculée / animée
  group.add(gpsGroup);

  // ── Mise à jour ─────────────────────────────────────────────────────────────
  let lastNight = -1;
  const updateCarrier = (rig: CarrierRig, time: number): void => {
    const { lift, body, glass, count } = rig;
    const yaw = Math.atan2(lift.top.x - lift.base.x, lift.top.z - lift.base.z);
    const nx = Math.cos(yaw);
    const nz = -Math.sin(yaw);
    const speed = lift.length / Math.max(1, lift.duration);
    const surface = lift.type === 'surface';
    for (let i = 0; i < count; i++) {
      const phase = (((time * speed + (i * lift.length) / count) % lift.length) + lift.length) % lift.length / lift.length;
      const up = i % 2 === 0;
      const t = up ? phase : 1 - phase;
      const side = up ? 1 : -1;
      const pt = liftPointAt(lift, t);
      const lateral = surface ? 0 : 2.1;
      const x = pt.x + nx * side * lateral;
      const z = pt.z + nz * side * lateral;
      const bodyY = surface ? pt.y + 1.3 : pt.y;
      dummy.position.set(x, bodyY, z);
      dummy.rotation.set(0, up ? pt.yaw : pt.yaw + Math.PI, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      body.setMatrixAt(i, dummy.matrix);
      if (glass) {
        dummy.position.set(x, bodyY + (lift.type === 'cablecar' ? 0.28 : 0.2), z);
        dummy.updateMatrix();
        glass.setMatrixAt(i, dummy.matrix);
      }
    }
    body.instanceMatrix.needsUpdate = true;
    if (glass) glass.instanceMatrix.needsUpdate = true;
  };

  const update = (time: number, night: number): void => {
    for (const rig of carrierRigs) updateCarrier(rig, time);

    // Damageuses : aller-retour lent sur leur piste.
    for (const g of groomerRigs) {
      const raw = (time * g.speed + g.offset) % 2;
      const up = raw <= 1;
      const u = up ? raw : 2 - raw;
      const pt = trailPointAt(g.trail, 0.08 + u * 0.76);
      const y = heightAt(pt.x, pt.z);
      g.group.position.set(pt.x, y + 0.04, pt.z);
      g.group.rotation.y = pt.yaw + (up ? Math.PI : 0);
      g.goingUp = up;
      g.lastU = u;
      const blink = 0.55 + 0.45 * Math.sin(time * 5.6 + g.offset * 30);
      g.group.children.forEach((c) => {
        const mesh = c as THREE.Mesh;
        if (mesh.material === mats.beacon) mesh.scale.setScalar(0.85 + blink * 0.3);
      });
    }

    // Fumée des cheminées.
    for (const s of smokes) {
      const phase = (time * 0.11 + s.phase) % 1;
      const drift = phase * phase;
      s.mesh.position.set(s.origin.x + drift * 4.2 + Math.sin(time * 0.7 + s.phase * 9) * 0.4 * phase, s.origin.y + phase * 7.5 - phase * phase, s.origin.z - drift * 1.8);
      s.mesh.scale.setScalar(0.3 + phase * 1.9);
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = smoothstep(0, 0.16, phase) * Math.pow(1 - phase, 1.4) * 0.3;
    }

    if (gpsGroup.visible) {
      const pulse = 0.9 + 0.12 * Math.sin(time * 3.2);
      gpsBeam.scale.set(pulse, 1, pulse);
      gpsRing.scale.setScalar(0.9 + 0.16 * Math.sin(time * 3.2 + 1));
      gpsGroup.rotation.y = time * 0.55;
    }

    if (Math.abs(night - lastNight) > 0.01) {
      lastNight = night;
      woodMat.emissiveIntensity = 0.07 + night * 2.1;
      mats.lamp.emissiveIntensity = 0.18 + night * 2.8;
    }
  };

  const setCurrentTrail = (trail: Trail): void => {
    if (trail.id === currentTrailId) return;
    currentTrailId = trail.id;
    buildRibbon(trail);
    drawStartPanel(trail);
    const hw = trailHalfWidth(trail);
    const pt = trailPointAt(trail, trail.id === 'combe-du-chamois' ? 0.02 : 0.045);
    const side = trail.id === 'combe-du-chamois' ? -1 : 1;
    const nx = Math.cos(pt.yaw) * side;
    const nz = -Math.sin(pt.yaw) * side;
    const x = pt.x + nx * (hw + 3.4);
    const z = pt.z + nz * (hw + 3.4);
    startPanel.position.set(x, heightAt(x, z) + 2.55, z);
    startPanel.rotation.y = pt.yaw + Math.PI;
    startPanel.visible = true;
  };

  const setGps = (dest: GpsDestination | null): void => {
    if (!dest) {
      gpsGroup.visible = false;
      return;
    }
    gpsGroup.position.set(dest.x, heightAt(dest.x, dest.z) + 0.2, dest.z);
    gpsGroup.visible = true;
  };

  // Fusion de tout le statique (villages, gares, bâtiments, panneaux) : InstancedMesh,
  // véhicules, dameuses, balise GPS, ruban, panneau dynamique et fumées restent à part.
  mergeRigidGroup(group, {
    name: 'domaine',
    keepColors: new Set<THREE.Material>([mats.glass, mats.cabinGlass]),
  });

  return { group, colliders, update, setCurrentTrail, setGps };
}
