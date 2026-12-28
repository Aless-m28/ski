/** Gerbes de poudreuse : particules GPU recyclées (carving, freinage, saut, chute). */
import * as THREE from 'three';
import { clamp } from '../game/terrain';
import type { SkierState } from '../game/physics';

const MAX_PARTICLES = 480;

interface Particle {
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  growth: number;
  alpha: number;
  seed: number;
  active: boolean;
}

const VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aSeed;
  uniform float uScale;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = max(0.8, -mv.z);
    gl_PointSize = clamp(aSize * uScale / dist, 1.2, 170.0);
    vAlpha = aAlpha;
    vSeed = aSeed;
  }
`;

const FRAGMENT = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float r = length(c);
    if (r > 0.5) discard;
    float a = smoothstep(0.5, 0.08, r);
    float grain = 0.86 + 0.14 * sin((c.x * 1.3 + c.y) * 28.0 + vSeed * 37.0);
    vec3 col = mix(vec3(0.86, 0.93, 1.0), vec3(1.0, 0.985, 0.955), clamp(0.4 + grain * 0.6, 0.0, 1.0));
    gl_FragColor = vec4(col, a * grain * vAlpha);
  }
`;

export class PowderSystem {
  readonly points: THREE.Points;
  private readonly particles: Particle[] = [];
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly sizes = new Float32Array(MAX_PARTICLES);
  private readonly alphas = new Float32Array(MAX_PARTICLES);
  private readonly seeds = new Float32Array(MAX_PARTICLES);
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private accumulator = 0;
  private cursor = 0;
  private rngState = 1337;
  private readonly rand: () => number;

  constructor() {
    let state = 0x9e3779b9;
    this.rand = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    this.rngState = state;
    void this.rngState;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        life: 0,
        maxLife: 1,
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size: 0.3,
        growth: 0.2,
        alpha: 0.5,
        seed: this.rand(),
        active: false,
      });
      this.positions[i * 3 + 1] = -9999;
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(this.seeds, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 800 } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    this.points.name = 'poudreuse';
  }

  setProjectionScale(drawingBufferHeight: number, projectionY: number): void {
    this.material.uniforms.uScale.value = drawingBufferHeight * projectionY * 0.5;
  }

  reset(): void {
    for (const p of this.particles) {
      p.active = false;
      p.life = 0;
    }
    this.accumulator = 0;
  }

  /** Émission continue derrière les skis (carres, freinage, hors-piste). */
  emitSpray(state: SkierState, steer: number, brake: number, dt: number): void {
    if (state.status !== 'skiing' || state.speed < 2.4) {
      this.accumulator = Math.min(this.accumulator, 1);
      return;
    }
    const speed = state.speed;
    const speedFactor = clamp(speed / 11, 0.15, 1.55);
    const edge = clamp(Math.abs(steer) * 0.85 + brake * 1.3 + (state.offTrail ? 0.34 : 0), 0, 2.2) * speedFactor;
    const rate = edge * 78 + (state.offTrail ? speed * 0.55 : 0);
    this.accumulator += rate * dt;
    let spawned = 0;
    const fx = Math.sin(state.yaw);
    const fz = Math.cos(state.yaw);
    const rx = Math.cos(state.yaw);
    const rz = -Math.sin(state.yaw);
    while (this.accumulator >= 1 && spawned < 12) {
      this.accumulator -= 1;
      spawned++;
      const r = this.rand;
      const behind = 0.72 + r() * 0.28;
      const lateralPos = (r() - 0.5) * 0.36;
      const px = state.x - fx * behind + rx * lateralPos;
      const pz = state.z - fz * behind + rz * lateralPos;
      const py = state.y + 0.06;

      let lat: number;
      let fwd: number;
      let up: number;
      let size: number;
      if (brake > 0.22) {
        const side = (r() - 0.5) * 2;
        lat = side * (1.2 + r() * 2.2) - steer * 0.5;
        fwd = 0.5 + r() * 1.1;
        up = 1.2 + r() * 2.3;
        size = 0.3 + r() * 0.42;
      } else {
        lat = -steer * (1.2 + r() * 1.6) + (r() - 0.5) * 0.9;
        fwd = -0.15 - r() * 0.8;
        up = 0.8 + r() * 1.75;
        size = (state.offTrail ? 0.26 : 0.2) + r() * 0.4;
      }
      if (state.offTrail) {
        up *= 1.22;
        size *= 1.16;
      }
      const inherit = 0.18 + r() * 0.2;
      this.spawn(
        px,
        py,
        pz,
        state.vx * inherit + rx * lat + fx * fwd,
        up,
        state.vz * inherit + rz * lat + fz * fwd,
        size,
        0.45 + r() * 0.5,
        0.4 + r() * 0.3,
        0.22 + r() * 0.28,
      );
    }
    this.accumulator = Math.min(this.accumulator, 2.5);
  }

  /** Gerbe ponctuelle : atterrissage, saut, chute. */
  burst(x: number, y: number, z: number, count: number, power: number, dirX = 0, dirZ = 0, upBias = 1): void {
    for (let i = 0; i < count; i++) {
      const r = this.rand;
      const ang = r() * Math.PI * 2;
      const radial = (0.35 + r() * 1.0) * power;
      const ox = (r() - 0.5) * 1.15;
      const oz = (r() - 0.5) * 1.15;
      this.spawn(
        x + ox,
        y + 0.08,
        z + oz,
        Math.cos(ang) * radial + dirX * power * 0.45,
        (0.65 + r() * 1.15) * power * 0.72 * upBias,
        Math.sin(ang) * radial + dirZ * power * 0.45,
        0.28 + r() * 0.48 + power * 0.05,
        0.55 + r() * 0.55,
        0.46 + r() * 0.28,
        0.28 + r() * 0.42,
      );
    }
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number,
    alpha: number,
    growth: number,
  ): void {
    // Cherche un emplacement libre (sinon recyclage du plus ancien).
    let idx = -1;
    for (let n = 0; n < MAX_PARTICLES; n++) {
      const i = (this.cursor + n) % MAX_PARTICLES;
      if (!this.particles[i].active) {
        idx = i;
        break;
      }
    }
    if (idx < 0) idx = this.cursor;
    this.cursor = (idx + 1) % MAX_PARTICLES;
    const p = this.particles[idx];
    p.life = life;
    p.maxLife = life;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.size = size;
    p.growth = growth;
    p.alpha = alpha;
    p.seed = this.rand();
    p.active = true;
  }

  update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const drag = Math.exp(-1.55 * safeDt);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) {
        this.alphas[i] = 0;
        continue;
      }
      p.life -= safeDt;
      if (p.life <= 0) {
        p.active = false;
        this.alphas[i] = 0;
        continue;
      }
      p.vy -= 4.4 * safeDt;
      p.vx *= drag;
      p.vz *= drag;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      p.size += p.growth * safeDt;
      const t = 1 - p.life / p.maxLife;
      const fadeIn = clamp(t / 0.1, 0, 1);
      const fadeOut = Math.pow(clamp(1 - t, 0, 1), 1.35);
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.sizes[i] = p.size;
      this.alphas[i] = p.alpha * fadeIn * fadeOut;
      this.seeds[i] = p.seed;
    }
    (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aSeed as THREE.BufferAttribute).needsUpdate = true;
  }
}
