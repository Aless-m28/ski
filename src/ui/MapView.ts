import type { Heightfield } from '../world/Heightfield';
import { MASSIFS, WORLD } from '../world/WorldConfig';
import { clamp, smoothstep } from '../world/Random';

const MAP_SIZE = 720;
const GRID = 200;

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element carte manquant : #${id}`);
  return e;
}

interface MarkerData {
  x: number;
  z: number;
  yaw: number;
  altitude: number;
  massif: string;
}

/** Carte topographique du domaine (touche M) : relief ombre, massifs, position du skieur. */
export class MapView {
  visible = false;
  private readonly root = el('map');
  private readonly canvas = el('map-canvas') as HTMLCanvasElement;
  private readonly posEl = el('map-pos');
  private readonly ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null;
  private marker: MarkerData | null = null;

  constructor(
    private readonly hf: Heightfield,
    private readonly onClose: () => void,
  ) {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponible pour la carte');
    this.ctx = ctx;
    el('btn-map-close').addEventListener('click', () => this.onClose());
  }

  open(): void {
    if (!this.base) this.buildBase();
    this.root.classList.remove('hidden');
    this.visible = true;
    this.draw();
  }

  close(): void {
    this.root.classList.add('hidden');
    this.visible = false;
  }

  updateMarker(data: MarkerData): void {
    this.marker = data;
    if (this.visible) this.draw();
  }

  private buildBase(): void {
    const off = document.createElement('canvas');
    off.width = GRID;
    off.height = GRID;
    const octx = off.getContext('2d')!;
    const img = octx.createImageData(GRID, GRID);
    const hs = new Float32Array(GRID * GRID);
    const lakes = new Uint8Array(GRID * GRID);
    const info = { h: 0, lake: false, massifIdx: -1, massifD: 1, ridge: 0, glacier: 0 };
    const cell = WORLD.size / GRID;
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const x = -WORLD.half + (i + 0.5) * cell;
        const z = -WORLD.half + (j + 0.5) * cell;
        this.hf.coreAt(x, z, info);
        hs[j * GRID + i] = info.h;
        lakes[j * GRID + i] = info.lake ? 1 : 0;
      }
    }
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const h = hs[j * GRID + i];
        const hl = hs[j * GRID + Math.max(0, i - 1)];
        const hr = hs[j * GRID + Math.min(GRID - 1, i + 1)];
        const hu = hs[Math.max(0, j - 1) * GRID + i];
        const hd = hs[Math.min(GRID - 1, j + 1) * GRID + i];
        const gx = (hr - hl) / (2 * cell);
        const gz = (hd - hu) / (2 * cell);
        // Ombrage : lumiere depuis le nord-ouest.
        const shade = clamp(0.72 + (-gx * 0.7 - gz * 0.7) * 0.85, 0.25, 1.35);
        let r: number;
        let g: number;
        let b: number;
        if (lakes[j * GRID + i]) {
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
        const o = (j * GRID + i) * 4;
        img.data[o] = clamp(r, 0, 1) * 255;
        img.data[o + 1] = clamp(g, 0, 1) * 255;
        img.data[o + 2] = clamp(b, 0, 1) * 255;
        img.data[o + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    const base = document.createElement('canvas');
    base.width = MAP_SIZE;
    base.height = MAP_SIZE;
    const bctx = base.getContext('2d')!;
    bctx.imageSmoothingEnabled = true;
    bctx.drawImage(off, 0, 0, MAP_SIZE, MAP_SIZE);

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

    this.base = base;
  }

  private draw(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    if (this.base) ctx.drawImage(this.base, 0, 0);
    // Cadre : domaine.
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, MAP_SIZE - 2, MAP_SIZE - 2);

    const m = this.marker;
    if (m) {
      const px = ((m.x + WORLD.half) / WORLD.size) * MAP_SIZE;
      const py = ((m.z + WORLD.half) / WORLD.size) * MAP_SIZE;
      const fx = Math.sin(m.yaw);
      const fz = Math.cos(m.yaw);
      ctx.save();
      ctx.translate(px, py);
      // halo
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 120, 40, 0.25)';
      ctx.fill();
      ctx.rotate(Math.atan2(fz, fx));
      // triangle oriente selon la visee (repere carte : +x vers l'est, +y vers le sud)
      ctx.beginPath();
      ctx.moveTo(13, 0);
      ctx.lineTo(-8, 8);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-8, -8);
      ctx.closePath();
      ctx.fillStyle = '#ff7a1a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#24140a';
      ctx.stroke();
      ctx.restore();
      this.posEl.textContent = `${m.massif} · ${Math.round(m.altitude).toLocaleString('fr-FR')} m · X ${Math.round(m.x)} / Z ${Math.round(m.z)}`;
    }
  }
}
