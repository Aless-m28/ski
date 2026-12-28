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
import type { SpecialKind } from '../game/sports';
import { makeCanvasTexture, roundRectPath } from './textures';
import { mergeRigidGroup } from './optimize';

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

function box3(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  return mesh;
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
  private readonly wingsuitGroup = new THREE.Group();
  private readonly paragliderGroup = new THREE.Group();
  private readonly canopy = new THREE.Group();
  private readonly snowmobileGroup = new THREE.Group();
  private readonly bikeGroup = new THREE.Group();
  private readonly skatesGroup = new THREE.Group();
  private readonly climbGroup = new THREE.Group();
  private readonly membraneL: THREE.Mesh;
  private readonly membraneR: THREE.Mesh;
  private readonly matJacket: THREE.MeshStandardMaterial;
  private readonly matJacketDark: THREE.MeshStandardMaterial;
  private readonly matSki: THREE.MeshStandardMaterial;
  private readonly matSkiCream: THREE.MeshStandardMaterial;
  private readonly matBoard: THREE.MeshStandardMaterial;
  private readonly matSled: THREE.MeshStandardMaterial;
  private readonly matMembrane: THREE.MeshStandardMaterial;
  private readonly matCanopy: THREE.MeshStandardMaterial;
  private readonly matGearAccent: THREE.MeshStandardMaterial;
  private readonly matVehicle: THREE.MeshStandardMaterial;
  private readonly matBike: THREE.MeshStandardMaterial;
  private readonly matVinyl: THREE.MeshStandardMaterial;
  private equipment: EquipmentKind = 'skis';
  private sportMode: SpecialKind | null = null;
  private climbPhase = 0;
  private skatePhase = 0;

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

    // ── Équipements du Lot 3 ─────────────────────────────────────────────────
    const matGearDark = new THREE.MeshStandardMaterial({ color: '#1b2431', roughness: 0.55, metalness: 0.25 });
    const matGearRubber = new THREE.MeshStandardMaterial({ color: '#10151d', roughness: 0.86, metalness: 0.04 });
    const matGearMetal = new THREE.MeshStandardMaterial({ color: '#b6c3d4', roughness: 0.24, metalness: 0.82, envMapIntensity: 1.1 });
    const matGearAccent = new THREE.MeshStandardMaterial({ color: '#ff6426', roughness: 0.42, metalness: 0.15, emissive: new THREE.Color('#ff6426'), emissiveIntensity: 0.22 });
    this.matGearAccent = matGearAccent;
    const matMembrane = new THREE.MeshStandardMaterial({
      color: '#ff6a2a',
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.94,
      emissive: new THREE.Color('#ff5a1f'),
      emissiveIntensity: 0.16,
    });
    this.matMembrane = matMembrane;
    const matCanopy = new THREE.MeshStandardMaterial({ color: '#ff7a3d', roughness: 0.52, metalness: 0.03, emissive: new THREE.Color('#ff7a3d'), emissiveIntensity: 0.14 });
    this.matCanopy = matCanopy;
    const matCanopyAccent = new THREE.MeshStandardMaterial({ color: '#f5f1e7', roughness: 0.56, metalness: 0.02, emissive: new THREE.Color('#f5f1e7'), emissiveIntensity: 0.08 });
    const matVehicle = new THREE.MeshStandardMaterial({ color: '#e2482f', roughness: 0.4, metalness: 0.28, envMapIntensity: 0.9 });
    this.matVehicle = matVehicle;
    const matBike = new THREE.MeshStandardMaterial({ color: '#16a7c9', roughness: 0.4, metalness: 0.32, envMapIntensity: 0.9 });
    this.matBike = matBike;
    const matVinyl = new THREE.MeshStandardMaterial({ color: '#ff6426', roughness: 0.7, metalness: 0.03 });
    this.matVinyl = matVinyl;
    const matSkateBlade = new THREE.MeshStandardMaterial({ color: '#d4e4f4', roughness: 0.16, metalness: 0.86, envMapIntensity: 1.3 });
    const matRope = new THREE.MeshStandardMaterial({ color: '#f5d47a', roughness: 0.86, metalness: 0.02 });
    const matGlass = new THREE.MeshStandardMaterial({ color: '#bfe9ff', roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.42, envMapIntensity: 1.4 });

    const lineBetween = (parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material): THREE.Mesh => {
      const len = a.distanceTo(b);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 5), mat);
      mesh.scale.y = Math.max(0.01, len);
      placeBetween(mesh, a, b);
      parent.add(mesh);
      return mesh;
    };

    // Wingsuit : membranes dynamiques entre bras et jambes.
    const makeMembrane = (): THREE.Mesh => {
      const geo = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(new Float32Array(12), 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', attr);
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      const mesh = new THREE.Mesh(geo, matMembrane);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.castShadow = false;
      return mesh;
    };
    this.membraneL = makeMembrane();
    this.membraneR = makeMembrane();
    this.wingsuitGroup.add(this.membraneL, this.membraneR);
    const wingFin = rounded(0.06, 0.3, 0.42, 0.025, matGearAccent, 1);
    wingFin.position.set(0, 0.28, -0.13);
    this.wingsuitGroup.add(wingFin);
    this.wingsuitGroup.visible = false;
    this.lean.add(this.wingsuitGroup);

    // Parapente : voile cintrée continue (cellules gonflées et rubans alternés), suspentes et sellette.
    {
      const R = 5.75;
      const cells = 18;
      const arc = 1.02;
      const chord = 2.55;
      matCanopy.side = THREE.DoubleSide;
      matCanopy.roughness = 0.62;
      matCanopyAccent.side = THREE.DoubleSide;
      matCanopyAccent.roughness = 0.62;
      this.canopy.position.set(0, 0, 0);
      for (let i = 0; i < cells; i++) {
        const a0 = -arc + (i / cells) * arc * 2 + 0.008;
        const a1 = -arc + ((i + 1) / cells) * arc * 2 - 0.008;
        const pos: number[] = [];
        const idx: number[] = [];
        const nChord = 4;
        for (let s = 0; s < 2; s++) {
          const a = s === 0 ? a0 : a1;
          const rel = Math.abs(a) / arc;
          const ch = chord * (1 - 0.2 * Math.pow(rel, 1.8));
          for (let j = 0; j <= nChord; j++) {
            const t = j / nChord;
            const billow = Math.sin(t * Math.PI) * (0.1 + 0.05 * Math.sin((i / cells) * Math.PI)) + (s === 0 || s === 1 ? -0.012 : 0);
            pos.push(Math.sin(a) * R, Math.cos(a) * R - R + billow, (t - 0.5) * ch);
          }
        }
        for (let j = 0; j < nChord; j++) {
          const a = j;
          const b = j + 1;
          const c = nChord + 1 + j;
          const d = c + 1;
          idx.push(a, b, c, b, d, c);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const band = Math.floor(i / 2) % 3;
        const cell = new THREE.Mesh(geo, band === 1 ? matCanopyAccent : matCanopy);
        cell.castShadow = false;
        this.canopy.add(cell);
      }
      // Bords de fuite et embouts relevés.
      for (const side of [-1, 1] as const) {
        const tip = rounded(0.26, 0.5, chord * 0.5, 0.1, matCanopyAccent, 2);
        tip.position.set(side * Math.sin(arc) * R, Math.cos(arc) * R - R - 0.12, 0);
        tip.rotation.z = side * (Math.PI / 2 - arc + 0.15);
        tip.castShadow = false;
        this.canopy.add(tip);
      }
      this.paragliderGroup.add(this.canopy);
      // Sellette à hauteur de bassin (groupe à 4,5 m : bord d'attaque au-dessus du pilote).
      const anchor = new THREE.Vector3(0, -3.5, 0.06);
      const attach: Array<[number, number, number]> = [
        [-3.8, -1.35, 0.95],
        [-2.2, -0.55, 1.08],
        [0, -0.18, 1.15],
        [2.2, -0.55, 1.08],
        [3.8, -1.35, 0.95],
        [-3.8, -1.35, -0.95],
        [-2.2, -0.55, -1.08],
        [0, -0.18, -1.15],
        [2.2, -0.55, -1.08],
        [3.8, -1.35, -0.95],
      ];
      for (const [x, y, z] of attach) {
        const line = lineBetween(this.paragliderGroup, anchor, new THREE.Vector3(x, y, z), 0.02, matGearDark);
        line.castShadow = false;
      }
      // Suspentes de frein qui descendent vers les mains du pilote.
      for (const side of [-1, 1] as const) {
        lineBetween(this.paragliderGroup, new THREE.Vector3(side * 0.42, -2.55, 0.34), new THREE.Vector3(side * 4.25, -1.9, -0.7), 0.018, matGearAccent).castShadow = false;
      }
      const seat = rounded(0.54, 0.12, 0.46, 0.05, matGearDark, 2);
      seat.position.copy(anchor).add(new THREE.Vector3(0, -0.06, 0.03));
      this.paragliderGroup.add(seat);
      const backRest = rounded(0.5, 0.46, 0.1, 0.04, matGearAccent, 2);
      backRest.position.copy(anchor).add(new THREE.Vector3(0, 0.16, -0.2));
      backRest.rotation.x = -0.16;
      this.paragliderGroup.add(backRest);
      for (const side of [-1, 1] as const) {
        lineBetween(this.paragliderGroup, anchor.clone().add(new THREE.Vector3(side * 0.16, 0, 0)), new THREE.Vector3(side * 0.46, anchor.y + 0.36, 0.22), 0.022, matGearAccent).castShadow = false;
      }
      this.paragliderGroup.position.set(0, 4.5, 0);
      this.paragliderGroup.visible = false;
      this.root.add(this.paragliderGroup);
    }

    // Motoneige : chenille, tunnel, capot, guidon et deux skis.
    {
      const g = this.snowmobileGroup;
      const track = rounded(0.62, 0.34, 1.66, 0.14, matGearRubber, 2);
      track.position.set(0, 0.22, -0.82);
      g.add(track);
      for (const z of [-0.2, -0.82, -1.45]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.68, 10), matGearMetal);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(0, 0.24, z);
        g.add(wheel);
      }
      const tunnel = rounded(0.8, 0.16, 2.05, 0.07, matGearDark, 2);
      tunnel.position.set(0, 0.6, -0.42);
      g.add(tunnel);
      const seat = rounded(0.6, 0.22, 1.05, 0.1, matGearRubber, 2);
      seat.position.set(0, 0.8, -0.36);
      g.add(seat);
      const seatStripe = rounded(0.62, 0.04, 0.95, 0.018, matGearAccent, 1);
      seatStripe.position.set(0, 0.915, -0.36);
      g.add(seatStripe);
      const cowl = rounded(0.88, 0.5, 1.12, 0.2, matVehicle, 3);
      cowl.position.set(0, 0.66, 0.68);
      g.add(cowl);
      const nose = rounded(0.8, 0.3, 0.62, 0.14, matVehicle, 2);
      nose.position.set(0, 0.5, 1.12);
      nose.rotation.x = 0.16;
      g.add(nose);
      const stripe = rounded(0.9, 0.07, 1.02, 0.03, matGearAccent, 1);
      stripe.position.set(0, 0.82, 0.62);
      stripe.rotation.x = -0.18;
      g.add(stripe);
      const windshield = rounded(0.7, 0.46, 0.05, 0.05, matGlass, 1);
      windshield.position.set(0, 1.06, 0.68);
      windshield.rotation.x = -0.42;
      g.add(windshield);
      const headlightMat = new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: new THREE.Color('#ffe08a'), emissiveIntensity: 1.4, roughness: 0.3 });
      const headlight = rounded(0.32, 0.14, 0.08, 0.05, headlightMat, 1);
      headlight.position.set(0, 0.64, 1.3);
      g.add(headlight);
      const column = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.48, 7), matGearDark);
      column.position.set(0, 0.95, 0.42);
      column.rotation.x = 0.32;
      g.add(column);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.92, 7), matGearDark);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, 1.15, 0.42);
      g.add(bar);
      for (const side of [-1, 1] as const) {
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.17, 7), matGearRubber);
        grip.rotation.z = Math.PI / 2;
        grip.position.set(side * 0.4, 1.15, 0.42);
        g.add(grip);
      }
      for (const side of [-1, 1] as const) {
        const ski = rounded(0.22, 0.075, 1.2, 0.035, matGearDark, 2);
        ski.position.set(side * 0.56, 0.085, 0.92);
        g.add(ski);
        const tip = rounded(0.22, 0.075, 0.34, 0.035, matGearAccent, 2);
        tip.position.set(side * 0.56, 0.16, 1.52);
        tip.rotation.x = -0.5;
        g.add(tip);
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.6, 6), matGearMetal);
        strut.position.set(side * 0.43, 0.36, 0.88);
        strut.rotation.z = side * 0.34;
        g.add(strut);
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 6), matGearDark);
        arm.position.set(side * 0.34, 0.5, 0.86);
        arm.rotation.x = 0.5;
        g.add(arm);
      }
      const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 2.1, 5), matGearDark);
      whip.position.set(-0.36, 1.45, -1.32);
      whip.rotation.x = -0.12;
      g.add(whip);
      const flagGeo = new THREE.BufferGeometry();
      flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.5, -0.12, 0, 0.42, -0.4, 0, 0, -0.28, 0], 3));
      flagGeo.setIndex([0, 1, 2, 0, 2, 3]);
      flagGeo.computeVertexNormals();
      const flagMat = new THREE.MeshStandardMaterial({ color: '#ff7a3d', roughness: 0.6, side: THREE.DoubleSide, emissive: new THREE.Color('#ff7a3d'), emissiveIntensity: 0.2 });
      const flag = new THREE.Mesh(flagGeo, flagMat);
      flag.position.set(-0.36, 2.42, -1.45);
      g.add(flag);
      this.snowmobileGroup.visible = false;
      this.lean.add(g);
    }

    // VTT : cadre, roues, fourche, guidon et selle.
    {
      const g = this.bikeGroup;
      const bb = new THREE.Vector3(0, 0.38, -0.05);
      const seatTop = new THREE.Vector3(0, 0.92, -0.28);
      const headTop = new THREE.Vector3(0, 0.99, 0.46);
      const headBot = new THREE.Vector3(0, 0.85, 0.5);
      const rearAxle = new THREE.Vector3(0, 0.36, -0.58);
      const frontAxle = new THREE.Vector3(0, 0.36, 0.58);
      lineBetween(g, bb, seatTop, 0.03, matBike);
      lineBetween(g, seatTop, headTop, 0.03, matBike);
      lineBetween(g, headTop, bb, 0.032, matBike);
      lineBetween(g, headBot, bb, 0.026, matBike);
      lineBetween(g, seatTop, rearAxle, 0.024, matBike);
      lineBetween(g, bb, rearAxle, 0.026, matBike);
      lineBetween(g, headTop, frontAxle, 0.03, matGearDark);
      lineBetween(g, new THREE.Vector3(0, 1.0, -0.3), new THREE.Vector3(0, 1.1, 0.47), 0.026, matGearDark);
      const saddle = rounded(0.17, 0.07, 0.34, 0.032, matGearRubber, 2);
      saddle.position.set(0, 1.02, -0.32);
      g.add(saddle);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.7, 7), matGearDark);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, 1.12, 0.48);
      g.add(bar);
      for (const side of [-1, 1] as const) {
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.15, 6), matGearRubber);
        grip.rotation.z = Math.PI / 2;
        grip.position.set(side * 0.3, 1.12, 0.48);
        g.add(grip);
      }
      for (const axle of [rearAxle, frontAxle]) {
        const tire = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.055, 6, 20), matGearRubber);
        tire.rotation.y = Math.PI / 2;
        tire.position.set(0, axle.y, axle.z);
        g.add(tire);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.024, 5, 18), matGearMetal);
        rim.rotation.y = Math.PI / 2;
        rim.position.set(0, axle.y, axle.z);
        g.add(rim);
        for (let k = 0; k < 4; k++) {
          const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.54, 4), matGearMetal);
          spoke.rotation.x = (k / 4) * Math.PI;
          spoke.position.set(0, axle.y, axle.z);
          g.add(spoke);
        }
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 8), matGearMetal);
        hub.rotation.z = Math.PI / 2;
        hub.position.set(0, axle.y, axle.z);
        g.add(hub);
      }
      const crank = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 12), matGearMetal);
      crank.rotation.z = Math.PI / 2;
      crank.position.set(0.09, 0.38, -0.05);
      g.add(crank);
      for (const side of [-1, 1] as const) {
        const pedal = rounded(0.13, 0.04, 0.22, 0.018, matGearDark, 1);
        pedal.position.set(side * 0.16, 0.44 + side * 0.09, -0.05 + side * 0.12);
        g.add(pedal);
      }
      this.bikeGroup.visible = false;
      this.lean.add(g);
    }

    // Patins à glace : bottines et lames.
    {
      const g = this.skatesGroup;
      for (const side of [-1, 1] as const) {
        const boot = rounded(0.145, 0.23, 0.35, 0.06, matGearDark, 3);
        boot.position.set(side * 0.165, 0.2, 0.02);
        g.add(boot);
        const cuff = rounded(0.135, 0.2, 0.17, 0.05, matGearDark, 2);
        cuff.position.set(side * 0.165, 0.37, -0.035);
        g.add(cuff);
        const stripe = rounded(0.15, 0.05, 0.24, 0.02, matGearAccent, 1);
        stripe.position.set(side * 0.165, 0.2, 0.05);
        g.add(stripe);
        g.add(box3(0.024, 0.075, 0.44, matSkateBlade, side * 0.165, 0.045, 0.03));
        for (const zz of [-0.11, 0.14]) {
          g.add(box3(0.036, 0.1, 0.06, matGearMetal, side * 0.165, 0.115, zz));
        }
      }
      this.skatesGroup.visible = false;
      this.lean.add(g);
    }

    // Alpinisme : sac, piolet, corde et baudrier (accrochés au torse).
    {
      const g = this.climbGroup;
      const bigPack = rounded(0.34, 0.46, 0.21, 0.08, matVinyl, 3);
      bigPack.position.set(0, 0.32, -0.29);
      g.add(bigPack);
      const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.4, 10), matGearRubber);
      roll.rotation.z = Math.PI / 2;
      roll.position.set(0, 0.58, -0.29);
      g.add(roll);
      const axeShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.68, 7), matGearDark);
      axeShaft.position.set(-0.22, 0.34, -0.3);
      axeShaft.rotation.z = 0.5;
      g.add(axeShaft);
      const axeHead = rounded(0.34, 0.06, 0.05, 0.02, matGearMetal, 1);
      axeHead.position.set(-0.37, 0.65, -0.3);
      axeHead.rotation.z = 0.35;
      g.add(axeHead);
      const axePick = rounded(0.1, 0.05, 0.05, 0.02, matGearMetal, 1);
      axePick.position.set(-0.49, 0.57, -0.3);
      axePick.rotation.z = 1.0;
      g.add(axePick);
      const rope = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.034, 6, 16), matRope);
      rope.position.set(0.25, 0.16, -0.02);
      rope.rotation.y = 0.5;
      g.add(rope);
      for (const x of [-0.12, 0.12]) {
        const strap = rounded(0.045, 0.44, 0.03, 0.012, matGearAccent, 1);
        strap.position.set(x, 0.3, 0.172);
        g.add(strap);
      }
      const belt = rounded(0.38, 0.065, 0.34, 0.03, matGearAccent, 2);
      belt.position.set(0, 0.03, 0);
      g.add(belt);
      const carabiner = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.02, 5, 12), matGearMetal);
      carabiner.position.set(0.21, 0.0, 0.12);
      g.add(carabiner);
      g.visible = false;
      this.torso.add(g);
    }

    // ── Optimisation : fusion des parties rigides par matériau ───────────────
    // Les matériaux recolorés à l'exécution (cosmétiques, équipement) sont gardés tels quels.
    const keepColors = new Set<THREE.Material>([
      matJacket,
      matJacketDark,
      matSki,
      matSkiCream,
      this.matBoard,
      this.matSled,
      this.matMembrane,
      this.matCanopy,
      this.matGearAccent,
      this.matVehicle,
      this.matBike,
      this.matVinyl,
    ]);
    // Membranes : géométrie dynamique mise à jour à chaque image.
    this.membraneL.userData.noMerge = true;
    this.membraneR.userData.noMerge = true;
    mergeRigidGroup(this.skiL, { keepColors, name: 'ski-g' });
    mergeRigidGroup(this.skiR, { keepColors, name: 'ski-d' });
    mergeRigidGroup(this.gloveL, { keepColors, name: 'gant-g' });
    mergeRigidGroup(this.gloveR, { keepColors, name: 'gant-d' });
    mergeRigidGroup(this.poleL, { keepColors, name: 'bat-g' });
    mergeRigidGroup(this.poleR, { keepColors, name: 'bat-d' });
    mergeRigidGroup(this.boardGroup, { keepColors, name: 'planche' });
    mergeRigidGroup(this.sledGroup, { keepColors, name: 'luge' });
    mergeRigidGroup(this.wingsuitGroup, { keepColors, name: 'wingsuit' });
    mergeRigidGroup(this.snowmobileGroup, { keepColors, name: 'motoneige' });
    mergeRigidGroup(this.bikeGroup, { keepColors, name: 'vtt' });
    mergeRigidGroup(this.skatesGroup, { keepColors, name: 'patins' });
    mergeRigidGroup(this.climbGroup, { keepColors, name: 'alpinisme' });
    mergeRigidGroup(this.head, { keepColors, name: 'tete' });
    // Torse : uniquement les maillages directs (la tête et le sac d'alpinisme sont des groupes à part).
    mergeRigidGroup(this.torso, { keepColors, recursive: false, name: 'torse' });
    // Voile : maillages par matériau (couleur cosmétique conservée) ; suspentes/sellette fusionnées à part.
    mergeRigidGroup(this.canopy, { keepColors, name: 'voile' });
    this.canopy.userData.noMerge = true;
    mergeRigidGroup(this.paragliderGroup, { keepColors, name: 'parapente' });

    // Ombres : seuls le torse, les skis, le bassin, les jambes et l'équipement projetent une ombre.
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
      }
    });
    // Torse : uniquement ses maillages directs (la tête et le sac d'alpinisme ne projettent pas d'ombre).
    for (const child of this.torso.children) {
      if ((child as THREE.Mesh).isMesh) (child as THREE.Mesh).castShadow = true;
    }
    this.skiL.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.skiR.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.pelvisMesh.castShadow = true;
    for (const m of [this.thighL, this.thighR, this.shinL, this.shinR]) m.castShadow = true;
    for (const grp of [this.boardGroup, this.sledGroup]) {
      const main = grp.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh | undefined;
      if (main) main.castShadow = true;
    }
    // Les grandes surfaces (voile, membranes), les bras, la tête et l'alpinisme restent sans ombre.
    this.paragliderGroup.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = false; });
    this.membraneL.castShadow = false;
    this.membraneR.castShadow = false;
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
    this.wingsuitGroup.visible = kind === 'wingsuit';
    this.paragliderGroup.visible = kind === 'paraglider';
    this.snowmobileGroup.visible = kind === 'snowmobile';
    this.bikeGroup.visible = kind === 'bike';
    this.skatesGroup.visible = kind === 'skates';
    this.climbGroup.visible = kind === 'climbing';
    if (cosmetics) {
      const outfit = cosmetics.outfit;
      this.matJacket.color.set(outfit === 'gold' ? '#e0a52e' : outfit === 'night' ? '#1b3a6b' : '#ff5a24');
      this.matJacketDark.color.set(outfit === 'gold' ? '#a66d12' : outfit === 'night' ? '#0e2346' : '#c33c12');
      this.matSki.color.set(outfit === 'night' ? '#38bdf8' : '#ff6426');
      this.matSkiCream.color.set(outfit === 'gold' ? '#fff3c4' : '#f5f1e7');
      this.matBoard.color.set(cosmetics.board === 'freeride' ? '#0e7490' : '#16a7c9');
      this.matSled.color.set(cosmetics.sled === 'carbon' ? '#1f2937' : '#e2482f');
      const outfitHex = outfit === 'gold' ? '#e3a12c' : outfit === 'night' ? '#2f8fd8' : '#ff6426';
      this.matMembrane.color.set(outfitHex);
      this.matMembrane.emissive.set(outfitHex);
      this.matCanopy.color.set(outfitHex);
      this.matCanopy.emissive.set(outfitHex);
      this.matGearAccent.color.set(outfitHex);
      this.matGearAccent.emissive.set(outfitHex);
      this.matVehicle.color.set(cosmetics.sled === 'carbon' ? '#273244' : outfit === 'night' ? '#1d4ed8' : '#e2482f');
      this.matBike.color.set(cosmetics.board === 'freeride' ? '#0e7490' : outfit === 'gold' ? '#d39a24' : '#16a7c9');
      this.matVinyl.color.set(outfit === 'gold' ? '#a66d12' : outfit === 'night' ? '#1e3a8a' : '#ff6426');
    }
  }

  /** Mode sport spécial : adapte la posture (vol, assise, paroi) sans changer l'équipement. */
  setSportMode(kind: SpecialKind | null): void {
    this.sportMode = kind;
    if (kind !== 'alpinism') this.climbPhase = 0;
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
    const mode = this.sportMode;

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
    let pelvisX = this.visSteer * 0.055 * (1 - air * 0.6) + 0.01 * Math.sin(performance.now() * 0.0017) * (state.status === 'ready' ? 1 : 0);
    let pelvisY = 0.955 - 0.265 * crouch - (eq === 'sled' ? 0.275 : 0);
    let pelvisZ = 0.04 + 0.105 * crouch + (eq === 'sled' ? 0.06 : 0);
    let torsoAngle =
      0.14 + 0.16 * crouch + 0.4 * tuck + 0.17 * brake + 0.11 * speedNorm * (1 - air) + 0.16 * air + 0.22 * fall;
    if (eq === 'sled' && state.status !== 'crashed') {
      torsoAngle = 0.06 + 0.1 * brake + 0.14 * air + 0.08 * speedNorm * (1 - air);
    } else if (eq === 'snowboard' && state.status !== 'crashed') {
      torsoAngle += 0.05 + 0.06 * Math.abs(this.visSteer);
    }

    // ── Postures des disciplines spéciales (Lot 3) ───────────────────────────
    type LimbTarget = (side: -1 | 1, base: THREE.Vector3) => THREE.Vector3;
    let leanPitchTarget = 0.015 * fall;
    let headPitchExtra = 0;
    let headYawExtra = 0;
    let ankleTarget: LimbTarget | null = null;
    let handTarget: LimbTarget | null = null;
    let kneeHintOverride: ((side: -1 | 1) => THREE.Vector3) | null = null;
    let elbowHintOverride: ((side: -1 | 1) => THREE.Vector3) | null = null;
    const activeStatus = state.status !== 'crashed';
    const sportActive = state.status !== 'ready' && state.status !== 'crashed';

    if (mode === 'wingsuit' && sportActive) {
      pelvisX = 0;
      pelvisY = 0.62;
      pelvisZ = -0.06;
      torsoAngle = 0.04;
      leanPitchTarget = 1.32;
      headPitchExtra = -0.62;
      ankleTarget = (side, hip) => hip.clone().add(new THREE.Vector3(side * 0.17, -0.88, 0.02));
      kneeHintOverride = () => new THREE.Vector3(0, 0.15, 1);
      handTarget = (side, shoulder) => shoulder.clone().add(new THREE.Vector3(side * 0.5, 0.1 - Math.abs(this.visSteer) * 0.05, 0.08));
      elbowHintOverride = (side) => new THREE.Vector3(side * 0.25, 0.8, -0.5);
    } else if (mode === 'paraglider' && sportActive) {
      pelvisX = this.visSteer * 0.06;
      pelvisY = 1.02;
      pelvisZ = 0.04;
      torsoAngle = 0.08 + 0.1 * brake;
      leanPitchTarget = -0.12 + 0.06 * brake;
      headPitchExtra = -0.18;
      ankleTarget = (side, hip) => hip.clone().add(new THREE.Vector3(side * 0.15, -0.72, 0.27));
      kneeHintOverride = (side) => new THREE.Vector3(side * 0.35, 0.25, 1);
      handTarget = (side, shoulder) => shoulder.clone().add(new THREE.Vector3(side * 0.33, 0.4 + 0.03 * brake, 0.12));
      elbowHintOverride = (side) => new THREE.Vector3(side * 0.9, 0.05, -0.2);
    } else if (mode === 'snowmobile' && activeStatus) {
      pelvisX = this.visSteer * 0.035;
      pelvisY = 1.0;
      pelvisZ = -0.2;
      torsoAngle = 0.3 + 0.08 * brake;
      leanPitchTarget = 0;
      headYawExtra = this.visSteer * 0.24;
      ankleTarget = (side, hip) => hip.clone().add(new THREE.Vector3(side * 0.25, -0.47, 0.44));
      kneeHintOverride = (side) => new THREE.Vector3(side * 0.55, 0.2, 1);
      handTarget = (side, shoulder) => shoulder.clone().add(new THREE.Vector3(side * 0.26, -0.3, 0.42));
      elbowHintOverride = (side) => new THREE.Vector3(side * 0.65, -0.3, -0.5);
    } else if (mode === 'mountainbike' && activeStatus) {
      pelvisX = this.visSteer * 0.025;
      pelvisY = 1.16;
      pelvisZ = -0.24;
      torsoAngle = 0.64 + 0.08 * brake;
      leanPitchTarget = 0;
      headPitchExtra = -0.22;
      ankleTarget = (side, hip) => hip.clone().add(new THREE.Vector3(side * 0.12, -0.72 + side * 0.06, 0.08 + side * 0.08));
      kneeHintOverride = (side) => new THREE.Vector3(side * 0.25, 0.15, 1);
      handTarget = (side, shoulder) => shoulder.clone().add(new THREE.Vector3(side * 0.27, -0.32, 0.36));
      elbowHintOverride = (side) => new THREE.Vector3(side * 0.6, -0.15, -0.45);
    } else if (mode === 'iceskate' && activeStatus) {
      if (state.status !== 'ready') this.skatePhase += safeDt * (2.6 + speedNorm * 5.6);
      const strokeCycle = Math.sin(this.skatePhase);
      const pushOf = (side: -1 | 1): number => (state.status === 'ready' ? 0 : Math.max(0, side === -1 ? strokeCycle : -strokeCycle));
      const stride = state.status === 'ready' ? 0 : 1;
      pelvisY = 0.8 - 0.09 * speedNorm + Math.abs(strokeCycle) * 0.02;
      pelvisZ = 0.1 + 0.08 * speedNorm;
      pelvisX = this.visSteer * 0.08;
      torsoAngle = 0.4 + 0.12 * speedNorm + 0.08 * brake;
      leanPitchTarget = 0.16 * speedNorm + 0.04;
      ankleTarget = (side) => {
        const push = pushOf(side);
        return new THREE.Vector3(
          side * (0.17 + Math.abs(this.visSteer) * 0.03 + push * 0.22),
          0.34 - push * 0.03,
          -0.06 + side * this.visSteer * 0.05 + strokeCycle * 0.2 * stride - side * push * 0.2 * stride,
        );
      };
      kneeHintOverride = (side) => new THREE.Vector3(side * 0.5, 0.18, 1);
      handTarget = (side, shoulder) => shoulder.clone().add(new THREE.Vector3(side * (0.26 + 0.1 * brake + pushOf(side) * 0.2 * stride), -0.3 + 0.12 * brake + pushOf(side) * 0.08, 0.26 + side * this.visSteer * 0.06 - side * strokeCycle * 0.26 * stride));
      elbowHintOverride = (side) => new THREE.Vector3(side * 0.7, -0.25, -0.35);
    } else if (mode === 'alpinism' && activeStatus) {
      const climbing = state.status !== 'ready';
      if (climbing) this.climbPhase += safeDt * 3.1;
      const cycle = climbing ? Math.sin(this.climbPhase) : 0;
      const raise = (side: -1 | 1): number => Math.max(0, side === -1 ? cycle : -cycle);
      pelvisX = climbing ? Math.sin(this.climbPhase * 0.5) * 0.07 : 0;
      pelvisY = 0.95;
      pelvisZ = 0.1;
      torsoAngle = 0.12;
      leanPitchTarget = 0;
      headPitchExtra = -0.28;
      ankleTarget = (side, hip) => hip.clone().add(new THREE.Vector3(side * 0.15, -0.6 + raise(side) * 0.16, 0.34));
      kneeHintOverride = (side) => new THREE.Vector3(side * 0.42, 0.25, 1);
      handTarget = (side, shoulder) => shoulder.clone().add(new THREE.Vector3(side * 0.2, 0.14 + raise(side) * (climbing ? 0.34 : 0.1), 0.3));
      elbowHintOverride = (side) => new THREE.Vector3(side * 0.65, -0.25, -0.2);
    }

    // ── Racine & inclinaison ─────────────────────────────────────────────────
    this.root.position.set(state.x, state.y + 0.018, state.z);
    this.root.rotation.y = state.yaw;
    this.lean.rotation.z = rollTotal;
    this.lean.rotation.x = damp(this.lean.rotation.x, leanPitchTarget, 8.5, safeDt);
    // Snowboard : corps de profil, planche alignée avec la trajectoire.
    this.lean.rotation.y = damp(this.lean.rotation.y, eq === 'snowboard' && activeStatus && mode === null ? -0.55 : 0, 9, safeDt);
    this.boardGroup.rotation.y = 0.55;

    const pelvis = new THREE.Vector3(pelvisX, pelvisY, pelvisZ);
    this.pelvisMesh.position.copy(pelvis);
    this.pelvisMesh.rotation.x = torsoAngle * 0.42;
    this.torso.position.copy(pelvis);
    this.torso.rotation.x = torsoAngle;
    this.head.rotation.x = -torsoAngle * 0.62 - 0.03 - 0.12 * air + 0.18 * fall + headPitchExtra;
    this.head.rotation.y = this.visSteer * 0.3 * (1 - air) + headYawExtra;
    this.head.rotation.z = this.visSteer * 0.08 * (1 - air);

    const spineDir = new THREE.Vector3(0, Math.cos(torsoAngle), Math.sin(torsoAngle));
    const shoulderBase = pelvis.clone().addScaledVector(spineDir, 0.455);
    const hipLocals: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
    const ankleLocals: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
    const shoulderLocals: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
    const handLocals: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];

    // ── Jambes (IK 2 os) ─────────────────────────────────────────────────────
    const kneeHint = new THREE.Vector3(0.12, 0.16, 1).lerp(new THREE.Vector3(0.75 * Math.sign(this.visSteer || 1), 0.55, 0.15), fall * 0.55);
    const ankleY = eq === 'sled' ? 0.46 : eq === 'snowboard' ? 0.36 : 0.4;
    for (const side of [-1, 1] as const) {
      const hip = new THREE.Vector3(pelvis.x + side * 0.112, pelvis.y - 0.015, pelvis.z);
      const ankle = ankleTarget
        ? ankleTarget(side, hip)
        : eq === 'sled'
          ? new THREE.Vector3(side * 0.13, ankleY, 0.48 + air * 0.08)
          : eq === 'snowboard'
            ? new THREE.Vector3(side * 0.14, ankleY, side * 0.23)
            : new THREE.Vector3(side * (stanceX + 0.005), ankleY, -0.02 + brake * side * side * 0.025);
      const hint = kneeHint.clone();
      if (kneeHintOverride) hint.copy(kneeHintOverride(side));
      else hint.x = Math.abs(hint.x) * side + side * 0.06;
      const knee = new THREE.Vector3();
      const end = new THREE.Vector3();
      solveTwoBone(hip, ankle, 0.45, 0.45, hint, knee, end);
      const thigh = side < 0 ? this.thighL : this.thighR;
      const shin = side < 0 ? this.shinL : this.shinR;
      const kneeMesh = side < 0 ? this.kneeL : this.kneeR;
      placeBetween(thigh, hip, knee);
      placeBetween(shin, knee, end);
      kneeMesh.position.copy(knee);
      const li = side < 0 ? 0 : 1;
      hipLocals[li].copy(hip);
      ankleLocals[li].copy(end);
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

      const hand = handTarget ? handTarget(side, shoulder) : shoulder.clone().add(off);
      const reach = hand.clone().sub(shoulder);
      const maxReach = 0.555;
      if (reach.length() > maxReach) hand.copy(shoulder).addScaledVector(reach.normalize(), maxReach);

      const elbowHint = elbowHintOverride
        ? elbowHintOverride(side)
        : new THREE.Vector3(side * 0.58 + fall * fallSign * 0.2, -0.48 + fall * 0.55, -0.42 + air * 0.25);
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
      const ai = side < 0 ? 0 : 1;
      shoulderLocals[ai].copy(shoulder);
      handLocals[ai].copy(end);
    }

    // ── Membranes de wingsuit & voile de parapente ───────────────────────────
    const showMembrane = this.wingsuitGroup.visible && mode === 'wingsuit' && sportActive;
    this.updateMembrane(this.membraneL, showMembrane, shoulderLocals[0], handLocals[0], hipLocals[0], ankleLocals[0]);
    this.updateMembrane(this.membraneR, showMembrane, shoulderLocals[1], handLocals[1], hipLocals[1], ankleLocals[1]);

    if (this.paragliderGroup.visible && sportActive) {
      const t = performance.now() * 0.001;
      this.canopy.rotation.z = damp(this.canopy.rotation.z, this.visSteer * 0.13 + Math.sin(t * 1.3) * 0.012, 3.5, safeDt);
      this.canopy.rotation.x = damp(this.canopy.rotation.x, this.brakeVis * 0.12 - 0.03, 3.5, safeDt);
      this.canopy.position.y = Math.sin(t * 1.6) * 0.055;
    }
  }

  /** Met à jour le quadrilatère de membrane (épaule → main → cheville → hanche). */
  private updateMembrane(mesh: THREE.Mesh, visible: boolean, shoulder: THREE.Vector3, hand: THREE.Vector3, hip: THREE.Vector3, ankle: THREE.Vector3): void {
    mesh.visible = visible;
    if (!visible) return;
    const attr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const pts = [shoulder, hand, ankle, hip];
    for (let i = 0; i < 4; i++) {
      attr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z - 0.06);
    }
    attr.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  }
}
