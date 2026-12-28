import * as THREE from 'three';
import type { Heightfield } from '../world/Heightfield';
import { DIFFICULTY_META, TRAIL_TYPE_LABEL, type TrailDef, type TrailsNetwork } from '../world/Trails';
import { clamp } from '../world/Random';
import { Kit } from './Kit';

/** Point de depart d'activite ou planter un drapeau. */
export interface FlagSpot {
  x: number;
  z: number;
  yaw: number;
  discipline?: string;
}

const FLAG_COLOR: Record<string, number> = {
  ski: 0xd8452e,
  snowboard: 0x7a4fd0,
  wingsuit: 0x2b6fb3,
  paraglider: 0xff8a2a,
  sled: 0x2fa84f,
  snowmobile: 0xe0ad19,
};

// ---------------------------------------------------------------- atlas de panneaux

const ATLAS_W = 4096;
const ATLAS_H = 2040;
const CELL_W = 256;
const CELL_H = 120;
const COLS = 16;
const ROWS = 17;
const CELLS = COLS * ROWS;

interface UvBox {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

function cellUv(cell: number): UvBox {
  const col = cell % COLS;
  const row = Math.floor(cell / COLS);
  const x0 = col * CELL_W;
  const y0 = row * CELL_H;
  return { u0: x0 / ATLAS_W, v0: 1 - (y0 + CELL_H) / ATLAS_H, u1: (x0 + CELL_W) / ATLAS_W, v1: 1 - y0 / ATLAS_H };
}

/** Dessine le panneau d'une piste dans une cellule (nom, couleur, type, fleches). */
function drawCell(c: CanvasRenderingContext2D, cell: number, trail: TrailDef): void {
  const x0 = (cell % COLS) * CELL_W;
  const y0 = Math.floor(cell / COLS) * CELL_H;
  const meta = DIFFICULTY_META[trail.difficulty];
  c.save();
  c.translate(x0, y0);
  // Fond.
  c.fillStyle = '#0e1b2e';
  c.fillRect(0, 0, CELL_W, CELL_H);
  c.fillStyle = meta.color;
  c.fillRect(0, 0, 34, CELL_H);
  c.fillStyle = 'rgba(255,255,255,0.92)';
  c.fillRect(40, 8, CELL_W - 48, 2.5);
  c.fillRect(40, CELL_H - 10.5, CELL_W - 48, 2.5);
  // Numero dans la bande de couleur.
  c.save();
  c.translate(17, CELL_H / 2);
  c.rotate(-Math.PI / 2);
  c.fillStyle = trail.difficulty === 'yellow' ? '#1c1c22' : '#ffffff';
  c.font = '800 19px system-ui, "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(`${trail.number}`, 0, 1);
  c.restore();

  // Nom (1 ou 2 lignes) + sous-titre.
  const namePart = trail.name.replace(/^\d+\s*—\s*/, '');
  const maxW = CELL_W - 54;
  let font = 27;
  c.fillStyle = '#ffffff';
  do {
    c.font = `800 ${font}px system-ui, "Segoe UI", sans-serif`;
    font -= 1;
  } while (c.measureText(namePart).width > maxW && font > 15);
  const sub = `${meta.label} · ${TRAIL_TYPE_LABEL[trail.type]} · ${Math.round(trail.length)} m`;
  c.font = '600 15px system-ui, "Segoe UI", sans-serif';
  const subW = c.measureText(sub).width;
  const arrowsW = 46;
  let lines: string[];
  if (c.measureText(namePart).width <= maxW - arrowsW) {
    lines = [namePart];
  } else {
    // Coupe au mot le plus proche du milieu.
    const words = namePart.split(' ');
    let best = 0;
    let bd = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' ');
      c.font = `800 23px system-ui, "Segoe UI", sans-serif`;
      const w = c.measureText(a).width;
      if (w <= maxW && Math.abs(w - maxW / 2) < bd) {
        bd = Math.abs(w - maxW / 2);
        best = i;
      }
    }
    lines = best > 0 ? [words.slice(0, best).join(' '), words.slice(best).join(' ')] : [namePart];
  }
  const lh = lines.length === 1 ? 0 : 26;
  const fs = lines.length === 1 ? font + 2 : 23;
  c.font = `800 ${fs}px system-ui, "Segoe UI", sans-serif`;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  const ty = lines.length === 1 ? 42 : 32;
  for (let i = 0; i < lines.length; i++) {
    let t = lines[i];
    while (c.measureText(t).width > maxW - (i === 0 && lines.length === 1 ? arrowsW : 0) && t.length > 4) t = t.slice(0, -2);
    c.fillText(t, 44, ty + i * 27 + (lh ? 0 : 0));
  }
  c.fillStyle = trail.difficulty === 'yellow' ? '#f2cf52' : '#b8c6d8';
  c.font = '600 15px system-ui, "Segoe UI", sans-serif';
  c.fillText(sub.length > 34 ? sub.slice(0, 33) + '…' : sub, 44, CELL_H - 24);
  // Fleches indiquant la direction de la piste (toujours vers l'avant).
  c.fillStyle = '#ffffff';
  const ay = CELL_H / 2;
  const ax = CELL_W - 30;
  for (const dx of [0, 15]) {
    c.beginPath();
    c.moveTo(ax - 9 + dx, ay - 13);
    c.lineTo(ax + 5 + dx, ay);
    c.lineTo(ax - 9 + dx, ay + 13);
    c.closePath();
    c.fill();
  }
  void subW;
  c.restore();
}

function buildAtlas(trails: TrailDef[]): { tex: THREE.CanvasTexture; cellOf: Map<string, number> } {
  const cv = document.createElement('canvas');
  cv.width = ATLAS_W;
  cv.height = ATLAS_H;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#0e1b2e';
  c.fillRect(0, 0, ATLAS_W, ATLAS_H);
  const cellOf = new Map<string, number>();
  // Derniere cellule : dos neutre des panneaux.
  const blank = CELLS - 1;
  {
    const x0 = (blank % COLS) * CELL_W;
    const y0 = Math.floor(blank / COLS) * CELL_H;
    c.fillStyle = '#2a3648';
    c.fillRect(x0, y0, CELL_W, CELL_H);
    c.strokeStyle = 'rgba(255,255,255,0.25)';
    c.lineWidth = 4;
    c.strokeRect(x0 + 6, y0 + 6, CELL_W - 12, CELL_H - 12);
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.font = '700 18px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('ALPINE · DOMAINE', x0 + CELL_W / 2, y0 + CELL_H / 2);
  }
  for (let i = 0; i < trails.length && i < blank; i++) {
    cellOf.set(trails[i].id, i);
    drawCell(c, i, trails[i]);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return { tex, cellOf };
}

/** Petit collecteur de quads textures (panneaux) fusionnes en un seul maillage. */
class PanelBatch {
  pos: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  /** Ajoute un panneau vertical centre en (cx, cy, cz), face a ry (normale = sin ry, 0, cos ry). */
  add(cx: number, cy: number, cz: number, ry: number, w: number, h: number, uv: UvBox): void {
    const rx = Math.cos(ry);
    const rz = -Math.sin(ry);
    const hw = w / 2;
    const hh = h / 2;
    const base = this.pos.length / 3;
    const pts: Array<[number, number, number, number, number]> = [
      [cx - rx * hw, cy - hh, cz - rz * hw, uv.u0, uv.v0],
      [cx + rx * hw, cy - hh, cz + rz * hw, uv.u1, uv.v0],
      [cx + rx * hw, cy + hh, cz + rz * hw, uv.u1, uv.v1],
      [cx - rx * hw, cy + hh, cz - rz * hw, uv.u0, uv.v1],
    ];
    for (const p of pts) {
      this.pos.push(p[0], p[1], p[2]);
      this.uv.push(p[3], p[4]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  build(tex: THREE.CanvasTexture): THREE.Mesh | null {
    if (this.pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide, toneMapped: false }));
    m.name = 'trail-panels';
    return m;
  }
}

// ---------------------------------------------------------------- trace echantillonnee

function trailAt(t: TrailDef, s: number): { x: number; y: number; z: number; yaw: number; next: number } {
  const pts = t.points;
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (s <= acc + d || i === pts.length - 2) {
      const u = clamp((s - acc) / Math.max(1e-3, d), 0, 1);
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, yaw: Math.atan2(b.x - a.x, b.z - a.z), next: i + 1 };
    }
    acc += d;
  }
  const p = pts[pts.length - 1];
  return { x: p.x, y: p.y, z: p.z, yaw: 0, next: pts.length - 1 };
}

// ---------------------------------------------------------------- dameuse

interface Snowcat {
  trail: TrailDef;
  s: number;
  speed: number;
  group: THREE.Group;
  light: THREE.PointLight;
  beacon: THREE.Mesh | THREE.Object3D | null;
  rib: THREE.BufferGeometry;
  ribPos: Float32Array;
  ribMesh: THREE.Mesh;
  samples: number;
}

const RIB_STEP = 4.5;
const RIB_MAX = 320;

function stripeTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#e8f1fb';
  c.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 64; i += 8) {
    c.fillStyle = '#b9cbe0';
    c.fillRect(i, 0, 3, 64);
    c.fillStyle = '#ffffff';
    c.fillRect(i + 4, 0, 2, 64);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildSnowcat(): { group: THREE.Group; beacon: THREE.Object3D | null } {
  const k = new Kit();
  // Chenilles caoutchouc et châssis orange.
  for (const sx of [-1, 1]) {
    k.box(0.62, 0.95, 4.7, 0x22262b, sx * 1.18, 0.62, -0.1);
    k.box(0.66, 0.3, 4.4, 0x15181b, sx * 1.18, 1.0, -0.1);
  }
  k.box(2.35, 0.72, 4.5, 0xd8551f, 0, 1.28, 0);
  k.box(2.4, 0.16, 4.2, 0x1c1f24, 0, 0.95, 0);
  // Cabine vitree et lumiere de travail.
  k.box(1.95, 1.35, 1.95, 0xe9edf0, 0, 2.28, -0.35);
  k.box(1.98, 0.14, 1.98, 0xd8551f, 0, 2.99, -0.35);
  k.box(1.55, 0.68, 0.08, 0xffe2a6, 0, 2.38, 0.64, 0, 0, 0, true);
  k.box(1.55, 0.62, 0.08, 0x2a3c50, 0, 2.36, -1.34);
  for (const sx of [-1, 1]) {
    k.box(0.08, 0.62, 1.3, 0xffe2a6, sx * 0.99, 2.38, -0.35, 0, 0, 0, true);
    k.box(0.08, 0.68, 0.08, 0x2a3c50, sx * 0.99, 2.38, 0.2);
  }
  // Lame niveleuse a l'avant et fraise a l'arriere.
  k.box(4.5, 0.95, 0.28, 0xb9c0c8, 0, 0.78, 3.05, 0, 0, -0.16);
  k.box(4.5, 0.16, 0.42, 0x7f8791, 0, 0.32, 3.12);
  for (const sx of [-1, 1]) {
    k.box(0.2, 0.2, 1.2, 0x4a515c, sx * 1.0, 1.05, 2.2, sx * 0.12);
    k.box(0.16, 0.9, 0.16, 0x4a515c, sx * 1.25, 1.2, 3.0);
  }
  k.box(3.6, 0.55, 1.3, 0x8a9199, 0, 0.85, -2.9);
  k.box(3.6, 0.18, 0.18, 0x5a6068, 0, 0.45, -3.45);
  for (const sx of [-1, 1]) k.box(0.16, 0.55, 1.5, 0x4a515c, sx * 1.4, 0.95, -2.4);
  // Gyrophare, pots d'echappement, phares.
  k.cyl(0.2, 0.22, 0.14, 0x2a2e33, 0.55, 3.13, -0.35);
  k.sphere(0.22, 0xff9a1a, 0.55, 3.36, -0.35, true, 1, 1.25, 1, 8);
  k.cyl(0.08, 0.08, 0.9, 0x8a9199, -0.7, 3.35, -0.6, 0, 0, 0, false, 6);
  for (const sx of [-1, 1]) k.sphere(0.17, 0xfff2c0, sx * 0.75, 1.55, 2.36, true, 1, 1, 0.6, 6);
  k.box(1.7, 0.08, 0.5, 0x2a2e33, 0, 3.12, 0.5);
  const group = k.build('snowcat');
  k.dispose();
  const light = new THREE.PointLight(0xff8a1a, 0, 32, 1.6);
  light.position.set(0.55, 3.6, -0.35);
  group.add(light);
  return { group, beacon: null };
}

function makeRibbon(t: TrailDef): { geo: THREE.BufferGeometry; pos: Float32Array; mesh: THREE.Mesh } {
  const n = RIB_MAX;
  const pos = new Float32Array(n * 8 * 3);
  const uv = new Float32Array(n * 8 * 2);
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    // 4 sommets par voie (bord gauche, bord droit), 2 voies.
    for (let k = 0; k < 8; k++) {
      uv[(i * 8 + k) * 2] = k % 2;
      uv[(i * 8 + k) * 2 + 1] = (i * RIB_STEP) / 3;
    }
    if (i < n - 1) {
      for (let lane = 0; lane < 2; lane++) {
        const a = i * 8 + lane * 2;
        const b = a + 1;
        const c = a + 8;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.setDrawRange(0, 0);
  const mat = new THREE.MeshBasicMaterial({
    map: stripeTexture(),
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'fresh-tracks';
  void t;
  return { geo, pos, mesh };
}

// ---------------------------------------------------------------- vues de balisage

/** Balisage reel des pistes : panneaux, bifurcations, piquets, jalons, filets, drapeaux, dameuses. */
export class TrailViews {
  readonly group = new THREE.Group();
  private readonly cats: Snowcat[] = [];

  constructor(scene: THREE.Scene, hf: Heightfield, net: TrailsNetwork, flags: FlagSpot[]) {
    this.group.name = 'trail-views';
    scene.add(this.group);
    const trails = net.trails;
    const { tex, cellOf } = buildAtlas(trails);
    const blankUv = cellUv(CELLS - 1);
    const batch = new PanelBatch();

    // 1) Panneaux de depart : sur le cote gauche du depart, face aux skieurs qui arrivent.
    const postMats: Array<{ x: number; y: number; z: number; h: number }> = [];
    for (const t of trails) {
      const p0 = t.points[0];
      const p1 = t.points[Math.min(t.points.length - 1, 1)];
      const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
      const lx = -Math.cos(yaw) * 3.4;
      const lz = Math.sin(yaw) * 3.4;
      const px = p0.x + lx;
      const pz = p0.z + lz;
      const gy = Math.max(p0.y, hf.heightAt(px, pz));
      const ry = yaw + Math.PI;
      const cell = cellOf.get(t.id) ?? 0;
      batch.add(px, gy + 2.15, pz, ry, 3.5, 1.64, cellUv(cell));
      batch.add(px, gy + 2.15, pz, ry + Math.PI, 3.5, 1.64, blankUv);
      postMats.push({ x: px - Math.cos(ry) * 1.3, y: gy, z: pz + Math.sin(ry) * 1.3, h: 3.1 });
      postMats.push({ x: px + Math.cos(ry) * 1.3, y: gy, z: pz - Math.sin(ry) * 1.3, h: 3.1 });
    }

    // 2) Panneaux de bifurcation : indiquent la piste rejointe.
    for (const t of trails) {
      const j = t.junction;
      if (!j) continue;
      const target = net.get(j.to);
      if (!target) continue;
      const cell = cellOf.get(target.id);
      if (cell === undefined) continue;
      // Direction d'arrivee : du point precedent vers la bifurcation.
      let i = t.points.length - 1;
      for (let k = 0; k < t.points.length; k++) {
        if (Math.abs(t.points[k].x - j.x) < 0.05 && Math.abs(t.points[k].z - j.z) < 0.05) {
          i = k;
          break;
        }
      }
      const prev = t.points[Math.max(0, i - 1)];
      const inYaw = Math.atan2(j.x - prev.x, j.z - prev.z);
      const ry = inYaw + Math.PI;
      const ox = -Math.cos(inYaw) * 3.6;
      const oz = Math.sin(inYaw) * 3.6;
      const px = j.x + ox;
      const pz = j.z + oz;
      const gy = Math.max(j.y, hf.heightAt(px, pz));
      batch.add(px, gy + 2.0, pz, ry, 2.9, 1.36, cellUv(cell));
      batch.add(px, gy + 2.0, pz, ry + Math.PI, 2.9, 1.36, blankUv);
      postMats.push({ x: px, y: gy, z: pz, h: 2.9 });
    }

    const panels = batch.build(tex);
    if (panels) this.group.add(panels);

    // Poteaux en bois des panneaux (instancies).
    if (postMats.length > 0) {
      const postGeo = new THREE.CylinderGeometry(0.075, 0.09, 1, 6);
      postGeo.translate(0, 0.5, 0);
      const postMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.9 });
      const posts = new THREE.InstancedMesh(postGeo, postMat, postMats.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      const p = new THREE.Vector3();
      for (let i = 0; i < postMats.length; i++) {
        const pm = postMats[i];
        m.compose(p.set(pm.x, pm.y - 0.3, pm.z), q, s.set(1, pm.h + 0.3, 1));
        posts.setMatrixAt(i, m);
      }
      posts.castShadow = true;
      posts.name = 'trail-panel-posts';
      this.group.add(posts);
    }

    // 3) Piquets de bord, jalons, filets : listes puis maillages instancies.
    const poles: number[] = [];
    const markers: number[] = [];
    const nets: Array<{ x: number; y: number; z: number; yaw: number; len: number; tilt: number }> = [];
    const netPosts: number[] = [];
    for (const t of trails) {
      const pts = t.points;
      const half = t.width / 2 + 0.7;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        const c = pts[Math.max(0, i - 1)];
        const dx = b.x - c.x;
        const dz = b.z - c.z;
        const dl = Math.hypot(dx, dz) || 1;
        const rx = dz / dl;
        const rz = -dx / dl;
        const yaw = Math.atan2(dx, dz);
        const ds = Math.hypot(b.x - a.x, b.z - a.z);
        const slope = ds > 0.1 && b !== a ? (a.y - b.y) / ds : 0;
        if (t.type === 'itinerary') {
          // Jalons tous les 100 m (pas de 22 m : un point sur cinq).
          if (i % 5 === 0) markers.push(a.x + rx * (half - 0.35), a.y, a.z + rz * (half - 0.35));
        } else {
          if (i % 2 === 0) {
            poles.push(a.x + rx * half, a.y, a.z + rz * half);
            poles.push(a.x - rx * half, a.y, a.z - rz * half);
          }
          // Passage raide (> ~27 deg) : filet de securite des deux cotes.
          if (slope > 0.5 && i < pts.length - 1) {
            for (const side of [-1, 1]) {
              const off = half + 0.55;
              const mx = (a.x + b.x) / 2 + rx * side * off;
              const mz = (a.z + b.z) / 2 + rz * side * off;
              const my = (a.y + b.y) / 2;
              nets.push({ x: mx, y: my, z: mz, yaw, len: ds + 0.3, tilt: -Math.atan2(b.y - a.y, ds) });
              if (i % 2 === 0) netPosts.push(mx, my, mz);
            }
          }
        }
      }
    }
    this.addInstances(poles, 'trail-poles', 0.045, 1.55, 0.055, 0xd85a1a, 6);
    this.addInstances(markers, 'trail-markers', 0.05, 2.3, 0.07, 0xe0ad19, 6, true);
    if (nets.length > 0) {
      const netGeo = new THREE.BoxGeometry(1, 1, 1);
      const netMat = new THREE.MeshStandardMaterial({ color: 0xe0621c, roughness: 0.7, transparent: true, opacity: 0.82 });
      const nm = new THREE.InstancedMesh(netGeo, netMat, nets.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      for (let i = 0; i < nets.length; i++) {
        const n = nets[i];
        e.set(n.tilt, n.yaw, 0, 'YXZ');
        q.setFromEuler(e);
        m.compose(p.set(n.x, n.y + 0.6, n.z), q, s.set(0.07, 1.15, n.len));
        nm.setMatrixAt(i, m);
      }
      nm.castShadow = true;
      nm.name = 'trail-nets';
      this.group.add(nm);
      this.addInstances(netPosts, 'trail-net-posts', 0.06, 1.35, 0.06, 0x3a3f47, 6);
    }

    // 4) Drapeaux de depart des activites.
    if (flags.length > 0) {
      const fk = new Kit();
      for (const f of flags) {
        const col = FLAG_COLOR[f.discipline ?? 'ski'] ?? 0xd8452e;
        fk.cyl(0.06, 0.08, 4.6, 0x9aa3ad, f.x, 1.9, f.z, 0, 0, 0, false, 6);
        fk.box(1.35, 0.8, 0.05, col, f.x + 0.72 * Math.cos(f.yaw), 3.85, f.z - 0.72 * Math.sin(f.yaw), f.yaw);
        fk.box(0.34, 0.34, 0.07, 0xffffff, f.x + 0.5 * Math.cos(f.yaw), 3.95, f.z - 0.5 * Math.sin(f.yaw), f.yaw);
      }
      const fg = fk.build('activity-flags');
      fk.dispose();
      this.group.add(fg);
    }

    // 5) Dameuses sur pistes damees + traces fraiches.
    const groomed = trails.filter((t) => t.type === 'groomed' && t.length > 420 && t.points.length >= 18);
    const picks: Array<[number, number]> = [
      [Math.floor(groomed.length * 0.18), 0.12],
      [Math.floor(groomed.length * 0.62), 0.3],
    ];
    for (const [idx, startU] of picks) {
      const t = groomed[idx % Math.max(1, groomed.length)];
      if (!t) continue;
      const { group, beacon } = buildSnowcat();
      this.group.add(group);
      const light = group.children.find((c) => (c as THREE.PointLight).isPointLight) as THREE.PointLight | undefined;
      const rib = makeRibbon(t);
      this.group.add(rib.mesh);
      const cat: Snowcat = {
        trail: t,
        s: t.length * startU,
        speed: 1.5,
        group,
        light: light ?? new THREE.PointLight(0xff8a1a, 0, 30, 1.6),
        beacon,
        rib: rib.geo,
        ribPos: rib.pos,
        ribMesh: rib.mesh,
        samples: 0,
      };
      this.cats.push(cat);
      this.updateSnowcat(cat, 0, 0);
    }
  }

  private addInstances(arr: number[], name: string, rTop: number, h: number, rBot: number, color: number, radial: number, band = false): void {
    const n = Math.floor(arr.length / 3);
    if (n === 0) return;
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, radial);
    geo.translate(0, h / 2, 0);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < n; i++) {
      p.set(arr[i * 3], arr[i * 3 + 1] - 0.25, arr[i * 3 + 2]);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.castShadow = false;
    mesh.name = name;
    this.group.add(mesh);
    if (band) {
      // Bandeau sombre au sommet des jalons.
      const bandGeo = new THREE.CylinderGeometry(rTop + 0.015, rTop + 0.015, 0.22, radial);
      bandGeo.translate(0, h + 0.11, 0);
      const bm = new THREE.InstancedMesh(bandGeo, new THREE.MeshStandardMaterial({ color: 0x1c1c22, roughness: 0.8 }), n);
      for (let i = 0; i < n; i++) {
        p.set(arr[i * 3], arr[i * 3 + 1] - 0.25, arr[i * 3 + 2]);
        m.compose(p, q, s);
        bm.setMatrixAt(i, m);
      }
      this.group.add(bm);
    }
  }

  /** Avance une dameuse et met a jour ses traces fraiches. */
  private updateSnowcat(cat: Snowcat, dt: number, time: number): void {
    const t = cat.trail;
    const span = Math.max(20, t.length - 25);
    cat.s += cat.speed * dt;
    if (cat.s > span) cat.s = 6;
    const cur = trailAt(t, cat.s);
    const ahead = trailAt(t, Math.min(span, cat.s + 3));
    cat.group.position.set(cur.x, cur.y - 0.02, cur.z);
    cat.group.rotation.order = 'YXZ';
    cat.group.rotation.y = ahead.yaw;
    cat.group.rotation.x = -Math.atan2(ahead.y - cur.y, Math.hypot(ahead.x - cur.x, ahead.z - cur.z));
    // Gyrophare clignotant + lumiere orange.
    const pulse = 0.5 + 0.5 * Math.max(0, Math.sin(time * 7 + cat.trail.number));
    cat.light.intensity = 2.5 + pulse * 9;
    void cat.beacon;

    // Ruban de traces fraiches : de 0 jusqu'a la dameuse.
    const n = Math.min(RIB_MAX, Math.floor(cat.s / RIB_STEP) + 1);
    const arr = cat.ribPos;
    for (let i = 0; i < n; i++) {
      const s = Math.min(cat.s, i * RIB_STEP);
      const p = trailAt(t, s);
      const q = trailAt(t, Math.min(span, s + 2));
      const rx = Math.cos(q.yaw);
      const rz = -Math.sin(q.yaw);
      const o = i * 24;
      // Voie 1 : [-1.05, -0.05], voie 2 : [0.05, 1.05].
      const lanes: Array<[number, number]> = [
        [-1.05, -0.05],
        [0.05, 1.05],
      ];
      let k = 0;
      for (const [l, r] of lanes) {
        arr[o + k * 3] = p.x + rx * l;
        arr[o + k * 3 + 1] = p.y + 0.1;
        arr[o + k * 3 + 2] = p.z + rz * l;
        k++;
        arr[o + k * 3] = p.x + rx * r;
        arr[o + k * 3 + 1] = p.y + 0.1;
        arr[o + k * 3 + 2] = p.z + rz * r;
        k++;
      }
    }
    cat.samples = n;
    (cat.rib.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    cat.rib.setDrawRange(0, Math.max(0, n - 1) * 12);
    cat.rib.boundingSphere = null;
  }

  /** Anime les dameuses. */
  update(dt: number, time: number): void {
    for (const cat of this.cats) this.updateSnowcat(cat, dt, time);
  }
}
