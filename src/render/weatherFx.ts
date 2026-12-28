/** Neige qui tombe (bruine, averse, tempête) autour de la caméra. */
import * as THREE from 'three';

const MAX_FLAKES = 900;

export class WeatherFx {
  readonly points: THREE.Points;
  private readonly positions: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly speeds = new Float32Array(MAX_FLAKES);
  private readonly drift = new Float32Array(MAX_FLAKES);
  private readonly phases = new Float32Array(MAX_FLAKES);
  private readonly origin = new THREE.Vector3();
  private active = 0;
  private wind = 0.4;
  private rate = 0;
  private time = 0;
  private lowPower: boolean;
  private readonly box = { x: 54, y: 34, z: 54 };

  constructor(lowPower: boolean) {
    this.lowPower = lowPower;
    this.positions = new Float32Array(MAX_FLAKES * 3);
    let seed = 0x51f15e;
    const rand = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < MAX_FLAKES; i++) {
      this.positions[i * 3] = (rand() - 0.5) * this.box.x * 2;
      this.positions[i * 3 + 1] = rand() * this.box.y;
      this.positions[i * 3 + 2] = (rand() - 0.5) * this.box.z * 2;
      this.speeds[i] = 4.2 + rand() * 4.8;
      this.drift[i] = 0.5 + rand() * 1.6;
      this.phases[i] = rand() * Math.PI * 2;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    // Texture ronde douce pour les flocons.
    const sprite = document.createElement('canvas');
    sprite.width = 32;
    sprite.height = 32;
    const ctx = sprite.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(245,250,255,0.85)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 32, 32);
    }
    const texture = new THREE.CanvasTexture(sprite);
    this.material = new THREE.PointsMaterial({
      map: texture,
      color: '#f2f8ff',
      size: lowPower ? 0.34 : 0.3,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 20;
  }

  /** Taux de neige 0..1 et force du vent 0..1. */
  setRate(rate: number, wind: number): void {
    this.rate = rate;
    this.wind = wind;
    const max = this.lowPower ? Math.floor(MAX_FLAKES * 0.42) : MAX_FLAKES;
    this.active = Math.round(Math.max(0, Math.min(1, rate)) * max);
    this.geometry.setDrawRange(0, this.active);
    this.points.visible = this.active > 0;
    this.material.opacity = this.active > 0 ? 0.48 + Math.min(1, rate) * 0.4 : 0;
    this.material.size = this.lowPower ? 0.34 + rate * 0.1 : 0.3 + rate * 0.1;
  }

  /** Change à chaud la densité de flocons (preset faible : 42 %). */
  setQuality(lowPower: boolean): void {
    if (this.lowPower === lowPower) return;
    this.lowPower = lowPower;
    this.setRate(this.rate, this.wind);
  }

  update(dt: number, cameraPosition: THREE.Vector3): void {
    if (this.active === 0 || dt <= 0) return;
    this.time += dt;
    this.origin.set(Math.round(cameraPosition.x / 4) * 4, cameraPosition.y, Math.round(cameraPosition.z / 4) * 4);
    const step = Math.min(dt, 0.05);
    const windX = (this.wind * 9 + 1.2) * step;
    const windZ = this.wind * 3.5 * step;
    const bx = this.box.x;
    const bz = this.box.z;
    for (let i = 0; i < this.active; i++) {
      const k = i * 3;
      this.positions[k] += windX + Math.sin(this.time * 0.8 + this.phases[i]) * this.drift[i] * step;
      this.positions[k + 1] -= this.speeds[i] * step * (1 + this.wind * 0.4);
      this.positions[k + 2] += windZ + Math.cos(this.time * 0.6 + this.phases[i]) * this.drift[i] * step;
      if (this.positions[k] > bx) this.positions[k] -= bx * 2;
      else if (this.positions[k] < -bx) this.positions[k] += bx * 2;
      if (this.positions[k + 2] > bz) this.positions[k + 2] -= bz * 2;
      else if (this.positions[k + 2] < -bz) this.positions[k + 2] += bz * 2;
      if (this.positions[k + 1] < -8) this.positions[k + 1] += this.box.y + 8;
    }
    (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.points.position.copy(this.origin);
  }
}
