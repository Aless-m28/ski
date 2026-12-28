/**
 * Entrées : clavier (ZQSD, WASD, flèches), joystick tactile, manette.
 * Les fonctions de mapping sont pures pour être testées sans navigateur.
 */
import { clamp } from './terrain';

export interface Axes {
  steer: number;
  forward: number;
  brake: number;
}

export interface InputFrame extends Axes {
  jump: boolean;
  reset: boolean;
  camera: boolean;
  pause: boolean;
  interact: boolean;
  discipline: boolean;
  map: boolean;
}

export const KEY_BINDINGS = {
  forward: ['KeyW', 'KeyZ', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'KeyQ', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  reset: ['KeyR'],
  camera: ['KeyC'],
  pause: ['Escape', 'KeyP'],
  interact: ['KeyE'],
  discipline: ['KeyT'],
  map: ['KeyM'],
} as const;

const ALL_GAME_KEYS = new Set<string>(Object.values(KEY_BINDINGS).flat());
const JOYSTICK_DEADZONE = 0.12;
const PAD_DEADZONE = 0.16;

function hasAny(pressed: ReadonlySet<string>, codes: readonly string[]): boolean {
  for (const code of codes) if (pressed.has(code)) return true;
  return false;
}

/** Convertit les touches enfoncées en axes continus. */
export function axesFromKeys(pressed: ReadonlySet<string>): Axes {
  const left = hasAny(pressed, KEY_BINDINGS.left) ? 1 : 0;
  const right = hasAny(pressed, KEY_BINDINGS.right) ? 1 : 0;
  return {
    steer: right - left,
    forward: hasAny(pressed, KEY_BINDINGS.forward) ? 1 : 0,
    brake: hasAny(pressed, KEY_BINDINGS.brake) ? 1 : 0,
  };
}

/** Applique une zone morte avec remise à l'échelle douce. */
export function applyDeadzone(value: number, deadzone: number): number {
  const a = Math.abs(value);
  if (a <= deadzone) return 0;
  const scaled = (a - deadzone) / (1 - deadzone);
  return Math.sign(value) * clamp(scaled, 0, 1);
}

/**
 * Joystick tactile : x vers la droite, y vers le bas (coordonnées pointeur).
 * Pousser vers le haut = recherche de vitesse ; vers le bas = frein.
 */
export function axesFromJoystick(x: number, y: number, deadzone = JOYSTICK_DEADZONE): Axes {
  const ax = applyDeadzone(clamp(x, -1, 1), deadzone);
  const ay = applyDeadzone(clamp(y, -1, 1), deadzone);
  return {
    steer: ax,
    forward: Math.max(0, -ay),
    brake: Math.max(0, ay),
  };
}

/** Fusionne plusieurs sources d'axes (clavier + tactile + manette). */
export function combineAxes(...sources: Axes[]): Axes {
  let steer = 0;
  let forward = 0;
  let brake = 0;
  for (const s of sources) {
    steer += s.steer;
    forward = Math.max(forward, s.forward);
    brake = Math.max(brake, s.brake);
  }
  return { steer: clamp(steer, -1, 1), forward: clamp(forward, 0, 1), brake: clamp(brake, 0, 1) };
}

export interface GamepadLike {
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value?: number }[];
}

export interface GamepadMapping {
  axes: Axes;
  jump: boolean;
  reset: boolean;
  camera: boolean;
  pause: boolean;
  interact: boolean;
  discipline: boolean;
  map: boolean;
}

/** Mapping standard d'une manette (stick gauche, A = saut, X = repli, Y = caméra, Start = pause). */
export function readGamepad(pad: GamepadLike | null | undefined): GamepadMapping {
  const empty: GamepadMapping = {
    axes: { steer: 0, forward: 0, brake: 0 },
    jump: false,
    reset: false,
    camera: false,
    pause: false,
    interact: false,
    discipline: false,
    map: false,
  };
  if (!pad) return empty;
  const stickX = applyDeadzone(clamp(pad.axes[0] ?? 0, -1, 1), PAD_DEADZONE);
  const stickY = applyDeadzone(clamp(pad.axes[1] ?? 0, -1, 1), PAD_DEADZONE);
  const pressed = (i: number): boolean => pad.buttons[i]?.pressed === true;
  const dpadX = (pressed(15) ? 1 : 0) - (pressed(14) ? 1 : 0);
  const dpadY = (pressed(13) ? 1 : 0) - (pressed(12) ? 1 : 0);
  const steer = clamp(Math.abs(dpadX) > 0 ? dpadX : stickX, -1, 1);
  const y = Math.abs(dpadY) > 0 ? dpadY : stickY;
  return {
    axes: {
      steer,
      forward: Math.max(0, -y),
      brake: Math.max(0, y),
    },
    jump: pressed(0),
    interact: pressed(1),
    reset: pressed(2),
    camera: pressed(3),
    discipline: pressed(4),
    map: pressed(8),
    pause: pressed(9),
  };
}

type EdgeAction = 'jump' | 'reset' | 'camera' | 'pause' | 'interact' | 'discipline' | 'map';

/** Gestionnaire d'entrées temps réel (navigateur). */
export class InputManager {
  private readonly keys = new Set<string>();
  private readonly pending = new Set<EdgeAction>();
  private joystick = { x: 0, y: 0 };
  private active = false;
  private prevPad = { jump: false, reset: false, camera: false, pause: false, interact: false, discipline: false, map: false };
  private padConnected = false;

  constructor(private readonly target: Window = window) {
    this.target.addEventListener('keydown', this.onKeyDown, { passive: false });
    this.target.addEventListener('keyup', this.onKeyUp);
    this.target.addEventListener('blur', this.onBlur);
  }

  setActive(active: boolean): void {
    this.active = active;
    if (!active) {
      this.keys.clear();
      this.pending.clear();
      this.joystick.x = 0;
      this.joystick.y = 0;
    }
  }

  setJoystick(x: number, y: number): void {
    this.joystick.x = x;
    this.joystick.y = y;
  }

  /** Déclenche une action ponctuelle depuis un bouton tactile. */
  press(action: EdgeAction): void {
    if (this.active) this.pending.add(action);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.active || e.defaultPrevented) return;
    if (e.target instanceof HTMLElement) {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    }
    if (!ALL_GAME_KEYS.has(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    if ((KEY_BINDINGS.jump as readonly string[]).includes(e.code)) this.pending.add('jump');
    if ((KEY_BINDINGS.reset as readonly string[]).includes(e.code)) this.pending.add('reset');
    if ((KEY_BINDINGS.camera as readonly string[]).includes(e.code)) this.pending.add('camera');
    if ((KEY_BINDINGS.pause as readonly string[]).includes(e.code)) this.pending.add('pause');
    if ((KEY_BINDINGS.interact as readonly string[]).includes(e.code)) this.pending.add('interact');
    if ((KEY_BINDINGS.discipline as readonly string[]).includes(e.code)) this.pending.add('discipline');
    if ((KEY_BINDINGS.map as readonly string[]).includes(e.code)) this.pending.add('map');
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.joystick.x = 0;
    this.joystick.y = 0;
  };

  private pollGamepad(): GamepadMapping {
    const nav = this.target.navigator as Navigator | undefined;
    if (!nav || typeof nav.getGamepads !== 'function') return readGamepad(null);
    const pads = nav.getGamepads();
    let chosen: Gamepad | null = null;
    for (const pad of pads) {
      if (pad && pad.connected) {
        chosen = pad;
        break;
      }
    }
    this.padConnected = chosen !== null;
    return chosen ? readGamepad(chosen) : readGamepad(null);
  }

  hasGamepad(): boolean {
    return this.padConnected;
  }

  /** Lit toutes les sources et consomme les actions ponctuelles. */
  sample(): InputFrame {
    const keyAxes = axesFromKeys(this.keys);
    const joyAxes = axesFromJoystick(this.joystick.x, this.joystick.y);
    const pad = this.active ? this.pollGamepad() : readGamepad(null);
    const axes = combineAxes(keyAxes, joyAxes, pad.axes);

    const padJump = pad.jump && !this.prevPad.jump;
    const padInteract = pad.interact && !this.prevPad.interact;
    const padReset = pad.reset && !this.prevPad.reset;
    const padCamera = pad.camera && !this.prevPad.camera;
    const padDiscipline = pad.discipline && !this.prevPad.discipline;
    const padMap = pad.map && !this.prevPad.map;
    const padPause = pad.pause && !this.prevPad.pause;
    this.prevPad = {
      jump: pad.jump,
      reset: pad.reset,
      camera: pad.camera,
      pause: pad.pause,
      interact: pad.interact,
      discipline: pad.discipline,
      map: pad.map,
    };

    const frame: InputFrame = {
      ...axes,
      jump: this.pending.has('jump') || padJump,
      reset: this.pending.has('reset') || padReset,
      camera: this.pending.has('camera') || padCamera,
      pause: this.pending.has('pause') || padPause,
      interact: this.pending.has('interact') || padInteract,
      discipline: this.pending.has('discipline') || padDiscipline,
      map: this.pending.has('map') || padMap,
    };
    this.pending.clear();
    return frame;
  }
}
