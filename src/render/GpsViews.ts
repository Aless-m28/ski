import * as THREE from 'three';
import type { TerrainLike } from '../physics/Terrain';

/**
 * Reperes 3D du GPS :
 * - balise de destination (anneau au sol, faisceau vertical, pointe) ;
 * - chevrons au sol devant le joueur, orientes vers la destination.
 */
export class GpsViews {
  readonly group = new THREE.Group();
  private readonly beacon = new THREE.Group();
  private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly chevrons = new THREE.Group();
  private readonly chevMat: THREE.MeshBasicMaterial;
  /** Position de la destination, ou null si aucun guidage. */
  target: { x: number; z: number } | null = null;

  constructor(scene: THREE.Scene) {
    this.group.name = 'gps-views';
    scene.add(this.group);

    this.beamMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.42, depthWrite: false });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 46, 8, 1, true), this.beamMat);
    beam.position.y = 23;
    beam.renderOrder = 3;
    this.beacon.add(beam);

    this.ringMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.3, 40), this.ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.3;
    ring.renderOrder = 3;
    this.beacon.add(ring);

    const tipMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff });
    const tip = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.4, 12), tipMat);
    tip.rotation.x = Math.PI;
    tip.position.y = 11;
    this.beacon.add(tip);

    this.beacon.visible = false;
    this.group.add(this.beacon);

    // Chevrons au sol : triangle plat pointant vers +z local.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1.15, 0, 0, 1.15, 0, 0, 0, 0, 2.3], 3));
    geo.computeVertexNormals();
    this.chevMat = new THREE.MeshBasicMaterial({ color: 0xffc23a, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(geo, this.chevMat);
      m.renderOrder = 3;
      m.scale.setScalar(i === 0 ? 1 : 0.72);
      m.userData.ahead = i === 0 ? 4.2 : 2.1;
      m.visible = false;
      this.chevrons.add(m);
    }
    this.chevrons.visible = false;
    this.group.add(this.chevrons);
  }

  /** Definit la destination a baliser (ou null pour tout masquer). */
  setTarget(target: { x: number; z: number } | null): void {
    this.target = target;
    this.beacon.visible = target !== null;
    this.chevrons.visible = target !== null;
  }

  /**
   * Place la balise sur le terrain et les chevrons devant le joueur.
   * A appeler chaque image en jeu.
   */
  update(px: number, pz: number, yaw: number, terrain: TerrainLike, time: number): void {
    const t = this.target;
    if (!t) return;
    const ty = terrain.heightAt(t.x, t.z);
    this.beacon.position.set(t.x, ty, t.z);
    const pulse = 0.42 + Math.sin(time * 3.2) * 0.14;
    this.beamMat.opacity = pulse;
    this.ringMat.opacity = 0.65 + Math.sin(time * 3.2) * 0.25;

    const dx = t.x - px;
    const dz = t.z - pz;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.5) {
      this.chevrons.visible = false;
      return;
    }
    this.chevrons.visible = true;
    const ux = dx / dist;
    const uz = dz / dist;
    // Oriente les chevrons vers la destination (yaw local : avant = +z).
    const targetYaw = Math.atan2(ux, uz);
    this.chevrons.rotation.y = targetYaw;
    void yaw;
    for (const child of this.chevrons.children) {
      const m = child as THREE.Mesh;
      const ahead = Math.min(dist - 0.5, Number(m.userData.ahead ?? 3));
      const cx = px + ux * ahead;
      const cz = pz + uz * ahead;
      m.position.set(cx, terrain.heightAt(cx, cz) + 0.35, cz);
    }
    this.chevMat.opacity = 0.75 + Math.sin(time * 5) * 0.15;
  }
}
