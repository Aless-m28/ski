import type { Heightfield } from '../world/Heightfield';
import { WORLD } from '../world/WorldConfig';
import { clamp } from '../world/Random';
import type { DestKind, LiftLike, MapDest } from './Destinations';
import { buildMapBase, MAP_SIZE } from './MapBase';
import { drawTrailHi, ensureTrailLayer } from './MapLayers';
import { DIFFICULTY_META, DIFFICULTY_ORDER, TRAIL_TYPE_LABEL, TRAIL_TYPES, type TrailDef, type TrailDifficulty, type TrailType } from '../world/Trails';
import type { ResortDef } from '../world/Resorts';

const KIND_COLOR: Record<DestKind, string> = {
  depart: '#ff8a2a',
  // station : couleur de la pastille (icone maison dessinee a part)

  sommet: '#ffd23f',
  station: '#d29a6a',
  refuge: '#d29a6a',
  gare: '#38e8ff',
  vol: '#7fb8ff',
  park: '#b48cff',
  piste: '#57d68a',
};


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

interface MarkerData {
  x: number;
  z: number;
  yaw: number;
  altitude: number;
  massif: string;
}

/**
 * Carte topographique du domaine (touche M) : relief ombre, massifs, position du
 * skieur, destinations cliquables (teleportation) et liste consultable.
 */
export class MapView {
  visible = false;
  private readonly root = el('map');
  private readonly canvas = el('map-canvas') as HTMLCanvasElement;
  private readonly posEl = el('map-pos');
  private readonly ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null;
  private marker: MarkerData | null = null;

  private dests: MapDest[] = [];
  private hoverId: string | null = null;
  private selectedId: string | null = null;
  private filter = '';
  trails: TrailDef[] = [];
  lifts: LiftLike[] = [];
  resorts: ResortDef[] = [];
  private readonly trailByDest = new Map<string, TrailDef>();
  private readonly destById = new Map<string, MapDest>();
  /** Calques de la carte (case a cocher dans le panneau). */
  layers = { trails: true, lifts: true, stations: true };
  filterDiff: TrailDifficulty | 'all' = 'all';
  filterType: TrailType | 'all' = 'all';
  trailLayer: HTMLCanvasElement | null = null;
  trailLayerKey = '';
  private layersEl!: HTMLDivElement;
  private filtersEl!: HTMLDivElement;

  // Elements du panneau (crees dynamiquement pour ne pas dependre du HTML).
  private countEl!: HTMLSpanElement;
  private searchEl!: HTMLInputElement;
  private listEl!: HTMLDivElement;
  private selNameEl!: HTMLDivElement;
  private selHintEl!: HTMLDivElement;
  private goBtn!: HTMLButtonElement;
  private tipEl!: HTMLDivElement;
  private readonly itemEls = new Map<string, HTMLButtonElement>();
  private readonly groupsEl = new Map<string, HTMLElement>();
  private readonly onTeleport?: (dest: MapDest) => void;

  constructor(
    private readonly hf: Heightfield,
    private readonly onClose: () => void,
    onTeleport?: (dest: MapDest) => void,
  ) {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponible pour la carte');
    this.ctx = ctx;
    this.onTeleport = onTeleport;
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

  /** Selectionne une destination (liste + carte). */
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

  open(): void {
    if (!this.base) this.base = buildMapBase(this.hf);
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
    this.hideTip();
  }

  updateMarker(data: MarkerData): void {
    this.marker = data;
    if (this.visible) this.draw();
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

    // Colonne gauche : titre, carte, note + bouton fermer.
    const left = document.createElement('div');
    left.style.cssText = 'display:flex;flex-direction:column;align-items:center;min-width:0;flex:1 1 0;';
    canvas.style.width = 'min(100%, calc(95vh - 150px))';
    canvas.style.maxWidth = '100%';
    canvas.style.height = 'auto';
    const head = card.querySelector('.map-head');
    if (head) left.appendChild(head);
    left.appendChild(canvas);
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;margin-top:6px;flex-wrap:wrap;';
    if (noteEl && noteEl.tagName === 'P') {
      noteEl.textContent = 'Massifs alpins fictifs — 48 × 48 km. Cliquez un point ou une destination pour vous y téléporter. Fermez avec M ou Échap.';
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
      '<button id="mp-go" class="mp-go primary" type="button" disabled>Se téléporter</button>' +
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
      '</div>';

    card.appendChild(left);
    card.appendChild(panel);

    this.countEl = panel.querySelector('#mp-count') as HTMLSpanElement;
    this.searchEl = panel.querySelector('#mp-search') as HTMLInputElement;
    this.listEl = panel.querySelector('#mp-list') as HTMLDivElement;
    this.selNameEl = panel.querySelector('#mp-sel-name') as HTMLDivElement;
    this.selHintEl = panel.querySelector('#mp-sel-hint') as HTMLDivElement;
    this.goBtn = panel.querySelector('#mp-go') as HTMLButtonElement;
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
    let currentGroup: HTMLElement | null = null;
    let currentGroupName = '';
    for (const d of visible) {
      if (d.group !== currentGroupName) {
        currentGroupName = d.group;
        const h = document.createElement('div');
        h.className = 'mp-group';
        h.textContent = d.group;
        this.listEl.appendChild(h);
        currentGroup = h;
        this.groupsEl.set(d.group, h);
      }
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'mp-item';
      item.dataset.dest = d.id;
      item.setAttribute('role', 'option');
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
      item.appendChild(dot);
      item.appendChild(main);
      item.addEventListener('click', () => {
        this.select(d.id);
        const el = this.itemEls.get(d.id);
        if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
      });
      item.addEventListener('dblclick', () => this.teleportTo(d.id));
      this.listEl.appendChild(item);
      this.itemEls.set(d.id, item);
      void currentGroup;
    }
    this.updateListSelection();
  }

  private visibleDests(): MapDest[] {
    return this.dests.filter((d) => this.match(d));
  }

  private match(d: MapDest): boolean {
    const td = this.trailByDest.get(d.id);
    if (td) {
      if (!this.trailMatches(td)) return false;
      if (this.filterDiff !== 'all' || this.filterType !== 'all') {
        // Filtre actif : on ne garde que les pistes (les autres destinations restent visibles).
      }
    }
    const q = norm(this.filter.trim());
    if (!q) return true;
    return norm(`${d.name} ${d.hint} ${d.group}`).includes(q);
  }

  private updateListSelection(): void {
    for (const [id, el] of this.itemEls) {
      const on = id === this.selectedId;
      el.classList.toggle('sel', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  private updateSelectionPanel(): void {
    const d = this.selectedId ? this.dests.find((x) => x.id === this.selectedId) ?? null : null;
    if (d) {
      this.selNameEl.textContent = d.name;
      this.selHintEl.textContent = `${d.hint} · X ${Math.round(d.x)} / Z ${Math.round(d.z)}`;
      this.goBtn.disabled = !this.onTeleport;
    } else {
      this.selNameEl.textContent = '—';
      this.selHintEl.textContent = 'Survolez ou cliquez un point sur la carte, ou choisissez dans la liste.';
      this.goBtn.disabled = true;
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

  private bindCanvas(): void {
    this.canvas.addEventListener('mousemove', (e) => {
      if (!this.visible) return;
      const hit = this.hitTest(e.clientX, e.clientY);
      const id = hit ? hit.id : null;
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.draw();
      }
      if (hit) {
        this.canvas.style.cursor = 'pointer';
        this.showTip(hit, e.clientX, e.clientY);
      } else {
        this.canvas.style.cursor = 'crosshair';
        this.hideTip();
      }
    });
    this.canvas.addEventListener('mouseleave', () => {
      this.hideTip();
      if (this.hoverId !== null) {
        this.hoverId = null;
        this.draw();
      }
      this.canvas.style.cursor = '';
    });
    this.canvas.addEventListener('click', (e) => {
      if (!this.visible) return;
      const hit = this.hitTest(e.clientX, e.clientY);
      if (hit) {
        this.teleportTo(hit.id);
      } else if (this.selectedId !== null) {
        this.select(null);
      }
    });
  }

  /** Conversion client -> pixels canvas (toujours juste, meme apres redimensionnement). */
  private toCanvas(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - r.left) / Math.max(1, r.width)) * MAP_SIZE,
      y: ((clientY - r.top) / Math.max(1, r.height)) * MAP_SIZE,
    };
  }

  private destPx(d: MapDest): { x: number; y: number } {
    return {
      x: ((d.x + WORLD.half) / WORLD.size) * MAP_SIZE,
      y: ((d.z + WORLD.half) / WORLD.size) * MAP_SIZE,
    };
  }

  private hitTest(clientX: number, clientY: number): MapDest | null {
    const p = this.toCanvas(clientX, clientY);
    const r = this.canvas.getBoundingClientRect();
    const scale = MAP_SIZE / Math.max(1, r.width);
    const threshold = 13 * Math.max(1, scale);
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
    const lim = Math.max(5, 7 * scale) * Math.max(1, scale);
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

  private showTip(d: MapDest, clientX: number, clientY: number): void {
    this.tipEl.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = d.name;
    const s = document.createElement('span');
    s.textContent = `${d.hint} — cliquer pour s’y téléporter`;
    this.tipEl.appendChild(b);
    this.tipEl.appendChild(s);
    this.tipEl.style.display = 'block';
    const tw = 270;
    const left = clamp(clientX + 16, 8, window.innerWidth - tw - 8);
    const top = clamp(clientY + 16, 8, window.innerHeight - 64);
    this.tipEl.style.left = `${left}px`;
    this.tipEl.style.top = `${top}px`;
  }

  private hideTip(): void {
    if (this.tipEl) this.tipEl.style.display = 'none';
  }

  // ------------------------------------------------------------------- rendu

  private drawDest(d: MapDest, mode: 'normal' | 'hover' | 'selected', ctx: CanvasRenderingContext2D): void {
    // Les pistes sont dessinees comme traces (calque Pistes), pas comme des points.
    if (this.trailByDest.has(d.id)) return;
    if (d.kind === 'station' && !this.layers.stations) return;
    const p = this.destPx(d);
    const color = KIND_COLOR[d.kind] ?? '#ffffff';
    const big = mode !== 'normal';
    const r = d.kind === 'depart' ? 6 : big ? 6.5 : 4.2;
    ctx.save();
    // Halo pour la destination survolee / selectionnee.
    if (big) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 6, 0, Math.PI * 2);
      ctx.fillStyle = mode === 'selected' ? 'rgba(255, 138, 42, 0.32)' : 'rgba(255, 255, 255, 0.26)';
      ctx.fill();
    }
    ctx.beginPath();
    if (d.kind === 'sommet') {
      // Triangle pour les sommets.
      ctx.moveTo(p.x, p.y - r - 2);
      ctx.lineTo(p.x + r + 1.5, p.y + r);
      ctx.lineTo(p.x - r - 1.5, p.y + r);
      ctx.closePath();
    } else if (d.kind === 'gare') {
      // Losange pour les gares.
      ctx.moveTo(p.x, p.y - r - 1.5);
      ctx.lineTo(p.x + r + 1.5, p.y);
      ctx.lineTo(p.x, p.y + r + 1.5);
      ctx.lineTo(p.x - r - 1.5, p.y);
      ctx.closePath();
    } else {
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = mode === 'selected' ? 2.6 : 1.6;
    ctx.strokeStyle = mode === 'selected' ? '#ff8a2a' : mode === 'hover' ? '#ffffff' : 'rgba(8, 16, 32, 0.85)';
    ctx.stroke();
    ctx.restore();

    if (big) {
      const label = d.name;
      ctx.save();
      ctx.font = '700 13px system-ui, sans-serif';
      const w = ctx.measureText(label).width;
      let lx = p.x + r + 10;
      let ly = p.y - 2;
      if (lx + w + 12 > MAP_SIZE - 6) lx = p.x - r - 10 - w - 12;
      if (ly < 12) ly = 12;
      ctx.fillStyle = 'rgba(8, 16, 32, 0.86)';
      ctx.beginPath();
      ctx.roundRect(lx - 6, ly - 11, w + 12, 20, 6);
      ctx.fill();
      ctx.strokeStyle = mode === 'selected' ? '#ff8a2a' : 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 1.2;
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

  private draw(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    if (this.base) ctx.drawImage(this.base, 0, 0);
    // Cadre : domaine.
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, MAP_SIZE - 2, MAP_SIZE - 2);
    // Calques : remontees, pistes, stations (mis en cache).
    this.ensureTrailLayer();
    if (this.trailLayer) ctx.drawImage(this.trailLayer, 0, 0);

    // Destinations : normales d'abord, puis survolee / selectionnee au-dessus.
    const hovered = this.hoverId ? this.dests.find((d) => d.id === this.hoverId) ?? null : null;
    const selected = this.selectedId ? this.dests.find((d) => d.id === this.selectedId) ?? null : null;
    for (const d of this.dests) {
      if (!this.match(d)) continue;
      if (d === hovered || d === selected) continue;
      this.drawDest(d, 'normal', ctx);
    }
    if (selected) this.drawDest(selected, 'selected', ctx);
    if (hovered && hovered !== selected) this.drawDest(hovered, 'hover', ctx);

    // Surlignage des pistes : selectionnee puis survolee (au-dessus des points).
    const selTrail = selected ? this.trailByDest.get(selected.id) ?? null : null;
    const hovTrail = hovered ? this.trailByDest.get(hovered.id) ?? null : null;
    if (selTrail) drawTrailHi(ctx, selTrail, true);
    if (hovTrail && hovTrail !== selTrail) drawTrailHi(ctx, hovTrail, false);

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
