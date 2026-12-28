import * as THREE from 'three';
import type { RigState } from '../disciplines/types';
import type { TerrainLike } from '../physics/Terrain';

/**
 * Poussiere de neige projetee par les carres (derapage, chasse-neige, saut).
 * Systeme de particules simple en Points, recycle sans allocation.
 */
export class SnowSpray {
  readonly points: THREE.Points;
  private readonly max = 560;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly alpha: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.PointsMaterial;
  private cursor = 0;
  private carry = 0;

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(this.max * 3);
    this.vel = new Float32Array(this.max * 3);
    this.life = new Float32Array(this.max);
    this.maxLife = new Float32Array(this.max);
    this.alpha = new Float32Array(this.max);
    for (let i = 0; i < this.max; i++) this.pos[i * 3 + 1] = -9999;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);

    this.mat = new THREE.PointsMaterial({
      color: 0xf6f9ff,
      size: 0.26,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      fog: true,
    });
    // Alpha par particule (fondu en fin de vie).
    this.mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('uniform float size;', 'uniform float size;\nattribute float aAlpha;\nvarying float vAlpha;')
        .replace('gl_PointSize = size;', 'gl_PointSize = size * (0.5 + aAlpha); vAlpha = aAlpha;');
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'varying float vAlpha;\nvoid main() {')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse, opacity * vAlpha );');
    };

    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.alpha[i] = 1;
  }

  update(s: RigState, brake: boolean, dt: number, terrain: TerrainLike): void {
    // Emission selon l'activite du skieur.
    if (s.mode === 'ground' && s.speed > 2) {
      const slip = Math.abs(s.slip);
      let rate = 0;
      if (slip > 1.2) rate += slip * 10;
      if (brake && s.speed > 3) rate += 26;
      if (s.edge > 0.45 && s.speed > 8) rate += 10;
      // Poudreuse : gerbes declenchees par les skis en virage (carres qui poussent la neige).
      if (s.snow === 'powder' && s.carve > 0.2 && s.speed > 4) rate += 20 + s.carve * 44;
      this.carry += rate * dt;
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      const rx = -fz;
      const rz = fx;
      while (this.carry >= 1) {
        this.carry -= 1;
        const side = Math.random() > 0.5 ? 1 : -1;
        const lateral = s.slip >= 0 ? 1 : -1;
        const back = 0.35 + Math.random() * 0.5;
        const px = s.pos.x - fx * 0.4 + rx * side * 0.16;
        const pz = s.pos.z - fz * 0.4 + rz * side * 0.16;
        const py = terrain.heightAt(px, pz) + 0.08;
        const out = 1.4 + Math.random() * 2.6 + Math.min(4.5, slip * 0.45);
        this.spawn(
          px,
          py,
          pz,
          rx * lateral * out * (0.5 + Math.random() * 0.5) + fx * s.speed * back * 0.35,
          1.3 + Math.random() * 2.3,
          rz * lateral * out * (0.5 + Math.random() * 0.5) + fz * s.speed * back * 0.35,
          0.45 + Math.random() * 0.45,
        );
      }
    } else if (s.mode === 'crashed' && s.crashTimer < 0.45 && s.speed > 1.5) {
      this.carry += 60 * dt;
      const h = terrain.heightAt(s.pos.x, s.pos.z);
      while (this.carry >= 1) {
        this.carry -= 1;
        this.spawn(
          s.pos.x + (Math.random() - 0.5) * 0.8,
          h + 0.1,
          s.pos.z + (Math.random() - 0.5) * 0.8,
          (Math.random() - 0.5) * 3.5,
          1.2 + Math.random() * 2.6,
          (Math.random() - 0.5) * 3.5,
          0.5 + Math.random() * 0.5,
        );
      }
    }
    // Gerbe de neige a chaque atterrissage.
    if (s.landings !== this.prevLandings) {
      this.prevLandings = s.landings;
      if (s.landings > 0 && s.lastImpact > 2.5) this.landBurst(s, terrain);
    }

    // Integration.
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const o = i * 3;
      this.vel[o + 1] -= 6.5 * dt;
      this.vel[o] *= 1 - 1.6 * dt;
      this.vel[o + 2] *= 1 - 1.6 * dt;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      this.alpha[i] = k;
      if (this.life[i] <= 0) {
        this.pos[o + 1] = -9999;
        this.alpha[i] = 0;
      }
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  private prevLandings = 0;

  private landBurst(s: RigState, terrain: TerrainLike): void {
    const h = terrain.heightAt(s.pos.x, s.pos.z);
    const n = Math.min(34, Math.round(s.lastImpact * 6));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 1 + Math.random() * 3.2;
      this.spawn(s.pos.x, h + 0.08, s.pos.z, Math.cos(a) * r, 0.8 + Math.random() * 1.8, Math.sin(a) * r, 0.4 + Math.random() * 0.4);
    }
  }

  reset(): void {
    this.prevLandings = 0;
    for (let i = 0; i < this.max; i++) {
      this.life[i] = 0;
      this.alpha[i] = 0;
      this.pos[i * 3 + 1] = -9999;
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }
}
