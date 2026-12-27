import { CAMERA_MODES, QUALITY_NAMES, QUALITY_PRESETS, keyLabel, type CameraMode, type KeyMap, type QualityName } from '../core/Settings';
import { DISCIPLINE_IDS, type DisciplineId } from '../disciplines/types';
import { DISCIPLINE_META, RARITY_COLOR, RARITY_LABEL, type EquipmentStore } from '../equipment/Equipment';
import type { ActivityDef } from '../activities/Activities';
import type { Progress } from '../equipment/Equipment';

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
    for (const p of ['settings', 'equipment', 'activities']) {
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
}
