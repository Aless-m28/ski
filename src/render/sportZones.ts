/**
 * Rendu 3D des zones dédiées du Lot 3 : falaises et anneaux du wingsuit, belvédère et
 * thermiques du parapente, circuit motoneige, sentier VTT, lac gelé, voie d'escalade,
 * snowpark et portiques du slalom de la Combe.
 */
import * as THREE from 'three';
import { COMBE_SLALOM_GATES } from '../game/courses';
import { LAKE, ZONES, iceHeightAt, type ClimbHold, type Gate, type Ring3D, type SportZone } from '../game/activities';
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
  update(time: number): void;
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

interface Riser {
  obj: THREE.Object3D;
  baseY: number;
  span: number;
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

function bannerTexture(text: string, bg: string, fg = '#ffffff', w = 256, h = 64): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.fillStyle = fg;
  ctx.font = `800 ${Math.round(h * 0.52)}px ${FONT}`;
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
  const grad = ctx.createRadialGradient(size * 0.42, size * 0.4, 20, size / 2, size / 2, size * 0.58);
  grad.addColorStop(0, '#b9ecfb');
  grad.addColorStop(0.55, '#7fd4ee');
  grad.addColorStop(1, '#4d9fc4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  // Zébrures de patinage et fissures.
  ctx.lineCap = 'round';
  for (let i = 0; i < 26; i++) {
    const y = (i / 26) * size + Math.sin(i * 2.1) * 14;
    ctx.strokeStyle = `rgba(255,255,255,${0.1 + (i % 4) * 0.06})`;
    ctx.lineWidth = 1 + (i % 3);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(size * 0.3, y + Math.sin(i) * 26, size * 0.66, y - Math.cos(i * 1.7) * 30, size, y + Math.sin(i * 0.7) * 12);
    ctx.stroke();
  }
  for (let i = 0; i < 9; i++) {
    let x = (i / 9) * size + 30;
    let y = (i * 173) % size;
    ctx.strokeStyle = 'rgba(20,70,100,0.35)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += Math.sin(i * 3 + k) * 34 + 18;
      y += Math.cos(i + k * 2) * 26;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function createSportZones(lowPower = false): SportZonesRender {
  const group = new THREE.Group();
  group.name = 'zones-sport';
  const low = lowPower;
  const rigs = new Map<string, ZoneRig>();
  const activeMats: THREE.MeshStandardMaterial[] = [];
  const pulses: Pulse[] = [];
  const risers: Riser[] = [];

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

  // ── Helpers de portiques & balises ─────────────────────────────────────────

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
    const pole = cyl(g, 0.06, 0.075, height, poleMat, 0, height / 2, 0, 6);
    pole.castShadow = false;
    const flagGeo = new THREE.BufferGeometry();
    const w = 0.95;
    const fh = 0.6;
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
    const marker: GateMarker = {
      group: g,
      mats: [mat, flagMat],
      baseColors: [new THREE.Color(color).getHex(), new THREE.Color(color).getHex()],
      passedColor: new THREE.Color('#ffd166').getHex(),
      wasPassed: null,
    };
    rig.group.add(g);
    return marker;
  }

  /** Portique à deux poteaux + banderole, orienté perpendiculairement à la piste. */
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
      // Pied lesté.
      box(g, 0.55, 0.16, 0.55, shared.dark, side * halfWidth, 0.08, 0);
      for (const yy of [height * 0.32, height * 0.64]) {
        cyl(g, 0.12, 0.12, 0.16, mat, side * halfWidth, yy, 0, 8);
      }
    }
    box(g, halfWidth * 2 + 0.35, 0.22, 0.14, mat, 0, height - 0.06, 0);
    // Banderole tendue sous la barre.
    const bw = halfWidth * 1.65;
    const bh = 0.72;
    let bannerMat: THREE.MeshStandardMaterial;
    if (label) {
      const tex = bannerTexture(label, '#111c2a');
      bannerMat = new THREE.MeshStandardMaterial({
        map: tex ?? undefined,
        color: '#ffffff',
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 0.16,
        roughness: 0.7,
        metalness: 0,
        side: THREE.DoubleSide,
      });
    } else {
      bannerMat = mat.clone();
      bannerMat.side = THREE.DoubleSide;
    }
    rig.mats.push(bannerMat);
    rig.baseEmissive.push(label ? 0.16 : 0.5);
    const banner = addMesh(g, new THREE.PlaneGeometry(bw, bh), bannerMat, 0, height - 0.56, 0.02);
    banner.castShadow = false;
    // Fanions latéraux.
    for (const side of [-1, 1] as const) {
      const pennant = addMesh(g, new THREE.ConeGeometry(0.22, 0.55, 3), mat, side * (halfWidth + 0.18), height - 0.35, 0);
      pennant.rotation.z = Math.PI / 2;
    }
    const marker: GateMarker = {
      group: g,
      mats: [mat, bannerMat],
      baseColors: [new THREE.Color(color).getHex(), label ? new THREE.Color('#ffffff').getHex() : new THREE.Color(color).getHex()],
      passedColor: new THREE.Color('#ffd166').getHex(),
      wasPassed: null,
    };
    rig.group.add(g);
    return marker;
  }

  function slalomPole(rig: ZoneRig, x: number, y: number, z: number, color: THREE.ColorRepresentation): GateMarker {
    const marker = gateFlag(rig, x, y, z, color, 2.2);
    // Plot au sol pour bien marquer la porte.
    const ring = addMesh(marker.group, new THREE.TorusGeometry(0.55, 0.07, 5, low ? 12 : 20), shared.cream, 0, 0.06, 0);
    ring.rotation.x = Math.PI / 2;
    return marker;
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
      // Fanion numéroté au sommet de l'anneau.
      for (const side of [-1, 1] as const) {
        const bead = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), matCore);
        bead.position.set(side * r.r * 0.8, 0, 0.1);
        g.add(bead);
      }
      rig.group.add(g);
      pulses.push({ obj: g, baseScale: 1, amp: 0.035, speed: 2.1, phase: i * 0.9 });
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
    // Croix directionnelle et balise lumineuse.
    const mast = ownMat(rig, color, 1.1);
    cyl(g, 0.07, 0.09, 2.4, shared.metal, 0, 1.2, 0, 6);
    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), mast);
    beacon.position.set(0, 3.1, 0);
    g.add(beacon);
    pulses.push({ obj: beacon, baseScale: 1, amp: 0.14, speed: 2.6, phase: 0 });
    pulses.push({ obj: g, baseScale: 1, amp: 0, speed: 1, phase: 0 });
    rig.group.add(g);
  }

  // ── 1. Wingsuit : falaise de l'Aigle ───────────────────────────────────────

  {
    const zone = ZONES.find((z) => z.id === 'wingsuit-falaise') as SportZone;
    const rig = newRig(zone.id);
    const startY = zone.start.y ?? heightAt(zone.start.x, zone.start.z) + 24;
    const platform = new THREE.Group();
    platform.position.set(zone.start.x, startY, zone.start.z);
    platform.rotation.y = zone.start.yaw;
    rig.group.add(platform);

    const accent = ownMat(rig, '#f97316', 0.65, { roughness: 0.45 });
    // Passerelle de décollage (le joueur regarde vers +z local).
    box(platform, 6.2, 0.34, 9, shared.wood, 0, -0.17, 2.2).receiveShadow = false;
    box(platform, 6.5, 0.1, 9.3, accent, 0, 0.03, 2.2);
    for (const side of [-1, 1] as const) {
      // Garde-corps et poteaux.
      for (let i = 0; i < 5; i++) {
        cyl(platform, 0.06, 0.06, 1.15, shared.dark, side * 2.95, 0.55, -2 + i * 2.1, 6);
      }
      box(platform, 0.08, 0.08, 8.8, accent, side * 2.95, 1.1, 2.2);
      // Poutres de soutien sous la passerelle.
      const beam = box(platform, 0.28, 0.28, 7.5, shared.rockDark, side * 2.2, -1.9, 1.1);
      beam.rotation.x = 0.38;
      // Fanions de décollage.
      for (const zz of [-2, 6.4]) {
        cyl(platform, 0.045, 0.05, 3, shared.metal, side * 3.1, 1.5, zz, 5);
        const pennant = addMesh(platform, new THREE.ConeGeometry(0.34, 0.95, 3), accent, side * 3.1, 3.1, zz - 0.45);
        pennant.rotation.x = Math.PI / 2;
        pennant.scale.set(1, 1, 0.35);
      }
    }
    // Panneau « DÉCOLLAGE WINGSUIT » face au joueur.
    const tex = bannerTexture('WINGSUIT · DÉCOLLAGE', '#f97316', '#fff7ed', 512, 96);
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.25, roughness: 0.6, side: THREE.DoubleSide });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.25);
      const sign = addMesh(platform, new THREE.PlaneGeometry(5.2, 0.95), signMat, 0, 3.85, -2.05);
      sign.rotation.y = Math.PI;
      for (const side of [-1, 1] as const) cyl(platform, 0.07, 0.07, 3.9, shared.metal, side * 2.65, 1.95, -2.05, 6);
    }
    // Bloc de falaise qui porte la passerelle.
    box(platform, 16, 27, 12, shared.rock, -2.5, -13.6, -2.2);
    const spireL = addMesh(platform, new THREE.ConeGeometry(5.4, 21, 6), shared.rockDark, -10, -3.5, -3);
    spireL.rotation.y = 0.5;
    const spireR = addMesh(platform, new THREE.ConeGeometry(4.6, 16, 6), shared.rock, 8.5, -8, -4);
    spireR.rotation.y = 1.1;
    const spireFront = addMesh(platform, new THREE.ConeGeometry(3.2, 12, 5), shared.rockDark, 1, -17, 6);
    spireFront.rotation.y = 0.3;

    if (zone.rings) buildRings(rig, zone.rings, zone.start, zone.landing!, '#f97316');
    if (zone.landing) buildLanding(rig, zone.landing.x, zone.landing.y, zone.landing.z, zone.landing.r, '#f97316');
  }

  // ── 2. Parapente : décollage du Belvédère ──────────────────────────────────

  {
    const zone = ZONES.find((z) => z.id === 'parapente-belvedere') as SportZone;
    const rig = newRig(zone.id);
    const startY = zone.start.y ?? heightAt(zone.start.x, zone.start.z) + 12;
    const ramp = new THREE.Group();
    ramp.position.set(zone.start.x, startY, zone.start.z);
    ramp.rotation.y = zone.start.yaw;
    rig.group.add(ramp);

    const accent = ownMat(rig, '#38bdf8', 0.75, { roughness: 0.42 });
    // Rampe de décollage en pente douce vers l'avant (+z local).
    box(ramp, 5.6, 0.26, 9, shared.snow, 0, 0.45, 2.8).rotation.x = 0.16;
    box(ramp, 5.9, 0.12, 9.2, accent, 0, 0.6, 2.8).rotation.x = 0.16;
    for (const side of [-1, 1] as const) {
      cyl(ramp, 0.06, 0.07, 1.5, shared.metal, side * 2.85, 0.75, -0.6, 6);
      const flagMat = accent;
      const flag = addMesh(ramp, new THREE.ConeGeometry(0.3, 0.9, 3), flagMat, side * 2.85, 1.85, -1.1);
      flag.rotation.x = Math.PI / 2;
      flag.scale.set(1, 1, 0.3);
      // Manche à air.
      cyl(ramp, 0.05, 0.05, 3.2, shared.metal, side * 3.3, 1.6, 5.6, 6);
    }
    const windsockMat = ownMat(rig, '#fb923c', 0.6, { side: THREE.DoubleSide });
    const sockGeo = new THREE.CylinderGeometry(0.18, 0.42, 1.7, 8, 1, true);
    sockGeo.rotateZ(Math.PI / 2);
    const sock = addMesh(ramp, sockGeo, windsockMat, 3.3, 3.2, 4.7);
    sock.rotation.y = 0.4;
    const tex = bannerTexture('PARAPENTE · BELVÉDÈRE', '#0ea5e9', '#f0f9ff', 512, 96);
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.25, roughness: 0.6, side: THREE.DoubleSide });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.25);
      const sign = addMesh(ramp, new THREE.PlaneGeometry(5.4, 0.95), signMat, 0, 2.9, -1.2);
      sign.rotation.y = Math.PI;
      for (const side of [-1, 1] as const) cyl(ramp, 0.07, 0.07, 3.2, shared.metal, side * 2.75, 1.6, -1.25, 6);
    }
    // Butte rocheuse du belvédère.
    const knoll = addMesh(ramp, new THREE.ConeGeometry(9, 15, 7), shared.rock, 0, -7.2, -3.2);
    knoll.rotation.y = 0.4;

    if (zone.rings) buildRings(rig, zone.rings, zone.start, zone.landing!, '#38bdf8');
    if (zone.landing) buildLanding(rig, zone.landing.x, zone.landing.y, zone.landing.z, zone.landing.r, '#38bdf8');

    // Courants ascendants visibles : colonnes translucides + anneaux montants.
    for (const th of zone.thermals ?? []) {
      const base = heightAt(th.x, th.z);
      const colMat = new THREE.MeshBasicMaterial({
        color: '#7dd3fc',
        transparent: true,
        opacity: 0.085,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const col = addMesh(rig.group, new THREE.CylinderGeometry(th.r * 0.52, th.r * 0.72, 64, low ? 10 : 18, 1, true), colMat, th.x, base + 32, th.z);
      col.renderOrder = 2;
      const ringMat = new THREE.MeshBasicMaterial({ color: '#a5f3fc', transparent: true, opacity: 0.55 });
      rig.mats.push(colMat as unknown as THREE.MeshStandardMaterial);
      rig.baseEmissive.push(0);
      const rings = low ? 3 : 4;
      for (let i = 0; i < rings; i++) {
        const ring = addMesh(rig.group, new THREE.TorusGeometry(th.r * (0.26 + i * 0.05), 0.22, 5, low ? 14 : 22), ringMat, th.x, base + 2, th.z);
        ring.rotation.x = Math.PI / 2;
        risers.push({ obj: ring, baseY: base + 1.5, span: 52, speed: 3.6 + i * 0.25, phase: i / rings });
      }
      // Girouette / fanion au sol du thermique.
      const marker = gateFlag(rig, th.x, base, th.z, '#38bdf8', 2.4);
      marker.group.userData.thermal = true;
    }
  }

  // ── 3. Motoneige : circuit des Bergers ─────────────────────────────────────

  {
    const zone = ZONES.find((z) => z.id === 'circuit-snowmobile') as SportZone;
    const rig = newRig(zone.id);
    const course: GateMarker[] = [];
    const cx = zone.center.x;
    const cz = zone.center.z;
    for (let i = 0; i < (zone.gates ?? []).length; i++) {
      const gate = (zone.gates as Gate[])[i];
      const gy = heightAt(gate.x, gate.z);
      const radial = Math.atan2(gate.x - cx, gate.z - cz);
      const m = archGate(rig, gate.x, gy, gate.z, radial, Math.min(7.5, gate.r * 0.62), 4.6, '#a78bfa', i === 0 ? 'DÉPART · CIRCUIT' : undefined);
      course.push(m);
    }
    rig.gateSets.course = course;
    // Slalom : balises disposées dans la clairière centrale.
    const slalom: GateMarker[] = [];
    for (const gate of zone.slalomGates ?? []) {
      slalom.push(slalomPole(rig, gate.x, heightAt(gate.x, gate.z), gate.z, '#f472b6'));
    }
    rig.gateSets.slalom = slalom;
    // Panneau de la zone près du départ.
    const baseY = heightAt(zone.start.x, zone.start.z);
    const signG = new THREE.Group();
    signG.position.set(zone.start.x + 7, baseY, zone.start.z - 3);
    rig.group.add(signG);
    const tex = bannerTexture('CIRCUIT MOTONEIGE', '#6d28d9', '#f5f3ff', 384, 84);
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.22, roughness: 0.65, side: THREE.DoubleSide });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.22);
      addMesh(signG, new THREE.PlaneGeometry(4.4, 1), signMat, 0, 2.4, 0).rotation.y = -0.4;
    }
    for (const side of [-1, 1] as const) cyl(signG, 0.07, 0.08, 2.4, shared.dark, side * 1.7, 1.2, 0, 6);
  }

  // ── 4. VTT : sentier des Arolles ───────────────────────────────────────────

  {
    const zone = ZONES.find((z) => z.id === 'vtt-sentier') as SportZone;
    const rig = newRig(zone.id);
    const course: GateMarker[] = [];
    for (let i = 0; i < (zone.gates ?? []).length; i++) {
      const gate = (zone.gates as Gate[])[i];
      const gy = heightAt(gate.x, gate.z);
      // Orientation vers le point suivant (ou le centre du sentier).
      const next = (zone.gates as Gate[])[i + 1];
      const yaw = next ? Math.atan2(next.x - gate.x, next.z - gate.z) : Math.atan2(zone.center.x - gate.x, zone.center.z - gate.z);
      const m = archGate(rig, gate.x, gy, gate.z, yaw, 3.8, 3.2, '#22c55e', i === 0 ? 'DÉPART VTT' : undefined);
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
      // Rail surélevé : poutre + deux supports + fanions.
      const beam = box(g, 0.42, 0.16, 5.6, mat, 0, 1.05, 0);
      beam.castShadow = false;
      const stripe = box(g, 0.44, 0.06, 5.4, shared.cream, 0, 1.15, 0);
      stripe.castShadow = false;
      for (const zz of [-2.1, 2.1]) {
        box(g, 0.5, 0.95, 0.34, shared.wood, 0, 0.48, zz);
        const rampL = box(g, 0.18, 0.1, 1.5, mat, 0, 0.55, zz + (zz < 0 ? -1.0 : 1.0));
        rampL.rotation.x = zz < 0 ? 0.36 : -0.36;
      }
      for (const side of [-1, 1] as const) {
        const f = slalomPole(rig, 0, 0, 0, '#f59e0b');
        rig.group.remove(f.group);
        f.group.position.set(side * 1.9, 0, -2.6);
        g.add(f.group);
        rig.mats.push(...f.mats);
        rig.baseEmissive.push(0.55, 0.55);
      }
      rig.group.add(g);
      const marker: GateMarker = {
        group: g,
        mats: [mat],
        baseColors: [new THREE.Color('#f59e0b').getHex()],
        passedColor: new THREE.Color('#ffd166').getHex(),
        wasPassed: null,
      };
      rails.push(marker);
    }
    rig.gateSets.rails = rails;

    const baseY = heightAt(zone.start.x, zone.start.z);
    const signG = new THREE.Group();
    signG.position.set(zone.start.x - 4, baseY, zone.start.z + 2);
    signG.rotation.y = 0.35;
    rig.group.add(signG);
    const tex = bannerTexture('SENTIER VTT DES AROLLES', '#15803d', '#f0fdf4', 420, 84);
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.22, roughness: 0.65, side: THREE.DoubleSide });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.22);
      addMesh(signG, new THREE.PlaneGeometry(4.6, 0.95), signMat, 0, 2.4, 0);
    }
    for (const side of [-1, 1] as const) cyl(signG, 0.07, 0.08, 2.4, shared.wood, side * 1.8, 1.2, 0, 6);
  }

  // ── 5. Lac gelé de Valmont ─────────────────────────────────────────────────

  {
    const zone = ZONES.find((z) => z.id === 'lac-glace') as SportZone;
    const rig = newRig(zone.id);
    const cx = LAKE.cx;
    const cz = LAKE.cz;
    const centerY = LAKE.yAt(cz);
    const seg = low ? 28 : 48;

    // Plaque de glace épousant légèrement la pente de la vallée.
    const iceGeo = new THREE.CircleGeometry(LAKE.radius, seg);
    iceGeo.rotateX(-Math.PI / 2);
    const pos = iceGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const wx = cx + pos.getX(i);
      const wz = cz + pos.getZ(i);
      // Bord légèrement relevé pour ne pas z-fighter avec le sol.
      const edge = Math.hypot(pos.getX(i), pos.getZ(i)) / LAKE.radius;
      pos.setY(i, iceHeightAt(wx, wz) - centerY + 0.12 - Math.max(0, edge - 0.9) * 0.6);
    }
    pos.needsUpdate = true;
    iceGeo.computeVertexNormals();
    const tex = iceTexture();
    const iceMat = ownMat(rig, '#9be4f8', 0.32, {
      map: tex ?? undefined,
      roughness: 0.14,
      metalness: 0.18,
      transparent: true,
      opacity: 0.9,
      envMapIntensity: 1.3,
    });
    const ice = addMesh(rig.group, iceGeo, iceMat, cx, centerY, cz);
    ice.receiveShadow = true;
    ice.renderOrder = 1;

    // Bourrelet de neige autour du lac.
    const rimMat = shared.snow;
    const rim = addMesh(rig.group, new THREE.TorusGeometry(LAKE.radius + 0.6, 1.15, 6, seg), rimMat, cx, centerY + 0.25, cz);
    rim.rotation.x = Math.PI / 2;
    rim.scale.set(1, 0.84, 0.45);

    // Reflets / zébrures lumineuses supplémentaires.
    const glintMat = new THREE.MeshBasicMaterial({ color: '#e0f7ff', transparent: true, opacity: 0.35 });
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const rr = 8 + (i % 3) * 6;
      const glint = addMesh(rig.group, new THREE.PlaneGeometry(5 + (i % 2) * 3, 0.22), glintMat, cx + Math.cos(a) * rr, centerY + 0.32, cz + Math.sin(a) * rr * 0.7);
      glint.rotation.x = -Math.PI / 2;
      glint.rotation.z = a + 0.6;
    }
    rig.mats.push(glintMat as unknown as THREE.MeshStandardMaterial);
    rig.baseEmissive.push(0);

    // Plots de l'anneau de vitesse.
    const course: GateMarker[] = [];
    for (const gate of zone.gates ?? []) {
      const gy = iceHeightAt(gate.x, gate.z);
      const m = slalomPole(rig, gate.x, gy, gate.z, '#22d3ee');
      const marker = addMesh(m.group, new THREE.ConeGeometry(0.32, 0.8, 8), ownMat(rig, '#fb923c', 0.6), 0, 0.4, 0);
      marker.castShadow = false;
      course.push(m);
    }
    rig.gateSets.course = course;
    const slalom: GateMarker[] = [];
    for (const gate of zone.slalomGates ?? []) {
      slalom.push(slalomPole(rig, gate.x, iceHeightAt(gate.x, gate.z), gate.z, '#f43f5e'));
    }
    rig.gateSets.slalom = slalom;

    // Chalet / panneau du lac sur la berge.
    const signG = new THREE.Group();
    const signZ = cz + LAKE.radius - 2;
    signG.position.set(cx + 14, heightAt(cx + 14, signZ), signZ);
    signG.rotation.y = -0.25;
    rig.group.add(signG);
    const bTex = bannerTexture('LAC GELÉ · PATINAGE', '#0e7490', '#ecfeff', 420, 84);
    if (bTex) {
      const signMat = new THREE.MeshStandardMaterial({ map: bTex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.25, roughness: 0.6, side: THREE.DoubleSide });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.25);
      addMesh(signG, new THREE.PlaneGeometry(4.6, 0.95), signMat, 0, 2.5, 0);
    }
    for (const side of [-1, 1] as const) cyl(signG, 0.07, 0.08, 2.5, shared.wood, side * 1.8, 1.25, 0, 6);
  }

  // ── 6. Voie des Cristaux : paroi d'escalade ────────────────────────────────

  {
    const zone = ZONES.find((z) => z.id === 'voie-cristaux') as SportZone;
    const rig = newRig(zone.id);
    const sx = zone.start.x;
    const sz = zone.start.z;
    const baseY = zone.baseY ?? heightAt(sx, sz);
    const tilt = -Math.atan2(6, 46);
    const wall = new THREE.Group();
    wall.position.set(sx, baseY, sz - 0.4);
    wall.rotation.x = tilt;
    rig.group.add(wall);

    // Dalle rocheuse inclinée qui suit la ligne des prises.
    const slab = box(wall, 15, 48, 2.6, shared.rock, 0, 24, -1.3);
    slab.receiveShadow = true;
    // Reliefs rocheux latéraux et crête.
    const chunks: Array<[number, number, number, number]> = [
      [-8.4, 10, -1.2, 4.2],
      [8.2, 16, -1.4, 4.8],
      [-7.4, 30, -1.3, 4.4],
      [7.8, 37, -1.2, 3.8],
      [-4, 47.5, -1.6, 4.4],
      [3.5, 48.2, -1.5, 3.6],
    ];
    for (const [x, y, z, s] of chunks) {
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), shared.rockDark);
      rock.position.set(x, y, z);
      rock.scale.set(0.9, 1.4, 0.8);
      rock.rotation.set(x * 0.1, y * 0.07, 0.4);
      wall.add(rock);
    }
    // Éclats de cristal décoratifs (rappel du nom de la voie).
    const crystalMat = ownMat(rig, '#f0abfc', 0.9, { roughness: 0.2, metalness: 0.15, transparent: true, opacity: 0.9 });
    for (let i = 0; i < 6; i++) {
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.55 + (i % 3) * 0.22, 0), crystalMat);
      const side = i % 2 === 0 ? -1 : 1;
      c.position.set(side * (6.4 + (i % 3) * 0.5), 8 + i * 6.6, 0.35 - i * 0.1);
      c.rotation.set(0.4 * i, 0.7 * i, 0.2);
      wall.add(c);
    }

    // Prises : 16 blocs colorés alignés sur la voie.
    const holdColors = ['#fb7185', '#fbbf24', '#67e8f9'];
    const holdMats = holdColors.map((c) => ownMat(rig, c, 0.7, { roughness: 0.4 }));
    const holdGeo = new THREE.DodecahedronGeometry(0.44, 0);
    const holds: ClimbHold[] = zone.holds ?? [];
    for (let i = 0; i < holds.length; i++) {
      const h = holds[i];
      const hx = h.x - sx;
      const hy = h.y + 0.9;
      const localY = (hy + 0.1293 * Math.abs(h.z - sz)) / 0.9916;
      const localZ = 0.42;
      const mesh = new THREE.Mesh(holdGeo, holdMats[i % 3]);
      mesh.position.set(hx, localY, localZ);
      mesh.scale.set(1.05, 0.72, 0.62);
      mesh.rotation.set(i * 0.5, i * 0.9, i * 0.3);
      wall.add(mesh);
    }
    // Corde et relais au sommet.
    const ropeMat = ownMat(rig, '#fde68a', 0.25, { roughness: 0.8 });
    cyl(wall, 0.035, 0.035, 46.5, ropeMat, 0.15, 23.2, 0.62, 5);
    const anchor = addMesh(wall, new THREE.TorusGeometry(0.42, 0.09, 6, 14), shared.metal, 0.15, 46.8, 0.62);
    anchor.rotation.y = Math.PI / 2;
    // Tapis de départ au pied de la voie.
    const mat2 = ownMat(rig, zone.color, 0.35, { roughness: 0.7 });
    box(rig.group, 5.2, 0.16, 4.2, mat2, sx, baseY + 0.12, sz - 2.2);
    const tex = bannerTexture('VOIE DES CRISTAUX · 46 M', '#be123c', '#fff1f2', 460, 84);
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({ map: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.22, roughness: 0.65, side: THREE.DoubleSide });
      rig.mats.push(signMat);
      rig.baseEmissive.push(0.22);
      const signG = new THREE.Group();
      signG.position.set(sx - 6.4, heightAt(sx - 6.4, sz - 2), sz - 2);
      signG.rotation.y = 0.3;
      rig.group.add(signG);
      addMesh(signG, new THREE.PlaneGeometry(4.6, 0.85), signMat, 0, 2.2, 0);
      for (const s of [-1, 1] as const) cyl(signG, 0.07, 0.08, 2.2, shared.dark, s * 1.8, 1.1, 0, 6);
    }
  }

  // ── 7. Snowpark des Arolles : halfpipe + kickers ───────────────────────────

  {
    const zone = ZONES.find((z) => z.id === 'snowpark-arolles') as SportZone;
    const rig = newRig(zone.id);
    const cx = zone.center.x;
    const cz = zone.center.z;
    const halfLen = 27;
    const ySouth = heightAt(cx, cz - halfLen);
    const yNorth = heightAt(cx, cz + halfLen);
    const park = new THREE.Group();
    park.position.set(cx, (ySouth + yNorth) / 2 + 0.35, cz);
    park.rotation.x = -Math.atan2(yNorth - ySouth, halfLen * 2);
    rig.group.add(park);

    const snowMat = ownMat(rig, '#f3f8ff', 0.1, { roughness: 0.88 });
    const accent = ownMat(rig, '#818cf8', 0.7, { roughness: 0.45 });
    const accent2 = ownMat(rig, '#fb923c', 0.65, { roughness: 0.45 });

    // Fond du halfpipe.
    box(park, 11, 0.3, halfLen * 2, snowMat, 0, -0.1, 0);
    // Murs de neige inclinés + coping.
    for (const side of [-1, 1] as const) {
      const wall = box(park, 0.9, 8.2, halfLen * 2, snowMat, side * 7.8, 1.45, 0);
      wall.rotation.z = side * 0.62;
      const coping = cyl(park, 0.17, 0.17, halfLen * 2, accent, side * 9.35, 3.55, 0, 8);
      coping.rotation.x = Math.PI / 2;
      // Lignes peintes sur la neige.
      for (const zz of [-18, 0, 18]) {
        const stripe = box(park, 0.35, 0.04, 5.5, accent2, side * 4.9, 0.55, zz);
        stripe.rotation.z = side * 0.62;
      }
    }
    // Kickers / tables alignés le long du park.
    const kickers: Array<{ x: number; z: number; w: number; h: number; mat: THREE.Material; roll: boolean }> = [
      { x: -2.2, z: -13, w: 5.2, h: 0.95, mat: accent2, roll: false },
      { x: 2.2, z: 0, w: 5.2, h: 1.15, mat: accent, roll: false },
      { x: -2.2, z: 13, w: 5.2, h: 0.95, mat: accent2, roll: false },
      { x: 0, z: 21, w: 5.6, h: 0.9, mat: accent, roll: true },
    ];
    for (const k of kickers) {
      const ramp = box(park, k.w, 0.28, 7.6, snowMat, k.x, k.h * 0.52, k.z);
      ramp.rotation.x = -0.24;
      const lip = box(park, k.w + 0.3, 0.22, 0.55, k.mat, k.x, k.h * 0.52 + 0.95, k.z + 3.6);
      lip.rotation.x = -0.24;
      // Structure latérale colorée.
      for (const side of [-1, 1] as const) {
        const rail = box(park, 0.2, 0.55, 6.4, k.mat, k.x + side * (k.w / 2 + 0.1), k.h * 0.52 + 0.2, k.z);
        rail.rotation.x = -0.24;
      }
    }
    // Deux modules freestyle : box et rail arc-en-ciel.
    box(park, 2.6, 0.75, 1.5, snowMat, 0.5, 0.44, -22);
    box(park, 2.7, 0.18, 0.5, accent, 0.5, 0.86, -22);
    const rainbow = addMesh(park, new THREE.TorusGeometry(2.4, 0.13, 6, 14, Math.PI), accent2, 0, 0.15, 8);
    rainbow.rotation.y = Math.PI / 2;
    rainbow.rotation.z = 0;
    // Entrée du park : portique.
    const entry = archGate(rig, cx, heightAt(cx, cz - 34), cz - 34, 0, 4.6, 4.2, '#818cf8', 'SNOWPARK');
    rig.gateSets.course = [entry];
    // Fanions le long du park.
    for (const side of [-1, 1] as const) {
      for (const zz of [-20, -7, 7, 20]) {
        const gy = heightAt(cx + side * 11.5, cz + zz);
        gateFlag(rig, cx + side * 11.5, gy, cz + zz, side > 0 ? '#818cf8' : '#fb923c', 2.7);
      }
    }
  }

  // ── 8. Slalom de la Combe du Chamois ───────────────────────────────────────

  {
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
      // Deux poteaux + fanions + ligne au sol.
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
  }

  // ── API ────────────────────────────────────────────────────────────────────

  function setActive(zoneId: string | null): void {
    activeMats.length = 0;
    for (const [id, rig] of rigs) {
      const active = id === zoneId;
      for (let i = 0; i < rig.mats.length; i++) {
        const mat = rig.mats[i];
        const base = rig.baseEmissive[i] ?? 0.4;
        mat.emissiveIntensity = base * (active ? 1.85 : 1);
      }
      if (active && rig.accent instanceof THREE.MeshStandardMaterial) activeMats.push(rig.accent);
      rig.group.userData.active = active && id !== 'combe';
    }
  }

  function resolveGateSet(key: string): { rig: ZoneRig; markers: GateMarker[] } | null {
    const [base, variantRaw] = key.split('#');
    const variant = variantRaw ?? 'course';
    const rig = rigs.get(base);
    if (!rig) return null;
    const markers = rig.gateSets[variant];
    if (!markers) return null;
    return { rig, markers };
  }

  function setGateProgress(zoneId: string | null, passed: number): void {
    if (!zoneId) return;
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
        mat.color.setHex(isPassed ? marker.passedColor : marker.baseColors[m] ?? marker.baseColors[0]);
        mat.emissive.setHex(isPassed ? marker.passedColor : marker.baseColors[m] ?? marker.baseColors[0]);
      }
      // Atténue les portiques déjà franchis (et les remet à l'échelle au tour suivant).
      marker.group.scale.setScalar(isPassed ? 0.94 : 1);
    }
  }

  function update(time: number): void {
    for (const p of pulses) {
      if (p.amp > 0) {
        const s = p.baseScale + Math.sin(time * p.speed + p.phase) * p.amp;
        p.obj.scale.setScalar(s);
        if ((p.obj as THREE.Mesh).geometry instanceof THREE.OctahedronGeometry) p.obj.rotation.y = time * 1.4;
      }
    }
    for (const r of risers) {
      const cycle = ((time * r.speed) / r.span + r.phase) % 1;
      r.obj.position.y = r.baseY + cycle * r.span;
      const fade = Math.sin(cycle * Math.PI);
      const mat = (r.obj as THREE.Mesh).material as THREE.MeshBasicMaterial;
      mat.opacity = 0.12 + fade * 0.5;
      r.obj.scale.setScalar(0.75 + fade * 0.3);
    }
    // Anneaux et balises actifs : pulsation lumineuse douce.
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
  }

  return { group, setActive, setGateProgress, update, dispose };
}
