import * as THREE from 'three';
import type { TerrainLike } from '../physics/Terrain';
import type { RigState } from '../disciplines/types';
import type { Model, Slots } from './models';
import type { LookStyle } from '../character/Look';
import { clamp, damp } from '../world/Random';

/**
 * Personnages articules (ski alpin et snowboard) avec squelette procedural :
 * bassin, buste, tete, bras (epaule-coude-main), jambes (hanche-genou-cheville)
 * resolues par IK a deux os, skis independants qui suivent le terrain et la
 * carre, batons avec prise d'appui, echarpe dynamique.
 *
 * Toute la pose est calculee a partir de l'etat physique (RigState) et des
 * entrees (steer, tuck, brake, ...) : glisse flechie de base, transfert de
 * poids et prise de care en virage, position groupee (Maj), chasse-neige
 * (Ctrl), impulsion/absorption de saut, chute et releve.
 */

export interface AnimInput {
  /** -1 (gauche) .. +1 (droite). */
  steer: number;
  forward: boolean;
  back: boolean;
  tuck: boolean;
  brake: boolean;
  jump: boolean;
}

export const NEUTRAL_ANIM: AnimInput = { steer: 0, forward: false, back: false, tuck: false, brake: false, jump: false };

export interface PoseDebug {
  crouch: number;
  lean: number;
  hipX: number;
  hipY: number;
  torsoLean: number;
  kneeL: number;
  kneeR: number;
  armL: number;
  armR: number;
  skiRoll: number;
  snowplow: number;
  plantL: number;
  plantR: number;
  plantCount: number;
  crash: number;
  getUp: number;
  scarf: number;
  grab: number;
  air: number;
  footLift: number;
}

export interface AnimatedModel extends Model {
  setInput(i: AnimInput): void;
  pose(): PoseDebug;
  /** Reapplique l'apparence (sac, masque, casque, echarpe, motif) aux maillages. */
  refreshLook?(): void;
}

export const Y = new THREE.Vector3(0, 1, 0);
export const tmpA = new THREE.Vector3();
export const tmpB = new THREE.Vector3();
export const tmpC = new THREE.Vector3();
export const tmpD = new THREE.Vector3();
export const tmpX = new THREE.Vector3();
export const tmpZ = new THREE.Vector3();
export const tmpY = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();

export function orient(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  tmpA.copy(b).sub(a);
  const len = tmpA.length();
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  if (len < 1e-5) {
    mesh.scale.set(0.001, 0.001, 0.001);
    return;
  }
  tmpA.multiplyScalar(1 / len);
  mesh.quaternion.setFromUnitVectors(Y, tmpA);
  mesh.scale.y = len;
}

export function placeBasis(
  obj: THREE.Object3D,
  px: number,
  py: number,
  pz: number,
  x: THREE.Vector3,
  y: THREE.Vector3,
  z: THREE.Vector3,
  roll: number,
  rollAxis: THREE.Vector3,
): void {
  tmpM.makeBasis(x, y, z);
  tmpQ.setFromRotationMatrix(tmpM);
  tmpQ2.setFromAxisAngle(rollAxis, roll);
  tmpQ.multiply(tmpQ2);
  obj.position.set(px, py, pz);
  obj.quaternion.copy(tmpQ);
}

/** Resolution IK a deux os : retourne la position du genou/coude. */
export function solveJoint(root: THREE.Vector3, target: THREE.Vector3, l1: number, l2: number, bend: THREE.Vector3, out: THREE.Vector3): void {
  tmpB.copy(target).sub(root);
  let d = tmpB.length();
  const maxLen = l1 + l2 - 0.005;
  const minLen = Math.abs(l1 - l2) + 0.02;
  if (d > maxLen) {
    tmpB.multiplyScalar(maxLen / d);
    target.copy(root).add(tmpB);
    d = maxLen;
  } else if (d < minLen) {
    tmpB.multiplyScalar(minLen / Math.max(d, 1e-4));
    target.copy(root).add(tmpB);
    d = minLen;
  }
  tmpB.multiplyScalar(1 / d); // axe root -> target
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // Direction de pliure : composante de `bend` orthogonale a l'axe.
  tmpC.copy(bend).addScaledVector(tmpB, -bend.dot(tmpB));
  if (tmpC.lengthSq() < 1e-6) tmpC.set(0, 0, 1).addScaledVector(tmpB, -tmpB.z);
  tmpC.normalize();
  out.copy(root).addScaledVector(tmpB, a).addScaledVector(tmpC, h);
}

/** Segments du corps, positionnes chaque image dans le repere local du rig. */
export class Body {
  readonly g = new THREE.Group();
  private readonly segGeo = new THREE.CylinderGeometry(0.82, 1, 1, 8, 1);
  private readonly ballGeo = new THREE.SphereGeometry(1, 10, 8);
  readonly joints: Record<string, THREE.Mesh> = {};
  readonly scarf: THREE.Mesh[] = [];
  private packMesh!: THREE.Mesh;
  private helmetMesh!: THREE.Mesh;
  private gogglesMesh!: THREE.Mesh;
  private strapMesh!: THREE.Mesh;
  private readonly scarfPts: THREE.Vector3[] = [];
  private readonly scarfPrev: THREE.Vector3[] = [];
  private scarfInit = false;

  constructor(m: {
    jacket: THREE.Material;
    pants: THREE.Material;
    accent: THREE.Material;
    gloves: THREE.Material;
    skin: THREE.Material;
    helmet: THREE.Material;
    lens: THREE.Material;
    boot: THREE.Material;
    pole: THREE.Material;
    scarf: THREE.Material;
    pack?: THREE.Material;
  }) {
    const add = (name: string, mat: THREE.Material, ball = false): THREE.Mesh => {
      const mesh = new THREE.Mesh(ball ? this.ballGeo : this.segGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.g.add(mesh);
      this.joints[name] = mesh;
      return mesh;
    };
    for (const n of ['thighL', 'thighR', 'shinL', 'shinR', 'upperArmL', 'upperArmR', 'forearmL', 'forearmR', 'poleL', 'poleR']) add(n, m.pants);
    this.joints.upperArmL.material = m.jacket;
    this.joints.upperArmR.material = m.jacket;
    this.joints.forearmL.material = m.jacket;
    this.joints.forearmR.material = m.jacket;
    this.joints.poleL.material = m.pole;
    this.joints.poleR.material = m.pole;
    for (const n of ['kneeL', 'kneeR', 'elbowL', 'elbowR', 'handL', 'handR', 'shoulderL', 'shoulderR', 'hipL', 'hipR', 'bootL', 'bootR']) add(n, n.startsWith('hand') ? m.gloves : n.startsWith('boot') ? m.boot : m.pants, true);
    this.joints.kneeL.material = m.pants;
    this.joints.kneeR.material = m.pants;
    this.joints.elbowL.material = m.jacket;
    this.joints.elbowR.material = m.jacket;
    this.joints.shoulderL.material = m.jacket;
    this.joints.shoulderR.material = m.jacket;
    this.joints.hipL.material = m.pants;
    this.joints.hipR.material = m.pants;
    this.scaleBall('kneeL', 0.088);
    this.scaleBall('kneeR', 0.088);
    this.scaleBall('elbowL', 0.07);
    this.scaleBall('elbowR', 0.07);
    this.scaleBall('handL', 0.068);
    this.scaleBall('handR', 0.068);
    this.scaleBall('shoulderL', 0.1);
    this.scaleBall('shoulderR', 0.1);
    this.scaleBall('hipL', 0.105);
    this.scaleBall('hipR', 0.105);
    this.scaleBall('bootL', 0.075);
    this.scaleBall('bootR', 0.075);
    // Torse (buste), bassin et tete : volumes rigides.
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.195, 0.34, 6, 12), m.jacket);
    torso.castShadow = true;
    torso.name = 'torso';
    this.g.add(torso);
    this.joints.torso = torso;
    const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), m.pants);
    pelvis.scale.set(1.05, 0.72, 0.9);
    pelvis.castShadow = true;
    this.g.add(pelvis);
    this.joints.pelvis = pelvis;
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.05), m.accent);
    chest.castShadow = true;
    this.g.add(chest);
    this.joints.chest = chest;
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.38, 0.14), m.pack ?? m.pants);
    pack.castShadow = true;
    this.g.add(pack);
    this.joints.pack = pack;
    this.packMesh = pack;
    const head = new THREE.Group();
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), m.skin);
    face.castShadow = true;
    head.add(face);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.148, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.64), m.helmet);
    helmet.position.set(0, 0.028, -0.008);
    helmet.castShadow = true;
    head.add(helmet);
    this.helmetMesh = helmet;
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.085, 0.075), m.lens);
    goggles.position.set(0, 0.02, 0.108);
    head.add(goggles);
    this.gogglesMesh = goggles;
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.28), m.accent);
    strap.position.set(0, 0.024, 0);
    head.add(strap);
    this.strapMesh = strap;
    this.g.add(head);
    this.joints.head = head as unknown as THREE.Mesh;
    // Echarpe : 4 anneaux dynamiques.
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.11 - i * 0.012, 0.035, 0.06), m.scarf);
      s.castShadow = true;
      this.g.add(s);
      this.scarf.push(s);
      this.scarfPts.push(new THREE.Vector3());
      this.scarfPrev.push(new THREE.Vector3());
    }
    // Batons : panier.
    for (const n of ['poleL', 'poleR']) {
      const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.014, 10), m.pole);
      basket.name = n + 'Basket';
      this.g.add(basket);
      this.joints[n + 'Basket'] = basket;
    }
  }

  /** Apparence : sac, masque/lunettes, casque ou bonnet, echarpe, motif de combinaison. */
  applyLook(style: LookStyle): void {
    this.packMesh.visible = style.packOn;
    this.gogglesMesh.visible = style.gogglesOn;
    this.strapMesh.visible = style.gogglesOn;
    this.helmetMesh.visible = style.helmetOn || style.hatOn;
    // Bonnet : calotte plus basse et plus ronde que le casque.
    if (style.hatOn && !style.helmetOn) this.helmetMesh.scale.set(1.04, 0.92, 1.04);
    else this.helmetMesh.scale.set(1, 1, 1);
    for (const s of this.scarf) s.visible = style.scarfOn;
    const pat = style.pattern;
    this.joints.chest.visible = pat !== 'uni';
    this.joints.chest.scale.set(pat === 'blocs' ? 0.55 : 0.85, pat === 'blocs' ? 1.7 : 0.8, 1);
  }

  private scaleBall(name: string, r: number): void {
    this.joints[name].scale.setScalar(r);
  }

  /** Place un segment (cylindre unitaire) entre a et b. */
  bone(name: string, a: THREE.Vector3, b: THREE.Vector3, radius: number): void {
    const m = this.joints[name];
    orient(m, a, b);
    m.scale.x = radius;
    m.scale.z = radius;
  }

  ball(name: string, p: THREE.Vector3, r?: number): void {
    const m = this.joints[name];
    m.position.copy(p);
    if (r !== undefined) m.scale.setScalar(r);
  }

  /** Avance le tissu de l'echarpe (ressort + vent). */
  updateScarf(anchor: THREE.Vector3, wind: THREE.Vector3, dt: number, time: number): number {
    const step = 0.16;
    const pts = this.scarfPts;
    const prev = this.scarfPrev;
    if (!this.scarfInit) {
      for (let i = 0; i < pts.length; i++) {
        pts[i].copy(anchor).addScaledVector(wind, step * (i + 1));
        prev[i].copy(pts[i]);
      }
      this.scarfInit = true;
    }
    pts[0].copy(anchor);
    const h = Math.min(dt, 0.05);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      tmpD.copy(p).sub(prev[i]).multiplyScalar(0.86);
      prev[i].copy(p);
      p.add(tmpD);
      p.y += -2.2 * h * h;
      // Vent : vers l'arriere (wind) + flottement.
      p.addScaledVector(wind, h * h * (6 + i));
      p.x += Math.sin(time * 8.5 + i * 1.3) * 0.0016;
      p.y += Math.sin(time * 6.3 + i * 0.9) * 0.0014;
      // Contrainte de longueur.
      tmpD.copy(p).sub(pts[i - 1]);
      const len = tmpD.length() || 1;
      p.copy(pts[i - 1]).addScaledVector(tmpD, step / len);
    }
    for (let i = 0; i < this.scarf.length; i++) {
      const s = this.scarf[i];
      const a = i === 0 ? anchor : pts[i - 1];
      const b = pts[i];
      tmpD.copy(b).sub(a);
      const len = tmpD.length() || 1;
      s.position.copy(a).add(b).multiplyScalar(0.5);
      s.quaternion.setFromUnitVectors(Y, tmpD.multiplyScalar(1 / len));
      s.scale.y = Math.max(0.2, len / 0.06);
    }
    return wind.length();
  }
}

export function makeMats(slots: Slots): ConstructorParameters<typeof Body>[0] {
  // Les materiaux de l'equipement sont partages avec `slots` pour suivre les
  // changements de palette (objet equipe) sans reconstruire le personnage.
  const look = slots.look;
  const pants = look?.pants ?? slots.secondary;
  const glove = look?.gloves ?? new THREE.MeshStandardMaterial({ color: 0x1c2331, roughness: 0.6, metalness: 0.08 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xe9bb98, roughness: 0.78 });
  const helmet = look?.helmet ?? slots.gear;
  const lens = look?.lens ?? new THREE.MeshStandardMaterial({ color: 0xff9418, roughness: 0.08, metalness: 0.9, emissive: 0x572a00, emissiveIntensity: 0.8 });
  const boot = slots.gear;
  const pole = new THREE.MeshStandardMaterial({ color: 0x2b3444, roughness: 0.35, metalness: 0.7 });
  const scarf = look?.scarf ?? slots.accent;
  const jacket = look?.jacket ?? slots.primary;
  const accent = look?.stripe ?? slots.accent;
  const pack = look?.pack;
  return { jacket, pants, accent, gloves: glove, skin, helmet, lens, boot, pole, scarf, pack };
}

// ---------------------------------------------------------------- SKIS

function makeSkis(slots: Slots): { skiL: THREE.Group; skiR: THREE.Group; geo: THREE.BufferGeometry } {
  const build = (): THREE.Group => {
    const g = new THREE.Group();
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const body = new THREE.Mesh(geo, slots.gear);
    body.scale.set(0.105, 0.028, 1.62);
    body.position.set(0, 0, -0.04);
    body.castShadow = true;
    g.add(body);
    const top = new THREE.Mesh(geo, slots.primary);
    top.scale.set(0.1, 0.012, 1.4);
    top.position.set(0, 0.02, -0.02);
    g.add(top);
    const tip = new THREE.Mesh(geo, slots.accent);
    tip.scale.set(0.1, 0.024, 0.3);
    tip.position.set(0, 0.07, 0.9);
    tip.rotation.x = -0.46;
    tip.castShadow = true;
    g.add(tip);
    const tail = new THREE.Mesh(geo, slots.accent);
    tail.scale.set(0.1, 0.02, 0.16);
    tail.position.set(0, 0.032, -0.85);
    tail.rotation.x = 0.22;
    g.add(tail);
    const binding = new THREE.Mesh(geo, slots.secondary);
    binding.scale.set(0.095, 0.07, 0.34);
    binding.position.set(0, 0.056, -0.03);
    binding.castShadow = true;
    g.add(binding);
    return g;
  };
  return { skiL: build(), skiR: build(), geo: new THREE.BoxGeometry(1, 1, 1) };
}

interface SkiPlace {
  x: number;
  y: number;
  z: number;
  yaw: number;
  roll: number;
  pitch: number;
}

/**
 * Place un ski sur le terrain (tangage avant/arriere + normale + carre) ou en
 * l'air (oriente selon le tangage du corps).
 */
function placeSkiOnTerrain(
  ski: THREE.Group,
  x: number,
  z: number,
  yaw: number,
  roll: number,
  terrain: TerrainLike,
  air: { pitch: number } | null,
  rollBase: number,
  rx: number,
  rz: number,
): SkiPlace {
  const sx = Math.sin(yaw);
  const sz = Math.cos(yaw);
  if (air) {
    const p = air.pitch * 0.8;
    const cp = Math.cos(p);
    tmpZ.set(sx * cp, Math.sin(p), sz * cp).normalize();
    tmpY.set(0, 1, 0);
    tmpX.crossVectors(tmpY, tmpZ);
    if (tmpX.lengthSq() < 1e-6) tmpX.set(rx, 0, rz);
    tmpX.normalize();
    tmpY.crossVectors(tmpZ, tmpX).normalize();
    placeBasis(ski, x, rollBase, z, tmpX, tmpY, tmpZ, roll, tmpZ);
    return { x, y: rollBase, z, yaw, roll, pitch: p };
  }
  const half = 0.72;
  const hF = terrain.heightAt(x + sx * half, z + sz * half);
  const hB = terrain.heightAt(x - sx * half, z - sz * half);
  const hC = terrain.heightAt(x, z);
  tmpZ.set(sx * 2 * half, hF - hB, sz * 2 * half).normalize();
  const n = terrain.normalAt(x, z, tmpA);
  tmpY.set(n.x, n.y, n.z);
  tmpX.crossVectors(tmpY, tmpZ);
  if (tmpX.lengthSq() < 1e-6) tmpX.set(rx, 0, rz);
  tmpX.normalize();
  tmpY.crossVectors(tmpZ, tmpX).normalize();
  placeBasis(ski, x, hC + 0.03, z, tmpX, tmpY, tmpZ, roll, tmpZ);
  return { x, y: hC + 0.03, z, yaw, roll, pitch: -Math.atan2(hF - hB, 2 * half) };
}

// ============================================================ SKI ALPIN

export function buildSkierRig(slots: Slots, terrain: TerrainLike): AnimatedModel {
  const group = new THREE.Group();
  group.name = 'skier-rig';
  const rig = new THREE.Group();
  group.add(rig);
  const mats = makeMats(slots);
  const body = new Body(mats);
  rig.add(body.g);
  const { skiL, skiR } = makeSkis(slots);
  group.add(skiL, skiR);

  let input: AnimInput = NEUTRAL_ANIM;
  let time = 0;
  let crouch = 0.22;
  let hipX = 0;
  let lean = 0;
  let air = 0;
  let crash = 0;
  let getUp = 0;
  let absorb = 0;
  let prevMode: RigState['mode'] = 'ground';
  let prevLandings = 0;
  let prevSteer = 0;
  let plantT = 1;
  let plantSide: 'L' | 'R' = 'L';
  let plantCount = 0;
  let pushT = 1;
  let pushSide: 'L' | 'R' = 'L';
  let snowplow = 0;
  let tuck = 0;
  let brake = 0;
  let tumble = 0;
  let skiDetach = 0;
  const scarfAnchor = new THREE.Vector3();
  const scarfWind = new THREE.Vector3();
  const dbg: PoseDebug = {
    crouch: 0.22, lean: 0, hipX: 0, hipY: 0.94, torsoLean: 0, kneeL: 0, kneeR: 0, armL: 0, armR: 0, skiRoll: 0, snowplow: 0,
    plantL: 0, plantR: 0, plantCount: 0, crash: 0, getUp: 0, scarf: 0, grab: 0, air: 0, footLift: 0,
  };

  function pose(v: RigState, dt: number): void {
    time += dt;
    const grounded = v.mode === 'ground';
    const steer = clamp(v.edge, -1, 1);
    const speedF = clamp(v.speed / 28, 0, 1);
    const slipF = clamp(Math.abs(v.slip) / 6, 0, 1);

    // ---------------- minuteries d'etat
    if (v.mode !== prevMode) {
      if (v.mode === 'crashed') {
        crash = 0.0001;
        tumble = 0;
        skiDetach = 0.0001;
      } else if (prevMode === 'crashed') {
        getUp = 0.85;
      }
      prevMode = v.mode;
    }
    if (v.landings !== prevLandings) {
      prevLandings = v.landings;
      absorb = clamp(0.35 + v.lastImpact * 0.09, 0.35, 1);
    }
    air = damp(air, v.mode === 'air' ? 1 : 0, 9, dt);
    crash = v.mode === 'crashed' ? Math.min(1, crash + dt * 4.2) : damp(crash, 0, 14, dt);
    tumble = v.mode === 'crashed' ? Math.min(2.4, tumble + dt * 5.5) : 0;
    skiDetach = v.mode === 'crashed' ? Math.min(1, skiDetach + dt * 3.2) : 0;
    getUp = Math.max(0, getUp - dt);
    absorb = Math.max(0, absorb - dt * 2.6);
    tuck = damp(tuck, input.tuck && grounded ? 1 : 0, 8, dt);
    brake = damp(brake, input.brake && grounded ? 1 : 0, 9, dt);
    snowplow = brake;

    // ---------------- declenchement des prises d'appui (baton)
    const st = input.steer;
    if (grounded && v.speed > 3.5 && Math.abs(st) > 0.25) {
      const flip = Math.sign(st) !== Math.sign(prevSteer) && Math.abs(prevSteer) > 0.12;
      const start = Math.abs(prevSteer) <= 0.25;
      if ((flip || start) && plantT >= 1) {
        plantT = 0;
        plantSide = st > 0 ? 'R' : 'L';
        plantCount++;
      } else if (flip && plantT < 0.45) {
        plantSide = st > 0 ? 'R' : 'L';
      }
    }
    prevSteer = st;
    plantT = Math.min(1, plantT + dt / 0.62);
    // Poussee avec les batons a basse vitesse (W).
    if (grounded && input.forward && v.speed < 4.5) {
      pushT += dt / 0.5;
      if (pushT >= 1) {
        pushT = 0;
        pushSide = pushSide === 'L' ? 'R' : 'L';
      }
    } else pushT = 1;
    const plant = Math.sin(Math.PI * clamp(plantT, 0, 1));
    const push = pushT < 1 ? Math.sin(Math.PI * pushT) : 0;

    // ---------------- parametres de pose
    const carve = grounded ? v.carve : 0;
    const steerAmt = st;
    const targetCrouch = clamp(
      0.2 + speedF * 0.1 + carve * 0.16 + slipF * 0.12 + tuck * 0.34 + brake * 0.16 + absorb * 0.3 + air * 0.1 - (push * 0.1),
      0.08, 0.95,
    );
    crouch = getUp > 0 ? damp(crouch, 0.55, 8, dt) : damp(crouch, targetCrouch, 9, dt);
    const targetLean = grounded ? clamp(steer * (0.35 + carve * 0.5) * (0.25 + speedF), -0.62, 0.62) : steer * 0.2;
    // Inclinaison laterale "reelle" (RigState.lean) melangee au virage demande.
    lean = damp(lean, targetLean * 0.55 + clamp(v.lean, -0.6, 0.6) * 0.45, 8, dt);
    const targetHipX = -lean * 0.34 - steerAmt * 0.06; // bassin vers l'interieur du virage
    hipX = damp(hipX, targetHipX, 10, dt);

    // ---------------- repere local
    const hipYBase = 0.94;
    const hipY = hipYBase - crouch * 0.34;
    const hipZ = -0.04 + tuck * 0.1 - carve * 0.04;
    const hipL = tmpA.set(hipX + 0.095, hipY, hipZ).clone();
    const hipR = tmpA.set(hipX - 0.095, hipY, hipZ).clone();
    const pelvis = new THREE.Vector3(hipX, hipY + 0.02, hipZ);
    // Buste : penche vers l'avant, contre-incline en carving (angulation).
    const torsoPitch = 0.16 + speedF * 0.16 + carve * 0.14 + tuck * 0.62 + slipF * 0.1 - brake * 0.1 + air * 0.08;
    const torsoLen = 0.52 - tuck * 0.06;
    const shoulderX = hipX * 0.55 + lean * 0.16;
    const shoulderY = hipY + Math.cos(torsoPitch) * torsoLen;
    const shoulderZ = hipZ + Math.sin(torsoPitch) * torsoLen;
    const shoulderC = new THREE.Vector3(shoulderX, shoulderY, shoulderZ);
    const shoulderL = new THREE.Vector3(shoulderX + 0.2, shoulderY - 0.035, shoulderZ);
    const shoulderR = new THREE.Vector3(shoulderX - 0.2, shoulderY - 0.035, shoulderZ);
    const head = new THREE.Vector3(shoulderX + lean * 0.08, shoulderY + 0.255 - tuck * 0.05, shoulderZ + 0.06 + tuck * 0.1);

    // ---------------- pieds / skis
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = -fz;
    const rz = fx;
    const stance = 0.135 - tuck * 0.035;
    const tipIn = snowplow * 0.42;
    const skiYawL = v.yaw - tipIn;
    const skiYawR = v.yaw + tipIn;
    const airInfo = v.mode === 'air' || v.mode === 'flying' || v.mode === 'crashed' ? { pitch: v.pitch + (v.mode === 'crashed' ? 0.4 : 0) } : null;
    const skiRollBase = clamp(v.edge, -1, 1) * 0.48 + (v.mode === 'crashed' ? 0.5 : 0);
    let pl: SkiPlace;
    let pr: SkiPlace;
    const det = skiDetach;
    if (det > 0) {
      // Les skis se detachent et glissent de cote.
      const outL = det * 1.1;
      const outR = det * 1.25;
      pl = placeSkiOnTerrain(skiL, v.pos.x + rx * (stance + outL) + fx * det * 0.5, v.pos.z + rz * (stance + outL) + fz * det * 0.5, v.yaw + det * 0.9, 1.1 * det, terrain, null, v.pos.y === 0 ? 0 : 0, rx, rz);
      pr = placeSkiOnTerrain(skiR, v.pos.x - rx * (stance + outR) - fx * det * 0.3, v.pos.z - rz * (stance + outR) - fz * det * 0.3, v.yaw - det * 1.3, -1.2 * det, terrain, null, 0, rx, rz);
    } else {
      pl = placeSkiOnTerrain(skiL, v.pos.x + rx * stance, v.pos.z + rz * stance, skiYawL, skiRollBase, terrain, airInfo, v.pos.y, rx, rz);
      pr = placeSkiOnTerrain(skiR, v.pos.x - rx * stance, v.pos.z - rz * stance, skiYawR, skiRollBase, terrain, airInfo, v.pos.y, rx, rz);
    }
    // Position locale (repere du rig : x gauche, y haut, z avant) des pieds.
    const toLocal = (p: SkiPlace, side: number, out: THREE.Vector3): THREE.Vector3 => {
      const dx = p.x - v.pos.x;
      const dz = p.z - v.pos.z;
      const lx = dx * rx + dz * rz;
      const lz = dx * fx + dz * fz;
      const ly = p.y - v.pos.y + 0.11 + air * 0.16;
      return out.set(lx, Math.max(ly, -0.25) + (side < 0 && pl !== pr ? 0 : 0), lz);
    };
    const footL = toLocal(pl, 1, new THREE.Vector3());
    const footR = toLocal(pr, -1, new THREE.Vector3());
    // En l'air : les pieds remontent avec les skis, le corps reste au-dessus.
    if (air > 0.01) {
      const lift = air * (0.22 + 0.12 * Math.sin(time * 3));
      footL.y += lift;
      footR.y += lift;
    }
    const footLift = (footL.y + footR.y) * 0.5;

    // ---------------- jambes (IK deux os)
    const l1 = 0.47;
    const l2 = 0.49;
    const kneeL = new THREE.Vector3();
    const kneeR = new THREE.Vector3();
    const bendL = new THREE.Vector3(0.28 + steerAmt * 0.15, 0.05, 1);
    const bendR = new THREE.Vector3(-0.28 + steerAmt * 0.15, 0.05, 1);
    solveJoint(hipL, footL, l1, l2, bendL, kneeL);
    solveJoint(hipR, footR, l1, l2, bendR, kneeR);

    // ---------------- bras + batons
    const handL = new THREE.Vector3(shoulderX + 0.34 + tuck * -0.14 - brake * 0.04, shoulderY - 0.36 + tuck * 0.1, shoulderZ + 0.2 + tuck * 0.26);
    const handR = new THREE.Vector3(shoulderX - 0.34 + tuck * 0.14 + brake * 0.04, shoulderY - 0.36 + tuck * 0.1, shoulderZ + 0.2 + tuck * 0.26);
    handL.x += lean * 0.1;
    handR.x += lean * 0.1;
    // Prise d'appui : la main du cote du virage avance et pique le baton.
    if (plant > 0.001) {
      const side = plantSide === 'L' ? handL : handR;
      side.z += plant * 0.34;
      side.y -= plant * 0.1;
      side.x += (plantSide === 'L' ? 1 : -1) * plant * -0.05;
    }
    if (push > 0.001) {
      const side = pushSide === 'L' ? handL : handR;
      side.z += push * 0.3;
      side.y -= push * 0.16;
    }
    if (air > 0.01) {
      handL.x += air * 0.12;
      handR.x -= air * 0.12;
      handL.y += air * 0.1;
      handR.y += air * 0.1;
    }
    const elbowL = new THREE.Vector3();
    const elbowR = new THREE.Vector3();
    solveJoint(shoulderL, handL, 0.3, 0.3, new THREE.Vector3(0.9, -0.25, -0.65), elbowL);
    solveJoint(shoulderR, handR, 0.3, 0.3, new THREE.Vector3(-0.9, -0.25, -0.65), elbowR);

    // Direction des batons : vers l'arriere-bas au repos, vers l'avant-bas au plant.
    const poleTip = (hand: THREE.Vector3, side: number, planting: number, pushing: number, out: THREE.Vector3): THREE.Vector3 => {
      out.set(side * 0.07, -1, -0.52);
      if (planting > 0) {
        tmpD.set(side * 0.03, -0.98, 0.42);
        out.lerp(tmpD, planting);
      }
      if (pushing > 0) {
        tmpD.set(side * 0.05, -0.8, 0.62);
        out.lerp(tmpD, pushing);
      }
      if (tuck > 0) {
        tmpD.set(side * 0.1, 0.25, -1);
        out.lerp(tmpD, tuck * 0.85);
      }
      out.normalize();
      return out.addScaledVector(out, 0.92).add(hand);
    };
    const plantingL = plantSide === 'L' ? plant : 0;
    const plantingR = plantSide === 'R' ? plant : 0;
    const tipL = poleTip(handL, 1, plantingL, pushSide === 'L' ? push : 0, new THREE.Vector3());
    const tipR = poleTip(handR, -1, plantingR, pushSide === 'R' ? push : 0, new THREE.Vector3());

    // ---------------- application au corps
    body.ball('pelvis', pelvis, 1);
    body.joints.pelvis.scale.set(0.21, 0.15, 0.19);
    // Torse : capsule orientee du bassin vers le centre des epaules.
    tmpD.copy(shoulderC).sub(pelvis).normalize();
    body.joints.torso.position.copy(pelvis).lerp(shoulderC, 0.56);
    body.joints.torso.quaternion.setFromUnitVectors(Y, tmpD);
    body.joints.torso.scale.set(1, Math.max(0.5, 0.78 - tuck * 0.12), 1);
    body.joints.chest.position.copy(pelvis).lerp(shoulderC, 0.62).add(tmpC.set(0, 0, -0.17));
    body.joints.chest.quaternion.copy(body.joints.torso.quaternion);
    if (slots.look?.style.pattern === 'diagonale') body.joints.chest.rotateZ(0.55);
    body.joints.pack.position.copy(pelvis).lerp(shoulderC, 0.6).add(tmpC.set(0, 0, -0.21));
    body.joints.pack.quaternion.copy(body.joints.torso.quaternion);
    body.joints.pack.rotateX(tuck * 0.5);

    body.joints.head.position.copy(head);
    body.joints.head.rotation.set(torsoPitch * 0.75 + (v.mode === 'air' ? -0.1 : 0), 0, -lean * 0.55);

    body.ball('hipL', hipL, 0.105);
    body.ball('hipR', hipR, 0.105);
    body.bone('thighL', hipL, kneeL, 0.095);
    body.bone('thighR', hipR, kneeR, 0.095);
    body.ball('kneeL', kneeL, 0.085);
    body.ball('kneeR', kneeR, 0.085);
    body.bone('shinL', kneeL, footL, 0.075);
    body.bone('shinR', kneeR, footR, 0.075);
    body.ball('bootL', tmpC.copy(footL).setY(footL.y - 0.045), 1);
    body.joints.bootL.scale.set(0.075, 0.07, 0.13);
    body.joints.bootL.rotation.set(0, (skiYawL - v.yaw), skiRollBase * 0.5);
    body.joints.bootL.position.set(footL.x, footL.y - 0.04, footL.z);
    body.joints.bootR.scale.set(0.075, 0.07, 0.13);
    body.joints.bootR.rotation.set(0, skiYawR - v.yaw, skiRollBase * 0.5);
    body.joints.bootR.position.set(footR.x, footR.y - 0.04, footR.z);

    body.ball('shoulderL', shoulderL, 0.1);
    body.ball('shoulderR', shoulderR, 0.1);
    body.bone('upperArmL', shoulderL, elbowL, 0.068);
    body.bone('upperArmR', shoulderR, elbowR, 0.068);
    body.ball('elbowL', elbowL, 0.07);
    body.ball('elbowR', elbowR, 0.07);
    body.bone('forearmL', elbowL, handL, 0.058);
    body.bone('forearmR', elbowR, handR, 0.058);
    body.ball('handL', handL, 0.068);
    body.ball('handR', handR, 0.068);
    body.bone('poleL', handL, tipL, 0.013);
    body.bone('poleR', handR, tipR, 0.013);
    body.joints.poleLBasket.position.copy(handL).lerp(tipL, 0.9);
    body.joints.poleRBasket.position.copy(handR).lerp(tipR, 0.9);
    body.joints.poleLBasket.quaternion.copy(body.joints.poleL.quaternion);
    body.joints.poleRBasket.quaternion.copy(body.joints.poleR.quaternion);

    // ---------------- transformation globale (chute, releve, saut)
    const crashRot = crash;
    rig.position.set(v.pos.x, v.pos.y, v.pos.z);
    rig.rotation.set(0, v.yaw, 0);
    // Roulis / bascule du corps : chute -> couche sur le cote, releve -> retour progressif.
    const getUpK = getUp > 0 ? clamp(getUp / 0.85, 0, 1) : 0;
    const lie = Math.max(crashRot * 0.9, getUpK * 0.9);
    body.g.position.set(0, 0, 0);
    body.g.rotation.set(
      -lean * 0.42 - lie * 0.9 - air * 0.12 + (v.mode === 'crashed' ? tumble * 0.1 : 0),
      0,
      -lean * 0.5 + (crashRot > 0 ? -1.15 * crashRot * Math.min(1, tumble) : getUpK * -1.05),
    );
    body.g.position.y += lie * 0.18;
    // Les elements du corps sont dans le repere du rig : on decale le rig au sol.
    body.g.position.x = 0;
    body.g.position.z = 0;
    if (crashRot > 0.01) body.g.position.y -= 0.12 * crashRot;

    // Echarpe : ancre au cou, vent vers l'arriere + vitesse.
    scarfAnchor.set(head.x, head.y - 0.16, head.z - 0.11);
    scarfWind.set(0, 0.05 + 0.18 * (1 - clamp(v.speed / 25, 0, 1)), -(0.35 + clamp(v.speed / 30, 0, 1) * 1.1));
    const sw = body.updateScarf(scarfAnchor, scarfWind, dt, time);

    // ---------------- etat debug
    dbg.crouch = crouch;
    dbg.lean = lean;
    dbg.hipX = hipX;
    dbg.hipY = hipY;
    dbg.torsoLean = torsoPitch;
    dbg.kneeL = (hipL.distanceTo(footL) - (l1 + l2)) / (l1 + l2);
    dbg.kneeR = (hipR.distanceTo(footR) - (l1 + l2)) / (l1 + l2);
    dbg.armL = handL.y - shoulderL.y;
    dbg.armR = handR.y - shoulderR.y;
    dbg.skiRoll = skiRollBase;
    dbg.snowplow = snowplow;
    dbg.plantL = plantingL;
    dbg.plantR = plantingR;
    dbg.plantCount = plantCount;
    dbg.crash = crash;
    dbg.getUp = getUp;
    dbg.scarf = sw;
    dbg.air = air;
    dbg.footLift = footLift;
    void grounded;
    void rx;
    void rz;
    void fz;
  }

  const refreshLook = (): void => {
    if (slots.look) body.applyLook(slots.look.style);
  };
  refreshLook();
  return {
    group,
    slots,
    hideInFP: [rig],
    setInput(i: AnimInput) {
      input = i;
    },
    pose(): PoseDebug {
      return { ...dbg };
    },
    refreshLook,
    update(v: RigState, dt: number) {
      pose(v, dt);
      rig.updateMatrixWorld(true);
    },
  };
}

// Le snowboard est dans son propre module (exporte ici pour l'API publique).
export { buildSnowboardRig } from './SnowboardRig';
