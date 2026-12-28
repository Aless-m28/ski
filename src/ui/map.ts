/** Carte interactive du domaine : relief plein cadre, niveau de détail, libellés anti-collision, zones, recherche, téléportation et GPS. */
import { clamp } from '../game/terrain';
import { heightAt } from '../game/terrain';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  domainPois,
  nearestTrail,
  normalizeText,
  searchPois,
  trailPointAt,
  type DomainData,
  type DomainPoi,
  type GpsDestination,
  type Lift,
  type Trail,
} from '../game/domain';
import { ZONES, activitiesForZone, type ActivityDef, type SportZone } from '../game/activities';
import type { DisciplineId } from '../game/disciplines';
import { DISCIPLINES } from '../game/disciplines';

export interface TeleportTarget {
  x: number;
  z: number;
  yaw?: number;
  trailId?: string;
  progress?: number;
  label?: string;
  zoneId?: string;
}

export interface MapCallbacks {
  onTeleport: (target: TeleportTarget) => void;
  onStartActivity: (activityId: string) => void;
  onSetGps: (poi: DomainPoi) => void;
  onClearGps: () => void;
  onClose: () => void;
}

interface Extent {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bw: number;
  bh: number;
}

interface ViewState {
  w: number;
  h: number;
  dpr: number;
  zoom: number;
  panX: number;
  panY: number;
}

interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LabelOpts {
  font: string;
  color: string;
  stroke?: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  selected?: boolean;
  priority?: number;
}

type LayerKey = 'trails' | 'lifts' | 'stations' | 'zones';

const LIFT_GLYPH: Record<Lift['type'], string> = { gondola: 'G', chairlift: 'S', cablecar: 'P', surface: 'K' };
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
/** En dessous de ce zoom, seules les pistes majeures sont tracées. */
const ALL_TRAILS_ZOOM = 1.55;
/** En dessous de ce zoom, seuls les noms de pistes majeures (et la sélection) sont écrits. */
const TRAIL_LABEL_ZOOM = 1.3;
const BG_SIZE = 1024;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

function disciplineLabel(id: DisciplineId): string {
  return DISCIPLINES[id]?.label ?? id;
}

function zoneLabelAnchor(z: SportZone): { x: number; z: number } {
  if (z.kind === 'air' && z.landing) {
    return { x: z.start.x + (z.landing.x - z.start.x) * 0.46, z: z.start.z + (z.landing.z - z.start.z) * 0.46 };
  }
  return { x: z.center.x, z: z.center.z };
}

export class MapView {
  private readonly overlay: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly wrap: HTMLElement;
  private readonly layersBar: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly results: HTMLElement;
  private readonly info: HTMLElement;
  private readonly gpsChip: HTMLElement;
  private readonly gpsName: HTMLElement;
  private readonly pois: DomainPoi[];
  private readonly poiByKey = new Map<string, DomainPoi>();
  private readonly zoneById = new Map<string, SportZone>();
  private readonly majorTrails: Trail[];
  private readonly visibleTrails: Trail[];

  private layers: Record<LayerKey, boolean> = { trails: true, lifts: true, stations: true, zones: true };
  private openState = false;
  private player = { x: 0, z: 0, yaw: 0 };
  private gps: GpsDestination | null = null;
  private selected: DomainPoi | null = null;
  private selectedZone: SportZone | null = null;
  private selectedActivityId: string | null = null;
  private selectedTrail: { progress: number; x: number; z: number; yaw: number } | null = null;
  private discoveredZones: Set<string> | null = null;

  private extent: Extent;
  private view: ViewState = { w: 1, h: 1, dpr: 1, zoom: 1, panX: 0, panY: 0 };
  private bg: HTMLCanvasElement | null = null;
  private resizeObs: ResizeObserver | null = null;
  private raf = 0;
  private zoomInfo: HTMLElement | null = null;
  private labels: LabelRect[] = [];

  // Interaction pointeur (pan, pincement, clic).
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; panX: number; panY: number; moved: boolean } | null = null;
  private pinchStart: { dist: number; zoom: number; cx: number; cy: number } | null = null;

  constructor(private readonly domain: DomainData, private readonly callbacks: MapCallbacks) {
    this.overlay = document.getElementById('map-overlay') as HTMLElement;
    this.canvas = document.getElementById('map-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d');
    this.wrap = this.canvas.parentElement as HTMLElement;
    this.layersBar = document.getElementById('map-layers') as HTMLElement;
    this.search = document.getElementById('map-search') as HTMLInputElement;
    this.results = document.getElementById('map-results') as HTMLElement;
    this.info = document.getElementById('map-info') as HTMLElement;
    this.gpsChip = document.getElementById('map-current-gps') as HTMLElement;
    this.gpsName = document.getElementById('map-gps-name') as HTMLElement;
    this.pois = domainPois(domain);
    for (const poi of this.pois) this.poiByKey.set(`${poi.kind}:${poi.id}`, poi);
    for (const z of ZONES) this.zoneById.set(z.id, z);

    this.majorTrails = this.computeMajorTrails();
    this.visibleTrails = this.majorTrails;
    this.extent = this.computeExtent();

    this.ensureZoneUi();
    this.bind();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => {
        if (this.openState) this.resizeAndDraw();
      });
      this.resizeObs.observe(this.wrap);
    }
  }

  // ── Initialisation UI & géométrie ─────────────────────────────────────────

  /** Pistes majeures : signature, Combe du Chamois, noires et jaunes ; plafonné pour rester lisible. */
  private computeMajorTrails(): Trail[] {
    const signature = new Set(this.domain.signature);
    const major = this.domain.trails.filter(
      (t) => signature.has(t.id) || t.id === 'combe-du-chamois' || t.difficulty === 'black' || t.difficulty === 'yellow',
    );
    const rest = this.domain.trails
      .filter((t) => !major.includes(t) && t.difficulty === 'red')
      .sort((a, b) => b.drop - a.drop);
    const out = [...major];
    for (const t of rest) {
      if (out.length >= 42) break;
      out.push(t);
    }
    return out;
  }

  private computeExtent(): Extent {
    const b = this.domain.bounds;
    let minX = b.minX;
    let maxX = b.maxX;
    let minZ = b.minZ;
    let maxZ = b.maxZ;
    for (const z of ZONES) {
      const pad = z.radius + 34;
      minX = Math.min(minX, z.center.x - pad);
      maxX = Math.max(maxX, z.center.x + pad);
      minZ = Math.min(minZ, z.center.z - pad);
      maxZ = Math.max(maxZ, z.center.z + pad);
    }
    return { minX, maxX, minZ, maxZ, bw: maxX - minX, bh: maxZ - minZ };
  }

  private ensureZoneUi(): void {
    // Calque Zones ajouté dynamiquement s'il n'est pas déjà dans le HTML.
    if (!this.layersBar.querySelector('[data-layer="zones"]')) {
      const btn = document.createElement('button');
      btn.className = 'layer-chip active';
      btn.type = 'button';
      btn.dataset.layer = 'zones';
      btn.innerHTML = `Zones <b>${ZONES.length}</b>`;
      const hint = this.layersBar.querySelector('.map-hint');
      if (hint) this.layersBar.insertBefore(btn, hint);
      else this.layersBar.appendChild(btn);
    }
    // Légende zone.
    const legend = this.overlay.querySelector('.map-legend');
    if (legend && !legend.querySelector('.legend-zone')) {
      const span = document.createElement('span');
      span.className = 'legend-zone';
      span.innerHTML = '<i style="background:linear-gradient(90deg,#f97316,#38bdf8,#67e8f9)"></i>Zone sport';
      legend.appendChild(span);
    }
    // Boutons de zoom + indicateur de niveau de détail.
    if (!this.wrap.querySelector('.map-zoom')) {
      const box = document.createElement('div');
      box.className = 'map-zoom';
      box.innerHTML = `
        <button type="button" class="map-zoom-btn" data-zoom="in" aria-label="Zoom avant" title="Zoom avant">+</button>
        <button type="button" class="map-zoom-btn" data-zoom="out" aria-label="Zoom arrière" title="Zoom arrière">−</button>
        <button type="button" class="map-zoom-btn map-zoom-reset" data-zoom="reset" aria-label="Recentrer la carte" title="Recentrer">⌖</button>`;
      this.wrap.appendChild(box);
      box.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-zoom]');
        if (!btn) return;
        const action = btn.dataset.zoom;
        if (action === 'in') this.zoomBy(1.4);
        else if (action === 'out') this.zoomBy(1 / 1.4);
        else this.resetView();
      });
      const badge = document.createElement('div');
      badge.className = 'map-zoom-info';
      badge.setAttribute('aria-live', 'off');
      this.wrap.appendChild(badge);
      this.zoomInfo = badge;
    }
  }

  private bind(): void {
    (document.getElementById('map-close') as HTMLButtonElement).addEventListener('click', () => this.callbacks.onClose());
    this.overlay.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlay) this.callbacks.onClose();
    });

    for (const button of this.layersBar.querySelectorAll<HTMLButtonElement>('[data-layer]')) {
      button.addEventListener('click', () => {
        const layer = button.dataset.layer as LayerKey | undefined;
        if (!layer || !(layer in this.layers)) return;
        this.layers[layer] = !this.layers[layer];
        button.classList.toggle('active', this.layers[layer]);
        this.draw();
      });
    }

    // Pan, pincement et clic de sélection.
    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointers.set(e.pointerId, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        /* capture facultative */
      }
      if (this.pointers.size === 1) {
        this.dragStart = { x: e.clientX, y: e.clientY, panX: this.view.panX, panY: this.view.panY, moved: false };
        this.pinchStart = null;
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.pinchStart = { dist: Math.max(1, dist), zoom: this.view.zoom, cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2 };
        this.dragStart = null;
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: px, y: py });
      if (this.pointers.size === 2 && this.pinchStart) {
        const pts = [...this.pointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const factor = dist / this.pinchStart.dist;
        const targetZoom = clamp(this.pinchStart.zoom * factor, MIN_ZOOM, MAX_ZOOM);
        const cx = (pts[0].x + pts[1].x) / 2;
        const cy = (pts[0].y + pts[1].y) / 2;
        this.setZoomAt(targetZoom, cx, cy);
        return;
      }
      if (this.dragStart) {
        const dx = e.clientX - this.dragStart.x;
        const dy = e.clientY - this.dragStart.y;
        if (!this.dragStart.moved && Math.hypot(dx, dy) > 5) {
          this.dragStart.moved = true;
          this.canvas.classList.add('dragging');
        }
        if (this.dragStart.moved && this.view.zoom > 1.001) {
          this.view.panX = this.dragStart.panX + dx;
          this.view.panY = this.dragStart.panY + dy;
          this.clampPan();
          this.draw();
        }
      }
    });
    const endPointer = (e: PointerEvent): void => {
      const wasDrag = this.dragStart?.moved === true;
      this.pointers.delete(e.pointerId);
      this.canvas.classList.remove('dragging');
      if (this.pointers.size === 0) {
        if (this.dragStart && !wasDrag && e.type === 'pointerup') {
          const rect = this.canvas.getBoundingClientRect();
          this.pickAt(e.clientX - rect.left, e.clientY - rect.top);
        }
        this.dragStart = null;
        this.pinchStart = null;
      } else if (this.pointers.size === 1) {
        this.pinchStart = null;
        this.dragStart = { x: e.clientX, y: e.clientY, panX: this.view.panX, panY: this.view.panY, moved: true };
      }
    };
    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);
    this.canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.canvas.hasPointerCapture?.(e.pointerId)) {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size === 0) {
          this.dragStart = null;
          this.pinchStart = null;
          this.canvas.classList.remove('dragging');
        }
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const factor = Math.exp(-e.deltaY * 0.0016);
        this.setZoomAt(clamp(this.view.zoom * factor, MIN_ZOOM, MAX_ZOOM), px, py);
      },
      { passive: false },
    );
    this.canvas.addEventListener('dblclick', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const next = this.view.zoom < ALL_TRAILS_ZOOM ? 2.2 : MIN_ZOOM;
      this.setZoomAt(clamp(next, MIN_ZOOM, MAX_ZOOM), px, py);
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
      this.hideResults();
      const zoneKey = btn.dataset.zone;
      if (zoneKey) {
        const zone = this.zoneById.get(zoneKey);
        if (zone) this.selectZone(zone);
        return;
      }
      const poi = this.poiByKey.get(btn.dataset.key ?? '');
      if (poi) this.selectPoi(poi, null);
    });

    this.info.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!target) return;
      if (target.id === 'map-btn-launch') this.launchSelectedActivity();
      else if (target.id === 'map-btn-teleport') this.teleportSelected();
      else if (target.id === 'map-btn-gps' && this.selected) {
        this.callbacks.onSetGps(this.selected);
      }
    });
    this.info.addEventListener('change', (e) => {
      const target = e.target as HTMLSelectElement;
      if (target && target.id === 'map-activity-select' && target.value) {
        this.selectedActivityId = target.value;
        this.renderInfo();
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
      } else if (e.code === 'Equal' || e.code === 'NumpadAdd') {
        if (e.target === this.search) return;
        this.zoomBy(1.35);
      } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
        if (e.target === this.search) return;
        this.zoomBy(1 / 1.35);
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
    this.resetView();
    this.renderInfo();
    this.updateGpsChip();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      this.resizeAndDraw();
      window.setTimeout(() => {
        if (this.openState) this.resizeAndDraw();
      }, 60);
      window.setTimeout(() => {
        if (this.openState) this.resizeAndDraw();
      }, 220);
    });
  }

  close(): void {
    this.openState = false;
    this.overlay.classList.remove('open');
    this.overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('map-open');
    this.hideResults();
    this.dragStart = null;
    this.pinchStart = null;
    this.pointers.clear();
    this.canvas.classList.remove('dragging');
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

  /** Zones déjà découvertes : les autres restent visibles mais en pointillés, atténuées. */
  setDiscoveredZones(ids: string[]): void {
    this.discoveredZones = new Set(ids);
    if (this.openState) {
      this.renderInfo();
      this.draw();
    }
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
    const prevW = this.view.w;
    const prevH = this.view.h;
    this.view.w = w;
    this.view.h = h;
    this.view.dpr = dpr;
    if (prevW !== w || prevH !== h) {
      // Garde le centre de la vue au redimensionnement.
      const oldSX = (prevW / this.extent.bw) * this.view.zoom;
      const oldSY = (prevH / this.extent.bh) * this.view.zoom;
      if (prevW > 1 && prevH > 1 && this.view.zoom > 1.001) {
        const cxWorld = this.extent.minX + (prevW / 2 - this.view.panX) / oldSX;
        const czWorld = this.extent.minZ + (prevH / 2 - this.view.panY) / oldSY;
        const newSX = (w / this.extent.bw) * this.view.zoom;
        const newSY = (h / this.extent.bh) * this.view.zoom;
        this.view.panX = w / 2 - (cxWorld - this.extent.minX) * newSX;
        this.view.panY = h / 2 - (czWorld - this.extent.minZ) * newSY;
      }
      this.clampPan();
    }
    this.draw();
  }

  private get sx(): number {
    return (this.view.w / this.extent.bw) * this.view.zoom;
  }

  private get sy(): number {
    return (this.view.h / this.extent.bh) * this.view.zoom;
  }

  private px(x: number): number {
    return (x - this.extent.minX) * this.sx + this.view.panX;
  }

  private pz(z: number): number {
    return (z - this.extent.minZ) * this.sy + this.view.panY;
  }

  private worldAt(px: number, py: number): { x: number; z: number } {
    return {
      x: this.extent.minX + (px - this.view.panX) / this.sx,
      z: this.extent.minZ + (py - this.view.panY) / this.sy,
    };
  }

  private clampPan(): void {
    const { w, h, zoom } = this.view;
    if (zoom <= 1.001) {
      this.view.panX = 0;
      this.view.panY = 0;
      return;
    }
    const sw = w * zoom;
    const sh = h * zoom;
    this.view.panX = clamp(this.view.panX, w - sw, 0);
    this.view.panY = clamp(this.view.panY, h - sh, 0);
  }

  private resetView(): void {
    this.view.zoom = 1;
    this.view.panX = 0;
    this.view.panY = 0;
    this.clampPan();
    this.updateZoomInfo();
    if (this.openState) this.draw();
  }

  private setZoomAt(target: number, cx: number, cy: number): void {
    const z = clamp(target, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(z - this.view.zoom) < 0.0005) return;
    const world = this.worldAt(cx, cy);
    this.view.zoom = z;
    this.view.panX = cx - (world.x - this.extent.minX) * this.sx;
    this.view.panY = cy - (world.z - this.extent.minZ) * this.sy;
    this.clampPan();
    this.updateZoomInfo();
    this.draw();
  }

  private zoomBy(factor: number): void {
    const before = this.view.zoom;
    this.setZoomAt(this.view.zoom * factor, this.view.w / 2, this.view.h / 2);
    // Si le zoom a atteint une borne, on recentre pour éviter une vue bloquée.
    if (this.view.zoom === before && (factor < 1 ? this.view.zoom <= MIN_ZOOM + 0.001 : this.view.zoom >= MAX_ZOOM - 0.001)) {
      this.draw();
    }
  }

  private updateZoomInfo(): void {
    if (!this.zoomInfo) return;
    const zoom = this.view.zoom;
    if (zoom < ALL_TRAILS_ZOOM) this.zoomInfo.textContent = `Pistes majeures (${this.majorTrails.length}) · zoomez pour les 260`;
    else this.zoomInfo.textContent = `260 pistes · zoom ${zoom.toFixed(1)}×`;
  }

  // ── Fond de relief (généré une fois, plein cadre) ─────────────────────────

  private buildBackground(): HTMLCanvasElement {
    const e = this.extent;
    const out = document.createElement('canvas');
    out.width = BG_SIZE;
    out.height = BG_SIZE;
    const octx = out.getContext('2d');
    if (!octx) return out;

    const nx = 144;
    const nz = 144;
    const heights = new Float32Array((nx + 1) * (nz + 1));
    let minH = Infinity;
    let maxH = -Infinity;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const h = heightAt(e.minX + (i / nx) * e.bw, e.minZ + (j / nz) * e.bh);
        heights[j * (nx + 1) + i] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
    const hAt = (i: number, j: number): number => heights[clamp(j, 0, nz) * (nx + 1) + clamp(i, 0, nx)];
    const dxW = e.bw / nx;
    const dzW = e.bh / nz;

    // Relief ombré dans une petite grille, agrandi avec lissage.
    const small = document.createElement('canvas');
    small.width = nx;
    small.height = nz;
    const sctx = small.getContext('2d');
    if (sctx) {
      const img = sctx.createImageData(nx, nz);
      const data = img.data;
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const h = hAt(i, j);
          const t = clamp((h - minH) / Math.max(1, maxH - minH), 0, 1);
          // Palette alpine : fond de vallée bleu nuit → pentes bleu-vert → crêtes enneigées.
          let r: number;
          let g: number;
          let b: number;
          if (t < 0.42) {
            const k = t / 0.42;
            r = 13 + 18 * k;
            g = 42 + 34 * k;
            b = 60 + 30 * k;
          } else if (t < 0.75) {
            const k = (t - 0.42) / 0.33;
            r = 31 + 62 * k;
            g = 76 + 58 * k;
            b = 90 + 58 * k;
          } else {
            const k = (t - 0.75) / 0.25;
            r = 93 + 138 * k;
            g = 134 + 104 * k;
            b = 148 + 86 * k;
          }
          const dhdx = (hAt(i + 1, j) - hAt(i - 1, j)) / (2 * dxW);
          const dhdz = (hAt(i, j + 1) - hAt(i, j - 1)) / (2 * dzW);
          // Lumière depuis le nord-ouest.
          const slopeSun = -dhdx * 0.72 - dhdz * 0.5;
          const shade = clamp(0.62 + slopeSun * 0.34, 0.32, 1.28);
          const k = shade;
          const idx = (j * nx + i) * 4;
          data[idx] = clamp(Math.round(r * k), 0, 255);
          data[idx + 1] = clamp(Math.round(g * k), 0, 255);
          data[idx + 2] = clamp(Math.round(b * k), 0, 255);
          data[idx + 3] = 255;
        }
      }
      sctx.putImageData(img, 0, 0);
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(small, 0, 0, BG_SIZE, BG_SIZE);
    }

    // Courbes de niveau (marching squares simplifié sur la grille).
    const step = Math.max(40, Math.round((maxH - minH) / 14 / 10) * 10);
    octx.lineWidth = 1;
    octx.strokeStyle = 'rgba(196, 228, 255, 0.14)';
    const cw = BG_SIZE / nx;
    const ch = BG_SIZE / nz;
    const edgePoint = (a: { x: number; y: number; h: number }, b: { x: number; y: number; h: number }, level: number): { x: number; y: number } => {
      const tt = clamp((level - a.h) / (b.h - a.h || 1e-6), 0, 1);
      return { x: a.x + (b.x - a.x) * tt, y: a.y + (b.y - a.y) * tt };
    };
    for (let level = Math.ceil(minH / step) * step; level < maxH; level += step) {
      octx.beginPath();
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const c00 = { x: i * cw, y: j * ch, h: hAt(i, j) };
          const c10 = { x: (i + 1) * cw, y: j * ch, h: hAt(i + 1, j) };
          const c11 = { x: (i + 1) * cw, y: (j + 1) * ch, h: hAt(i + 1, j + 1) };
          const c01 = { x: i * cw, y: (j + 1) * ch, h: hAt(i, j + 1) };
          const pts: Array<{ x: number; y: number }> = [];
          if ((c00.h >= level) !== (c10.h >= level)) pts.push(edgePoint(c00, c10, level));
          if ((c10.h >= level) !== (c11.h >= level)) pts.push(edgePoint(c10, c11, level));
          if ((c11.h >= level) !== (c01.h >= level)) pts.push(edgePoint(c11, c01, level));
          if ((c01.h >= level) !== (c00.h >= level)) pts.push(edgePoint(c01, c00, level));
          if (pts.length === 2) {
            octx.moveTo(pts[0].x, pts[0].y);
            octx.lineTo(pts[1].x, pts[1].y);
          } else if (pts.length === 4) {
            octx.moveTo(pts[0].x, pts[0].y);
            octx.lineTo(pts[1].x, pts[1].y);
            octx.moveTo(pts[2].x, pts[2].y);
            octx.lineTo(pts[3].x, pts[3].y);
          }
        }
      }
      octx.stroke();
    }

    // Voiles d'ambiance pour la lisibilité des tracés.
    const grad = octx.createLinearGradient(0, 0, 0, BG_SIZE);
    grad.addColorStop(0, 'rgba(8, 24, 42, 0.12)');
    grad.addColorStop(0.55, 'rgba(8, 24, 42, 0.02)');
    grad.addColorStop(1, 'rgba(6, 18, 32, 0.32)');
    octx.fillStyle = grad;
    octx.fillRect(0, 0, BG_SIZE, BG_SIZE);
    const rad = octx.createRadialGradient(BG_SIZE * 0.5, BG_SIZE * 0.45, BG_SIZE * 0.25, BG_SIZE * 0.5, BG_SIZE * 0.5, BG_SIZE * 0.75);
    rad.addColorStop(0, 'rgba(0,0,0,0)');
    rad.addColorStop(1, 'rgba(2,10,18,0.28)');
    octx.fillStyle = rad;
    octx.fillRect(0, 0, BG_SIZE, BG_SIZE);
    return out;
  }

  // ── Tracés lissés ─────────────────────────────────────────────────────────

  private trailPath(ctx: CanvasRenderingContext2D, trail: Trail): void {
    const pts = trail.points;
    const n = pts.length;
    if (n === 0) return;
    const x0 = this.px(pts[0].x);
    const y0 = this.pz(pts[0].z);
    ctx.moveTo(x0, y0);
    if (n === 1) return;
    if (n === 2) {
      ctx.lineTo(this.px(pts[1].x), this.pz(pts[1].z));
      return;
    }
    for (let i = 1; i < n - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const ax = this.px(a.x);
      const ay = this.pz(a.z);
      const bx = this.px(b.x);
      const by = this.pz(b.z);
      ctx.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
    }
    const last = pts[n - 1];
    ctx.lineTo(this.px(last.x), this.pz(last.z));
  }

  // ── Dessin ────────────────────────────────────────────────────────────────

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { w, h, dpr, zoom } = this.view;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b2236';
    ctx.fillRect(0, 0, w, h);

    if (!this.bg) this.bg = this.buildBackground();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.bg, 0, 0, w, h);

    this.labels = [];

    // 1. Emprises des zones (sous les tracés).
    if (this.layers.zones) {
      for (const zone of ZONES) this.drawZoneFill(ctx, zone);
    }

    // 2. Pistes : niveau de détail.
    const allTrails = zoom >= ALL_TRAILS_ZOOM;
    const trails = allTrails ? null : this.visibleTrails;
    if (this.layers.trails) {
      const widthBase = 1.05 * clamp(Math.pow(zoom, 0.4), 1, 2.2);
      const selectedId = this.selected?.kind === 'trail' ? this.selected.id : null;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const drawGroup = (list: readonly Trail[]): void => {
        // Ombre portée légère pour le relief.
        for (const trail of list) {
          if (trail.id === selectedId) continue;
          ctx.beginPath();
          this.trailPath(ctx, trail);
          ctx.strokeStyle = 'rgba(3, 12, 22, 0.42)';
          ctx.lineWidth = widthBase + 2.1;
          ctx.stroke();
        }
        for (const diff of DIFFICULTY_ORDER) {
          for (const trail of list) {
            if (trail.difficulty !== diff || trail.id === selectedId) continue;
            ctx.beginPath();
            this.trailPath(ctx, trail);
            ctx.strokeStyle = diff === 'black' ? 'rgba(14, 20, 28, 0.96)' : DIFFICULTIES[diff].color;
            ctx.globalAlpha = allTrails ? 0.86 : 0.95;
            ctx.lineWidth = widthBase * (diff === 'black' || diff === 'yellow' ? 1.12 : 1);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      };
      if (trails) drawGroup(trails);
      else {
        // À fort zoom, on trace d'abord les pistes mineures puis les majeures par-dessus.
        const majorSet = new Set(this.majorTrails.map((t) => t.id));
        const minor = this.domain.trails.filter((t) => !majorSet.has(t.id));
        const rendered = [...minor, ...this.majorTrails];
        ctx.globalAlpha = allTrails ? 1 : 0.95;
        drawGroup(rendered);
      }

      // Piste sélectionnée : halo + couleur.
      if (this.selected?.kind === 'trail') {
        const trail = this.selected.trail;
        ctx.beginPath();
        this.trailPath(ctx, trail);
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 5.6;
        ctx.stroke();
        ctx.strokeStyle = trail.difficulty === 'black' ? '#33404f' : DIFFICULTIES[trail.difficulty].color;
        ctx.lineWidth = 2.9;
        ctx.stroke();
      }
    }

    // 3. Détails des zones (anneaux, portes, cibles, thermiques).
    if (this.layers.zones) {
      for (const zone of ZONES) this.drawZoneDetails(ctx, zone);
    }

    // 4. Remontées.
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

    // 5. Icônes stations et sommets.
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
      }
      for (const st of this.domain.stations) {
        const x = this.px(st.x);
        const y = this.pz(st.z);
        const sel = this.selected?.kind === 'station' && this.selected.id === st.id;
        ctx.beginPath();
        ctx.arc(x, y, sel ? 11.5 : 9, 0, Math.PI * 2);
        ctx.fillStyle = st.color;
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#06131f';
        ctx.beginPath();
        ctx.moveTo(x - 4.4, y + 0.4);
        ctx.lineTo(x, y - 4.2);
        ctx.lineTo(x + 4.4, y + 0.4);
        ctx.lineTo(x + 4.4, y + 3.8);
        ctx.lineTo(x - 4.4, y + 3.8);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 6. Trace GPS.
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

    // 7. Libellés avec détection de collision (ordre de priorité).
    this.drawLabels(ctx, allTrails);

    // 8. Joueur : flèche orange.
    if (Number.isFinite(playerX) && playerX > -20 && playerX < w + 20 && playerY > -20 && playerY < h + 20) {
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
  }

  private isZoneDiscovered(zone: SportZone): boolean {
    return this.discoveredZones === null || this.discoveredZones.has(zone.id);
  }

  private drawZoneFill(ctx: CanvasRenderingContext2D, zone: SportZone): void {
    const discovered = this.isZoneDiscovered(zone);
    const sx = this.sx;
    const sy = this.sy;
    const cx = this.px(zone.center.x);
    const cy = this.pz(zone.center.z);
    ctx.save();
    ctx.globalAlpha = discovered ? 1 : 0.5;

    if (zone.kind === 'lake') {
      const rx = zone.radius * sx;
      const ry = zone.radius * sy;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(103, 232, 249, 0.2)';
      ctx.fill();
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 1.6;
      ctx.setLineDash(discovered ? [] : [5, 4]);
      ctx.stroke();
    } else if (zone.kind === 'circuit' && zone.gates && zone.gates.length > 2) {
      ctx.beginPath();
      zone.gates.forEach((g, i) => {
        const x = this.px(g.x);
        const y = this.pz(g.z);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(129, 140, 248, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (zone.kind === 'trail' && zone.gates && zone.gates.length > 0) {
      ctx.beginPath();
      ctx.moveTo(this.px(zone.start.x), this.pz(zone.start.z));
      for (const g of zone.gates) ctx.lineTo(this.px(g.x), this.pz(g.z));
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.22)';
      ctx.lineWidth = 16;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else if (zone.kind === 'snowpark') {
      const rx = zone.radius * sx;
      const ry = zone.radius * sy;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(129, 140, 248, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(165, 180, 252, 0.85)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash(discovered ? [] : [5, 4]);
      ctx.stroke();
    } else if (zone.kind === 'air') {
      // Couloir de vol entre décollage et atterrissage.
      const ax = this.px(zone.start.x);
      const ay = this.pz(zone.start.z);
      const lx = zone.landing ? this.px(zone.landing.x) : cx;
      const ly = zone.landing ? this.pz(zone.landing.z) : cy;
      const dx = lx - ax;
      const dy = ly - ay;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const wdt = 16;
      ctx.beginPath();
      ctx.moveTo(ax + nx * wdt, ay + ny * wdt);
      ctx.lineTo(lx + nx * wdt, ly + ny * wdt);
      ctx.lineTo(lx - nx * wdt, ly - ny * wdt);
      ctx.lineTo(ax - nx * wdt, ay - ny * wdt);
      ctx.closePath();
      ctx.fillStyle = zone.color + '26';
      ctx.fill();
      ctx.strokeStyle = zone.color + '66';
      ctx.lineWidth = 1;
      ctx.setLineDash(discovered ? [] : [4, 4]);
      ctx.stroke();
    } else if (zone.kind === 'climb') {
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 113, 133, 0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.7)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash(discovered ? [] : [4, 3]);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, filled: boolean, dashed: boolean): void {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (filled) {
      ctx.fillStyle = color + '33';
      ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.setLineDash(dashed ? [4, 3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawTarget(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, scalePx: number): void {
    const r = clamp(scalePx, 9, 20);
    this.drawRing(ctx, x, y, r, color, true, false);
    this.drawRing(ctx, x, y, r * 0.6, color, false, false);
    this.drawRing(ctx, x, y, r * 0.22, '#ffffff', true, false);
  }

  private drawZoneDetails(ctx: CanvasRenderingContext2D, zone: SportZone): void {
    const discovered = this.isZoneDiscovered(zone);
    const selected = this.selectedZone?.id === zone.id;
    const sx = this.sx;
    const sy = this.sy;
    ctx.save();
    ctx.globalAlpha = discovered ? 1 : 0.55;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (zone.kind === 'air') {
      const pts: Array<{ x: number; z: number }> = [zone.start, ...(zone.rings ?? []), ...(zone.landing ? [zone.landing] : [])];
      // Route des anneaux.
      ctx.beginPath();
      pts.forEach((p, i) => {
        const x = this.px(p.x);
        const y = this.pz(p.z);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = selected ? '#ffffff' : zone.color;
      ctx.lineWidth = selected ? 2.2 : 1.5;
      ctx.setLineDash(discovered ? [6, 4] : [2, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const th of zone.thermals ?? []) {
        const x = this.px(th.x);
        const y = this.pz(th.z);
        const r = clamp(th.r * Math.min(sx, sy), 10, 42);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.7)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(x, y, r * 0.5, 0.3, Math.PI * 1.5);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      for (const ring of zone.rings ?? []) {
        this.drawRing(ctx, this.px(ring.x), this.pz(ring.z), 5, zone.color, true, false);
      }
      if (zone.landing) this.drawTarget(ctx, this.px(zone.landing.x), this.pz(zone.landing.z), zone.color, zone.landing.r * Math.min(sx, sy));
      // Décollage : triangle.
      const ax = this.px(zone.start.x);
      const ay = this.pz(zone.start.z);
      ctx.beginPath();
      ctx.moveTo(ax, ay - 7);
      ctx.lineTo(ax + 6, ay + 5);
      ctx.lineTo(ax - 6, ay + 5);
      ctx.closePath();
      ctx.fillStyle = zone.color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else if (zone.kind === 'circuit' && zone.gates) {
      ctx.beginPath();
      zone.gates.forEach((g, i) => {
        const x = this.px(g.x);
        const y = this.pz(g.z);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.strokeStyle = selected ? '#ffffff' : zone.color;
      ctx.lineWidth = selected ? 2.6 : 1.8;
      ctx.setLineDash(discovered ? [] : [6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      zone.gates.forEach((g, i) => this.drawRing(ctx, this.px(g.x), this.pz(g.z), i === 0 ? 5.5 : 3.6, i === 0 ? '#ffffff' : zone.color, i === 0, false));
      if (zone.slalomGates) {
        for (const g of zone.slalomGates) {
          ctx.beginPath();
          ctx.arc(this.px(g.x), this.pz(g.z), 2.2, 0, Math.PI * 2);
          ctx.fillStyle = '#fde68a';
          ctx.fill();
        }
      }
    } else if (zone.kind === 'trail' && zone.gates) {
      const pts: Array<{ x: number; z: number }> = [zone.start, ...zone.gates];
      ctx.beginPath();
      pts.forEach((p, i) => {
        const x = this.px(p.x);
        const y = this.pz(p.z);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = selected ? '#ffffff' : zone.color;
      ctx.lineWidth = selected ? 2.4 : 1.6;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      zone.gates.forEach((g, i) => {
        const x = this.px(g.x);
        const y = this.pz(g.z);
        ctx.beginPath();
        ctx.arc(x, y, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? '#ffffff' : zone.color;
        ctx.fill();
      });
      for (const r of zone.rails ?? []) {
        const x = this.px(r.x);
        const y = this.pz(r.z);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(x - 3, y - 3, 6, 6);
        ctx.strokeStyle = '#1f2937';
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 3, y - 3, 6, 6);
      }
    } else if (zone.kind === 'lake') {
      const cx = this.px(zone.center.x);
      const cy = this.pz(zone.center.z);
      for (const g of zone.gates ?? []) this.drawRing(ctx, this.px(g.x), this.pz(g.z), 3.2, '#a5f3fc', false, false);
      for (const g of zone.slalomGates ?? []) {
        ctx.beginPath();
        ctx.arc(this.px(g.x), this.pz(g.z), 2.3, 0, Math.PI * 2);
        ctx.fillStyle = '#f97316';
        ctx.fill();
      }
      // Reflet glacé.
      ctx.beginPath();
      ctx.ellipse(cx - 6, cy + 4, 10, 5, -0.4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fill();
    } else if (zone.kind === 'climb') {
      const cx = this.px(zone.center.x);
      const cy = this.pz(zone.center.z);
      const w = 22;
      const h = 30;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.strokeStyle = selected ? '#ffffff' : zone.color;
      ctx.lineWidth = selected ? 2.2 : 1.6;
      ctx.beginPath();
      ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 4);
      ctx.fill();
      ctx.stroke();
      // 16 prises alternées le long de la voie.
      (zone.holds ?? []).forEach((hold, i) => {
        const t = i / Math.max(1, (zone.holds?.length ?? 1) - 1);
        const hx = cx + hold.side * 6.5;
        const hy = cy + h / 2 - 3 - t * (h - 6);
        ctx.beginPath();
        ctx.arc(hx, hy, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 === 0 ? '#fda4af' : '#fef3c7';
        ctx.fill();
      });
    } else if (zone.kind === 'snowpark') {
      const cx = this.px(zone.center.x);
      const cy = this.pz(zone.center.z);
      // Halfpipe stylisé.
      ctx.strokeStyle = selected ? '#ffffff' : zone.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 15, cy - 8);
      ctx.quadraticCurveTo(cx - 6, cy + 9, cx + 8, cy + 2);
      ctx.quadraticCurveTo(cx + 15, cy - 2, cx + 14, cy - 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx - 4, cy - 9, 2, 0, Math.PI * 2);
      ctx.fillStyle = zone.color;
      ctx.fill();
    }

    // Halo de sélection autour de l'ancre.
    if (selected) {
      const a = zoneLabelAnchor(zone);
      const x = this.px(a.x);
      const y = this.pz(a.z);
      ctx.beginPath();
      ctx.arc(x, y, 17, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // ── Libellés & anti-collision ─────────────────────────────────────────────

  private rectCollides(rect: LabelRect): boolean {
    const { w, h } = this.view;
    if (rect.x < 2 || rect.y < 2 || rect.x + rect.w > w - 2 || rect.y + rect.h > h - 2) return true;
    for (const r of this.labels) {
      if (rect.x < r.x + r.w + 4 && rect.x + rect.w + 4 > r.x && rect.y < r.y + r.h + 2 && rect.y + rect.h + 2 > r.y) return true;
    }
    return false;
  }

  /**
   * Place un libellé au premier emplacement libre parmi des décalages candidats.
   * Retourne false (et n'écrit rien) si tous les emplacements chevauchent un autre libellé.
   */
  private placeLabel(ctx: CanvasRenderingContext2D, text: string, ax: number, ay: number, opts: LabelOpts, offsets: Array<[number, number]>): boolean {
    const align = opts.align ?? 'center';
    const baseline = opts.baseline ?? 'middle';
    ctx.font = opts.font;
    const tw = ctx.measureText(text).width;
    const th = opts.selected ? 15 : 13;
    for (const [ox, oy] of offsets) {
      let left: number;
      if (align === 'center') left = ax + ox - tw / 2;
      else if (align === 'right') left = ax + ox - tw;
      else left = ax + ox;
      let top: number;
      if (baseline === 'middle') top = ay + oy - th / 2;
      else if (baseline === 'bottom') top = ay + oy - th;
      else top = ay + oy;
      const rect: LabelRect = { x: left - 3, y: top - 1, w: tw + 6, h: th + 2 };
      if (this.rectCollides(rect)) continue;
      this.labels.push(rect);
      ctx.font = opts.font;
      ctx.textAlign = align;
      ctx.textBaseline = baseline;
      ctx.lineJoin = 'round';
      ctx.lineWidth = opts.selected ? 3.6 : 3;
      ctx.strokeStyle = opts.stroke ?? 'rgba(5, 16, 28, 0.9)';
      ctx.strokeText(text, ax + ox, ay + oy);
      ctx.fillStyle = opts.color;
      ctx.fillText(text, ax + ox, ay + oy);
      return true;
    }
    return false;
  }

  private drawLabels(ctx: CanvasRenderingContext2D, allTrails: boolean): void {
    const { w, h, zoom } = this.view;
    const inView = (x: number, y: number, margin = 60): boolean => x > -margin && x < w + margin && y > -margin && y < h + margin;

    const below: Array<[number, number]> = [[0, 14], [0, -14], [10, 0], [-10, 0], [0, 26], [0, -26]];
    const above: Array<[number, number]> = [[0, -13], [0, 14], [10, 0], [-10, 0], [0, -26], [0, 26]];
    const right: Array<[number, number]> = [[8, 0], [-8, 0], [0, -10], [0, 10], [8, -12], [8, 12], [-8, -12], [-8, 12]];

    // Priorité 1 : sélection courante.
    if (this.selectedZone && this.layers.zones) {
      const z = this.selectedZone;
      const a = zoneLabelAnchor(z);
      const x = this.px(a.x);
      const y = this.pz(a.z);
      if (inView(x, y)) {
        this.placeLabel(ctx, z.name, x, y, { font: '800 11.5px "Manrope", sans-serif', color: '#ffffff', selected: true }, [[0, 20], [0, -20], [0, 34], [0, -34]]);
      }
    } else if (this.selected && (this.selected.kind === 'station' || this.selected.kind === 'summit' || this.selected.kind === 'lift' || this.selected.kind === 'trail')) {
      const poi = this.selected;
      let ax = poi.x;
      let az = poi.z;
      let text = poi.name;
      if (poi.kind === 'station') text = poi.station.villageName;
      else if (poi.kind === 'trail') {
        const p = this.selectedTrail ?? trailPointAt(poi.trail, 0.5);
        ax = p.x;
        az = p.z;
      }
      const x = this.px(ax);
      const y = this.pz(az);
      if (inView(x, y)) {
        this.placeLabel(ctx, text, x, y, { font: '800 11.5px "Manrope", sans-serif', color: '#ffffff', selected: true }, [[0, 17], [0, -17], [14, 0], [-14, 0], [0, 30], [0, -30]]);
      }
    }

    // Priorité 2 : stations (libellé = nom du village).
    if (this.layers.stations) {
      for (const st of this.domain.stations) {
        const x = this.px(st.x);
        const y = this.pz(st.z);
        if (!inView(x, y)) continue;
        if (this.selected?.kind === 'station' && this.selected.id === st.id) continue;
        this.placeLabel(ctx, st.villageName, x, y, { font: '800 11px "Manrope", sans-serif', color: '#ffffff' }, below);
      }
    }

    // Priorité 3 : sommets.
    if (this.layers.stations) {
      for (const s of this.domain.summits) {
        const x = this.px(s.x);
        const y = this.pz(s.z);
        if (!inView(x, y)) continue;
        if (this.selected?.kind === 'summit' && this.selected.id === s.id) continue;
        this.placeLabel(ctx, s.name, x, y, { font: '700 10px "Manrope", sans-serif', color: '#e6f2ff' }, above);
      }
    }

    // Priorité 4 : zones.
    if (this.layers.zones) {
      for (const z of ZONES) {
        if (this.selectedZone?.id === z.id) continue;
        const a = zoneLabelAnchor(z);
        const x = this.px(a.x);
        const y = this.pz(a.z);
        if (!inView(x, y)) continue;
        const discovered = this.isZoneDiscovered(z);
        const label = discovered ? z.name : `? ${z.name}`;
        const yOff = z.kind === 'climb' ? 26 : z.kind === 'air' ? 4 : 0;
        const offsets: Array<[number, number]> = [
          [0, yOff + 18],
          [0, yOff - 18],
          [22, yOff],
          [-22, yOff],
          [0, yOff + 34],
          [0, yOff - 34],
        ];
        this.placeLabel(ctx, label, x, y + 8, { font: '800 9.5px "Manrope", sans-serif', color: discovered ? '#e0f2fe' : '#93a9bf', stroke: 'rgba(5,16,28,0.92)' }, offsets);
      }
    }

    // Priorité 5 : noms de pistes (majeures au dézoom, davantage au zoom).
    if (this.layers.trails && zoom >= TRAIL_LABEL_ZOOM) {
      const signature = new Set(this.domain.signature);
      const candidates: Trail[] = [];
      const selectedId = this.selected?.kind === 'trail' ? this.selected.id : null;
      const pool = allTrails ? [...this.majorTrails, ...this.domain.trails.filter((t) => !this.majorTrails.includes(t))] : this.majorTrails;
      for (const t of pool) {
        if (t.id === selectedId) continue;
        // Au dézoom, on privilégie signature + Combe ; au zoom, on limite pour rester lisible.
        if (!allTrails && !signature.has(t.id) && t.id !== 'combe-du-chamois' && t.difficulty !== 'black' && t.difficulty !== 'yellow') continue;
        candidates.push(t);
      }
      const maxLabels = allTrails ? 46 : 16;
      let placed = 0;
      for (const trail of candidates) {
        if (placed >= maxLabels) break;
        const ratio = trail.id === 'combe-du-chamois' ? 0.45 : 0.52;
        const p = trailPointAt(trail, ratio);
        const x = this.px(p.x);
        const y = this.pz(p.z);
        if (!inView(x, y, 20)) continue;
        const light = trail.difficulty === 'green' ? '#bbf7d0' : trail.difficulty === 'blue' ? '#bfdbfe' : trail.difficulty === 'red' ? '#fecaca' : trail.difficulty === 'yellow' ? '#fde68a' : '#e2e8f0';
        if (this.placeLabel(ctx, trail.name, x, y, { font: '700 9px "Manrope", sans-serif', color: light, stroke: 'rgba(4,14,25,0.92)' }, right)) {
          placed++;
        }
      }
    }
  }

  // ── Sélection & info ──────────────────────────────────────────────────────

  private visibleTrailFilter = (t: Trail): boolean => this.view.zoom >= ALL_TRAILS_ZOOM || this.majorTrails.includes(t);

  private pickAt(px: number, py: number): void {
    const { w, h } = this.view;
    if (px < 0 || py < 0 || px > w || py > h) return;

    // 1. Zones (les plus prioritaires car superposées aux pistes).
    if (this.layers.zones) {
      let best: { zone: SportZone; d: number } | null = null;
      for (const zone of ZONES) {
        let d = Infinity;
        const a = zoneLabelAnchor(zone);
        const ax = this.px(a.x);
        const ay = this.pz(a.z);
        d = Math.min(d, Math.hypot(px - ax, py - ay) - 10);
        const cx = this.px(zone.center.x);
        const cy = this.pz(zone.center.z);
        const pts: Array<{ x: number; z: number }> = [zone.start, { x: zone.center.x, z: zone.center.z }];
        if (zone.landing) pts.push(zone.landing);
        for (const p of zone.gates ?? []) pts.push(p);
        for (const p of zone.slalomGates ?? []) pts.push(p);
        for (const p of zone.rails ?? []) pts.push(p);
        for (const p of zone.rings ?? []) pts.push(p);
        for (const p of zone.holds ?? []) pts.push(p);
        for (const th of zone.thermals ?? []) pts.push({ x: th.x, z: th.z });
        for (const p of pts) d = Math.min(d, Math.hypot(px - this.px(p.x), py - this.pz(p.z)) - 9);
        if (zone.kind === 'lake' || zone.kind === 'snowpark') {
          const rx = zone.radius * this.sx;
          const ry = zone.radius * this.sy;
          const ell = ((px - cx) / Math.max(1, rx)) ** 2 + ((py - cy) / Math.max(1, ry)) ** 2;
          if (ell <= 1) d = Math.min(d, -1);
        } else if (zone.kind === 'climb') {
          if (Math.abs(px - this.px(zone.center.x)) <= 13 && Math.abs(py - this.pz(zone.center.z)) <= 17) d = Math.min(d, -1);
        }
        if (d <= 18 && (!best || d < best.d)) best = { zone, d };
      }
      if (best) {
        this.selectZone(best.zone);
        return;
      }
    }

    // 2. Stations / sommets.
    if (this.layers.stations) {
      let best: { poi: DomainPoi; d: number } | null = null;
      for (const poi of this.pois) {
        if (poi.kind !== 'station' && poi.kind !== 'summit') continue;
        const dx = this.px(poi.x) - px;
        const dy = this.pz(poi.z) - py;
        const d = Math.hypot(dx, dy);
        if (d <= 15 && (!best || d < best.d)) best = { poi, d };
      }
      if (best) {
        this.selectPoi(best.poi, null);
        return;
      }
    }

    // 3. Remontées.
    if (this.layers.lifts) {
      let best: { poi: DomainPoi; d: number } | null = null;
      for (const poi of this.pois) {
        if (poi.kind !== 'lift') continue;
        const l = poi.lift;
        const bx = this.px(l.base.x);
        const by = this.pz(l.base.z);
        const tx = this.px(l.top.x);
        const ty = this.pz(l.top.z);
        const dPx = this.pointSegPx(px, py, bx, by, tx, ty);
        if (dPx <= 8 && (!best || dPx < best.d)) best = { poi, d: dPx };
      }
      if (best) {
        this.selectPoi(best.poi, null);
        return;
      }
    }

    // 4. Pistes visibles.
    if (this.layers.trails) {
      const world = this.worldAt(px, py);
      const hit = nearestTrail(this.domain, world.x, world.z, this.visibleTrailFilter, 26 / Math.min(this.sx, this.sy));
      if (hit) {
        const hx = this.px(hit.x);
        const hy = this.pz(hit.z);
        if (Math.hypot(hx - px, hy - py) <= 10) {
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
    }
  }

  private pointSegPx(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
  }

  private selectPoi(poi: DomainPoi, trailHit: { progress: number; x: number; z: number; yaw: number } | null): void {
    this.selected = poi;
    this.selectedZone = null;
    this.selectedActivityId = null;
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

  private selectZone(zone: SportZone): void {
    this.selected = null;
    this.selectedTrail = null;
    this.selectedZone = zone;
    this.selectedActivityId = activitiesForZone(zone.id)[0]?.id ?? null;
    this.renderInfo();
    this.draw();
  }

  private zoneActivities(zone: SportZone): ActivityDef[] {
    return activitiesForZone(zone.id);
  }

  private currentZoneActivity(zone: SportZone): ActivityDef | null {
    const defs = this.zoneActivities(zone);
    return defs.find((d) => d.id === this.selectedActivityId) ?? defs[0] ?? null;
  }

  private launchSelectedActivity(): void {
    if (!this.selectedZone) return;
    const def = this.currentZoneActivity(this.selectedZone);
    if (def) this.callbacks.onStartActivity(def.id);
  }

  private renderInfo(): void {
    if (this.selectedZone) {
      const z = this.selectedZone;
      const discovered = this.isZoneDiscovered(z);
      const defs = this.zoneActivities(z);
      const def = this.currentZoneActivity(z);
      const picker = defs.length > 1
        ? `<label class="map-activity-pick"><span>Activité de la zone</span><select id="map-activity-select">${defs.map((d) => `<option value="${d.id}"${d.id === def?.id ? ' selected' : ''}>${d.icon} ${escapeHtml(d.name)}</option>`).join('')}</select></label>`
        : '';
      const launch = def
        ? `<button id="map-btn-launch" class="btn btn-primary btn-mini map-launch-btn" type="button">Lancer l'activité</button>`
        : '';
      const hint = def
        ? `<p class="map-launch-hint"><b>${def.icon} ${escapeHtml(def.name)}</b> — ${escapeHtml(def.objective)}</p>`
        : '<p class="map-launch-hint">Zone libre : téléportez-vous pour explorer sans chrono.</p>';
      this.info.innerHTML = `<b><i style="background:${z.color}"></i>${escapeHtml(z.name)}</b>
        <p class="map-info-sub">Zone ${escapeHtml(disciplineLabel(z.discipline))} · ${escapeHtml(z.short)}${discovered ? '' : ' · non découverte'}</p>
        <p>${escapeHtml(z.description)}</p>
        ${picker}
        ${hint}
        <div class="map-info-actions">
          ${launch}
          <button id="map-btn-teleport" class="btn btn-glass btn-mini" type="button">Se téléporter</button>
        </div>`;
      return;
    }
    const poi = this.selected;
    if (!poi) {
      this.info.innerHTML =
        '<b>Explorez le domaine</b><p>Touchez une piste, une remontée, une station, un sommet ou une zone sport. Utilisez la recherche pour trouver un nom. Zoomez pour afficher les 260 pistes.</p>';
      return;
    }
    let extra = '';
    let teleportLabel = 'Se téléporter';
    let gpsLabel = 'GPS vers ici';
    let name = poi.name;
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
      name = poi.station.villageName;
      gpsLabel = 'GPS vers la station';
    } else {
      extra = `${poi.summit.altitude} m. Rejoignez le sommet à ski ou par la remontée ${this.domain.liftById[poi.summit.liftId]?.name ?? ''}.`;
      gpsLabel = 'GPS vers le sommet';
    }
    this.info.innerHTML = `<b><i style="background:${poi.color}"></i>${escapeHtml(name)}</b>
      <p class="map-info-sub">${escapeHtml(poi.sub)}</p>
      <p>${escapeHtml(extra)}</p>
      <div class="map-info-actions">
        <button id="map-btn-teleport" class="btn btn-primary btn-mini" type="button">${escapeHtml(teleportLabel)}</button>
        <button id="map-btn-gps" class="btn btn-glass btn-mini" type="button">${escapeHtml(gpsLabel)}</button>
      </div>`;
  }

  private teleportSelected(): void {
    if (this.selectedZone) {
      const z = this.selectedZone;
      this.callbacks.onTeleport({ x: z.start.x, z: z.start.z, yaw: z.start.yaw, label: z.name, zoneId: z.id });
      return;
    }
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
    const q = normalizeText(query);
    const words = q.split(' ').filter(Boolean);
    const zoneHits = ZONES.filter((z) => {
      const hay = normalizeText(`${z.name} ${z.short} ${disciplineLabel(z.discipline)} ${z.description}`);
      return words.every((w) => hay.includes(w));
    }).slice(0, 4);
    const found = searchPois(this.pois, query, 8);
    if (zoneHits.length === 0 && found.length === 0) {
      this.results.innerHTML = '<div class="map-result" style="cursor:default;color:#93abc2">Aucun résultat</div>';
    } else {
      const zoneHtml = zoneHits
        .map(
          (z) => `<button class="map-result" type="button" data-zone="${escapeHtml(z.id)}" role="option">
            <i style="background:${z.color}"></i>
            <span><b>${z.icon} ${escapeHtml(z.name)}</b><span>Zone ${escapeHtml(disciplineLabel(z.discipline))} · ${escapeHtml(z.short)}</span></span>
          </button>`,
        )
        .join('');
      const poiHtml = found
        .map((poi) => {
          const glyph = poi.kind === 'lift' ? '🚡' : poi.kind === 'station' ? '🏘' : poi.kind === 'summit' ? '⛰' : '⛷';
          const name = poi.kind === 'station' ? poi.station.villageName : poi.name;
          return `<button class="map-result" type="button" data-key="${poi.kind}:${escapeHtml(poi.id)}" role="option">
            <i style="background:${poi.color}"></i>
            <span><b>${glyph} ${escapeHtml(name)}</b><span>${escapeHtml(poi.sub)}</span></span>
          </button>`;
        })
        .join('');
      this.results.innerHTML = zoneHtml + poiHtml;
    }
    this.results.classList.add('open');
  }

  private hideResults(): void {
    this.results.classList.remove('open');
  }
}
