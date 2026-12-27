import * as THREE from 'three';
import { mulberry32 } from '../world/Random';

/**
 * Texture procedurale de neige (grain fin, petites bosses, cristaux).
 * Multipliee par la couleur par sommet du terrain.
 */
export function createSnowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const rnd = mulberry32(99173);
  const data = img.data;

  // Champ de grain multi-echelle (bruit de valeur simple, bouclable).
  const grid = 32;
  const coarse = new Float32Array(grid * grid);
  for (let i = 0; i < coarse.length; i++) coarse[i] = rnd();

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * grid;
      const gy = (y / size) * grid;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const fx = gx - x0;
      const fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const g = (ix: number, iy: number) => coarse[(iy % grid) * grid + (ix % grid)];
      const c00 = g(x0, y0);
      const c10 = g(x0 + 1, y0);
      const c01 = g(x0, y0 + 1);
      const c11 = g(x0 + 1, y0 + 1);
      const smooth = c00 * (1 - sx) * (1 - sy) + c10 * sx * (1 - sy) + c01 * (1 - sx) * sy + c11 * sx * sy;
      const grain = (rnd() - 0.5) * 0.05;
      // stries legeres du vent
      const streak = Math.sin((x * 0.055 + y * 0.02) + smooth * 6.0) * 0.012;
      const v = 0.935 + (smooth - 0.5) * 0.07 + grain + streak;
      const k = Math.max(0, Math.min(255, Math.round(v * 255)));
      const o = (y * size + x) * 4;
      data[o] = k - 2;
      data[o + 1] = k;
      data[o + 2] = Math.min(255, k + 4);
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Quelques cristaux plus brillants.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 420; i++) {
    const px = Math.floor(rnd() * size);
    const py = Math.floor(rnd() * size);
    ctx.fillStyle = `rgba(255,255,255,${0.04 + rnd() * 0.07})`;
    ctx.fillRect(px, py, 1 + (rnd() > 0.8 ? 1 : 0), 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
