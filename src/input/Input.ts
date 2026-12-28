import type { Settings } from '../core/Settings';
import { GamepadInput } from './Gamepad';
import type { PadBinding } from './Gamepad';

/** Actions continues lues par la physique. */
export interface Controls {
  forward: number;
  steer: number;
  brake: number;
  jump: boolean;
  aero: boolean;
  lean: boolean;
}

/**
 * Entrees clavier + souris (+ manette via GamepadInput).
 * Toutes les actions passent par des codes physiques (KeyboardEvent.code) : la
 * disposition AZERTY/QWERTY ne change que l'affichage. Le remappage passe par
 * Settings.keys() / keyCodes() ; les lectures de la physique utilisent
 * actionDown(), qui interroge toutes les touches affectees a l'action.
 */
export class Input {
  readonly controls: Controls = { forward: 0, steer: 0, brake: 0, jump: false, aero: false, lean: false };
  /** Vraies sur la frame courante (consommees par Game.onKeyDown). */
  readonly pressed = new Set<string>();
  /** Boutons souris : 0 = gauche, 2 = droit. */
  mouseLeft = false;
  mouseRight = false;
  /** Dernier mouvement souris (dx, dy) de la frame, pour la camera. */
  mouseDX = 0;
  mouseDY = 0;
  /** Vraie si la souris a ete deplacee recemment (la camera « glisse »). */
  mouseActive = 0;
  /** Etat brut par code de touche (pour les HUD / tests). */
  readonly raw = new Set<string>();
  readonly pad = new GamepadInput();
  private readonly codes: string[];
  private readonly onAction: (action: string) => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly settings: Settings,
    onAction: (action: string) => void,
  ) {
    this.onAction = onAction;
    this.codes = [...settings.keyCodes()];
    window.addEventListener('keydown', (e) => {
      if (this.isTyping(e)) return;
      this.raw.add(e.code);
      this.pressed.add(e.code);
      const act = this.actionFor(e.code);
      if (act) this.onAction(act);
    });
    window.addEventListener('keyup', (e) => {
      this.raw.delete(e.code);
    });
    window.addEventListener('blur', () => this.clear());
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouseLeft = true;
      if (e.button === 2) this.mouseRight = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseLeft = false;
      if (e.button === 2) this.mouseRight = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === canvas) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
        this.mouseActive = 0.25;
      }
    });
    window.addEventListener('keydown', (e) => {
      if (this.isTyping(e)) return;
      const act = this.actionFor(e.code);
      if (!act) return;
      if (act === 'camera' || act === 'map' || act === 'menu') return;
      if (e.code === 'Tab') e.preventDefault();
    });
    this.pad.onChange = (text) => this.onGamepadChange?.(text);
  }

  /** Message discret a la connexion / deconnexion d'une manette (defini par Game). */
  onGamepadChange: ((text: string) => void) | null = null;

  private isTyping(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  /** Vrai si l'action est sollicitee (touches affectees, ou manette). */
  actionDown(action: string): boolean {
    for (const code of this.settings.keyCodes(action)) {
      if (this.raw.has(code)) return true;
    }
    return this.padFor(action);
  }

  /** Code physique -> action (premiere action qui contient ce code). */
  actionFor(code: string): string | null {
    for (const action of this.settings.actionIds()) {
      if (this.settings.keyCodes(action).includes(code)) return action;
    }
    return null;
  }

  /** Etat manette d'une action (bouton remappe ou stick / gachette fixe). */
  private padFor(action: string): boolean {
    if (!this.settings.data.pad.enabled) return false;
    const p = this.pad;
    switch (action) {
      case 'forward':
        return p.triggerValue('right') > 0.35 || p.triggerValue('left') > 0.35;
      case 'back':
        return p.triggerValue('left') > 0.35 || p.triggerValue('right') > 0.35;
      case 'brake':
        return p.triggerValue('left') > 0.35 || p.triggerValue('right') > 0.35;
      default: {
        const btn = this.settings.data.pad.buttons[action];
        if (btn !== undefined) return p.buttonDown(btn);
        return false;
      }
    }
  }

  /** Applique les reglages manette / souris (apres modification dans le menu). */
  refreshSettings(): void {
    this.pad.configure(this.settings.data.pad, this.settings.data.invertY, this.settings.data.sensitivity);
  }

  /** Calcule les controles de la frame (clavier + manette, vague analogique). */
  update(dt: number): void {
    const c = this.controls;
    const kbF = this.actionDown('forward') ? 1 : 0;
    const kbB = this.actionDown('back') ? 1 : 0;
    const kbL = this.actionDown('left') ? 1 : 0;
    const kbR = this.actionDown('right') ? 1 : 0;
    const kbBrake = this.actionDown('brake') ? 1 : 0;
    let padF = 0;
    let padSteer = 0;
    let padBrake = 0;
    const pad = this.pad;
    if (this.settings.data.pad.enabled && pad.connected) {
      // Stick gauche : pousser vers le haut = avancer ; gâchettes : avancer / freiner.
      const lx = pad.axisValue('leftX');
      const ly = pad.axisValue('leftY');
      padSteer = lx;
      padF = Math.max(0, -ly);
      padBrake = Math.max(pad.triggerValue('left'), pad.triggerValue('right'), ly > 0.4 ? ly : 0);
    }
    c.forward = Math.max(kbF, padF);
    c.steer = Math.max(-1, Math.min(1, kbR - kbL + padSteer));
    c.brake = Math.max(kbBrake, padBrake);
    c.jump = this.actionDown('jump');
    c.aero = this.actionDown('aero');
    c.lean = this.actionDown('lean');
    if (this.mouseActive > 0) this.mouseActive = Math.max(0, this.mouseActive - dt);
    // Secousse manette au relevé / chute si le navigateur la propose.
  }

  /** Consomme les appuis de la frame (touches + boutons manette remappes). */
  consumePressed(): string[] {
    const out: string[] = [];
    for (const code of this.pressed) {
      const a = this.actionFor(code);
      if (a) out.push(a);
    }
    if (this.settings.data.pad.enabled && this.pad.connected) {
      for (const action of ['jump', 'aero', 'interact', 'camera', 'cameraReset', 'map', 'menu', 'minimap', 'disc:ski', 'disc:snowboard', 'disc:luge', 'disc:snowmobile', 'disc:wingsuit', 'disc:paraglider']) {
        const btn = this.settings.data.pad.buttons[action];
        if (btn !== undefined && this.pad.buttonPressed(btn)) out.push(action);
      }
    }
    this.pressed.clear();
    return out;
  }

  /** Tire la souris (dx, dy) et la remet a zero. */
  takeMouseDelta(): { dx: number; dy: number } {
    const d = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }

  /** Declenche une vibration manette si disponible. */
  rumble(strong: number, weak: number, ms: number): void {
    if (this.settings.data.pad.enabled) this.pad.rumble(strong, weak, ms);
  }

  private clear(): void {
    this.raw.clear();
    this.pressed.clear();
    this.mouseLeft = false;
    this.mouseRight = false;
  }

  /** Touches actuellement affectees a une action (pour l'aide a l'ecran). */
  keysFor(action: string): string[] {
    return this.settings.keyCodes(action);
  }

  /** Compatibilite : codes suivis (toutes les touches affectees). */
  get trackedCodes(): readonly string[] {
    return this.codes;
  }
}

/** Libelle lisible d'un code physique de touche (utilise par les tests). */
export function padBindingLabel(b: PadBinding | null | undefined): string {
  if (b === null || b === undefined) return '—';
  return b.kind === 'button' ? `Bouton ${b.index}` : b.kind === 'axis-button' ? `Bouton ${b.index} (${b.dir > 0 ? '+' : '−'})` : `Axe ${b.index}`;
}
