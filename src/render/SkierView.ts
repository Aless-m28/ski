import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SkiState } from '../physics/SkiPhysics';
import type { TerrainLike } from '../physics/Terrain';
import { damp } from '../world/Random';

const V_UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpD = new THREE.Vector3();
const tmpX = new THREE.Vector3();
const tmpY = new THREE.Vector3();
const tmpZ = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();

function limb(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material, radial = 6): THREE.Mesh {
  const len = a.distanceTo(b);
  const geo = new THREE.CylinderGeometry(radius, radius * 0.9, len, radial);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  tmpD.copy(b).sub(a).normalize();
  mesh.quaternion.setFromUnitVectors(V_UP, tmpD);
  mesh.castShadow = true;
  return mesh;
}

function buildSkiGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, color: readonly [number, number, number], x: number, y: number, z: number): void => {
    geo.translate(x, y, z);
    const count = geo.attributes.position.count;
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      col[i * 3] = color[0];
      col[i * 3 + 1] = color[1];
      col[i * 3 + 2] = color[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(geo);
  };
  add(new THREE.BoxGeometry(0.105, 0.03, 1.72), [1.0, 0.6, 0.08], 0, 0, -0.02);
  const tip = new THREE.BoxGeometry(0.105, 0.028, 0.3);
  tip.rotateX(-0.42);
  add(tip, [1.0, 0.6, 0.08], 0, 0.062, 0.93);
  add(new THREE.BoxGeometry(0.095, 0.075, 0.34), [0.07, 0.07, 0.09], 0, 0.05, -0.05);
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Fusion de la geometrie de ski impossible');
  return merged;
}

/**
 * Skieur 3D stylise construit avec des primitives.
 * - Le corps (rig) est enfant de `root` (position + cap du skieur) et s'incline selon la carre.
 * - Les deux skis sont des objets independants, poses sur le terrain : chacun suit la
 *   pente (tangage avant/arriere), la normale du sol et s'incline selon la carre.
 */
export class SkierView {
  readonly root = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly skiL: THREE.Mesh;
  private readonly skiR: THREE.Mesh;
  private brakeVis = 0;
  private tuckVis = 0;
  private firstPerson = false;

  constructor(
    scene: THREE.Scene,
    private readonly terrain: TerrainLike,
  ) {
    this.root.name = 'skier';
    this.rig.name = 'skierRig';
    this.root.add(this.rig);
    scene.add(this.root);

    const jacket = new THREE.MeshStandardMaterial({ color: 0xe0452c, roughness: 0.75 });
    const jacketDark = new THREE.MeshStandardMaterial({ color: 0xb5301d, roughness: 0.8 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x1c2a44, roughness: 0.85 });
    const boots = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.7 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xecbf9c, roughness: 0.8 });
    const helmet = new THREE.MeshStandardMaterial({ color: 0xf3f4f6, roughness: 0.45 });
    const lens = new THREE.MeshStandardMaterial({ color: 0xffa41c, roughness: 0.2, metalness: 0.4, emissive: 0x5a2c00 });
    const pack = new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.85 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x15181f, roughness: 0.8 });
    const pole = new THREE.MeshStandardMaterial({ color: 0xcfd6e0, roughness: 0.4, metalness: 0.6 });

    const add = (parent: THREE.Object3D, mesh: THREE.Mesh): THREE.Mesh => {
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Jambes + chaussures.
    this.legL.position.x = 0.135;
    this.legR.position.x = -0.135;
    this.rig.add(this.legL, this.legR);
    for (const leg of [this.legL, this.legR]) {
      add(leg, limb(new THREE.Vector3(0, 0.16, 0.0), new THREE.Vector3(0, 0.9, 0.01), 0.088, pants, 7));
      const boot = add(leg, new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.2, 0.34), boots));
      boot.position.set(0, 0.11, 0.05);
    }

    // Bassin + torse + sac a dos.
    const hips = add(this.rig, new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.3), pants));
    hips.position.set(0, 0.94, 0);
    const torso = add(this.rig, new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.58, 0.3), jacket));
    torso.position.set(0, 1.28, 0);
    const chestStripe = add(this.rig, new THREE.Mesh(new THREE.BoxGeometry(0.445, 0.1, 0.305), jacketDark));
    chestStripe.position.set(0, 1.34, 0);
    const backpack = add(this.rig, new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.16), pack));
    backpack.position.set(0, 1.3, -0.22);
    const collar = add(this.rig, limb(new THREE.Vector3(0, 1.53, 0), new THREE.Vector3(0, 1.63, 0.01), 0.075, jacketDark, 7));

    // Tete : visage, casque, masque.
    const head = new THREE.Group();
    head.position.set(0, 1.7, 0.02);
    this.rig.add(head);
    add(head, new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 10), skin));
    const helmetMesh = add(head, new THREE.Mesh(new THREE.SphereGeometry(0.152, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), helmet));
    helmetMesh.position.set(0, 0.035, -0.01);
    const goggles = add(head, new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.085, 0.08), lens));
    goggles.position.set(0, 0.02, 0.115);
    const strap = add(head, new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.055, 0.29), boots));
    strap.position.set(0, 0.025, 0.0);
    void collar;

    // Bras + batons.
    this.armL.position.set(0.27, 1.46, 0);
    this.armR.position.set(-0.27, 1.46, 0);
    this.rig.add(this.armL, this.armR);
    for (const [arm, side] of [
      [this.armL, 1],
      [this.armR, -1],
    ] as [THREE.Group, number][]) {
      const hand = new THREE.Vector3(side * 0.1, -0.42, 0.16);
      const shoulder = new THREE.Vector3(0, 0, 0);
      add(arm, limb(shoulder, hand, 0.062, jacket, 6));
      const g = add(arm, new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), glove));
      g.position.copy(hand);
      // Baton : de la main vers l'arriere et le bas.
      const tip = new THREE.Vector3(side * 0.14, -1.08, -0.42);
      add(arm, limb(hand, tip, 0.014, pole, 5));
      const basket = add(arm, new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.012, 8), boots));
      basket.position.copy(tip).lerp(hand, 0.16);
    }

    // Skis (objets independants, poses dans le monde).
    const skiMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 });
    this.skiL = new THREE.Mesh(buildSkiGeometry(), skiMat);
    this.skiR = new THREE.Mesh(buildSkiGeometry(), skiMat);
    this.skiL.castShadow = true;
    this.skiR.castShadow = true;
    this.skiL.frustumCulled = false;
    this.skiR.frustumCulled = false;
    scene.add(this.skiL, this.skiR);
  }

  /** En 1re personne, le corps est masque mais les skis restent visibles. */
  setFirstPerson(fp: boolean): void {
    this.firstPerson = fp;
  }

  update(s: SkiState, dt: number, brake: boolean, tuck: boolean): void {
    this.root.position.set(s.pos.x, s.pos.y, s.pos.z);
    this.root.rotation.y = s.yaw;
    this.rig.visible = !this.firstPerson;
    this.skiL.visible = true;
    this.skiR.visible = true;

    this.brakeVis = damp(this.brakeVis, brake && s.mode === 'ski' ? 1 : 0, 9, dt);
    this.tuckVis = damp(this.tuckVis, tuck && s.mode === 'ski' ? 1 : 0, 9, dt);

    // Posture du corps : inclinaison (carre), position groupee, chute.
    this.rig.rotation.z = -s.lean;
    this.rig.rotation.x = s.mode === 'air' ? s.pitch * 0.45 : s.mode === 'crashed' ? 0.1 : 0.24 * this.tuckVis;
    this.rig.position.y = s.mode === 'crashed' ? 0.1 : 0;
    this.rig.scale.y = 1 - 0.2 * this.tuckVis - (s.mode === 'air' ? 0.12 : 0);
    this.legL.rotation.z = 0.17 * this.brakeVis;
    this.legR.rotation.z = -0.17 * this.brakeVis;
    // En position groupee les bras se resserrent ; en chasse-neige ils s'ouvrent.
    this.armL.rotation.set(0.25 * this.tuckVis, 0, 0.22 * this.brakeVis);
    this.armR.rotation.set(0.25 * this.tuckVis, 0, -0.22 * this.brakeVis);

    const yaw = s.yaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // droite = (-fz, 0, fx)
    const rx = -fz;
    const rz = fx;
    const wedge = this.brakeVis * 0.34;

    this.placeSki(this.skiL, s, 1, rx, rz, wedge);
    this.placeSki(this.skiR, s, -1, rx, rz, wedge);
  }

  private placeSki(ski: THREE.Mesh, s: SkiState, side: number, rx: number, rz: number, wedge: number): void {
    const off = side * 0.135;
    const skiYaw = s.yaw + (side === 1 ? -wedge : wedge);
    const sx = Math.sin(skiYaw);
    const sz = Math.cos(skiYaw);
    const cx = s.pos.x + rx * off;
    const cz = s.pos.z + rz * off;
    let px: number;
    let py: number;
    let pz: number;
    let roll: number;

    if (s.mode === 'air') {
      const p = s.pitch * 0.8;
      const cp = Math.cos(p);
      tmpZ.set(sx * cp, Math.sin(p), sz * cp).normalize();
      tmpY.set(0, 1, 0);
      // orthogonalise
      tmpX.crossVectors(tmpY, tmpZ).normalize();
      tmpY.crossVectors(tmpZ, tmpX).normalize();
      px = cx;
      py = s.pos.y + 0.02;
      pz = cz;
      roll = s.edge * 0.35 + side * 0.04;
    } else {
      const half = 0.72;
      const hF = this.terrain.heightAt(cx + sx * half, cz + sz * half);
      const hB = this.terrain.heightAt(cx - sx * half, cz - sz * half);
      const hC = this.terrain.heightAt(cx, cz);
      tmpZ.set(sx * 2 * half, hF - hB, sz * 2 * half).normalize();
      const n = this.terrain.normalAt(cx, cz, tmpA);
      tmpY.set(n.x, n.y, n.z);
      tmpX.crossVectors(tmpY, tmpZ);
      if (tmpX.lengthSq() < 1e-6) tmpX.set(rx, 0, rz);
      tmpX.normalize();
      tmpY.crossVectors(tmpZ, tmpX).normalize();
      px = cx;
      py = hC + 0.025;
      pz = cz;
      roll = s.edge * 0.4 + (s.mode === 'crashed' ? 0.5 * side : 0);
    }

    tmpM.makeBasis(tmpX, tmpY, tmpZ);
    tmpQ.setFromRotationMatrix(tmpM);
    tmpQ2.setFromAxisAngle(tmpZ, roll);
    tmpQ.multiply(tmpQ2);
    ski.position.set(px, py, pz);
    ski.quaternion.copy(tmpQ);
  }
}
