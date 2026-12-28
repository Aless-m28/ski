import type { ActionId } from '../core/Actions';
import { ACTIONS } from '../core/Actions';
import type { GamepadSettings } from '../core/Settings';

/** Sous-ensemble de l'API Gamepad utilise (permet des manettes simulees en test). */
export interface PadLike {
  id: string;
  index: number;
  connected?: boolean;
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
  axes: ReadonlyArray<number>;
  vibrationActuator?: { playEffect?(type: string, opts: Record<string, unknown>): Promise<unknown> } | null;
}

export interface PadFrame {
  /** Actions dont un bouton ou une direction est actif (ouverture de stick au-dela de la zone morte). */
  down: Set<ActionId>;
  pressed: Set<ActionId>;
  /** Inclinaison laterale du stick gauche (-1 a 1, zone morte appliquee). */
  steer: number;
  /** Deplacement camera du stick droit (unites proches de pixels souris). */
  lookDX: number;
  lookDY: number;
}

const LOOK_RATE = 1500;

function dead(v: number, dz: number): number {
  if (Math.abs(v) <= dz) return 0;
  const s = Math.sign(v);
  return s * ((Math.abs(v) - dz) / (1 - dz));
}

/**
 * Lecture d'une manette (Gamepad API) : boutons, croix, sticks et gachettes
 * sont traduits en actions du jeu et en regard camera. La zone morte est
 * reglable ; l'axe Y du stick droit peut etre inverse.
 */
export class GamepadReader {
  private prevDown = new Set<ActionId>();
  private down = new Set<ActionId>();
  private pressed = new Set<ActionId>();
  private lastLookDX = 0;
  private lastLookDY = 0;

  /** Index de la manette active, ou null. */
  activeIndex: number | null = null;
  activeId: string | null = null;

  /** Choisit la premiere manette connectee avec des boutons. */
  pick(pads: ReadonlyArray<PadLike | null | undefined>): PadLike | null {
    for (const p of pads) {
      if (p && p.connected !== false && p.buttons && p.buttons.length > 0) return p;
    }
    return null;
  }

  /**
   * Echantillonne une manette pour l'image courante.
   * `dt` sert a convertir le stick droit en deplacement camera.
   */
  poll(pad: PadLike | null, cfg: GamepadSettings, dt: number): PadFrame {
    const next = new Set<ActionId>();
    if (pad && cfg.enabled) {
      const dz = Math.min(0.5, Math.max(0.05, cfg.deadzone));
      const btn = (i: number): boolean => {
        const b = pad.buttons[i];
        return !!b && (b.pressed || b.value > 0.5);
      };
      for (const a of ACTIONS) {
        if (cfg.bindings[a.id].some(btn)) next.add(a.id);
      }
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      const sx = dead(ax, dz);
      const sy = dead(ay, dz);
      if (sx < -0.4) next.add('left');
      if (sx > 0.4) next.add('right');
      if (sy < -0.4) next.add('forward');
      if (sy > 0.4) next.add('back');
      const rx = dead(pad.axes[2] ?? 0, dz);
      const ry = dead(pad.axes[3] ?? 0, dz);
      const sens = cfg.sensitivity;
      this.lastLookDX = rx * LOOK_RATE * sens * dt;
      this.lastLookDY = (cfg.invertY ? -ry : ry) * LOOK_RATE * sens * dt;
      this.pressed.clear();
      for (const id of next) if (!this.prevDown.has(id)) this.pressed.add(id);
      this.prevDown = next;
      this.down = next;
      return { down: next, pressed: this.pressed, steer: sx, lookDX: this.lastLookDX, lookDY: this.lastLookDY };
    }
    this.lastLookDX = 0;
    this.lastLookDY = 0;
    this.prevDown = next;
    this.pressed.clear();
    this.down = next;
    return { down: next, pressed: this.pressed, steer: 0, lookDX: 0, lookDY: 0 };
  }

  isDown(id: ActionId): boolean {
    return this.down.has(id);
  }

  consumePressed(id: ActionId): boolean {
    if (this.pressed.has(id)) {
      this.pressed.delete(id);
      return true;
    }
    return false;
  }

  /** Vide les entrees en attente (menu, carte, changement de mode). */
  flush(): void {
    this.pressed.clear();
  }

  /** Nombre de manettes connectees (Gamepad API), sans erreur si absente. */
  static count(): number {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return 0;
    try {
      let n = 0;
      for (const p of navigator.getGamepads()) if (p) n++;
      return n;
    } catch {
      return 0;
    }
  }

  static list(): Array<PadLike | null> {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
    try {
      return Array.from(navigator.getGamepads());
    } catch {
      return [];
    }
  }
}

/** Traduit un code de bouton de manette en libelle court, ou null. */
export function padButtonName(index: number): string {
  const labels = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Vue', 'Menu', 'L3', 'R3', 'Croix ↑', 'Croix ↓', 'Croix ←', 'Croix →', 'Croix'];
  return labels[index] ?? `Bouton ${index}`;
}
