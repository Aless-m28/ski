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

    // Stations, villages et remontees : icones et noms lisibles a petite taille.
    const toMini = (x: number, z: number): { x: number; y: number } => ({
      x: R + ((x - m.x) / this.span) * S,
      y: R + ((z - m.z) / this.span) * S,
    });
    const inside = (p: { x: number; y: number }, pad = 14): boolean => Math.hypot(p.x - R, p.y - R) < R - pad;
    // Anti-chevauchement des noms : chaque etiquette reserve son rectangle.
    const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const free = (x0: number, y0: number, x1: number, y1: number): boolean => {
      for (const r of placed) {
        if (x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0) return false;
      }
      return true;
    };
    /** Noms seulement pour les elements proches du joueur (lisibilite a 140 px). */
    const labelNear = this.span * 0.3;
    if (this.map.layers.lifts) {
      ctx.save();
      for (const l of this.map.lifts) {
        const a = toMini(l.bottom.x, l.bottom.z);
        const b = toMini(l.top.x, l.top.z);
        if (!inside(a, 2) && !inside(b, 2)) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = 'rgba(6, 16, 30, 0.85)';
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.strokeStyle = '#38e8ff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.setLineDash([]);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        // Nom affiche seulement si la remontee est proche du joueur (zoom / proximite).
        const dLift = Math.max(Math.hypot(l.bottom.x - m.x, l.bottom.z - m.z), Math.hypot(l.top.x - m.x, l.top.z - m.z));
        if (!inside(mid, 26) || dLift > labelNear * 1.6) continue;
        const short = l.name.length > 14 ? `${l.name.slice(0, 13)}…` : l.name;
        ctx.font = '600 8.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(short).width;
        if (!free(mid.x - tw / 2 - 2, mid.y - 7, mid.x + tw / 2 + 2, mid.y + 5)) continue;
        placed.push({ x0: mid.x - tw / 2 - 2, y0: mid.y - 7, x1: mid.x + tw / 2 + 2, y1: mid.y + 5 });
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(6, 16, 30, 0.92)';
        ctx.strokeText(short, mid.x, mid.y - 1);
        ctx.fillStyle = '#c9f6ff';
        ctx.fillText(short, mid.x, mid.y - 1);
      }
      ctx.restore();
    }
    if (this.map.layers.stations) {
      ctx.save();
      for (const r of this.map.resorts) {
        const p = toMini(r.x, r.z);
        if (!inside(p, 16)) continue;
        // Icône maison dans une pastille.
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(6, 16, 30, 0.82)';
        ctx.fill();
        ctx.strokeStyle = '#ffcf7a';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p.x - 4.5, p.y + 3.5);
        ctx.lineTo(p.x - 4.5, p.y - 1);
        ctx.lineTo(p.x, p.y - 5);
        ctx.lineTo(p.x + 4.5, p.y - 1);
        ctx.lineTo(p.x + 4.5, p.y + 3.5);
        ctx.closePath();
        ctx.fillStyle = '#ffcf7a';
        ctx.fill();
        // Nom de station : seulement si proche et sans chevauchement.
        const dSt = Math.hypot(r.x - m.x, r.z - m.z);
        if (dSt > labelNear * 2.2) continue;
        const short = r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name;
        ctx.font = '700 9px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const twS = ctx.measureText(short).width;
        if (!free(p.x - twS / 2 - 2, p.y + 9, p.x + twS / 2 + 2, p.y + 22)) continue;
        placed.push({ x0: p.x - twS / 2 - 2, y0: p.y + 9, x1: p.x + twS / 2 + 2, y1: p.y + 22 });
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = 'rgba(6, 16, 30, 0.94)';
        ctx.strokeText(short, p.x, p.y + 10);
        ctx.fillStyle = '#ffe9c4';
        ctx.fillText(short, p.x, p.y + 10);
      }
      ctx.restore();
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
