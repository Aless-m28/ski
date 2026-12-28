/** Textures procédurales : relief de neige, environnement réfléchi, canvas 2D. */
import * as THREE from 'three';

function hashInt(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const xa = ((x0 % period) + period) % period;
  const xb = (xa + 1) % period;
  const ya = ((y0 % period) + period) % period;
  const yb = (ya + 1) % period;
  const a = hashInt(xa, ya, seed);
  const b = hashInt(xb, ya, seed);
  const c = hashInt(xa, yb, seed);
  const d = hashInt(xb, yb, seed);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

/** Carte de hauteur de neige sans couture (pour le bump mapping du terrain). */
export function createSnowBumpTexture(anisotropy = 8): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Ondulations de vent + grains + petites bosses.
      const n1 = periodicNoise(u, v, 5, 11);
      const n2 = periodicNoise(u, v, 12, 23);
      const n3 = periodicNoise(u, v, 28, 37);
      const n4 = periodicNoise(u, v, 64, 51);
      const ripple = Math.sin((u * 7 + v * 2 + n1 * 0.8) * Math.PI * 2) * 0.5 + 0.5;
      const h = n1 * 0.38 + n2 * 0.28 + n3 * 0.2 + n4 * 0.09 + ripple * 0.05;
      const value = Math.round(Math.min(255, Math.max(0, h * 255)));
      const i = (y * size + x) * 4;
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Ciel équirectangulaire simplifié pour l'environnement PBR (reflets du matériel). */
export function createEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.Texture();
  const sky = ctx.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#1c54b4');
  sky.addColorStop(0.32, '#5b9ae6');
  sky.addColorStop(0.46, '#cfe4f9');
  sky.addColorStop(0.5, '#f6e3cf');
  sky.addColorStop(0.53, '#dfe9f4');
  sky.addColorStop(0.72, '#eef4fb');
  sky.addColorStop(1, '#aebfd6');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 256);

  // Soleil chaud (côté droit de l'équirectangulaire, au-dessus de l'horizon).
  const sunX = 365;
  const sunY = 92;
  const glow = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 88);
  glow.addColorStop(0, 'rgba(255, 250, 235, 1)');
  glow.addColorStop(0.12, 'rgba(255, 236, 200, 0.95)');
  glow.addColorStop(0.4, 'rgba(255, 214, 160, 0.38)');
  glow.addColorStop(1, 'rgba(255, 200, 140, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(240, 0, 260, 190);

  // Bandes nuageuses douces.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  for (let i = 0; i < 7; i++) {
    const x = (i * 97 + 40) % 512;
    const y = 54 + ((i * 37) % 42);
    ctx.beginPath();
    ctx.ellipse(x, y, 56 + (i % 3) * 22, 7 + (i % 2) * 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromEquirectangular(texture).texture;
  texture.dispose();
  pmrem.dispose();
  return envMap;
}

/** Crée une texture canvas avec la fonction de dessin fournie. */
export function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  options: { anisotropy?: number; srgb?: boolean } = {},
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = options.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.anisotropy = options.anisotropy ?? 8;
  tex.needsUpdate = true;
  return tex;
}

/** Arrondi d'un rectangle (compatibilité navigateurs sans ctx.roundRect). */
export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
