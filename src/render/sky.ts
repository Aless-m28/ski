/** Ciel atmosphérique procédural : dégradé, soleil HDR, halo chaud et cirrus animés. */
import * as THREE from 'three';

/** Direction du soleil : fin d'après-midi, à droite de la descente. */
export const SUN_DIRECTION = new THREE.Vector3(0.38, 0.225, 0.9).normalize();
export const SUN_COLOR = new THREE.Color('#fff0d6');
export const FOG_COLOR = new THREE.Color('#bcd6ef');

const VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 world = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform float uTime;
  uniform float uCloudCover;
  uniform float uStars;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      s += a * noise(p);
      p = rot * p * 2.03 + vec2(11.3, 4.7);
      a *= 0.5;
    }
    return s;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -1.0, 1.0);
    float up = max(h, 0.0);

    // Dégradé vertical : horizon laiteux, milieu céleste, zénith profond.
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.2, up));
    col = mix(col, uZenith, smoothstep(0.06, 0.78, up));

    // Sous l'horizon : brume froide (masquée par les montagnes).
    col = mix(col, uHorizon * 0.82, smoothstep(0.0, -0.18, h));

    float sunDot = max(dot(dir, uSunDir), 0.0);

    // Touche chaude dorée autour du soleil et sur l'horizon.
    float horizonBand = pow(1.0 - clamp(abs(h), 0.0, 1.0), 6.0);
    col += vec3(1.0, 0.46, 0.2) * horizonBand * (0.12 + 0.45 * pow(sunDot, 2.5)) * 0.5;
    float glowWide = pow(sunDot, 7.0);
    float glowMid = pow(sunDot, 55.0);
    float glowTight = pow(sunDot, 420.0);
    col += uSunColor * (glowWide * 0.1 + glowMid * 0.3 + glowTight * 0.85);

    // Disque solaire HDR (déclenche un bloom doux sans blanchir la scène).
    float coverDim = 1.0 - 0.86 * uCloudCover;
    float disk = smoothstep(0.99955, 0.99982, sunDot);
    col += vec3(1.0, 0.93, 0.8) * disk * 4.5 * coverDim * mix(1.0, 0.2, uStars);

    // Étoiles et lune la nuit.
    if (uStars > 0.01 && dir.y > 0.015) {
      vec2 sp = dir.xz / (dir.y + 0.38) * 230.0;
      vec2 cell = floor(sp);
      float h = hash(cell);
      float twinkle = 0.65 + 0.35 * sin(uTime * 1.4 + h * 93.0);
      float star = smoothstep(0.9962, 0.9995, h) * twinkle;
      col += vec3(0.82, 0.9, 1.0) * star * uStars * 1.9;
      float moon = smoothstep(0.9993, 0.99972, sunDot);
      col += vec3(0.82, 0.9, 1.0) * moon * uStars * (1.0 - 0.7 * uCloudCover) * 1.8;
    }

    // Cirrus procéduraux, projetés sur une voûte à altitude finie.
    float cloudMask = 0.0;
    if (dir.y > 0.012) {
      vec2 p = dir.xz / (dir.y + 0.16);
      vec2 wind = vec2(uTime * 0.006, uTime * 0.0022);
      float base = fbm(p * 0.62 + wind);
      vec2 warp = vec2(fbm(p * 1.3 + vec2(4.1, 1.7) + wind), fbm(p * 1.3 + vec2(8.3, 6.2) - wind));
      float detail = fbm(p * 2.1 + warp * 1.5 + wind * 1.4);
      float shape = smoothstep(0.52, 0.8, base + detail * 0.24);
      float wispy = fbm(p * vec2(4.2, 1.6) + vec2(2.0, 9.0) + wind * 2.0);
      float wisps = smoothstep(0.57, 0.8, wispy) * 0.4;
      float fade = smoothstep(0.012, 0.18, dir.y) * (1.0 - smoothstep(0.72, 1.0, dir.y) * 0.55);
      float rawCloud = clamp(shape + wisps, 0.0, 1.0);
      float heavy = clamp(uCloudCover * 1.15 + uCloudCover * 0.55 * fbm(p * 0.95 + wind * 0.7 + vec2(3.7, 1.1)), 0.0, 1.0);
      cloudMask = clamp(rawCloud + heavy * (1.0 - rawCloud * 0.5), 0.0, 1.0) * fade;
      // Garde le soleil bien visible par temps clair.
      cloudMask *= 1.0 - (1.0 - uCloudCover) * 0.86 * smoothstep(0.985, 0.9995, sunDot);

      vec3 cloudShade = vec3(0.58, 0.72, 0.93);
      vec3 cloudLight = vec3(1.12, 1.03, 0.93);
      float lit = clamp(0.35 + 0.5 * detail + 0.6 * sunDot, 0.0, 1.0);
      vec3 cloudCol = mix(cloudShade, cloudLight, lit);
      cloudCol += vec3(1.0, 0.55, 0.28) * pow(sunDot, 3.0) * 0.3 * (1.0 - uCloudCover * 0.8);
      cloudCol *= 0.95 + 0.45 * shape;
      cloudCol = mix(cloudCol, vec3(0.52, 0.58, 0.66), uCloudCover * 0.62);
      cloudCol *= mix(1.0, 0.22, uStars);
      col = mix(col, cloudCol, cloudMask * 0.9);
    }

    // Micro-dithering pour éviter les bandes dans le dégradé.
    float dither = (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    col += dither;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class SkyDome {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: {
    uSunDir: { value: THREE.Vector3 };
    uZenith: { value: THREE.Color };
    uMid: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uTime: { value: number };
    uCloudCover: { value: number };
    uStars: { value: number };
  };

  constructor() {
    this.uniforms = {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uZenith: { value: new THREE.Color('#1648ad') },
      uMid: { value: new THREE.Color('#3f88dd') },
      uHorizon: { value: new THREE.Color('#d8e6f5') },
      uSunColor: { value: new THREE.Color('#ffd9a6') },
      uTime: { value: 0 },
      uCloudCover: { value: 0 },
      uStars: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const geometry = new THREE.SphereGeometry(5200, 48, 28);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
    this.mesh.matrixAutoUpdate = true;
  }

  update(cameraPosition: THREE.Vector3, time: number): void {
    this.mesh.position.copy(cameraPosition);
    this.uniforms.uTime.value = time;
  }

  /** Met à jour les couleurs, la couverture nuageuse et les étoiles. */
  setEnvironment(env: {
    sunDir: [number, number, number];
    zenith: string;
    mid: string;
    horizon: string;
    sunColor: string;
    cloudCover: number;
    stars: number;
  }): void {
    this.uniforms.uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]);
    this.uniforms.uZenith.value.set(env.zenith);
    this.uniforms.uMid.value.set(env.mid);
    this.uniforms.uHorizon.value.set(env.horizon);
    this.uniforms.uSunColor.value.set(env.sunColor);
    this.uniforms.uCloudCover.value = env.cloudCover;
    this.uniforms.uStars.value = env.stars;
  }
}
