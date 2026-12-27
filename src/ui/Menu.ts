import { CAMERA_MODES, QUALITY_NAMES, QUALITY_PRESETS, type CameraMode, type QualityName } from '../core/Settings';

export interface MenuCallbacks {
  onResume(): void;
  onCamera(mode: CameraMode): void;
  onQuality(q: QualityName): void;
  onSensitivity(v: number): void;
  onCheckpoint(): void;
  onRestart(): void;
  onMap(): void;
}

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element menu manquant : #${id}`);
  return e;
}

/** Menu pause (Tab) : vues camera, qualite, sensibilite, reprise, retour au depart, carte. */
export class Menu {
  visible = false;
  private readonly root = el('menu');
  private readonly camsEl = el('menu-cams');
  private readonly qualityEl = el('menu-quality');
  private readonly sens = el('menu-sens') as HTMLInputElement;
  private readonly sensVal = el('menu-sens-val');
  private readonly checkpointBtn = el('btn-checkpoint') as HTMLButtonElement;
  private readonly camButtons = new Map<CameraMode, HTMLButtonElement>();
  private readonly qualityButtons = new Map<QualityName, HTMLButtonElement>();

  constructor(cb: MenuCallbacks) {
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
  }

  open(): void {
    this.root.classList.remove('hidden');
    this.visible = true;
  }

  close(): void {
    this.root.classList.add('hidden');
    this.visible = false;
  }

  setState(camera: CameraMode, quality: QualityName, sensitivity: number, checkpointName: string | null): void {
    for (const [id, b] of this.camButtons) b.classList.toggle('active', id === camera);
    for (const [id, b] of this.qualityButtons) b.classList.toggle('active', id === quality);
    this.sens.value = String(sensitivity);
    this.sensVal.textContent = sensitivity.toFixed(1);
    this.checkpointBtn.disabled = checkpointName === null;
    this.checkpointBtn.textContent = checkpointName ? `Reprendre au refuge (${checkpointName.replace('Refuge — ', '')})` : 'Aucun refuge visité';
  }
}
