import type { ActionId } from '../core/Actions';
import type { Settings } from '../core/Settings';
import { GamepadReader, type PadLike } from './Gamepad';

/**
 * Entrées : clavier (codes physiques, touches remappables via Settings),
 * souris (regard, molette) et manette (Gamepad API).
 * Les actions du jeu sont lues par `actionDown(id)` / `actionPressed(id)` :
 * elles combinent la ou les touches liees a l'action et les boutons de manette.
 */
export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  /** Etats virtuels (commandes tactiles) : meme comportement que le clavier. */
  private readonly virtualDown = new Set<ActionId>();
  private readonly virtualPressed = new Set<ActionId>();
  private virtualSteerValue = 0;
  private mouseDX = 0;
  private mouseDY = 0;
  private wheelDelta = 0;
  private dragging = false;
  private readonly disposers: Array<() => void> = [];

  /** Vrai quand le pointeur est capture sur le canvas. */
  locked = false;
  /** Autorise la capture de la souris (desactive quand un menu est ouvert). */
  mouseActive = true;

  readonly pad = new GamepadReader();
  /** Appele quand une manette est branchee / debranchee (message discret). */
  onGamepadChange: ((kind: 'connected' | 'disconnected', name: string) => void) | null = null;
  private padCount = 0;
  private padFrameSteer = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly settings: Settings,
  ) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Tab') e.preventDefault();
      // Ctrl est utilise pour freiner : on empeche les raccourcis navigateur Genants
      // (Ctrl+S, Ctrl+D, Ctrl+A...) sur les touches de jeu.
      if ((e.ctrlKey || e.metaKey) && this.isBoundCode(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      this.down.delete(e.code);
    };
    const onBlur = () => {
      this.down.clear();
      this.dragging = false;
      this.pad.flush();
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!this.mouseActive) return;
      if (this.locked || this.dragging) {
        this.mouseDX += e.movementX;
        // Inversion de l'axe Y : le regard monte quand la souris descend (ou l'inverse).
        this.mouseDY += this.settings.data.invertY ? -e.movementY : e.movementY;
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && !this.locked) this.dragging = true;
    };
    const onMouseUp = () => {
      this.dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (this.mouseActive) this.wheelDelta += Math.sign(e.deltaY);
    };
    const onLockChange = () => {
      this.locked = document.pointerLockElement === this.canvas;
    };
    const onLockError = () => {
      this.locked = false;
    };
    const onContext = (e: Event) => e.preventDefault();
    const onPadConnected = (e: Event) => {
      const gp = (e as Event & { gamepad?: PadLike }).gamepad;
      const name = gp?.id ?? 'Manette';
      this.padCount = GamepadReader.count();
      this.onGamepadChange?.('connected', name);
    };
    const onPadDisconnected = () => {
      this.padCount = GamepadReader.count();
      this.onGamepadChange?.('disconnected', 'Manette');
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('pointerlockerror', onLockError);
    window.addEventListener('gamepadconnected', onPadConnected);
    window.addEventListener('gamepaddisconnected', onPadDisconnected);
    this.canvas.addEventListener('contextmenu', onContext);

    this.padCount = GamepadReader.count();

    this.disposers.push(
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => window.removeEventListener('blur', onBlur),
      () => window.removeEventListener('mousemove', onMouseMove),
      () => window.removeEventListener('mousedown', onMouseDown),
      () => window.removeEventListener('mouseup', onMouseUp),
      () => window.removeEventListener('wheel', onWheel),
      () => document.removeEventListener('pointerlockchange', onLockChange),
      () => document.removeEventListener('pointerlockerror', onLockError),
      () => window.removeEventListener('gamepadconnected', onPadConnected),
      () => window.removeEventListener('gamepaddisconnected', onPadDisconnected),
      () => this.canvas.removeEventListener('contextmenu', onContext),
    );
  }

  private isBoundCode(code: string): boolean {
    return code !== 'Escape' && (this.settings.actionForCode(code) !== null || code === 'KeyR' || code === 'KeyW' || code === 'KeyX');
  }

  /** Appele a chaque image : lit les manettes et detecte branchement / debranchement. */
  update(dt: number): void {
    const pads = GamepadReader.list();
    let count = 0;
    for (const p of pads) if (p) count++;
    if (count !== this.padCount && count > 0 && !this.pad.activeId) {
      // Branchement detecte par sondage (certains navigateurs n'emettent l'evenement qu'a la premiere pression).
      this.padCount = count;
    } else if (count < this.padCount) {
      this.padCount = count;
    }
    const pad = this.settings.data.gamepad.enabled ? this.pad.pick(pads) : null;
    if (pad) {
      this.pad.activeIndex = pad.index;
      this.pad.activeId = pad.id;
    } else {
      this.pad.activeIndex = null;
      this.pad.activeId = null;
    }
    const frame = this.pad.poll(pad, this.settings.data.gamepad, dt);
    this.padFrameSteer = frame.steer;
    if (this.mouseActive) {
      this.mouseDX += frame.lookDX;
      this.mouseDY += frame.lookDY;
    }
  }

  /** Inclinaison laterale du stick gauche (-1 a 1), 0 si aucune manette. */
  get padSteer(): number {
    return this.padFrameSteer;
  }

  /** Direction virtuelle (joystick tactile), -1 a 1. */
  get virtualSteer(): number {
    return this.virtualSteerValue;
  }

  setVirtualSteer(v: number): void {
    this.virtualSteerValue = Math.max(-1, Math.min(1, v));
  }

  /** Etat virtuel d'une action (bouton tactile maintien ou impulsion). */
  setVirtual(id: ActionId, down: boolean): void {
    if (down) {
      if (!this.virtualDown.has(id)) this.virtualPressed.add(id);
      this.virtualDown.add(id);
    } else {
      this.virtualDown.delete(id);
    }
  }

  /** Ajoute un mouvement de camera (glisser tactile). */
  addLook(dx: number, dy: number): void {
    this.mouseDX += dx;
    this.mouseDY += this.settings.data.invertY ? -dy : dy;
  }

  /** Vrai si une manette est connectee et active. */
  get padConnected(): boolean {
    return this.pad.activeIndex !== null;
  }

  /** Déclenche une vibration de manette si le reglage et le materiel le permettent. */
  rumble(strong = 0.5, weak = 0.25, ms = 180): void {
    if (!this.settings.data.gamepad.enabled || !this.settings.data.gamepad.vibrate) return;
    const pads = GamepadReader.list();
    for (const p of pads) {
      const va = p?.vibrationActuator as { playEffect?: (type: string, opts: Record<string, unknown>) => Promise<unknown> } | null | undefined;
      if (va && typeof va.playEffect === 'function') {
        try {
          const res = va.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak });
          if (res && typeof (res as Promise<unknown>).catch === 'function') (res as Promise<unknown>).catch(() => undefined);
        } catch {
          // vibration non prise en charge : ignore
        }
        return;
      }
    }
  }

  // ------------------------------------------------------------ touches brutes

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Vrai une seule fois par pression (touche consommee). */
  consumePressed(code: string): boolean {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  // ----------------------------------------------------------------- actions

  /** Action active (touche liee ou bouton de manette). */
  actionDown(id: ActionId): boolean {
    if (this.pad.isDown(id)) return true;
    if (this.virtualDown.has(id)) return true;
    for (const code of this.settings.actionCodes(id)) if (this.down.has(code)) return true;
    return false;
  }

  /** Action pressee une seule fois (touche ou bouton de manette, consomme). */
  actionPressed(id: ActionId): boolean {
    let hit = this.pad.consumePressed(id);
    if (this.virtualPressed.has(id)) {
      this.virtualPressed.delete(id);
      hit = true;
    }
    for (const code of this.settings.actionCodes(id)) {
      if (this.pressed.has(code)) {
        this.pressed.delete(code);
        hit = true;
      }
    }
    return hit;
  }

  /** Vrai si une touche de l'action vient d'etre pressee (sans consommer), pour l'affichage. */
  actionJustPressed(id: ActionId): boolean {
    if (this.virtualPressed.has(id)) return true;
    for (const code of this.settings.actionCodes(id)) if (this.pressed.has(code)) return true;
    return false;
  }

  consumeMouse(): { dx: number; dy: number } {
    const r = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return r;
  }

  consumeWheel(): number {
    const w = this.wheelDelta;
    this.wheelDelta = 0;
    return w;
  }

  /** Vide les entrees en attente (changement de mode, ouverture d'un menu). */
  flush(): void {
    this.pressed.clear();
    this.virtualPressed.clear();
    this.pad.flush();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelDelta = 0;
  }

  requestPointerLock(): void {
    try {
      const res = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === 'function') res.catch(() => undefined);
    } catch {
      this.locked = false;
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.locked = false;
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers.length = 0;
  }
}
