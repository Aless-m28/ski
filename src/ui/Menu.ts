import { CAMERA_MODES, QUALITY_NAMES, QUALITY_PRESETS, keyLabel, type CameraMode, type KeyMap, type QualityName } from '../core/Settings';
import { DISCIPLINE_IDS, type DisciplineId } from '../disciplines/types';
import { DISCIPLINE_META, RARITY_COLOR, RARITY_LABEL, type EquipmentStore } from '../equipment/Equipment';
import type { ActivityDef } from '../activities/Activities';
import type { Progress } from '../equipment/Equipment';
import { LOOK_CATEGORIES, LOOK_ITEMS, lookItem, lookUnlockLabel, type LookCategory } from '../character/Look';
import { UNLOCKS, type Totals } from '../progression/Progression';
import { DIFFICULTY_META, DIFFICULTY_ORDER, TRAIL_TYPE_LABEL, TRAIL_TYPES, type TrailDef, type TrailDifficulty, type TrailType } from '../world/Trails';

export interface MenuCallbacks {
  onResume(): void;
  onCamera(mode: CameraMode): void;
  onQuality(q: QualityName): void;
  onSensitivity(v: number): void;
  onCheckpoint(): void;
  onRestart(): void;
  onMap(): void;
  onEquip(itemId: string): void;
  onStartActivity(id: string): void;
  onStopActivity(): void;
  onKey(d: DisciplineId, code: string): void;
  /** Ouvre la carte avec la piste selectionnee (surlignage). */
  onTrailMap(trailId: string): void;
  /** Teleporte directement au depart de la piste. */
  onTrailGo(trailId: string): void;
  /** Achete (si besoin) et equipe un element d'apparence. */
  onLook(itemId: string): void;
  /** Change la discipline affichee dans l'apercu 3D. */
  onLookDisc(d: DisciplineId): void;
}

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element menu manquant : #${id}`);
  return e;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Menu pause (Tab) : reglages, raccourcis, equipement par discipline, activites. */
export class Menu {
  visible = false;
  activeTab = 'settings';
  lookDisc: DisciplineId = 'ski';
  lookCat: LookCategory = 'tenue';
  private readonly root = el('menu');
  private readonly camsEl = el('menu-cams');
  private readonly qualityEl = el('menu-quality');
  private readonly sens = el('menu-sens') as HTMLInputElement;
  private readonly sensVal = el('menu-sens-val');
  private readonly checkpointBtn = el('btn-checkpoint') as HTMLButtonElement;
  private readonly keysEl = el('menu-keys');
  private readonly equipGrid = el('equip-grid');
  private readonly equipCredits = el('equip-credits');
  private readonly actList = el('act-list');
  private readonly actCredits = el('act-credits');
  private readonly trailList = el('trail-list');
  private readonly trailFilters = el('trail-filters');
  private readonly trailCount = el('trail-count');
  private readonly lookCredits = el('look-credits');
  private readonly lookCats = el('look-cats');
  private readonly lookItems = el('look-items');
  private readonly lookDiscs = el('look-disc');
  private readonly lookNote = el('look-note');
  private readonly progHead = el('prog-head');
  private readonly progUnlocks = el('prog-unlocks');
  private readonly progCollections = el('prog-collections');
  private readonly progObjectives = el('prog-objectives');
  private readonly progRecords = el('prog-records');
  private progressRef: Progress | null = null;
  private trails: TrailDef[] = [];
  private trailDiff: TrailDifficulty | 'all' = 'all';
  private trailType: TrailType | 'all' = 'all';
  private readonly camButtons = new Map<CameraMode, HTMLButtonElement>();
  private readonly qualityButtons = new Map<QualityName, HTMLButtonElement>();
  private keys: KeyMap | null = null;
  private capturing: DisciplineId | null = null;
  private keyListener: ((e: KeyboardEvent) => void) | null = null;

  constructor(private readonly cb: MenuCallbacks) {
    for (const c of CAMERA_MODES) {
      const b = document.createElement('button');
      b.textContent = c.label;
      b.type = 'button';
      b.dataset.mode = c.id;
      b.addEventListener('click', () => cb.onCamera(c.id));
      this.camsEl.appendChild(b);
      this.camButtons.set(c.id, b);
    }
    for (const q of QUALITY_NAMES) {
      const b = document.createElement('button');
      b.textContent = QUALITY_PRESETS[q].label;
      b.type = 'button';
      b.dataset.quality = q;
      b.addEventListener('click', () => cb.onQuality(q));
      this.qualityEl.appendChild(b);
      this.qualityButtons.set(q, b);
    }
    this.sens.addEventListener('input', () => {
      const v = Number(this.sens.value);
      this.sensVal.textContent = v.toFixed(1);
      cb.onSensitivity(v);
    });
    el('btn-resume').addEventListener('click', () => cb.onResume());
    this.checkpointBtn.addEventListener('click', () => cb.onCheckpoint());
    el('btn-restart').addEventListener('click', () => cb.onRestart());
    el('btn-map-menu').addEventListener('click', () => cb.onMap());

    // Onglets.
    const tabs = el('menu-tabs');
    tabs.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-tab]') as HTMLButtonElement | null;
      if (btn && btn.dataset.tab) this.showTab(btn.dataset.tab);
    });

    // Delegation : equipement et activites.
    this.equipGrid.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-item]') as HTMLButtonElement | null;
      if (btn?.dataset.item) cb.onEquip(btn.dataset.item);
    });
    this.actList.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null;
      if (btn?.dataset.act === '__stop') cb.onStopActivity();
      else if (btn?.dataset.act) cb.onStartActivity(btn.dataset.act);
    });
    // Onglet pistes : filtres (couleur, type) et actions (carte, teleportation).
    this.trailFilters.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!btn) return;
      if (btn.dataset.tdiff) this.trailDiff = btn.dataset.tdiff as TrailDifficulty | 'all';
      if (btn.dataset.ttype) this.trailType = btn.dataset.ttype as TrailType | 'all';
      this.renderTrailFilters();
      this.renderTrails();
    });
    this.trailList.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (btn?.dataset.trailMap) cb.onTrailMap(btn.dataset.trailMap);
      else if (btn?.dataset.trailGo) cb.onTrailGo(btn.dataset.trailGo);
    });
    // Onglet tenues : categories, objets (palette), discipline de l'apercu.
    this.lookCats.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-lookcat]') as HTMLButtonElement | null;
      if (btn?.dataset.lookcat) {
        this.lookCat = btn.dataset.lookcat as LookCategory;
        this.renderLooks();
      }
    });
    this.lookItems.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-lookitem]') as HTMLButtonElement | null;
      if (btn?.dataset.lookitem) cb.onLook(btn.dataset.lookitem);
    });
    this.lookDiscs.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-lookdisc]') as HTMLButtonElement | null;
      if (btn?.dataset.lookdisc) {
        this.lookDisc = btn.dataset.lookdisc as DisciplineId;
        cb.onLookDisc(this.lookDisc);
        this.renderLooks();
      }
    });
  }

  open(): void {
    this.root.classList.remove('hidden');
    this.visible = true;
  }

  close(): void {
    this.endCapture();
    this.root.classList.add('hidden');
    this.visible = false;
  }

  private showTab(name: string): void {
    for (const b of Array.from(el('menu-tabs').querySelectorAll('button[data-tab]'))) {
      b.classList.toggle('active', (b as HTMLElement).dataset.tab === name);
    }
    this.activeTab = name;
    for (const p of ['settings', 'equipment', 'activities', 'trails', 'looks', 'progress']) {
      el(`tab-${p}`).classList.toggle('hidden', p !== name);
    }
  }

  setState(camera: CameraMode, quality: QualityName, sensitivity: number, checkpointName: string | null): void {
    for (const [id, b] of this.camButtons) b.classList.toggle('active', id === camera);
    for (const [id, b] of this.qualityButtons) b.classList.toggle('active', id === quality);
    this.sens.value = String(sensitivity);
    this.sensVal.textContent = sensitivity.toFixed(1);
    this.checkpointBtn.disabled = checkpointName === null;
    this.checkpointBtn.textContent = checkpointName ? `Reprendre au refuge (${checkpointName.replace('Refuge — ', '')})` : 'Aucun refuge visité';
  }

  // ------------------------------------------------------------ raccourcis

  setKeys(keys: KeyMap): void {
    this.keys = { ...keys };
    this.renderKeys();
  }

  private renderKeys(): void {
    if (!this.keys) return;
    let html = '';
    for (const d of DISCIPLINE_IDS) {
      const capturing = this.capturing === d;
      html += `<div class="key-row${capturing ? ' capturing' : ''}" data-disc="${d}">
        <span class="key-name">${escapeHtml(DISCIPLINE_META[d].name)}</span>
        <span class="key-code">${capturing ? '…' : escapeHtml(keyLabel(this.keys[d]))}</span>
        <button type="button" data-rebind="${d}"${capturing ? ' disabled' : ''}>${capturing ? 'Appuyez…' : 'Modifier'}</button>
      </div>`;
    }
    this.keysEl.innerHTML = html;
    for (const b of Array.from(this.keysEl.querySelectorAll('button[data-rebind]'))) {
      b.addEventListener('click', () => {
        const d = (b as HTMLElement).dataset.rebind as DisciplineId;
        this.beginCapture(d);
      });
    }
  }

  private beginCapture(d: DisciplineId): void {
    this.endCapture();
    this.capturing = d;
    this.renderKeys();
    this.keyListener = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const disc = this.capturing;
      this.endCapture();
      if (disc && e.code !== 'Escape') this.cb.onKey(disc, e.code);
    };
    window.addEventListener('keydown', this.keyListener, true);
  }

  private endCapture(): void {
    if (this.keyListener) window.removeEventListener('keydown', this.keyListener, true);
    this.keyListener = null;
    if (this.capturing) {
      this.capturing = null;
      this.renderKeys();
    }
  }

  // ------------------------------------------------------------ equipement

  setEquipment(store: EquipmentStore): void {
    const credits = store.progress.data.credits;
    this.equipCredits.textContent = `Crédits : ${credits} — les objets s’achètent avec les crédits gagnés dans les activités.`;
    let html = '';
    for (const d of DISCIPLINE_IDS) {
      const meta = DISCIPLINE_META[d];
      const current = store.equippedItem(d);
      html += `<div class="equip-group" data-discipline="${d}">`;
      html += `<h4 style="color:${meta.color}">${escapeHtml(meta.name)}</h4>`;
      html += `<div class="stat-labels">${meta.statLabels.join(' · ')}</div>`;
      for (const it of store.itemsFor(d)) {
        const owned = store.isOwned(it.id);
        const equipped = current.id === it.id;
        const lock = store.lockReason(it);
        let action: string;
        if (equipped) action = '<button type="button" class="active" disabled>Équipé ✓</button>';
        else if (owned) action = `<button type="button" data-item="${it.id}">Équiper</button>`;
        else if (it.unlock.kind === 'credits') action = `<button type="button" data-item="${it.id}">Acheter ${it.unlock.cost}</button>`;
        else action = `<button type="button" data-item="${it.id}" title="${escapeHtml(lock ?? '')}">Débloquer</button>`;
        const bars = it.stats
          .map((v) => `<span class="eq-stat"><span style="width:${Math.round(v * 100)}%"></span></span>`)
          .join('');
        html += `<div class="equip-item${equipped ? ' equipped' : ''}" title="${escapeHtml(it.desc)}${lock ? ' — ' + escapeHtml(lock) : ''}">
          <div class="eq-main">
            <div class="eq-name">${escapeHtml(it.name)}</div>
            <div class="eq-rarity" style="color:${RARITY_COLOR[it.rarity]}">${RARITY_LABEL[it.rarity]}</div>
            <div class="eq-stats">${bars}</div>
          </div>
          ${action}
        </div>`;
      }
      html += '</div>';
    }
    this.equipGrid.innerHTML = html;
  }

  // ------------------------------------------------------------ activites

  setActivities(defs: ActivityDef[], progress: Progress, activeId: string | null, activeStatus: string | null): void {
    this.actCredits.textContent = `Crédits : ${progress.data.credits} — records enregistrés localement sur cet appareil.`;
    let html = '';
    for (const d of DISCIPLINE_IDS) {
      const list = defs.filter((a) => a.discipline === d);
      if (list.length === 0) continue;
      const meta = DISCIPLINE_META[d];
      html += `<div class="equip-group" style="grid-column:1/-1"><h4 style="color:${meta.color}">${escapeHtml(meta.name)}</h4><div class="act-list">`;
      for (const a of list) {
        const rec = progress.record(a.id);
        const isActive = activeId === a.id;
        const recordTxt = rec.bestTime > 0 ? `Record : ${rec.bestTime.toFixed(1)} s (${rec.completions}×)` : 'Aucun record';
        const btn = isActive
          ? `<button type="button" data-act="__stop" class="active">Arrêter${activeStatus === 'running' ? ' ✕' : ''}</button>`
          : `<button type="button" data-act="${a.id}">Lancer</button>`;
        html += `<div class="act-row${isActive ? ' current' : ''}" data-act-row="${a.id}">
          <div class="act-main">
            <div class="act-title">${escapeHtml(a.name)}</div>
            <div class="act-desc">${escapeHtml(a.description)}</div>
            <div class="act-meta">+${a.credits} crédits · ${recordTxt}${a.unlockItem ? ' · débloque un équipement' : ''}</div>
          </div>
          ${btn}
        </div>`;
      }
      html += '</div></div>';
    }
    this.actList.innerHTML = html;
  }

  // ------------------------------------------------------------ tenues

  /** Onglet Tenues : apercu 3D, categories, palette d'objets et etat d'achat. */
  setLooks(progress: Progress): void {
    this.progressRef = progress;
    this.renderLooks();
  }

  private renderLooks(): void {
    const progress = this.progressRef;
    if (!progress) return;
    this.lookCredits.textContent = `Crédits : ${progress.data.credits} · Niveau ${progress.level()}`;
    this.lookCats.innerHTML = LOOK_CATEGORIES.map(
      (c) => `<button type="button" data-lookcat="${c.id}" class="${this.lookCat === c.id ? 'active' : ''}">${escapeHtml(c.label)}</button>`,
    ).join('');
    this.lookDiscs.innerHTML = DISCIPLINE_IDS.map((d) => {
      const meta = DISCIPLINE_META[d];
      return `<button type="button" data-lookdisc="${d}" class="${this.lookDisc === d ? 'active' : ''}" style="--c:${meta.color}">${escapeHtml(meta.short)}</button>`;
    }).join('');
    const equipped = progress.lookEquipped();
    const list = LOOK_ITEMS.filter((i) => i.category === this.lookCat);
    this.lookItems.innerHTML = list
      .map((it) => {
        const owned = progress.isLookOwned(it.id);
        const on = equipped[it.category] === it.id;
        const hex = `#${it.color.toString(16).padStart(6, '0')}`;
        const hex2 = it.color2 !== undefined ? `#${it.color2.toString(16).padStart(6, '0')}` : '';
        const swatch = hex2 ? `background:linear-gradient(135deg, ${hex} 50%, ${hex2} 50%)` : `background:${hex}`;
        const state = owned ? (on ? 'Équipé ✓' : 'Équiper') : it.unlock.kind === 'credits' ? `Acheter · ${lookUnlockLabel(it)}` : lookUnlockLabel(it);
        return `<button type="button" class="look-item${on ? ' active' : ''}${owned ? '' : ' locked'}" data-lookitem="${it.id}">
          <span class="look-swatch" style="${swatch}"></span>
          <span class="look-name">${escapeHtml(it.name)}</span>
          <span class="look-state">${escapeHtml(state)}</span>
        </button>`;
      })
      .join('');
    this.lookNote.textContent =
      'Les tenues par niveau se débloquent en gagnant de l’expérience ; les autres s’achètent avec les crédits des activités. Le bonnet s’affiche quand aucun casque n’est choisi. L’équipement par discipline (skis, planche, voile…) reste visible et se choisit dans l’onglet Équipement.';
  }

  // ------------------------------------------------------------ progression

  /** Onglet Progression : niveau, crédits, déblocages, collections, objectifs, records. */
  setProgress(progress: Progress, totals: Totals, activities: ActivityDef[], trails: TrailDef[]): void {
    const info = progress.levelInfo();
    const lvl = info.level;
    this.progHead.innerHTML = `<div class="prog-level"><span class="prog-badge">Niveau ${lvl}</span>
        <div class="prog-bar"><div style="width:${Math.round(info.pct * 100)}%"></div></div>
        <span class="prog-xp">${lvl >= 60 ? 'Niveau maximum' : `${info.into} / ${info.need} XP`}</span>
        <span class="prog-credits">${progress.data.credits} crédits</span></div>
      <p class="muted small">XP gagnée dans les activités, les pistes découvertes, les remontées, les sommets et les objectifs. Les crédits servent à acheter équipements et tenues.</p>`;

    let uh = '';
    let lastLevel = 0;
    for (const u of UNLOCKS) {
      if (u.level !== lastLevel) {
        lastLevel = u.level;
        uh += `<div class="prog-tier">Palier ${u.level}</div>`;
      }
      const ok = lvl >= u.level;
      uh += `<div class="prog-row${ok ? ' done' : ''}"><span class="prog-dot">${ok ? '✓' : u.level}</span><span class="prog-main"><b>${escapeHtml(u.name)}</b><small>${escapeHtml(u.desc)}</small></span><span class="prog-state">${ok ? 'Débloqué' : `Verrouillé — niveau ${u.level}`}</span></div>`;
    }
    this.progUnlocks.innerHTML = uh;

    const cols = progress.collections(totals);
    const globalPct = Math.round(cols.slice(0, 5).reduce((a, c) => a + c.pct, 0) / 5);
    this.progCollections.innerHTML =
      `<div class="prog-global">Complétion du domaine : <b>${globalPct} %</b></div>` +
      cols
        .map(
          (c) => `<div class="prog-col"><div class="prog-col-head"><span>${escapeHtml(c.name)}</span><span>${c.done} / ${c.total} · ${c.pct} %</span></div><div class="prog-bar"><div style="width:${c.pct}%"></div></div></div>`,
        )
        .join('');

    const objs = progress.objectives();
    const objRow = (o: { def: { name: string; target: number; rewardCredits: number; rewardXp: number; metric: string }; state: { progress: number; done: boolean } }) => {
      const pct = Math.min(100, Math.round((o.state.progress / o.def.target) * 100));
      const unit = o.def.metric === 'credits' ? 'crédits' : o.def.metric === 'distance' ? 'm' : '';
      return `<div class="prog-row${o.state.done ? ' done' : ''}"><span class="prog-dot">${o.state.done ? '✓' : '…'}</span><span class="prog-main"><b>${escapeHtml(o.def.name)}</b><small>${Math.round(o.state.progress)} / ${o.def.target} ${unit} · +${o.def.rewardCredits} crédits · +${o.def.rewardXp} XP</small><span class="prog-bar mini"><span style="width:${pct}%"></span></span></span><span class="prog-state">${o.state.done ? 'Réussi' : 'En cours'}</span></div>`;
    };
    this.progObjectives.innerHTML =
      `<div class="prog-tier">Objectifs du jour</div>${objs.daily.map(objRow).join('')}<div class="prog-tier">Défi de la semaine</div>${objs.weekly.map(objRow).join('')}`;

    const actNames = new Map(activities.map((a) => [a.id, a.name]));
    const recRows: string[] = [];
    for (const a of activities) {
      const r = progress.record(a.id);
      if (r.completions > 0) recRows.push(`<div class="prog-row done"><span class="prog-dot">★</span><span class="prog-main"><b>${escapeHtml(a.name)}</b><small>${r.bestTime.toFixed(1)} s · ${r.completions} réussite${r.completions > 1 ? 's' : ''}</small></span></div>`);
    }
    const trailNames = new Map(trails.map((t) => [t.id, t.name]));
    const trailRecs = Object.entries(progress.data.trails)
      .sort((a, b) => b[1].bestSpeed - a[1].bestSpeed)
      .slice(0, 8);
    for (const [id, st] of trailRecs) {
      recRows.push(`<div class="prog-row done"><span class="prog-dot">▲</span><span class="prog-main"><b>${escapeHtml(trailNames.get(id) ?? id)}</b><small>${Math.round(st.bestSpeed * 3.6)} km/h · ${st.runs} descente${st.runs > 1 ? 's' : ''}</small></span></div>`);
    }
    this.progRecords.innerHTML = recRows.length > 0 ? recRows.join('') : '<p class="muted small">Aucun record pour l’instant : terminez une activité ou descendez une piste.</p>';
    void actNames;
    void lookItem;
  }

  // ------------------------------------------------------------ pistes

  /** Liste des pistes du domaine, groupees par massif, avec filtres couleur / type. */
  setTrails(trails: TrailDef[]): void {
    this.trails = trails;
    this.renderTrailFilters();
    this.renderTrails();
  }

  private renderTrailFilters(): void {
    let html = '<span class="tf-label">Couleur</span>';
    const diffs: Array<[TrailDifficulty | 'all', string]> = [
      ['all', 'Toutes'],
      ['green', 'Vert'],
      ['blue', 'Bleu'],
      ['red', 'Rouge'],
      ['black', 'Noir'],
      ['yellow', 'Jaune'],
    ];
    for (const [id, label] of diffs) {
      const dot = id === 'all' ? '' : `<i style="background:${DIFFICULTY_META[id].color}"></i>`;
      html += `<button type="button" data-tdiff="${id}" class="${this.trailDiff === id ? 'active' : ''}">${dot}${label}</button>`;
    }
    html += '<span class="tf-label">Type</span>';
    const types: Array<[TrailType | 'all', string]> = [['all', 'Tous']];
    for (const ty of TRAIL_TYPES) types.push([ty, TRAIL_TYPE_LABEL[ty]]);
    for (const [id, label] of types) {
      html += `<button type="button" data-ttype="${id}" class="${this.trailType === id ? 'active' : ''}">${label}</button>`;
    }
    this.trailFilters.innerHTML = html;
  }

  private renderTrails(): void {
    const list = this.trails.filter(
      (t) => (this.trailDiff === 'all' || t.difficulty === this.trailDiff) && (this.trailType === 'all' || t.type === this.trailType),
    );
    const filtered = this.trailDiff !== 'all' || this.trailType !== 'all';
    this.trailCount.textContent = `${list.length} piste${list.length > 1 ? 's' : ''}${filtered ? ' correspondante' + (list.length > 1 ? 's' : '') : ''} sur ${this.trails.length} · ${DIFFICULTY_ORDER.length} couleurs · ${TRAIL_TYPES.length} types`;
    if (list.length === 0) {
      this.trailList.innerHTML = '<p class="muted">Aucune piste ne correspond à ces filtres.</p>';
      return;
    }
    // Regroupement par massif, dans l'ordre d'apparition (tri par numero).
    const groups = new Map<string, TrailDef[]>();
    for (const t of list) {
      const arr = groups.get(t.massif) ?? [];
      arr.push(t);
      groups.set(t.massif, arr);
    }
    let html = '';
    for (const [massif, arr] of groups) {
      arr.sort((a, b) => a.number - b.number);
      html += `<div class="trail-massif"><span>${escapeHtml(massif)}</span><small>${arr.length} piste${arr.length > 1 ? 's' : ''}</small></div><div class="trail-list-grid">`;
      for (const t of arr) {
        const meta = DIFFICULTY_META[t.difficulty];
        const metaTxt = `${meta.label} · ${TRAIL_TYPE_LABEL[t.type]} · ${Math.round(t.length).toLocaleString('fr-FR')} m · ${Math.round(t.drop)} m de dénivelé · pente moy. ${t.avgSlope.toFixed(0)}° / max ${t.maxSlope.toFixed(0)}° · ${escapeHtml(t.level)}`;
        html += `<div class="trail-row" data-diff="${t.difficulty}">
          <span class="trail-dot" style="background:${meta.color}"></span>
          <div class="trail-main">
            <div class="trail-name">${escapeHtml(t.name)}</div>
            <div class="trail-meta">${metaTxt}</div>
            <div class="trail-ends">${escapeHtml(t.startName)} → ${escapeHtml(t.endName)}</div>
          </div>
          <div class="trail-actions">
            <button type="button" data-trail-map="${escapeHtml(t.id)}" title="Afficher et surligner cette piste sur la carte">Carte</button>
            <button type="button" class="primary" data-trail-go="${escapeHtml(t.id)}" title="Se téléporter au départ de cette piste">Aller</button>
          </div>
        </div>`;
      }
      html += '</div>';
    }
    this.trailList.innerHTML = html;
  }
}
