import * as THREE from 'three';
import type { RigState, DisciplineId } from '../disciplines/types';
import type { TerrainLike } from '../physics/Terrain';
import type { EquipmentStore } from '../equipment/Equipment';
import type { LookStyle } from '../character/Look';
import { PlayerView } from '../render/PlayerView';

const W = 360;
const H = 420;

/** Sol plat pour l'apercu (aucun relief, aucune collision). */
const FLAT: TerrainLike = {
  heightAt: () => 0,
  normalAt: (_x, _z, out) => {
    if (out) {
      out.x = 0;
      out.y = 1;
      out.z = 0;
      return out;
    }
    return { x: 0, y: 1, z: 0 };
  },
};

/**
 * Apercu 3D du personnage dans le menu (onglet Tenues) : petite scene dediee
 * avec le meme modele que dans le jeu (equipement + apparence), qui tourne.
 */
export class LookPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly player: PlayerView;
  private readonly view: RigState;
  private disc: DisciplineId = 'ski';
  private ready = false;

  constructor(canvas: HTMLCanvasElement, view: RigState, private readonly equip: EquipmentStore) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(W, H, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color(0x16233a);
    this.camera = new THREE.PerspectiveCamera(36, W / H, 0.1, 60);
    this.camera.position.set(0.2, 1.12, 3.7);
    this.camera.lookAt(0, 0.88, 0);

    const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x2b3a55, 1.1);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(2.5, 4, 3.2);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fb6ff, 1.1);
    rim.position.set(-2.5, 2.2, -3);
    this.scene.add(rim);

    // Sol discret (disque clair) pour ancrer le personnage.
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(1.25, 36),
      new THREE.MeshStandardMaterial({ color: 0x2a3c57, roughness: 0.95 }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.005;
    this.scene.add(disc);

    this.view = { ...view, pos: { x: 0, y: 0, z: 0 }, yaw: 0, speed: 0, mode: 'ground', grounded: true, lean: 0, edge: 0, slip: 0, carve: 0, pitch: 0 };
    this.player = new PlayerView(this.scene, FLAT);
    this.applyEquipment();
    this.ready = true;
  }

  private applyEquipment(): void {
    for (const d of ['ski', 'snowboard'] as const) {
      this.player.setPalette(d, this.equip.equippedItem(d).palette);
    }
  }

  setEquipment(_store: EquipmentStore): void {
    this.applyEquipment();
  }

  setDiscipline(d: DisciplineId): void {
    this.disc = d;
    this.player.setTransition(null, null, 0);
    this.player.update(d, this.view, 0);
  }

  setLook(style: LookStyle): void {
    this.player.setLook(style);
  }

  /** Avance la rotation et redessine l'apercu. */
  render(dt: number): void {
    if (!this.ready) return;
    this.view.yaw += Math.min(0.05, Math.max(0, dt)) * 0.6;
    this.player.update(this.disc, this.view, Math.min(0.05, Math.max(0, dt)));
    this.renderer.render(this.scene, this.camera);
  }
}
