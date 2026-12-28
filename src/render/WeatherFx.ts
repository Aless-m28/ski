import * as THREE from 'three';
import { dayFactor, type WeatherSnapshot } from '../core/Weather';
import type { Vec3Out } from '../core/Weather';

/**
 * Effets visibles de la meteo : flocons de neige pousses par le vent autour de
 * la camera (systeme recycle, aucune allocation par image) et phare du joueur
 * optionnel la nuit. La neige soufflee suit le vent (rafales + direction).
 */
export class WeatherFx {
  readonly flakes: THREE.Points;
  readonly lamp: THREE.SpotLight;
  private readonly max = 1400;
  private readonly pos: Float32Array;
  private readonly fall: Float32Array;
  private readonly sway: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.PointsMaterial;
  private readonly lampTarget: THREE.Object3D;
  private readonly tmpDir = new THREE.Vector3();
  private ready = false;
  private static readonly BOX = 58;
  private static readonly H = 34;

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(this.max * 3);
    this.fall = new Float32Array(this.max);
    this.sway = new Float32Array(this.max);
    for (let i = 0; i < this.max; i++) {
      this.pos[i * 3] = (Math.random() - 0.5) * WeatherFx.BOX;
      this.pos[i * 3 + 1] = Math.random() * WeatherFx.H;
      this.pos[i * 3 + 2] = (Math.random() - 0.5) * WeatherFx.BOX;
      this.fall[i] = 1.4 + Math.random() * 2.2;
      this.sway[i] = Math.random() * Math.PI * 2;
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.11,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      fog: true,
    });
    this.flakes = new THREE.Points(this.geo, this.mat);
    this.flakes.frustumCulled = false;
    this.flakes.renderOrder = 6;
    this.flakes.visible = false;
    scene.add(this.flakes);

    // Phare du joueur : cone chaud devant la camera, allume la nuit si actif.
    this.lamp = new THREE.SpotLight(0xfff1cf, 0, 70, 0.52, 0.65, 1.3);
    this.lamp.castShadow = false;
    this.lampTarget = new THREE.Object3D();
    this.lamp.target = this.lampTarget;
    this.lamp.visible = false;
    scene.add(this.lamp);
    scene.add(this.lampTarget);
  }

  update(dt: number, cs: WeatherSnapshot, camera: THREE.Camera, focus: Vec3Out, lampOn: boolean): void {
    const step = Math.min(dt, 0.1);
    const cam = camera.position;
    const box = WeatherFx.BOX;
    const H = WeatherFx.H;

    // --- Flocons ---
    const show = cs.snow > 0.02;
    this.flakes.visible = show;
    if (show) {
      const wx = cs.windX * 0.85;
      const wz = cs.windZ * 0.85;
      const count = Math.max(60, Math.floor(this.max * (0.2 + 0.8 * cs.snow)));
      this.geo.setDrawRange(0, count);
      const p = this.pos;
      for (let i = 0; i < count; i++) {
        const o = i * 3;
        const sw = Math.sin(this.sway[i] + performance.now() * 0.0011) * 0.7;
        p[o] += (wx + sw) * step;
        p[o + 2] += (wz + Math.cos(this.sway[i]) * 0.5) * step;
        p[o + 1] -= this.fall[i] * (0.55 + 0.75 * cs.snow) * step;
        // Recyclage dans un volume autour de la camera (aucune apparition brutale).
        let dx = p[o] - cam.x;
        if (dx > box / 2) p[o] -= box;
        else if (dx < -box / 2) p[o] += box;
        let dz = p[o + 2] - cam.z;
        if (dz > box / 2) p[o + 2] -= box;
        else if (dz < -box / 2) p[o + 2] += box;
        let dy = p[o + 1] - cam.y;
        if (dy < -H * 0.42) p[o + 1] += H;
        else if (dy > H * 0.58) p[o + 1] -= H;
      }
      (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      this.mat.opacity = Math.min(0.95, 0.3 + 0.7 * cs.snow);
      this.mat.size = 0.08 + 0.07 * cs.snow;
      if (!this.ready) {
        // Premier affichage : recentre le volume sur la camera.
        for (let i = 0; i < count; i++) {
          this.pos[i * 3] += cam.x;
          this.pos[i * 3 + 1] += cam.y;
          this.pos[i * 3 + 2] += cam.z;
        }
        (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        this.ready = true;
      }
    }

    // --- Phare ---
    const on = lampOn && 1 - dayFactor(cs.hour) > 0.35;
    this.lamp.visible = on;
    if (on) {
      camera.getWorldDirection(this.tmpDir);
      this.lampTarget.position.set(cam.x + this.tmpDir.x * 26, cam.y + this.tmpDir.y * 26 - 2.2, cam.z + this.tmpDir.z * 26);
      this.lamp.position.set(focus.x, focus.y + 1.9, focus.z);
      this.lampTarget.updateMatrixWorld();
      this.lamp.intensity = 55;
    }
  }
}
