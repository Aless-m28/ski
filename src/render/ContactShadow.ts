import * as THREE from 'three';
import type { TerrainLike, Vec3 } from '../physics/Terrain';
import type { RigState } from '../disciplines/types';
import { clamp } from '../world/Random';

const UP = new THREE.Vector3(0, 1, 0);
const nrm: Vec3 = { x: 0, y: 1, z: 0 };
const tmpQ = new THREE.Quaternion();

/**
 * Ombre de contact sous le joueur : disque sombre doux, oriente sur la normale
 * du terrain et pose juste au-dessus de la neige. S'estompe quand le joueur
 * s'eleve (saut, vol).
 */
export class ContactShadow {
  private readonly mesh: THREE.Mesh;
  private readonly mat: THREE.MeshBasicMaterial;
  private ready = false;

  constructor(scene: THREE.Scene, private readonly terrain: TerrainLike) {
    this.mat = new THREE.MeshBasicMaterial({
      color: 0x050a14,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(0.75, 20), this.mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = true;
    // 4096 m : assez grand pour ne jamais disparaitre au frustum culling.
    this.mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    scene.add(this.mesh);
  }

  update(v: RigState, _dt: number): void {
    void _dt;
    const n = this.terrain.normalAt(v.pos.x, v.pos.z, nrm);
    const h = this.terrain.heightAt(v.pos.x, v.pos.z);
    const agl = Math.max(0, v.pos.y - h);
    const f = 1 - clamp(agl / 8, 0, 1);
    this.mat.opacity = 0.34 * f;
    this.mesh.visible = f > 0.02 && v.mode !== 'flying';
    if (!this.mesh.visible) return;
    this.mesh.position.set(v.pos.x + n.x * 0.07, h + 0.07, v.pos.z + n.z * 0.07);
    tmpQ.setFromUnitVectors(UP, n);
    this.mesh.quaternion.copy(tmpQ);
    const s = 0.85 + 0.5 * clamp(agl / 6, 0, 1);
    this.mesh.scale.set(s, s * 1.35, 1);
    this.ready = true;
  }

  get visible(): boolean {
    return this.ready && this.mesh.visible;
  }
}
