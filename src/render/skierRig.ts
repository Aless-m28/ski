/**
 * Skieur héroïque articulé : squelette piloté par IK (jambes, bras), skis sculptés,
 * bâtons, casque, lunettes et sac. Animation : recherche de vitesse, prise de carre,
 * chasse-neige, saut, atterrissage, chute et relevé.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { clamp } from '../game/terrain';
import type { SkierState } from '../game/physics';
import type { EquipmentKind } from '../game/disciplines';
import { makeCanvasTexture, roundRectPath } from './textures';

export interface RigCosmetics {
  outfit: 'default' | 'gold' | 'night';
  board: 'default' | 'freeride';
  sled: 'default' | 'carbon';
}

type PoseInput = {
  steer: number;
};

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function rounded(w: number, h: number, d: number, r: number, mat: THREE.Material, seg = 3): THREE.Mesh {
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)), mat);
}

function capsule(radius: number, length: number, mat: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 5, 12), mat);
}

function solveTwoBone(
  root: THREE.Vector3,
  target: THREE.Vector3,
  l1: number,
  l2: number,
  hint: THREE.Vector3,
  outJoint: THREE.Vector3,
  outEnd: THREE.Vector3,
): void {
  const dir = target.clone().sub(root);
  let dist = dir.length();
  if (dist < 1e-4) {
    dir.set(0, 0, 1);
    dist = 1e-4;
  } else {
    dir.divideScalar(dist);
  }
  dist = clamp(dist, Math.abs(l1 - l2) + 0.004, l1 + l2 - 0.004);
  const cosA = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const perp = hint.clone().sub(dir.clone().multiplyScalar(hint.dot(dir)));
  if (perp.lengthSq() < 1e-5) perp.set(0.2, 0.2, 1);
  perp.normalize();
  outJoint.copy(root).addScaledVector(dir, l1 * cosA).addScaledVector(perp, l1 * sinA);
  outEnd.copy(root).addScaledVector(dir, dist);
}

function placeBetween(mesh: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  const dir = b.clone().sub(a);
  if (dir.lengthSq() > 1e-8) mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
}

export class SkierRig {
  readonly root = new THREE.Group();
  private readonly lean = new THREE.Group();
  private readonly skiL = new THREE.Group();
  private readonly skiR = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();

  private readonly thighL: THREE.Mesh;
  private readonly thighR: THREE.Mesh;
  private readonly shinL: THREE.Mesh;
  private readonly shinR: THREE.Mesh;
  private readonly upperArmL: THREE.Mesh;
  private readonly upperArmR: THREE.Mesh;
  private readonly foreArmL: THREE.Mesh;
  private readonly foreArmR: THREE.Mesh;
  private readonly kneeL: THREE.Mesh;
  private readonly kneeR: THREE.Mesh;
  private readonly elbowL: THREE.Mesh;
  private readonly elbowR: THREE.Mesh;
  private readonly gloveL: THREE.Group;
  private readonly gloveR: THREE.Group;
  private readonly poleL = new THREE.Group();
  private readonly poleR = new THREE.Group();
  private readonly pelvisMesh: THREE.Mesh;
  private readonly boardGroup = new THREE.Group();
  private readonly sledGroup = new THREE.Group();
  private readonly matJacket: THREE.MeshStandardMaterial;
  private readonly matJacketDark: THREE.MeshStandardMaterial;
  private readonly matSki: THREE.MeshStandardMaterial;
  private readonly matSkiCream: THREE.MeshStandardMaterial;
  private readonly matBoard: THREE.MeshStandardMaterial;
  private readonly matSled: THREE.MeshStandardMaterial;
  private equipment: EquipmentKind = 'skis';

  // Lissage des poses.
  private crouch = 0.12;
  private roll = 0;
  private visSteer = 0;
  private airBlend = 0;
  private fall = 0;
  private squash = 0;
  private brakeVis = 0;
  private tuckVis = 0;

  constructor() {
    this.root.name = 'skieur';
    this.lean.name = 'corps';
    this.root.add(this.lean);

    const matJacket = new THREE.MeshStandardMaterial({ color: '#ff5a24', roughness: 0.56, metalness: 0.03, envMapIntensity: 0.65 });
    const matJacketDark = new THREE.MeshStandardMaterial({ color: '#c33c12', roughness: 0.62, metalness: 0.02 });
    this.matJacket = matJacket;
    this.matJacketDark = matJacketDark;
    const matCream = new THREE.MeshStandardMaterial({ color: '#f2ede3', roughness: 0.6, metalness: 0.02 });
    const matPants = new THREE.MeshStandardMaterial({ color: '#152133', roughness: 0.76, metalness: 0.02 });
    const matPantsDark = new THREE.MeshStandardMaterial({ color: '#0d1725', roughness: 0.8, metalness: 0.02 });
    const matBoot = new THREE.MeshStandardMaterial({ color: '#1a222d', roughness: 0.48, metalness: 0.18 });
    const matSki = new THREE.MeshStandardMaterial({ color: '#ff6426', roughness: 0.34, metalness: 0.12, envMapIntensity: 0.85 });
    const matSkiCream = new THREE.MeshStandardMaterial({ color: '#f5f1e7', roughness: 0.4, metalness: 0.05 });
    this.matSki = matSki;
    this.matSkiCream = matSkiCream;
    this.matBoard = new THREE.MeshStandardMaterial({ color: '#16a7c9', roughness: 0.38, metalness: 0.1, envMapIntensity: 0.85 });
    this.matSled = new THREE.MeshStandardMaterial({ color: '#e2482f', roughness: 0.42, metalness: 0.18, envMapIntensity: 0.8 });
    const matBinding = new THREE.MeshStandardMaterial({ color: '#202a36', roughness: 0.4, metalness: 0.45 });
    const matHelmet = new THREE.MeshStandardMaterial({ color: '#f6f3ec', roughness: 0.3, metalness: 0.06, envMapIntensity: 0.85 });
    const matGoggleFrame = new THREE.MeshStandardMaterial({ color: '#ff7a3d', roughness: 0.42, metalness: 0.08 });
    const matLens = new THREE.MeshStandardMaterial({
      color: '#0c2a3c',
      emissive: new THREE.Color('#0c6b9a'),
      emissiveIntensity: 0.38,
      roughness: 0.08,
      metalness: 0.8,
      envMapIntensity: 1.9,
    });
    const matSkin = new THREE.MeshStandardMaterial({ color: '#d69972', roughness: 0.72 });
    const matGlove = new THREE.MeshStandardMaterial({ color: '#161d27', roughness: 0.68, metalness: 0.04 });
    const matPack = new THREE.MeshStandardMaterial({ color: '#172b40', roughness: 0.62, metalness: 0.06 });
    const matPole = new THREE.MeshStandardMaterial({ color: '#202b37', roughness: 0.3, metalness: 0.7, envMapIntensity: 1.0 });
    const matGrip = new THREE.MeshStandardMaterial({ color: '#ff6426', roughness: 0.58, metalness: 0.05 });
    const matBasket = new THREE.MeshStandardMaterial({ color: '#141b23', roughness: 0.6, metalness: 0.2 });

    // ── Skis + chaussures ────────────────────────────────────────────────────
    const buildSki = (): THREE.Group => {
      const g = new THREE.Group();
      const main = rounded(0.108, 0.032, 1.5, 0.014, matSki, 2);
      main.position.set(0, 0.034, 0.02);
      g.add(main);
      const inlay = rounded(0.062, 0.014, 1.02, 0.006, matSkiCream, 1);
      inlay.position.set(0, 0.052, -0.08);
      g.add(inlay);
      const tail = rounded(0.102, 0.028, 0.17, 0.012, matSki, 2);
      tail.position.set(0, 0.062, -0.8);
      tail.rotation.x = 0.2;
      g.add(tail);
      const tip = rounded(0.108, 0.03, 0.35, 0.013, matSki, 2);
      tip.position.set(0, 0.103, 0.885);
      tip.rotation.x = -0.4;
      g.add(tip);
      const tipTop = rounded(0.11, 0.032, 0.1, 0.013, matSkiCream, 1);
      tipTop.position.set(0, 0.158, 1.015);
      tipTop.rotation.x = -0.4;
      g.add(tipTop);

      const plate = rounded(0.13, 0.04, 0.46, 0.015, matBinding, 1);
      plate.position.set(0, 0.07, -0.03);
      g.add(plate);
      const heel = rounded(0.13, 0.085, 0.12, 0.025, matBinding, 1);
      heel.position.set(0, 0.12, -0.19);
      g.add(heel);
      const toe = rounded(0.13, 0.07, 0.1, 0.025, matBinding, 1);
      toe.position.set(0, 0.115, 0.14);
      g.add(toe);

      // Chaussure de ski rigide.
      const bootLower = rounded(0.14, 0.17, 0.31, 0.055, matBoot, 2);
      bootLower.position.set(0, 0.155, -0.01);
      g.add(bootLower);
      const bootUpper = rounded(0.128, 0.25, 0.155, 0.052, matBoot, 2);
      bootUpper.position.set(0, 0.325, -0.055);
      g.add(bootUpper);
      for (const y of [0.255, 0.325, 0.395]) {
        const buckle = rounded(0.138, 0.026, 0.06, 0.012, matGrip, 1);
        buckle.position.set(0, y, 0.02 + (0.325 - Math.abs(y - 0.325)) * 0.14);
        g.add(buckle);
      }
      const heelAccent = rounded(0.11, 0.075, 0.03, 0.012, matGrip, 1);
      heelAccent.position.set(0, 0.31, -0.14);
      g.add(heelAccent);
      return g;
    };

    this.skiL.add(buildSki());
    this.skiR.add(buildSki());
    this.skiL.position.set(-0.165, 0, 0);
    this.skiR.position.set(0.165, 0, 0);
    this.skiL.rotation.order = 'YXZ';
    this.skiR.rotation.order = 'YXZ';
    this.lean.add(this.skiL, this.skiR);

    // ── Bassin ───────────────────────────────────────────────────────────────
    this.pelvisMesh = rounded(0.33, 0.22, 0.25, 0.105, matPants, 3);
    this.lean.add(this.pelvisMesh);

    // ── Torse, sac, tête ─────────────────────────────────────────────────────
    this.lean.add(this.torso);
    const torsoMesh = rounded(0.45, 0.56, 0.31, 0.135, matJacket, 4);
    torsoMesh.position.set(0, 0.27, 0);
    this.torso.add(torsoMesh);
    const chestBand = rounded(0.465, 0.085, 0.325, 0.04, matCream, 2);
    chestBand.position.set(0, 0.36, 0);
    this.torso.add(chestBand);
    const hem = rounded(0.44, 0.075, 0.305, 0.036, matJacketDark, 2);
    hem.position.set(0, 0.035, 0);
    this.torso.add(hem);
    const collar = rounded(0.235, 0.13, 0.235, 0.085, matJacketDark, 2);
    collar.position.set(0, 0.575, 0.01);
    this.torso.add(collar);
    // Fermeture éclair et deux bandes de poitrine (visibles de face).
    const zip = rounded(0.032, 0.46, 0.025, 0.012, matCream, 1);
    zip.position.set(0, 0.3, 0.16);
    this.torso.add(zip);

    // Sac à dos avec dossard 07.
    const pack = rounded(0.315, 0.4, 0.17, 0.075, matPack, 3);
    pack.position.set(0, 0.3, -0.2);
    this.torso.add(pack);
    const packTop = rounded(0.26, 0.09, 0.14, 0.045, matJacketDark, 2);
    packTop.position.set(0, 0.5, -0.18);
    this.torso.add(packTop);
    for (const x of [-0.115, 0.115]) {
      const strap = rounded(0.045, 0.42, 0.025, 0.012, matJacketDark, 1);
      strap.position.set(x, 0.3, 0.168);
      this.torso.add(strap);
    }
    const packStrap = rounded(0.322, 0.04, 0.178, 0.015, matGrip, 1);
    packStrap.position.set(0, 0.455, -0.2);
    this.torso.add(packStrap);

    const badgeTex = makeCanvasTexture(128, 128, (ctx, w, h) => {
      roundRectPath(ctx, 4, 4, w - 8, h - 8, 18);
      ctx.fillStyle = '#f4f7fb';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#ff6426';
      ctx.stroke();
      ctx.fillStyle = '#13263b';
      ctx.font = '800 76px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('07', w / 2, 68);
    });
    const badge = new THREE.Mesh(
      new THREE.PlaneGeometry(0.19, 0.19),
      new THREE.MeshStandardMaterial({ map: badgeTex, roughness: 0.62, metalness: 0 }),
    );
    badge.position.set(0, 0.31, -0.288);
    badge.rotation.y = Math.PI;
    this.torso.add(badge);

    this.torso.add(this.head);
    this.head.position.set(0, 0.655, 0.035);
    const gaiter = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 0.16, 12), matPantsDark);
    gaiter.position.y = 0.03;
    this.head.add(gaiter);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.128, 20, 16), matSkin);
    face.position.set(0, 0.155, 0.012);
    face.scale.set(0.95, 1.05, 0.98);
    this.head.add(face);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.158, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.63), matHelmet);
    helmet.position.set(0, 0.175, -0.008);
    helmet.scale.set(1.0, 1.04, 1.13);
    this.head.add(helmet);
    const helmetBrim = new THREE.Mesh(new THREE.TorusGeometry(0.158, 0.018, 8, 24), matHelmet);
    helmetBrim.rotation.x = Math.PI / 2;
    helmetBrim.position.set(0, 0.148, -0.008);
    helmetBrim.scale.set(1.0, 1.13, 1.0);
    this.head.add(helmetBrim);
    // Bande de lunettes orange tout autour du casque.
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.162, 0.162, 0.062, 24, 1, true), matGoggleFrame);
    strap.position.set(0, 0.17, -0.008);
    strap.scale.set(1.0, 1, 1.13);
    this.head.add(strap);
    const goggleFrame = rounded(0.245, 0.105, 0.06, 0.04, matGoggleFrame, 2);
    goggleFrame.position.set(0, 0.168, 0.135);
    this.head.add(goggleFrame);
    const lens = rounded(0.205, 0.072, 0.045, 0.03, matLens, 2);
    lens.position.set(0, 0.168, 0.163);
    this.head.add(lens);
    // Aérations du casque.
    for (const z of [-0.09, -0.03, 0.03]) {
      const vent = rounded(0.028, 0.02, 0.085, 0.01, matPantsDark, 1);
      vent.position.set(0.075, 0.31 - Math.abs(z) * 0.18, z - 0.02);
      vent.rotation.z = -0.45;
      this.head.add(vent);
      const vent2 = vent.clone();
      vent2.position.x = -0.075;
      vent2.rotation.z = 0.45;
      this.head.add(vent2);
    }

    // Épaulières.
    const shoulderGeo = new THREE.SphereGeometry(0.088, 14, 10);
    for (const x of [-0.235, 0.235]) {
      const shoulder = new THREE.Mesh(shoulderGeo, matJacket);
      shoulder.position.set(x, 0.46, 0);
      this.torso.add(shoulder);
    }

    // ── Membres (capsules orientées par IK) ──────────────────────────────────
    this.thighL = capsule(0.083, 0.284, matPants);
    this.thighR = capsule(0.083, 0.284, matPants);
    this.shinL = capsule(0.063, 0.324, matPantsDark);
    this.shinR = capsule(0.063, 0.324, matPantsDark);
    this.kneeL = new THREE.Mesh(new THREE.SphereGeometry(0.086, 14, 10), matPants);
    this.kneeR = new THREE.Mesh(new THREE.SphereGeometry(0.086, 14, 10), matPants);
    this.lean.add(this.thighL, this.thighR, this.shinL, this.shinR, this.kneeL, this.kneeR);

    this.upperArmL = capsule(0.071, 0.158, matJacket);
    this.upperArmR = capsule(0.071, 0.158, matJacket);
    this.foreArmL = capsule(0.058, 0.159, matJacket);
    this.foreArmR = capsule(0.058, 0.159, matJacket);
    this.elbowL = new THREE.Mesh(new THREE.SphereGeometry(0.073, 14, 10), matJacket);
    this.elbowR = new THREE.Mesh(new THREE.SphereGeometry(0.073, 14, 10), matJacket);
    this.lean.add(this.upperArmL, this.upperArmR, this.foreArmL, this.foreArmR, this.elbowL, this.elbowR);

    const makeGlove = (): THREE.Group => {
      const g = new THREE.Group();
      const glove = rounded(0.105, 0.11, 0.135, 0.04, matGlove, 2);
      g.add(glove);
      const cuff = rounded(0.105, 0.07, 0.105, 0.03, matPantsDark, 2);
      cuff.position.set(0, 0.055, -0.045);
      g.add(cuff);
      return g;
    };
    this.gloveL = makeGlove();
    this.gloveR = makeGlove();
    this.lean.add(this.gloveL, this.gloveR);

    // Bâtons : groupe orienté le long de la tige.
    const makePole = (group: THREE.Group, side: number): void => {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.008, 1.22, 8), matPole);
      shaft.position.y = -0.62;
      group.add(shaft);
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.023, 0.16, 10), matGrip);
      grip.position.y = -0.07;
      group.add(grip);
      const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.062, 0.018, 12), matBasket);
      basket.position.y = -1.12;
      group.add(basket);
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.004, 0.12, 6), matPole);
      tip.position.y = -1.24;
      group.add(tip);
      group.userData.side = side;
    };
    makePole(this.poleL, -1);
    makePole(this.poleR, 1);
    this.lean.add(this.poleL, this.poleR);

    // ── Snowboard : planche large, fixations et deux boots ─────────────────────
    {
      const board = rounded(0.3, 0.05, 1.62, 0.05, this.matBoard, 3);
      board.position.set(0, 0.075, 0.02);
      this.boardGroup.add(board);
      const stripe = rounded(0.16, 0.014, 1.12, 0.014, matSkiCream, 1);
      stripe.position.set(0, 0.104, -0.02);
      this.boardGroup.add(stripe);
      for (const z of [-0.82, 0.86]) {
        const tip = rounded(0.3, 0.05, 0.24, 0.05, this.matBoard, 2);
        tip.position.set(0, 0.105 + Math.abs(z - 0.02) * 0.05, z);
        tip.rotation.x = z > 0 ? -0.32 : 0.32;
        this.boardGroup.add(tip);
      }
      for (const side of [-1, 1] as const) {
        const binding = rounded(0.24, 0.1, 0.17, 0.03, matBinding, 2);
        binding.position.set(0, 0.145, side * 0.27);
        this.boardGroup.add(binding);
        const boot = rounded(0.15, 0.19, 0.32, 0.055, matBoot, 2);
        boot.position.set(side * 0.02, 0.24, side * 0.27);
        boot.rotation.y = side * 0.42;
        this.boardGroup.add(boot);
      }
    }
    this.boardGroup.visible = false;
    this.lean.add(this.boardGroup);

    // ── Luge : deux patins, plateau, dossier et poignées ──────────────────────
    {
      for (const side of [-1, 1] as const) {
        const runner = rounded(0.055, 0.07, 1.75, 0.028, matBinding, 2);
        runner.position.set(side * 0.235, 0.055, 0.02);
        this.sledGroup.add(runner);
        const curl = rounded(0.055, 0.07, 0.3, 0.028, matBinding, 2);
        curl.position.set(side * 0.235, 0.115, 0.95);
        curl.rotation.x = -0.55;
        this.sledGroup.add(curl);
        for (const z of [-0.55, 0.58]) {
          const post = rounded(0.05, 0.2, 0.06, 0.018, matBinding, 1);
          post.position.set(side * 0.235, 0.16, z);
          this.sledGroup.add(post);
        }
        const handle = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 6, 14, Math.PI), matBinding);
        handle.position.set(side * 0.285, 0.36, 0.45);
        handle.rotation.y = Math.PI / 2;
        this.sledGroup.add(handle);
      }
      const deck = rounded(0.46, 0.085, 1.18, 0.045, this.matSled, 3);
      deck.position.set(0, 0.255, 0.02);
      this.sledGroup.add(deck);
      const seat = rounded(0.4, 0.1, 0.6, 0.05, matPantsDark, 2);
      seat.position.set(0, 0.33, -0.14);
      this.sledGroup.add(seat);
      const back = rounded(0.42, 0.42, 0.09, 0.045, this.matSled, 2);
      back.position.set(0, 0.52, -0.58);
      back.rotation.x = -0.24;
      this.sledGroup.add(back);
      const stripe = rounded(0.47, 0.022, 1.05, 0.01, matSkiCream, 1);
      stripe.position.set(0, 0.3, 0.02);
      this.sledGroup.add(stripe);
      for (const side of [-1, 1] as const) {
        const boot = rounded(0.15, 0.19, 0.34, 0.055, matBoot, 2);
        boot.position.set(side * 0.13, 0.39, 0.42);
        boot.rotation.x = 0.35;
        this.sledGroup.add(boot);
      }
    }
    this.sledGroup.visible = false;
    this.lean.add(this.sledGroup);

    // Ombres.
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = false;
      }
    });
    this.poleL.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.poleR.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  }

  /** Signale un atterrissage pour l'écrasement des jambes. */
  triggerLanding(impact: number): void {
    this.squash = clamp(impact / 10.5, 0, 1.1);
  }

  /** Affiche l'équipement de la discipline et applique les déblocages cosmétiques. */
  setEquipment(kind: EquipmentKind, cosmetics?: RigCosmetics): void {
    this.equipment = kind;
    const skis = kind === 'skis';
    this.skiL.visible = skis;
    this.skiR.visible = skis;
    this.poleL.visible = skis;
    this.poleR.visible = skis;
    this.boardGroup.visible = kind === 'snowboard';
    this.sledGroup.visible = kind === 'sled';
    if (cosmetics) {
      const outfit = cosmetics.outfit;
      this.matJacket.color.set(outfit === 'gold' ? '#e0a52e' : outfit === 'night' ? '#1b3a6b' : '#ff5a24');
      this.matJacketDark.color.set(outfit === 'gold' ? '#a66d12' : outfit === 'night' ? '#0e2346' : '#c33c12');
      this.matSki.color.set(outfit === 'night' ? '#38bdf8' : '#ff6426');
      this.matSkiCream.color.set(outfit === 'gold' ? '#fff3c4' : '#f5f1e7');
      this.matBoard.color.set(cosmetics.board === 'freeride' ? '#0e7490' : '#16a7c9');
      this.matSled.color.set(cosmetics.sled === 'carbon' ? '#1f2937' : '#e2482f');
    }
  }

  getEquipment(): EquipmentKind {
    return this.equipment;
  }

  update(dt: number, state: SkierState, pose: PoseInput): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const steer = clamp(pose.steer, -1, 1);
    const speed = state.speed;

    // ── Cibles de pose ───────────────────────────────────────────────────────
    let crouchT = 0.12;
    let rollT = 0; // rotation.z du corps (négative = penché à droite)
    let tuckT = 0;
    let airT = 0;
    let fallT = 0;
    let speedNorm = clamp(speed / 30, 0, 1);

    if (state.status === 'ready') {
      crouchT = 0.14 + Math.sin(performance.now() * 0.0017) * 0.018;
      rollT = 0;
      speedNorm = 0;
    } else if (state.status === 'crashed') {
      crouchT = 0.5;
      fallT = 1;
      rollT = -state.crashSide * 1.34;
      speedNorm = 0;
    } else if (state.status === 'airborne') {
      airT = 1;
      crouchT = 0.52;
      rollT = -steer * 0.22;
      tuckT = clamp(state.tuck, 0, 1) * 0.4;
    } else {
      // skiing ou finished
      const grounded = state.status === 'skiing' || state.status === 'finished';
      const tuckIn = grounded ? clamp(state.tuck, 0, 1) : 0;
      const brake = clamp(state.brakeAmount, 0, 1);
      tuckT = tuckIn;
      crouchT = 0.18 + 0.34 * tuckIn + 0.22 * brake + Math.abs(steer) * (0.14 + 0.14 * speedNorm) + speedNorm * 0.08;
      rollT = -steer * (0.13 + 0.47 * speedNorm) * (0.45 + 0.55 * Math.min(1, speed / 5));
    }

    const eq = this.equipment;
    if (eq === 'sled' && state.status !== 'crashed') {
      crouchT = Math.max(crouchT, 0.8);
      rollT *= 0.6;
    } else if (eq === 'snowboard' && state.status !== 'crashed') {
      crouchT += 0.03;
    }

    this.crouch = damp(this.crouch, crouchT + this.squash * 0.22, 9, safeDt);
    this.roll = damp(this.roll, rollT, state.status === 'crashed' ? 11 : 8.5, safeDt);
    this.visSteer = damp(this.visSteer, state.status === 'crashed' ? 0 : steer, 11, safeDt);
    this.airBlend = damp(this.airBlend, airT, 8, safeDt);
    this.fall = damp(this.fall, fallT, fallT > this.fall ? 10 : 5.5, safeDt);
    this.tuckVis = damp(this.tuckVis, tuckT, 8, safeDt);
    this.brakeVis = damp(this.brakeVis, state.status === 'crashed' ? 0 : clamp(state.brakeAmount, 0, 1), 11, safeDt);
    this.squash = damp(this.squash, 0, 8.5, safeDt);

    const crouch = clamp(this.crouch, 0, 1.25);
    const rollTotal = this.roll;
    const fall = clamp(this.fall, 0, 1.05);
    const air = this.airBlend;
    const tuck = this.tuckVis;
    const brake = this.brakeVis;

    // ── Racine & inclinaison ─────────────────────────────────────────────────
    this.root.position.set(state.x, state.y + 0.018, state.z);
    this.root.rotation.y = state.yaw;
    this.lean.rotation.z = rollTotal;
    this.lean.rotation.x = 0.015 * fall;
    // Snowboard : corps de profil, planche alignée avec la trajectoire.
    this.lean.rotation.y = damp(this.lean.rotation.y, eq === 'snowboard' && state.status !== 'crashed' ? -0.55 : 0, 9, safeDt);
    this.boardGroup.rotation.y = 0.55;

    // Skis : chasse-neige au freinage, légère ouverture, carres.
    const wedge = brake * 0.36 - (1 - brake) * Math.abs(steer) * 0.015;
    const skiYawL = wedge + this.visSteer * 0.075;
    const skiYawR = -wedge + this.visSteer * 0.075;
    this.skiL.rotation.y = skiYawL;
    this.skiR.rotation.y = skiYawR;
    const tiltLocal = rollTotal * (-0.28 - 0.58 * fall);
    this.skiL.rotation.z = tiltLocal;
    this.skiR.rotation.z = tiltLocal;
    // En chasse-neige, les pieds s'écartent un peu.
    const stanceX = 0.165 + brake * 0.035;
    this.skiL.position.x = -stanceX;
    this.skiR.position.x = stanceX;

    // ── Bassin & torse ───────────────────────────────────────────────────────
    const pelvis = new THREE.Vector3(
      this.visSteer * 0.055 * (1 - air * 0.6) + 0.01 * Math.sin(performance.now() * 0.0017) * (state.status === 'ready' ? 1 : 0),
      0.955 - 0.265 * crouch - (eq === 'sled' ? 0.275 : 0),
      0.04 + 0.105 * crouch + (eq === 'sled' ? 0.06 : 0),
    );
    let torsoAngle =
      0.14 + 0.16 * crouch + 0.4 * tuck + 0.17 * brake + 0.11 * speedNorm * (1 - air) + 0.16 * air + 0.22 * fall;
    if (eq === 'sled' && state.status !== 'crashed') {
      torsoAngle = 0.06 + 0.1 * brake + 0.14 * air + 0.08 * speedNorm * (1 - air);
    } else if (eq === 'snowboard' && state.status !== 'crashed') {
      torsoAngle += 0.05 + 0.06 * Math.abs(this.visSteer);
    }

    this.pelvisMesh.position.copy(pelvis);
    this.pelvisMesh.rotation.x = torsoAngle * 0.42;
    this.torso.position.copy(pelvis);
    this.torso.rotation.x = torsoAngle;
    this.head.rotation.x = -torsoAngle * 0.62 - 0.03 - 0.12 * air + 0.18 * fall;
    this.head.rotation.y = this.visSteer * 0.3 * (1 - air);
    this.head.rotation.z = this.visSteer * 0.08 * (1 - air);

    const spineDir = new THREE.Vector3(0, Math.cos(torsoAngle), Math.sin(torsoAngle));
    const shoulderBase = pelvis.clone().addScaledVector(spineDir, 0.455);

    // ── Jambes (IK 2 os) ─────────────────────────────────────────────────────
    const kneeHint = new THREE.Vector3(0.12, 0.16, 1).lerp(new THREE.Vector3(0.75 * Math.sign(this.visSteer || 1), 0.55, 0.15), fall * 0.55);
    const ankleY = eq === 'sled' ? 0.46 : eq === 'snowboard' ? 0.36 : 0.4;
    for (const side of [-1, 1] as const) {
      const hip = new THREE.Vector3(pelvis.x + side * 0.112, pelvis.y - 0.015, pelvis.z);
      const ankle =
        eq === 'sled'
          ? new THREE.Vector3(side * 0.13, ankleY, 0.48 + air * 0.08)
          : eq === 'snowboard'
            ? new THREE.Vector3(side * 0.14, ankleY, side * 0.23)
            : new THREE.Vector3(side * (stanceX + 0.005), ankleY, -0.02 + brake * side * side * 0.025);
      const hint = kneeHint.clone();
      hint.x = Math.abs(hint.x) * side + side * 0.06;
      const knee = new THREE.Vector3();
      const end = new THREE.Vector3();
      solveTwoBone(hip, ankle, 0.45, 0.45, hint, knee, end);
      const thigh = side < 0 ? this.thighL : this.thighR;
      const shin = side < 0 ? this.shinL : this.shinR;
      const kneeMesh = side < 0 ? this.kneeL : this.kneeR;
      placeBetween(thigh, hip, knee);
      placeBetween(shin, knee, end);
      kneeMesh.position.copy(knee);
    }

    // ── Bras (IK 2 os) + bâtons ──────────────────────────────────────────────
    const fallSign = Math.sign(this.visSteer) || 1;
    for (const side of [-1, 1] as const) {
      const shoulder = shoulderBase.clone().add(new THREE.Vector3(side * 0.235, -0.015, 0));

      // Position de la main par rapport à l'épaule.
      const off = new THREE.Vector3(side * 0.125, -0.335, 0.225);
      // Recherche de vitesse : mains devant la poitrine.
      off.lerp(new THREE.Vector3(side * 0.035, -0.145, 0.35), tuck);
      // Freinage : bras écartés, mains basses et en avant.
      off.x += brake * side * 0.055;
      off.y += brake * 0.055;
      off.z += brake * 0.075;
      // Virage : main intérieure vers la hanche, main extérieure en avant.
      off.z += -side * this.visSteer * 0.1 * (1 - tuck * 0.45) * (1 - air);
      off.y += -side * this.visSteer * 0.04 * (1 - air);
      // Saut : bras ouverts pour l'équilibre.
      off.lerp(new THREE.Vector3(side * 0.34, -0.07, 0.11), air);
      // Chute : membres écartés.
      off.x += side * fall * 0.26 + fall * fallSign * 0.15;
      off.y += fall * 0.1;
      off.z += fall * 0.08;
      if (eq === 'sled') {
        off.lerp(new THREE.Vector3(side * 0.17 + side * fall * 0.22, -0.26 + fall * 0.1, 0.32 + fall * 0.06), 0.84);
      } else if (eq === 'snowboard') {
        off.lerp(new THREE.Vector3(side * 0.3 + side * fall * 0.22, -0.1 + fall * 0.1, 0.12 + fall * 0.08), 0.28 + 0.36 * air + 0.45 * fall);
      }

      const hand = shoulder.clone().add(off);
      const reach = hand.clone().sub(shoulder);
      const maxReach = 0.555;
      if (reach.length() > maxReach) hand.copy(shoulder).addScaledVector(reach.normalize(), maxReach);

      const elbowHint = new THREE.Vector3(side * 0.58 + fall * fallSign * 0.2, -0.48 + fall * 0.55, -0.42 + air * 0.25);
      const elbow = new THREE.Vector3();
      const end = new THREE.Vector3();
      solveTwoBone(shoulder, hand, 0.3, 0.275, elbowHint, elbow, end);
      const upper = side < 0 ? this.upperArmL : this.upperArmR;
      const fore = side < 0 ? this.foreArmL : this.foreArmR;
      const elbowMesh = side < 0 ? this.elbowL : this.elbowR;
      const glove = side < 0 ? this.gloveL : this.gloveR;
      const pole = side < 0 ? this.poleL : this.poleR;
      placeBetween(upper, shoulder, elbow);
      placeBetween(fore, elbow, end);
      elbowMesh.position.copy(elbow);
      glove.position.copy(end);
      glove.rotation.set(torsoAngle * 0.4, side * 0.12, 0);

      // Direction du bâton : vers l'arrière et le bas ; relevé en recherche de vitesse.
      const baseDir = new THREE.Vector3(side * 0.11, -0.82, -0.56).normalize();
      const tuckDir = new THREE.Vector3(side * 0.17, -0.3, -0.94).normalize();
      const airDir = new THREE.Vector3(side * 0.38, -0.32, -0.86).normalize();
      const dir = baseDir.lerp(tuckDir, tuck).lerp(airDir, air);
      dir.x += side * fall * 0.35 + fall * fallSign * 0.2;
      dir.y += fall * 0.45;
      dir.z += -fall * 0.08;
      dir.normalize();
      pole.position.copy(end);
      pole.quaternion.setFromUnitVectors(DOWN, dir);
      // Le bâton suit le mouvement de la main ; on retire le grip de la paume.
      pole.position.addScaledVector(dir, 0.02);
    }
  }
}
