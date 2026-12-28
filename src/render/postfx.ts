/** Post-traitement : bloom doux, étalonnage cinéma (ombres froides / hautes lumières chaudes), vignette, grain. */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const GRADE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GRADE_FRAGMENT = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform float uVignette;
  uniform float uGrain;
  varying vec2 vUv;

  void main() {
    vec3 col = texture2D(tDiffuse, vUv).rgb;
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));

    // Étalonnage : ombres légèrement bleutées, lumières chaudes.
    vec3 shadowTint = vec3(0.93, 0.98, 1.075);
    vec3 lightTint = vec3(1.045, 1.005, 0.955);
    col *= mix(shadowTint, lightTint, smoothstep(0.04, 1.15, luma));

    // Contraste et saturation maîtrisés.
    col = max(col, vec3(0.0));
    col = pow(col, vec3(0.975));
    float l2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(l2), col, 1.075);

    // Halo chaud très léger dans les blancs.
    col += vec3(0.025, 0.012, 0.0) * smoothstep(0.72, 1.6, l2);

    // Vignette cinéma.
    vec2 q = vUv - vec2(0.5);
    float vig = smoothstep(0.34, 0.88, length(q * vec2(1.02, 1.12)));
    col *= 1.0 - vig * uVignette;

    // Grain fin, plus sensible dans les zones sombres.
    float grain = fract(sin(dot(vUv * vec2(1234.5, 789.1) + fract(uTime) * 17.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    col += grain * uGrain * (0.35 + 0.65 * (1.0 - clamp(l2, 0.0, 1.0)));

    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  }
`;

export interface PostFX {
  composer: EffectComposer;
  setSize(width: number, height: number, dpr: number): void;
  setTier(tier: 'low' | 'medium' | 'high'): void;
  render(dt: number): void;
}

export function createPostFX(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  lowPower: boolean,
): PostFX {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(Math.max(2, size.x), Math.max(2, size.y), {
    type: THREE.HalfFloatType,
    // Pas de MSAA HalfFloat (très coûteux en 1792×850) : la finesse vient de la résolution interne.
    samples: 0,
    depthBuffer: true,
  });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(Math.max(2, size.x), Math.max(2, size.y)),
    lowPower ? 0.15 : 0.18,
    0.46,
    1.02,
  );
  composer.addPass(bloom);

  const grade = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uVignette: { value: lowPower ? 0.3 : 0.36 },
      uGrain: { value: lowPower ? 0.012 : 0.016 },
    },
    vertexShader: GRADE_VERTEX,
    fragmentShader: GRADE_FRAGMENT,
  });
  composer.addPass(grade);
  composer.addPass(new OutputPass());
  if (lowPower) {
    bloom.enabled = false;
    bloom.strength = 0;
  }

  const setTier = (tier: 'low' | 'medium' | 'high'): void => {
    bloom.enabled = tier !== 'low';
    bloom.strength = tier === 'high' ? 0.2 : tier === 'medium' ? 0.11 : 0;
    grade.uniforms.uVignette.value = tier === 'high' ? 0.34 : tier === 'medium' ? 0.27 : 0.2;
    grade.uniforms.uGrain.value = tier === 'high' ? 0.014 : tier === 'medium' ? 0.011 : 0.007;
  };

  return {
    composer,
    setSize(width: number, height: number, dpr: number) {
      composer.setPixelRatio(dpr);
      composer.setSize(width, height);
      bloom.setSize(width * dpr, height * dpr);
    },
    setTier,
    render(dt: number) {
      grade.uniforms.uTime.value += dt;
      composer.render(dt);
    },
  };
}
