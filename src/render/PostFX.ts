import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

export interface PostOptions {
  /** false : rendu direct (aucun post-traitement). */
  enabled: boolean;
  /** Intensite du bloom (0 = desactive). */
  bloom: number;
  bloomRadius: number;
  bloomThreshold: number;
  /** Vignette (0..1). */
  vignette: number;
  /** Antialiasing ecran : 'none' ou 'smaa'. */
  aa: 'none' | 'smaa';
  exposure: number;
}

export const NEUTRAL_POST: PostOptions = {
  enabled: false,
  bloom: 0,
  bloomRadius: 0.6,
  bloomThreshold: 0.85,
  vignette: 0,
  aa: 'none',
  exposure: 1.05,
};

/** Echantillon final : vignette douce + etalonnage leger (bleus froids, hautes lumieres chaudes). */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    vignette: { value: 0.3 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float vignette;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // Vignette douce.
      vec2 q = vUv - 0.5;
      float v = 1.0 - dot(q, q) * (1.15 * vignette * 2.2);
      c.rgb *= clamp(v, 0.0, 1.0);
      // Contraste leger et saturation (+10 %).
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.08);
      c.rgb = mix(c.rgb, c.rgb * c.rgb * (3.0 - 2.0 * c.rgb), 0.12);
      gl_FragColor = c;
    }
  `,
};

/**
 * Chaine de post-traitement : bloom doux (soleil, neige), antialiasing SMAA,
 * vignette + etalonnage, sortie ACES (tone mapping + sRGB).
 * Tous les effets sont debrayables par les presets graphiques.
 */
export class PostFX {
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly gradePass: ShaderPass;
  private readonly smaaPass: SMAAPass;
  private readonly outputPass: OutputPass;
  private opts: PostOptions = { ...NEUTRAL_POST };
  private width = 1;
  private height = 1;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0, 0.6, 0.85);
    this.bloomPass.enabled = false;
    this.composer.addPass(this.bloomPass);
    this.gradePass = new ShaderPass(GradeShader);
    this.composer.addPass(this.gradePass);
    this.smaaPass = new SMAAPass(1, 1);
    this.smaaPass.enabled = false;
    this.composer.addPass(this.smaaPass);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  setOptions(o: PostOptions): void {
    this.opts = { ...o };
    this.bloomPass.enabled = o.enabled && o.bloom > 0.001;
    this.bloomPass.strength = o.bloom;
    this.bloomPass.radius = o.bloomRadius;
    this.bloomPass.threshold = o.bloomThreshold;
    this.gradePass.enabled = o.enabled;
    this.gradePass.uniforms.vignette.value = o.vignette;
    this.smaaPass.enabled = o.enabled && o.aa === 'smaa';
    this.renderer.toneMappingExposure = o.exposure;
  }

  get options(): PostOptions {
    return this.opts;
  }

  setSize(w: number, h: number, pixelRatio: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.width, this.height);
    const pw = Math.max(1, Math.round(this.width * pixelRatio));
    const ph = Math.max(1, Math.round(this.height * pixelRatio));
    this.smaaPass.setSize(pw, ph);
    this.bloomPass.setSize(pw, ph);
  }

  render(dt: number): void {
    if (!this.opts.enabled) {
      this.renderer.setRenderTarget(null);
      this.renderer.render((this.composer.passes[0] as RenderPass).scene, (this.composer.passes[0] as RenderPass).camera);
      return;
    }
    this.composer.render(dt);
  }
}
