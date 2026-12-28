import type { Heightfield } from '../world/Heightfield';
import { MASSIFS, WORLD } from '../world/WorldConfig';
import { clamp, smoothstep } from '../world/Random';
import type { DestKind, MapDest } from './Destinations';

const MAP_SIZE = 720;
const GRID = 200;

const KIND_COLOR: Record<DestKind, string> = {
  depart: '#ff8a2a',
  sommet: '#ffd23f',
  station: '#d29a6a',
  refuge: '#d29a6a',
  gare: '#38e8ff',
  vol: '#7fb8ff',
  park: '#b48cff',
  piste: '#57d68a',
};

const PANEL_CSS = `
.mp-panel{display:flex;flex-direction:column;gap:8px;min-height:0;min-width:0;font-size:12.5px;}
.mp-panel .mp-title{font-size:11.5px;text-transform:uppercase;letter-spacing:1.3px;color:var(--ink-dim);font-weight:700;display:flex;justify-content:space-between;align-items:baseline;gap:8px;}
.mp-panel .mp-title span{font-weight:600;letter-spacing:.2px;text-transform:none;font-size:11.5px;}
.mp-panel .mp-search{width:100%;font:inherit;font-size:13px;color:var(--ink);background:rgba(255,255,255,.08);border:1px solid var(--line);border-radius:10px;padding:7px 10px;outline:none;user-select:text;-webkit-user-select:text;margin:0;}
.mp-panel .mp-search:focus{border-color:var(--accent);}
.mp-panel .mp-search::placeholder{color:var(--ink-dim);}
.mp-panel .mp-list{flex:1 1 auto;overflow-y:auto;min-height:110px;max-height:50vh;display:flex;flex-direction:column;gap:3px;padding-right:4px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.25) transparent;}
.mp-panel .mp-group{font-size:10.5px;text-transform:uppercase;letter-spacing:1.2px;color:var(--ink-dim);margin:8px 2px 2px;font-weight:700;}
.mp-panel .mp-group:first-child{margin-top:0;}
.mp-panel .mp-item{display:flex;align-items:center;gap:8px;width:100%;text-align:left;background:rgba(255,255,255,.045);border:1px solid transparent;border-radius:8px;padding:4px 8px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;color:var(--ink);margin:0;text-shadow:none;}
.mp-panel .mp-item:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.18);}
.mp-panel .mp-item.sel{background:rgba(255,138,42,.2);border-color:var(--accent);color:#ffe3c8;}
.mp-panel .mp-dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto;box-shadow:0 0 0 1.5px rgba(0,0,0,.5);}
.mp-panel .mp-main{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.2;}
.mp-panel .mp-name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.mp-panel .mp-hint{font-size:11px;color:var(--ink-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500;}
.mp-panel .mp-empty{color:var(--ink-dim);font-size:12.5px;padding:10px 4px;}
.mp-panel .mp-sel{border-top:1px solid var(--line);padding-top:8px;display:flex;flex-direction:column;gap:6px;}
.mp-panel .mp-sel-name{font-size:14px;font-weight:700;min-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.mp-panel .mp-sel-hint{font-size:11.5px;color:var(--ink-dim);min-height:15px;line-height:1.3;}
.mp-panel .mp-go{padding:9px 14px;margin:0;}
.mp-tip{position:fixed;z-index:60;pointer-events:none;background:rgba(8,16,32,.94);border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:12px;color:var(--ink);box-shadow:0 8px 24px rgba(0,0,0,.45);display:none;max-width:270px;text-shadow:none;text-align:left;}
.mp-tip b{display:block;font-size:12.5px;font-weight:700;}
.mp-tip span{color:var(--ink-dim);font-size:11px;}
.mp-legend{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:10.5px;color:var(--ink-dim);}
.mp-legend i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px;vertical-align:middle;box-shadow:0 0 0 1px rgba(0,0,0,.5);}
`;

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element carte manquant : #${id}`);
  return e;
}

function injectStyle(): void {
  if (document.getElementById('map-dest-style')) return;
  const s = document.createElement('style');
  s.id = 'map-dest-style';
  s.textContent = PANEL_CSS;
  document.head.appendChild(s);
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
    injectStyle();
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
    if (this.selectedId && !this.dests.some((d) => d.id === this.selectedId)) this.selectedId = null;
    if (this.hoverId && !this.dests.some((d) => d.id === this.hoverId)) this.hoverId = null;
    this.renderList();
    this.updateSelectionPanel();
    if (this.visible) this.draw();
  }

  getDestinations(): MapDest[] {
    return this.dests;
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
    if (!this.base) this.buildBase();
    this.root.classList.remove('hidden');
    this.visible = true;
    this.renderList();
    this.updateSelectionPanel();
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
      '<input id="mp-search" class="mp-search" type="search" autocomplete="off" spellcheck="false" placeholder="Rechercher : sommet, gare, snowpark…" aria-label="Rechercher une destination">' +
      '<div id="mp-list" class="mp-list" role="listbox" aria-label="Destinations"></div>' +
      '<div class="mp-sel">' +
      '<div id="mp-sel-name" class="mp-sel-name">—</div>' +
      '<div id="mp-sel-hint" class="mp-sel-hint">Survolez ou cliquez un point sur la carte, ou choisissez dans la liste.</div>' +
      '<button id="mp-go" class="mp-go primary" type="button" disabled>Se téléporter</button>' +
      '</div>' +
      '<div class="mp-legend">' +
      '<span><i style="background:#ff8a2a"></i>Départ</span>' +
      '<span><i style="background:#ffd23f"></i>Sommet</span>' +
      '<span><i style="background:#d29a6a"></i>Refuge</span>' +
      '<span><i style="background:#38e8ff"></i>Remontée</span>' +
      '<span><i style="background:#7fb8ff"></i>Vol</span>' +
      '<span><i style="background:#b48cff"></i>Park</span>' +
      '<span><i style="background:#57d68a"></i>Piste</span>' +
      '</div>';

    card.appendChild(left);
    card.appendChild(panel);

    this.countEl = panel.querySelector('#mp-count') as HTMLSpanElement;
    this.searchEl = panel.querySelector('#mp-search') as HTMLInputElement;
    this.listEl = panel.querySelector('#mp-list') as HTMLDivElement;
    this.selNameEl = panel.querySelector('#mp-sel-name') as HTMLDivElement;
    this.selHintEl = panel.querySelector('#mp-sel-hint') as HTMLDivElement;
    this.goBtn = panel.querySelector('#mp-go') as HTMLButtonElement;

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

    // Styles responsive : panneau plus etroit sur petits ecrans.
    const media = document.createElement('style');
    media.textContent = '@media (max-width: 980px){.mp-panel{flex-basis:250px !important;}}';
    document.head.appendChild(media);
  }

  private renderList(): void {
    if (!this.listEl) return;
    this.listEl.innerHTML = '';
    this.itemEls.clear();
    this.groupsEl.clear();
    const visible = this.visibleDests();
    let total = 0;
    for (const d of this.dests) if (this.match(d)) total++;
    this.countEl.textContent = `${total} / ${this.dests.length} points`;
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
      dot.className = 'mp-dot';
      dot.style.background = KIND_COLOR[d.kind] ?? '#ffffff';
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
    return best;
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

  private drawDest(d: MapDest, mode: 'normal' | 'hover' | 'selected', ctx: CanvasRenderingContext2D): void {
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

  private draw(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    if (this.base) ctx.drawImage(this.base, 0, 0);
    // Cadre : domaine.
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, MAP_SIZE - 2, MAP_SIZE - 2);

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
