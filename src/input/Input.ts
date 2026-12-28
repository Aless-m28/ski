/** Clavier (codes physiques : ZQSD et WASD fonctionnent sur AZERTY et QWERTY) et souris. */

const GAME_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyZ',
  'KeyQ',
  'KeyR',
  'KeyE',
  'KeyM',
  'KeyC',
  'KeyV',
  'KeyX',
  'Space',
  'Tab',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private wheelDelta = 0;
  private dragging = false;
  private readonly disposers: Array<() => void> = [];

  /** Vrai quand le pointeur est capture sur le canvas. */
  locked = false;
  /** Autorise la capture de la souris (desactive quand un menu est ouvert). */
  mouseActive = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Tab') e.preventDefault();
      // Ctrl est utilise pour freiner : on empeche les raccourcis navigateur Genants
      // (Ctrl+S, Ctrl+D, Ctrl+A...) sur les touches de jeu.
      if ((e.ctrlKey || e.metaKey) && GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      this.down.delete(e.code);
    };
    const onBlur = () => {
      this.down.clear();
      this.dragging = false;
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!this.mouseActive) return;
      if (this.locked || this.dragging) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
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

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('pointerlockerror', onLockError);
    this.canvas.addEventListener('contextmenu', onContext);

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
      () => this.canvas.removeEventListener('contextmenu', onContext),
    );
  }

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
