import * as THREE from 'three';
import { SUN_DIRECTION } from '../world/WorldConfig';
import { skyLook, sunDirection, type SkyLook, type WeatherSnapshot } from '../core/Weather';

export interface SkyOptions {
  shadows: boolean;
  clouds: boolean;
  shadowMapSize: number;
  shadowRadius: number;
}

/**
 * Ciel atmospherique + eclairage physique.
 * - Dome : diffusion atmospherique (zenith profond -> horizon chaud et diffus,
 *   halo solaire, disque solaire) + couche de nuages procedurale qui defile.
 * - Soleil directionnel chaud avec ombres portees douces (PCF) qui suivent le
 *   joueur ; lumiere hemispherique ciel / neige pour l'ambiance.
 * - Brume : couleur d'horizon fournie pour le brouillard de la scene.
 * - Cycle jour/nuit (setDay) : soleil mobile, lune, etoiles, nuages au vent.
 */
export class Sky {
  readonly mesh: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly sunDir: THREE.Vector3;
  private readonly mat: THREE.ShaderMaterial;
  private readonly cloudMat: THREE.ShaderMaterial;
  private readonly clouds: THREE.Mesh;
  private readonly fill: THREE.DirectionalLight;
  private time = 0;
  private cloudsOn = true;
  /** Direction de la lumiere dominante : soleil le jour, lune la nuit. */
  private readonly lightDir = new THREE.Vector3();
  private readonly moonDir = new THREE.Vector3(0, 1, 0);
  private readonly fogCol = new THREE.Color(0xcfdcec);
  private readonly cloudOffset = new THREE.Vector2();
  private readonly tmpC = new THREE.Color();
  private cloudWind = new THREE.Vector2(0.01, 0.004);
  /** Derniere palette appliquee (utilisee par le brouillard et l'audio). */
  look: SkyLook = skyLook(12, 0.12, 0, 1);

  constructor(scene: THREE.Scene) {
    const sunDir = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
    this.sunDir = sunDir;

    // ------------------------------------------------------------- dome
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        sunDir: { value: sunDir },
        zenith: { value: new THREE.Color(0x1b4fa0) },
        mid: { value: new THREE.Color(0x5b96dd) },
        horizon: { value: new THREE.Color(0xf1dcc6) },
        ground: { value: new THREE.Color(0x9fb6cf) },
        sunColor: { value: new THREE.Color(0xfff0cf) },
        night: { value: 0 },
        moonDir: { value: new THREE.Vector3(0, 1, 0) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 sunDir;
        uniform vec3 zenith;
        uniform vec3 mid;
        uniform vec3 horizon;
        uniform vec3 ground;
        uniform vec3 sunColor;
        uniform float night;
        uniform vec3 moonDir;
        varying vec3 vDir;
        float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.25, 1.0);
          float sd = max(dot(d, sunDir), 0.0);
          // Diffusion : l'horizon s'eclaircit et se rechauffe vers le soleil.
          vec3 hor = mix(horizon, vec3(1.0, 0.8, 0.56), pow(sd, 3.0) * 0.55);
          vec3 col = mix(hor, mid, smoothstep(0.0, 0.22, h));
          col = mix(col, zenith, smoothstep(0.16, 0.86, h));
          // Brume d'horizon plus epaisse face au soleil.
          col += vec3(1.0, 0.86, 0.7) * pow(1.0 - clamp(abs(h) * 4.0, 0.0, 1.0), 6.0) * (0.1 + 0.22 * pow(sd, 2.0));
          if (h < 0.0) col = mix(hor, ground, clamp(-h * 6.0, 0.0, 1.0));
          // Halo, couronne et disque solaires.
          float disc = smoothstep(0.99955, 0.99985, sd);
          col += sunColor * (pow(sd, 1400.0) * 2.2 + pow(sd, 90.0) * 0.5 + pow(sd, 8.0) * 0.14 + disc * 9.0) * (1.0 - night * 0.95);
          // Etoiles (nuit) : grille de directions, scintillement doux.
          if (night > 0.01 && d.y > 0.02) {
            vec3 cell = floor(d * 240.0);
            float h = hash3(cell);
            float star = smoothstep(0.9970, 0.9994, h) * smoothstep(0.02, 0.22, d.y);
            col += vec3(0.82, 0.9, 1.0) * star * night * 1.7;
          }
          // Lune : disque + halo.
          float md = max(dot(d, moonDir), 0.0);
          col += vec3(0.8, 0.87, 1.0) * (smoothstep(0.9991, 0.99955, md) * 1.9 + pow(md, 180.0) * 0.4) * night;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 28), this.mat);
    this.mesh.scale.setScalar(1000);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);

    // ------------------------------------------------------------- nuages
    this.cloudMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        sunDir: { value: sunDir },
        time: { value: 0 },
        sunColor: { value: new THREE.Color(0xfff0dc) },
        shadowColor: { value: new THREE.Color(0x7d93b4) },
        cover: { value: 0.12 },
        offset: { value: new THREE.Vector2(0, 0) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 sunDir;
        uniform float time;
        uniform vec3 sunColor;
        uniform vec3 shadowColor;
        uniform float cover;
        uniform vec2 offset;
        varying vec3 vDir;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0; float a = 0.5;
          for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
          return v;
        }
        void main() {
          vec3 d = normalize(vDir);
          if (d.y < 0.015) discard;
          // Projection sur un plan de nuages (perspective).
          vec2 uv = d.xz / (d.y + 0.14) * 1.35;
          // Les nuages defilent avec le vent (offset accumule cote JS).
          vec2 wind = offset;
          float base = fbm(uv * 1.15 + wind);
          float detail = fbm(uv * 3.1 - wind * 1.7);
          float th = mix(0.6, 0.2, cover);
          float dens = smoothstep(th, th + 0.34, base * 0.72 + detail * 0.38);
          // Eclaircissement vers l'horizon et fondu.
          float fade = smoothstep(0.015, 0.2, d.y) * (1.0 - smoothstep(0.72, 1.0, d.y) * 0.55);
          float sd = max(dot(d, sunDir), 0.0);
          // Eclairage : dessus lumineux, base ombree, liseré dore vers le soleil.
          float light = clamp(0.45 + 0.65 * sd + 0.25 * (detail - 0.5), 0.0, 1.4);
          vec3 col = mix(shadowColor, sunColor, light);
          col += vec3(1.0, 0.72, 0.42) * pow(sd, 5.0) * 0.4 * (1.0 - dens);
          float a = dens * fade * mix(0.55, 0.97, cover);
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20), this.cloudMat);
    this.clouds.scale.setScalar(960);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -9;
    scene.add(this.clouds);

    // ------------------------------------------------------------- lumieres
    this.hemi = new THREE.HemisphereLight(0xa8c8ff, 0xdde6f2, 0.85);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff0d8, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.left = -95;
    cam.right = 95;
    cam.top = 95;
    cam.bottom = -95;
    cam.near = 20;
    cam.far = 700;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.35;
    this.sun.shadow.radius = 3;
    scene.add(this.sun);
    scene.add(this.sun.target);

    // Lumiere d'appoint froide (rebond du ciel/neige dans les ombres), sans ombre.
    this.fill = new THREE.DirectionalLight(0x9dc0ff, 0.42);
    this.fill.position.set(-sunDir.x * 100, 60, -sunDir.z * 100);
    scene.add(this.fill);
    this.lightDir.copy(sunDir);
    this.moonDir.set(-sunDir.x, 0.62, -sunDir.z).normalize();
  }

  /** Le soleil, le ciel et les nuages suivent la camera (ombres precises autour du joueur). */
  update(camera: THREE.Camera, focusX: number, focusY: number, focusZ: number): void {
    this.mesh.position.copy(camera.position);
    this.clouds.position.copy(camera.position);
    this.sun.target.position.set(focusX, focusY, focusZ);
    this.sun.position.set(
      focusX + this.lightDir.x * 320,
      focusY + this.lightDir.y * 320,
      focusZ + this.lightDir.z * 320,
    );
    this.sun.target.updateMatrixWorld();
    this.fill.position.set(camera.position.x - this.lightDir.x * 100, camera.position.y + 80, camera.position.z - this.lightDir.z * 100);
  }

  /** Avance l'animation des nuages (le vent les fait defiler). */
  tick(timeSec: number): void {
    const dt = Math.max(0, Math.min(0.25, timeSec - this.time));
    this.time = timeSec;
    if (!this.cloudsOn) return;
    this.cloudOffset.x += this.cloudWind.x * dt;
    this.cloudOffset.y += this.cloudWind.y * dt;
    (this.cloudMat.uniforms.offset.value as THREE.Vector2).copy(this.cloudOffset);
  }

  /** Couleur d'horizon (brouillard) a utiliser pour scene.fog. */
  fogColor(): THREE.Color {
    return this.fogCol;
  }

  /**
   * Applique l'heure et la meteo : position du soleil, palette du ciel, lune
   * et etoiles la nuit, nuages, lumiere directionnelle et hemispherique.
   */
  setDay(cs: WeatherSnapshot): void {
    const lk = skyLook(cs.hour, cs.cloud, cs.fog, cs.sunMul);
    this.look = lk;
    sunDirection(cs.hour, this.sunDir);
    // De jour : le soleil. De nuit : la lune, opposee au soleil.
    if (this.sunDir.y > 0.04) {
      this.lightDir.copy(this.sunDir);
      this.moonDir.set(-this.sunDir.x, -this.sunDir.y, -this.sunDir.z).normalize();
    } else {
      this.lightDir.set(-this.sunDir.x, 0.62, -this.sunDir.z).normalize();
      this.moonDir.copy(this.lightDir);
    }
    const u = this.mat.uniforms;
    (u.zenith.value as THREE.Color).setHex(lk.zenith);
    (u.mid.value as THREE.Color).setHex(lk.mid);
    (u.horizon.value as THREE.Color).setHex(lk.horizon);
    (u.ground.value as THREE.Color).setHex(lk.ground);
    (u.sunColor.value as THREE.Color).setHex(lk.sunColor);
    u.night.value = lk.night;
    (u.moonDir.value as THREE.Vector3).copy(this.moonDir);

    const cu = this.cloudMat.uniforms;
    cu.cover.value = cs.cloud;
    (cu.sunColor.value as THREE.Color).setHex(lk.sunColor).lerp(this.tmpC.setHex(0xdfe6ee), cs.cloud * 0.35 * (1 - lk.night));
    (cu.shadowColor.value as THREE.Color).setHex(lk.mid).lerp(this.tmpC.setHex(0x8f9dad), cs.cloud * 0.55);
    (cu.sunDir.value as THREE.Vector3).copy(this.sunDir);
    this.cloudWind.set(0.004 * cs.windX + 0.004, 0.004 * cs.windZ + 0.0015);

    this.fogCol.setHex(lk.fogColor);
    this.sun.color.setHex(lk.sunColor);
    this.sun.intensity = lk.sunInt;
    this.hemi.color.setHex(lk.hemiSky);
    this.hemi.groundColor.setHex(lk.hemiGround);
    this.hemi.intensity = lk.hemiInt;
    this.fill.intensity = lk.fillInt;
  }

  setShadows(enabled: boolean): void {
    this.sun.castShadow = enabled;
  }

  applyOptions(o: SkyOptions): void {
    this.setShadows(o.shadows);
    this.cloudsOn = o.clouds;
    this.clouds.visible = o.clouds;
    this.sun.shadow.radius = o.shadowRadius;
    const size = o.shadowMapSize;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      const s = this.sun.shadow;
      if (s.map) {
        s.map.dispose();
        s.map = null as unknown as THREE.WebGLRenderTarget;
      }
    }
  }

  get cloudTime(): number {
    return this.time;
  }
}
