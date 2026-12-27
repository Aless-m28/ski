import type { SkiState } from '../physics/SkiPhysics';
import { SNOW } from '../physics/Snow';
import { CAMERA_MODES, type CameraMode } from '../core/Settings';

export interface HudExtra {
  massif: string;
  camera: CameraMode;
  hint: string;
  checkpointName: string | null;
}

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element HUD manquant : #${id}`);
  return e;
}

/** Affichage en jeu : vitesse, altitude, pente, neige, etat, aide et messages. */
export class Hud {
  private readonly root = el('hud');
  private readonly altitude = el('hud-altitude');
  private readonly massif = el('hud-massif');
  private readonly slope = el('hud-slope');
  private readonly snow = el('hud-snow');
  private readonly cam = el('hud-cam');
  private readonly state = el('hud-state');
  private readonly speed = el('hud-speed');
  private readonly speedFill = el('hud-speed-fill');
  private readonly dist = el('hud-dist');
  private readonly hint = el('hud-hint');
  private readonly toastEl = el('toast');
  private toastTimer = 0;
  private lastHint = '';
  private lastStateKey = '';

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  toast(message: string, ms = 2800): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), ms);
  }

  update(s: SkiState, extra: HudExtra): void {
    this.altitude.textContent = Math.round(s.pos.y).toLocaleString('fr-FR');
    this.massif.textContent = extra.massif;
    const slopeDeg = (s.slopeAngle * 180) / Math.PI;
    this.slope.textContent = `Pente ${slopeDeg.toFixed(0)}°`;
    const snowProps = SNOW[s.snow];
    this.snow.textContent = `Neige : ${snowProps.label}`;
    this.snow.style.borderColor = snowProps.color;
    const camLabel = CAMERA_MODES.find((c) => c.id === extra.camera)?.label ?? '';
    this.cam.textContent = `Caméra : ${camLabel}`;

    let stateText: string;
    if (s.mode === 'crashed') stateText = `Chute : ${s.crashReason || 'chute'}`;
    else if (s.mode === 'air') stateText = 'En l’air';
    else if (s.carve > 0.85 && Math.abs(s.edge) > 0.35 && s.speed > 5) stateText = 'Carving';
    else if (Math.abs(s.slip) > 2.2) stateText = 'Dérapage';
    else stateText = 'En ski';
    if (stateText !== this.lastStateKey) {
      this.state.textContent = stateText;
      this.state.classList.toggle('warn', s.mode === 'crashed');
      this.lastStateKey = stateText;
    }

    const kmh = s.speed * 3.6;
    this.speed.textContent = kmh.toFixed(0);
    this.speedFill.style.width = `${Math.min(100, (kmh / 150) * 100).toFixed(1)}%`;
    this.dist.textContent = `${Math.round(s.distance).toLocaleString('fr-FR')} m parcourus · max ${Math.round(s.maxSpeed * 3.6)} km/h`;

    if (extra.hint !== this.lastHint) {
      this.hint.textContent = extra.hint;
      this.hint.classList.toggle('hidden', extra.hint.length === 0);
      this.lastHint = extra.hint;
    }
  }
}
