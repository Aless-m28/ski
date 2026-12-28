import { MAP_SIZE } from './MapBase';
import { WORLD } from '../world/WorldConfig';
import type { MapView } from './MapView';

/** Mini-carte optionnelle en jeu (touche N) : extrait de la carte autour du joueur. */
export class Minimap {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly disc: HTMLElement;
  /** Largeur du extrait affiche, en metres. */
  span = 2400;

  constructor(private readonly map: MapView) {
    this.root = document.getElementById('minimap') as HTMLElement;
    this.canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.disc = document.getElementById('minimap-disc') as HTMLElement;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponible pour la mini-carte');
    this.ctx = ctx;
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  update(m: { x: number; z: number; yaw: number }, target: { x: number; z: number } | null): void {
    const ctx = this.ctx;
    const S = this.canvas.width;
    const R = S / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath();
    ctx.arc(R, R, R - 2, 0, Math.PI * 2);
    ctx.clip();

    const base = this.map.baseCanvas();
    const pxPerM = MAP_SIZE / WORLD.size;
    const crop = Math.max(8, this.span * pxPerM);
    const cxMap = ((m.x + WORLD.half) / WORLD.size) * MAP_SIZE;
    const cyMap = ((m.z + WORLD.half) / WORLD.size) * MAP_SIZE;
    const sx = (cxMap - crop / 2) * (base.width / MAP_SIZE);
    const sy = (cyMap - crop / 2) * (base.height / MAP_SIZE);
    const sw = crop * (base.width / MAP_SIZE);
    const sh = crop * (base.height / MAP_SIZE);
    ctx.fillStyle = '#0b1a2c';
    ctx.fillRect(0, 0, S, S);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(base, sx, sy, sw, sh, 0, 0, S, S);

    const layer = this.map.trailLayerCanvas();
    if (layer) {
      const f = layer.width / MAP_SIZE;
      ctx.globalAlpha = 0.95;
      ctx.drawImage(layer, sx * f, sy * f, sw * f, sh * f, 0, 0, S, S);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    const toScreen = (x: number, z: number): { x: number; y: number } => ({
      x: R + ((x - m.x) / this.span) * S,
      y: R + ((z - m.z) / this.span) * S,
    });

    // Destination guidee : pastille cyan, clampee sur le bord si hors cadre.
    if (target) {
      const p = toScreen(target.x, target.z);
      let dx = p.x - R;
      let dy = p.y - R;
      const d = Math.hypot(dx, dy);
      const lim = R - 12;
      if (d > lim) {
        dx = (dx / d) * lim;
        dy = (dy / d) * lim;
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(R + dx, R + dy, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#38e8ff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#06182a';
      ctx.stroke();
      ctx.restore();
    }

    // Joueur au centre, fleche orientee selon le cap.
    ctx.save();
    ctx.translate(R, R);
    ctx.rotate(Math.atan2(Math.sin(m.yaw), -Math.cos(m.yaw)));
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.fillStyle = '#ff7a1a';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#24140a';
    ctx.stroke();
    ctx.restore();

    // Nord.
    ctx.save();
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(6, 16, 30, 0.9)';
    ctx.strokeText('N', R, 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('N', R, 5);
    ctx.restore();

    if (this.disc) this.disc.textContent = `${(this.span / 1000).toFixed(1)} km`;
  }
}
