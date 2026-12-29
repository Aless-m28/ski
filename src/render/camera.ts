/** Caméra : plan cinématique du menu, vue 3e personne surélevée par défaut, 2 autres vues. */
import * as THREE from 'three';
import { clamp, heightAt, smoothstep } from '../game/terrain';
import type { SkierState } from '../game/physics';
import type { SpecialKind } from '../game/sports';

/** Retour de vol transmis à la caméra pour le parapente (virage, thermique, vent). */
export interface FlightFeel {
  steer: number;
  thermal: number;
  vy: number;
  wind: number;
}

export interface CameraMode {
  name: string;
  short: string;
  back: number;
  height: number;
  lookAhead: number;
  lookLift: number;
  fov: number;
  fovBoost: number;
  yawRate: number;
}

export const CAMERA_MODES: readonly CameraMode[] = [
  {
    name: "Vue d'ensemble",
    short: 'Ensemble',
    back: 10.4,
    height: 5.0,
    lookAhead: 5.2,
    lookLift: 1.0,
    fov: 58,
    fovBoost: 8,
    yawRate: 3.6,
  },
  {
    name: 'Poursuite',
    short: 'Poursuite',
    back: 6.1,
    height: 2.75,
    lookAhead: 5.2,
    lookLift: 1.2,
    fov: 65,
    fovBoost: 7,
    yawRate: 4.8,
  },
  {
    name: 'Panorama',
    short: 'Panorama',
    back: 18.5,
    height: 9.2,
    lookAhead: 8.5,
    lookLift: 1.1,
    fov: 55,
    fovBoost: 3.5,
    yawRate: 2.5,
  },
];

type CameraContext = 'menu' | 'play';

/** Cadrages dédiés aux disciplines spéciales (équipement et zone lisibles à l'écran). */
const SPORT_PROFILES: Record<SpecialKind, Partial<CameraMode>> = {
  wingsuit: { back: 9.5, height: 2.8, lookAhead: 7.5, lookLift: 0.4, fov: 70 },
  paraglider: { back: 16.5, height: 4.8, lookAhead: 6.0, lookLift: 2.6, fov: 64 },
  snowmobile: { back: 8.2, height: 3.0, lookAhead: 5.5, lookLift: 1.1, fov: 66 },
  mountainbike: { back: 6.4, height: 2.3, lookAhead: 5.0, lookLift: 1.0, fov: 67 },
  iceskate: { back: 8.2, height: 3.2, lookAhead: 5.5, lookLift: 0.9, fov: 64 },
  alpinism: { back: 7.8, height: 2.25, lookAhead: 0.8, lookLift: 2.2, fov: 64 },
};

function shortestAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private context: CameraContext = 'menu';
  private modeIndex = 0;
  private sport: SpecialKind | null = null;
  private rollVis = 0;
  private yawVis = 0;
  private posYVis = 0;
  private fovVis = 52;
  private blend = 1;
  private fromPos = new THREE.Vector3();
  private fromTarget = new THREE.Vector3();
  private fromFov = 52;
  private currentPos = new THREE.Vector3(0, 700, -570);
  private currentTarget = new THREE.Vector3(0, 640, -500);
  private shake = 0;
  private time = 0;
  private tmpDesiredPos = new THREE.Vector3();
  private tmpDesiredTarget = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private tmpTarget = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(52, aspect, 0.12, 9000);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentTarget);
  }

  get mode(): CameraMode {
    return CAMERA_MODES[this.modeIndex];
  }

  getModeIndex(): number {
    return this.modeIndex;
  }

  /** Active un cadrage dédié (parapente, escalade…) ou revient à la vue de ski. */
  setSport(kind: SpecialKind | null): void {
    this.sport = kind;
    if (kind) this.modeIndex = 1;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Bascule menu ↔ jeu avec une transition douce. */
  setContext(context: CameraContext, state: SkierState): void {
    if (context === this.context) return;
    this.context = context;
    this.fromPos.copy(this.currentPos);
    this.fromTarget.copy(this.currentTarget);
    this.fromFov = this.fovVis;
    this.blend = 0;
    if (context === 'play') {
      this.yawVis = state.yaw;
      const desired = this.computeDesired(state, 0.016);
      this.posYVis = desired.y + 0.6;
    }
  }

  setMode(index: number): CameraMode {
    this.modeIndex = ((index % CAMERA_MODES.length) + CAMERA_MODES.length) % CAMERA_MODES.length;
    this.fromPos.copy(this.currentPos);
    this.fromTarget.copy(this.currentTarget);
    this.fromFov = this.fovVis;
    this.blend = Math.min(this.blend, 0.25);
    return this.mode;
  }

  cycleMode(): CameraMode {
    return this.setMode(this.modeIndex + 1);
  }

  /** Replace instantanément la caméra derrière le skieur (repli, redémarrage). */
  snap(state: SkierState, context: CameraContext = 'play'): void {
    this.context = context;
    this.blend = 1;
    this.yawVis = state.yaw;
    const pos = this.computeDesired(state, 0.016);
    const target = this.tmpDesiredTarget.clone();
    this.currentPos.copy(pos);
    this.currentTarget.copy(target);
    this.posYVis = pos.y;
    this.fovVis = this.tmpFov;
    this.camera.position.copy(pos);
    this.camera.lookAt(target);
  }

  /** Réoriente le lacet suivi sans à-coup (téléportation). */
  snapYaw(yaw: number): void {
    this.yawVis = yaw;
    this.posYVis = 0;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.1, Math.max(this.shake, amount));
  }

  update(dt: number, state: SkierState, feel?: FlightFeel): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.time += safeDt;
    let desiredFov = 52;
    const paraglide = this.sport === 'paraglider' && this.context === 'play' && !!feel;

    if (this.context === 'menu') {
      this.computeMenuDesired(state);
      desiredFov = this.tmpFov;
      this.posYVis = this.tmpDesiredPos.y;
    } else {
      const pos = this.computeDesired(state, safeDt);
      desiredFov = this.tmpFov;
      // Suivi vertical légèrement amorti pour adoucir sauts et bosses.
      this.posYVis = this.posYVis === 0 ? pos.y : damp(this.posYVis, pos.y, 9, safeDt);
      pos.y = this.posYVis;
      const minY = heightAt(pos.x, pos.z) + 1.85;
      if (pos.y < minY) pos.y = minY;
      // En parapente, l'air monte ou descend : le champ de vision suit le variomètre.
      if (paraglide && feel) desiredFov += clamp(feel.vy, -2.5, 4.5) * 0.5;
    }

    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + safeDt / 1.25);
    }
    const ease = this.blend >= 1 ? 1 : smoothstep(0, 1, this.blend);
    const p = this.tmpPos.copy(this.fromPos).lerp(this.tmpDesiredPos, ease);
    const t = this.tmpTarget.copy(this.fromTarget).lerp(this.tmpDesiredTarget, ease);

    if (p.y < heightAt(p.x, p.z) + 1.7) p.y = heightAt(p.x, p.z) + 1.7;

    // Tremblement d'impact.
    if (this.shake > 0.002) {
      const s = this.shake;
      p.x += Math.sin(this.time * 57.0) * 0.13 * s;
      p.y += Math.sin(this.time * 71.0 + 1.3) * 0.16 * s;
      p.z += Math.cos(this.time * 63.0 + 0.4) * 0.08 * s;
      this.shake *= Math.exp(-7.5 * safeDt);
    } else {
      this.shake = 0;
    }

    // Parapente : inclinaison dans le virage, pompage dans le thermique et rafales de vent.
    if (paraglide && feel) {
      const thermo = clamp(feel.thermal, 0, 1);
      const windN = clamp(feel.wind / 3, 0, 1.6);
      const rollTarget = clamp(
        feel.steer * 0.2 + Math.sin(this.time * 2.3) * 0.035 * thermo + Math.sin(this.time * 1.15 + 0.6) * 0.014 * windN,
        -0.34,
        0.34,
      );
      this.rollVis = damp(this.rollVis, rollTarget, 4.2, safeDt);
      p.y += Math.sin(this.time * 3.0) * 0.1 * thermo + Math.sin(this.time * 5.2) * 0.035 * windN;
    } else {
      this.rollVis = damp(this.rollVis, 0, 6, safeDt);
    }

    this.currentPos.copy(p);
    this.currentTarget.copy(t);
    this.camera.position.copy(p);
    this.camera.lookAt(t);
    if (Math.abs(this.rollVis) > 0.0005) this.camera.rotateZ(this.rollVis);

    const fovTarget = this.blend < 1 ? this.fromFov + (desiredFov - this.fromFov) * ease : desiredFov;
    this.fovVis = damp(this.fovVis, fovTarget, 5, safeDt);
    if (Math.abs(this.camera.fov - this.fovVis) > 0.01) {
      this.camera.fov = this.fovVis;
      this.camera.updateProjectionMatrix();
    }
  }

  private tmpFov = 52;

  private computeDesired(state: SkierState, dt: number): THREE.Vector3 {
    const base = this.mode;
    const mode: CameraMode = this.sport ? { ...base, ...SPORT_PROFILES[this.sport] } : base;
    const sport = this.sport;
    const speedNorm = clamp(state.speed / (sport === 'snowmobile' ? 28 : 32), 0, 1);
    const steering = state.status === 'crashed' ? 0 : 1;
    const yawTarget = state.yaw;
    this.yawVis += shortestAngle(yawTarget - this.yawVis) * (1 - Math.exp(-mode.yawRate * Math.max(dt, 0.0001) * steering));
    const sy = Math.sin(this.yawVis);
    const cy = Math.cos(this.yawVis);

    const back = mode.back + speedNorm * (sport ? 0.35 : this.modeIndex === 1 ? 0.55 : 0.25);
    const height = mode.height + speedNorm * 0.25 + (state.status === 'crashed' ? 0.8 : 0);
    const pos = this.tmpDesiredPos.set(state.x - sy * back, state.y + height, state.z - cy * back);

    const ahead = state.status === 'crashed' ? mode.lookAhead * 0.45 : mode.lookAhead;
    this.tmpDesiredTarget.set(state.x + sy * ahead, state.y + mode.lookLift, state.z + cy * ahead);

    const fovBoost = sport === 'wingsuit' ? 9 : mode.fovBoost;
    const fov = state.status === 'ready'
      ? mode.fov
      : mode.fov + speedNorm * fovBoost + clamp(state.tuck, 0, 1) * 1.4;
    this.tmpFov = fov;
    return pos;
  }

  private computeMenuDesired(state: SkierState): void {
    const t = this.time;
    const aspect = this.camera.aspect;
    let camX: number;
    let camY: number;
    let camZ: number;
    let tgtX: number;
    let tgtY: number;
    let tgtZ: number;
    let fov: number;

    if (aspect < 0.85) {
      // Portrait : skieur au centre, pic et soleil dans la moitié haute.
      camX = -1.1 + Math.sin(t * 0.07) * 0.45;
      camY = 3.9 + Math.sin(t * 0.1) * 0.14;
      camZ = -18.0 - Math.sin(t * 0.055) * 0.55;
      tgtX = 1.1 + Math.sin(t * 0.05) * 0.45;
      tgtY = 1.35;
      tgtZ = 16.0;
      fov = 66;
    } else if (aspect < 1.25) {
      camX = -1.7 + Math.sin(t * 0.07) * 0.8;
      camY = 5.2 + Math.sin(t * 0.1) * 0.22;
      camZ = -17.2 - Math.sin(t * 0.06) * 0.7;
      tgtX = -2.6 + Math.sin(t * 0.05) * 0.6;
      tgtY = 2.1;
      tgtZ = 21.0;
      fov = 58;
    } else {
      // Paysage : composition éditoriale, skieur à droite du texte, pic et soleil à droite.
      camX = -2.3 + Math.sin(t * 0.075) * 1.25;
      camY = 6.8 + Math.sin(t * 0.1) * 0.28;
      camZ = -16.8 - Math.sin(t * 0.06) * 0.85;
      tgtX = -5.0 + Math.sin(t * 0.055) * 0.7;
      tgtY = 2.65;
      tgtZ = 25.0;
      fov = 52;
    }

    this.tmpDesiredPos.set(state.x + camX, state.y + camY, state.z + camZ);
    this.tmpDesiredTarget.set(state.x + tgtX, state.y + tgtY, state.z + tgtZ);
    this.tmpFov = fov;
  }
}
