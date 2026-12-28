import * as THREE from 'three';
import { SUN_DIRECTION } from './WorldConfig';
import {
  createGroomedTextures,
  createRockTextures,
  createSnowSurfaceTextures,
  type PbrTextures,
} from '../render/Textures';

/** Materiau PBR du terrain : neige grain + normales, roche sculptee en paroi
 * (strates, fissures, vires, plaques de glace bleue), relief de neige
 * (bosses, congeres), neige damee, reflets scintillants. */
export function createTerrainMaterial(): { mat: THREE.MeshStandardMaterial; sparkle: { value: number } } {
  const snow: PbrTextures = createSnowSurfaceTextures();
  const groomed: PbrTextures = createGroomedTextures();
  const rock: PbrTextures = createRockTextures();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: snow.map,
    normalMap: snow.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: snow.roughnessMap,
    roughness: 0.95,
    metalness: 0,
    envMapIntensity: 0.5,
  });
  const sun = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
  const uniforms = {
    uGroomedMap: { value: groomed.map },
    uRockMap: { value: rock.map },
    uSunDir: { value: sun },
    uSparkle: { value: 1 },
  };
  const sparkleRef = uniforms.uSparkle;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGroomedMap = uniforms.uGroomedMap;
    shader.uniforms.uRockMap = uniforms.uRockMap;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSparkle = sparkleRef;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aGroom;
        varying vec3 vWPos;
        varying vec3 vWNormal;
        varying float vGroom;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNormal = normalize(mat3(modelMatrix) * objectNormal);
        vGroom = aGroom;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uGroomedMap;
        uniform sampler2D uRockMap;
        uniform vec3 uSunDir;
        uniform float uSparkle;
        varying vec3 vWPos;
        varying vec3 vWNormal;
        varying float vGroom;
        // Bruit procedural de relief (roche sculptee, congeres, bosses de neige).
        float ahHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float ahNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = ahHash(i);
          float b = ahHash(i + vec2(1.0, 0.0));
          float c = ahHash(i + vec2(0.0, 1.0));
          float d = ahHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float ahFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * ahNoise(p);
            p = p * 2.03 + vec2(19.7, 7.3);
            a *= 0.5;
          }
          return v;
        }
        float ahFbm3(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) {
            v += a * ahNoise(p);
            p = p * 2.07 + vec2(11.3, 5.9);
            a *= 0.5;
          }
          return v;
        }
        float ahRidge(vec2 p) { float n = ahNoise(p); return 1.0 - abs(2.0 * n - 1.0); }
        // Relief de roche multi-echelle (gros blocs, strates, fractures, grain fin) en 3D.
        float ahRockH(vec3 p) {
          float blocks = ahFbm3(p.xz * 0.085 + p.y * 0.05);
          float strata = ahNoise(vec2(p.x + p.z * 0.7, p.y * 1.3) * 0.22 + 3.0);
          float frac = ahRidge(p.xz * 0.21 + p.y * 0.16);
          float fine = ahNoise(p.xz * 1.3 + vec2(p.y * 0.9, -p.y * 0.6));
          return blocks * 0.5 + strata * 0.22 + frac * 0.2 + fine * 0.08;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 wn = normalize(vWNormal);
          // Roche affleurante sur les parois : melange par la pente.
          float slopeRock = smoothstep(0.82, 0.58, wn.y);
          vec3 rockTex = texture2D(uRockMap, vec2((vWPos.x + vWPos.z) * 0.055 + vWPos.y * 0.013, vWPos.y * 0.05 + (vWPos.x - vWPos.z) * 0.012)).rgb;
          vec3 rockCol = rockTex * (0.62 + 0.8 * diffuseColor.rgb);
          if (slopeRock > 0.002) {
            // Roche : projection triplanaire (aucun etirement ni trainee sur les parois).
            vec3 rn = abs(wn);
            rn /= (rn.x + rn.y + rn.z);
            vec3 rBig = texture2D(uRockMap, vWPos.zy * 0.085).rgb * rn.x
              + texture2D(uRockMap, vWPos.xz * 0.085).rgb * rn.y
              + texture2D(uRockMap, vWPos.xy * 0.085).rgb * rn.z;
            vec3 rFine = texture2D(uRockMap, vWPos.zy * 0.51).rgb * rn.x
              + texture2D(uRockMap, vWPos.xz * 0.51).rgb * rn.y
              + texture2D(uRockMap, vWPos.xy * 0.51).rgb * rn.z;
            // Strates : lits horizontaux ondules (epaisseur ~1 a 3 m), bords nets.
            float warp = ahFbm3(vWPos.xz * 0.02 + vWPos.y * 0.01);
            float sy = vWPos.y * 0.5 + warp * 4.2 + 0.5 * ahNoise(vWPos.xz * 0.06);
            float layer = fract(sy * 0.55);
            float band = smoothstep(0.0, 0.09, layer) * (1.0 - smoothstep(0.78, 0.96, layer));
            float bed = smoothstep(0.0, 0.14, fract(sy * 1.7 + 0.4));
            // Fissures : aretes de bruit en creux (traits sombres qui cassent la masse).
            float crack = smoothstep(0.84, 0.97, ahRidge(vWPos.xz * 0.16 + vWPos.y * 0.13))
              * smoothstep(0.28, 0.6, ahNoise(vWPos.xz * 0.05 + 2.0));
            float rh = ahRockH(vWPos);
            float warm = smoothstep(0.32, 0.74, ahFbm3(vWPos.xz * 0.035 + vWPos.y * 0.02 + 5.0));
            rockCol = mix(rBig, rFine, 0.55);
            // Teinte : gris bleute dans les creux, ocre clair sur les aretes.
            rockCol *= mix(vec3(0.72, 0.71, 0.72), vec3(1.2, 1.04, 0.86), warm);
            float sculpt = 0.7 + 0.34 * band + 0.12 * bed + 0.55 * (rh - 0.5);
            rockCol *= clamp(sculpt, 0.4, 1.6) * (1.0 - 0.62 * crack);
            rockCol *= 0.6 + 0.7 * diffuseColor.rgb;
            // Plaques de glace bleue : parois raides et hautes, lits de glace verticaux.
            float iceMask = smoothstep(0.52, 0.7, ahFbm(vWPos.xz * 0.017 + 7.0)) * smoothstep(2200.0, 3000.0, vWPos.y) * smoothstep(0.5, 0.72, 1.0 - wn.y);
            vec3 iceCol = vec3(0.44, 0.69, 0.9) * (0.7 + 0.45 * ahFbm(vec2(vWPos.y * 0.55, (vWPos.x + vWPos.z) * 0.07)));
            rockCol = mix(rockCol, iceCol, iceMask * 0.85);
            diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, slopeRock * 0.95);
            // Vires et corniches : neige accrochee sur les replats de la paroi.
            float ledge = smoothstep(0.58, 0.7, wn.y) * smoothstep(0.86, 0.7, wn.y);
            float snowPatch = smoothstep(0.5, 0.68, ahFbm(vWPos.xz * 0.06 + 3.1));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 0.99), ledge * snowPatch * 0.7 * slopeRock * (1.0 - iceMask));
          }
          // Neige : bosses, accumulation au vent et congeres.
          float snowMask = 1.0 - slopeRock;
          float drift = ahFbm(vWPos.xz * 0.018 + 11.0) - 0.5;
          float dune = ahFbm(vWPos.xz * 0.07 + 2.0) - 0.5;
          float gm = clamp(vGroom, 0.0, 1.0);
          float ripple = ahNoise(vWPos.xz * 0.4 + vec2(3.0, 7.0)) - 0.5;
          diffuseColor.rgb *= 1.0 + snowMask * (1.0 - gm) * (drift * 0.3 + dune * 0.15 + ripple * 0.035);
          // Neige damee (corduroy) sur les zones de piste.
          vec3 groomTex = texture2D(uGroomedMap, vWPos.xz * 0.23).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), groomTex * 1.06, gm * 0.9 * (1.0 - slopeRock));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          vec3 wnR = normalize(vWNormal);
          float slopeRockR = smoothstep(0.82, 0.58, wnR.y);
          roughnessFactor = mix(roughnessFactor, 0.97, slopeRockR);
          // Plaques de glace : surface lisse et brillante.
          float iceR = smoothstep(0.52, 0.7, ahFbm(vWPos.xz * 0.017 + 7.0)) * smoothstep(2200.0, 3000.0, vWPos.y) * smoothstep(0.5, 0.72, 1.0 - wnR.y);
          roughnessFactor = mix(roughnessFactor, 0.2, iceR * slopeRockR * 0.9);
          // neige damee : plus lisse, elle renvoie la lumiere du soleil
          roughnessFactor = mix(roughnessFactor, 0.38, clamp(vGroom, 0.0, 1.0) * 0.75 * (1.0 - slopeRockR));
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Relief procedural : roche sculptee (blocs, fractures, grain) par gradient 3D,
          // neige : bosses et congeres.
          vec3 wnB = normalize(vWNormal);
          float srB = smoothstep(0.82, 0.58, wnB.y);
          if (srB > 0.01) {
            float e = 0.3;
            float rh0 = ahRockH(vWPos);
            vec3 gradR = vec3(
              ahRockH(vWPos + vec3(e, 0.0, 0.0)) - rh0,
              ahRockH(vWPos + vec3(0.0, e, 0.0)) - rh0,
              ahRockH(vWPos + vec3(0.0, 0.0, e)) - rh0) / e;
            vec3 gT = gradR - wnB * dot(gradR, wnB);
            normal = normalize(normal + mat3(viewMatrix) * gT * srB * 1.25);
          }
          float e2 = 0.6;
          vec2 q = vWPos.xz * 0.11;
          float n0 = ahFbm(q);
          vec2 grad = vec2(ahFbm(q + vec2(e2, 0.0)) - n0, ahFbm(q + vec2(0.0, e2)) - n0) / e2;
          vec3 pert = vec3(grad.x, 0.0, grad.y) * (1.0 - srB) * 0.3;
          normal = normalize(normal + mat3(viewMatrix) * pert);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // Reflets scintillants de la neige : micro-facettes orientees au hasard,
          // visibles seulement quand elles renvoient le soleil vers la camera.
          vec3 wnS = normalize(vWNormal);
          float slopeRockS = smoothstep(0.80, 0.60, wnS.y);
          vec3 Vw = normalize(cameraPosition - vWPos);
          vec2 cell = floor(vWPos.xz * 11.0 + vWPos.y * 2.0);
          float h1 = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
          float h2 = fract(sin(dot(cell, vec2(269.5, 183.3))) * 43758.5453);
          float h3 = fract(sin(dot(cell, vec2(419.2, 371.9))) * 24634.6345);
          vec3 microN = normalize(wnS + vec3((h1 - 0.5) * 1.5, 0.18 + 0.55 * h2, (h2 - 0.5) * 1.5));
          vec3 H = normalize(Vw + uSunDir);
          float spec = pow(max(dot(microN, H), 0.0), 42.0);
          float sunSide = smoothstep(-0.05, 0.4, dot(wnS, uSunDir));
          float glintAmt = step(0.72, h3) * (0.4 + 0.6 * h1);
          totalEmissiveRadiance += vec3(1.0, 0.95, 0.86) * (glintAmt * spec * sunSide * uSparkle * 2.4) * (1.0 - slopeRockS);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'alpine-terrain-lot10-v1';
  return { mat, sparkle: sparkleRef };
}
