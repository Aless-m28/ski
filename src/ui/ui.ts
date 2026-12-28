/** Interface DOM : menu, HUD, mini-carte, commandes tactiles, pause, arrivée, profil, réglages et carte. */
import { formatAltitude, formatSpeed, formatTime } from '../game/format';
import { drawMinimap } from '../game/minimap';
import { clamp } from '../game/terrain';
import { formatGameTime, WEATHERS, type WeatherKind } from '../game/weather';
import { DIFFICULTIES, type Difficulty, type DomainData } from '../game/domain';
import { DISCIPLINES, DISCIPLINE_ORDER, type DisciplineId } from '../game/disciplines';
import { CHALLENGES, UNLOCKS, type GraphicsPreset, type Progression, type QualityTier } from '../game/progression';
import {
  ACTIVITIES,
  COLLECTION_MILESTONES,
  MEDAL_ICON,
  MEDAL_LABEL,
  PLAY_TIME_ESTIMATE,
  SERIES,
  localLeaderboard,
  type ActivityDef,
  type Medal,
} from '../game/activities';

export type UiState = 'loading' | 'menu' | 'playing' | 'paused' | 'finished';

export interface UiHandlers {
  onStart: () => void;
  onResume: () => void;
  onPauseRequest: () => void;
  onRestart: () => void;
  onQuit: () => void;
  onContinueFree: () => void;
  onCamera: () => void;
  onToggleSound: () => void;
  onJump: () => void;
  onRecover: () => void;
  onJoystick: (x: number, y: number) => void;
  onMap: () => void;
  onDiscipline: () => void;
  onInteract: () => void;
  onOpenProgress: () => void;
  onOpenSettings: () => void;
  onSetDiscipline: (id: DisciplineId) => void;
  onSelectWeather: (kind: WeatherKind) => void;
  onSetTime: (minutes: number) => void;
  onSettingQuality: (preset: GraphicsPreset) => void;
  onSettingSensitivity: (value: number) => void;
  onToggleSetting: (key: 'joystickRight' | 'cameraShake' | 'showHints') => void;
  onBuyUnlock: (id: string) => void;
  onResetSave: () => void;
  onStartActivity: (id: string) => void;
  onSettingVolume: (key: AudioSettingKey, value: number) => void;
}

export type AudioSettingKey = 'audioMaster' | 'musicVolume' | 'ambienceVolume' | 'sfxVolume';

export interface HudActivity {
  name: string;
  icon: string;
  progressText: string;
  timeText: string;
  progress: number;
  urgent: boolean;
}

export interface FinishActivityData {
  def: ActivityDef;
  success: boolean;
  reason?: string;
  time: number;
  score: number;
  bestTime: number | null;
  bestScore: number | null;
  previousBest: number | null;
  medal: Medal | null;
  isRecord: boolean;
  newMedal: boolean;
  firstCompletion: boolean;
  rewards: string[];
}

export interface HudGps {
  name: string;
  distance: number;
  /** Angle relatif (rad) entre le cap du joueur et la destination. */
  relative: number;
}

export interface HudWind {
  /** Angle relatif (rad) entre le cap et la direction vers laquelle souffle le vent. */
  relative: number;
  speedKmh: number;
  /** 0..1 : force de l'ascendance dans le thermique courant. */
  thermal: number;
  /** Taux de montée courant (m/s). */
  climb: number;
}

export interface HudData {
  speedKmh: number;
  timer: number;
  altitude: number;
  progress: number;
  offTrail: boolean;
  crashed: boolean;
  ready: boolean;
  trailName: string;
  difficultyLabel: string;
  badge: string;
  badgeClass: string;
  disciplineShort?: string;
  disciplineIcon?: string;
  weatherIcon?: string;
  weatherShort?: string;
  clock?: string;
  tempLabel?: string;
  level?: number;
  xp?: number;
  credits?: number;
  gps?: HudGps | null;
  activity?: HudActivity | null;
  wind?: HudWind | null;
}

export interface MapState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Élément DOM introuvable : #${id}`);
  return node as T;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

function gpsDistanceLabel(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  return `${Math.round(m)} m`;
}

function difficultyLabel(diff: Difficulty): string {
  return `Piste ${DIFFICULTIES[diff].label.toLowerCase()}`;
}

function scoreLabel(def: ActivityDef, score: number): string {
  if (def.kind === 'landing') return `${Math.round(score * 100)} %`;
  if (def.kind === 'speed') return `${Math.round(score)} km/h`;
  return `${Math.round(score * 100)} %`;
}

function activityValue(def: ActivityDef, time: number, score: number): string {
  return def.lowerIsBetter ? formatTime(time) : scoreLabel(def, score);
}

export class GameUI {
  private state: UiState = 'loading';
  private toastTimer = 0;
  private joystickPointer: number | null = null;
  private joystickActive = false;
  private minimapCtx: CanvasRenderingContext2D | null = null;
  private minimapSize = 190;
  private minimapDpr = 1;
  private lastHud = {
    speed: '',
    timer: '',
    altitude: '',
    progress: -1,
    offTrail: false,
    crashed: false,
    ready: false,
    discipline: '',
    weather: '',
    level: '',
    credits: -1,
    gps: '',
    gpsAngle: '',
    activity: '',
    wind: '',
  };
  private soundOn = true;
  private recoverMode = false;
  private liftPromptText = '';
  private confirmResetUntil = 0;
  private resetTimer = 0;
  private lastMenuChip = '';

  private readonly canvasMinimap: HTMLCanvasElement;
  private readonly joystick: HTMLElement;
  private readonly joyKnob: HTMLElement;
  private readonly sheet: HTMLElement;
  private readonly settingsOverlay: HTMLElement;
  private readonly progressOverlay: HTMLElement;

  constructor(private readonly handlers: UiHandlers) {
    this.sheet = el('controls-sheet');
    this.joystick = el('joystick');
    this.joyKnob = el('joy-knob');
    this.canvasMinimap = el<HTMLCanvasElement>('minimap-canvas');
    this.minimapCtx = this.canvasMinimap.getContext('2d');
    this.settingsOverlay = el('settings-overlay');
    this.progressOverlay = el('progress-overlay');

    this.bind();
    this.setupMinimap();
  }

  private bind(): void {
    const click = (id: string, fn: () => void): void => {
      const button = el<HTMLButtonElement>(id);
      button.addEventListener('click', () => {
        button.blur();
        fn();
      });
    };

    click('btn-start', () => this.closeSheet());
    el<HTMLButtonElement>('btn-start').addEventListener('click', () => this.handlers.onStart());
    click('btn-controls', () => this.openSheet());
    click('btn-controls-close', () => this.closeSheet());
    click('btn-controls-ready', () => {
      this.closeSheet();
      this.handlers.onStart();
    });
    click('menu-sound', () => this.handlers.onToggleSound());
    click('btn-hud-camera', () => this.handlers.onCamera());
    click('btn-hud-sound', () => this.handlers.onToggleSound());
    click('btn-hud-pause', () => this.handlers.onPauseRequest());
    click('btn-resume', () => this.handlers.onResume());
    click('btn-restart', () => this.handlers.onRestart());
    click('btn-quit', () => this.handlers.onQuit());
    click('btn-pause-sound', () => this.handlers.onToggleSound());
    click('btn-pause-camera', () => this.handlers.onCamera());
    click('btn-replay', () => this.handlers.onRestart());
    click('btn-finish-continue', () => this.handlers.onContinueFree());
    click('btn-finish-menu', () => this.handlers.onQuit());
    click('brand-home', () => {
      /* Le logo ramène simplement au menu : rien à faire hors menu. */
    });

    // Carte, disciplines, remontées.
    click('btn-menu-map', () => this.handlers.onMap());
    click('btn-hud-map', () => this.handlers.onMap());
    click('btn-pause-map', () => this.handlers.onMap());
    click('btn-hud-discipline', () => this.handlers.onDiscipline());
    el<HTMLButtonElement>('btn-touch-discipline').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onDiscipline();
    });
    el<HTMLButtonElement>('btn-touch-interact').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onInteract();
    });
    el<HTMLButtonElement>('btn-touch-camera').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onCamera();
    });
    el<HTMLButtonElement>('hud-gps-chip').addEventListener('click', () => this.handlers.onMap());

    // Profil & réglages.
    click('btn-menu-progress', () => this.handlers.onOpenProgress());
    click('btn-pause-progress', () => this.handlers.onOpenProgress());
    click('btn-menu-settings', () => this.handlers.onOpenSettings());
    click('btn-pause-settings', () => this.handlers.onOpenSettings());
    click('btn-progress-close', () => this.closePanels());
    click('btn-settings-close', () => this.closePanels());
    click('btn-reset-save', () => this.handleResetClick());

    for (const overlay of [this.settingsOverlay, this.progressOverlay]) {
      overlay.addEventListener('pointerdown', (e) => {
        if (e.target === overlay) this.closePanels();
      });
    }

    for (const button of this.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-quality]')) {
      button.addEventListener('click', () => {
        const q = button.dataset.quality as GraphicsPreset | undefined;
        if (q) this.handlers.onSettingQuality(q);
      });
    }
    const sens = el<HTMLInputElement>('setting-sensitivity');
    sens.addEventListener('input', () => this.handlers.onSettingSensitivity(Number(sens.value)));
    for (const slider of this.settingsOverlay.querySelectorAll<HTMLInputElement>('[data-volume]')) {
      slider.addEventListener('input', () => {
        const key = slider.dataset.volume as AudioSettingKey | undefined;
        if (key) this.handlers.onSettingVolume(key, Number(slider.value));
      });
    }
    for (const key of ['joystickRight', 'cameraShake', 'showHints'] as const) {
      const id = key === 'joystickRight' ? 'setting-joystick-right' : key === 'cameraShake' ? 'setting-camera-shake' : 'setting-show-hints';
      click(id, () => this.handlers.onToggleSetting(key));
    }

    // Pause : disciplines, météo, heure.
    for (const button of document.querySelectorAll<HTMLButtonElement>('#pause-disciplines [data-discipline]')) {
      button.addEventListener('click', () => {
        const id = button.dataset.discipline as DisciplineId | undefined;
        if (id) this.handlers.onSetDiscipline(id);
      });
    }
    for (const button of document.querySelectorAll<HTMLButtonElement>('#pause-weather [data-weather]')) {
      button.addEventListener('click', () => {
        const id = button.dataset.weather as WeatherKind | undefined;
        if (id && WEATHERS[id]) this.handlers.onSelectWeather(id);
      });
    }
    const timeSlider = el<HTMLInputElement>('pause-time-slider');
    timeSlider.addEventListener('input', () => this.handlers.onSetTime(Number(timeSlider.value)));

    // Lancement d'une activité depuis le profil.
    this.progressOverlay.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-activity]');
      if (!target || target.disabled) return;
      const id = target.dataset.activity;
      if (id) this.handlers.onStartActivity(id);
    });

    // Déblocages (délégation d'évènements).
    el('progress-unlocks').addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-buy]');
      if (!target || target.disabled) return;
      const id = target.dataset.buy;
      if (id) this.handlers.onBuyUnlock(id);
    });

    for (const backdrop of document.querySelectorAll<HTMLElement>('[data-close-sheet]')) {
      backdrop.addEventListener('click', () => this.closeSheet());
    }

    const jump = el<HTMLButtonElement>('btn-touch-jump');
    jump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onJump();
    });
    const recover = el<HTMLButtonElement>('btn-touch-recover');
    recover.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onRecover();
    });

    this.bindJoystick();

    window.addEventListener('keydown', (e) => {
      const anyOverlayOpen = this.settingsOverlay.classList.contains('open') || this.progressOverlay.classList.contains('open');
      if (anyOverlayOpen) {
        if (e.code === 'Escape') {
          e.preventDefault();
          this.closePanels();
        }
        return;
      }
      if (document.body.classList.contains('map-open')) return;
      if (e.code === 'Escape' && this.sheet.classList.contains('open')) {
        e.preventDefault();
        this.closeSheet();
        return;
      }
      if (this.state === 'menu' && this.sheet.classList.contains('open')) {
        if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          this.closeSheet();
          this.handlers.onStart();
        }
        return;
      }
      const targetIsButton = e.target instanceof HTMLButtonElement;
      if (this.state === 'menu' && (e.code === 'KeyM' || e.code === 'KeyC')) {
        if (e.code === 'KeyM') {
          e.preventDefault();
          this.handlers.onMap();
        }
      } else if (this.state === 'menu' && e.code === 'Enter' && !targetIsButton) {
        e.preventDefault();
        this.handlers.onStart();
      } else if (this.state === 'paused' && (e.code === 'Escape' || e.code === 'KeyP')) {
        e.preventDefault();
        this.handlers.onResume();
      } else if (this.state === 'paused' && e.code === 'KeyM') {
        e.preventDefault();
        this.handlers.onMap();
      } else if (this.state === 'finished' && e.code === 'Enter' && !targetIsButton) {
        e.preventDefault();
        this.handlers.onRestart();
      }
    });

    document.addEventListener('contextmenu', (e) => {
      if (this.state === 'playing') e.preventDefault();
    });
    window.addEventListener('blur', () => this.resetJoystick());
  }

  private handleResetClick(): void {
    const btn = el<HTMLButtonElement>('btn-reset-save');
    const now = performance.now();
    if (now < this.confirmResetUntil) {
      this.confirmResetUntil = 0;
      window.clearTimeout(this.resetTimer);
      btn.textContent = 'Réinitialiser la progression';
      btn.classList.remove('danger-confirm');
      this.handlers.onResetSave();
      return;
    }
    this.confirmResetUntil = now + 3800;
    btn.textContent = 'Confirmer : effacer XP, crédits et records';
    btn.classList.add('danger-confirm');
    window.clearTimeout(this.resetTimer);
    this.resetTimer = window.setTimeout(() => {
      btn.textContent = 'Réinitialiser la progression';
      btn.classList.remove('danger-confirm');
    }, 3800);
  }

  private bindJoystick(): void {
    const joy = this.joystick;
    const update = (e: PointerEvent): void => {
      const rect = joy.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const knob = this.joyKnob.offsetWidth || 55;
      const travel = Math.max(10, rect.width / 2 - knob / 2 - 3);
      const dx = clamp((e.clientX - cx) / travel, -1, 1);
      const dy = clamp((e.clientY - cy) / travel, -1, 1);
      this.joyKnob.style.transform = `translate(${(dx * travel).toFixed(1)}px, ${(dy * travel).toFixed(1)}px)`;
      this.handlers.onJoystick(dx, dy);
    };

    joy.addEventListener('pointerdown', (e) => {
      if (this.state !== 'playing' || this.joystickPointer !== null) return;
      e.preventDefault();
      this.joystickPointer = e.pointerId;
      this.joystickActive = true;
      joy.classList.add('active');
      try {
        joy.setPointerCapture(e.pointerId);
      } catch {
        /* certains navigateurs refusent la capture : le pointeur reste suivi par les évènements globaux */
      }
      update(e);
    });
    const move = (e: PointerEvent): void => {
      if (!this.joystickActive || e.pointerId !== this.joystickPointer) return;
      e.preventDefault();
      update(e);
    };
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.joystickPointer) return;
      this.resetJoystick();
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    joy.addEventListener('lostpointercapture', () => {
      if (this.joystickPointer !== null) this.resetJoystick();
    });
  }

  private resetJoystick(): void {
    if (this.joystickPointer === null && !this.joystickActive) return;
    this.joystickPointer = null;
    this.joystickActive = false;
    this.joystick.classList.remove('active');
    this.joyKnob.style.transform = 'translate(0px, 0px)';
    this.handlers.onJoystick(0, 0);
  }

  private setupMinimap(): void {
    const measure = (): void => {
      const w = this.canvasMinimap.clientWidth;
      if (w > 0) this.minimapSize = w;
      this.minimapDpr = Math.min(window.devicePixelRatio || 1, 2.5);
    };
    measure();
    window.addEventListener('resize', measure);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(measure).observe(this.canvasMinimap);
    }
  }

  // ── États & panneaux ──────────────────────────────────────────────────────

  setState(state: UiState): void {
    this.state = state;
    document.body.dataset.state = state;
    this.setOverlay('pause-overlay', state === 'paused');
    this.setOverlay('finish-overlay', state === 'finished');
    if (state !== 'playing') {
      this.resetJoystick();
      this.setLiftPrompt(null);
    }
    if (state !== 'paused') {
      this.closePanels(true);
    }
    if (state !== 'menu') this.closeSheet(true);
  }

  private setOverlay(id: string, open: boolean): void {
    const node = el(id);
    node.classList.toggle('open', open);
    node.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  getState(): UiState {
    return this.state;
  }

  openSheet(): void {
    this.sheet.classList.add('open');
    this.sheet.setAttribute('aria-hidden', 'false');
  }

  closeSheet(silent = false): void {
    if (!this.sheet.classList.contains('open')) return;
    this.sheet.classList.remove('open');
    this.sheet.setAttribute('aria-hidden', 'true');
    if (!silent) {
      const start = el<HTMLButtonElement>('btn-start');
      if (this.state === 'menu') start.focus({ preventScroll: true });
    }
  }

  // ── Profil, défis, collection, déblocages ─────────────────────────────────

  showProgress(progress: Progression, domain: DomainData): void {
    this.renderProgress(progress, domain);
    this.progressOverlay.classList.add('open');
    this.progressOverlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('panel-open');
  }

  refreshProgress(progress: Progression, domain: DomainData): void {
    if (this.progressOverlay.classList.contains('open')) this.renderProgress(progress, domain);
  }

  private renderProgress(progress: Progression, domain: DomainData): void {
    const d = progress.data;
    const info = progress.levelInfo;
    el('progress-level').textContent = String(info.level);
    el('progress-xp-text').textContent = `${info.intoLevel} / ${info.needed} XP · niv. ${info.level} → ${info.level + 1}`;
    el('progress-credits').textContent = `◆ ${d.credits} crédits`;
    el('progress-xp-bar').style.width = `${Math.round(info.ratio * 100)}%`;
    el('progress-col-trails').textContent = `${d.collection.trails.length} / ${domain.trails.length}`;
    el('progress-col-lifts').textContent = `${d.collection.lifts.length} / ${domain.lifts.length}`;
    el('progress-col-summits').textContent = `${d.collection.summits.length} / ${domain.summits.length}`;
    el('progress-col-stations').textContent = `${d.collection.stations.length} / ${domain.stations.length}`;
    el('progress-col-zones').textContent = `${d.collection.zones.length} / 7`;
    el('progress-col-medals').textContent = `${progress.medalCount()} / ${ACTIVITIES.length}`;

    // Exploration par massif.
    const exploration = domain.sectors
      .map((sector) => {
        const trails = domain.trails.filter((t) => t.sectorId === sector.id);
        const done = trails.filter((t) => d.collection.trails.includes(t.id)).length;
        const summits = domain.summits.filter((s) => s.sectorId === sector.id);
        const sDone = summits.filter((s) => d.collection.summits.includes(s.id)).length;
        const ratio = trails.length > 0 ? done / trails.length : 0;
        return `<div class="explore-row">
          <div class="explore-head"><b style="color:${sector.color}">${escapeHtml(sector.name)}</b><span>${done} / ${trails.length} pistes · ${sDone} / ${summits.length} sommets</span></div>
          <div class="explore-bar"><i style="width:${Math.round(ratio * 100)}%;background:${sector.color}"></i></div>
        </div>`;
      })
      .join('');
    el('progress-exploration').innerHTML = exploration;

    // Séries d'objectifs par discipline.
    const seriesHtml = DISCIPLINE_ORDER.map((id) => {
      const spec = DISCIPLINES[id];
      const items = SERIES.filter((s) => s.discipline === id);
      const doneCount = items.filter((s) => d.seriesDone.includes(s.id)).length;
      const rows = items
        .map((s) => {
          const done = d.seriesDone.includes(s.id);
          return `<div class="series-item${done ? ' done' : ''}">
            <span class="series-dot">${done ? '✓' : s.tier}</span>
            <span class="series-body"><b>${escapeHtml(s.title)}</b><small>${escapeHtml(s.description)} · +${s.rewardXp} XP, ◆ ${s.rewardCredits}</small></span>
          </div>`;
        })
        .join('');
      return `<div class="series-group">
        <div class="series-head"><span>${spec.icon} ${escapeHtml(spec.label)}</span><b>${doneCount} / ${items.length}</b></div>
        ${rows}
      </div>`;
    }).join('');
    el('progress-series').innerHTML = seriesHtml;

    // Activités : lancement, records personnels et médailles (aucun rival fictif).
    const activitiesHtml = DISCIPLINE_ORDER.map((id) => {
      const spec = DISCIPLINES[id];
      const defs = ACTIVITIES.filter((a) => a.discipline === id);
      const rows = defs
        .map((def) => {
          const rec = progress.activityRecord(def.id);
          const done = rec?.completed === true;
          const best = done ? activityValue(def, rec!.time, rec!.score) : '—';
          const medalHtml = rec?.medal ? `<span class="act-medal medal-${rec.medal}">${MEDAL_ICON[rec.medal]} ${MEDAL_LABEL[rec.medal]}</span>` : '';
          const lb = localLeaderboard(def, done ? { time: rec!.time, score: rec!.score, completed: true } : null);
          const lbRows = lb.entries
            .map((e) => `<li class="${e.isPlayer ? 'me' : ''}"><span>${escapeHtml(e.name)}</span><b>${def.lowerIsBetter ? formatTime(e.value) : scoreLabel(def, e.value)}</b></li>`)
            .join('');
          return `<div class="act-row${done ? ' done' : ''}">
            <div class="act-icon">${def.icon}</div>
            <div class="act-body">
              <b>${escapeHtml(def.name)}</b>
              <span>${escapeHtml(def.objective)}</span>
              <div class="act-meta">
                <span>Record : <b>${best}</b></span>
                ${medalHtml}
                <span class="act-rank">${done ? 'Record local' : 'Pas encore de record'}</span>
              </div>
              <details class="lb-details">
                <summary>Records locaux (${lb.entries.length})</summary>
                ${lbRows ? `<ol>${lbRows}</ol>` : '<p class="lb-empty">Aucun record enregistré sur cet appareil.</p>'}
                <p class="lb-note">${escapeHtml(lb.note)}</p>
              </details>
            </div>
            <button class="btn ${done ? 'btn-glass' : 'btn-primary'} btn-mini act-go" type="button" data-activity="${def.id}">${done ? 'Refaire' : 'Lancer'}</button>
          </div>`;
        })
        .join('');
      return `<div class="act-group"><div class="act-group-head"><span>${spec.icon} ${escapeHtml(spec.label)}</span><em>${defs.length} activité${defs.length > 1 ? 's' : ''}</em></div>${rows}</div>`;
    }).join('');
    el('progress-activities').innerHTML = activitiesHtml;

    // Récompenses de collection.
    el('progress-milestones').innerHTML = COLLECTION_MILESTONES.map((m) => {
      const done = d.collectionRewards.includes(m.id);
      return `<div class="milestone-row${done ? ' done' : ''}">
        <span class="milestone-mark">${done ? '✓' : '◇'}</span>
        <div><b>${escapeHtml(m.title)}</b><span>${escapeHtml(m.description)}</span></div>
        <em>+${m.rewardXp} XP · ◆ ${m.rewardCredits}</em>
      </div>`;
    }).join('');
    el('progress-playtime').textContent =
      `Durée réelle estimée — activités une fois : ${PLAY_TIME_ESTIMATE.activitiesOnce} · tous les or : ${PLAY_TIME_ESTIMATE.allMedalsGold} · collection complète : ${PLAY_TIME_ESTIMATE.fullCollection}. ${PLAY_TIME_ESTIMATE.note}`;

    const challenges = CHALLENGES.map((def) => {
      const p = progress.challengeProgress(def);
      const ratio = Math.round((p.value / Math.max(1, p.target)) * 100);
      return `<div class="challenge-row${p.claimed ? ' done' : ''}">
        <div class="challenge-icon">${def.icon}</div>
        <div class="challenge-body"><b>${escapeHtml(def.title)}</b><span>${escapeHtml(def.description)}</span></div>
        <div class="challenge-meta">
          <em>+${def.rewardXp} XP · ◆ ${def.rewardCredits}</em>
          <div class="challenge-bar"><i style="width:${ratio}%"></i></div>
          <span class="challenge-status">${p.claimed ? 'Terminé' : `${p.value} / ${p.target}`}</span>
        </div>
      </div>`;
    }).join('');
    el('progress-challenges').innerHTML = challenges;

    const unlocks = UNLOCKS.map((def) => {
      const owned = progress.owns(def.id);
      const check = progress.canBuy(def.id);
      let btn: string;
      if (owned) btn = '<button class="btn btn-glass btn-mini" type="button" disabled>Équipé</button>';
      else if (progress.level < def.minLevel) btn = `<button class="btn btn-glass btn-mini" type="button" disabled>Niv. ${def.minLevel} requis</button>`;
      else if (d.credits < def.cost) btn = `<button class="btn btn-glass btn-mini" type="button" disabled>◆ ${def.cost} — crédits insuffisants</button>`;
      else if (check.ok) btn = `<button class="btn btn-primary btn-mini" type="button" data-buy="${def.id}">Débloquer · ◆ ${def.cost}</button>`;
      else btn = `<button class="btn btn-glass btn-mini" type="button" disabled>${escapeHtml(check.reason)}</button>`;
      return `<div class="unlock-row${owned ? ' owned' : ''}">
        <div class="unlock-icon" style="color:${def.accent}">◆</div>
        <div class="unlock-body"><b>${escapeHtml(def.name)}</b><span>${escapeHtml(def.description)} · Niveau ${def.minLevel}</span></div>
        ${btn}
      </div>`;
    }).join('');
    el('progress-unlocks').innerHTML = unlocks;

    const records = Object.entries(d.records)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 10);
    el('progress-records').innerHTML =
      records.length === 0
        ? '<div class="empty-note">Aucun record pour le moment. Terminez une descente pour inscrire votre temps.</div>'
        : records
            .map(([id, rec]) => {
              const name = domain.trailById[id]?.name ?? id;
              const detail = rec.maxSpeed > 0 ? `${formatTime(rec.time)} · ${Math.round(rec.maxSpeed)} km/h` : formatTime(rec.time);
              return `<div class="record-row"><b>${escapeHtml(name)}</b><span>${detail}</span></div>`;
            })
            .join('');
  }

  showSettings(progress: Progression, forcedTier: QualityTier | null = null): void {
    this.renderSettings(progress, forcedTier);
    this.settingsOverlay.classList.add('open');
    this.settingsOverlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('panel-open');
  }

  renderSettings(progress: Progression, forcedTier: QualityTier | null = null): void {
    const s = progress.data.settings;
    for (const button of this.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-quality]')) {
      button.classList.toggle('active', button.dataset.quality === s.quality);
    }
    const notes: Record<GraphicsPreset, string> = {
      auto: 'Auto : mode faible sur téléphone et écran tactile compact, qualité élevée sur ordinateur.',
      low: 'Faible : définition 1×, relief allégé, sans ombres ni bloom, neige moins dense. Recommandé pour les téléphones modestes.',
      medium: 'Moyen : relief détaillé, ombres 1024, bloom et étalonnage modérés, définition 1,15×.',
      high: 'Élevé : relief détaillé, ombres 2048, bloom et étalonnage complets, définition 1,3×.',
    };
    const override = forcedTier ? ` Paramètre d’URL actif : qualité « ${forcedTier === 'low' ? 'faible' : forcedTier === 'medium' ? 'moyenne' : 'élevée'} » imposée pour cette session.` : '';
    el('settings-quality-note').textContent = notes[s.quality] + override;
    const sens = el<HTMLInputElement>('setting-sensitivity');
    sens.value = String(s.sensitivity);
    el('setting-sensitivity-value').textContent = `${s.sensitivity.toFixed(2)}×`;
    const setToggle = (id: string, on: boolean): void => {
      const b = el(id).querySelector('b');
      if (b) b.textContent = on ? 'Oui' : 'Non';
    };
    setToggle('setting-joystick-right', s.joystickRight);
    setToggle('setting-camera-shake', s.cameraShake);
    setToggle('setting-show-hints', s.showHints);
    for (const slider of this.settingsOverlay.querySelectorAll<HTMLInputElement>('[data-volume]')) {
      const key = slider.dataset.volume as AudioSettingKey | undefined;
      if (!key) continue;
      const value = s[key];
      if (document.activeElement !== slider) slider.value = String(value);
      const out = el(`setting-${key}-value`);
      out.textContent = `${Math.round(value * 100)} %`;
    }
    document.body.classList.toggle('joystick-right', s.joystickRight);
    document.body.classList.toggle('hide-hints', !s.showHints);
  }

  closePanels(silent = false): void {
    let closed = false;
    for (const overlay of [this.settingsOverlay, this.progressOverlay]) {
      if (overlay.classList.contains('open')) {
        overlay.classList.remove('open');
        overlay.setAttribute('aria-hidden', 'true');
        closed = true;
      }
    }
    if (!silent && closed) {
      this.confirmResetUntil = 0;
      window.clearTimeout(this.resetTimer);
      const btn = el<HTMLButtonElement>('btn-reset-save');
      btn.textContent = 'Réinitialiser la progression';
      btn.classList.remove('danger-confirm');
    }
    if (!silent) document.body.classList.remove('panel-open');
  }

  isPanelOpen(): boolean {
    return this.settingsOverlay.classList.contains('open') || this.progressOverlay.classList.contains('open');
  }

  // ── Chargement & erreurs ──────────────────────────────────────────────────

  setLoader(progress: number, text?: string): void {
    el('loader-progress').style.width = `${Math.round(clamp(progress, 0, 1) * 100)}%`;
    if (text) el('loader-status').textContent = text;
  }

  showFatal(message: string): void {
    el('fatal-message').textContent = message;
    el('fatal').hidden = false;
    el('loader').style.display = 'none';
    document.body.dataset.state = 'fatal';
  }

  // ── Son & caméra ──────────────────────────────────────────────────────────

  setSoundEnabled(on: boolean): void {
    this.soundOn = on;
    document.body.classList.toggle('sound-off', !on);
    const label = on ? 'Couper le son' : 'Activer le son';
    el('menu-sound').setAttribute('aria-label', label);
    el('btn-hud-sound').setAttribute('aria-label', label);
    const pauseToggle = el('btn-pause-sound');
    const value = pauseToggle.querySelector('b');
    if (value) value.textContent = on ? 'Activé' : 'Coupé';
  }

  isSoundEnabled(): boolean {
    return this.soundOn;
  }

  setCameraName(name: string): void {
    const value = el('btn-pause-camera').querySelector('b');
    if (value) value.textContent = name;
    el('btn-hud-camera').title = `Caméra : ${name} (C)`;
  }

  // ── Météo, heure, pause ───────────────────────────────────────────────────

  /** Met à jour le bandeau météo du menu (et l'attribut aria-label). */
  setMenuConditions(short: string, tempC: number, minutes: number): void {
    const clock = formatGameTime(minutes);
    const temp = `${tempC < 0 ? '−' : ''}${Math.abs(Math.round(tempC))} °C`;
    const key = `${short}|${temp}|${clock}`;
    if (key === this.lastMenuChip) return;
    this.lastMenuChip = key;
    el('menu-weather').textContent = short;
    el('menu-temp').textContent = temp;
    el('menu-clock').textContent = clock;
  }

  setPauseInfo(trailName: string, difficulty: Difficulty): void {
    el('pause-trail-info').textContent = `${trailName} · ${difficultyLabel(difficulty)}`;
  }

  setPauseWeather(kind: WeatherKind): void {
    for (const button of document.querySelectorAll<HTMLButtonElement>('#pause-weather [data-weather]')) {
      button.classList.toggle('active', button.dataset.weather === kind);
    }
  }

  setPauseDiscipline(id: DisciplineId): void {
    for (const button of document.querySelectorAll<HTMLButtonElement>('#pause-disciplines [data-discipline]')) {
      button.classList.toggle('active', button.dataset.discipline === id);
    }
  }

  setPauseClock(minutes: number): void {
    const slider = el<HTMLInputElement>('pause-time-slider');
    if (document.activeElement !== slider) slider.value = String(Math.round(minutes));
    el('pause-clock').textContent = formatGameTime(minutes);
  }

  /** Affiche ou masque le bouton tactile MONTER. */
  setLiftPrompt(text: string | null): void {
    const next = text ?? '';
    if (next === this.liftPromptText) return;
    this.liftPromptText = next;
    const btn = el('btn-touch-interact');
    btn.classList.toggle('hidden', next === '');
    if (next) btn.textContent = next;
  }

  // ── HUD ───────────────────────────────────────────────────────────────────

  updateHud(d: HudData): void {
    const speedText = formatSpeed(d.speedKmh);
    if (speedText !== this.lastHud.speed) {
      el('hud-speed').textContent = speedText;
      this.lastHud.speed = speedText;
    }
    const timerText = formatTime(d.timer);
    if (timerText !== this.lastHud.timer) {
      el('hud-timer').textContent = timerText;
      this.lastHud.timer = timerText;
    }
    const altText = formatAltitude(d.altitude);
    if (altText !== this.lastHud.altitude) {
      el('hud-altitude').textContent = altText;
      this.lastHud.altitude = altText;
    }
    el('hud-speed-bar').style.width = `${clamp(d.speedKmh / 130, 0, 1) * 100}%`;

    const pct = Math.round(clamp(d.progress, 0, 1) * 100);
    if (pct !== this.lastHud.progress) {
      el('hud-progress-label').textContent = `${pct} %`;
      el('hud-progress-bar').style.width = `${pct}%`;
      this.lastHud.progress = pct;
    }
    if (d.offTrail !== this.lastHud.offTrail) {
      document.querySelector('.trail-card')?.classList.toggle('offpiste', d.offTrail);
      const mode = el('minimap-mode');
      mode.textContent = d.offTrail ? 'HORS-PISTE' : 'PISTE';
      this.lastHud.offTrail = d.offTrail;
    }
    if (d.trailName !== el('hud-trail-name').textContent) el('hud-trail-name').textContent = d.trailName;
    const diff = el('hud-difficulty');
    if (d.difficultyLabel !== diff.textContent) diff.textContent = d.difficultyLabel;
    const badge = el('hud-trail-badge');
    if (badge.textContent !== d.badge) badge.textContent = d.badge;
    if (!badge.classList.contains(d.badgeClass)) {
      badge.classList.remove('trail-badge-blue', 'trail-badge-green', 'trail-badge-red', 'trail-badge-black', 'trail-badge-yellow');
      badge.classList.add(d.badgeClass);
    }
    document.querySelector('.trail-progress-track')?.classList.toggle('green', d.badgeClass === 'trail-badge-green');

    // Chips Lot 2.
    if (d.disciplineShort && d.disciplineIcon) {
      const discKey = `${d.disciplineIcon}|${d.disciplineShort}`;
      if (discKey !== this.lastHud.discipline) {
        this.lastHud.discipline = discKey;
        el('hud-discipline-icon').textContent = d.disciplineIcon;
        el('hud-discipline-label').textContent = d.disciplineShort;
        el('touch-discipline-icon').textContent = d.disciplineIcon;
        el('touch-discipline-label').textContent = d.disciplineShort;
        el('btn-touch-discipline').setAttribute('aria-label', `Changer de discipline : ${d.disciplineShort}`);
      }
    }
    if (d.weatherIcon && d.weatherShort && d.clock && d.tempLabel) {
      const weatherKey = `${d.weatherIcon}|${d.weatherShort}|${d.clock}|${d.tempLabel}`;
      if (weatherKey !== this.lastHud.weather) {
        this.lastHud.weather = weatherKey;
        el('hud-weather-icon').textContent = d.weatherIcon;
        el('hud-weather-label').textContent = d.weatherShort;
        el('hud-clock').textContent = d.clock;
        el('hud-temp').textContent = d.tempLabel;
        el('hud-weather-chip').title = `${d.weatherShort} · ${d.clock} · ${d.tempLabel}`;
      }
    }
    if (d.level !== undefined && d.xp !== undefined && d.credits !== undefined) {
      const lvlKey = `${d.level}|${d.xp}`;
      if (lvlKey !== this.lastHud.level) {
        this.lastHud.level = lvlKey;
        el('hud-level').textContent = `NIV. ${d.level}`;
        el('hud-xp').textContent = `${d.xp} XP`;
      }
      if (d.credits !== this.lastHud.credits) {
        this.lastHud.credits = d.credits;
        el('hud-credits').textContent = `◆ ${d.credits}`;
      }
    }
    const gps = d.gps ?? null;
    if (gps) {
      const gpsKey = `${gps.name}|${Math.round(gps.distance)}`;
      if (gpsKey !== this.lastHud.gps) {
        this.lastHud.gps = gpsKey;
        el('hud-gps-chip').classList.remove('hidden');
        el('hud-gps-label').textContent = `${gps.name} · ${gpsDistanceLabel(gps.distance)}`;
      }
      const deg = Math.round((gps.relative * 180) / Math.PI);
      const angleKey = String(deg);
      if (angleKey !== this.lastHud.gpsAngle) {
        this.lastHud.gpsAngle = angleKey;
        el('hud-gps-arrow').style.transform = `rotate(${deg}deg)`;
      }
    } else if (this.lastHud.gps !== '') {
      this.lastHud.gps = '';
      this.lastHud.gpsAngle = '';
      el('hud-gps-chip').classList.add('hidden');
    }

    const wind = d.wind ?? null;
    const windChip = el('hud-wind-chip');
    if (wind) {
      const inThermal = wind.thermal > 0.15;
      const climbTxt = `${wind.climb >= 0 ? '+' : '−'}${Math.abs(wind.climb).toFixed(1).replace('.', ',')} m/s`;
      const label = inThermal ? `THERMIQUE ${wind.climb >= 0 ? '▲' : '▼'} ${climbTxt}` : `VENT ${Math.round(wind.speedKmh)} km/h`;
      const windKey = `${label}|${inThermal}`;
      if (windKey !== this.lastHud.wind) {
        this.lastHud.wind = windKey;
        windChip.classList.remove('hidden');
        windChip.classList.toggle('thermal', inThermal);
        el('hud-wind-label').textContent = label;
      }
      const deg = Math.round((wind.relative * 180) / Math.PI);
      const arrow = el('hud-wind-arrow');
      const tf = `rotate(${deg}deg)`;
      if (arrow.style.transform !== tf) arrow.style.transform = tf;
    } else if (this.lastHud.wind !== '') {
      this.lastHud.wind = '';
      windChip.classList.add('hidden');
    }

    const act = d.activity ?? null;
    const actBox = el('hud-activity');
    if (!act) {
      if (this.lastHud.activity !== '') {
        this.lastHud.activity = '';
        actBox.classList.add('hidden');
      }
    } else {
      const key = `${act.icon}|${act.name}|${act.progressText}|${act.timeText}|${act.urgent}`;
      if (key !== this.lastHud.activity) {
        this.lastHud.activity = key;
        actBox.classList.remove('hidden');
        actBox.classList.toggle('urgent', act.urgent);
        el('hud-activity-icon').textContent = act.icon;
        el('hud-activity-name').textContent = act.name;
        el('hud-activity-task').textContent = act.progressText;
        el('hud-activity-time').textContent = act.timeText;
        el('hud-activity-bar').style.width = `${Math.round(clamp(act.progress, 0, 1) * 100)}%`;
      }
    }

    this.setCrashState(d.crashed);
  }

  setPrompt(text: string, visible: boolean, mode: 'ready' | 'crash' = 'ready'): void {
    const prompt = el('hud-prompt');
    prompt.classList.toggle('hidden', !visible);
    prompt.classList.toggle('ready', mode === 'ready' && visible);
    prompt.classList.toggle('crash', mode === 'crash' && visible);
    const textNode = el('hud-prompt-text');
    if (textNode.textContent !== text) textNode.textContent = text;
  }

  private setCrashState(crashed: boolean): void {
    if (crashed === this.lastHud.crashed) return;
    this.lastHud.crashed = crashed;
    this.recoverMode = crashed;
    const btn = el('btn-touch-recover');
    btn.classList.toggle('is-recover', crashed);
    btn.setAttribute('aria-label', crashed ? 'Se relever' : 'Repli sur la piste');
    el('touch-recover-label').textContent = crashed ? 'RELEVER' : 'REPLI';
    el('touch-jump-label').textContent = crashed ? 'RELEVER' : 'SAUT';
    if (crashed) el('hud-toast').classList.remove('show');
  }

  isRecoverMode(): boolean {
    return this.recoverMode;
  }

  showToast(text: string, tone: 'good' | 'warn' | '' = '', duration = 1900): void {
    const toast = el('hud-toast');
    toast.textContent = text;
    toast.classList.remove('good', 'warn');
    if (tone) toast.classList.add(tone);
    toast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => toast.classList.remove('show'), duration);
  }

  drawMinimap(state: MapState): void {
    if (!this.minimapCtx) return;
    drawMinimap(this.minimapCtx, this.canvasMinimap, state, this.minimapSize, this.minimapDpr);
  }

  // ── Pause & arrivée ───────────────────────────────────────────────────────

  setPauseStats(timer: number, maxSpeed: number, crashes: number): void {
    el('pause-time').textContent = formatTime(timer);
    el('pause-max').textContent = `${Math.round(maxSpeed)} KM/H`;
    el('pause-crashes').textContent = String(crashes);
  }

  private resetFinishLayout(): void {
    el('finish-time-label').textContent = 'TEMPS';
    el('finish-s1-label').textContent = 'VITESSE MAX';
    el('finish-s2-label').textContent = 'CHUTES';
    el('finish-s3-label').textContent = 'MEILLEUR TEMPS';
    const badge = el('finish-medal-badge');
    badge.className = 'finish-medal';
    badge.innerHTML =
      '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="21" stroke="currentColor" stroke-width="2.5"/><path d="m15 25 6 6 12-14" stroke="#ff7a3d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const box = el('finish-activity');
    box.classList.add('hidden');
    box.innerHTML = '';
    el('finish-title').textContent = 'Belle descente.';
    el('btn-replay').textContent = 'Refaire la descente';
    el('btn-finish-continue').textContent = 'Continuer en libre';
  }

  setFinishTrail(trailName: string, difficulty: Difficulty): void {
    this.resetFinishLayout();
    el('finish-trail-label').textContent = `ARRIVÉE · ${trailName.toUpperCase()} · ${difficultyLabel(difficulty).toUpperCase()}`;
  }

  setFinishActivity(data: FinishActivityData): void {
    this.resetFinishLayout();
    const def = data.def;
    const success = data.success;
    el('finish-trail-label').textContent = `${success ? 'DÉFI RÉUSSI' : 'DÉFI ÉCHOUÉ'} · ${def.name.toUpperCase()}`;
    const title = !success
      ? 'Défi non réussi'
      : data.medal === 'gold'
        ? 'Médaille d’or !'
        : data.medal === 'silver'
          ? 'Médaille d’argent'
          : data.medal === 'bronze'
            ? 'Médaille de bronze'
            : 'Défi réussi !';
    el('finish-title').textContent = title;
    const badge = el('finish-medal-badge');
    badge.className = `finish-medal ${data.medal ? `medal-${data.medal}` : success ? 'medal-done' : 'medal-fail'}`;
    badge.innerHTML = `<span>${data.medal ? MEDAL_ICON[data.medal] : success ? '✓' : '✕'}</span>`;
    el('finish-time-label').textContent = def.lowerIsBetter ? 'TEMPS' : def.kind === 'landing' ? 'PRÉCISION' : 'VITESSE MAX';
    el('finish-s1-label').textContent = 'MÉDAILLE';
    el('finish-s2-label').textContent = def.lowerIsBetter ? 'MEILLEUR TEMPS' : def.kind === 'landing' ? 'MEILLEURE PRÉCISION' : 'MEILLEURE VITESSE';
    el('finish-s3-label').textContent = 'RECORD LOCAL';
    el('finish-time').textContent = def.lowerIsBetter ? formatTime(data.time) : scoreLabel(def, data.score);
    el('finish-max').textContent = success ? (data.medal ? `${MEDAL_ICON[data.medal]} ${MEDAL_LABEL[data.medal]}` : 'Réussi') : '—';
    const hasBest = data.bestTime !== null && data.bestScore !== null && (data.bestTime > 0 || data.bestScore > 0 || def.lowerIsBetter);
    el('finish-crashes').textContent = hasBest ? activityValue(def, data.bestTime ?? 0, data.bestScore ?? 0) : '—';
    el('finish-best').textContent = data.isRecord ? 'Nouveau record' : hasBest ? 'Record conservé' : '—';
    const record = el('finish-record');
    record.classList.toggle('hidden', !(data.isRecord && success));
    record.textContent = data.isRecord ? 'Nouveau record' : 'Record à battre';
    this.setFinishRewards(data.rewards);
    const box = el('finish-activity');
    box.classList.remove('hidden');
    const recordTxt = !success ? 'Aucun nouveau record' : data.isRecord ? 'Nouveau record local' : 'Record local conservé';
    box.innerHTML = `<p class="finish-activity-objective">${def.icon} ${escapeHtml(def.objective)}</p>
      <div class="finish-activity-tags">
        <span>${recordTxt}</span>
        ${data.newMedal ? '<span class="good">Nouvelle médaille</span>' : ''}
        ${data.firstCompletion ? '<span class="good">Première réussite</span>' : ''}
        ${!success && data.reason ? `<span class="warn">${escapeHtml(data.reason)}</span>` : ''}
      </div>
      <p class="finish-lb-note">Aucun classement en ligne : seuls vos records personnels, enregistrés sur cet appareil, sont affichés.</p>`;
    el('btn-replay').textContent = 'Refaire le défi';
    el('btn-finish-continue').textContent = 'Continuer en libre';
  }

  setFinishRewards(items: string[]): void {
    const node = el('finish-rewards');
    node.innerHTML = items.map((t) => `<span>${escapeHtml(t)}</span>`).join('');
  }

  setFinishStats(time: number, maxSpeed: number, crashes: number, best: number | null, isRecord: boolean): void {
    el('finish-time').textContent = formatTime(time);
    el('finish-max').textContent = `${Math.round(maxSpeed)} km/h`;
    el('finish-crashes').textContent = String(crashes);
    el('finish-best').textContent = best !== null ? formatTime(best) : '—';
    const record = el('finish-record');
    record.classList.toggle('hidden', !isRecord);
    record.textContent = isRecord ? 'Nouveau record' : 'Record à battre';
  }

  setMenuDistance(distanceMeters: number): void {
    el('menu-length').textContent = `${(distanceMeters / 1000).toFixed(1).replace('.', ',')} km`;
  }
}
