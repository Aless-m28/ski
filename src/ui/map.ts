/** Carte interactive du domaine : relief, calques, recherche, téléportation et GPS. */
import { clamp, heightAt, lerp } from '../game/terrain';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  domainPois,
  nearestTrail,
  pointSegmentDistance,
  searchPois,
  trailPointAt,
  type Difficulty,
  type DomainData,
  type DomainPoi,
  type GpsDestination,
  type Lift,
} from '../game/domain';

export interface TeleportTarget {
  x: number;
  z: number;
  yaw?: number;
  trailId?: string;
  progress?: number;
  label?: string;
}

export interface MapCallbacks {
  onTeleport: (target: TeleportTarget) => void;
  onSetGps: (poi: DomainPoi) => void;
  onClearGps: () => void;
  onClose: () => void;
}

interface ViewTransform {
  scale: number;
  ox: number;
  oy: number;
  w: number;
  h: number;
  bgW: number;
  bgH: number;
}

const LIFT_GLYPH: Record<Lift['type'], string> = { gondola: 'G', chairlift: 'S', cablecar: 'P', surface: 'K' };
const BG_W = 560;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

function rgb(a: number[], b: number[], t: number): [number, number, number] {
  return [Math.round(lerp(a[0], b[0], t)), Math.round(lerp(a[1], b[1], t)), Math.round(lerp(a[2], b[2], t))];
}

export class MapView {
  private readonly overlay: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly wrap: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly results: HTMLElement;
  private readonly info: HTMLElement;
  private readonly gpsChip: HTMLElement;
  private readonly gpsName: HTMLElement;
  private readonly pois: DomainPoi[];
  private readonly poiByKey = new Map<string, DomainPoi>();

  private layers = { trails: true, lifts: true, stations: true };
  private openState = false;
  private player = { x: 0, z: 0, yaw: 0 };
  private gps: GpsDestination | null = null;
  private selected: DomainPoi | null = null;
  private selectedTrail: { progress: number; x: number; z: number; yaw: number } | null = null;
  private view: ViewTransform = { scale: 0.4, ox: 0, oy: 0, w: 1, h: 1, bgW: BG_W, bgH: 800 };
  private bg: HTMLCanvasElement | null = null;
  private resizeObs: ResizeObserver | null = null;
  private raf = 0;

  constructor(private readonly domain: DomainData, private readonly callbacks: MapCallbacks) {
    this.overlay = document.getElementById('map-overlay') as HTMLElement;
    this.canvas = document.getElementById('map-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d');
    this.wrap = this.canvas.parentElement as HTMLElement;
    this.search = document.getElementById('map-search') as HTMLInputElement;
    this.results = document.getElementById('map-results') as HTMLElement;
    this.info = document.getElementById('map-info') as HTMLElement;
    this.gpsChip = document.getElementById('map-current-gps') as HTMLElement;
    this.gpsName = document.getElementById('map-gps-name') as HTMLElement;
    this.pois = domainPois(domain);
    for (const poi of this.pois) this.poiByKey.set(`${poi.kind}:${poi.id}`, poi);

    this.bind();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => {
        if (this.openState) this.resizeAndDraw();
      });
      this.resizeObs.observe(this.wrap);
    }
  }

  private bind(): void {
    (document.getElementById('map-close') as HTMLButtonElement).addEventListener('click', () => this.callbacks.onClose());
    this.overlay.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlay) this.callbacks.onClose();
    });

    for (const button of document.querySelectorAll<HTMLButtonElement>('#map-layers [data-layer]')) {
      button.addEventListener('click', () => {
        const layer = button.dataset.layer as keyof typeof this.layers | undefined;
        if (!layer || !(layer in this.layers)) return;
        this.layers[layer] = !this.layers[layer];
        button.classList.toggle('active', this.layers[layer]);
        this.draw();
      });
    }

    this.canvas.addEventListener('click', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      this.pickAt(px, py);
    });

    this.search.addEventListener('input', () => this.renderResults());
    this.search.addEventListener('focus', () => this.renderResults());
    this.search.addEventListener('keydown', (e) => {
      if (e.code === 'Enter') {
        e.preventDefault();
        const first = this.results.querySelector<HTMLButtonElement>('.map-result');
        if (first) first.click();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (this.results.classList.contains('open')) this.hideResults();
        else this.callbacks.onClose();
      }
    });

    this.results.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.map-result');
      if (!btn) return;
      const poi = this.poiByKey.get(btn.dataset.key ?? '');
      if (!poi) return;
      this.hideResults();
      this.selectPoi(poi, null);
    });

    this.info.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!target || !this.selected) return;
      if (target.id === 'map-btn-teleport') this.teleportSelected();
      else if (target.id === 'map-btn-gps') {
        const poi = this.selected;
        this.callbacks.onSetGps(poi);
      }
    });

    (document.getElementById('map-gps-clear') as HTMLButtonElement).addEventListener('click', () => {
      this.callbacks.onClearGps();
    });

    window.addEventListener('keydown', (e) => {
      if (!this.openState) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.callbacks.onClose();
      } else if (e.code === 'KeyM' && e.target !== this.search) {
        e.preventDefault();
        this.callbacks.onClose();
      }
    });
    window.addEventListener('resize', () => {
      if (this.openState) this.resizeAndDraw();
    });
  }

  // ── Ouverture / fermeture ─────────────────────────────────────────────────

  open(): void {
    this.openState = true;
    this.overlay.classList.add('open');
    this.overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('map-open');
    this.hideResults();
    this.search.value = '';
    this.renderInfo();
    this.updateGpsChip();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      this.resizeAndDraw();
      window.setTimeout(() => {
        if (this.openState) this.resizeAndDraw();
      }, 60);
    });
  }

  close(): void {
    this.openState = false;
    this.overlay.classList.remove('open');
    this.overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('map-open');
    this.hideResults();
    cancelAnimationFrame(this.raf);
  }

  isOpen(): boolean {
    return this.openState;
  }

  setPlayer(x: number, z: number, yaw: number): void {
    this.player = { x, z, yaw };
    if (this.openState) this.draw();
  }

  setGps(dest: GpsDestination | null): void {
    this.gps = dest;
    this.updateGpsChip();
    if (this.openState) this.draw();
  }

  private updateGpsChip(): void {
    if (this.gps) {
      this.gpsChip.classList.remove('hidden');
      this.gpsName.textContent = this.gps.name;
    } else {
      this.gpsChip.classList.add('hidden');
      this.gpsName.textContent = '—';
    }
  }

  // ── Projection & dimensions ───────────────────────────────────────────────

  private resizeAndDraw(): void {
    if (!this.openState) return;
    const w = this.wrap.clientWidth;
    const h = this.wrap.clientHeight;
    if (w < 10 || h < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    const b = this.domain.bounds;
    const bw = b.maxX - b.minX;
    const bh = b.maxZ - b.minZ;
    const pad = 14;
    const scale = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh);
    const ox = (w - bw * scale) / 2;
    const oy = (h - bh * scale) / 2;
    this.view = { scale, ox, oy, w, h, bgW: bw * scale, bgH: bh * scale };
    this.draw();
  }

  private px(x: number): number {
    return this.view.ox + (x - this.domain.bounds.minX) * this.view.scale;
  }

  private pz(z: number): number {
    return this.view.oy + (z - this.domain.bounds.minZ) * this.view.scale;
  }

  private worldAt(px: number, py: number): { x: number; z: number } {
    return {
      x: this.domain.bounds.minX + (px - this.view.ox) / this.view.scale,
      z: this.domain.bounds.minZ + (py - this.view.oy) / this.view.scale,
    };
  }

  // ── Fond de relief (généré une fois) ──────────────────────────────────────

  private buildBackground(): HTMLCanvasElement {
    const b = this.domain.bounds;
    const bw = b.maxX - b.minX;
    const bh = b.maxZ - b.minZ;
    const W = BG_W;
    const H = Math.round((BG_W * bh) / bw);
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const nx = 72;
    const nz = Math.max(40, Math.round((nx * bh) / bw));
    const heights = new Float32Array((nx + 1) * (nz + 1));
    let minH = Infinity;
    let maxH = -Infinity;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const h = heightAt(b.minX + (i / nx) * bw, b.minZ + (j / nz) * bh);
        heights[j * (nx + 1) + i] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
    const cw = W / nx;
    const ch = H / nz;
    const dxW = bw / nx;
    const dzW = bh / nz;
    const low: [number, number, number] = [15, 42, 66];
    const midColor: [number, number, number] = [36, 82, 112];
    const high: [number, number, number] = [214, 230, 242];
    const hAt = (i: number, j: number): number => heights[clamp(j, 0, nz) * (nx + 1) + clamp(i, 0, nx)];
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const h = hAt(i, j);
        const t = clamp((h - minH) / Math.max(1, maxH - minH), 0, 1);
        const bump = 0.5 + 0.5 * Math.sin(i * 1.7 + j * 2.3);
        const col = t < 0.5 ? rgb(low, midColor, t * 2) : rgb(midColor, high, (t - 0.5) * 2 + bump * 0.05);
        // Ombrage : lumière venue du haut-gauche.
        const dhdx = (hAt(i + 1, j) - hAt(i - 1, j)) / (2 * dxW);
        const dhdz = (hAt(i, j + 1) - hAt(i, j - 1)) / (2 * dzW);
        const shade = clamp(0.5 + (-dhdx * 0.75 - dhdz * 0.45) * 0.9, 0.22, 0.86);
        const k = 0.7 + shade * 0.62;
        ctx.fillStyle = `rgb(${Math.min(255, Math.round(col[0] * k))},${Math.min(255, Math.round(col[1] * k))},${Math.min(255, Math.round(col[2] * k))})`;
        ctx.fillRect(i * cw - 0.4, j * ch - 0.4, cw + 0.8, ch + 0.8);
      }
    }
    // Voile pour harmoniser avec l'interface.
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(10, 28, 48, 0.08)');
    grad.addColorStop(1, 'rgba(8, 22, 38, 0.3)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    return canvas;
  }

  // ── Dessin ────────────────────────────────────────────────────────────────

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const dpr = this.canvas.width / Math.max(1, this.view.w);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h, ox, oy, bgW, bgH, scale } = this.view;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#081a2c';
    ctx.fillRect(0, 0, w, h);

    if (!this.bg) this.bg = this.buildBackground();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.bg, ox, oy, bgW, bgH);

    // Contour du domaine.
    ctx.strokeStyle = 'rgba(160, 205, 240, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, bgW - 1, bgH - 1);

    const trailWidth: Record<Difficulty, number> = { green: 1.5, blue: 1.7, red: 1.7, black: 1.8, yellow: 1.5 };
    if (this.layers.trails) {
      for (const diff of DIFFICULTY_ORDER) {
        if (diff === 'black' && this.selected?.kind === 'trail' && this.selectedTrail) continue;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        for (const trail of this.domain.trails) {
          if (trail.difficulty !== diff) continue;
          if (this.selected?.kind === 'trail' && this.selected.id === trail.id) continue;
          ctx.beginPath();
          for (let i = 0; i < trail.points.length; i++) {
            const p = trail.points[i];
            const x = this.px(p.x);
            const y = this.pz(p.z);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = diff === 'black' ? 'rgba(8, 12, 18, 0.92)' : DIFFICULTIES[diff].color;
          ctx.lineWidth = Math.max(1.1, trailWidth[diff] * Math.min(1.25, scale * 3.4));
          ctx.stroke();
        }
      }
    }

    // Piste sélectionnée : halo blanc + couleur.
    if (this.selected?.kind === 'trail' && this.layers.trails) {
      const trail = this.selected.trail;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < trail.points.length; i++) {
        const p = trail.points[i];
        if (i === 0) ctx.moveTo(this.px(p.x), this.pz(p.z));
        else ctx.lineTo(this.px(p.x), this.pz(p.z));
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 5.5;
      ctx.stroke();
      ctx.strokeStyle = DIFFICULTIES[trail.difficulty].color === '#18202b' ? '#2b3644' : DIFFICULTIES[trail.difficulty].color;
      ctx.lineWidth = 2.8;
      ctx.stroke();
    }

    // Remontées.
    if (this.layers.lifts) {
      for (const lift of this.domain.lifts) {
        const isSel = this.selected?.kind === 'lift' && this.selected.id === lift.id;
        const bx = this.px(lift.base.x);
        const by = this.pz(lift.base.z);
        const tx = this.px(lift.top.x);
        const ty = this.pz(lift.top.z);
        ctx.save();
        ctx.lineCap = 'round';
        if (isSel) {
          ctx.strokeStyle = 'rgba(255,255,255,0.85)';
          ctx.lineWidth = 5;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        }
        ctx.strokeStyle = lift.type === 'surface' ? '#ffd166' : '#ffe9bd';
        ctx.lineWidth = isSel ? 2.6 : 1.8;
        ctx.setLineDash(lift.type === 'surface' ? [3, 3] : [6, 4]);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.restore();
        // Gare de départ + gare d'arrivée.
        ctx.beginPath();
        ctx.arc(bx, by, isSel ? 6 : 4.6, 0, Math.PI * 2);
        ctx.fillStyle = '#0a1c2f';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffd166';
        ctx.stroke();
        ctx.fillStyle = '#ffd166';
        ctx.font = '800 7px "Manrope", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(LIFT_GLYPH[lift.type], bx, by + 0.5);
        ctx.fillStyle = lift.color;
        ctx.fillRect(tx - 3.2, ty - 3.2, 6.4, 6.4);
      }
    }

    // Stations et sommets.
    if (this.layers.stations) {
      for (const s of this.domain.summits) {
        const x = this.px(s.x);
        const y = this.pz(s.z);
        const sel = this.selected?.kind === 'summit' && this.selected.id === s.id;
        ctx.beginPath();
        ctx.moveTo(x, y - 8);
        ctx.lineTo(x + 7.5, y + 5);
        ctx.lineTo(x - 7.5, y + 5);
        ctx.closePath();
        ctx.fillStyle = sel ? '#ffb066' : '#f4f9ff';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#0c2238';
        ctx.stroke();
        ctx.font = '700 9.5px "Manrope", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(6,18,32,0.85)';
        ctx.strokeText(s.name, x, y + 8);
        ctx.fillStyle = '#eaf4ff';
        ctx.fillText(s.name, x, y + 8);
      }
      for (const st of this.domain.stations) {
        const x = this.px(st.x);
        const y = this.pz(st.z);
        const sel = this.selected?.kind === 'station' && this.selected.id === st.id;
        ctx.beginPath();
        ctx.arc(x, y, sel ? 12 : 9.5, 0, Math.PI * 2);
        ctx.fillStyle = st.color;
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        // Petite maison.
        ctx.fillStyle = '#06131f';
        ctx.beginPath();
        ctx.moveTo(x - 4.6, y + 0.4);
        ctx.lineTo(x, y - 4.4);
        ctx.lineTo(x + 4.6, y + 0.4);
        ctx.lineTo(x + 4.6, y + 4);
        ctx.lineTo(x - 4.6, y + 4);
        ctx.closePath();
        ctx.fill();
        ctx.font = '800 11.5px "Manrope", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(6,18,32,0.9)';
        ctx.strokeText(st.name, x, y + 12);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(st.name, x, y + 12);
      }
    }

    // Trace GPS.
    const playerX = this.px(this.player.x);
    const playerY = this.pz(this.player.z);
    if (this.gps) {
      const gx = this.px(this.gps.x);
      const gy = this.pz(this.gps.z);
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 138, 61, 0.95)';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(playerX, playerY);
      ctx.lineTo(gx, gy);
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(gx, gy, 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 138, 61, 0.28)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ff9a55';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(gx, gy, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd0ae';
      ctx.fill();
    }

    // Point de sélection sur une piste.
    if (this.selected?.kind === 'trail' && this.selectedTrail) {
      const sx = this.px(this.selectedTrail.x);
      const sy = this.pz(this.selectedTrail.z);
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    // Joueur : flèche orange.
    const dx = Math.sin(this.player.yaw);
    const dz = Math.cos(this.player.yaw);
    const tipX = playerX + dx * 11;
    const tipY = playerY + dz * 11;
    const backX = playerX - dx * 7;
    const backY = playerY - dz * 7;
    const perpX = dz * 6;
    const perpY = -dx * 6;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(backX + perpX, backY + perpY);
    ctx.lineTo(backX - perpX, backY - perpY);
    ctx.closePath();
    ctx.fillStyle = '#ff7a3d';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(playerX, playerY, 15, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 122, 61, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // ── Sélection & info ──────────────────────────────────────────────────────

  private pickAt(px: number, py: number): void {
    const tol = 1 / Math.max(0.05, this.view.scale);
    const world = this.worldAt(px, py);
    // 1. Stations / sommets.
    if (this.layers.stations) {
      let best: { poi: DomainPoi; d: number } | null = null;
      for (const poi of this.pois) {
        if (poi.kind !== 'station' && poi.kind !== 'summit') continue;
        const dx = (poi.x - world.x) * this.view.scale;
        const dy = (poi.z - world.z) * this.view.scale;
        const d = Math.hypot(dx, dy);
        if (d <= 15 && (!best || d < best.d)) best = { poi, d };
      }
      if (best) {
        this.selectPoi(best.poi, null);
        return;
      }
    }
    // 2. Remontées.
    if (this.layers.lifts) {
      let best: { poi: DomainPoi; d: number } | null = null;
      for (const poi of this.pois) {
        if (poi.kind !== 'lift') continue;
        const l = poi.lift;
        const dWorld = pointSegmentDistance(world.x, world.z, l.base.x, l.base.z, l.top.x, l.top.z);
        const dPx = dWorld * this.view.scale;
        if (dPx <= 9 && (!best || dPx < best.d)) best = { poi, d: dPx };
      }
      if (best) {
        this.selectPoi(best.poi, null);
        return;
      }
    }
    // 3. Pistes.
    if (this.layers.trails) {
      const hit = nearestTrail(this.domain, world.x, world.z, undefined, 9 * tol);
      if (hit) {
        const poi = this.poiByKey.get(`trail:${hit.trail.id}`);
        if (poi) {
          const a = hit.trail.points[Math.max(0, hit.index - 1)];
          const b = hit.trail.points[Math.min(hit.trail.points.length - 1, hit.index)];
          const yaw = Math.atan2(b.x - a.x, b.z - a.z);
          this.selectPoi(poi, { progress: hit.progress, x: hit.x, z: hit.z, yaw });
          return;
        }
      }
    }
    // Clic dans le vide : garder la sélection courante.
  }

  private selectPoi(poi: DomainPoi, trailHit: { progress: number; x: number; z: number; yaw: number } | null): void {
    this.selected = poi;
    this.selectedTrail = null;
    if (poi.kind === 'trail') {
      if (trailHit) this.selectedTrail = trailHit;
      else {
        const p = trailPointAt(poi.trail, 0.025);
        this.selectedTrail = { progress: 0.025, x: p.x, z: p.z, yaw: p.yaw };
      }
    }
    this.renderInfo();
    this.draw();
  }

  private renderInfo(): void {
    const poi = this.selected;
    if (!poi) {
      this.info.innerHTML =
        '<b>Explorez le domaine</b><p>Touchez une piste, une remontée, une station ou un sommet. Utilisez la recherche pour trouver un nom.</p>';
      return;
    }
    let extra = '';
    let teleportLabel = 'Se téléporter';
    let gpsLabel = 'GPS vers ici';
    if (poi.kind === 'trail') {
      const t = poi.trail;
      const lift = this.domain.liftById[t.liftId];
      extra = `Départ : ${t.startName}. Arrivée : ${t.endName}. Remontée : ${lift ? lift.name : '—'}.`;
      teleportLabel = 'Se téléporter ici';
      gpsLabel = 'GPS vers l’arrivée';
    } else if (poi.kind === 'lift') {
      const l = poi.lift;
      const secs = Math.round(l.duration);
      extra = `Trajet ≈ ${Math.floor(secs / 60)} min ${String(secs % 60).padStart(2, '0')} s. ${l.trailIds.length} piste${l.trailIds.length > 1 ? 's' : ''} desservie${l.trailIds.length > 1 ? 's' : ''}.`;
      teleportLabel = 'Aller à la gare';
      gpsLabel = 'GPS vers la gare';
    } else if (poi.kind === 'station') {
      extra = `${poi.station.tagline} Altitude ${poi.station.altitude} m.`;
      gpsLabel = 'GPS vers la station';
    } else {
      extra = `${poi.summit.altitude} m. Rejoignez le sommet à ski ou par la remontée ${this.domain.liftById[poi.summit.liftId]?.name ?? ''}.`;
      gpsLabel = 'GPS vers le sommet';
    }
    this.info.innerHTML = `<b><i style="background:${poi.color}"></i>${escapeHtml(poi.name)}</b>
      <p class="map-info-sub">${escapeHtml(poi.sub)}</p>
      <p>${escapeHtml(extra)}</p>
      <div class="map-info-actions">
        <button id="map-btn-teleport" class="btn btn-primary btn-mini" type="button">${escapeHtml(teleportLabel)}</button>
        <button id="map-btn-gps" class="btn btn-glass btn-mini" type="button">${escapeHtml(gpsLabel)}</button>
      </div>`;
  }

  private teleportSelected(): void {
    const poi = this.selected;
    if (!poi) return;
    if (poi.kind === 'trail') {
      const p = this.selectedTrail ?? (() => {
        const s = trailPointAt(poi.trail, 0.025);
        return { progress: 0.025, x: s.x, z: s.z, yaw: s.yaw };
      })();
      this.callbacks.onTeleport({ x: p.x, z: p.z, yaw: p.yaw, trailId: poi.trail.id, progress: p.progress, label: poi.name });
    } else if (poi.kind === 'lift') {
      const l = poi.lift;
      this.callbacks.onTeleport({
        x: l.base.x,
        z: l.base.z,
        yaw: Math.atan2(l.top.x - l.base.x, l.top.z - l.base.z),
        label: `gare · ${l.name}`,
      });
    } else {
      this.callbacks.onTeleport({ x: poi.x, z: poi.z, yaw: 0, label: poi.name });
    }
  }

  private renderResults(): void {
    const query = this.search.value.trim();
    if (!query) {
      this.hideResults();
      return;
    }
    const found = searchPois(this.pois, query, 8);
    if (found.length === 0) {
      this.results.innerHTML = '<div class="map-result" style="cursor:default;color:#93abc2">Aucun résultat</div>';
    } else {
      this.results.innerHTML = found
        .map((poi) => {
          const glyph = poi.kind === 'lift' ? '🚡' : poi.kind === 'station' ? '🏘' : poi.kind === 'summit' ? '⛰' : '⛷';
          return `<button class="map-result" type="button" data-key="${poi.kind}:${poi.id}" role="option">
            <i style="background:${poi.color}"></i>
            <span><b>${glyph} ${escapeHtml(poi.name)}</b><span>${escapeHtml(poi.sub)}</span></span>
          </button>`;
        })
        .join('');
    }
    this.results.classList.add('open');
  }

  private hideResults(): void {
    this.results.classList.remove('open');
  }
}
