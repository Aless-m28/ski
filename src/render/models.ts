import * as THREE from 'three';
import type { TerrainLike } from '../physics/Terrain';
import type { RigState } from '../disciplines/types';
import type { Palette } from '../equipment/Equipment';
import { defaultLookEquipped, resolveLook, type LookStyle } from '../character/Look';
import { clamp, damp } from '../world/Random';

/** Modeles 3D des six disciplines (primitives Three.js, couleurs issues de l'equipement). */

const V_UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpX = new THREE.Vector3();
const tmpY = new THREE.Vector3();
const tmpZ = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();

/** Materiaux dedies a l'apparence du personnage (independants de l'equipement). */
export interface LookMats {
  jacket: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  gloves: THREE.MeshStandardMaterial;
  helmet: THREE.MeshStandardMaterial;
  lens: THREE.MeshStandardMaterial;
  scarf: THREE.MeshStandardMaterial;
  pack: THREE.MeshStandardMaterial;
  stripe: THREE.MeshStandardMaterial;
  style: LookStyle;
}

export interface Slots {
  primary: THREE.MeshStandardMaterial;
  secondary: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  gear: THREE.MeshStandardMaterial;
  /** Apparence du personnage (tenue, casque, masque, sac, echarpe). */
  look?: LookMats;
}

function makeLookMats(style: LookStyle): LookMats {
  return {
    jacket: new THREE.MeshStandardMaterial({ color: style.jacket, roughness: 0.72 }),
    pants: new THREE.MeshStandardMaterial({ color: style.pants, roughness: 0.86 }),
    gloves: new THREE.MeshStandardMaterial({ color: style.gloves, roughness: 0.6, metalness: 0.08 }),
    helmet: new THREE.MeshStandardMaterial({ color: style.headColor, roughness: 0.45 }),
    lens: new THREE.MeshStandardMaterial({ color: style.gogglesColor, roughness: 0.08, metalness: 0.9, emissive: 0x2a1400, emissiveIntensity: 0.6 }),
    scarf: new THREE.MeshStandardMaterial({ color: style.scarfColor, roughness: 0.8 }),
    pack: new THREE.MeshStandardMaterial({ color: style.packColor, roughness: 0.8 }),
    stripe: new THREE.MeshStandardMaterial({ color: style.stripe, roughness: 0.5 }),
    style,
  };
}

export function makeSlots(p: Palette, look?: LookStyle): Slots {
  const style = look ?? resolveLook(defaultLookEquipped());
  return {
    primary: new THREE.MeshStandardMaterial({ color: p.primary, roughness: 0.72 }),
    secondary: new THREE.MeshStandardMaterial({ color: p.secondary, roughness: 0.86 }),
    accent: new THREE.MeshStandardMaterial({ color: p.accent, roughness: 0.5 }),
    gear: new THREE.MeshStandardMaterial({ color: p.gear, roughness: 0.55 }),
    look: makeLookMats(style),
  };
}

export function applyPalette(slots: Slots, p: Palette): void {
  slots.primary.color.setHex(p.primary);
  slots.secondary.color.setHex(p.secondary);
  slots.accent.color.setHex(p.accent);
  slots.gear.color.setHex(p.gear);
}

/** Applique un style (tenue, couleurs, accessoires) aux materiaux du personnage. */
export function applyLook(slots: Slots, look: LookStyle): void {
  const l = slots.look;
  if (!l) return;
  l.style = look;
  l.jacket.color.setHex(look.jacket);
  l.pants.color.setHex(look.pants);
  l.gloves.color.setHex(look.gloves);
  l.helmet.color.setHex(look.headColor);
  l.lens.color.setHex(look.gogglesColor);
  l.scarf.color.setHex(look.scarfColor);
  l.pack.color.setHex(look.packColor);
  l.stripe.color.setHex(look.stripe);
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow;
  return m;
}

function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function limb(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material, radial = 6): THREE.Mesh {
  const len = a.distanceTo(b);
  const geo = new THREE.CylinderGeometry(radius, radius * 0.9, len, radial);
  const m = mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  tmpA.copy(b).sub(a).normalize();
  m.quaternion.setFromUnitVectors(V_UP, tmpA);
  return m;
}

export interface Rider {
  group: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
}

/**
 * Personnage stylise (meme style que le skieur du lot 1), pose debout ou assise.
 * Debout : origine aux pieds, regard vers +z. Assis : origine au bassin.
 */
export function buildRider(
  slots: Slots,
  opts: { pose?: 'stand' | 'sit'; footSpread?: number; poles?: boolean; armsOut?: number } = {},
): Rider {
  const pose = opts.pose ?? 'stand';
  const spread = opts.footSpread ?? 0.135;
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xecbf9c, roughness: 0.8 });
  const lens = new THREE.MeshStandardMaterial({ color: 0xffa41c, roughness: 0.2, metalness: 0.4, emissive: 0x5a2c00 });

  const hipY = pose === 'sit' ? 0 : 0.94;

  if (pose === 'stand') {
    for (const side of [1, -1]) {
      g.add(limb(new THREE.Vector3(side * spread, 0.16, 0), new THREE.Vector3(side * spread, 0.9, 0.01), 0.088, slots.secondary, 7));
      g.add(box(0.17, 0.2, 0.34, slots.gear, side * spread, 0.11, 0.05));
    }
  } else {
    for (const side of [1, -1]) {
      // cuisses horizontales, tibias vers le bas, chaussures en avant
      g.add(box(0.15, 0.15, 0.48, slots.secondary, side * 0.13, 0.02, 0.25));
      g.add(limb(new THREE.Vector3(side * 0.13, 0, 0.46), new THREE.Vector3(side * 0.13, -0.44, 0.54), 0.075, slots.secondary, 7));
      g.add(box(0.17, 0.16, 0.3, slots.gear, side * 0.13, -0.48, 0.6));
    }
  }

  // Bassin, torse, sac a dos, col.
  g.add(box(0.4, 0.2, 0.3, slots.secondary, 0, hipY, 0));
  g.add(box(0.44, 0.58, 0.3, slots.primary, 0, hipY + 0.34, 0));
  g.add(box(0.445, 0.1, 0.305, slots.accent, 0, hipY + 0.4, 0));
  g.add(box(0.32, 0.42, 0.16, slots.secondary, 0, hipY + 0.36, -0.22));
  g.add(limb(new THREE.Vector3(0, hipY + 0.59, 0), new THREE.Vector3(0, hipY + 0.69, 0.01), 0.075, slots.secondary, 7));

  // Tete : visage, casque, masque.
  const head = new THREE.Group();
  head.position.set(0, hipY + 0.76, 0.02);
  g.add(head);
  head.add(mesh(new THREE.SphereGeometry(0.125, 14, 10), skin));
  const helmet = mesh(new THREE.SphereGeometry(0.152, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), slots.gear);
  helmet.position.set(0, 0.035, -0.01);
  head.add(helmet);
  const goggles = mesh(new THREE.BoxGeometry(0.235, 0.085, 0.08), lens);
  goggles.position.set(0, 0.02, 0.115);
  head.add(goggles);
  head.add(box(0.31, 0.055, 0.29, slots.secondary, 0, 0.025, 0));

  // Bras.
  const armL = new THREE.Group();
  const armR = new THREE.Group();
  armL.position.set(0.27, hipY + 0.52, 0);
  armR.position.set(-0.27, hipY + 0.52, 0);
  g.add(armL, armR);
  for (const [arm, side] of [
    [armL, 1],
    [armR, -1],
  ] as [THREE.Group, number][]) {
    const hand = new THREE.Vector3(side * 0.1, -0.42, 0.16);
    arm.add(limb(new THREE.Vector3(0, 0, 0), hand, 0.062, slots.primary, 6));
    const glove = mesh(new THREE.SphereGeometry(0.062, 8, 6), slots.secondary);
    glove.position.copy(hand);
    arm.add(glove);
    if (opts.poles) {
      const tip = new THREE.Vector3(side * 0.14, -1.08, -0.42);
      arm.add(limb(hand, tip, 0.014, slots.gear, 5));
      const basket = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.012, 8), slots.secondary, false);
      basket.position.copy(tip).lerp(hand, 0.16);
      arm.add(basket);
    }
  }
  const armsOut = opts.armsOut ?? 0;
  armL.rotation.z = armsOut;
  armR.rotation.z = -armsOut;
  if (pose === 'sit') {
    armL.rotation.x = -0.9;
    armR.rotation.x = -0.9;
  }
  return { group: g, armL, armR };
}

export interface Model {
  group: THREE.Group;
  slots: Slots;
  /** Objets a masquer en 1re personne (corps du pilote). */
  hideInFP: THREE.Object3D[];
  update(v: RigState, dt: number): void;
}

function placeBasis(obj: THREE.Object3D, px: number, py: number, pz: number, x: THREE.Vector3, y: THREE.Vector3, z: THREE.Vector3, roll: number, rollAxis: THREE.Vector3): void {
  tmpM.makeBasis(x, y, z);
  tmpQ.setFromRotationMatrix(tmpM);
  tmpQ2.setFromAxisAngle(rollAxis, roll);
  tmpQ.multiply(tmpQ2);
  obj.position.set(px, py, pz);
  obj.quaternion.copy(tmpQ);
}

/** Bati de ski : deux skis independants qui suivent le terrain. */
function makeSkiPair(slots: Slots): { skiL: THREE.Group; skiR: THREE.Group } {
  const build = (): THREE.Group => {
    const g = new THREE.Group();
    g.add(box(0.105, 0.03, 1.72, slots.gear, 0, 0, -0.02));
    const tip = box(0.105, 0.028, 0.3, slots.accent, 0, 0.062, 0.93);
    tip.rotation.x = -0.42;
    g.add(tip);
    g.add(box(0.095, 0.075, 0.34, slots.secondary, 0, 0.05, -0.05));
    return g;
  };
  return { skiL: build(), skiR: build() };
}

function placeSki(ski: THREE.Object3D, v: RigState, terrain: TerrainLike, side: number, yaw: number, rx: number, rz: number): void {
  const off = side * 0.135;
  const sx = Math.sin(yaw);
  const sz = Math.cos(yaw);
  const cx = v.pos.x + rx * off;
  const cz = v.pos.z + rz * off;
  let roll: number;
  if (v.mode === 'air' || v.mode === 'flying') {
    const p = v.pitch * 0.8;
    const cp = Math.cos(p);
    tmpZ.set(sx * cp, Math.sin(p), sz * cp).normalize();
    tmpY.set(0, 1, 0);
    tmpX.crossVectors(tmpY, tmpZ);
    if (tmpX.lengthSq() < 1e-6) tmpX.set(rx, 0, rz);
    tmpX.normalize();
    tmpY.crossVectors(tmpZ, tmpX).normalize();
    roll = v.edge * 0.35 + side * 0.04;
    placeBasis(ski, cx, v.pos.y + 0.02, cz, tmpX, tmpY, tmpZ, roll, tmpZ);
  } else {
    const half = 0.72;
    const hF = terrain.heightAt(cx + sx * half, cz + sz * half);
    const hB = terrain.heightAt(cx - sx * half, cz - sz * half);
    const hC = terrain.heightAt(cx, cz);
    tmpZ.set(sx * 2 * half, hF - hB, sz * 2 * half).normalize();
    const n = terrain.normalAt(cx, cz, tmpA);
    tmpY.set(n.x, n.y, n.z);
    tmpX.crossVectors(tmpY, tmpZ);
    if (tmpX.lengthSq() < 1e-6) tmpX.set(rx, 0, rz);
    tmpX.normalize();
    tmpY.crossVectors(tmpZ, tmpX).normalize();
    roll = v.edge * 0.4 + (v.mode === 'crashed' ? 0.5 * side : 0);
    placeBasis(ski, cx, hC + 0.025, cz, tmpX, tmpY, tmpZ, roll, tmpZ);
  }
}

// ------------------------------------------------------------------- SKI

export function buildSkiModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const rider = buildRider(slots, { poles: true });
  rig.add(rider.group);
  group.add(rig);
  const { skiL, skiR } = makeSkiPair(slots);
  group.add(skiL, skiR);
  let brakeVis = 0;

  return {
    group,
    slots,
    hideInFP: [rig],
    update(v, dt) {
      rig.position.set(v.pos.x, v.pos.y, v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      brakeVis = damp(brakeVis, v.slip > 1.5 || v.mode === 'crashed' ? 1 : 0, 8, dt);
      rider.group.rotation.z = -v.lean;
      rider.group.rotation.x = v.mode === 'air' ? v.pitch * 0.45 : v.mode === 'crashed' ? 0.1 : 0.12;
      rider.group.position.y = v.mode === 'crashed' ? 0.1 : 0;
      rider.group.scale.y = 1 - 0.1 * brakeVis;
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      placeSki(skiL, v, terrain, 1, v.yaw, -fz, fx);
      placeSki(skiR, v, terrain, -1, v.yaw, -fz, fx);
    },
  };
}

// ------------------------------------------------------------- SNOWBOARD

export function buildSnowboardModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const board = new THREE.Group();
  board.add(box(0.27, 0.035, 1.5, slots.primary, 0, 0, 0));
  board.add(box(0.275, 0.02, 0.5, slots.accent, 0, 0, 0.02));
  const tipA = box(0.27, 0.03, 0.28, slots.accent, 0, 0.06, 0.85);
  tipA.rotation.x = -0.35;
  const tipB = box(0.27, 0.03, 0.28, slots.accent, 0, 0.06, -0.85);
  tipB.rotation.x = 0.35;
  board.add(tipA, tipB);
  board.add(box(0.2, 0.08, 0.26, slots.gear, 0, 0.06, 0.26));
  board.add(box(0.2, 0.08, 0.26, slots.gear, 0, 0.06, -0.26));
  group.add(board);

  const rig = new THREE.Group();
  const rider = buildRider(slots, { footSpread: 0.2, armsOut: 0.95 });
  rider.group.rotation.y = Math.PI / 2; // stance en travers de la planche
  rider.group.position.y = -0.1;
  rig.add(rider.group);
  group.add(rig);
  let slideVis = 0;

  return {
    group,
    slots,
    hideInFP: [rig],
    update(v, dt) {
      const sx = Math.sin(v.yaw);
      const sz = Math.cos(v.yaw);
      const rx = -sz;
      const rz = sx;
      slideVis = damp(slideVis, v.slip > 1.8 ? 1 : 0, 7, dt);
      if (v.mode === 'air' || v.mode === 'flying') {
        const p = v.pitch * 0.8;
        const cp = Math.cos(p);
        tmpZ.set(sx * cp, Math.sin(p), sz * cp).normalize();
        tmpY.set(0, 1, 0);
        tmpX.crossVectors(tmpY, tmpZ).normalize();
        tmpY.crossVectors(tmpZ, tmpX).normalize();
        placeBasis(board, v.pos.x, v.pos.y + 0.03, v.pos.z, tmpX, tmpY, tmpZ, v.edge * 0.4, tmpZ);
      } else {
        const half = 0.75;
        const hF = terrain.heightAt(v.pos.x + sx * half, v.pos.z + sz * half);
        const hB = terrain.heightAt(v.pos.x - sx * half, v.pos.z - sz * half);
        const hC = terrain.heightAt(v.pos.x, v.pos.z);
        tmpZ.set(sx * 2 * half, hF - hB, sz * 2 * half).normalize();
        const n = terrain.normalAt(v.pos.x, v.pos.z, tmpA);
        tmpY.set(n.x, n.y, n.z);
        tmpX.crossVectors(tmpY, tmpZ);
        if (tmpX.lengthSq() < 1e-6) tmpX.set(rx, 0, rz);
        tmpX.normalize();
        tmpY.crossVectors(tmpZ, tmpX).normalize();
        const roll = v.edge * 0.45 + (v.mode === 'crashed' ? 0.7 : 0);
        placeBasis(board, v.pos.x, hC + 0.04, v.pos.z, tmpX, tmpY, tmpZ, roll, tmpZ);
      }
      rig.position.set(v.pos.x, v.pos.y + (v.mode === 'crashed' ? 0.12 : 0.0), v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      rider.group.rotation.z = -v.lean;
      rider.group.rotation.x = v.mode === 'air' ? v.pitch * 0.3 : v.mode === 'crashed' ? 0.1 : 0.28 + 0.18 * slideVis;
      rider.group.scale.y = 1 - 0.12 * slideVis;
    },
  };
}

// --------------------------------------------------------------- WINGSUIT

function membraneGeometry(side: number): THREE.BufferGeometry {
  // Triangle bras -> hanche -> cheville (aile de wingsuit), dans le repere du corps debout.
  const pts = [
    [side * 0.2, 1.5, 0.0],
    [side * 0.82, 1.4, 0.03],
    [side * 0.2, 0.82, 0.0],
    [side * 0.82, 1.4, 0.03],
    [side * 0.18, 0.1, -0.02],
    [side * 0.2, 0.82, 0.0],
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildWingsuitModel(slots: Slots, _terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const bank = new THREE.Group();
  const pivot = new THREE.Group();
  rig.add(bank);
  bank.add(pivot);
  group.add(rig);

  const rider = buildRider(slots, {});
  pivot.add(rider.group);
  const fabric = new THREE.MeshStandardMaterial({ color: slots.primary.color.getHex(), roughness: 0.6, side: THREE.DoubleSide });
  const fabricL = mesh(membraneGeometry(1), fabric);
  const fabricR = mesh(membraneGeometry(-1), fabric);
  const wings = new THREE.Group();
  wings.add(fabricL, fabricR);
  pivot.add(wings);
  // Ailes repliees sur le dos quand on est debout.
  const pack = box(0.4, 0.55, 0.1, slots.accent, 0, 1.25, -0.3);
  pivot.add(pack);
  let dep = 0;

  return {
    group,
    slots,
    hideInFP: [pivot],
    update(v, dt) {
      dep = damp(dep, clamp(v.deploy, 0, 1), 7, dt);
      fabric.color.copy(slots.primary.color);
      const flying = v.mode === 'flying';
      if (flying) {
        rig.position.set(v.pos.x, v.pos.y + 0.35, v.pos.z);
        rig.rotation.set(0, v.yaw, 0);
        bank.rotation.set(0, 0, -v.lean);
        pivot.rotation.set(Math.PI / 2 - v.pitch, 0, 0);
        rider.armL.rotation.z = 0.2 + 1.25 * dep;
        rider.armR.rotation.z = -(0.2 + 1.25 * dep);
        wings.scale.set(0.3 + 0.7 * dep, 1, 1);
        wings.visible = true;
        pack.visible = false;
        rider.group.rotation.set(0, 0, 0);
      } else if (v.mode === 'crashed') {
        rig.position.set(v.pos.x, v.pos.y + 0.32, v.pos.z);
        rig.rotation.set(0, v.yaw, 0);
        bank.rotation.set(0, 0, 1.3);
        pivot.rotation.set(0.12, 0, 0);
        rider.armL.rotation.z = 0.5;
        rider.armR.rotation.z = -0.5;
        wings.scale.set(0.35, 1, 1);
        wings.visible = true;
        pack.visible = true;
        rider.group.rotation.set(0, 0, 0);
      } else {
        rig.position.set(v.pos.x, v.pos.y, v.pos.z);
        rig.rotation.set(0, v.yaw, 0);
        bank.rotation.set(0, 0, -v.lean * 0.4);
        pivot.rotation.set(0, 0, 0);
        // ailes qui s'entrouvrent avec le deploiement
        rider.armL.rotation.z = 0.15 + 0.6 * dep;
        rider.armR.rotation.z = -(0.15 + 0.6 * dep);
        wings.scale.set(0.25 + 0.35 * dep, 1, 1);
        wings.visible = true;
        pack.visible = dep < 0.5;
        rider.group.rotation.set(0, 0, 0);
      }
    },
  };
}

// ------------------------------------------------------------- PARAPENTE

export function buildParagliderModel(slots: Slots, _terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const bank = new THREE.Group();
  rig.add(bank);
  group.add(rig);

  const pilot = new THREE.Group();
  const rider = buildRider(slots, { pose: 'sit' });
  rider.armL.rotation.x = -2.5;
  rider.armR.rotation.x = -2.5;
  rider.armL.rotation.z = 0.12;
  rider.armR.rotation.z = -0.12;
  pilot.add(rider.group);
  // Harnais.
  pilot.add(box(0.5, 0.2, 0.46, slots.secondary, 0, 0.02, 0.02));
  pilot.add(box(0.08, 0.7, 0.46, slots.accent, 0.24, 0.35, 0.02));
  pilot.add(box(0.08, 0.7, 0.46, slots.accent, -0.24, 0.35, 0.02));
  bank.add(pilot);

  // Voile : 9 caissons en arc.
  const canopy = new THREE.Group();
  const CELLS = 9;
  const cellHalf = 1.04;
  for (let i = 0; i < CELLS; i++) {
    const k = i - (CELLS - 1) / 2;
    const mat = Math.abs(k) > 3.2 ? slots.accent : i % 2 === 0 ? slots.primary : slots.secondary;
    const cell = box(1.0, 0.36, 2.55, mat, k * cellHalf, -0.05 * Math.abs(k) * Math.abs(k) * 0.9, 0);
    cell.rotation.z = -k * 0.085;
    canopy.add(cell);
  }
  bank.add(canopy);

  // Suspentes (lignes dynamiques entre le harnais et la voile).
  const LINES = 12;
  const linePos = new Float32Array(LINES * 2 * 3);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
  const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x2a3648, transparent: true, opacity: 0.8 }));
  lines.frustumCulled = false;
  bank.add(lines);

  let dep = 0;

  return {
    group,
    slots,
    hideInFP: [pilot],
    update(v, dt) {
      dep = damp(dep, clamp(v.deploy, 0, 1), 5, dt);
      const flying = v.mode === 'flying';
      const baseY = flying ? v.pos.y + 0.9 : v.mode === 'crashed' ? v.pos.y + 0.3 : v.pos.y + 0.95;
      rig.position.set(v.pos.x, baseY, v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      bank.rotation.set(flying ? -v.pitch * 0.45 : 0, 0, v.mode === 'crashed' ? 1.3 : -v.lean);

      // La voile se gonfle et monte progressivement au-dessus du pilote.
      const s = 0.22 + 0.78 * dep;
      const cy = flying ? 1.0 + 4.7 * dep : 0.6 + 3.6 * dep;
      const cz = flying ? -0.4 - 1.4 * (1 - dep) : -1.6 - 1.0 * (1 - dep);
      canopy.position.set(0, cy, cz);
      canopy.scale.set(s, 0.3 + 0.7 * dep, 0.55 + 0.45 * dep);
      canopy.rotation.x = flying ? 0.08 : 0.25 * (1 - dep);

      // Suspentes : 12 brins du harnais vers la voile.
      for (let i = 0; i < LINES; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const k = Math.floor(i / 2) - 2.5; // -2.5 .. 2.5
        const fromIdx = i * 6;
        linePos[fromIdx] = side * 0.24;
        linePos[fromIdx + 1] = 0.75;
        linePos[fromIdx + 2] = 0;
        const lx = k * 1.35 * s;
        const ly = cy - 0.18 * (0.3 + 0.7 * dep) - 0.05 * k * k * 0.9 * (0.3 + 0.7 * dep);
        const lz = cz + side * 0.45 * s;
        linePos[fromIdx + 3] = lx;
        linePos[fromIdx + 4] = ly;
        linePos[fromIdx + 5] = lz;
      }
      (lineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    },
  };
}

// ------------------------------------------------------------------ LUGE

export function buildSledModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const lean = new THREE.Group();
  rig.add(lean);
  group.add(rig);

  // Patins, traverses, dossier.
  for (const side of [1, -1]) {
    lean.add(box(0.07, 0.07, 1.6, slots.gear, side * 0.3, 0.1, 0));
    const tip = box(0.07, 0.07, 0.3, slots.gear, side * 0.3, 0.22, 0.86);
    tip.rotation.x = -0.75;
    lean.add(tip);
    for (const z of [-0.5, 0, 0.5]) lean.add(box(0.06, 0.22, 0.07, slots.secondary, side * 0.3, 0.24, z));
  }
  for (let i = 0; i < 5; i++) lean.add(box(0.68, 0.05, 0.15, slots.primary, 0, 0.37, -0.56 + i * 0.28));
  lean.add(box(0.68, 0.06, 0.52, slots.accent, 0, 0.4, 0.52));
  const back = box(0.66, 0.46, 0.08, slots.primary, 0, 0.6, -0.62);
  back.rotation.x = -0.22;
  lean.add(back);

  const seat = new THREE.Group();
  const rider = buildRider(slots, { pose: 'sit' });
  rider.armL.rotation.x = -0.7;
  rider.armR.rotation.x = -0.7;
  rider.armL.rotation.z = 0.25;
  rider.armR.rotation.z = -0.25;
  seat.add(rider.group);
  seat.position.set(0, 0.42, -0.08);
  lean.add(seat);

  return {
    group,
    slots,
    hideInFP: [seat],
    update(v, dt) {
      void dt;
      const hC = terrain.heightAt(v.pos.x, v.pos.z);
      const sx = Math.sin(v.yaw);
      const sz = Math.cos(v.yaw);
      const hF = terrain.heightAt(v.pos.x + sx * 0.8, v.pos.z + sz * 0.8);
      const hB = terrain.heightAt(v.pos.x - sx * 0.8, v.pos.z - sz * 0.8);
      rig.position.set(v.pos.x, Math.max(hC, (hF + hB) / 2) + (v.mode === 'air' || v.mode === 'flying' ? Math.max(0, v.pos.y - hC) : 0), v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      lean.rotation.set(-Math.atan2(hF - hB, 1.6), 0, v.mode === 'crashed' ? 1.25 : -v.lean);
      rider.group.rotation.x = 0.1;
    },
  };
}

// ------------------------------------------------------------ SNOWMOBILE

export function buildSnowmobileModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const lean = new THREE.Group();
  rig.add(lean);
  group.add(rig);

  // Chassis, capot, siege, pare-brise.
  lean.add(box(0.72, 0.42, 2.0, slots.secondary, 0, 0.52, -0.1));
  const hood = box(0.68, 0.32, 0.9, slots.primary, 0, 0.82, 0.72);
  hood.rotation.x = 0.14;
  lean.add(hood);
  lean.add(box(0.5, 0.16, 0.85, slots.secondary, 0, 0.86, -0.42));
  lean.add(box(0.52, 0.04, 0.86, slots.accent, 0, 0.95, -0.42));
  const shield = box(0.6, 0.36, 0.04, slots.accent, 0, 1.12, 0.36);
  shield.rotation.x = -0.42;
  lean.add(shield);
  const lamp = mesh(new THREE.SphereGeometry(0.11, 10, 8), slots.accent);
  lamp.position.set(0, 0.86, 1.18);
  lean.add(lamp);
  // Guidon.
  lean.add(limb(new THREE.Vector3(-0.32, 1.06, 0.14), new THREE.Vector3(0.32, 1.06, 0.14), 0.03, slots.gear, 6));
  lean.add(limb(new THREE.Vector3(0, 0.92, 0.24), new THREE.Vector3(0, 1.06, 0.14), 0.035, slots.gear, 6));
  // Skis avant + jambes de suspension.
  for (const side of [1, -1]) {
    const ski = box(0.15, 0.05, 1.05, slots.gear, side * 0.44, 0.07, 0.86);
    ski.rotation.x = -0.05;
    lean.add(ski);
    const tip = box(0.15, 0.05, 0.24, slots.accent, side * 0.44, 0.15, 1.4);
    tip.rotation.x = -0.6;
    lean.add(tip);
    lean.add(limb(new THREE.Vector3(side * 0.34, 0.5, 0.8), new THREE.Vector3(side * 0.44, 0.1, 0.84), 0.04, slots.gear, 6));
  }
  // Chenille arriere.
  lean.add(box(0.46, 0.32, 1.2, slots.gear, 0, 0.3, -0.7));
  for (let i = 0; i < 6; i++) lean.add(box(0.5, 0.06, 0.1, slots.secondary, 0, 0.14 + (i % 2) * 0.32, -1.2 + i * 0.2));
  lean.add(limb(new THREE.Vector3(-0.24, 0.45, -1.28), new THREE.Vector3(0.24, 0.45, -1.28), 0.11, slots.secondary, 8));

  const seat = new THREE.Group();
  const rider = buildRider(slots, { pose: 'sit' });
  rider.armL.rotation.x = -1.05;
  rider.armR.rotation.x = -1.05;
  rider.armL.rotation.z = 0.18;
  rider.armR.rotation.z = -0.18;
  seat.add(rider.group);
  seat.position.set(0, 0.9, -0.3);
  lean.add(seat);

  return {
    group,
    slots,
    hideInFP: [seat],
    update(v, dt) {
      void dt;
      const sx = Math.sin(v.yaw);
      const sz = Math.cos(v.yaw);
      const hC = terrain.heightAt(v.pos.x, v.pos.z);
      const hF = terrain.heightAt(v.pos.x + sx * 1.2, v.pos.z + sz * 1.2);
      const hB = terrain.heightAt(v.pos.x - sx * 1.2, v.pos.z - sz * 1.2);
      const airLift = v.mode === 'air' || v.mode === 'flying' ? Math.max(0, v.pos.y - hC) : 0;
      rig.position.set(v.pos.x, Math.max(hC, (hF + hB) / 2) + airLift, v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      lean.rotation.set(-Math.atan2(hF - hB, 2.4), 0, v.mode === 'crashed' ? 1.2 : -v.lean);
      rider.group.rotation.x = v.mode === 'crashed' ? 0.1 : 0.16;
    },
  };
}

// ------------------------------------------------------- LOT 8 : VTT

export function buildVttModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const lean = new THREE.Group();
  rig.add(lean);
  group.add(rig);

  // Roues (rayon 0.34), pneus crantés et jantes.
  const wheel = (z: number): THREE.Group => {
    const w = new THREE.Group();
    const tire = mesh(new THREE.TorusGeometry(0.33, 0.06, 8, 18), slots.gear);
    tire.rotation.y = Math.PI / 2;
    w.add(tire);
    const rim = mesh(new THREE.TorusGeometry(0.26, 0.018, 6, 16), slots.accent, false);
    rim.rotation.y = Math.PI / 2;
    w.add(rim);
    for (let i = 0; i < 4; i++) {
      const sp = box(0.02, 0.52, 0.02, slots.secondary, 0, 0, 0);
      sp.rotation.x = (i / 4) * Math.PI;
      w.add(sp);
    }
    w.position.set(0, 0.36, z);
    return w;
  };
  const wRear = wheel(-0.6);
  const wFront = wheel(0.62);
  lean.add(wRear, wFront);

  // Cadre, fourche, suspension arriere, guidon, selle.
  lean.add(limb(new THREE.Vector3(0, 0.36, -0.6), new THREE.Vector3(0, 0.86, -0.2), 0.035, slots.primary, 6));
  lean.add(limb(new THREE.Vector3(0, 0.36, -0.6), new THREE.Vector3(0, 0.42, 0.02), 0.03, slots.primary, 6));
  lean.add(limb(new THREE.Vector3(0, 0.42, 0.02), new THREE.Vector3(0, 0.9, -0.18), 0.04, slots.primary, 6));
  lean.add(limb(new THREE.Vector3(0, 0.86, -0.2), new THREE.Vector3(0, 0.9, 0.42), 0.035, slots.primary, 6));
  lean.add(limb(new THREE.Vector3(0, 0.42, 0.02), new THREE.Vector3(0, 0.92, 0.42), 0.038, slots.secondary, 6));
  // Fourche a ressort.
  for (const side of [1, -1]) {
    lean.add(limb(new THREE.Vector3(side * 0.07, 0.9, 0.42), new THREE.Vector3(side * 0.07, 0.36, 0.62), 0.028, slots.accent, 6));
  }
  lean.add(limb(new THREE.Vector3(-0.3, 1.02, 0.4), new THREE.Vector3(0.3, 1.02, 0.4), 0.022, slots.gear, 6));
  lean.add(box(0.16, 0.05, 0.28, slots.secondary, 0, 0.95, -0.26));

  // Pilote.
  const seat = new THREE.Group();
  const rider = buildRider(slots, { pose: 'sit' });
  rider.armL.rotation.x = -1.15;
  rider.armR.rotation.x = -1.15;
  rider.armL.rotation.z = 0.28;
  rider.armR.rotation.z = -0.28;
  rider.group.rotation.x = 0.32;
  seat.add(rider.group);
  seat.position.set(0, 0.94, -0.22);
  lean.add(seat);

  return {
    group,
    slots,
    hideInFP: [seat],
    update(v, dt) {
      void dt;
      const sx = Math.sin(v.yaw);
      const sz = Math.cos(v.yaw);
      const hC = terrain.heightAt(v.pos.x, v.pos.z);
      const hF = terrain.heightAt(v.pos.x + sx * 0.65, v.pos.z + sz * 0.65);
      const hB = terrain.heightAt(v.pos.x - sx * 0.65, v.pos.z - sz * 0.65);
      const airLift = v.mode === 'air' ? Math.max(0, v.pos.y - hC) : 0;
      rig.position.set(v.pos.x, Math.max(hC, (hF + hB) / 2) + airLift, v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      lean.rotation.set(-Math.atan2(hF - hB, 1.3), 0, v.mode === 'crashed' ? 1.25 : -v.lean);
      const spin = v.distance / 0.33;
      wRear.rotation.x = spin;
      wFront.rotation.x = spin;
    },
  };
}

// --------------------------------------------- LOT 8 : speed riding

export function buildSpeedRidingModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const skis = makeSkiPair(slots);
  group.add(skis.skiL, skis.skiR);

  const body = new THREE.Group();
  const rider = buildRider(slots, {});
  // Bras leves tenant les suspentes de la petite voile.
  rider.armL.rotation.z = 2.35;
  rider.armR.rotation.z = -2.35;
  rider.armL.rotation.x = -0.25;
  rider.armR.rotation.x = -0.25;
  body.add(rider.group);
  group.add(body);

  // Petite voile (5 caissons) au-dessus du pilote.
  const canopy = new THREE.Group();
  const CELLS = 5;
  for (let i = 0; i < CELLS; i++) {
    const k = i - (CELLS - 1) / 2;
    const mat = i % 2 === 0 ? slots.primary : slots.secondary;
    const cell = box(0.8, 0.2, 1.5, mat, k * 0.82, -0.07 * k * k, 0);
    cell.rotation.z = -k * 0.12;
    canopy.add(cell);
  }
  body.add(canopy);

  return {
    group,
    slots,
    hideInFP: [body],
    update(v, dt) {
      void dt;
      const n = terrain.normalAt(v.pos.x, v.pos.z, tmpA);
      let rx = Math.cos(v.yaw);
      let rz = -Math.sin(v.yaw);
      const l = Math.hypot(n.x, n.z);
      if (l > 1e-3) {
        // laterale horizontale perpendiculaire a la pente : on garde le cap du joueur.
        rx = Math.cos(v.yaw);
        rz = -Math.sin(v.yaw);
      }
      placeSki(skis.skiL, v, terrain, 1, v.yaw, rx, rz);
      placeSki(skis.skiR, v, terrain, -1, v.yaw, rx, rz);
      const sx = Math.sin(v.yaw);
      const sz = Math.cos(v.yaw);
      const hC = terrain.heightAt(v.pos.x, v.pos.z);
      const hF = terrain.heightAt(v.pos.x + sx * 0.7, v.pos.z + sz * 0.7);
      const hB = terrain.heightAt(v.pos.x - sx * 0.7, v.pos.z - sz * 0.7);
      const airLift = v.mode === 'air' ? Math.max(0, v.pos.y - hC) : 0;
      body.position.set(v.pos.x, Math.max(hC, (hF + hB) / 2) + airLift, v.pos.z);
      body.rotation.set(v.mode === 'air' ? -v.pitch * 0.35 : 0, v.yaw, v.mode === 'crashed' ? 1.25 : -v.lean);
      const dep = clamp(v.deploy, 0, 1);
      canopy.visible = dep > 0.04;
      const s = 0.3 + 0.7 * dep;
      canopy.position.set(0, 2.55 + 0.5 * dep, -0.25);
      canopy.scale.set(s, 0.4 + 0.6 * dep, 0.5 + 0.5 * dep);
      canopy.rotation.x = 0.22 * (1 - dep);
    },
  };
}

// --------------------------------------------------- LOT 8 : patinage

export function buildSkatingModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const lean = new THREE.Group();
  rig.add(lean);
  group.add(rig);

  // Patins : tige, chaussure et lame.
  for (const side of [1, -1]) {
    lean.add(box(0.16, 0.2, 0.36, slots.gear, side * 0.13, 0.13, 0.04));
    lean.add(box(0.15, 0.16, 0.2, slots.primary, side * 0.13, 0.28, 0.02));
    lean.add(box(0.025, 0.07, 0.44, slots.accent, side * 0.13, 0.01, 0.04));
  }
  const body = new THREE.Group();
  const rider = buildRider(slots, { footSpread: 0.13 });
  // Bras legerement ouverts pour l'equilibre.
  rider.armL.rotation.z = 0.55;
  rider.armR.rotation.z = -0.55;
  body.add(rider.group);
  body.position.set(0, 0.36, 0);
  lean.add(body);

  return {
    group,
    slots,
    hideInFP: [body],
    update(v, dt) {
      void dt;
      const sx = Math.sin(v.yaw);
      const sz = Math.cos(v.yaw);
      const hC = terrain.heightAt(v.pos.x, v.pos.z);
      const hF = terrain.heightAt(v.pos.x + sx * 0.45, v.pos.z + sz * 0.45);
      const hB = terrain.heightAt(v.pos.x - sx * 0.45, v.pos.z - sz * 0.45);
      const airLift = v.mode === 'air' ? Math.max(0, v.pos.y - hC) : 0;
      rig.position.set(v.pos.x, Math.max(hC, (hF + hB) / 2) + airLift, v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      lean.rotation.set(v.mode === 'air' ? -v.pitch * 0.5 : -Math.atan2(hF - hB, 0.9) * 0.6, 0, v.mode === 'crashed' ? 1.3 : -v.lean);
      // En pirouette, les bras s'ecartent.
      const arms = v.mode === 'ground' && Math.abs(v.speed) < 2.5 ? 1.15 : 0.55;
      rider.armL.rotation.z = arms;
      rider.armR.rotation.z = -arms;
      body.rotation.y = 0;
    },
  };
}

// --------------------------------------- LOT 8 : alpinisme / escalade

export function buildAlpinismModel(slots: Slots, terrain: TerrainLike): Model {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  const body = new THREE.Group();
  rig.add(body);
  group.add(rig);

  const rider = buildRider(slots, { footSpread: 0.17 });
  // Piolets : tige et pointe tenues dans chaque main.
  for (const [arm, side] of [
    [rider.armL, 1],
    [rider.armR, -1],
  ] as [THREE.Group, number][]) {
    const hand = new THREE.Vector3(side * 0.1, -0.42, 0.16);
    const tip = new THREE.Vector3(side * 0.1, -0.78, 0.34);
    arm.add(limb(hand, tip, 0.016, slots.accent, 5));
    arm.add(box(0.03, 0.045, 0.2, slots.gear, side * 0.1, -0.8, 0.32));
  }
  body.add(rider.group);

  let phase = 0;

  return {
    group,
    slots,
    hideInFP: [body],
    update(v, dt) {
      const sx = Math.sin(v.yaw);
      const sz = Math.cos(v.yaw);
      const hC = terrain.heightAt(v.pos.x, v.pos.z);
      const hF = terrain.heightAt(v.pos.x + sx * 0.4, v.pos.z + sz * 0.4);
      const hB = terrain.heightAt(v.pos.x - sx * 0.4, v.pos.z - sz * 0.4);
      rig.position.set(v.pos.x, Math.max(hC, (hF + hB) / 2), v.pos.z);
      rig.rotation.set(0, v.yaw, 0);
      const climbing = v.climb > 0.01;
      phase += dt * (climbing ? 4.5 : 3) * (v.distance > 0 ? 1 : 0);
      if (v.mode === 'crashed') {
        body.rotation.set(0.1, 0, 1.3);
        body.position.set(0, 0.34, 0);
        rider.armL.rotation.x = 0.4;
        rider.armR.rotation.x = 0.4;
        rider.armL.rotation.z = 0.3;
        rider.armR.rotation.z = -0.3;
        rider.group.rotation.x = 0;
      } else if (climbing) {
        // Escalade : bras qui se relaient vers le haut, corps collé à la paroi.
        body.rotation.set(-Math.atan2(hF - hB, 0.8) * 0.5, 0, -v.lean);
        body.position.set(0, 0, 0);
        rider.group.rotation.x = 0.12;
        const a = Math.sin(phase);
        rider.armL.rotation.x = -2.15 + a * 0.55;
        rider.armR.rotation.x = -2.15 - a * 0.55;
        rider.armL.rotation.z = 0.22;
        rider.armR.rotation.z = -0.22;
      } else {
        // Marche avec piolets : bâtons plantés, léger balancement.
        body.rotation.set(-Math.atan2(hF - hB, 0.8) * 0.35, 0, -v.lean);
        body.position.set(0, 0, 0);
        rider.group.rotation.x = 0.08;
        const a = Math.sin(phase);
        rider.armL.rotation.x = -0.35 + a * 0.2;
        rider.armR.rotation.x = -0.35 - a * 0.2;
        rider.armL.rotation.z = 0.18;
        rider.armR.rotation.z = -0.18;
      }
    },
  };
}
