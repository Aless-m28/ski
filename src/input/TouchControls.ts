import type { ActionId } from '../core/Actions';
import type { Input } from './Input';

export interface TouchHooks {
  /** Passe a la discipline suivante (bouton « Disc. »). */
  onCycleDiscipline(): void;
}

/**
 * Commandes tactiles (telephone / tablette) :
 * - joystick virtuel a gauche (direction + avancer / reculer),
 * - glisser a droite pour la camera (zone de regard),
 * - boutons Saut, Frein, Vue, Disc., Carte, Menu, Relever.
 * Les entrees sont poussees dans Input (etats virtuels), donc la physique et
 * les menus fonctionnent exactement comme au clavier.
 */
export class TouchControls {
  enabled = false;
  private readonly root: HTMLDivElement | null = null;
  private stick: HTMLDivElement | null = null;
  private knob: HTMLDivElement | null = null;
  private look: HTMLDivElement | null = null;
  private stickId: number | null = null;
  private lookId: number | null = null;
  private lastLX = 0;
  private lastLY = 0;
  private cx = 0;
  private cy = 0;
  private readonly radius = 52;

  constructor(
    private readonly input: Input,
    private readonly hooks: TouchHooks,
  ) {
    if (typeof document === 'undefined') return;
    const hud = document.getElementById('hud');
    if (!hud) return;
    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const touch = 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0 || coarse;

    const root = document.createElement('div');
    root.className = 'touch-ui';
    root.innerHTML =
      '<div class="touch-look" id="touch-look" aria-hidden="true"></div>' +
      '<div class="touch-stick" id="touch-stick" aria-label="Joystick"><div class="touch-knob" id="touch-knob"></div></div>' +
      '<div class="touch-btns" id="touch-btns">' +
      '<button type="button" class="tb" data-tact="jump" aria-label="Sauter">Saut</button>' +
      '<button type="button" class="tb" data-tact="brake" aria-label="Freiner">Frein</button>' +
      '<button type="button" class="tb" data-tact="camera" aria-label="Changer de vue">Vue</button>' +
      '<button type="button" class="tb" data-tact="disc" aria-label="Changer de discipline">Disc.</button>' +
      '<button type="button" class="tb" data-tact="recover" aria-label="Se relever">Relever</button>' +
      '<button type="button" class="tb" data-tact="map" aria-label="Carte">Carte</button>' +
      '<button type="button" class="tb" data-tact="menu" aria-label="Menu">Menu</button>' +
      '</div>';
    hud.appendChild(root);
    this.root = root;
    this.stick = root.querySelector('#touch-stick') as HTMLDivElement;
    this.knob = root.querySelector('#touch-knob') as HTMLDivElement;
    this.look = root.querySelector('#touch-look') as HTMLDivElement;

    if (touch) {
      this.enabled = true;
      document.body.classList.add('touch');
    }

    const st = this.stick;
    if (st) {
      st.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.stickId = e.pointerId;
        try {
          st.setPointerCapture(e.pointerId);
        } catch {
          // capture non disponible : le suivi continue quand meme
        }
        const r = st.getBoundingClientRect();
        this.cx = r.left + r.width / 2;
        this.cy = r.top + r.height / 2;
        this.moveStick(e.clientX, e.clientY);
      });
      st.addEventListener('pointermove', (e) => {
        if (this.stickId !== e.pointerId) return;
        e.preventDefault();
        this.moveStick(e.clientX, e.clientY);
      });
      const end = (e: PointerEvent): void => {
        if (this.stickId !== e.pointerId) return;
        this.stickId = null;
        this.input.setVirtualSteer(0);
        this.input.setVirtual('forward', false);
        this.input.setVirtual('back', false);
        if (this.knob) this.knob.style.transform = 'translate(-50%, -50%)';
      };
      st.addEventListener('pointerup', end);
      st.addEventListener('pointercancel', end);
    }

    const lk = this.look;
    if (lk) {
      lk.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.lookId = e.pointerId;
        this.lastLX = e.clientX;
        this.lastLY = e.clientY;
        try {
          lk.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      });
      lk.addEventListener('pointermove', (e) => {
        if (this.lookId !== e.pointerId) return;
        e.preventDefault();
        const dx = e.clientX - this.lastLX;
        const dy = e.clientY - this.lastLY;
        this.lastLX = e.clientX;
        this.lastLY = e.clientY;
        this.input.addLook(dx * 1.5, dy * 1.5);
      });
      const end = (e: PointerEvent): void => {
        if (this.lookId === e.pointerId) this.lookId = null;
      };
      lk.addEventListener('pointerup', end);
      lk.addEventListener('pointercancel', end);
    }

    const btns = root.querySelectorAll<HTMLButtonElement>('[data-tact]');
    btns.forEach((b) => {
      const act = b.dataset.tact ?? '';
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        b.classList.add('down');
        if (act === 'disc') {
          this.hooks.onCycleDiscipline();
          return;
        }
        if (act === 'jump' || act === 'brake' || act === 'recover') {
          this.input.setVirtual(act as ActionId, true);
          return;
        }
        this.input.setVirtual(act as ActionId, true);
      });
      const up = (e: Event): void => {
        e.preventDefault();
        b.classList.remove('down');
        if (act === 'disc') return;
        this.input.setVirtual(act as ActionId, false);
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  private moveStick(px: number, py: number): void {
    let dx = px - this.cx;
    let dy = py - this.cy;
    const d = Math.hypot(dx, dy);
    if (d > this.radius) {
      dx = (dx / d) * this.radius;
      dy = (dy / d) * this.radius;
    }
    if (this.knob) this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    const nx = dx / this.radius;
    const ny = dy / this.radius;
    const dead = 0.14;
    this.input.setVirtualSteer(Math.abs(nx) < dead ? 0 : Math.max(-1, Math.min(1, nx)));
    this.input.setVirtual('forward', ny < -0.32);
    this.input.setVirtual('back', ny > 0.45);
  }

  /** Affiche / masque les commandes (le HUD les masque deja avec lui). */
  setVisible(v: boolean): void {
    if (this.root) this.root.style.display = v ? '' : 'none';
  }
}
