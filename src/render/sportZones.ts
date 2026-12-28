/**
 * Rendu 3D des zones sport : falaises et anneaux du wingsuit, belvédère, thermiques
 * particulaires et oiseaux du parapente, circuit motoneige, sentier VTT, lac gelé,
 * voie d'escalade, snowpark jouable (halfpipe + kickers) et slalom de la Combe.
 */
import * as THREE from 'three';
import { mergeRigidGroup } from './optimize';
import { COMBE_SLALOM_GATES } from '../game/courses';
import {
  LAKE,
  SNOWPARK,
  ZONES,
  iceHeightAt,
  snowparkHeightAt,
  type ClimbHold,
  type Gate,
  type Ring3D,
  type SportZone,
  type Thermal,
} from '../game/activities';
import { heightAt } from '../game/terrain';

export interface SportZonesRender {
  group: THREE.Group;
  /** Met en évidence la zone active (ou aucune). */
  setActive(zoneId: string | null): void;
  /**
   * Met à jour les portes déjà passées.
   * Clés : `zoneId` (portes principales), `zoneId#slalom`, `zoneId#rails`, ou `combe`.
   */
  setGateProgress(zoneId: string | null, passed: number): void;
  /** N'affiche qu'un jeu de portes (slalom, rails…) ou tous si null. */
  setGateFocus(zoneId: string | null, key: string | null): void;
  update(time: number, cameraPos?: THREE.Vector3): void;
  /** Nombre de zones dont la géométrie a déjà été construite (chargement paresseux). */
  builtCount(): number;
  dispose(): void;
}

interface GateMarker {
  group: THREE.Group;
  mats: THREE.MeshStandardMaterial[];
  baseColors: number[];
  passedColor: number;
  wasPassed: boolean | null;
}

interface Pulse {
  obj: THREE.Object3D;
  baseScale: number;
  amp: number;
  speed: number;
  phase: number;
}

interface ZoneRig {
  group: THREE.Group;
  mats: THREE.MeshStandardMaterial[];
  baseEmissive: number[];
  gateSets: Record<string, GateMarker[]>;
  accent: THREE.Material | null;
}

interface Shared {
  rock: THREE.MeshStandardMaterial;
  rockDark: THREE.MeshStandardMaterial;
  snow: THREE.MeshStandardMaterial;
  cream: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
}

interface ThermalStream {
  points: THREE.Points;
  positions: Float32Array;
  seeds: Array<{ angle: number; rad: number; phase: number; speedY: number; wob: number }>;
  cx: number;
  cz: number;
  baseY: number;
  r: number;
  height: number;
  spin: number;
}

interface ThermalClouds {
  points: THREE.Points;
  positions: Float32Array;
  seeds: Array<{
    cx: number;
    cz: number;
    baseY: number;
    r: number;
    height: number;
    phase: number;
    speed: number;
    size: number;
    angle: number;
  }>;
}

interface BirdRig {
  group: THREE.Group;
  wingL: THREE.Object3D;
  wingR: THREE.Object3D;
  cx: number;
  cz: number;
  baseY: number;
  radius: number;
  speed: number;
  phase: number;
  climb: number;
  flap: number;
}

interface WindRibbon {
  line: THREE.LineSegments;
  pos: Float32Array;
  seeds: Array<{ ox: number; oz: number; oy: number; phase: number; len: number; speed: number }>;
  cx: number;
  cz: number;
  baseY: number;
  dirX: number;
  dirZ: number;
  travel: number;
}

interface ClimbTarget {
  primary: THREE.Mesh;
  alt: THREE.Mesh;
  primaryMat: THREE.MeshBasicMaterial;
  altMat: THREE.MeshBasicMaterial;
  local: Array<{ p: [number, number, number]; a: [number, number, number] | null }>;
  passed: number;
  zoneActive: boolean;
}

const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

function makeStd(color: THREE.ColorRepresentation, emissiveIntensity = 0.35, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const c = new THREE.Color(color);
  return new THREE.MeshStandardMaterial({
    color,
    emissive: c,
    emissiveIntensity,
    roughness: 0.55,
    metalness: 0.08,
    ...extra,
  });
}

function addMesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function box(parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  return addMesh(parent, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
}

function cyl(parent: THREE.Object3D, rTop: number, rBot: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0, seg = 8): THREE.Mesh {
  return addMesh(parent, new THREE.CylinderGeometry(rTop, rBot, h, seg), mat, x, y, z);
}

function bannerTexture(text: string, bg: string, fg = '#ffffff', w = 512, h = 96): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.fillStyle = fg;
  let size = Math.round(h * 0.5);
  ctx.font = `800 ${size}px ${FONT}`;
  while (ctx.measureText(text).width > w - 36 && size > 18) {
    size -= 2;
    ctx.font = `800 ${size}px ${FONT}`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function iceTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size * 0.44, size * 0.4, 14, size / 2, size / 2, size * 0.6);
  grad.addColorStop(0, '#a6e1f5');
  grad.addColorStop(0.45, '#55b7da');
  grad.addColorStop(0.82, '#287ba2');
  grad.addColorStop(1, '#114360');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Zones de glace plus claire (gelée blanche) et plaques sombres.
  for (let i = 0; i < 26; i++) {
    const x = ((i * 197) % size);
    const y = ((i * 331) % size);
    const rad = 26 + (i % 5) * 16;
    const g2 = ctx.createRadialGradient(x, y, 2, x, y, rad);
    const light = i % 3 !== 0;
    g2.addColorStop(0, light ? 'rgba(216,246,255,0.26)' : 'rgba(10,52,78,0.22)');
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  // Grandes courbes de patinage entrelacées.
  ctx.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    const cx = ((i * 149) % size);
    const cy = ((i * 257) % size);
    const rr = 34 + (i % 7) * 24;
    const a0 = (i * 0.73) % (Math.PI * 2);
    const span = 0.5 + (i % 4) * 0.28;
    ctx.strokeStyle = `rgba(240,252,255,${0.13 + (i % 5) * 0.055})`;
    ctx.lineWidth = 1.2 + (i % 3) * 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, rr, a0, a0 + span);
    ctx.stroke();
    if (i % 2 === 0) {
      ctx.strokeStyle = 'rgba(225,248,255,0.11)';
      ctx.beginPath();
      ctx.arc(cx, cy, rr + 2.2, a0 + 0.04, a0 + span + 0.04);
      ctx.stroke();
    }
  }
  // Longues rayures droites (traces de lames).
  for (let i = 0; i < 18; i++) {
    const y = (i / 18) * size + Math.sin(i * 2.1) * 10;
    ctx.strokeStyle = `rgba(255,255,255,${0.09 + (i % 4) * 0.045})`;
    ctx.lineWidth = 0.8 + (i % 3) * 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(size * 0.3, y + Math.sin(i) * 20, size * 0.66, y - Math.cos(i * 1.7) * 22, size, y + Math.sin(i * 0.7) * 10);
    ctx.stroke();
  }
  // Fissures sombres ramifiées.
  for (let i = 0; i < 10; i++) {
    let x = (i / 10) * size + 30;
    let y = (i * 173) % size;
    ctx.strokeStyle = 'rgba(8,44,66,0.26)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      const nx = x + Math.sin(i * 3 + k) * 28 + 16;
      const ny = y + Math.cos(i + k * 2) * 22;
      ctx.lineTo(nx, ny);
      if (k === 2 || k === 4) {
        ctx.moveTo(nx, ny);
        ctx.lineTo(nx + 14, ny - 18);
        ctx.moveTo(nx, ny);
      } else {
        x = nx;
        y = ny;
      }
    }
    ctx.stroke();
  }
  // Éclats de neige glacée près du bord.
  for (let i = 0; i < 160; i++) {
    const a = i * 2.399;
    const rr = size * (0.42 + ((i * 37) % 100) / 780);
    const px = size / 2 + Math.cos(a) * rr;
    const py = size / 2 + Math.sin(a) * rr;
    ctx.fillStyle = `rgba(240,250,255,${0.06 + (i % 4) * 0.035})`;
    ctx.beginPath();
    ctx.arc(px, py, 1 + (i % 3), 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function rockTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#5f6876');
  grad.addColorStop(0.5, '#4a525f');
  grad.addColorStop(1, '#3d434e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  // Taches minérales diffuses (relief de la roche).
  for (let i = 0; i < 38; i++) {
    const x = (i * 193) % size;
    const y = (i * 131) % size;
    const r = 34 + (i % 5) * 20;
    const g2 = ctx.createRadialGradient(x, y, 2, x, y, r);
    const light = i % 2 === 0;
    g2.addColorStop(0, light ? 'rgba(186,196,212,0.16)' : 'rgba(22,27,36,0.2)');
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Quelques strates discrètes et irrégulières.
  for (let i = 0; i < 26; i++) {
    const y = (i * 137) % size;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(24,28,36,0.15)' : 'rgba(205,214,226,0.06)';
    ctx.lineWidth = 1 + (i % 3);
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= size; x += 44) ctx.lineTo(x, y + Math.sin(x * 0.021 + i * 1.7) * 14);
    ctx.stroke();
  }
  // Diaclases fines.
  for (let i = 0; i < 22; i++) {
    let x = (i * 97) % size;
    let y = (i * 211) % size;
    ctx.strokeStyle = 'rgba(16,20,28,0.3)';
    ctx.lineWidth = 1 + (i % 3) * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += Math.sin(i * 2.3 + k) * 18 + 10;
      y += 18 + Math.cos(i + k) * 14;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Placages de neige sur les rebords.
  for (let i = 0; i < 24; i++) {
    const x = (i * 137) % size;
    const y = (i * 83) % size;
    const r = 10 + (i % 4) * 6;
    const g2 = ctx.createRadialGradient(x, y, 1, x, y, r);
    g2.addColorStop(0, 'rgba(235,244,255,0.5)');
    g2.addColorStop(1, 'rgba(235,244,255,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.6, 4);
  tex.anisotropy = 4;
  return tex;
}

function softDotTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(214,242,255,0.65)');
  g.addColorStop(1, 'rgba(190,230,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function puffTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const blobs: Array<[number, number, number]> = [
    [64, 68, 42],
    [42, 58, 30],
    [86, 58, 32],
    [56, 84, 28],
    [80, 82, 26],
    [64, 44, 26],
  ];
  for (const [x, y, r] of blobs) {
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.55, 'rgba(240,249,255,0.28)');
    g.addColorStop(1, 'rgba(235,245,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSportZones(lowPower = false): SportZonesRender {
  const group = new THREE.Group();
  group.name = 'zones-sport';
  const low = lowPower;
  const rigs = new Map<string, ZoneRig>();
  const activeMats: THREE.MeshStandardMaterial[] = [];
  const pulses: Pulse[] = [];
  const streams: ThermalStream[] = [];
  const cloudSets: ThermalClouds[] = [];
  const birds: BirdRig[] = [];
  const windRibbons: WindRibbon[] = [];
  let climbTarget: ClimbTarget | null = null;

  const shared: Shared = {
    rock: new THREE.MeshStandardMaterial({ color: '#59606d', roughness: 0.95, metalness: 0.02 }),
    rockDark: new THREE.MeshStandardMaterial({ color: '#3a404c', roughness: 0.96, metalness: 0.02 }),
    snow: new THREE.MeshStandardMaterial({ color: '#eef5ff', roughness: 0.86, metalness: 0 }),
    cream: new THREE.MeshStandardMaterial({ color: '#f7f3ea', roughness: 0.6, metalness: 0.02 }),
    dark: new THREE.MeshStandardMaterial({ color: '#1c2532', roughness: 0.6, metalness: 0.2 }),
    metal: new THREE.MeshStandardMaterial({ color: '#8e9aab', roughness: 0.32, metalness: 0.7 }),
    wood: new THREE.MeshStandardMaterial({ color: '#8a5a33', roughness: 0.78, metalness: 0.02 }),
  };

  function newRig(id: string): ZoneRig {
    const g = new THREE.Group();
    g.name = `zone:${id}`;
    group.add(g);
    const rig: ZoneRig = { group: g, mats: [], baseEmissive: [], gateSets: {}, accent: null };
    rigs.set(id, rig);
    return rig;
  }

  function ownMat(rig: ZoneRig, color: THREE.ColorRepresentation, emissiveIntensity = 0.45, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    const m = makeStd(color, emissiveIntensity, extra);
    rig.mats.push(m);
    rig.baseEmissive.push(emissiveIntensity);
    return m;
  }

  // ── Helpers de portiques, balises & panneaux ────────────────────────────────

  function signPost(
    rig: ZoneRig,
    text: string,
    bg: string,
    fg: string,
    x: number,
    z: number,
    towardX: number,
    towardZ: number,
    w = 4.0,
    baseY?: number,
    poleMat: THREE.Material = shared.wood,
  ): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, baseY ?? heightAt(x, z), z);
    g.rotation.y = Math.atan2(towardX - x, towardZ - z);
    rig.group.add(g);
    const h = Math.max(0.72, w * 0.2);
    const tex = bannerTexture(text, bg, fg, 512, 96);
    let signMat: THREE.MeshStandardMaterial;
    if (tex) {
      signMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: tex,
        emissiveIntensity: 0.34,
        roughness: 0.62,
        metalness: 0.05,
      });
    } else {
      signMat = makeStd(bg, 0.25);
    }
    rig.mats.push(signMat);
    rig.baseEmissive.push(0.34);
    box(g, w + 0.14, h + 0.14, 0.08, shared.dark, 0, 2.75, -0.04);
    addMesh(g, new THREE.PlaneGeometry(w, h), signMat, 0, 2.75, 0.06);
    for (const s of [-1, 1] as const) {
      cyl(g, 0.07, 0.09, 2.75, poleMat, s * (w / 2 - 0.22), 1.375, -0.05, 6);
      box(g, 0.34, 0.12, 0.34, shared.dark, s * (w / 2 - 0.22), 0.06, -0.05);
    }
    return g;
  }

  function gateFlag(
    rig: ZoneRig,
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    height = 2.6,
    poleMat: THREE.Material = shared.dark,
  ): GateMarker {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const mat = ownMat(rig, color, 0.55);
    const pole = cyl(g, 0.065, 0.085, height, poleMat, 0, height / 2, 0, 6);
    pole.castShadow = false;
    const flagGeo = new THREE.BufferGeometry();
    const w = 1.15;
    const fh = 0.7;
    flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, w, -fh * 0.12, 0, w * 0.82, -fh, 0, 0, -fh * 0.86, 0], 3));
    flagGeo.setIndex([0, 1, 2, 0, 2, 3]);
    flagGeo.computeVertexNormals();
    const flagMat = mat.clone();
    flagMat.side = THREE.DoubleSide;
    rig.mats.push(flagMat);
    rig.baseEmissive.push(0.55);
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(0.02, height - 0.08, 0);
    g.add(flag);
    box(g, 0.42, 0.12, 0.42, shared.dark, 0, 0.06, 0);
    const marker: GateMarker = {
      group: g,
      mats: [flagMat],
      baseColors: [new THREE.Color(color).getHex()],
      passedColor: new THREE.Color('#ffd166').getHex(),
      wasPassed: null,
    };
    g.userData.tintMat = flagMat;
    void mat;
    rig.group.add(g);
    return marker;
  }

  /** Portique à deux poteaux + banderole, plan perpendiculaire au sens de passage (+z local). */
  function archGate(
    rig: ZoneRig,
    x: number,
    y: number,
    z: number,
    rotationY: number,
    halfWidth: number,
    height: number,
    color: THREE.ColorRepresentation,
    label?: string,
  ): GateMarker {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotationY;
    const mat = ownMat(rig, color, 0.5);
    const poleMat = shared.cream;
    for (const side of [-1, 1] as const) {
      cyl(g, 0.085, 0.1, height, poleMat, side * halfWidth, height / 2, 0, 7);
      box(g, 0.55, 0.16, 0.55, shared.dark, side * halfWidth, 0.08, 0);
      for (const yy of [height * 0.32, height * 0.64]) {
        cyl(g, 0.12, 0.12, 0.16, mat, side * halfWidth, yy, 0, 8);
      }
    }
    box(g, halfWidth * 2 + 0.35, 0.24, 0.16, mat, 0, height - 0.06, 0);
    const bw = halfWidth * 1.72;
    const bh = 0.78;
    if (label) {
      // Deux faces distinctes pour que le texte reste lisible des deux côtés du portique.
      const tex = bannerTexture(label, '#111c2a');
      const front = new THREE.MeshStandardMaterial({
        map: tex ?? undefined,
        color: '#ffffff',
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: tex ?? undefined,
        emissiveIntensity: 0.32,
        roughness: 0.7,
        metalness: 0,
      });
      const back = front.clone();
      rig.mats.push(front, back);
      rig.baseEmissive.push(0.32, 0.32);
      const fb = addMesh(g, new THREE.PlaneGeometry(bw, bh), front, 0, height - 0.58, 0.09);
      fb.castShadow = false;
      const bb = addMesh(g, new THREE.PlaneGeometry(bw, bh), back, 0, height - 0.58, -0.09);
      bb.rotation.y = Math.PI;
      bb.castShadow = false;
    } else {
      const bannerMat = mat.clone();
      bannerMat.side = THREE.DoubleSide;
      rig.mats.push(bannerMat);
      rig.baseEmissive.push(0.5);
      const banner = addMesh(g, new THREE.PlaneGeometry(bw, bh), bannerMat, 0, height - 0.58, 0.02);
      banner.castShadow = false;
    }
    for (const side of [-1, 1] as const) {
      const pennant = addMesh(g, new THREE.ConeGeometry(0.24, 0.6, 3), mat, side * (halfWidth + 0.2), height - 0.35, 0);
      pennant.rotation.z = Math.PI / 2;
    }
        const marker: GateMarker = {
      group: g,
      mats: [mat],
      baseColors: [new THREE.Color(color).getHex()],
      passedColor: new THREE.Color('#c9f27e').getHex(),
      wasPassed: null,
    };
    rig.group.add(g);
    return marker;
  }


  function slalomPole(rig: ZoneRig, x: number, y: number, z: number, color: THREE.ColorRepresentation, height = 2.5): GateMarker {
    const marker = gateFlag(rig, x, y, z, color, height);
    const ring = addMesh(marker.group, new THREE.TorusGeometry(0.62, 0.08, 5, low ? 12 : 20), shared.cream, 0, 0.07, 0);
    ring.rotation.x = Math.PI / 2;
    return marker;
  }

  /** Marqueur de départ visible de loin : totem + orbe lumineux + banderole face au joueur. */
  function startBeacon(rig: ZoneRig, zone: SportZone): void {
    const yaw = zone.start.yaw;
    const fwX = Math.sin(yaw);
    const fwZ = Math.cos(yaw);
    const rtX = Math.cos(yaw);
    const rtZ = -Math.sin(yaw);
    const air = zone.kind === 'air';
    const climb = zone.id === 'voie-cristaux';
    const side = air ? 2.95 : climb ? -2.8 : 4.9;
    const fwd = air ? 0.55 : climb ? 1.2 : 4.4;
    const x = zone.start.x + rtX * side + fwX * fwd;
    const z = zone.start.z + rtZ * side + fwZ * fwd;
    const baseY = air || climb
      ? zone.start.y ?? heightAt(x, z)
      : zone.id === 'lac-glace'
        ? iceHeightAt(x, z)
        : heightAt(x, z);
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = Math.atan2(zone.start.x - x, zone.start.z - z);
    if (air) g.scale.setScalar(0.8);
    if (climb) g.scale.setScalar(0.62);
    rig.group.add(g);
    const accent = ownMat(rig, zone.color, 0.85, { roughness: 0.35 });
    cyl(g, 0.55, 0.72, 0.26, shared.dark, 0, 0.13, 0, 10);
    cyl(g, 0.075, 0.11, 5.9, shared.metal, 0, 2.95, 0, 8);
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0), accent);
    orb.position.set(0, 6.5, 0);
    orb.userData.noMerge = true;
    g.add(orb);
    pulses.push({ obj: orb, baseScale: 1, amp: 0.16, speed: 2.5, phase: zone.start.x * 0.07 });
    const ring = addMesh(g, new THREE.TorusGeometry(0.95, 0.06, 5, 20), accent, 0, 5.55, 0);
    ring.rotation.x = Math.PI / 2;
    const tex = bannerTexture(`DÉPART · ${zone.short}`, '#0f172a', '#ffffff', 512, 96);
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: tex,
        emissiveIntensity: 0.34,
        roughness: 0.6,
      });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.34);
      box(g, 3.9, 0.86, 0.07, shared.dark, 1.95, 4.35, -0.03);
      addMesh(g, new THREE.PlaneGeometry(3.7, 0.74), signMat, 1.95, 4.35, 0.03);
      for (const xx of [0.25, 3.7]) cyl(g, 0.045, 0.05, 1.7, shared.metal, xx, 3.55, -0.02, 5);
    }
    // Deux rubans colorés pour signaler le départ même sans lire le texte.
    const ribMat = ownMat(rig, zone.color, 0.5, { side: THREE.DoubleSide, roughness: 0.7 });
    for (const s of [-1, 1] as const) {
      const rib = addMesh(g, new THREE.PlaneGeometry(0.34, 2.2), ribMat, 0.18 * s, 1.9, 0.08 * s);
      rib.rotation.y = s * 0.5;
    }
    const baseRing = addMesh(g, new THREE.TorusGeometry(1.4, 0.07, 5, 24), accent, 0, 0.1, 0);
    baseRing.rotation.x = Math.PI / 2;
  }

  // ── Anneaux & cibles d'atterrissage ────────────────────────────────────────

  function buildRings(rig: ZoneRig, rings: Ring3D[], start: { x: number; z: number; y?: number }, landing: { x: number; z: number; y: number }, color: THREE.ColorRepresentation): void {
    const mat = ownMat(rig, color, 1.15, { roughness: 0.35, metalness: 0.25 });
    const matCore = ownMat(rig, '#ffffff', 0.9, { roughness: 0.4 });
    rig.accent = mat;
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      const prev = i === 0 ? { x: start.x, y: start.y ?? heightAt(start.x, start.z), z: start.z } : rings[i - 1];
      const next = i === rings.length - 1 ? { x: landing.x, y: landing.y, z: landing.z } : rings[i + 1];
      const dir = new THREE.Vector3(next.x - prev.x, next.y - prev.y, next.z - prev.z).normalize();
      const g = new THREE.Group();
      g.position.set(r.x, r.y, r.z);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      const torus = new THREE.Mesh(new THREE.TorusGeometry(r.r * 0.8, low ? 0.62 : 0.52, low ? 6 : 10, low ? 20 : 36), mat);
      g.add(torus);
      const inner = new THREE.Mesh(new THREE.TorusGeometry(r.r * 0.8 - 0.75, 0.13, 5, low ? 16 : 28), matCore);
      inner.position.z = 0.12;
      g.add(inner);
      for (const side of [-1, 1] as const) {
        const bead = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), matCore);
        bead.position.set(side * r.r * 0.8, 0, 0.1);
        g.add(bead);
      }
      // Anneaux statiques : fusionnés avec le reste de la zone (2 appels au total).
      rig.group.add(g);
    }
  }

  function buildLanding(rig: ZoneRig, x: number, yGround: number, z: number, r: number, color: THREE.ColorRepresentation): void {
    const g = new THREE.Group();
    g.position.set(x, yGround + 0.28, z);
    const mat = ownMat(rig, color, 0.85, { roughness: 0.5 });
    const white = ownMat(rig, '#f8fbff', 0.45, { roughness: 0.6 });
    const disc = addMesh(g, new THREE.CircleGeometry(r, low ? 24 : 40), mat);
    disc.rotation.x = -Math.PI / 2;
    const ring1 = addMesh(g, new THREE.RingGeometry(r * 0.62, r * 0.74, low ? 24 : 40), white, 0, 0.06, 0);
    ring1.rotation.x = -Math.PI / 2;
    const ring2 = addMesh(g, new THREE.RingGeometry(r * 0.28, r * 0.38, low ? 20 : 32), white, 0, 0.09, 0);
    ring2.rotation.x = -Math.PI / 2;
    const center = addMesh(g, new THREE.CircleGeometry(r * 0.14, 18), mat, 0, 0.12, 0);
    center.rotation.x = -Math.PI / 2;
    const mast = ownMat(rig, color, 1.1);
    cyl(g, 0.07, 0.09, 2.4, shared.metal, 0, 1.2, 0, 6);
    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), mast);
    beacon.position.set(0, 3.1, 0);
    beacon.userData.noMerge = true;
    g.add(beacon);
    pulses.push({ obj: beacon, baseScale: 1, amp: 0.14, speed: 2.6, phase: 0 });
    rig.group.add(g);
  }

  function surfaceGrid(
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    nx: number,
    nz: number,
    yFn: (x: number, z: number) => number,
    colorFn: (x: number, z: number, y: number) => THREE.Color,
    material: THREE.Material,
  ): THREE.Mesh {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    for (let iz = 0; iz <= nz; iz++) {
      const z = z0 + ((z1 - z0) * iz) / nz;
      for (let ix = 0; ix <= nx; ix++) {
        const x = x0 + ((x1 - x0) * ix) / nx;
        const y = yFn(x, z);
        positions.push(x, y, z);
        const c = colorFn(x, z, y);
        colors.push(c.r, c.g, c.b);
      }
    }
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * (nx + 1) + ix;
        const b = a + 1;
        const c = a + nx + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    return mesh;
  }

  // ── Zones construites à la demande (proximité ou téléportation) ────────────
  const builders = new Map<string, () => void>();
  const built = new Set<string>();
  let activeZone: string | null = null;
  const zoneCenters = new Map<string, { x: number; z: number }>();
  for (const z of ZONES) zoneCenters.set(z.id, { x: z.center.x, z: z.center.z });
  {
    let sx = 0;
    let sz = 0;
    for (const gate of COMBE_SLALOM_GATES) {
      sx += gate.x;
      sz += gate.z;
    }
    const n = Math.max(1, COMBE_SLALOM_GATES.length);
    zoneCenters.set('combe', { x: sx / n, z: sz / n });
  }
  const buildDist = low ? 145 : 190;
  const renderDist = low ? 175 : 225;

  function optimizeRig(rig: ZoneRig): void {
    // Groupes de balises / drapeaux thermiques : un seul maillage teintable chacun.
    const tintGroups: THREE.Group[] = [];
    rig.group.traverse((o) => {
      if (o.userData.tintMat) tintGroups.push(o as THREE.Group);
    });
    for (const marker of Object.values(rig.gateSets).flat()) {
      if (!marker.group.userData.tintMat) {
        marker.group.userData.tintMat = marker.mats[0];
        tintGroups.push(marker.group);
      }
    }
    // Seules les balises de jeu (gateSets) restent des groupes séparés (visibilité,
    // couleur « passée », échelle). Les drapeaux décoratifs sont absorbés dans le
    // maillage statique de la zone.
    const gateGroups = new Set<THREE.Group>();
    for (const marker of Object.values(rig.gateSets).flat()) gateGroups.add(marker.group);
    const unique = [...new Set(tintGroups)];
    const keepMats = new Set<THREE.Material>();
    const decoOnly = new Set<THREE.Material>();
    for (const g of unique) {
      if (gateGroups.has(g)) {
        const mat = (g.userData.tintMat as THREE.MeshStandardMaterial | undefined) ?? null;
        if (mat) mergeRigidGroup(g, { singleMaterial: mat, name: 'balise' });
        g.userData.noMerge = true;
        g.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh && mesh.material && !Array.isArray(mesh.material)) keepMats.add(mesh.material);
        });
      } else {
        delete g.userData.tintMat;
        g.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh && rig.mats.includes(mesh.material as THREE.MeshStandardMaterial)) {
            decoOnly.add(mesh.material as THREE.Material);
          }
        });
      }
    }
    for (const m of decoOnly) {
      if (keepMats.has(m)) continue;
      const sm = m as THREE.MeshStandardMaterial;
      sm.emissiveIntensity = 0;
      sm.emissive?.setRGB(0, 0, 0);
    }
    if (decoOnly.size > 0) {
      const kept: THREE.MeshStandardMaterial[] = [];
      const keptBase: number[] = [];
      for (let i = 0; i < rig.mats.length; i++) {
        const m = rig.mats[i];
        if (decoOnly.has(m) && !keepMats.has(m)) continue;
        kept.push(m);
        keptBase.push(rig.baseEmissive[i] ?? 0.4);
      }
      rig.mats = kept;
      rig.baseEmissive = keptBase;
    }
    for (const variant of Object.values(rig.gateSets)) {
      for (const marker of variant) {
        const tint = marker.mats.find((m) => !m.map) ?? marker.mats[0];
        if (tint) {
          marker.mats = [tint];
          marker.baseColors = [marker.baseColors[0] ?? tint.color.getHex()];
          marker.wasPassed = null;
        }
      }
    }
    // Pousses, nuages, oiseaux, anneaux et autres objets animés sont marqués noMerge.
    mergeRigidGroup(rig.group, { name: `zone-${rig.group.name.replace('zone:', '')}` });
  }

  function refreshActive(): void {
    activeMats.length = 0;
    for (const [id, rig] of rigs) {
      const active = id === activeZone;
      for (let i = 0; i < rig.mats.length; i++) {
        const mat = rig.mats[i];
        const base = rig.baseEmissive[i] ?? 0.4;
        mat.emissiveIntensity = base * (active ? 1.85 : 1);
      }
      if (active && rig.accent instanceof THREE.MeshStandardMaterial) activeMats.push(rig.accent);
      rig.group.userData.active = active && id !== 'combe';
    }
    if (climbTarget) {
      climbTarget.zoneActive = activeZone === 'voie-cristaux';
      updateClimbTarget();
    }
  }

  function ensureZone(id: string): ZoneRig | null {
    const key = id.split('#')[0];
    if (!built.has(key)) {
      const build = builders.get(key);
      if (!build) return null;
      built.add(key);
      build();
      const rig = rigs.get(key);
      if (rig) {
        optimizeRig(rig);
        rig.group.visible = true;
      }
      refreshActive();
    }
    return rigs.get(key) ?? null;
  }

  // ── 1. Wingsuit : falaise de l'Aigle ───────────────────────────────────────

  builders.set('wingsuit-falaise', () => {
    const zone = ZONES.find((z) => z.id === 'wingsuit-falaise') as SportZone;
    const rig = newRig(zone.id);
    const startY = zone.start.y ?? heightAt(zone.start.x, zone.start.z) + 24;
    const platform = new THREE.Group();
    platform.position.set(zone.start.x, startY, zone.start.z);
    platform.rotation.y = zone.start.yaw;
    rig.group.add(platform);

    const accent = ownMat(rig, '#f97316', 0.65, { roughness: 0.45 });
    box(platform, 6.2, 0.34, 9, shared.wood, 0, -0.17, 2.2).receiveShadow = false;
    box(platform, 6.5, 0.1, 9.3, accent, 0, 0.03, 2.2);
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < 5; i++) {
        cyl(platform, 0.06, 0.06, 1.15, shared.dark, side * 2.95, 0.55, -2 + i * 2.1, 6);
      }
      box(platform, 0.08, 0.08, 8.8, accent, side * 2.95, 1.1, 2.2);
      const beam = box(platform, 0.28, 0.28, 7.5, shared.rockDark, side * 2.2, -1.9, 1.1);
      beam.rotation.x = 0.38;
      for (const zz of [-2, 6.4]) {
        cyl(platform, 0.045, 0.05, 3, shared.metal, side * 3.1, 1.5, zz, 5);
        const pennant = addMesh(platform, new THREE.ConeGeometry(0.34, 0.95, 3), accent, side * 3.1, 3.1, zz - 0.45);
        pennant.rotation.x = Math.PI / 2;
        pennant.scale.set(1, 1, 0.35);
      }
    }
    const tex = bannerTexture('WINGSUIT · DÉCOLLAGE', '#f97316', '#fff7ed', 512, 96);
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.25, roughness: 0.6, side: THREE.DoubleSide });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.25);
      const sign = addMesh(platform, new THREE.PlaneGeometry(5.2, 0.95), signMat, 0, 3.85, -2.05);
      sign.rotation.y = Math.PI;
      for (const side of [-1, 1] as const) cyl(platform, 0.07, 0.07, 3.9, shared.metal, side * 2.65, 1.95, -2.05, 6);
    }
    box(platform, 16, 27, 12, shared.rock, -2.5, -13.6, -2.2);
    const spireL = addMesh(platform, new THREE.ConeGeometry(5.4, 21, 6), shared.rockDark, -10, -3.5, -3);
    spireL.rotation.y = 0.5;
    const spireR = addMesh(platform, new THREE.ConeGeometry(4.6, 16, 6), shared.rock, 8.5, -8, -4);
    spireR.rotation.y = 1.1;
    const spireFront = addMesh(platform, new THREE.ConeGeometry(3.2, 12, 5), shared.rockDark, 1, -17, 6);
    spireFront.rotation.y = 0.3;

    startBeacon(rig, zone);
    if (zone.rings) buildRings(rig, zone.rings, zone.start, zone.landing!, '#f97316');
    if (zone.landing) buildLanding(rig, zone.landing.x, zone.landing.y, zone.landing.z, zone.landing.r, '#f97316');
  });

  // ── 2. Parapente : décollage du Belvédère + thermiques ─────────────────────

  builders.set('parapente-belvedere', () => {
    const zone = ZONES.find((z) => z.id === 'parapente-belvedere') as SportZone;
    const rig = newRig(zone.id);
    const startY = zone.start.y ?? heightAt(zone.start.x, zone.start.z) + 12;
    const ramp = new THREE.Group();
    ramp.position.set(zone.start.x, startY, zone.start.z);
    ramp.rotation.y = zone.start.yaw;
    rig.group.add(ramp);

    const accent = ownMat(rig, '#38bdf8', 0.55, { roughness: 0.45 });
    const woodDeck = ownMat(rig, '#8a5a33', 0.08, { roughness: 0.82 });
    const snowDeck = ownMat(rig, '#eef6ff', 0.06, { roughness: 0.86 });
    // Plateforme de décollage en bois, revêtue de neige damée, à fleur du sol.
    box(ramp, 6.4, 0.36, 10.5, woodDeck, 0, -0.18, 1.6);
    box(ramp, 5.9, 0.08, 9.6, snowDeck, 0, 0.03, 1.5);
    // Poutres et jambes de soutien plantées dans le rocher.
    for (const side of [-1, 1] as const) {
      for (const zz of [-2.2, 0.4, 3.0]) {
        box(ramp, 0.24, 3.4, 0.24, woodDeck, side * 2.5, -2.0, zz);
      }
      // Garde-corps en bois (ouverture au centre pour s'élancer).
      for (const zz of [-2.6, 0.4, 5.6]) {
        cyl(ramp, 0.06, 0.075, 1.15, woodDeck, side * 3.05, 0.58, zz, 6);
      }
      box(ramp, 0.08, 0.09, 7.0, woodDeck, side * 3.05, 1.15, 1.9);
      box(ramp, 0.06, 0.06, 4.2, accent, side * 3.05, 0.7, 1.9);
      // Petits fanions bleus aux angles.
      cyl(ramp, 0.04, 0.05, 2.2, shared.metal, side * 3.15, 1.1, 6.9, 5);
      const pennant = addMesh(ramp, new THREE.ConeGeometry(0.26, 0.8, 3), accent, side * 3.15, 2.35, 6.9);
      pennant.rotation.x = Math.PI / 2;
      pennant.scale.set(1, 1, 0.3);
    }
    // Manche à air sur mât, côté droit.
    cyl(ramp, 0.06, 0.08, 4.6, shared.metal, 3.5, 2.3, 3.6, 7);
    const windsockMat = ownMat(rig, '#fb923c', 0.55, { side: THREE.DoubleSide });
    const sockGeo = new THREE.CylinderGeometry(0.16, 0.4, 1.8, 8, 1, true);
    sockGeo.rotateZ(Math.PI / 2);
    const sock = addMesh(ramp, sockGeo, windsockMat, 4.35, 4.45, 3.6);
    sock.rotation.y = 0.35;
    // Panneau planté sur le bord gauche de la plateforme, face au joueur (ne masque plus la vue).
    const pRt = { x: Math.cos(zone.start.yaw), z: -Math.sin(zone.start.yaw) };
    const pFw = { x: Math.sin(zone.start.yaw), z: Math.cos(zone.start.yaw) };
    signPost(rig, 'PARAPENTE · BELVÉDÈRE', '#0284c7', '#f0f9ff', zone.start.x - pRt.x * 2.85 + pFw.x * 1.2, zone.start.z - pRt.z * 2.85 + pFw.z * 1.2, zone.start.x, zone.start.z, 2.9, startY - 0.12, shared.metal);
    // Éperon rocheux qui porte la plateforme (sommet sous le plancher).
    const knoll = addMesh(ramp, new THREE.ConeGeometry(9.5, 15, 8), shared.rock, 0, -7.85, 0.6);
    knoll.rotation.y = 0.4;
    const knoll2 = addMesh(ramp, new THREE.ConeGeometry(6, 10, 6), shared.rockDark, 4.6, -6.2, 2.6);
    knoll2.rotation.y = 1.1;

    startBeacon(rig, zone);
    if (zone.rings) buildRings(rig, zone.rings, zone.start, zone.landing!, '#38bdf8');
    if (zone.landing) buildLanding(rig, zone.landing.x, zone.landing.y, zone.landing.z, zone.landing.r, '#38bdf8');

    // ── Thermiques crédibles : particules ascendantes, volutes et oiseaux ──
    const dotTex = softDotTexture();
    const puffTex = puffTexture();
    const addThermal = (th: Thermal): void => {
      const base = heightAt(th.x, th.z);
      const height = 72;
      // 1) Particules en spirale (deux nappes : poussière d'air + éclats lumineux).
      for (let layer = 0; layer < 2; layer++) {
        const n = low ? (layer === 0 ? 55 : 30) : layer === 0 ? 150 : 70;
        const positions = new Float32Array(n * 3);
        const seeds: ThermalStream['seeds'] = [];
        let seed = 1234 + layer * 77 + Math.round(th.x * 13);
        const rnd = (): number => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        for (let i = 0; i < n; i++) {
          seeds.push({
            angle: rnd() * Math.PI * 2,
            rad: 0.25 + rnd() * 0.78,
            phase: rnd(),
            speedY: 0.035 + rnd() * 0.04,
            wob: rnd() * Math.PI * 2,
          });
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const mat = new THREE.PointsMaterial({
          map: dotTex ?? undefined,
          color: layer === 0 ? '#dff3ff' : '#fff4dc',
          size: layer === 0 ? (low ? 2.8 : 2.2) : low ? 3.8 : 3.0,
          sizeAttenuation: true,
          transparent: true,
          opacity: layer === 0 ? 0.62 : 0.5,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        });
        const points = new THREE.Points(geo, mat);
        points.frustumCulled = false;
        points.renderOrder = 6;
        points.position.set(0, 0, 0);
        rig.group.add(points);
        streams.push({ points, positions, seeds, cx: th.x, cz: th.z, baseY: base, r: th.r, height, spin: layer === 0 ? 0.34 : -0.26 });
      }
      // 2) Volutes / nuages montants translucides : un seul Points par thermique.
      if (puffTex) {
        const cloudCount = low ? 4 : 7;
        const cloudPos = new Float32Array(cloudCount * 3);
        const cloudSeeds: ThermalClouds['seeds'] = [];
        for (let i = 0; i < cloudCount; i++) {
          cloudSeeds.push({
            cx: th.x,
            cz: th.z,
            baseY: base,
            r: th.r * (0.35 + (i % 3) * 0.14),
            height,
            phase: i / cloudCount + 0.08,
            speed: 0.055 + (i % 3) * 0.012,
            size: 11 + (i % 4) * 3.5,
            angle: i * 2.2,
          });
        }
        const cGeo = new THREE.BufferGeometry();
        cGeo.setAttribute('position', new THREE.BufferAttribute(cloudPos, 3));
        const cMat = new THREE.PointsMaterial({
          map: puffTex,
          color: '#e9f5ff',
          size: low ? 22 : 28,
          sizeAttenuation: true,
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
          fog: true,
        });
        const cPoints = new THREE.Points(cGeo, cMat);
        cPoints.frustumCulled = false;
        cPoints.renderOrder = 5;
        rig.group.add(cPoints);
        cloudSets.push({ points: cPoints, positions: cloudPos, seeds: cloudSeeds });
      }
      // 3) Oiseaux planeurs qui spiralent dans l'ascendance.
      const birdMat = ownMat(rig, '#2a2520', 0.05, { roughness: 0.85, side: THREE.DoubleSide });
      const birdCount = low ? 0 : 1; // un planeur par thermique en qualité haute (6 appels économisés)
      for (let i = 0; i < birdCount; i++) {
        const bird = new THREE.Group();
        bird.userData.noMerge = true;
        const body = addMesh(bird, new THREE.ConeGeometry(0.16, 1.1, 5), birdMat, 0, 0, 0);
        body.rotation.x = Math.PI / 2;
        const makeWing = (dir: number): THREE.Mesh => {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.38, dir * 1.9, 0, 0.2, dir * 1.5, 0, -0.12, 0, 0, -0.35], 3));
          geo.setIndex([0, 1, 2, 0, 2, 3]);
          geo.computeVertexNormals();
          return addMesh(bird, geo, birdMat, 0, 0, 0);
        };
        const wingL = makeWing(-1);
        const wingR = makeWing(1);
        bird.scale.setScalar(1.35);
        rig.group.add(bird);
        birds.push({
          group: bird,
          wingL,
          wingR,
          cx: th.x,
          cz: th.z,
          baseY: base,
          radius: th.r * 0.3 + i * 5.5,
          speed: 0.32 + i * 0.07,
          phase: i * 2.2 + th.x * 0.01,
          climb: 0.035 + i * 0.01,
          flap: 4.2 + i * 0.6,
        });
      }
      // 4) Repère au sol : fanion, anneau peint et petit panneau.
      const marker = gateFlag(rig, th.x, base, th.z, '#38bdf8', 3.0);
      marker.group.userData.thermal = true;
      const ringMat = new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
      const ring = addMesh(rig.group, new THREE.RingGeometry(2.4, 3.0, 28), ringMat, th.x, base + 0.22, th.z);
      ring.rotation.x = -Math.PI / 2;
      signPost(rig, 'THERMIQUE', '#0369a1', '#e0f2fe', th.x + 4.2, th.z + 3.4, th.x + 20, th.z + 10, 2.2, base);
    };
    for (const th of zone.thermals ?? []) addThermal(th);

    // ── Vent lisible : traînées lumineuses qui filent dans le sens du flux ──
    if (zone.wind) {
      const wLen = Math.hypot(zone.wind.x, zone.wind.z) || 1;
      const dirX = zone.wind.x / wLen;
      const dirZ = zone.wind.z / wLen;
      const n = low ? 30 : 64;
      const pos = new Float32Array(n * 6);
      const seeds: WindRibbon['seeds'] = [];
      let wseed = 97531;
      const wrnd = (): number => {
        wseed = (wseed * 1664525 + 1013904223) >>> 0;
        return wseed / 4294967296;
      };
      for (let i = 0; i < n; i++) {
        seeds.push({
          ox: -190 + wrnd() * 380,
          oz: -270 + wrnd() * 440,
          oy: 8 + wrnd() * 180,
          phase: wrnd(),
          len: 3.2 + wrnd() * 4.8,
          speed: 0.05 + wrnd() * 0.035,
        });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.LineBasicMaterial({ color: '#e6f7ff', transparent: true, opacity: 0.42, depthWrite: false, fog: false });
      const line = new THREE.LineSegments(geo, mat);
      line.frustumCulled = false;
      line.renderOrder = 6;
      rig.group.add(line);
      windRibbons.push({
        line,
        pos,
        seeds,
        cx: zone.center.x,
        cz: zone.center.z,
        baseY: (zone.landing?.y ?? heightAt(zone.center.x, zone.center.z)) + 4,
        dirX,
        dirZ,
        travel: 115,
      });
    }
  });

  // ── 3. Motoneige : circuit des Bergers ─────────────────────────────────────

  builders.set('circuit-snowmobile', () => {
    const zone = ZONES.find((z) => z.id === 'circuit-snowmobile') as SportZone;
    const rig = newRig(zone.id);
    const cx = zone.center.x;
    const cz = zone.center.z;
    const rx = 78;
    const rz = 46;
    const course: GateMarker[] = [];
    const gates = (zone.gates ?? []) as Gate[];
    // Piste damée : ruban de neige bleutée qui épouse le terrain sur l'ellipse.
    const trailMat = ownMat(rig, '#d7e4f4', 0.06, { roughness: 0.86, vertexColors: true });
    const steps = low ? 48 : 96;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const x = cx + Math.cos(a) * rx;
      const z = cz + Math.sin(a) * rz;
      pts.push(new THREE.Vector3(x, heightAt(x, z) + 0.16, z));
    }
    const trailCurve = new THREE.CatmullRomCurve3(pts, true);
    const trailGeo = new THREE.TubeGeometry(trailCurve, low ? 60 : 140, 4.2, 4, true);
    const trailPos = trailGeo.attributes.position as THREE.BufferAttribute;
    const tCol = new Float32Array(trailPos.count * 3);
    const cWhite = new THREE.Color('#eaf2fb');
    const cBlue = new THREE.Color('#a9c4e2');
    for (let i = 0; i < trailPos.count; i++) {
      const c = i % 3 === 0 ? cBlue : cWhite;
      tCol[i * 3] = c.r;
      tCol[i * 3 + 1] = c.g;
      tCol[i * 3 + 2] = c.b;
    }
    trailGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    // On reprojette chaque sommet du tube sur le terrain pour un ruban damé propre.
    for (let i = 0; i < trailPos.count; i++) {
      const wx = trailPos.getX(i);
      const wz = trailPos.getZ(i);
      // Éloigne légèrement les bords du centre du tube.
      const dx = wx - cx;
      const dz = wz - cz;
      const ang = Math.atan2(dz / rz, dx / rx);
      const px = cx + Math.cos(ang) * rx;
      const pz = cz + Math.sin(ang) * rz;
      const latX = wx - px;
      const latZ = wz - pz;
      const latLen = Math.hypot(latX, latZ) || 1;
      const off = Math.min(5.2, latLen) / latLen;
      const fx = px + latX * off;
      const fz = pz + latZ * off;
      trailPos.setXYZ(i, fx, heightAt(fx, fz) + 0.16, fz);
    }
    trailPos.needsUpdate = true;
    trailGeo.computeVertexNormals();
    trailMesh.receiveShadow = true;
    rig.group.add(trailMesh);

    for (let i = 0; i < gates.length; i++) {
      const gate = gates[i];
      const gy = heightAt(gate.x, gate.z);
      const a = Math.atan2((gate.z - cz) / rz, (gate.x - cx) / rx);
      // Plan du portique perpendiculaire à la tangente de l'ellipse.
      const rotY = Math.atan2(-Math.sin(a) * rz, Math.cos(a) * rx);
      const m = archGate(rig, gate.x, gy, gate.z, rotY, i === 0 ? 5.4 : 4.8, i === 0 ? 4.8 : 4.3, '#a78bfa', i === 0 ? 'DÉPART · CIRCUIT' : undefined);
      course.push(m);
      // Balises à fanion à l'extérieur de la boucle, pour lire le tracé de loin.
      if (i > 0) {
        const ox = cx + Math.cos(a) * (rx + 6.5);
        const oz = cz + Math.sin(a) * (rz + 6.5);
        gateFlag(rig, ox, heightAt(ox, oz), oz, '#c4b5fd', 2.8);
      }
    }
    rig.gateSets.course = course;

    const slalom: GateMarker[] = [];
    for (const gate of zone.slalomGates ?? []) {
      slalom.push(slalomPole(rig, gate.x, heightAt(gate.x, gate.z), gate.z, '#f472b6', 2.9));
    }
    rig.gateSets.slalom = slalom;

    // Panneau déporté sur le côté, face au départ.
    const yaw = zone.start.yaw;
    const rtx = Math.cos(yaw);
    const rtz = -Math.sin(yaw);
    const fwx = Math.sin(yaw);
    const fwz = Math.cos(yaw);
    signPost(rig, 'CIRCUIT MOTONEIGE', '#6d28d9', '#f5f3ff', zone.start.x + rtx * 6.4 + fwx * 2.4, zone.start.z + rtz * 6.4 + fwz * 2.4, zone.start.x, zone.start.z, 3.8);
  });

  // ── 4. VTT : sentier des Arolles ───────────────────────────────────────────

  builders.set('vtt-sentier', () => {
    const zone = ZONES.find((z) => z.id === 'vtt-sentier') as SportZone;
    const rig = newRig(zone.id);
    const routePts: Array<{ x: number; z: number }> = [zone.start, ...((zone.gates ?? []) as Gate[])];
    // Sentier de terre : ruban à 5 colonnes (neige → terre → ornières → terre → neige).
    const trailPts3 = routePts.map((p) => new THREE.Vector3(p.x, heightAt(p.x, p.z), p.z));
    const trailCurve = new THREE.CatmullRomCurve3(trailPts3, false, 'catmullrom', 0.35);
    const steps = low ? 60 : 140;
    const across = 4;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const dirt = new THREE.Color('#6b4a2f');
    const dirtDark = new THREE.Color('#4d3421');
    const snowEdge = new THREE.Color('#dbe7f5');
    const colAcross = [snowEdge, dirt, dirtDark, dirt, snowEdge];
    const halfW = 3.2;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = trailCurve.getPointAt(t);
      const tan = trailCurve.getTangentAt(t);
      const nx = tan.z;
      const nz = -tan.x;
      const nl = Math.hypot(nx, nz) || 1;
      for (let k = 0; k <= across; k++) {
        const lat = (k / across - 0.5) * 2 * halfW;
        const x = p.x + (nx / nl) * lat;
        const z = p.z + (nz / nl) * lat;
        positions.push(x, heightAt(x, z) + 0.14, z);
        const c = colAcross[k];
        colors.push(c.r, c.g, c.b);
      }
      if (i < steps) {
        for (let k = 0; k < across; k++) {
          const a = i * (across + 1) + k;
          const b = a + 1;
          const c = a + across + 1;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    trailGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    trailGeo.setIndex(indices);
    trailGeo.computeVertexNormals();
    const trailMat = ownMat(rig, '#ffffff', 0.02, { roughness: 0.95, vertexColors: true });
    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.receiveShadow = true;
    rig.group.add(trailMesh);

    // Piquets de balisage le long du sentier.
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const p = trailCurve.getPointAt(Math.min(0.995, Math.max(0.005, t)));
      const tan = trailCurve.getTangentAt(t);
      const nx = tan.z;
      const nz = -tan.x;
      for (const s of [-1, 1] as const) {
        const x = p.x + nx * s * (halfW + 0.8);
        const z = p.z + nz * s * (halfW + 0.8);
        gateFlag(rig, x, heightAt(x, z), z, s > 0 ? '#22c55e' : '#f97316', 1.9);
      }
    }

    const course: GateMarker[] = [];
    for (let i = 0; i < (zone.gates ?? []).length; i++) {
      const gate = (zone.gates as Gate[])[i];
      const gy = heightAt(gate.x, gate.z);
      const next = (zone.gates as Gate[])[i + 1];
      const yaw = next ? Math.atan2(next.x - gate.x, next.z - gate.z) : zone.start.yaw;
      const m = archGate(rig, gate.x, gy, gate.z, yaw, 3.8, 3.4, '#22c55e', i === 0 ? 'DÉPART VTT' : undefined);
      course.push(m);
    }
    rig.gateSets.course = course;

    const rails: GateMarker[] = [];
    for (let i = 0; i < (zone.rails ?? []).length; i++) {
      const rail = (zone.rails as Gate[])[i];
      const gy = heightAt(rail.x, rail.z);
      const next = (zone.gates as Gate[])[Math.min(i + 2, (zone.gates as Gate[]).length - 1)];
      const yaw = next ? Math.atan2(next.x - rail.x, next.z - rail.z) : 0;
      const g = new THREE.Group();
      g.position.set(rail.x, gy, rail.z);
      g.rotation.y = yaw;
      const mat = ownMat(rig, '#f59e0b', 0.5, { roughness: 0.5 });
      const beam = box(g, 0.46, 0.18, 5.6, mat, 0, 1.08, 0);
      beam.castShadow = false;
      box(g, 0.48, 0.06, 5.4, shared.cream, 0, 1.2, 0);
      for (const zz of [-2.1, 2.1]) {
        box(g, 0.55, 1.0, 0.38, shared.wood, 0, 0.5, zz);
        box(g, 0.5, 0.14, 2.0, shared.wood, 0, 1.02, zz);
        const rampL = box(g, 0.2, 0.11, 1.6, mat, 0, 0.56, zz + (zz < 0 ? -1.05 : 1.05));
        rampL.rotation.x = zz < 0 ? 0.36 : -0.36;
      }
      for (const s of [-1, 1] as const) {
        gateFlag(rig, rail.x + Math.cos(yaw) * s * 2.0, gy, rail.z - Math.sin(yaw) * s * 2.0, '#f59e0b', 2.3);
      }
      rig.group.add(g);
      rails.push({
        group: g,
        mats: [mat],
        baseColors: [new THREE.Color('#f59e0b').getHex()],
        passedColor: new THREE.Color('#c9f27e').getHex(),
        wasPassed: null,
      });
    }
    rig.gateSets.rails = rails;

    // Panneau du sentier face au joueur, déporté sur le côté et placé plus loin
    // pour ne pas masquer la caméra ni le premier portique « DÉPART VTT ».
    const syaw = zone.start.yaw;
    const rtx = Math.cos(syaw);
    const rtz = -Math.sin(syaw);
    signPost(rig, 'SENTIER VTT DES AROLLES', '#15803d', '#f0fdf4', zone.start.x + rtx * 5.4 + Math.sin(syaw) * 10.0, zone.start.z + rtz * 5.4 + Math.cos(syaw) * 10.0, zone.start.x, zone.start.z, 4.2);
  });

  // ── 5. Lac gelé de Valmont ─────────────────────────────────────────────────

  builders.set('lac-glace', () => {
    const zone = ZONES.find((z) => z.id === 'lac-glace') as SportZone;
    const rig = newRig(zone.id);
    const cx = LAKE.cx;
    const cz = LAKE.cz;
    const centerY = LAKE.yAt(cz);
    const seg = low ? 32 : 56;

    const iceGeo = new THREE.CircleGeometry(LAKE.radius, seg);
    iceGeo.rotateX(-Math.PI / 2);
    const pos = iceGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const wx = cx + pos.getX(i);
      const wz = cz + pos.getZ(i);
      const edge = Math.hypot(pos.getX(i), pos.getZ(i)) / LAKE.radius;
      pos.setY(i, iceHeightAt(wx, wz) - centerY + 0.14 - Math.max(0, edge - 0.9) * 0.6);
      // UV planar pour plaquer la texture de glace sur tout le lac.
      const u = (pos.getX(i) / LAKE.radius + 1) / 2;
      const v = (pos.getZ(i) / LAKE.radius + 1) / 2;
      iceGeo.attributes.uv.setXY(i, u * 2.2, v * 2.2);
    }
    pos.needsUpdate = true;
    iceGeo.attributes.uv.needsUpdate = true;
    iceGeo.computeVertexNormals();
    const tex = iceTexture();
    const iceMat = ownMat(rig, '#ffffff', 0.04, {
      map: tex ?? undefined,
      color: tex ? '#d6f2ff' : '#67c7e6',
      roughness: 0.3,
      metalness: 0.02,
      transparent: true,
      opacity: 0.97,
      envMapIntensity: 0.32,
    });
    const ice = addMesh(rig.group, iceGeo, iceMat, cx, centerY, cz);
    ice.receiveShadow = true;
    ice.renderOrder = 1;

    // Liseré sombre sous la glace + bourrelet de neige autour du lac.
    // Liseré sombre et berge de neige : maillages inclinés qui épousent la pente du lac.
    const shoreMat = ownMat(rig, '#173e54', 0.02, { roughness: 0.9 });
    const shoreGeo = new THREE.CircleGeometry(LAKE.radius + 2.0, seg);
    shoreGeo.rotateX(-Math.PI / 2);
    const spos = shoreGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < spos.count; i++) {
      const wx = cx + spos.getX(i);
      const wz = cz + spos.getZ(i);
      spos.setY(i, iceHeightAt(wx, wz) - centerY + 0.05);
    }
    spos.needsUpdate = true;
    shoreGeo.computeVertexNormals();
    addMesh(rig.group, shoreGeo, shoreMat, cx, centerY, cz);
    const bankPts: THREE.Vector3[] = [];
    const bankSeg = low ? 28 : 52;
    for (let i = 0; i < bankSeg; i++) {
      const a = (i / bankSeg) * Math.PI * 2;
      const wx = cx + Math.cos(a) * (LAKE.radius + 1.1);
      const wz = cz + Math.sin(a) * (LAKE.radius + 1.1);
      bankPts.push(new THREE.Vector3(wx, iceHeightAt(wx, wz) + 0.12, wz));
    }
    const bank = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bankPts, true), low ? 40 : 72, 0.95, 6, true),
      shared.snow,
    );
    bank.castShadow = false;
    bank.receiveShadow = true;
    rig.group.add(bank);

    const course: GateMarker[] = [];
    for (const gate of zone.gates ?? []) {
      const gy = iceHeightAt(gate.x, gate.z);
      const m = slalomPole(rig, gate.x, gy, gate.z, '#22d3ee', 3.1);
      addMesh(m.group, new THREE.ConeGeometry(0.34, 0.9, 8), ownMat(rig, '#fb923c', 0.55), 0, 0.45, 0);
      course.push(m);
    }
    rig.gateSets.course = course;
    const slalom: GateMarker[] = [];
    for (const gate of zone.slalomGates ?? []) {
      slalom.push(slalomPole(rig, gate.x, iceHeightAt(gate.x, gate.z), gate.z, '#f43f5e', 2.9));
    }
    rig.gateSets.slalom = slalom;

    // Panneau sur la berge, à droite du départ et face à la caméra.
    signPost(rig, 'LAC GELÉ · PATINAGE', '#0e7490', '#ecfeff', cx + 8.6, cz + 22.5, cx, cz + 33, 4.2, iceHeightAt(cx + 8.6, cz + 22.5) - 0.06, shared.wood);
    startBeacon(rig, zone);
  });

  // ── 6. Voie des Cristaux : paroi d'escalade ────────────────────────────────

  builders.set('voie-cristaux', () => {
    const zone = ZONES.find((z) => z.id === 'voie-cristaux') as SportZone;
    const rig = newRig(zone.id);
    const sx = zone.start.x;
    const sz = zone.center.z;
    const baseY = zone.baseY ?? heightAt(sx, sz);
    const tilt = -Math.atan2(6, 46);
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const wall = new THREE.Group();
    wall.position.set(sx, baseY, sz);
    wall.rotation.x = tilt;
    rig.group.add(wall);

    const rTex = rockTexture();
    const rockWallMat = ownMat(rig, rTex ? '#ffffff' : '#59606d', 0.02, {
      map: rTex ?? undefined,
      roughness: 0.96,
      metalness: 0.02,
    });
    // Dalle principale : face avant plane à z local = 0 (vers le joueur).
    const slab = box(wall, 15.6, 49, 3.2, rockWallMat, 0, 24.2, -1.6);
    slab.receiveShadow = true;
    slab.castShadow = false;
    // Reliefs rocheux latéraux, éperons et éboulis.
    const chunks: Array<[number, number, number, number]> = [
      [-7.2, 6, -1.2, 3.8],
      [7.1, 11, -1.5, 4.4],
      [-7.0, 21, -1.4, 4.0],
      [7.0, 30, -1.3, 4.2],
      [-6.2, 39, -1.5, 3.8],
      [6.4, 44, -1.4, 3.4],
      [-2.6, 49.5, -1.8, 4.2],
      [3.0, 49.8, -1.7, 3.6],
    ];
    for (let i = 0; i < chunks.length; i++) {
      const [x, y, z, s] = chunks[i];
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rockWallMat);
      rock.position.set(x > 0 ? x + 1.0 : x - 1.0, y, z - 1.0);
      rock.scale.set(0.62, 1.3, 0.45);
      rock.rotation.set(x * 0.1, y * 0.07, 0.4);
      wall.add(rock);
    }
    // Corniches de neige et de glace.
    const snowMat = shared.snow;
    for (const [x, y, z, w] of [
      [-5.2, 14.5, 0.15, 3.2],
      [5.4, 25.5, 0.18, 3.0],
      [-4.6, 35.5, 0.2, 2.8],
      [4.2, 44.5, 0.2, 3.2],
      [0, 48.9, -0.4, 9.0],
    ] as Array<[number, number, number, number]>) {
      const ledge = box(wall, w, 0.22, 0.65, snowMat, x, y, z - 0.08);
      ledge.rotation.z = (x > 0 ? -1 : 1) * 0.08;
    }
    // Éclats de cristal décoratifs hors de la voie.
    const crystalMat = ownMat(rig, '#f0abfc', 0.9, { roughness: 0.2, metalness: 0.15, transparent: true, opacity: 0.92 });
    for (let i = 0; i < 8; i++) {
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.5 + (i % 3) * 0.2, 0), crystalMat);
      const side = i % 2 === 0 ? -1 : 1;
      c.position.set(side * (5.2 + (i % 3) * 0.45), 7 + i * 5.2, 0.42);
      c.rotation.set(0.4 * i, 0.7 * i, 0.2);
      wall.add(c);
    }

    // Prises : 16 prises de la voie, grosses et colorées, + prises libres décoratives.
    const holdColors = ['#e11d48', '#f59e0b', '#0891b2'];
    const holdMats = holdColors.map((c) => ownMat(rig, c, 0.18, { roughness: 0.42, metalness: 0.04 }));
    const holdGeo = new THREE.DodecahedronGeometry(0.56, 0);
    const boltMat = shared.metal;
    const holds: ClimbHold[] = zone.holds ?? [];
    const routeLocal: THREE.Vector3[] = [];
    for (let i = 0; i < holds.length; i++) {
      const h = holds[i];
      const dy = h.y;
      const dz = h.z - sz;
      const localY = dy * cosT + dz * sinT;
      const localZ = -dy * sinT + dz * cosT;
      const lx = h.x - sx;
      const mesh = new THREE.Mesh(holdGeo, holdMats[i % 3]);
      mesh.position.set(lx, localY, localZ);
      mesh.scale.set(1.12, 0.84, 0.54);
      mesh.rotation.set(i * 0.5, i * 0.9, i * 0.3);
      mesh.castShadow = false;
      wall.add(mesh);
      // Pastille de calcaire sous la prise pour la détacher de la roche.
      const pad = addMesh(wall, new THREE.CircleGeometry(0.5, 14), shared.cream, lx, localY, localZ - 0.24);
      pad.scale.set(1.12, 0.86, 1);
      // Boulon central.
      const bolt = addMesh(wall, new THREE.CylinderGeometry(0.09, 0.09, 0.14, 8), boltMat, lx, localY, localZ + 0.3);
      bolt.rotation.x = Math.PI / 2;
      routeLocal.push(new THREE.Vector3(lx, localY, localZ + 0.7));
    }
    // Prises alternatives (or) : un deuxième choix à chaque étage, plus rapide mais coûteux.
    const altMat = ownMat(rig, '#facc15', 0.34, { roughness: 0.38, metalness: 0.06 });
    const altHolds: ClimbHold[] = zone.altHolds ?? [];
    const localOf = (h: ClimbHold): [number, number, number] => {
      const dy = h.y;
      const dz = h.z - sz;
      return [h.x - sx, dy * cosT + dz * sinT, -dy * sinT + dz * cosT];
    };
    for (let i = 0; i < altHolds.length; i++) {
      const h = altHolds[i];
      const [lx, localY, localZ] = localOf(h);
      const mesh = new THREE.Mesh(holdGeo, altMat);
      mesh.position.set(lx, localY, localZ);
      mesh.scale.set(0.94, 0.72, 0.5);
      mesh.rotation.set(i * 0.7, i * 1.1, i * 0.4);
      wall.add(mesh);
      const pad = addMesh(wall, new THREE.CircleGeometry(0.46, 12), shared.cream, lx, localY, localZ - 0.22);
      pad.scale.set(1.04, 0.8, 1);
      const bolt = addMesh(wall, new THREE.CylinderGeometry(0.08, 0.08, 0.13, 8), boltMat, lx, localY, localZ + 0.28);
      bolt.rotation.x = Math.PI / 2;
    }

    // Anneaux de sélection : bleu = prise sûre, or = prise rapide (déplacés à chaque étage).
    const targetGeo = new THREE.TorusGeometry(0.86, 0.08, 6, 22);
    const targetPrimaryMat = new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.95, depthWrite: false });
    const targetAltMat = new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.95, depthWrite: false });
    const targetPrimary = addMesh(wall, targetGeo, targetPrimaryMat, 0, 0, 0);
    const targetAlt = addMesh(wall, targetGeo, targetAltMat, 0, 0, 0);
    targetPrimary.visible = false;
    targetAlt.visible = false;
    targetPrimary.userData.noMerge = true;
    targetAlt.userData.noMerge = true;
    targetPrimary.renderOrder = 4;
    targetAlt.renderOrder = 4;
    climbTarget = {
      primary: targetPrimary,
      alt: targetAlt,
      primaryMat: targetPrimaryMat,
      altMat: targetAltMat,
      local: holds.map((h, i) => {
        const p = localOf(h);
        const a = altHolds[i] ? localOf(altHolds[i]) : null;
        return { p: [p[0], p[1], p[2] + 0.52], a: a ? [a[0], a[1], a[2] + 0.52] : null };
      }),
      passed: 0,
      zoneActive: false,
    };

    // Prises décoratives (plus petites) de part et d'autre de la voie.
    for (let i = 0; i < 22; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const lx = side * (2.8 + ((i * 37) % 23) * 0.11);
      const ly = 3 + i * 2.1 + ((i * 13) % 5) * 0.2;
      const mesh = new THREE.Mesh(holdGeo, holdMats[(i + 1) % 3]);
      mesh.position.set(lx, ly, 0.28);
      mesh.scale.set(0.72, 0.55, 0.4);
      mesh.rotation.set(i * 0.7, i * 0.4, i);
      wall.add(mesh);
    }
    // Corde jaune qui suit la ligne des prises jusqu'au relais.
    if (routeLocal.length > 1) {
      const ropeCurve = new THREE.CatmullRomCurve3([...routeLocal]);
      const ropeMat = ownMat(rig, '#fcd34d', 0.22, { roughness: 0.78 });
      const rope = new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, low ? 50 : 110, 0.036, 5, false), ropeMat);
      wall.add(rope);
    }
    // Dégaines le long de la corde.
    for (let i = 2; i < routeLocal.length; i += 4) {
      const p = routeLocal[i];
      const qd = addMesh(wall, new THREE.TorusGeometry(0.2, 0.045, 5, 12), shared.metal, p.x + 0.35, p.y, p.z + 0.05);
      qd.rotation.y = Math.PI / 2;
    }
    // Relais et drapeau au sommet.
    const anchor = addMesh(wall, new THREE.TorusGeometry(0.42, 0.1, 6, 14), shared.metal, 0.15, 47.3, 0.55);
    anchor.rotation.y = Math.PI / 2;
    const topFlagMat = ownMat(rig, zone.color, 0.75, { side: THREE.DoubleSide });
    cyl(wall, 0.06, 0.06, 2.2, shared.metal, 0.15, 48.3, 0.4, 6);
    const summitFlag = addMesh(wall, new THREE.PlaneGeometry(1.4, 0.8), topFlagMat, 0.85, 48.9, 0.4);
    summitFlag.rotation.y = Math.PI / 2;

    // Plateforme de départ en bois au pied de la voie (à fleur du spawn).
    const deckMat = ownMat(rig, '#7c5434', 0.08, { roughness: 0.82 });
    const deckTop = ownMat(rig, '#e8f1fb', 0.06, { roughness: 0.88 });
    const deckZ = sz + 3.1;
    const deck = box(rig.group, 7.4, 0.42, 5.8, deckMat, sx, baseY - 0.13, deckZ);
    deck.receiveShadow = true;
    box(rig.group, 7.0, 0.08, 5.4, deckTop, sx, baseY + 0.13, deckZ);
    for (const side of [-1, 1] as const) {
      for (const zz of [sz + 0.6, sz + 2.9, sz + 5.2]) {
        const gy = heightAt(sx + side * 3.4, zz);
        const drop = Math.max(0.4, baseY - gy);
        box(rig.group, 0.26, drop + 0.5, 0.26, deckMat, sx + side * 3.4, baseY - 0.1 - drop / 2, zz);
      }
      box(rig.group, 0.24, 0.34, 5.6, ownMat(rig, zone.color, 0.3, { roughness: 0.6 }), sx + side * 3.6, baseY + 0.05, deckZ);
    }
    // Panneau déporté à droite de la paroi, face à la caméra du départ.
    signPost(rig, 'VOIE DES CRISTAUX · 46 M', '#be123c', '#fff1f2', sx + 5.2, sz + 1.6, sx, sz + 26, 3.5, heightAt(sx + 5.2, sz + 1.6));
    startBeacon(rig, zone);
  });

  // ── 7. Snowpark des Arolles : halfpipe + kickers jouables ──────────────────

  builders.set('snowpark-arolles', () => {
    const zone = ZONES.find((z) => z.id === 'snowpark-arolles') as SportZone;
    const rig = newRig(zone.id);
    const cx = SNOWPARK.cx;
    const cz = SNOWPARK.cz;
    const parkMat = ownMat(rig, '#ffffff', 0.05, { roughness: 0.88, vertexColors: true });
    const parkAccent = ownMat(rig, '#818cf8', 0.55, { roughness: 0.42 });
    const parkAccent2 = ownMat(rig, '#fb923c', 0.55, { roughness: 0.42 });
    const cFloor = new THREE.Color('#f8fbff');
    const cFloorShade = new THREE.Color('#e3ecfb');
    const cWall = new THREE.Color('#c7d6f7');
    const cWallTop = new THREE.Color('#aebef2');

    // Surface du halfpipe : même profil que la physique (snowparkOffsetAt).
    const pipe = surfaceGrid(
      cx - SNOWPARK.wallEdge - 0.2,
      cx + SNOWPARK.wallEdge + 0.2,
      cz - SNOWPARK.halfLen - 0.2,
      cz + SNOWPARK.halfLen + 0.2,
      low ? 18 : 30,
      low ? 30 : 54,
      (x, z) => snowparkHeightAt(x, z) + 0.07,
      (x, z) => {
        const dx = Math.abs(x - cx);
        const lat = Math.max(0, Math.min(1, (dx - SNOWPARK.floorHalf) / (SNOWPARK.wallEdge - SNOWPARK.floorHalf)));
        const c = cFloor.clone().lerp(cFloorShade, Math.max(0, Math.min(1, (z - cz + 28) / 56)) * 0.55);
        if (lat > 0.02) c.lerp(lat > 0.75 ? cWallTop : cWall, Math.min(1, lat * 1.25));
        return c;
      },
      parkMat,
    );
    pipe.castShadow = false;
    rig.group.add(pipe);

    // Coping coloré sur les deux lèvres du halfpipe.
    for (const side of [-1, 1] as const) {
      const edgeX = cx + side * (SNOWPARK.wallEdge - 0.05);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 26; i++) {
        const z = cz - SNOWPARK.halfLen + (i / 26) * SNOWPARK.halfLen * 2;
        pts.push(new THREE.Vector3(edgeX, snowparkHeightAt(edgeX, z) + 0.16, z));
      }
      const curve = new THREE.CatmullRomCurve3(pts, false);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, low ? 20 : 36, 0.15, 6, false), side > 0 ? parkAccent : parkAccent2);
      tube.castShadow = false;
      rig.group.add(tube);
    }
    // Lignes peintes au fond du pipe.
    for (const off of [-2.4, 0, 2.4]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 18; i++) {
        const z = cz - SNOWPARK.halfLen + 2 + (i / 18) * (SNOWPARK.halfLen * 2 - 4);
        const x = cx + off;
        pts.push(new THREE.Vector3(x, snowparkHeightAt(x, z) + 0.1, z));
      }
      const curve = new THREE.CatmullRomCurve3(pts, false);
      const strip = new THREE.Mesh(new THREE.TubeGeometry(curve, low ? 16 : 30, 0.055, 4, false), off === 0 ? parkAccent2 : parkAccent);
      strip.castShadow = false;
      rig.group.add(strip);
    }

    // Kickers : maillage au profil exact de la physique + lèvre colorée + fanions.
    for (const k of SNOWPARK.kickers) {
      const kx = cx + k.x;
      const kz = cz + k.z;
      const kickerMesh = surfaceGrid(
        kx - k.w / 2,
        kx + k.w / 2,
        kz - k.l / 2,
        kz + k.l / 2,
        low ? 5 : 8,
        low ? 8 : 14,
        (x, z) => snowparkHeightAt(x, z) + 0.1,
        (_x, z) => {
          const t = Math.max(0, Math.min(1, (z - (kz - k.l / 2)) / k.l));
          const c = cFloor.clone().lerp(cWall, Math.pow(t, 2) * 0.55);
          return c;
        },
        parkMat,
      );
      kickerMesh.castShadow = false;
      rig.group.add(kickerMesh);
      const lipZ = kz + k.l / 2 - 0.25;
      const lipY = snowparkHeightAt(kx, lipZ) + 0.18;
      const lip = box(rig.group, k.w + 0.24, 0.16, 0.36, k.h > 1.4 ? parkAccent : parkAccent2, kx, lipY, lipZ);
      lip.castShadow = false;
      // Fanions aux deux coins de la lèvre.
      for (const s of [-1, 1] as const) {
        gateFlag(rig, kx + s * (k.w / 2 + 0.35), heightAt(kx + s * (k.w / 2 + 0.35), lipZ), lipZ, s > 0 ? '#818cf8' : '#fb923c', 1.9);
      }
    }

    // Portique d'entrée du park (visuel) et fanions de balisage latéraux.
    const entryZ = cz - SNOWPARK.halfLen - 5;
    archGate(rig, cx, heightAt(cx, entryZ), entryZ, 0, 5.2, 5.0, '#818cf8', 'SNOWPARK DES AROLLES');
    for (const side of [-1, 1] as const) {
      for (const zz of [-24, -12, 0, 12, 24]) {
        const fx = cx + side * (SNOWPARK.wallEdge + 2.2);
        const fz = cz + zz;
        gateFlag(rig, fx, snowparkHeightAt(fx, fz), fz, side > 0 ? '#818cf8' : '#fb923c', 2.7);
      }
    }
    // Panneau déporté à droite du départ, face au joueur.
    signPost(rig, 'SNOWPARK · HALFPIPE & KICKERS', '#4f46e5', '#eef2ff', zone.start.x - 6.4, zone.start.z + 2.4, zone.start.x, zone.start.z, 4.0);
  });

  // ── 8. Slalom de la Combe du Chamois ───────────────────────────────────────

  builders.set('combe', () => {
    const rig = newRig('combe');
    const gates: GateMarker[] = [];
    const list = COMBE_SLALOM_GATES;
    for (let i = 0; i < list.length; i++) {
      const gate = list[i];
      const gy = gate.y ?? heightAt(gate.x, gate.z);
      const prev = list[Math.max(0, i - 1)];
      const next = list[Math.min(list.length - 1, i + 1)];
      const yaw = i === list.length - 1 ? Math.atan2(gate.x - prev.x, gate.z - prev.z) : Math.atan2(next.x - prev.x, next.z - prev.z);
      const g = new THREE.Group();
      g.position.set(gate.x, gy, gate.z);
      g.rotation.y = yaw;
      const color = i % 2 === 0 ? '#ef4444' : '#3b82f6';
      const mat = ownMat(rig, color, 0.6);
      for (const side of [-1, 1] as const) {
        cyl(g, 0.065, 0.08, 3.1, ownMat(rig, '#f8fafc', 0.35), side * 3.6, 1.55, 0, 6);
        const flagGeo = new THREE.BufferGeometry();
        flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1.1, -0.15, 0, 0.9, -0.78, 0, 0, -0.62, 0], 3));
        flagGeo.setIndex([0, 1, 2, 0, 2, 3]);
        flagGeo.computeVertexNormals();
        const flagMat = mat.clone();
        flagMat.side = THREE.DoubleSide;
        rig.mats.push(flagMat);
        rig.baseEmissive.push(0.6);
        const flag = addMesh(g, flagGeo, flagMat, side * 3.6, 3.05, 0);
        flag.scale.x = side;
      }
      const ground = addMesh(g, new THREE.RingGeometry(1.1, 1.45, 18, 1, 0, Math.PI), mat, 0, 0.12, 0);
      ground.rotation.x = -Math.PI / 2;
      ground.scale.set(3.8, 1.6, 1);
      const num = addMesh(g, new THREE.CircleGeometry(0.5, 12), mat, 0, 0.14, 0);
      num.rotation.x = -Math.PI / 2;
      rig.group.add(g);
      gates.push({
        group: g,
        mats: [mat],
        baseColors: [new THREE.Color(color).getHex()],
        passedColor: new THREE.Color('#ffd166').getHex(),
        wasPassed: null,
      });
    }
    rig.gateSets.course = gates;
  });

  // ── API ────────────────────────────────────────────────────────────────────

  function updateClimbTarget(): void {
    if (!climbTarget) return;
    const n = climbTarget.local.length;
    const passed = Math.max(0, Math.floor(climbTarget.passed));
    const visible = climbTarget.zoneActive && passed < n;
    climbTarget.primary.visible = visible;
    climbTarget.alt.visible = false;
    if (!visible) return;
    const loc = climbTarget.local[Math.min(passed, n - 1)];
    climbTarget.primary.position.set(loc.p[0], loc.p[1], loc.p[2]);
    climbTarget.alt.visible = !!loc.a;
    if (loc.a) climbTarget.alt.position.set(loc.a[0], loc.a[1], loc.a[2]);
  }

  function setActive(zoneId: string | null): void {
    activeZone = zoneId;
    if (zoneId) ensureZone(zoneId);
    refreshActive();
  }

  function resolveGateSet(key: string): { rig: ZoneRig; markers: GateMarker[] } | null {
    const [base, variantRaw] = key.split('#');
    const variant = variantRaw ?? 'course';
    const rig = ensureZone(base);
    if (!rig) return null;
    const markers = rig.gateSets[variant];
    if (!markers) return null;
    return { rig, markers };
  }

  function setGateFocus(zoneId: string | null, key: string | null): void {
    if (!zoneId) return;
    const rig = ensureZone(zoneId);
    if (!rig) return;
    const focus = key ? (key.includes('#') ? key.split('#')[1] : 'course') : null;
    for (const [variant, markers] of Object.entries(rig.gateSets)) {
      const visible = !focus || variant === focus;
      for (const m of markers) m.group.visible = visible;
    }
  }

  function setGateProgress(zoneId: string | null, passed: number): void {
    if (!zoneId) return;
    ensureZone(zoneId);
    if (zoneId === 'voie-cristaux') {
      if (climbTarget) {
        climbTarget.passed = Math.max(0, Math.floor(passed));
        updateClimbTarget();
      }
      return;
    }
    const target = resolveGateSet(zoneId);
    if (!target) return;
    const count = Math.max(0, Math.floor(passed));
    for (let i = 0; i < target.markers.length; i++) {
      const marker = target.markers[i];
      const isPassed = i < count;
      if (marker.wasPassed === isPassed) continue;
      marker.wasPassed = isPassed;
      for (let m = 0; m < marker.mats.length; m++) {
        const mat = marker.mats[m];
        // Ne recolore pas les banderoles texte (matériau à texture).
        if (mat.map) continue;
        mat.color.setHex(isPassed ? marker.passedColor : marker.baseColors[m] ?? marker.baseColors[0]);
        mat.emissive.setHex(isPassed ? marker.passedColor : marker.baseColors[m] ?? marker.baseColors[0]);
      }
      marker.group.scale.setScalar(isPassed ? 0.95 : 1);
    }
  }

  function update(time: number, cameraPos?: THREE.Vector3): void {
    // Chargement paresseux + disparition des zones lointaines.
    if (cameraPos) {
      let budget = 1;
      for (const [id, c] of zoneCenters) {
        const dist = Math.hypot(cameraPos.x - c.x, cameraPos.z - c.z);
        if (!built.has(id)) {
          if (dist < buildDist && budget > 0 && id !== activeZone) {
            ensureZone(id);
            budget--;
          }
        } else {
          const rig = rigs.get(id);
          if (rig) rig.group.visible = id === activeZone || dist < renderDist;
        }
      }
    }
    for (const p of pulses) {
      if (p.amp > 0) {
        const s = p.baseScale + Math.sin(time * p.speed + p.phase) * p.amp;
        p.obj.scale.setScalar(s);
        if ((p.obj as THREE.Mesh).geometry instanceof THREE.OctahedronGeometry) p.obj.rotation.y = time * 1.4;
      }
    }
    // Particules ascendantes en spirale.
    for (const st of streams) {
      const { positions, seeds, height, r, cx, cz, baseY, spin } = st;
      for (let i = 0; i < seeds.length; i++) {
        const s = seeds[i];
        const cyc = (time * s.speedY + s.phase) % 1;
        const rad = r * (0.16 + 0.64 * cyc) * s.rad;
        const ang = s.angle + time * spin * (1 - cyc * 0.45) + cyc * 2.2;
        positions[i * 3] = cx + Math.cos(ang) * rad + Math.sin(time * 0.8 + s.wob) * (0.5 + cyc * 1.2);
        positions[i * 3 + 1] = baseY + 2 + cyc * height;
        positions[i * 3 + 2] = cz + Math.sin(ang) * rad + Math.cos(time * 0.65 + s.wob * 1.3) * (0.5 + cyc * 1.2);
      }
      (st.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    // Volutes nuageuses montantes (Points : 1 appel par thermique).
    for (const set of cloudSets) {
      const { positions, seeds } = set;
      for (let i = 0; i < seeds.length; i++) {
        const c = seeds[i];
        const cyc = (time * c.speed + c.phase) % 1;
        const ang = c.angle + time * 0.08 + cyc * 1.8;
        const rad = c.r * (0.7 + cyc * 0.5);
        positions[i * 3] = c.cx + Math.cos(ang) * rad;
        positions[i * 3 + 1] = c.baseY + 8 + cyc * c.height;
        positions[i * 3 + 2] = c.cz + Math.sin(ang) * rad;
      }
      (set.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    // Traînées de vent : glissent dans le sens du flux, avec un léger balancement.
    for (const w of windRibbons) {
      const { pos, seeds, cx, cz, baseY, dirX, dirZ, travel } = w;
      for (let i = 0; i < seeds.length; i++) {
        const s = seeds[i];
        const cyc = (time * s.speed + s.phase) % 1;
        const along = (cyc - 0.5) * travel;
        const sway = Math.sin(time * 0.55 + s.phase * 9) * 5;
        const x = cx + s.ox + dirX * along - dirZ * sway;
        const z = cz + s.oz + dirZ * along + dirX * sway;
        const y = baseY + s.oy + Math.sin(time * 0.5 + s.phase * 11) * 2.4;
        const fade = Math.sin(cyc * Math.PI);
        const l = s.len * (0.25 + 0.75 * fade);
        pos[i * 6] = x;
        pos[i * 6 + 1] = y;
        pos[i * 6 + 2] = z;
        pos[i * 6 + 3] = x + dirX * l;
        pos[i * 6 + 4] = y + 0.35 * l;
        pos[i * 6 + 5] = z + dirZ * l;
      }
      (w.line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    // Anneaux de sélection des prises : pulsation douce.
    if (climbTarget && climbTarget.primary.visible) {
      const sc = 1 + Math.sin(time * 4.2) * 0.14;
      climbTarget.primary.scale.setScalar(sc);
      climbTarget.alt.scale.setScalar(1 + Math.sin(time * 4.2 + 1.4) * 0.14);
    }
    // Oiseaux planeurs.
    for (const b of birds) {
      const cyc = (time * b.climb + b.phase * 0.07) % 1;
      const ang = b.phase + time * b.speed;
      const y = b.baseY + 20 + cyc * 42;
      const rad = b.radius + Math.sin(time * 0.22 + b.phase) * 2.5;
      b.group.position.set(b.cx + Math.cos(ang) * rad, y, b.cz + Math.sin(ang) * rad);
      // Cap tangent à l'orbite.
      b.group.rotation.y = -ang;
      b.group.rotation.z = -0.22;
      const flap = Math.sin(time * b.flap + b.phase) * 0.42;
      b.wingL.rotation.z = 0.12 + flap;
      b.wingR.rotation.z = -0.12 - flap;
    }
    for (const mat of activeMats) {
      mat.emissiveIntensity = 1.9 + Math.sin(time * 3.1) * 0.25;
    }
  }

  function dispose(): void {
    const seenGeo = new Set<THREE.BufferGeometry>();
    const seenMat = new Set<THREE.Material>();
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && !seenGeo.has(mesh.geometry)) {
        seenGeo.add(mesh.geometry);
        mesh.geometry.dispose();
      }
      const matRaw = mesh.material as THREE.Material | THREE.Material[] | undefined;
      const mats = Array.isArray(matRaw) ? matRaw : matRaw ? [matRaw] : [];
      for (const m of mats) {
        if (seenMat.has(m)) continue;
        seenMat.add(m);
        const anyMat = m as THREE.MeshStandardMaterial;
        anyMat.map?.dispose();
        m.dispose();
      }
    });
    group.clear();
    rigs.clear();
    built.clear();
    builders.clear();
  }

  // La combe est la seule zone construite au démarrage (autour du point de départ).
  ensureZone('combe');

  return { group, setActive, setGateProgress, setGateFocus, update, builtCount: () => built.size, dispose };
}
