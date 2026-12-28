import type { Heightfield } from '../world/Heightfield';
import { WORLD } from '../world/WorldConfig';
import { clamp } from '../world/Random';
import type { DestKind, LiftLike, MapDest } from './Destinations';
import { buildMapBase, buildMapLabels, MAP_SIZE } from './MapBase';
import { drawTrailHi, ensureTrailLayer, drawStationsOverlay } from './MapLayers';
import { DIFFICULTY_META, DIFFICULTY_ORDER, TRAIL_TYPE_LABEL, TRAIL_TYPES, type TrailDef, type TrailDifficulty, type TrailType } from '../world/Trails';
import type { ResortDef } from '../world/Resorts';

const KIND_COLOR: Record<DestKind, string> = {
  depart: '#ff8a2a',
  sommet: '#ffd23f',
  station: '#d29a6a',
  refuge: '#d29a6a',
  gare: '#38e8ff',
  vol: '#7fb8ff',
  park: '#b48cff',
  piste: '#57d68a',
  vtt: '#8bdc4f',
  speedriding: '#ff6fa8',
  skating: '#6fe3ff',
  climbing: '#e0b26a',
  alpinism: '#e0b26a',
};

/** Destinations du calque dedie « VTT & montagne ». */
const MOUNTAIN_KINDS: ReadonlySet<DestKind> = new Set<DestKind>(['vtt', 'speedriding', 'skating', 'climbing', 'alpinism']);

export const MAP_MIN_ZOOM = 1;
export const MAP_MAX_ZOOM = 6;

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element carte manquant : #${id}`);
  return e;
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function fmtKm(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ',')} km` : `${Math.round(m)} m`;
}

interface MarkerData {
  x: number;
  z: number;
  yaw: number;
  altitude: number;
  massif: string;
}

interface ViewRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Carte topographique du domaine (touche M) : relief ombre, massifs, position du
 * skieur, destinations cliquables (téléportation / guidage), zoom a la molette
 * ou aux boutons, deplacement par glisser, niveaux de detail des pistes, trace
 * du dernier parcours et infobulle de survol (nom, altitude, distance).
 */
export class MapView {
  visible = false;
  /** Zoom courant (1 = domaine entier, 6 = maximum). */
  zoom = 1;
  /** Centre de la vue, en pixels de la carte (0..MAP_SIZE). */
  cx = MAP_SIZE / 2;
  cy = MAP_SIZE / 2;
  private readonly root = el('map');
  private readonly canvas = el('map-canvas') as HTMLCanvasElement;
  private readonly posEl = el('map-pos');
  private readonly ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null;
  /** Copie avec annotations fixes (noms des massifs, echelle, nord) pour la vue globale. */
  private labeledBase: HTMLCanvasElement | null = null;
  private marker: MarkerData | null = null;

  private dests: MapDest[] = [];
  private hoverId: string | null = null;
  private hoverPoint: { x: number; z: number } | null = null;
  /** Emprises (coordonnees carte) des libelles deja dessines : evite les chevauchements. */
  private labelBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  private selectedId: string | null = null;
  private filter = '';
  trails: TrailDef[] = [];
  lifts: LiftLike[] = [];
  resorts: ResortDef[] = [];
  private readonly trailByDest = new Map<string, TrailDef>();
  private readonly destById = new Map<string, MapDest>();
  /** Calques de la carte (case a cocher dans le panneau). */
  layers = { trails: true, lifts: true, stations: true, mountains: true };
  filterDiff: TrailDifficulty | 'all' = 'all';
  filterType: TrailType | 'all' = 'all';
  trailLayer: HTMLCanvasElement | null = null;
  trailLayerKey = '';
  /** Destination actuellement guidee (GPS actif), ou null. */
  guideId: string | null = null;
  /** Trace du dernier parcours (points monde x/z). */
  trace: Array<{ x: number; z: number }> = [];
  private layersEl!: HTMLDivElement;
  private filtersEl!: HTMLDivElement;
  private toolsEl!: HTMLDivElement;
  private zoomValEl!: HTMLSpanElement;

  // Elements du panneau (crees dynamiquement pour ne pas dependre du HTML).
  private countEl!: HTMLSpanElement;
  private searchEl!: HTMLInputElement;
  private listEl!: HTMLDivElement;
  private selNameEl!: HTMLDivElement;
  private selHintEl!: HTMLDivElement;
  private goBtn!: HTMLButtonElement;
  private guideBtn!: HTMLButtonElement;
  private tipEl!: HTMLDivElement;
  private readonly itemEls = new Map<string, HTMLElement>();
  private readonly groupsEl = new Map<string, HTMLElement>();
  private readonly onTeleport?: (dest: MapDest) => void;
  private readonly onGuide?: (dest: MapDest) => void;

  // Glisser-deposer.
  private drag: { sx: number; sy: number; cx: number; cy: number; moved: boolean; button: number } | null = null;
  private suppressClick = false;

  constructor(
    private readonly hf: Heightfield,
    private readonly onClose: () => void,
    onTeleport?: (dest: MapDest) => void,
    onGuide?: (dest: MapDest) => void,
  ) {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponible pour la carte');
    this.ctx = ctx;
    this.onTeleport = onTeleport;
    this.onGuide = onGuide;
    el('btn-map-close').addEventListener('click', () => this.onClose());
    this.buildLayout();
    this.bindCanvas();
    document.addEventListener('keydown', (e) => {
      if (!this.visible) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        const target = e.target as HTMLElement | null;
        if (this.selectedId) this.teleportTo(this.selectedId);
        else if (target === this.searchEl) {
          const first = this.visibleDests()[0];
          if (first) this.select(first.id);
        }
      } else if (e.key === '+' || e.key === '=') {
        this.setZoom(this.zoom * 1.25);
      } else if (e.key === '-') {
        this.setZoom(this.zoom / 1.25);
      }
    });
  }

  // ------------------------------------------------------------- API publique

  /** Liste des destinations teleportables (definie par Game via buildDestinations). */
  setDestinations(dests: MapDest[]): void {
    this.dests = dests.slice();
    this.destById.clear();
    for (const d of this.dests) this.destById.set(d.id, d);
    if (this.selectedId && !this.dests.some((d) => d.id === this.selectedId)) this.selectedId = null;
    if (this.hoverId && !this.dests.some((d) => d.id === this.hoverId)) this.hoverId = null;
    this.renderList();
    this.updateSelectionPanel();
    if (this.visible) this.draw();
  }

  getDestinations(): MapDest[] {
    return this.dests;
  }

  /** Reseau de pistes : trace colore par difficulte sur la carte + clic pour y aller. */
  setTrails(trails: TrailDef[]): void {
    this.trails = trails;
    this.trailByDest.clear();
    for (const t of trails) this.trailByDest.set(`piste-${t.id}`, t);
    this.invalidateTrails();
    if (this.visible) this.draw();
  }

  /** Remontees : tracees en traits discontinus cyan (calque « Remontees »). */
  setLifts(lifts: LiftLike[]): void {
    this.lifts = lifts;
    this.invalidateTrails();
    if (this.visible) this.draw();
  }

  /** Stations et villages : icones maison + nom (calque « Stations »). */
  setResorts(resorts: ResortDef[]): void {
    this.resorts = resorts;
    if (this.visible) this.draw();
  }

  private invalidateTrails(): void {
    this.trailLayer = null;
    this.trailLayerKey = '';
  }

  getSelectedId(): string | null {
    return this.selectedId;
  }

  getGuideId(): string | null {
    return this.guideId;
  }

  select(id: string | null): void {
    if (id && !this.dests.some((d) => d.id === id)) return;
    this.selectedId = id;
    this.updateListSelection();
    this.updateSelectionPanel();
    if (this.visible) this.draw();
  }

  /** Teleporte vers la destination selectionnee (bouton « Se téléporter »). */
  teleportSelected(): void {
    if (this.selectedId) this.teleportTo(this.selectedId);
  }

  /** Active le guidage GPS vers la destination selectionnee (bouton « Guider »). */
  guideSelected(): void {
    if (!this.selectedId) return;
    const d = this.dests.find((x) => x.id === this.selectedId);
    if (d) this.onGuide?.(d);
  }

  /** Marque la destination guidee (ou null) pour l'afficher sur la carte. */
  setGuide(id: string | null): void {
    this.guideId = id;
    if (this.visible) this.draw();
  }

  /** Trace du dernier parcours a afficher. */
  setTrace(points: Array<{ x: number; z: number }>): void {
    this.trace = points;
    if (this.visible) this.draw();
  }

  /** Appele quand l'utilisateur efface la trace (le jeu vide aussi son historique). */
  onTraceClear: (() => void) | null = null;

  clearTrace(): void {
    this.trace = [];
    this.onTraceClear?.();
    if (this.visible) this.draw();
  }

  /** Image de fond de la carte (relief pur, pour la mini-carte), construite au besoin. */
  baseCanvas(): HTMLCanvasElement {
    if (!this.base) this.base = buildMapBase(this.hf);
    return this.base;
  }

  /** Image du calque pistes / remontees (pour la mini-carte), construite au besoin. */
  trailLayerCanvas(): HTMLCanvasElement | null {
    this.ensureTrailLayer();
    return this.trailLayer;
  }

  open(): void {
    if (!this.base) this.base = buildMapBase(this.hf);
    if (!this.labeledBase) this.labeledBase = buildMapLabels(this.base);
    this.root.classList.remove('hidden');
    this.visible = true;
    this.renderList();
    this.updateSelectionPanel();
    this.renderLayers();
    this.renderFilters();
    this.draw();
  }

  close(): void {
    this.root.classList.add('hidden');
    this.visible = false;
    this.hoverId = null;
    this.hoverPoint = null;
    this.drag = null;
    this.hideTip();
  }

  updateMarker(data: MarkerData): void {
    this.marker = data;
    if (this.visible) this.draw();
  }

  // ------------------------------------------------------------ zoom / deplacement

  /** Change le zoom (1 a 6) en gardant le centre courant. */
  setZoom(z: number, anchorMapX?: number, anchorMapY?: number): void {
    const next = clamp(z, MAP_MIN_ZOOM, MAP_MAX_ZOOM);
    if (anchorMapX !== undefined && anchorMapY !== undefined) {
      // Garde le point de carte donne sous le memes pixels (zoom vers le curseur).
      const sx = MAP_SIZE / 2 + (anchorMapX - this.cx) * this.zoom;
      const sy = MAP_SIZE / 2 + (anchorMapY - this.cy) * this.zoom;
      this.zoom = next;
      this.cx = anchorMapX - (sx - MAP_SIZE / 2) / next;
      this.cy = anchorMapY - (sy - MAP_SIZE / 2) / next;
    } else {
      this.zoom = next;
    }
    this.clampCentre();
    if (this.visible) this.draw();
  }

  resetView(): void {
    this.zoom = 1;
    this.cx = MAP_SIZE / 2;
    this.cy = MAP_SIZE / 2;
    if (this.visible) this.draw();
  }

  /** Recentre la carte sur un point du monde (sans changer le zoom). */
  centerOn(worldX: number, worldZ: number): void {
    this.cx = ((worldX + WORLD.half) / WORLD.size) * MAP_SIZE;
    this.cy = ((worldZ + WORLD.half) / WORLD.size) * MAP_SIZE;
    this.clampCentre();
    if (this.visible) this.draw();
  }

  private clampCentre(): void {
    const half = MAP_SIZE / (2 * this.zoom);
    this.cx = clamp(this.cx, half, MAP_SIZE - half);
    this.cy = clamp(this.cy, half, MAP_SIZE - half);
  }

  private viewRect(): ViewRect {
    const half = MAP_SIZE / (2 * this.zoom);
    return { x0: this.cx - half, y0: this.cy - half, x1: this.cx + half, y1: this.cy + half };
  }

  // ------------------------------------------------------------------ layout

  private buildLayout(): void {
    const card = this.canvas.closest('.map-card') as HTMLElement | null;
    const canvas = this.canvas;
    const closeBtn = el('btn-map-close');
    const noteEl = closeBtn.previousElementSibling as HTMLElement | null;
    if (!card) return;

    card.style.width = 'min(1240px, 97vw)';
    card.style.maxWidth = '97vw';
    card.style.maxHeight = '95vh';
    card.style.textAlign = 'left';
    card.style.padding = '16px 18px';
    card.style.display = 'flex';
    card.style.gap = '16px';
    card.style.alignItems = 'stretch';

    // Colonne gauche : titre, outils de zoom, carte, note + bouton fermer.
    const left = document.createElement('div');
    left.style.cssText = 'display:flex;flex-direction:column;align-items:center;min-width:0;flex:1 1 0;';
    canvas.style.width = 'min(100%, calc(95vh - 190px))';
    canvas.style.maxWidth = '100%';
    canvas.style.height = 'auto';
    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'none';
    const head = card.querySelector('.map-head');
    if (head) left.appendChild(head);

    // Barre d'outils au-dessus de la carte : zoom, vue globale, trace.
    this.toolsEl = document.createElement('div');
    this.toolsEl.className = 'mp-tools';
    this.toolsEl.innerHTML =
      '<button type="button" data-zoom="out" title="Dézoomer (−)">−</button>' +
      '<span class="mp-zoomval" id="mp-zoomval">×1.0</span>' +
      '<button type="button" data-zoom="in" title="Zoomer (+)">+</button>' +
      '<button type="button" data-zoom="reset" title="Vue globale du domaine">Vue globale</button>' +
      '<button type="button" data-zoom="trace" title="Effacer la trace du dernier parcours">Effacer la trace</button>';
    this.toolsEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button[data-zoom]') as HTMLButtonElement | null;
      if (!b) return;
      switch (b.dataset.zoom) {
        case 'in':
          this.setZoom(this.zoom * 1.35);
          break;
        case 'out':
          this.setZoom(this.zoom / 1.35);
          break;
        case 'reset':
          this.resetView();
          break;
        case 'trace':
          this.clearTrace();
          break;
      }
    });
    left.appendChild(this.toolsEl);
    this.zoomValEl = this.toolsEl.querySelector('#mp-zoomval') as HTMLSpanElement;

    left.appendChild(canvas);
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;margin-top:6px;flex-wrap:wrap;';
    if (noteEl && noteEl.tagName === 'P') {
      noteEl.textContent = 'Molette : zoom · glisser : déplacer · survol : nom, altitude et distance · clic : s’y téléporter. Fermez avec M ou Échap.';
      noteEl.style.margin = '0';
      foot.appendChild(noteEl);
    }
    closeBtn.style.marginTop = '0';
    closeBtn.style.padding = '7px 14px';
    foot.appendChild(closeBtn);
    left.appendChild(foot);

    // Colonne droite : panneau des destinations.
    const panel = document.createElement('div');
    panel.className = 'mp-panel';
    panel.style.cssText = 'flex:0 0 330px;max-height:calc(95vh - 34px);';
    panel.innerHTML =
      '<div class="mp-title">Destinations <span id="mp-count"></span></div>' +
      '<input id="mp-search" class="mp-search" type="search" autocomplete="off" spellcheck="false" placeholder="Rechercher : piste, sommet, gare, station…" aria-label="Rechercher une destination">' +
      '<div id="mp-layers" class="mp-layers" aria-label="Calques de la carte"></div>' +
      '<div id="mp-filters" class="mp-filters" aria-label="Filtres des pistes"></div>' +
      '<div id="mp-list" class="mp-list" role="listbox" aria-label="Destinations"></div>' +
      '<div class="mp-sel">' +
      '<div id="mp-sel-name" class="mp-sel-name">—</div>' +
      '<div id="mp-sel-hint" class="mp-sel-hint">Survolez ou cliquez un point ou une piste sur la carte, ou choisissez dans la liste.</div>' +
      '<div class="mp-sel-actions">' +
      '<button id="mp-go" class="mp-go primary" type="button" disabled>Se téléporter</button>' +
      '<button id="mp-guide" class="mp-go" type="button" disabled>Guider</button>' +
      '</div>' +
      '</div>' +
      '<div class="mp-legend">' +
      '<span><i style="background:#ff8a2a"></i>Départ</span>' +
      '<span><i style="background:#d29a6a"></i>Refuge</span>' +
      '<span><i style="background:#d29a6a"></i>Station</span>' +
      '<span><i style="background:#38e8ff"></i>Remontée</span>' +
      '<span><i class="bar" style="background:#2fa84f"></i>Vert</span>' +
      '<span><i class="bar" style="background:#2f7fd6"></i>Bleu</span>' +
      '<span><i class="bar" style="background:#d63a32"></i>Rouge</span>' +
      '<span><i class="bar" style="background:#1c1c22"></i>Noir</span>' +
      '<span><i class="bar" style="background:#e0ad19"></i>Jaune freeride</span>' +
      '<span><i class="bar" style="background:#ff5ad1"></i>Trace GPS</span>' +
      '</div>';

    card.appendChild(left);
    card.appendChild(panel);

    this.countEl = panel.querySelector('#mp-count') as HTMLSpanElement;
    this.searchEl = panel.querySelector('#mp-search') as HTMLInputElement;
    this.listEl = panel.querySelector('#mp-list') as HTMLDivElement;
    this.selNameEl = panel.querySelector('#mp-sel-name') as HTMLDivElement;
    this.selHintEl = panel.querySelector('#mp-sel-hint') as HTMLDivElement;
    this.goBtn = panel.querySelector('#mp-go') as HTMLButtonElement;
    this.guideBtn = panel.querySelector('#mp-guide') as HTMLButtonElement;
    this.layersEl = panel.querySelector('#mp-layers') as HTMLDivElement;
    this.filtersEl = panel.querySelector('#mp-filters') as HTMLDivElement;

    this.tipEl = document.createElement('div');
    this.tipEl.className = 'mp-tip';
    this.root.appendChild(this.tipEl);

    this.searchEl.addEventListener('input', () => {
      this.filter = this.searchEl.value;
      this.renderList();
    });
    this.searchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !this.selectedId) {
        const first = this.visibleDests()[0];
        if (first) this.select(first.id);
      }
    });
    this.goBtn.addEventListener('click', () => this.teleportSelected());
    this.guideBtn.addEventListener('click', () => this.guideSelected());

    // Calques : pistes, remontees, stations.
    this.layersEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button[data-layer]') as HTMLButtonElement | null;
      if (!b) return;
      const key = b.dataset.layer as keyof MapView['layers'];
      if (!(key in this.layers)) return;
      this.layers[key] = !this.layers[key];
      this.renderLayers();
      if (key !== 'stations') this.invalidateTrails();
      this.draw();
    });
    // Filtres des pistes : couleur et type.
    this.filtersEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      if (b.dataset.fdiff) this.filterDiff = b.dataset.fdiff as TrailDifficulty | 'all';
      if (b.dataset.ftype) this.filterType = b.dataset.ftype as TrailType | 'all';
      this.renderFilters();
      this.invalidateTrails();
      this.renderList();
      this.updateSelectionPanel();
      this.draw();
    });
    this.filtersEl.addEventListener('change', (e) => {
      const sel = e.target as HTMLSelectElement;
      if (sel && sel.id === 'mp-ftype') {
        this.filterType = sel.value as TrailType | 'all';
        this.renderFilters();
        this.invalidateTrails();
        this.renderList();
        this.updateSelectionPanel();
        this.draw();
      }
    });
  }

  // --------------------------------------------------------- calques / filtres

  private renderLayers(): void {
    if (!this.layersEl) return;
    const defs: Array<[keyof MapView['layers'], string, string]> = [
      ['trails', 'Pistes', DIFFICULTY_META.red.color],
      ['lifts', 'Remontées', '#38e8ff'],
      ['stations', 'Stations', '#ffcf7a'],
      ['mountains', 'VTT & montagne', '#8bdc4f'],
    ];
    let html = '';
    for (const [key, label, col] of defs) {
      html += `<button type="button" data-layer="${key}" class="${this.layers[key] ? 'on' : ''}" aria-pressed="${this.layers[key] ? 'true' : 'false'}"><i style="background:${col}"></i>${label}</button>`;
    }
    this.layersEl.innerHTML = html;
  }

  private renderFilters(): void {
    if (!this.filtersEl) return;
    let html = '<span class="mp-flabel">Couleur</span>';
    const diffs: Array<TrailDifficulty | 'all'> = ['all', ...DIFFICULTY_ORDER];
    for (const d of diffs) {
      const dot = d === 'all' ? '' : `<i style="background:${DIFFICULTY_META[d].color}"></i>`;
      html += `<button type="button" data-fdiff="${d}" class="${this.filterDiff === d ? 'active' : ''}">${dot}${d === 'all' ? 'Toutes' : DIFFICULTY_META[d].label.split(' ')[0]}</button>`;
    }
    html += '<span class="mp-flabel">Type</span><select id="mp-ftype" aria-label="Type de piste"><option value="all">Tous</option>';
    for (const ty of TRAIL_TYPES) {
      html += `<option value="${ty}"${this.filterType === ty ? ' selected' : ''}>${TRAIL_TYPE_LABEL[ty]}</option>`;
    }
    html += '</select>';
    this.filtersEl.innerHTML = html;
  }

  /** Vrai si la piste passe les filtres couleur / type en cours. */
  trailMatches(t: TrailDef): boolean {
    return (this.filterDiff === 'all' || t.difficulty === this.filterDiff) && (this.filterType === 'all' || t.type === this.filterType);
  }

  private renderList(): void {
    if (!this.listEl) return;
    this.listEl.innerHTML = '';
    this.itemEls.clear();
    this.groupsEl.clear();
    const visible = this.visibleDests();
    let total = 0;
    for (const d of this.dests) if (this.match(d)) total++;
    this.countEl.textContent = `${total} / ${this.dests.length} destinations`;
    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mp-empty';
      empty.textContent = this.dests.length === 0 ? 'Destinations en cours de chargement…' : 'Aucune destination ne correspond à cette recherche.';
      this.listEl.appendChild(empty);
      return;
    }
    let currentGroupName = '';
    for (const d of visible) {
      if (d.group !== currentGroupName) {
        currentGroupName = d.group;
        const h = document.createElement('div');
        h.className = 'mp-group';
        h.textContent = d.group;
        this.listEl.appendChild(h);
        this.groupsEl.set(d.group, h);
      }
      const item = document.createElement('div');
      item.className = 'mp-item';
      item.dataset.dest = d.id;
      item.setAttribute('role', 'option');
      item.tabIndex = 0;
      item.title = `${d.name} — ${d.hint}`;
      const dot = document.createElement('span');
      const td = this.trailByDest.get(d.id);
      dot.className = td ? 'mp-dot trail' : 'mp-dot';
      dot.style.background = td ? DIFFICULTY_META[td.difficulty].color : KIND_COLOR[d.kind] ?? '#ffffff';
      const main = document.createElement('span');
      main.className = 'mp-main';
      const name = document.createElement('span');
      name.className = 'mp-name';
      name.textContent = d.name;
      const hint = document.createElement('span');
      hint.className = 'mp-hint';
      hint.textContent = d.hint;
      main.appendChild(name);
      main.appendChild(hint);
      const guide = document.createElement('button');
      guide.type = 'button';
      guide.className = 'mp-rowguide';
      guide.textContent = 'Guider';
      guide.title = `Guider vers ${d.name}`;
      guide.addEventListener('click', (e) => {
        e.stopPropagation();
        this.select(d.id);
        this.onGuide?.(d);
      });
      item.appendChild(dot);
      item.appendChild(main);
      item.appendChild(guide);
      item.addEventListener('click', () => {
        this.select(d.id);
        const row = this.itemEls.get(d.id);
        if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
      });
      item.addEventListener('dblclick', () => this.teleportTo(d.id));
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.teleportTo(d.id);
        }
      });
      this.listEl.appendChild(item);
      this.itemEls.set(d.id, item);
    }
    this.updateListSelection();
  }

  private visibleDests(): MapDest[] {
    return this.dests.filter((d) => this.match(d));
  }

  private match(d: MapDest): boolean {
    const td = this.trailByDest.get(d.id);
    if (td && !this.trailMatches(td)) return false;
    const q = norm(this.filter.trim());
    if (!q) return true;
    return norm(`${d.name} ${d.hint} ${d.group}`).includes(q);
  }

  private updateListSelection(): void {
    for (const [id, item] of this.itemEls) {
      const on = id === this.selectedId;
      item.classList.toggle('sel', on);
      item.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  private updateSelectionPanel(): void {
    const d = this.selectedId ? this.dests.find((x) => x.id === this.selectedId) ?? null : null;
    if (d) {
      const rel = this.marker ? Math.hypot(d.x - this.marker.x, d.z - this.marker.z) : null;
      this.selNameEl.textContent = d.name;
      this.selHintEl.textContent = `${d.hint}${rel !== null ? ` · à ${fmtKm(rel)}` : ''} · ${Math.round(d.y).toLocaleString('fr-FR')} m · X ${Math.round(d.x)} / Z ${Math.round(d.z)}`;
      this.goBtn.disabled = !this.onTeleport;
      this.guideBtn.disabled = !this.onGuide;
      this.guideBtn.textContent = this.guideId === d.id ? 'Guidage actif ✓' : 'Guider';
    } else {
      this.selNameEl.textContent = '—';
      this.selHintEl.textContent = 'Survolez ou cliquez un point sur la carte, ou choisissez dans la liste.';
      this.goBtn.disabled = true;
      this.guideBtn.disabled = true;
      this.guideBtn.textContent = 'Guider';
    }
  }

  private teleportTo(id: string): void {
    const d = this.dests.find((x) => x.id === id);
    if (!d) return;
    if (!this.onTeleport) return;
    this.selectedId = id;
    this.updateListSelection();
    this.updateSelectionPanel();
    this.hideTip();
    this.onTeleport(d);
  }

  // -------------------------------------------------------------- interactions

  /** Conversion client -> pixels canvas (toujours juste, meme apres redimensionnement). */
  private toCanvas(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - r.left) / Math.max(1, r.width)) * MAP_SIZE,
      y: ((clientY - r.top) / Math.max(1, r.height)) * MAP_SIZE,
    };
  }

  /** Conversion client -> coordonnees carte (0..MAP_SIZE), zoom et decalage compris. */
  private toMap(clientX: number, clientY: number): { x: number; y: number } {
    const c = this.toCanvas(clientX, clientY);
    return {
      x: this.cx + (c.x - MAP_SIZE / 2) / this.zoom,
      y: this.cy + (c.y - MAP_SIZE / 2) / this.zoom,
    };
  }

  private destPx(d: MapDest): { x: number; y: number } {
    return {
      x: ((d.x + WORLD.half) / WORLD.size) * MAP_SIZE,
      y: ((d.z + WORLD.half) / WORLD.size) * MAP_SIZE,
    };
  }

  private bindCanvas(): void {
    this.canvas.addEventListener('wheel', (e) => {
      if (!this.visible) return;
      e.preventDefault();
      const p = this.toMap(e.clientX, e.clientY);
      // Pas doux : environ x1,1 par cran (les boutons + / - gardent les grands sauts).
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      this.setZoom(this.zoom * factor, p.x, p.y);
    }, { passive: false });

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.visible) return;
      if (e.button !== 0 && e.button !== 2) return;
      this.drag = { sx: e.clientX, sy: e.clientY, cx: this.cx, cy: this.cy, moved: false, button: e.button };
      this.canvas.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.visible) return;
      const dr = this.drag;
      if (dr) {
        const dx = e.clientX - dr.sx;
        const dy = e.clientY - dr.sy;
        if (!dr.moved && Math.hypot(dx, dy) > 4) dr.moved = true;
        if (dr.moved) {
          const r = this.canvas.getBoundingClientRect();
          const k = MAP_SIZE / Math.max(1, r.width) / this.zoom;
          this.cx = dr.cx - dx * k;
          this.cy = dr.cy - dy * k;
          this.clampCentre();
          this.hideTip();
          this.draw();
        }
        return;
      }
      const r = this.canvas.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
        if (this.hoverId !== null || this.hoverPoint !== null) {
          this.hoverId = null;
          this.hoverPoint = null;
          this.draw();
        }
        return;
      }
      this.hoverAt(e.clientX, e.clientY);
    });

    window.addEventListener('mouseup', () => {
      if (!this.drag) return;
      if (this.drag.moved) this.suppressClick = true;
      this.drag = null;
      this.canvas.style.cursor = 'grab';
    });

    this.canvas.addEventListener('mouseleave', () => {
      this.hideTip();
      if (this.hoverId !== null || this.hoverPoint !== null) {
        this.hoverId = null;
        this.hoverPoint = null;
        this.draw();
      }
    });

    this.canvas.addEventListener('click', (e) => {
      if (!this.visible) return;
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      const hit = this.hitTest(e.clientX, e.clientY);
      if (hit) {
        this.teleportTo(hit.id);
      } else if (this.selectedId !== null) {
        this.select(null);
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Survol : destination sous le curseur, ou point du terrain (altitude + distance). */
  private hoverAt(clientX: number, clientY: number): void {
    const hit = this.hitTest(clientX, clientY);
    const id = hit ? hit.id : null;
    if (id !== this.hoverId) {
      this.hoverId = id;
      this.draw();
    }
    this.canvas.style.cursor = hit ? 'pointer' : 'grab';
    if (hit) {
      this.hoverPoint = null;
      const m = this.marker;
      const dist = m ? Math.hypot(hit.x - m.x, hit.z - m.z) : null;
      this.showTip(hit.name, `${hit.hint} · ${Math.round(hit.y).toLocaleString('fr-FR')} m${dist !== null ? ` · à ${fmtKm(dist)}` : ''} — cliquer pour s’y téléporter`, clientX, clientY);
      return;
    }
    const p = this.toMap(clientX, clientY);
    if (p.x < 0 || p.y < 0 || p.x > MAP_SIZE || p.y > MAP_SIZE) {
      this.hoverPoint = null;
      this.hideTip();
      return;
    }
    const wx = (p.x / MAP_SIZE) * WORLD.size - WORLD.half;
    const wz = (p.y / MAP_SIZE) * WORLD.size - WORLD.half;
    this.hoverPoint = { x: wx, z: wz };
    const alt = this.hf.heightAt(wx, wz);
    const m = this.marker;
    const dist = m ? Math.hypot(wx - m.x, wz - m.z) : null;
    const massif = this.hf.massifNameAt(wx, wz);
    this.showTip(`Point ${massif}`, `${Math.round(alt).toLocaleString('fr-FR')} m d’altitude${dist !== null ? ` · à ${fmtKm(dist)} de votre position` : ''} · X ${Math.round(wx)} / Z ${Math.round(wz)}`, clientX, clientY);
  }

  private hitTest(clientX: number, clientY: number): MapDest | null {
    const p = this.toMap(clientX, clientY);
    const r = this.canvas.getBoundingClientRect();
    const scale = MAP_SIZE / Math.max(1, r.width);
    const threshold = (14 * scale) / this.zoom;
    let best: MapDest | null = null;
    let bd = threshold;
    for (const d of this.dests) {
      if (!this.match(d)) continue;
      const q = this.destPx(d);
      const dist = Math.hypot(q.x - p.x, q.y - p.y);
      if (dist <= bd) {
        bd = dist;
        best = d;
      }
    }
    if (best || !this.layers.trails) return best;
    // Aucune destination sous le curseur : on teste les traces de pistes.
    const lim = ((7 * scale) / this.zoom) * 2;
    let bt: TrailDef | null = null;
    let btd = lim;
    for (const t of this.trails) {
      if (!this.trailMatches(t)) continue;
      for (let i = 0; i < t.points.length; i += 2) {
        const qx = ((t.points[i].x + WORLD.half) / WORLD.size) * MAP_SIZE;
        const qy = ((t.points[i].z + WORLD.half) / WORLD.size) * MAP_SIZE;
        const dd = Math.hypot(qx - p.x, qy - p.y);
        if (dd < btd) {
          btd = dd;
          bt = t;
        }
      }
    }
    if (!bt) return null;
    return this.destById.get(`piste-${bt.id}`) ?? null;
  }

  private showTip(title: string, sub: string, clientX: number, clientY: number): void {
    this.tipEl.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = title;
    const s = document.createElement('span');
    s.textContent = sub;
    this.tipEl.appendChild(b);
    this.tipEl.appendChild(s);
    this.tipEl.style.display = 'block';
    const tw = 300;
    const left = clamp(clientX + 16, 8, window.innerWidth - tw - 8);
    const top = clamp(clientY + 16, 8, window.innerHeight - 74);
    this.tipEl.style.left = `${left}px`;
    this.tipEl.style.top = `${top}px`;
  }

  private hideTip(): void {
    if (this.tipEl) this.tipEl.style.display = 'none';
  }

  // ------------------------------------------------------------------- rendu

  /**
   * Dessine une destination. Les tailles sont divisees par le zoom pour garder
   * des marqueurs et des libelles lisibles a taille constante a l'ecran.
   */
  private drawDest(d: MapDest, mode: 'normal' | 'hover' | 'selected', ctx: CanvasRenderingContext2D, vr: ViewRect): void {
    // Les pistes sont dessinees comme traces (calque Pistes), pas comme des points.
    if (this.trailByDest.has(d.id)) return;
    if (d.kind === 'station' && !this.layers.stations) return;
    if (MOUNTAIN_KINDS.has(d.kind) && !this.layers.mountains) return;
    const p = this.destPx(d);
    if (p.x < vr.x0 - 4 || p.x > vr.x1 + 4 || p.y < vr.y0 - 4 || p.y > vr.y1 + 4) return;
    const z = this.zoom;
    const color = KIND_COLOR[d.kind] ?? '#ffffff';
    const big = mode !== 'normal';
    const r = (d.kind === 'depart' ? 6 : big ? 6.5 : 4.2) / z;
    ctx.save();
    // Halo pour la destination survolee / selectionnee.
    if (big) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 6 / z, 0, Math.PI * 2);
      ctx.fillStyle = mode === 'selected' ? 'rgba(255, 138, 42, 0.32)' : 'rgba(255, 255, 255, 0.26)';
      ctx.fill();
    }
    ctx.beginPath();
    if (d.kind === 'sommet') {
      // Triangle pour les sommets.
      ctx.moveTo(p.x, p.y - r - 2 / z);
      ctx.lineTo(p.x + r + 1.5 / z, p.y + r);
      ctx.lineTo(p.x - r - 1.5 / z, p.y + r);
      ctx.closePath();
    } else if (d.kind === 'gare') {
      // Losange pour les gares.
      ctx.moveTo(p.x, p.y - r - 1.5 / z);
      ctx.lineTo(p.x + r + 1.5 / z, p.y);
      ctx.lineTo(p.x, p.y + r + 1.5 / z);
      ctx.lineTo(p.x - r - 1.5 / z, p.y);
      ctx.closePath();
    } else {
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = (mode === 'selected' ? 2.6 : 1.6) / z;
    ctx.strokeStyle = mode === 'selected' ? '#ff8a2a' : mode === 'hover' ? '#ffffff' : 'rgba(8, 16, 32, 0.85)';
    ctx.stroke();
    ctx.restore();

    // Niveau de detail : les libelles des destinations apparaissent en zoomant.
    const showLabel = big || (z >= 2.2 && d.kind !== 'piste');
    if (showLabel) {
      const label = d.name;
      ctx.save();
      ctx.font = `700 ${13 / z}px system-ui, sans-serif`;
      const w = ctx.measureText(label).width;
      const padX = 6 / z;
      const lx = clamp(p.x + r + 10 / z, vr.x0 + padX + 2, Math.max(vr.x0 + padX + 2, vr.x1 - w - padX * 3));
      let ly = p.y - 2 / z;
      if (ly < vr.y0 + 12 / z) ly = vr.y0 + 12 / z;
      // Lisibilite en zoom : un libelle ordinaire qui chevauche un libelle deja pose est masque.
      if (!big && !this.claimLabelBox(lx - padX, ly - 11 / z, lx + w + padX, ly + 10 / z)) {
        ctx.restore();
        return;
      }
      ctx.fillStyle = 'rgba(8, 16, 32, 0.86)';
      ctx.beginPath();
      ctx.roundRect(lx - padX, ly - 11 / z, w + padX * 2, 20 / z, 6 / z);
      ctx.fill();
      ctx.strokeStyle = mode === 'selected' ? '#ff8a2a' : 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 1.2 / z;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
  }

  private ensureTrailLayer(): void {
    ensureTrailLayer(this);
  }

  /** Vrai si la boite ne chevauche aucun libelle deja place (et la reserve si libre). */
  private claimLabelBox(x0: number, y0: number, x1: number, y1: number): boolean {
    for (const b of this.labelBoxes) {
      if (x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0) return false;
    }
    this.labelBoxes.push({ x0, y0, x1, y1 });
    return true;
  }

  private draw(): void {
    const ctx = this.ctx;
    const z = this.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    const ox = MAP_SIZE / 2 - this.cx * z;
    const oy = MAP_SIZE / 2 - this.cy * z;
    ctx.setTransform(z, 0, 0, z, ox, oy);
    // Fond haute definition (2048 px) dessine dans le repere logique (0..MAP_SIZE).
    // En zoom, uniquement le relief pur : les annotations fixes grossiraient avec lui.
    const bg = z > 1.4 && this.base ? this.base : this.labeledBase ?? this.base;
    if (bg) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bg, 0, 0, MAP_SIZE, MAP_SIZE);
    }
    // Cadre : domaine.
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2 / z;
    ctx.strokeRect(1, 1, MAP_SIZE - 2, MAP_SIZE - 2);

    const vr = this.viewRect();
    // Calques : remontees, pistes, stations (mis en cache, haute definition en zoom).
    this.ensureTrailLayer();
    if (this.trailLayer) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.trailLayer, 0, 0, MAP_SIZE, MAP_SIZE);
    }

    // Noms des pistes visibles une fois zoome (niveau de detail).
    // Les libelles qui se chevauchent sont masques (priorite a la lisibilite).
    this.labelBoxes = [];
    if (this.layers.trails && z >= 3) {
      ctx.save();
      ctx.font = `600 ${11 / z}px system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.lineWidth = 3 / z;
      ctx.strokeStyle = 'rgba(8, 16, 32, 0.9)';
      ctx.fillStyle = '#f4f8ff';
      for (const t of this.trails) {
        if (!this.trailMatches(t)) continue;
        const pts = t.points;
        const mid = pts[Math.floor(pts.length / 2)];
        const mx = ((mid.x + WORLD.half) / WORLD.size) * MAP_SIZE;
        const my = ((mid.z + WORLD.half) / WORLD.size) * MAP_SIZE;
        if (mx < vr.x0 || mx > vr.x1 || my < vr.y0 || my > vr.y1) continue;
        const label = `${t.number} · ${t.name}`;
        const w = ctx.measureText(label).width;
        if (!this.claimLabelBox(mx - 1 / z, my - 11 / z, mx + w + 5 / z, my + 1 / z)) continue;
        ctx.strokeText(label, mx + 4 / z, my - 5 / z);
        ctx.fillText(label, mx + 4 / z, my - 5 / z);
      }
      ctx.restore();
    }

    // Stations et villages : icone maison + nom a taille constante a l'ecran.
    drawStationsOverlay(this, ctx, z, vr);

    // Trace du dernier parcours (trace GPS).
    const trc = this.trace;
    if (trc.length >= 2) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < trc.length; i++) {
        const x = ((trc[i].x + WORLD.half) / WORLD.size) * MAP_SIZE;
        const y = ((trc[i].z + WORLD.half) / WORLD.size) * MAP_SIZE;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(8, 16, 32, 0.65)';
      ctx.lineWidth = 4.2 / z;
      ctx.stroke();
      ctx.strokeStyle = '#ff5ad1';
      ctx.lineWidth = 2.2 / z;
      ctx.stroke();
      const last = trc[trc.length - 1];
      const lx = ((last.x + WORLD.half) / WORLD.size) * MAP_SIZE;
      const ly = ((last.z + WORLD.half) / WORLD.size) * MAP_SIZE;
      ctx.beginPath();
      ctx.arc(lx, ly, 3.4 / z, 0, Math.PI * 2);
      ctx.fillStyle = '#ff5ad1';
      ctx.fill();
      ctx.restore();
    }

    // Destinations : normales d'abord, puis survolee / selectionnee au-dessus.
    const hovered = this.hoverId ? this.dests.find((d) => d.id === this.hoverId) ?? null : null;
    const selected = this.selectedId ? this.dests.find((d) => d.id === this.selectedId) ?? null : null;
    for (const d of this.dests) {
      if (!this.match(d)) continue;
      if (d === hovered || d === selected) continue;
      this.drawDest(d, 'normal', ctx, vr);
    }
    if (selected) this.drawDest(selected, 'selected', ctx, vr);
    if (hovered && hovered !== selected) this.drawDest(hovered, 'hover', ctx, vr);

    // Repere de la destination guidee (GPS actif).
    if (this.guideId) {
      const gd = this.destById.get(this.guideId);
      if (gd) {
        const gp = this.destPx(gd);
        ctx.save();
        const pulse = 7 + Math.sin(performance.now() / 220) * 1.8;
        ctx.beginPath();
        ctx.arc(gp.x, gp.y, (pulse + 5) / z, 0, Math.PI * 2);
        ctx.strokeStyle = '#38e8ff';
        ctx.lineWidth = 2.4 / z;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(gp.x, gp.y, (pulse + 5) / z, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 232, 255, 0.18)';
        ctx.fill();
        ctx.restore();
      }
    }

    // Surlignage des pistes : selectionnee puis survolee (au-dessus des points).
    const selTrail = selected ? this.trailByDest.get(selected.id) ?? null : null;
    const hovTrail = hovered ? this.trailByDest.get(hovered.id) ?? null : null;
    if (selTrail) drawTrailHi(ctx, selTrail, true, 1 / z);
    if (hovTrail && hovTrail !== selTrail) drawTrailHi(ctx, hovTrail, false, 1 / z);

    // Curseur de survol (point du terrain).
    if (this.hoverPoint && !hovered) {
      const hx = ((this.hoverPoint.x + WORLD.half) / WORLD.size) * MAP_SIZE;
      const hy = ((this.hoverPoint.z + WORLD.half) / WORLD.size) * MAP_SIZE;
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6 / z;
      ctx.beginPath();
      ctx.arc(hx, hy, 6 / z, 0, Math.PI * 2);
      ctx.moveTo(hx - 10 / z, hy);
      ctx.lineTo(hx + 10 / z, hy);
      ctx.moveTo(hx, hy - 10 / z);
      ctx.lineTo(hx, hy + 10 / z);
      ctx.stroke();
      ctx.restore();
    }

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
      ctx.arc(0, 0, 13 / z, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 120, 40, 0.25)';
      ctx.fill();
      ctx.rotate(Math.atan2(fz, fx));
      // triangle oriente selon la visee (repere carte : +x vers l'est, +y vers le sud)
      ctx.beginPath();
      ctx.moveTo(13 / z, 0);
      ctx.lineTo(-8 / z, 8 / z);
      ctx.lineTo(-4 / z, 0);
      ctx.lineTo(-8 / z, -8 / z);
      ctx.closePath();
      ctx.fillStyle = '#ff7a1a';
      ctx.fill();
      ctx.lineWidth = 2 / z;
      ctx.strokeStyle = '#24140a';
      ctx.stroke();
      ctx.restore();
      this.posEl.textContent = `${m.massif} · ${Math.round(m.altitude).toLocaleString('fr-FR')} m · X ${Math.round(m.x)} / Z ${Math.round(m.z)}`;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.zoomValEl) this.zoomValEl.textContent = `×${z.toFixed(2)}`;
  }
}
