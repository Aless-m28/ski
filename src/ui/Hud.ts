import type { DisciplineId, RigState } from '../disciplines/types';
import { SNOW } from '../physics/Snow';
import { CAMERA_MODES, type CameraMode } from '../core/Settings';
import type { EdgeArrow } from '../core/Gps';

export interface GpsHud {
  name: string;
  /** Distance restante et direction en texte. */
  info: string;
  /** Temps estime et discipline. */
  eta: string;
  /** Rotation CSS de l'aiguille (degres, 0 = destination droit devant). */
  compassDeg: number;
}

export interface HudExtra {
  massif: string;
  camera: CameraMode;
  hint: string;
  checkpointName: string | null;
}

export interface DisciplineChip {
  id: DisciplineId;
  key: string;
  name: string;
  state: 'current' | 'ok' | 'blocked';
  reason?: string;
}

export interface ActivityHud {
  name: string;
  progress: string;
  info: string;
}

export interface TrailHud {
  name: string;
  /** Couleur de difficulte (vert, bleu, rouge, noir, jaune) ou gris hors-piste. */
  color: string;
  info: string;
  dark?: boolean;
}

export interface LiftHud {
  name: string;
  kind: string;
  remaining: string;
  arrival: string;
}

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Element HUD manquant : #${id}`);
  return e;
}

/** Affichage en jeu : vitesse, altitude, pente, neige, etat, disciplines, activite, aide, messages. */
export class Hud {
  private readonly root = el('hud');
  private readonly altitude = el('hud-altitude');
  private readonly massif = el('hud-massif');
  private readonly slope = el('hud-slope');
  private readonly snow = el('hud-snow');
  private readonly cam = el('hud-cam');
  private readonly state = el('hud-state');
  private readonly equip = el('hud-equip');
  private readonly disc = el('hud-disc');
  private readonly speed = el('hud-speed');
  private readonly speedFill = el('hud-speed-fill');
  private readonly dist = el('hud-dist');
  private readonly hint = el('hud-hint');
  private readonly activity = el('hud-activity');
  private readonly actName = el('act-name');
  private readonly actProgress = el('act-progress');
  private readonly actInfo = el('act-info');
  private readonly toastEl = el('toast');
  private readonly liftEl = el('hud-lift');
  private readonly liftName = el('lift-name');
  private readonly liftKind = el('lift-kind');
  private readonly liftTime = el('lift-time');
  private readonly liftArrival = el('lift-arrival');
  private readonly trailEl = el('hud-trail');
  private readonly trailDot = el('hud-trail-dot');
  private readonly trailName = el('hud-trail-name');
  private readonly trailInfo = el('hud-trail-info');
  private lastTrail = '';
  private readonly destEl = el('hud-dest');
  private readonly destName = el('dest-name');
  private readonly destInfo = el('dest-info');
  private lastLift = '';
  private lastDest = '';
  private toastTimer = 0;
  private lastHint = '';
  private lastStateKey = '';
  private lastDiscKey = '';
  private lastEquip = '';
  private lastActivity = '';
  private readonly gpsEl = el('hud-gps');
  private readonly gpsNeedle = el('gps-needle');
  private readonly gpsName = el('gps-name');
  private readonly gpsInfo = el('gps-info');
  private readonly gpsEta = el('gps-eta');
  private readonly edgeEl = el('hud-edge');
  private readonly edgeArrowEl = el('edge-arrow');
  private readonly edgeDistEl = el('edge-dist');
  private lastGps = '';
  private lastEdge = '';
  /** Appele quand le joueur clique « Arrêter » sur le panneau GPS. */
  onStopGps: (() => void) | null = null;

  constructor() {
    el('gps-stop').addEventListener('click', () => this.onStopGps?.());
  }

  /** Panneau GPS : destination, fleche de direction, distance et temps estime. */
  setGps(g: GpsHud | null): void {
    if (!g) {
      if (this.lastGps !== '') {
        this.gpsEl.classList.add('hidden');
        this.lastGps = '';
      }
      return;
    }
    this.gpsEl.classList.remove('hidden');
    const key = `${g.name}|${g.info}|${g.eta}`;
    if (key !== this.lastGps) {
      this.lastGps = key;
      this.gpsName.textContent = g.name;
      this.gpsInfo.textContent = g.info;
      this.gpsEta.textContent = g.eta;
    }
    this.gpsNeedle.style.transform = `rotate(${g.compassDeg.toFixed(0)}deg)`;
  }

  /** Fleche en bord d'ecran quand la cible sort du champ de vision. */
  setEdge(arrow: EdgeArrow | null, distText: string, width: number, height: number): void {
    if (!arrow || !arrow.show) {
      if (this.lastEdge !== '') {
        this.edgeEl.classList.add('hidden');
        this.lastEdge = '';
      }
      return;
    }
    this.edgeEl.classList.remove('hidden');
    const x = width / 2 + arrow.dx;
    const y = height / 2 + arrow.dy;
    this.edgeEl.style.left = `${x.toFixed(0)}px`;
    this.edgeEl.style.top = `${y.toFixed(0)}px`;
    const key = `${Math.round(arrow.angleDeg)}|${distText}`;
    if (key !== this.lastEdge) {
      this.lastEdge = key;
      this.edgeArrowEl.style.transform = `translate(-50%, -50%) rotate(${arrow.angleDeg.toFixed(0)}deg)`;
      this.edgeDistEl.textContent = distText;
    }
  }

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

  /** Barre discrete : discipline active, equipement, disciplines disponibles avec leur touche. */
  setDisciplines(current: DisciplineId, chips: DisciplineChip[], equipment: string): void {
    if (equipment !== this.lastEquip) {
      this.equip.textContent = `Équipement : ${equipment}`;
      this.lastEquip = equipment;
    }
    const key = current + '|' + chips.map((c) => `${c.id}:${c.key}:${c.state}`).join(',');
    if (key === this.lastDiscKey) return;
    this.lastDiscKey = key;
    let html = '';
    for (const c of chips) {
      const mark = c.state === 'current' ? '●' : c.state === 'ok' ? '✓' : '✕';
      const title = c.reason ? ` title="${c.reason.replace(/"/g, '&quot;')}"` : '';
      html += `<span class="disc-chip ${c.state}" data-id="${c.id}"${title}><b>${c.key}</b><span class="disc-name">${c.name}</span><i>${mark}</i></span>`;
    }
    this.disc.innerHTML = html;
  }

  setActivity(a: ActivityHud | null): void {
    if (!a) {
      if (this.lastActivity !== '') {
        this.activity.classList.add('hidden');
        this.lastActivity = '';
      }
      return;
    }
    this.activity.classList.remove('hidden');
    const key = `${a.name}|${a.progress}|${a.info}`;
    if (key === this.lastActivity) return;
    this.lastActivity = key;
    this.actName.textContent = a.name;
    this.actProgress.textContent = a.progress;
    this.actInfo.textContent = a.info;
  }

  /** Piste en cours : pastille de couleur, nom, massif et denivele restant. */
  setTrail(t: TrailHud): void {
    const key = `${t.name}|${t.color}|${t.info}`;
    if (key === this.lastTrail) return;
    this.lastTrail = key;
    this.trailDot.style.background = t.color;
    this.trailName.textContent = t.name;
    this.trailInfo.textContent = t.info;
    this.trailEl.classList.toggle('hors', t.name === 'Hors-piste');
    this.trailEl.classList.toggle('lift', t.name === 'Remontée');
  }

  /** Bandeau de remontee : nom, type, temps restant, gare d'arrivee. */
  setLift(l: LiftHud | null): void {
    if (!l) {
      if (this.lastLift !== '') {
        this.liftEl.classList.add('hidden');
        this.lastLift = '';
      }
      return;
    }
    this.liftEl.classList.remove('hidden');
    const key = `${l.name}|${l.kind}|${l.remaining}|${l.arrival}`;
    if (key === this.lastLift) return;
    this.lastLift = key;
    this.liftName.textContent = l.name;
    this.liftKind.textContent = l.kind;
    this.liftTime.textContent = l.remaining;
    this.liftArrival.textContent = l.arrival;
  }

  /** Bandeau d'arrivee apres une teleportation depuis la carte. */
  setDest(name: string | null, info = ''): void {
    if (!name) {
      if (this.lastDest !== '') {
        this.destEl.classList.add('hidden');
        this.lastDest = '';
      }
      return;
    }
    this.destEl.classList.remove('hidden');
    const key = `${name}|${info}`;
    if (key === this.lastDest) return;
    this.lastDest = key;
    this.destName.textContent = name;
    this.destInfo.textContent = info;
  }

  update(s: RigState, extra: HudExtra): void {
    this.altitude.textContent = Math.round(s.pos.y).toLocaleString('fr-FR');
    this.massif.textContent = extra.massif;
    const slopeDeg = (s.slopeAngle * 180) / Math.PI;
    this.slope.textContent = `Pente ${slopeDeg.toFixed(0)}°`;
    const snowProps = SNOW[s.snow];
    this.snow.textContent = `Neige : ${snowProps.label}`;
    this.snow.style.borderColor = snowProps.color;
    const camLabel = CAMERA_MODES.find((c) => c.id === extra.camera)?.label ?? '';
    const camText = `Caméra : ${camLabel} (V)`;
    if (this.cam.textContent !== camText) this.cam.textContent = camText;

    let stateText: string;
    if (s.mode === 'crashed') stateText = `Chute : ${s.crashReason || 'chute'}`;
    else if (s.mode === 'flying') stateText = s.deploy > 0.6 ? 'En vol' : 'Déploiement…';
    else if (s.mode === 'air') stateText = 'En l’air';
    else if (s.carve > 0.85 && Math.abs(s.edge) > 0.35 && s.speed > 5) stateText = 'Carving';
    else if (Math.abs(s.slip) > 2.2) stateText = 'Dérapage';
    else stateText = 'Au sol';
    if (stateText !== this.lastStateKey) {
      this.state.textContent = stateText;
      this.state.classList.toggle('warn', s.mode === 'crashed');
      this.lastStateKey = stateText;
    }

    const kmh = s.speed * 3.6;
    this.speed.textContent = kmh.toFixed(0);
    this.speedFill.style.width = `${Math.min(100, (kmh / 150) * 100).toFixed(1)}%`;
    if (s.mode === 'flying') {
      this.dist.textContent = `${Math.round(s.distance).toLocaleString('fr-FR')} m · ${s.agl.toFixed(0)} m sol · ${s.climb >= 0 ? '+' : ''}${s.climb.toFixed(1)} m/s`;
    } else {
      this.dist.textContent = `${Math.round(s.distance).toLocaleString('fr-FR')} m parcourus · max ${Math.round(s.maxSpeed * 3.6)} km/h`;
    }

    if (extra.hint !== this.lastHint) {
      this.hint.textContent = extra.hint;
      this.hint.classList.toggle('hidden', extra.hint.length === 0);
      this.lastHint = extra.hint;
    }
  }
}
