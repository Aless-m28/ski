import { CAMERA_MODES, QUALITY_NAMES, QUALITY_PRESETS, type CameraMode, type QualityName, type Settings, type WeatherSettings } from '../core/Settings';
import { formatHour, type WeatherId } from '../core/Weather';
import type { AudioBus, AudioMix } from '../audio/AudioEngine';
import type { PerfTestResult } from '../core/PerfMeter';
import {
  ACTIONS,
  ACTION_GROUPS,
  padButtonLabel,
  type ActionId,
  type KeyboardLayout,
} from '../core/Actions';
import { DISCIPLINE_IDS, type DisciplineId } from '../disciplines/types';
import { DISCIPLINE_META, RARITY_COLOR, RARITY_LABEL, type EquipmentStore } from '../equipment/Equipment';
import type { ActivityDef } from '../activities/Activities';
import type { Progress } from '../equipment/Equipment';
import { LOOK_CATEGORIES, LOOK_ITEMS, lookItem, lookUnlockLabel, type LookCategory } from '../character/Look';
import { UNLOCKS, type Totals } from '../progression/Progression';
import type { ProfileInfo } from '../progression/SaveStore';
import { DIFFICULTY_META, DIFFICULTY_ORDER, TRAIL_TYPE_LABEL, TRAIL_TYPES, type TrailDef, type TrailDifficulty, type TrailType } from '../world/Trails';
export interface MenuCallbacks {
  onResume(): void;
  onCamera(mode: CameraMode): void;
  onQuality(q: QualityName): void;
  onSensitivity(v: number): void;
  onInvertY(v: boolean): void;
  onMinimap(v: boolean): void;
  onCheckpoint(): void;
  onRestart(): void;
  onMap(): void;
  onEquip(itemId: string): void;
  onStartActivity(id: string): void;
  onStopActivity(): void;
  /** Remappage clavier complet : lie une touche (code physique) a une action. */
  onActionKey(id: ActionId, slot: number, code: string): void;
  onActionClear(id: ActionId, slot: number): void;
  onResetBindings(): void;
  onLayout(layout: KeyboardLayout): void;
  onPadEnabled(v: boolean): void;
  onPadDeadzone(v: number): void;
  onPadSensitivity(v: number): void;
  onPadInvert(v: boolean): void;
  onPadVibrate(v: boolean): void;
  onPadKey(id: ActionId, slot: number, button: number): void;
  onPadClear(id: ActionId, slot: number): void;
  onPadReset(): void;
  /** Ouvre la carte avec la piste selectionnee (surlignage). */
  onTrailMap(trailId: string): void;
  /** Teleporte directement au depart de la piste. */
  onTrailGo(trailId: string): void;
  /** Active le GPS vers le depart de la piste. */
  onTrailGuide(trailId: string): void;
  /** Active le GPS vers le depart de l'activite. */
  onActGuide(actId: string): void;
  /** Achete (si besoin) et equipe un element d'apparence. */
  onLook(itemId: string): void;
  /** Change la discipline affichee dans l'apercu 3D. */
  onLookDisc(d: DisciplineId): void;
  /** Sauvegarde : profils, export, import. */
  onProfileCreate(name: string): void;
  onProfileSwitch(id: string): void;
  onProfileDelete(id: string): void;
  onExport(): void;
  onImportText(text: string): void;
  /** Meteo, heure et phare. */
  onWeatherAuto(v: boolean): void;
  onWeather(id: WeatherId): void;
  onTimeDynamic(v: boolean): void;
  onHour(h: number): void;
  onHeadlamp(v: boolean): void;
  /** Mixage audio (0..1) et coupure generale. */
  onMix(bus: AudioBus, v: number): void;
  onMute(v: boolean): void;
  /** Test de performance de 10 secondes. */
  onPerfTest(): void;
}
function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element menu manquant : #${id}`);
  return e;
}
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
type Capture =
  | { kind: 'key'; id: ActionId; slot: number }
  | { kind: 'pad'; id: ActionId; slot: number }
  | null;
/** Menu pause (Tab) : reglages, commandes, manette, sauvegarde, equipement, activites, pistes, tenues, progression. */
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
  private readonly invertY = el('menu-invert-y') as HTMLInputElement;
  private readonly minimapChk = el('menu-minimap') as HTMLInputElement;
  private readonly weatherSel = el('menu-weather') as HTMLSelectElement;
  private readonly timeDyn = el('menu-time-dynamic') as HTMLInputElement;
  private readonly hourRange = el('menu-hour') as HTMLInputElement;
  private readonly hourVal = el('menu-hour-val');
  private readonly headlampChk = el('menu-headlamp') as HTMLInputElement;
  private readonly muteChk = el('menu-audio-mute') as HTMLInputElement;
  private readonly perfEl = el('menu-perf');
  private readonly perfBtn = el('btn-perf-test') as HTMLButtonElement;
  private readonly perfResult = el('menu-perf-result');
  private readonly checkpointBtn = el('btn-checkpoint') as HTMLButtonElement;
  private readonly actionsEl = el('menu-actions');
  private readonly layoutEl = el('menu-layout');
  private readonly padEl = el('menu-pad-keys');
  private readonly padStatusEl = el('menu-pad-status');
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
  private readonly profilesEl = el('menu-profiles');
  private readonly profileName = el('menu-profile-name') as HTMLInputElement;
  private readonly saveFile = el('menu-save-file') as HTMLInputElement;
  private progressRef: Progress | null = null;
  private settingsRef: Settings | null = null;
  private trails: TrailDef[] = [];
  private trailDiff: TrailDifficulty | 'all' = 'all';
  private trailType: TrailType | 'all' = 'all';
  private readonly camButtons = new Map<CameraMode, HTMLButtonElement>();
  private readonly qualityButtons = new Map<QualityName, HTMLButtonElement>();
  private capturing: Capture = null;
  private keyListener: ((e: KeyboardEvent) => void) | null = null;
  private padTimer = 0;
  private guideId: string | null = null;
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
    this.invertY.addEventListener('change', () => cb.onInvertY(this.invertY.checked));
    this.minimapChk.addEventListener('change', () => cb.onMinimap(this.minimapChk.checked));
    this.weatherSel.addEventListener('change', () => {
      const v = this.weatherSel.value;
      if (v === 'auto') cb.onWeatherAuto(true);
      else {
        cb.onWeatherAuto(false);
        cb.onWeather(v as WeatherId);
      }
    });
    this.timeDyn.addEventListener('change', () => cb.onTimeDynamic(this.timeDyn.checked));
    this.hourRange.addEventListener('input', () => {
      const h = Number(this.hourRange.value);
      this.hourVal.textContent = formatHour(h);
      cb.onHour(h);
    });
    this.headlampChk.addEventListener('change', () => cb.onHeadlamp(this.headlampChk.checked));
    this.muteChk.addEventListener('change', () => cb.onMute(this.muteChk.checked));
    for (const bus of ['ambience', 'effects', 'ui'] as AudioBus[]) {
      const r = el(bus === 'ambience' ? 'menu-amb' : bus === 'effects' ? 'menu-fx' : 'menu-ui') as HTMLInputElement;
      const v = el(bus === 'ambience' ? 'menu-amb-val' : bus === 'effects' ? 'menu-fx-val' : 'menu-ui-val');
      r.addEventListener('input', () => {
        v.textContent = r.value;
        cb.onMix(bus, Number(r.value) / 100);
      });
    }
    this.perfBtn.addEventListener('click', () => cb.onPerfTest());
    el('btn-resume').addEventListener('click', () => cb.onResume());
    this.checkpointBtn.addEventListener('click', () => cb.onCheckpoint());
    el('btn-restart').addEventListener('click', () => cb.onRestart());
    el('btn-map-menu').addEventListener('click', () => cb.onMap());
    this.layoutEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button[data-layout]') as HTMLButtonElement | null;
      if (b?.dataset.layout) cb.onLayout(b.dataset.layout as KeyboardLayout);
    });
    el('btn-keys-reset').addEventListener('click', () => cb.onResetBindings());
    this.actionsEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null;
      if (!b) return;
      const id = b.dataset.act as ActionId;
      const slot = Number(b.dataset.slot ?? '0');
      if (b.classList.contains('clear')) cb.onActionClear(id, slot);
      else this.beginKeyCapture(id, slot);
    });
    (el('menu-pad-enabled') as HTMLInputElement).addEventListener('change', (e) => cb.onPadEnabled((e.target as HTMLInputElement).checked));
    const dz = el('menu-pad-dz') as HTMLInputElement;
    dz.addEventListener('input', () => {
      (el('menu-pad-dz-val')).textContent = Number(dz.value).toFixed(2);
      cb.onPadDeadzone(Number(dz.value));
    });
    const ps = el('menu-pad-sens') as HTMLInputElement;
    ps.addEventListener('input', () => {
      (el('menu-pad-sens-val')).textContent = Number(ps.value).toFixed(1);
      cb.onPadSensitivity(Number(ps.value));
    });
    (el('menu-pad-invert') as HTMLInputElement).addEventListener('change', (e) => cb.onPadInvert((e.target as HTMLInputElement).checked));
    (el('menu-pad-vibrate') as HTMLInputElement).addEventListener('change', (e) => cb.onPadVibrate((e.target as HTMLInputElement).checked));
    el('btn-pad-reset').addEventListener('click', () => cb.onPadReset());
    this.padEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button[data-padact]') as HTMLButtonElement | null;
      if (!b) return;
      const id = b.dataset.padact as ActionId;
      const slot = Number(b.dataset.slot ?? '0');
      if (b.classList.contains('clear')) cb.onPadClear(id, slot);
      else this.beginPadCapture(id, slot);
    });
    this.profilesEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      if (b.dataset.switch) cb.onProfileSwitch(b.dataset.switch);
      else if (b.dataset.del) cb.onProfileDelete(b.dataset.del);
    });
    el('btn-profile-create').addEventListener('click', () => {
      const name = this.profileName.value.trim() || `Profil ${this.profilesEl.querySelectorAll('.profile-row').length + 1}`;
      this.profileName.value = '';
      cb.onProfileCreate(name);
    });
    el('btn-save-export').addEventListener('click', () => cb.onExport());
    el('btn-save-import').addEventListener('click', () => this.saveFile.click());
    this.saveFile.addEventListener('change', () => {
      const f = this.saveFile.files?.[0];
      this.saveFile.value = '';
      if (!f) return;
      f.text()
        .then((text) => cb.onImportText(text))
        .catch(() => cb.onImportText(''));
    });
    const tabs = el('menu-tabs');
    tabs.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-tab]') as HTMLButtonElement | null;
      if (btn && btn.dataset.tab) this.showTab(btn.dataset.tab);
    });
    this.equipGrid.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-item]') as HTMLButtonElement | null;
      if (btn?.dataset.item) cb.onEquip(btn.dataset.item);
    });
    this.actList.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!btn) return;
      if (btn.dataset.act === '__stop') cb.onStopActivity();
      else if (btn.dataset.act) cb.onStartActivity(btn.dataset.act);
      else if (btn.dataset.actGuide) cb.onActGuide(btn.dataset.actGuide);
    });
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
      if (!btn) return;
      if (btn.dataset.trailMap) cb.onTrailMap(btn.dataset.trailMap);
      else if (btn.dataset.trailGuide) cb.onTrailGuide(btn.dataset.trailGuide);
      else if (btn.dataset.trailGo) cb.onTrailGo(btn.dataset.trailGo);
    });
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
  /** Etat des reglages (clavier, souris, manette). */
  setSettings(settings: Settings): void {
    this.settingsRef = settings;
    const d = settings.data;
    this.invertY.checked = d.invertY;
    this.minimapChk.checked = d.minimap;
    for (const b of Array.from(this.layoutEl.querySelectorAll('button[data-layout]'))) {
      b.classList.toggle('active', (b as HTMLElement).dataset.layout === d.keyboardLayout);
    }
    (el('menu-pad-enabled') as HTMLInputElement).checked = d.gamepad.enabled;
    (el('menu-pad-dz') as HTMLInputElement).value = String(d.gamepad.deadzone);
    el('menu-pad-dz-val').textContent = d.gamepad.deadzone.toFixed(2);
    (el('menu-pad-sens') as HTMLInputElement).value = String(d.gamepad.sensitivity);
    el('menu-pad-sens-val').textContent = d.gamepad.sensitivity.toFixed(1);
    (el('menu-pad-invert') as HTMLInputElement).checked = d.gamepad.invertY;
    (el('menu-pad-vibrate') as HTMLInputElement).checked = d.gamepad.vibrate;
    this.renderActions();
    this.renderPadKeys();
  }
  /** Reglages meteo / heure (et meteo reellement en cours). */
  setWeather(w: WeatherSettings, current: WeatherId, hour: number): void {
    this.weatherSel.value = w.auto ? 'auto' : w.fixed;
    this.timeDyn.checked = w.dynamicTime;
    this.hourRange.value = String(Math.round(hour * 4) / 4);
    this.hourVal.textContent = formatHour(hour);
    this.headlampChk.checked = w.headlamp;
    void current;
  }
  /** Reglages de mixage audio. */
  setAudio(a: AudioMix): void {
    this.muteChk.checked = a.muted;
    (el('menu-amb') as HTMLInputElement).value = String(Math.round(a.ambience * 100));
    (el('menu-fx') as HTMLInputElement).value = String(Math.round(a.effects * 100));
    (el('menu-ui') as HTMLInputElement).value = String(Math.round(a.ui * 100));
    el('menu-amb-val').textContent = String(Math.round(a.ambience * 100));
    el('menu-fx-val').textContent = String(Math.round(a.effects * 100));
    el('menu-ui-val').textContent = String(Math.round(a.ui * 100));
  }
  /** Cadence reelle (i/s) et etat / resultat du test de performance. */
  setPerf(fps: number, running: boolean, remaining: number, result: PerfTestResult | null): void {
    this.perfEl.textContent = running ? `${Math.round(fps)} i/s — test en cours (${Math.max(0, remaining).toFixed(1)} s restantes)` : `${Math.round(fps)} i/s (cadence réelle)`;
    this.perfBtn.disabled = running;
    this.perfBtn.textContent = running ? 'Test en cours…' : 'Tester 10 secondes';
    if (result) {
      this.perfResult.textContent = `Dernier test (${result.seconds.toFixed(1)} s) : moyenne ${result.avg.toFixed(1)} i/s · minimum ${result.min.toFixed(1)} i/s · preset ${result.preset} (${result.frames} images).`;
    }
  }
  /** Message discret sur l'etat de la manette (connectee / absente). */
  setPadStatus(text: string): void {
    this.padStatusEl.textContent = text;
  }
  private renderActions(): void {
    const s = this.settingsRef;
    if (!s) return;
    let html = '';
    for (const group of ACTION_GROUPS) {
      html += `<div class="key-group">${group}</div>`;
      for (const a of ACTIONS) {
        if (a.group !== group) continue;
        const keys = s.data.bindings[a.id];
        const cap = this.capturing;
        const slotBtn = (slot: number): string => {
          const isCap = cap?.kind === 'key' && cap.id === a.id && cap.slot === slot;
          const code = keys[slot];
          const label = isCap ? 'Appuyez…' : code ? s.keyLabel(code) : slot === 1 ? '+ touche 2' : '—';
          return `<button type="button" class="key-btn${isCap ? ' capturing' : ''}${code ? '' : ' empty'}" data-act="${a.id}" data-slot="${slot}" title="Cliquer puis appuyer sur une touche">${escapeHtml(label)}</button>`;
        };
        const clear = keys.length > 1 ? `<button type="button" class="key-clear clear" data-act="${a.id}" data-slot="1" title="Retirer la 2e touche">×</button>` : '';
        html += `<div class="key-row" data-action="${a.id}">
          <span class="key-name">${escapeHtml(a.label)}</span>
          <span class="key-slots">${slotBtn(0)}${slotBtn(1)}${clear}</span>
        </div>`;
      }
    }
    this.actionsEl.innerHTML = html;
  }
  private beginKeyCapture(id: ActionId, slot: number): void {
    this.endCapture();
    this.capturing = { kind: 'key', id, slot };
    this.renderActions();
    this.keyListener = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const cap = this.capturing;
      this.endCapture();
      if (cap && cap.kind === 'key' && e.code !== 'Escape') this.cb.onActionKey(cap.id, cap.slot, e.code);
    };
    window.addEventListener('keydown', this.keyListener, true);
  }
  private renderPadKeys(): void {
    const s = this.settingsRef;
    if (!s) return;
    const cap = this.capturing;
    let html = '';
    for (const a of ACTIONS) {
      const buttons = s.data.gamepad.bindings[a.id];
      const slotBtn = (slot: number): string => {
        const isCap = cap?.kind === 'pad' && cap.id === a.id && cap.slot === slot;
        const b = buttons[slot];
        const label = isCap ? 'Appuyez…' : b !== undefined ? padButtonLabel(b) : slot === 1 ? '+ bouton 2' : '—';
        return `<button type="button" class="key-btn${isCap ? ' capturing' : ''}${b === undefined ? ' empty' : ''}" data-padact="${a.id}" data-slot="${slot}" title="Cliquer puis appuyer sur un bouton de la manette">${escapeHtml(label)}</button>`;
      };
      const clear = buttons.length > 1 ? `<button type="button" class="key-clear clear" data-padact="${a.id}" data-slot="1" title="Retirer le 2e bouton">×</button>` : '';
      html += `<div class="key-row" data-padrow="${a.id}">
        <span class="key-name">${escapeHtml(a.label)}</span>
        <span class="key-slots">${slotBtn(0)}${slotBtn(1)}${clear}</span>
      </div>`;
    }
    this.padEl.innerHTML = html;
  }
  private beginPadCapture(id: ActionId, slot: number): void {
    this.endCapture();
    this.capturing = { kind: 'pad', id, slot };
    this.renderPadKeys();
    this.keyListener = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.endCapture();
      }
    };
    window.addEventListener('keydown', this.keyListener, true);
    const prev: boolean[] = [];
    const tick = (): void => {
      const cap = this.capturing;
      if (!cap || cap.kind !== 'pad') return;
      const pads = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
      for (const p of pads) {
        if (!p) continue;
        for (let i = 0; i < p.buttons.length; i++) {
          const pressed = p.buttons[i].pressed || p.buttons[i].value > 0.6;
          if (pressed && !prev[i]) {
            const act = cap.id;
            const s = cap.slot;
            this.endCapture();
            this.cb.onPadKey(act, s, i);
            return;
          }
          prev[i] = pressed;
        }
      }
      this.padTimer = window.setTimeout(tick, 30);
    };
    this.padTimer = window.setTimeout(tick, 30);
  }
  private endCapture(): void {
    if (this.keyListener) window.removeEventListener('keydown', this.keyListener, true);
    this.keyListener = null;
    if (this.padTimer) {
      window.clearTimeout(this.padTimer);
      this.padTimer = 0;
    }
    if (this.capturing) {
      this.capturing = null;
      this.renderActions();
      this.renderPadKeys();
    }
  }
  /** Action en cours de capture (pour l'affichage), ou null. */
  get captureInfo(): string | null {
    if (!this.capturing) return null;
    return this.capturing.id;
  }
  setSave(profiles: ProfileInfo[], activeId: string): void {
    if (!this.profilesEl) return;
    const fmt = (t: number): string => {
      try {
        return new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      } catch {
        return '—';
      }
    };
    this.profilesEl.innerHTML = profiles
      .map((p) => {
        const active = p.id === activeId;
        const canDelete = !active && profiles.length > 1;
        return `<div class="profile-row${active ? ' current' : ''}">
          <span class="profile-main"><b>${escapeHtml(p.name)}</b><small>${active ? 'Profil actif' : 'Dernière modification'} · ${fmt(p.updatedAt)}</small></span>
          ${active ? '<span class="profile-badge">Actif</span>' : `<button type="button" data-switch="${escapeHtml(p.id)}">Charger</button>`}
          <button type="button" data-del="${escapeHtml(p.id)}"${canDelete ? '' : ' disabled'} title="${active ? 'Impossible de supprimer le profil actif' : 'Supprimer ce profil'}">Supprimer</button>
        </div>`;
      })
      .join('');
  }
  /** Note sous la section sauvegarde (resultat d'export / import). */
  setSaveNote(text: string): void {
    const n = document.getElementById('menu-save-note');
    if (n) n.textContent = text;
  }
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
        const guided = this.guideId === `act-${a.id}`;
        html += `<div class="act-row${isActive ? ' current' : ''}" data-act-row="${a.id}">
          <div class="act-main">
            <div class="act-title">${escapeHtml(a.name)}</div>
            <div class="act-desc">${escapeHtml(a.description)}</div>
            <div class="act-meta">+${a.credits} crédits · ${recordTxt}${a.unlockItem ? ' · débloque un équipement' : ''}</div>
          </div>
          <div class="act-actions">
            <button type="button" class="guide${guided ? ' active' : ''}" data-act-guide="${a.id}" title="GPS vers le départ de l’activité">${guided ? 'Guidé ✓' : 'Guider'}</button>
            ${btn}
          </div>
        </div>`;
      }
      html += '</div></div>';
    }
    this.actList.innerHTML = html;
  }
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
  /** Liste des pistes du domaine, groupees par massif, avec filtres couleur / type. */
  setTrails(trails: TrailDef[]): void {
    this.trails = trails;
    this.renderTrailFilters();
    this.renderTrails();
  }
  /** Destination actuellement guidee (id de destination), ou null. */
  setGuide(destId: string | null): void {
    this.guideId = destId;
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
        const guided = this.guideId === `piste-${t.id}`;
        html += `<div class="trail-row" data-diff="${t.difficulty}">
          <span class="trail-dot" style="background:${meta.color}"></span>
          <div class="trail-main">
            <div class="trail-name">${escapeHtml(t.name)}</div>
            <div class="trail-meta">${metaTxt}</div>
            <div class="trail-ends">${escapeHtml(t.startName)} → ${escapeHtml(t.endName)}</div>
          </div>
          <div class="trail-actions">
            <button type="button" data-trail-map="${escapeHtml(t.id)}" title="Afficher et surligner cette piste sur la carte">Carte</button>
            <button type="button" class="guide${guided ? ' active' : ''}" data-trail-guide="${escapeHtml(t.id)}" title="GPS vers le départ de cette piste">${guided ? 'Guidé ✓' : 'Guider'}</button>
            <button type="button" class="primary" data-trail-go="${escapeHtml(t.id)}" title="Se téléporter au départ de cette piste">Aller</button>
          </div>
        </div>`;
      }
      html += '</div>';
    }
    this.trailList.innerHTML = html;
  }
}
