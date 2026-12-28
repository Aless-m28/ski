/** Interface DOM : menu, HUD, mini-carte, commandes tactiles, pause et arrivée. */
import { formatAltitude, formatSpeed, formatTime } from '../game/format';
import { drawMinimap } from '../game/minimap';
import { clamp } from '../game/terrain';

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
  };
  private soundOn = true;
  private recoverMode = false;

  private readonly canvasMinimap: HTMLCanvasElement;
  private readonly joystick: HTMLElement;
  private readonly joyKnob: HTMLElement;
  private readonly sheet: HTMLElement;

  constructor(private readonly handlers: UiHandlers) {
    this.sheet = el('controls-sheet');
    this.joystick = el('joystick');
    this.joyKnob = el('joy-knob');
    this.canvasMinimap = el<HTMLCanvasElement>('minimap-canvas');
    this.minimapCtx = this.canvasMinimap.getContext('2d');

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
      if (this.state === 'menu' && e.code === 'Enter' && !targetIsButton) {
        e.preventDefault();
        this.handlers.onStart();
      } else if (this.state === 'paused' && (e.code === 'Escape' || e.code === 'KeyP')) {
        e.preventDefault();
        this.handlers.onResume();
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
    if (state !== 'playing') this.resetJoystick();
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
