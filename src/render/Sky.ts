import * as THREE from 'three';
import { SUN_DIRECTION } from '../world/WorldConfig';

/** Ciel procedural (degarde + halo solaire), soleil directionnel et lumiere d'ambiance. */
export class Sky {
  readonly mesh: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  private readonly mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    const sunDir = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x1f4fa8) },
        midColor: { value: new THREE.Color(0x6ea4e6) },
        horizonColor: { value: new THREE.Color(0xdce9f7) },
        sunDir: { value: sunDir },
        sunColor: { value: new THREE.Color(0xfff3d6) },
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
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        uniform vec3 sunColor;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.2, 1.0);
          vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.22, h));
          col = mix(col, topColor, smoothstep(0.18, 0.85, h));
          if (h < 0.0) col = mix(horizonColor, horizonColor * 0.82, clamp(-h * 5.0, 0.0, 1.0));
          float sd = max(dot(d, sunDir), 0.0);
          col += sunColor * (pow(sd, 900.0) * 1.6 + pow(sd, 24.0) * 0.28 + pow(sd, 4.0) * 0.08);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), this.mat);
    this.mesh.scale.setScalar(1000);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);

    this.hemi = new THREE.HemisphereLight(0xbdd7ff, 0x99a6b8, 0.95);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.left = -75;
    cam.right = 75;
    cam.top = 75;
    cam.bottom = -75;
    cam.near = 20;
    cam.far = 800;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.5;
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.sunDir = sunDir;
  }

  private readonly sunDir: THREE.Vector3;

  /** Le soleil et le ciel suivent le joueur (la carte d'ombre reste precise autour de lui). */
  update(camera: THREE.Camera, focusX: number, focusY: number, focusZ: number): void {
    this.mesh.position.copy(camera.position);
    this.sun.target.position.set(focusX, focusY, focusZ);
    this.sun.position.set(
      focusX + this.sunDir.x * 380,
      focusY + this.sunDir.y * 380,
      focusZ + this.sunDir.z * 380,
    );
    this.sun.target.updateMatrixWorld();
  }

  setShadows(enabled: boolean): void {
    this.sun.castShadow = enabled;
  }
}
