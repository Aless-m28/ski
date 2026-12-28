import { MASSIFS, WORLD } from '../world/WorldConfig';
import { clamp, smoothstep } from '../world/Random';
import type { Heightfield } from '../world/Heightfield';

/** Repere logique de la carte (px). */
export const MAP_SIZE = 720;
/** Resolution de la grille de relief : 1024 (au lieu de 200) pour un zoom x6 net. */
export const MAP_GRID = 1024;
/** Taille reelle de l'image de fond (px) : 2048 pour rester net a x6. */
export const MAP_BASE_PX = 2048;

/**
 * Fond de carte topographique : relief ombre (rampe hypsometrique, lacs).
 * Calcule une seule fois.
 */
export function buildMapBase(hf: Heightfield): HTMLCanvasElement {
    const off = document.createElement('canvas');
    off.width = MAP_GRID;
    off.height = MAP_GRID;
    const octx = off.getContext('2d')!;
    const img = octx.createImageData(MAP_GRID, MAP_GRID);
    const hs = new Float32Array(MAP_GRID * MAP_GRID);
    const lakes = new Uint8Array(MAP_GRID * MAP_GRID);
    const info = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
    const cell = WORLD.size / MAP_GRID;
    for (let j = 0; j < MAP_GRID; j++) {
      for (let i = 0; i < MAP_GRID; i++) {
        const x = -WORLD.half + (i + 0.5) * cell;
        const z = -WORLD.half + (j + 0.5) * cell;
        hf.coreAt(x, z, info);
        hs[j * MAP_GRID + i] = info.h;
        lakes[j * MAP_GRID + i] = info.lake ? 1 : 0;
      }
    }
    for (let j = 0; j < MAP_GRID; j++) {
      for (let i = 0; i < MAP_GRID; i++) {
        const h = hs[j * MAP_GRID + i];
        const hl = hs[j * MAP_GRID + Math.max(0, i - 1)];
        const hr = hs[j * MAP_GRID + Math.min(MAP_GRID - 1, i + 1)];
        const hu = hs[Math.max(0, j - 1) * MAP_GRID + i];
        const hd = hs[Math.min(MAP_GRID - 1, j + 1) * MAP_GRID + i];
        const gx = (hr - hl) / (2 * cell);
        const gz = (hd - hu) / (2 * cell);
        // Ombrage : lumiere depuis le nord-ouest.
        const shade = clamp(0.72 + (-gx * 0.7 - gz * 0.7) * 0.85, 0.25, 1.35);
        let r: number;
        let g: number;
        let b: number;
        if (lakes[j * MAP_GRID + i]) {
          r = 0.42;
          g = 0.64;
          b = 0.84;
        } else {
          // Rampe hypsometrique : vallee verte -> foret -> roche -> neige.
          const t1 = smoothstep(700, 1500, h);
          const t2 = smoothstep(1900, 2800, h);
          const t3 = smoothstep(2900, 3900, h);
          r = 0.36 + 0.2 * t1 + 0.2 * t2 + 0.24 * t3;
          g = 0.5 + 0.06 * t1 + 0.08 * t2 + 0.2 * t3;
          b = 0.38 + 0.06 * t1 + 0.1 * t2 + 0.24 * t3;
          r *= shade;
          g *= shade;
          b *= shade;
        }
        const o = (j * MAP_GRID + i) * 4;
        img.data[o] = clamp(r, 0, 1) * 255;
        img.data[o + 1] = clamp(g, 0, 1) * 255;
        img.data[o + 2] = clamp(b, 0, 1) * 255;
        img.data[o + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    const base = document.createElement('canvas');
    base.width = MAP_BASE_PX;
    base.height = MAP_BASE_PX;
    const bctx = base.getContext('2d')!;
    bctx.imageSmoothingEnabled = true;
    bctx.drawImage(off, 0, 0, MAP_BASE_PX, MAP_BASE_PX);
    return base;
}

/**
 * Copie du fond avec les annotations fixes (noms des massifs, echelle, nord).
 * Utilisee seulement pour la vue globale : en zoom, les libelles fixes
 * grossiraient avec l'image, la carte zoomee n'affiche que le relief pur et
 * dessine ses libelles a taille constante.
 */
export function buildMapLabels(relief: HTMLCanvasElement): HTMLCanvasElement {
    const base = document.createElement('canvas');
    base.width = MAP_BASE_PX;
    base.height = MAP_BASE_PX;
    const bctx = base.getContext('2d')!;
    bctx.imageSmoothingEnabled = true;
    bctx.drawImage(relief, 0, 0);
    // Annotations dessinees dans le repere logique (0..MAP_SIZE) puis agrandies.
    const k = MAP_BASE_PX / MAP_SIZE;
    bctx.scale(k, k);

    // Noms des massifs.
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    for (const m of MASSIFS) {
      const px = ((m.x + WORLD.half) / WORLD.size) * MAP_SIZE;
      const py = ((m.z + WORLD.half) / WORLD.size) * MAP_SIZE;
      bctx.font = '600 13px system-ui, sans-serif';
      bctx.lineWidth = 3.5;
      bctx.strokeStyle = 'rgba(15, 25, 45, 0.75)';
      bctx.strokeText(m.name, px, py - 4);
      bctx.fillStyle = '#ffffff';
      bctx.fillText(m.name, px, py - 4);
    }
    // Echelle (10 km) et fleche du nord.
    const km10 = (10000 / WORLD.size) * MAP_SIZE;
    bctx.fillStyle = 'rgba(10, 18, 34, 0.72)';
    bctx.fillRect(18, MAP_SIZE - 46, 132, 30);
    bctx.strokeStyle = '#ffffff';
    bctx.lineWidth = 2;
    bctx.beginPath();
    bctx.moveTo(28, MAP_SIZE - 24);
    bctx.lineTo(28 + km10, MAP_SIZE - 24);
    bctx.stroke();
    bctx.fillStyle = '#ffffff';
    bctx.font = '600 12px system-ui, sans-serif';
    bctx.textAlign = 'left';
    bctx.fillText('10 km', 36 + km10, MAP_SIZE - 24);
    bctx.textAlign = 'center';
    bctx.beginPath();
    bctx.moveTo(MAP_SIZE - 34, 22);
    bctx.lineTo(MAP_SIZE - 44, 44);
    bctx.lineTo(MAP_SIZE - 34, 38);
    bctx.lineTo(MAP_SIZE - 24, 44);
    bctx.closePath();
    bctx.fill();
    bctx.fillText('N', MAP_SIZE - 34, 58);

    return base;
}
